-- Fase 1.4.2: aktivitas pasar nyata (Hot Searches, Trending, Volume, TXs, Buys/Sells, Holders).
-- Aditif. TIDAK menyentuh saldo/ledger/posisi/eksekusi trading. Metrik trade dihitung langsung dari
-- rift_trades (hanya fill sukses); satu-satunya tabel baru adalah event pencarian.

-- ---------------------------------------------------------------------------
-- Index untuk agregasi berjendela
-- ---------------------------------------------------------------------------
create index rift_trades_token_time_idx on public.rift_trades (token_no, created_at desc)
  include (account_id, side, gross_usdc);
create index rift_trades_time_idx on public.rift_trades (created_at desc)
  include (token_no, account_id, side, gross_usdc);
-- Holder = posisi dengan qty > 0.
create index rift_positions_holders_idx on public.rift_positions (token_no) include (account_id) where qty > 0;

-- ---------------------------------------------------------------------------
-- Konfigurasi
-- ---------------------------------------------------------------------------
insert into public.rift_config (key, value) values
  ('trend_account_cap_usdc',    500),  -- kontribusi volume per akun per token untuk PERINGKAT Trending
  ('trend_min_traders',         2),    -- minimum akun berbeda agar token masuk Trending
  ('search_rate_limit_per_min', 20),   -- event pencarian baru per akun per menit
  ('search_dedupe_minutes',     10),   -- 1 event per (akun, token) per bucket ini
  ('search_retention_days',     7)
  on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Event pencarian: hanya ditulis lewat rift_record_search
-- ---------------------------------------------------------------------------
create table public.rift_search_events (
  id          bigint generated always as identity primary key,
  account_id  uuid        not null references public.rift_accounts (id) on delete cascade,
  token_no    bigint      not null check (token_no >= 0),
  bucket      timestamptz not null,
  created_at  timestamptz not null default clock_timestamp(),
  unique (account_id, token_no, bucket)
);
create index rift_search_events_token_time_idx on public.rift_search_events (token_no, created_at desc) include (account_id);
create index rift_search_events_time_idx on public.rift_search_events (created_at desc);
create index rift_search_events_acct_time_idx on public.rift_search_events (account_id, created_at desc);

alter table public.rift_search_events enable row level security;
revoke all on public.rift_search_events from public, anon, authenticated;
-- Tanpa grant & tanpa policy: klien tidak bisa membaca/menulis langsung (juga bukan miliknya sendiri).

-- ---------------------------------------------------------------------------
-- Helper privat
-- ---------------------------------------------------------------------------
create function rift_private.act_ctx() returns uuid
  language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_acct public.rift_accounts;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select * into v_acct from public.rift_accounts a where a.user_id = v_uid;
  if not found then raise exception 'account_not_found' using errcode = 'P0001'; end if;
  if v_acct.status <> 'active' then raise exception 'account_suspended' using errcode = 'P0001'; end if;
  return v_acct.id;
end $$;

-- Himpunan jendela tertutup.
create function rift_private.window_interval(p_window text) returns interval
  language sql immutable set search_path = '' as $$
  select case p_window
    when '1m' then interval '1 minute' when '5m' then interval '5 minutes' when '1h' then interval '1 hour'
    when '6h' then interval '6 hours'  when '24h' then interval '24 hours'
    else null end
$$;

create function rift_private.window_check(p_window text) returns interval
  language plpgsql immutable set search_path = '' as $$
declare v interval := rift_private.window_interval(p_window);
begin
  if v is null then raise exception 'invalid_window' using errcode = 'P0001'; end if;
  return v;
end $$;

create function rift_private.limit_check(p_limit integer) returns integer
  language plpgsql immutable set search_path = '' as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 50 then raise exception 'invalid_limit' using errcode = 'P0001'; end if;
  return p_limit;
end $$;

-- Hapus event kedaluwarsa (batch kecil, oportunistik; juga dipakai tes).
create function rift_private.search_purge(p_now timestamptz, p_max integer default 500) returns integer
  language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  with d as (
    select e.id from public.rift_search_events e
     where e.created_at < p_now - make_interval(days => rift_private.cfg('search_retention_days')::integer)
     order by e.id limit p_max for update skip locked)
  delete from public.rift_search_events e using d where e.id = d.id;
  get diagnostics n = row_count;
  return n;
end $$;

