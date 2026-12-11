-- RIFT Phase 2 — Token Data Integrity.
-- Tiga RPC baca publik (agregat anonim) untuk tab Pemegang / Trader / Aktivitas halaman token.
-- Sumber tunggal: rift_positions (qty > 0) dan rift_trades (hanya fill sukses; kegagalan tidak pernah tersimpan).
-- Definisi SAMA dengan rift_market_activity: holders = akun dengan qty > 0; traders = akun berbeda dengan >= 1 fill di jendela.
-- Tidak ada account_id/UUID di keluaran. Hanya penanda is_me untuk baris milik pemanggil. Tanpa cache (is_me per pemanggil).

create function rift_private.token_check(p_token bigint) returns bigint
  language plpgsql immutable set search_path = '' as $$
begin
  if p_token is null or p_token < 0 or p_token > 9007199254740991 then
    raise exception 'invalid_token' using errcode = 'P0001';
  end if;
  return p_token;
end $$;

-- Pemegang: posisi aktif, urut qty terbesar. Posisi tertutup (qty = 0) tidak dihitung.
create function public.rift_token_holders(p_token_no bigint, p_limit integer default 20) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_acct uuid := rift_private.act_ctx(); v_lim integer; v_out jsonb; v_tot bigint; v_sum numeric;
begin
  perform rift_private.token_check(p_token_no);
  v_lim := rift_private.limit_check(p_limit);
  perform rift_private.read_guard(v_acct, false);
  select count(*), coalesce(sum(p.qty), 0) into v_tot, v_sum
    from public.rift_positions p where p.token_no = p_token_no and p.qty > 0;
  select coalesce(jsonb_agg(jsonb_build_object(
           'rank', h.rn, 'qty', h.qty,
           'share_pct', case when v_sum > 0 then round((h.qty / v_sum * 100)::numeric, 4) else 0 end,
           'is_me', h.account_id = v_acct) order by h.rn), '[]'::jsonb)
    into v_out
    from (select p.account_id, p.qty, row_number() over (order by p.qty desc, p.account_id) rn
            from public.rift_positions p where p.token_no = p_token_no and p.qty > 0
            order by p.qty desc, p.account_id limit v_lim) h;
  return jsonb_build_object('token_no', p_token_no, 'total_holders', v_tot, 'held_qty', v_sum, 'holders', v_out);
end $$;

-- Trader: akun berbeda dengan fill sukses di jendela bergulir, urut volume.
create function public.rift_token_traders(p_token_no bigint, p_window text, p_limit integer default 20) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_acct uuid := rift_private.act_ctx(); v_w interval; v_lim integer; v_now timestamptz; v_from timestamptz;
        v_out jsonb; v_tot bigint;
begin
  perform rift_private.token_check(p_token_no);
  v_w := rift_private.window_check(p_window);
  v_lim := rift_private.limit_check(p_limit);
  perform rift_private.read_guard(v_acct, p_window in ('6h', '24h'));
  v_now := rift_private.now_ts(); v_from := v_now - v_w;
  with a as (
    select x.account_id, count(*) txs, count(*) filter (where x.side = 'buy') buys, count(*) filter (where x.side = 'sell') sells,
           coalesce(sum(x.gross_usdc) filter (where x.side = 'buy'), 0) buy_usdc,
           coalesce(sum(x.gross_usdc) filter (where x.side = 'sell'), 0) sell_usdc,
           sum(x.gross_usdc) vol
      from public.rift_trades x
     where x.token_no = p_token_no and x.created_at > v_from and x.created_at <= v_now
     group by x.account_id)
  select (select count(*) from a),
         coalesce(jsonb_agg(jsonb_build_object(
           'rank', r.rn, 'txs', r.txs, 'buys', r.buys, 'sells', r.sells,
           'buy_usdc', r.buy_usdc, 'sell_usdc', r.sell_usdc, 'volume_usdc', r.vol,
           'is_me', r.account_id = v_acct) order by r.rn), '[]'::jsonb)
    into v_tot, v_out
    from (select a.*, row_number() over (order by a.vol desc, a.account_id) rn from a order by a.vol desc, a.account_id limit v_lim) r;
  return jsonb_build_object('token_no', p_token_no, 'window', p_window, 'as_of', extract(epoch from v_now),
                            'total_traders', v_tot, 'traders', v_out);
end $$;

-- Transaksi terbaru token (semua pemain, anonim). 'trader' = indeks padat per-respons (bukan identitas, tidak stabil antar panggilan).
create function public.rift_token_trades(p_token_no bigint, p_limit integer default 30) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_acct uuid := rift_private.act_ctx(); v_lim integer; v_out jsonb;
begin
  perform rift_private.token_check(p_token_no);
  v_lim := rift_private.limit_check(p_limit);
  perform rift_private.read_guard(v_acct, false);
  with t as (
    select x.account_id, x.side, x.gross_usdc, x.qty, x.mc_at_exec, x.created_at, x.id
      from public.rift_trades x where x.token_no = p_token_no
     order by x.created_at desc, x.id desc limit v_lim),
  k as (select account_id, dense_rank() over (order by min(created_at) , account_id) idx from t group by account_id)
  select coalesce(jsonb_agg(jsonb_build_object(
           'at', extract(epoch from t.created_at), 'side', t.side, 'usd', t.gross_usdc, 'qty', t.qty,
           'mc', t.mc_at_exec, 'trader', k.idx, 'is_me', t.account_id = v_acct)
         order by t.created_at desc, t.id desc), '[]'::jsonb)
    into v_out from t join k using (account_id);
  return jsonb_build_object('token_no', p_token_no, 'trades', v_out);
end $$;

revoke all on function rift_private.token_check(bigint) from public, anon, authenticated;
revoke all on function public.rift_token_holders(bigint, integer), public.rift_token_traders(bigint, text, integer),
  public.rift_token_trades(bigint, integer) from public, anon;
grant execute on function public.rift_token_holders(bigint, integer), public.rift_token_traders(bigint, text, integer),
  public.rift_token_trades(bigint, integer) to authenticated;
