-- RIFT Phase 3 — Chart & Market History.
-- Harga pasar token adalah fungsi deterministik server: rift_private.token_mc(token_no, waktu_server) (dibulatkan 6 desimal,
-- persis seperti harga yang dipakai rift_buy/rift_sell; trade TIDAK menggeser harga pasar, hanya harga fill via price impact).
-- Karena itu riwayat harga = evaluasi ulang fungsi yang sama pada waktu lampau; tidak ada tabel historis baru.
-- Volume = jumlah gross_usdc trade sukses (rift_trades) per bucket, seluruh pasar, anonim.
--
-- Definisi candle (bucket = floor(epoch_server / detik_tf) * detik_tf, jam database, bukan jam perangkat):
--   open  = harga pada awal bucket (atau saat lahir token bila bucket pertama)
--   close = harga pada akhir bucket (atau pada "sekarang" untuk bucket berjalan; = open bucket berikutnya)
--   high/low = ekstrem dari grid 60+1 titik sampel merata dalam bucket ∪ open/close ∪ mc_at_exec trade tercatat dalam bucket
--   volume = sum(gross_usdc), n = jumlah trade; bucket tanpa trade => volume 0 (tidak diisi buatan)
-- Harga memakai satuan market cap USD (price = mc / token_supply).

create function rift_private.tf_seconds(p_tf text) returns integer
  language sql immutable set search_path = '' as $$
  select case p_tf when '1m' then 60 when '5m' then 300 when '15m' then 900 when '1h' then 3600 when '4h' then 14400 when '24h' then 86400 end
$$;

create function rift_private.token_candles(p_now double precision, p_n bigint, p_tf text, p_limit integer) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare
  c_k constant integer := 60;
  v_w integer := rift_private.tf_seconds(p_tf);
  v_birth double precision := rift_private.mkt_birth(p_n);
  v_cur bigint := (floor(p_now)::bigint / v_w) * v_w;
  v_first bigint := (floor(v_birth)::bigint / v_w) * v_w;
  v_from bigint;
  v_out jsonb;
  v_last numeric;
  v_lt jsonb;
begin
  if v_w is null then raise exception 'invalid_timeframe' using errcode = 'P0001'; end if;
  v_from := greatest(v_first, v_cur - (p_limit - 1)::bigint * v_w);
  if p_now < v_birth then
    return jsonb_build_object('token_no', p_n, 'timeframe', p_tf, 'bucket_sec', v_w, 'as_of', p_now, 'born', false, 'last', null, 'last_trade', null, 'candles', '[]'::jsonb);
  end if;
  v_last := round(rift_private.token_mc(p_n, p_now)::numeric, 6);
  select jsonb_build_object('at', extract(epoch from t.created_at), 'mc', t.mc_at_exec) into v_lt
    from public.rift_trades t where t.token_no = p_n order by t.created_at desc, t.id desc limit 1;

  with b as (select g::bigint bs from generate_series(v_from, v_cur, v_w) g),
  smp as (
    select b.bs, l.ts from b cross join lateral (
      select distinct x.ts from (
        select greatest(b.bs::double precision, v_birth) ts
        union all select least((b.bs + v_w)::double precision, p_now)
        union all select b.bs + k * (v_w::double precision / c_k) from generate_series(0, c_k) k) x
       where x.ts >= greatest(b.bs::double precision, v_birth) and x.ts <= least((b.bs + v_w)::double precision, p_now)) l),
  px as (select s.bs, s.ts, round(rift_private.token_mc(p_n, s.ts)::numeric, 6) mc from smp s),
  ohlc as (
    select bs, (array_agg(mc order by ts))[1] o, max(mc) h, min(mc) l, (array_agg(mc order by ts desc))[1] c from px group by bs),
  tr as (
    select (floor(extract(epoch from t.created_at))::bigint / v_w) * v_w bs, sum(t.gross_usdc) v, count(*) n, max(t.mc_at_exec) h, min(t.mc_at_exec) l
      from public.rift_trades t
     where t.token_no = p_n and t.created_at >= to_timestamp(v_from) and t.created_at < to_timestamp(v_cur + v_w) and t.created_at <= to_timestamp(p_now)
     group by 1)
  select coalesce(jsonb_agg(jsonb_build_object(
           't', o.bs, 'o', o.o, 'h', greatest(o.h, coalesce(tr.h, o.h)), 'l', least(o.l, coalesce(tr.l, o.l)), 'c', o.c,
           'v', coalesce(tr.v, 0), 'n', coalesce(tr.n, 0), 'live', o.bs = v_cur) order by o.bs), '[]'::jsonb)
    into v_out from ohlc o left join tr on tr.bs = o.bs;

  return jsonb_build_object('token_no', p_n, 'timeframe', p_tf, 'bucket_sec', v_w, 'as_of', p_now, 'born', true,
    'supply', rift_private.cfg('token_supply'), 'last', jsonb_build_object('mc', v_last, 'price', round(v_last / rift_private.cfg('token_supply'), 18)),
    'last_trade', v_lt, 'candles', v_out);
end $$;

create function public.rift_token_candles(p_token_no bigint, p_timeframe text, p_limit integer default 120) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_acct uuid := rift_private.act_ctx(); v_key text; v_hit jsonb; v_res jsonb;
begin
  perform rift_private.token_check(p_token_no);
  if rift_private.tf_seconds(p_timeframe) is null then raise exception 'invalid_timeframe' using errcode = 'P0001'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 300 then raise exception 'invalid_limit' using errcode = 'P0001'; end if;
  perform rift_private.read_guard(v_acct, true);
  v_key := rift_private.cache_key('cdl', p_timeframe, p_token_no::text || ':' || p_limit::text);
  v_hit := rift_private.cache_get(v_key); if v_hit is not null then return v_hit; end if;
  perform pg_advisory_xact_lock(hashtextextended('rift_cache:' || v_key, 0));
  v_hit := rift_private.cache_get(v_key); if v_hit is not null then return v_hit; end if;
  v_res := rift_private.token_candles(rift_private.now_epoch(), p_token_no, p_timeframe, p_limit);
  perform rift_private.cache_put(v_key, v_res);
  return v_res;
end $$;

revoke all on function rift_private.tf_seconds(text), rift_private.token_candles(double precision, bigint, text, integer) from public, anon, authenticated;
revoke all on function public.rift_token_candles(bigint, text, integer) from public, anon;
grant execute on function public.rift_token_candles(bigint, text, integer) to authenticated;