-- Pencatatan: dedupe per bucket + rate limit, aman terhadap request bersamaan
-- (advisory lock per akun + UNIQUE sebagai pengaman terakhir).
create function rift_private.search_record(p_acct uuid, p_token bigint, p_now timestamptz) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare
  v_min    integer := rift_private.cfg('search_dedupe_minutes')::integer;
  v_limit  integer := rift_private.cfg('search_rate_limit_per_min')::integer;
  v_now    timestamptz;
  v_bucket timestamptz;
  v_recent integer; v_n integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('rift_search:' || p_acct::text, 0));
  -- waktu diambil SETELAH lock (p_now hanya untuk tes deterministik) agar request bersamaan konsisten
  v_now := coalesce(p_now, clock_timestamp());
  v_bucket := date_bin(make_interval(mins => v_min), v_now, timestamptz '2000-01-01 00:00:00+00');
  if exists (select 1 from public.rift_search_events e
              where e.account_id = p_acct and e.token_no = p_token and e.bucket = v_bucket) then
    return jsonb_build_object('recorded', false, 'reason', 'duplicate');
  end if;
  select count(*) into v_recent from public.rift_search_events e
   where e.account_id = p_acct and e.created_at > v_now - interval '1 minute';
  if v_recent >= v_limit then raise exception 'rate_limited' using errcode = 'P0001'; end if;
  insert into public.rift_search_events (account_id, token_no, bucket, created_at)
    values (p_acct, p_token, v_bucket, v_now) on conflict do nothing;
  get diagnostics v_n = row_count;
  return jsonb_build_object('recorded', v_n = 1);
end $$;

-- Agregasi trade per token dalam (p_now - w, p_now]. Deterministik; tidak mengeluarkan account_id.
create function rift_private.market_activity(p_now timestamptz, p_window text, p_tokens bigint[]) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v_w interval := rift_private.window_check(p_window); v_from timestamptz := p_now - v_w; v_out jsonb;
begin
  with req as (select distinct t as token_no from unnest(p_tokens) t),
  tr as (
    select r.token_no, count(*) txs, count(*) filter (where x.side = 'buy') buys, count(*) filter (where x.side = 'sell') sells,
           coalesce(sum(x.gross_usdc), 0) vol,
           coalesce(sum(x.gross_usdc) filter (where x.side = 'buy'), 0) buy_usdc,
           coalesce(sum(x.gross_usdc) filter (where x.side = 'sell'), 0) sell_usdc,
           count(distinct x.account_id) traders
      from req r join public.rift_trades x on x.token_no = r.token_no and x.created_at > v_from and x.created_at <= p_now
     group by r.token_no),
  se as (
    select r.token_no, count(distinct e.account_id) searchers
      from req r join public.rift_search_events e on e.token_no = r.token_no and e.created_at > v_from and e.created_at <= p_now
     group by r.token_no),
  ho as (
    select r.token_no, count(*) holders
      from req r join public.rift_positions p on p.token_no = r.token_no and p.qty > 0
     group by r.token_no)
  select coalesce(jsonb_agg(jsonb_build_object(
      'token_no', r.token_no,
      'txs', coalesce(tr.txs, 0), 'buys', coalesce(tr.buys, 0), 'sells', coalesce(tr.sells, 0),
      'volume_usdc', coalesce(tr.vol, 0), 'buy_usdc', coalesce(tr.buy_usdc, 0), 'sell_usdc', coalesce(tr.sell_usdc, 0),
      'traders', coalesce(tr.traders, 0), 'searchers', coalesce(se.searchers, 0), 'holders', coalesce(ho.holders, 0))
    order by r.token_no), '[]'::jsonb)
    into v_out
    from req r left join tr using (token_no) left join se using (token_no) left join ho using (token_no);
  return jsonb_build_object('window', p_window, 'as_of', extract(epoch from p_now), 'tokens', v_out);
end $$;

create function rift_private.market_trending(p_now timestamptz, p_window text, p_limit integer) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare
  v_w interval := rift_private.window_check(p_window); v_lim integer := rift_private.limit_check(p_limit);
  v_from timestamptz := p_now - v_w;
  v_cap numeric := rift_private.cfg('trend_account_cap_usdc'); v_min integer := rift_private.cfg('trend_min_traders')::integer;
  v_out jsonb;
