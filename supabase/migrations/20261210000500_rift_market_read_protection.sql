-- Fase 1.4.5: perlindungan RPC baca market activity (rate limit per akun, cache agregat singkat bersama).
-- Aditif terhadap 0400 (belum diterapkan ke live). TIDAK menyentuh saldo/ledger/posisi/trading.
--
-- Catatan desain (diuji di PostgreSQL 16): `SET statement_timeout` pada fungsi, maupun set_config() di dalam fungsi,
-- TIDAK mengaktifkan ulang timer statement yang sedang berjalan, sehingga tidak bisa dipakai sebagai timeout per-RPC.
-- Timeout efektif hanya lewat setelan role/PostgREST (akan memengaruhi RPC trading) -> sengaja tidak dipakai di sini.
-- Pengganti: rate limit per akun (berbobot untuk jendela berat), cache bersama + single-flight (advisory lock), dan
-- batas input/kompleksitas dari 0400 (window tertutup, <=100 token, limit <=50).

insert into public.rift_config (key, value) values
  ('read_rate_limit_per_min',  90),  -- panggilan RPC baca market per akun per menit (semua jendela)
  ('read_heavy_limit_per_min', 30),  -- subset: jendela 6h/24h (paling mahal)
  ('read_cache_ttl_sec',        5)   -- 0 = cache nonaktif
  on conflict (key) do nothing;

-- Penghitung rate limit (jendela tetap per menit). Hanya diakses fungsi SECURITY DEFINER.
create table public.rift_read_counters (
  account_id uuid        not null references public.rift_accounts (id) on delete cascade,
  kind       text        not null check (kind in ('all', 'heavy')),
  bucket     timestamptz not null,
  n          integer     not null default 0,
  primary key (account_id, kind, bucket)
);
alter table public.rift_read_counters enable row level security;
revoke all on public.rift_read_counters from public, anon, authenticated;

-- Cache agregat GLOBAL (tanpa data akun): kunci = jenis|window|parameter; payload = hasil agregat yang sama untuk semua akun.
create table public.rift_market_cache (
  key         text        primary key,
  payload     jsonb       not null,
  computed_at timestamptz not null default clock_timestamp()
);
create index rift_market_cache_time_idx on public.rift_market_cache (computed_at);
alter table public.rift_market_cache enable row level security;
revoke all on public.rift_market_cache from public, anon, authenticated;

create function rift_private.read_guard(p_acct uuid, p_heavy boolean) returns void
  language plpgsql security definer set search_path = '' as $$
declare
  v_bucket timestamptz := date_trunc('minute', clock_timestamp());
  v_all integer := rift_private.cfg('read_rate_limit_per_min')::integer;
  v_hv  integer := rift_private.cfg('read_heavy_limit_per_min')::integer;
  v_n integer;
begin
  insert into public.rift_read_counters as c (account_id, kind, bucket, n) values (p_acct, 'all', v_bucket, 1)
    on conflict (account_id, kind, bucket) do update set n = c.n + 1 returning c.n into v_n;
  if v_n > v_all then raise exception 'rate_limited' using errcode = 'P0001'; end if;
  if p_heavy then
    insert into public.rift_read_counters as c (account_id, kind, bucket, n) values (p_acct, 'heavy', v_bucket, 1)
      on conflict (account_id, kind, bucket) do update set n = c.n + 1 returning c.n into v_n;
    if v_n > v_hv then raise exception 'rate_limited' using errcode = 'P0001'; end if;
  end if;
  delete from public.rift_read_counters d where d.account_id = p_acct and d.bucket < v_bucket - interval '5 minutes';
end $$;

-- Cache single-flight (lihat RPC di bawah): satu perhitungan per kunci per TTL, walau banyak pemanggil bersamaan.

create function rift_private.cache_get(p_key text) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare v_ttl numeric := rift_private.cfg('read_cache_ttl_sec'); v jsonb;
begin
  if v_ttl <= 0 then return null; end if;
  select c.payload into v from public.rift_market_cache c
   where c.key = p_key and c.computed_at > clock_timestamp() - make_interval(secs => v_ttl);
  return v;
end $$;

create function rift_private.cache_put(p_key text, p_payload jsonb) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if rift_private.cfg('read_cache_ttl_sec') <= 0 then return; end if;
  insert into public.rift_market_cache as c (key, payload, computed_at) values (p_key, p_payload, clock_timestamp())
    on conflict (key) do update set payload = excluded.payload, computed_at = excluded.computed_at;
  delete from public.rift_market_cache d where d.key in (
    select x.key from public.rift_market_cache x where x.computed_at < clock_timestamp() - interval '2 minutes' order by x.computed_at limit 100);