begin
  with per_acct as (
    select x.token_no, x.account_id, count(*) txs, sum(x.gross_usdc) vol,
           count(*) filter (where x.side = 'buy') buys, count(*) filter (where x.side = 'sell') sells
      from public.rift_trades x where x.created_at > v_from and x.created_at <= p_now
     group by x.token_no, x.account_id),
  per_tok as (
    select token_no, sum(least(vol, v_cap)) score, sum(vol) vol, sum(txs) txs, sum(buys) buys, sum(sells) sells, count(*) traders
      from per_acct group by token_no having count(*) >= v_min),
  top as (select * from per_tok order by score desc, token_no asc limit v_lim)
  select coalesce(jsonb_agg(jsonb_build_object('token_no', token_no, 'score_usdc', score, 'volume_usdc', vol, 'txs', txs,
           'buys', buys, 'sells', sells, 'traders', traders) order by score desc, token_no asc), '[]'::jsonb)
    into v_out from top;
  return jsonb_build_object('window', p_window, 'as_of', extract(epoch from p_now), 'tokens', v_out);
end $$;

create function rift_private.market_hot_searches(p_now timestamptz, p_window text, p_limit integer) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare
  v_w interval := rift_private.window_check(p_window); v_lim integer := rift_private.limit_check(p_limit);
  v_from timestamptz := p_now - v_w; v_out jsonb;
begin
  with s as (
    select e.token_no, count(distinct e.account_id) searchers from public.rift_search_events e
     where e.created_at > v_from and e.created_at <= p_now group by e.token_no
     order by 2 desc, 1 asc limit v_lim)
  select coalesce(jsonb_agg(jsonb_build_object('token_no', token_no, 'searchers', searchers) order by searchers desc, token_no asc), '[]'::jsonb)
    into v_out from s;
  return jsonb_build_object('window', p_window, 'as_of', extract(epoch from p_now), 'tokens', v_out);
end $$;

-- ---------------------------------------------------------------------------
-- RPC publik
-- ---------------------------------------------------------------------------
create function public.rift_record_search(p_token_no bigint) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_acct uuid := rift_private.act_ctx(); v_r jsonb;
begin
  if p_token_no is null or p_token_no < 0 or p_token_no > 9007199254740991
     or rift_private.token_mc(p_token_no, rift_private.now_epoch()) is null then
    raise exception 'invalid_token' using errcode = 'P0001';
  end if;
  v_r := rift_private.search_record(v_acct, p_token_no, null);
  perform rift_private.search_purge(clock_timestamp(), 200);
  return v_r;
end $$;

create function public.rift_market_activity(p_window text, p_token_nos bigint[]) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v_acct uuid := rift_private.act_ctx();
begin
  if p_token_nos is null or cardinality(p_token_nos) > 100 or array_ndims(p_token_nos) > 1
     or exists (select 1 from unnest(p_token_nos) t where t is null or t < 0 or t > 9007199254740991) then
    raise exception 'invalid_tokens' using errcode = 'P0001';
  end if;
  return rift_private.market_activity(rift_private.now_ts(), p_window, p_token_nos);
end $$;

create function public.rift_market_trending(p_window text, p_limit integer default 20) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v_acct uuid := rift_private.act_ctx();
begin return rift_private.market_trending(rift_private.now_ts(), p_window, p_limit); end $$;

create function public.rift_market_hot_searches(p_window text, p_limit integer default 20) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v_acct uuid := rift_private.act_ctx();
begin return rift_private.market_hot_searches(rift_private.now_ts(), p_window, p_limit); end $$;

-- Waktu server sebagai timestamptz (mengikuti rift_private.now_epoch agar jam tes dapat dibekukan).
create function rift_private.now_ts() returns timestamptz
  language sql volatile set search_path = '' as $$ select to_timestamp(rift_private.now_epoch()) $$;

-- ---------------------------------------------------------------------------
-- Hak eksekusi
-- ---------------------------------------------------------------------------
revoke all on function rift_private.act_ctx(), rift_private.window_interval(text), rift_private.window_check(text),
  rift_private.limit_check(integer), rift_private.search_purge(timestamptz, integer),
  rift_private.search_record(uuid, bigint, timestamptz), rift_private.market_activity(timestamptz, text, bigint[]),
  rift_private.market_trending(timestamptz, text, integer), rift_private.market_hot_searches(timestamptz, text, integer),
  rift_private.now_ts() from public, anon, authenticated;
revoke all on function public.rift_record_search(bigint), public.rift_market_activity(text, bigint[]),
  public.rift_market_trending(text, integer), public.rift_market_hot_searches(text, integer) from public, anon;
grant execute on function public.rift_record_search(bigint), public.rift_market_activity(text, bigint[]),
  public.rift_market_trending(text, integer), public.rift_market_hot_searches(text, integer) to authenticated;