end $$;

create function rift_private.cache_key(p_kind text, p_window text, p_param text) returns text
  language sql immutable set search_path = '' as $$
  select p_kind || '|' || p_window || '|' || encode(sha256(convert_to(p_param, 'UTF8')), 'hex')
$$;

-- ---------------------------------------------------------------------------
-- RPC publik (signature sama dengan 0400; kini VOLATILE karena menulis penghitung/cache)
-- ---------------------------------------------------------------------------
create or replace function public.rift_market_activity(p_window text, p_token_nos bigint[]) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_acct uuid := rift_private.act_ctx(); v_toks bigint[]; v_key text; v_hit jsonb; v_res jsonb;
begin
  if p_token_nos is null or cardinality(p_token_nos) > 100 or array_ndims(p_token_nos) > 1
     or exists (select 1 from unnest(p_token_nos) t where t is null or t < 0 or t > 9007199254740991) then
    raise exception 'invalid_tokens' using errcode = 'P0001';
  end if;
  perform rift_private.window_check(p_window);
  perform rift_private.read_guard(v_acct, p_window in ('6h', '24h'));
  select coalesce(array_agg(distinct t order by t), '{}') into v_toks from unnest(p_token_nos) t;
  v_key := rift_private.cache_key('act', p_window, array_to_string(v_toks, ','));
  v_hit := rift_private.cache_get(v_key); if v_hit is not null then return v_hit; end if;
  perform pg_advisory_xact_lock(hashtextextended('rift_cache:' || v_key, 0));
  v_hit := rift_private.cache_get(v_key); if v_hit is not null then return v_hit; end if;
  v_res := rift_private.market_activity(rift_private.now_ts(), p_window, v_toks);
  perform rift_private.cache_put(v_key, v_res);
  return v_res;
end $$;

create or replace function public.rift_market_trending(p_window text, p_limit integer default 20) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_acct uuid := rift_private.act_ctx(); v_key text; v_hit jsonb; v_res jsonb;
begin
  perform rift_private.window_check(p_window); perform rift_private.limit_check(p_limit);
  perform rift_private.read_guard(v_acct, p_window in ('6h', '24h'));
  v_key := rift_private.cache_key('trend', p_window, p_limit::text);
  v_hit := rift_private.cache_get(v_key); if v_hit is not null then return v_hit; end if;
  perform pg_advisory_xact_lock(hashtextextended('rift_cache:' || v_key, 0));
  v_hit := rift_private.cache_get(v_key); if v_hit is not null then return v_hit; end if;
  v_res := rift_private.market_trending(rift_private.now_ts(), p_window, p_limit);
  perform rift_private.cache_put(v_key, v_res);
  return v_res;
end $$;

create or replace function public.rift_market_hot_searches(p_window text, p_limit integer default 20) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_acct uuid := rift_private.act_ctx(); v_key text; v_hit jsonb; v_res jsonb;
begin
  perform rift_private.window_check(p_window); perform rift_private.limit_check(p_limit);
  perform rift_private.read_guard(v_acct, p_window in ('6h', '24h'));
  v_key := rift_private.cache_key('hot', p_window, p_limit::text);
  v_hit := rift_private.cache_get(v_key); if v_hit is not null then return v_hit; end if;
  perform pg_advisory_xact_lock(hashtextextended('rift_cache:' || v_key, 0));
  v_hit := rift_private.cache_get(v_key); if v_hit is not null then return v_hit; end if;
  v_res := rift_private.market_hot_searches(rift_private.now_ts(), p_window, p_limit);
  perform rift_private.cache_put(v_key, v_res);
  return v_res;
end $$;

revoke all on function rift_private.read_guard(uuid, boolean), rift_private.cache_get(text), rift_private.cache_put(text, jsonb),
  rift_private.cache_key(text, text, text) from public, anon, authenticated;
revoke all on function public.rift_market_activity(text, bigint[]), public.rift_market_trending(text, integer), public.rift_market_hot_searches(text, integer) from public, anon;
grant execute on function public.rift_market_activity(text, bigint[]), public.rift_market_trending(text, integer), public.rift_market_hot_searches(text, integer) to authenticated;
