-- RIFT — skema akun, saldo, ledger, trade, dan posisi.
-- SIMULASI: semua dana virtual, tidak ada uang/blockchain sungguhan.
--
-- Prinsip:
--   * Klien (anon/authenticated) hanya boleh SELECT baris miliknya (RLS). Semua tulis lewat
--     fungsi SECURITY DEFINER di migrasi berikutnya.
--   * Uang memakai NUMERIC (tanpa float).
--   * Invarian ledger: saldo available SELALU sama dengan jumlah ledger (dicek di akhir transaksi).

create schema if not exists rift_private;
revoke all on schema rift_private from public;
alter default privileges in schema rift_private revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- Konfigurasi (hanya service role / migrasi yang boleh mengubah)
-- ---------------------------------------------------------------------------
create table public.rift_config (
  key   text primary key,
  value numeric not null
);

insert into public.rift_config (key, value) values
  ('starting_balance_usdc',    1000),
  ('trade_fee_bps',            100),            -- biaya trading 1,00% dari nilai transaksi
  ('min_trade_usdc',           0.01),
  ('max_trade_usdc',           1000000000),
  ('trade_rate_limit_per_10s', 20),
  ('token_supply',             1000000000),
  ('grad_cap_usd',             69000),
  ('market_epoch',             1796083200),     -- 2026-12-01T00:00:00Z
  ('market_spawn_sec',         7),
  ('market_window',            120);

-- ---------------------------------------------------------------------------
-- Akun
-- ---------------------------------------------------------------------------
create table public.rift_accounts (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null unique references auth.users (id) on delete cascade,
  status         text not null default 'active' check (status in ('active', 'suspended')),
  initialized_at timestamptz,                    -- terisi saat saldo awal diberikan (sekali)
  created_at     timestamptz not null default now()
);

create table public.rift_balances (
  account_id uuid not null references public.rift_accounts (id) on delete cascade,
  asset      text not null check (asset = 'USDC'),
  available  numeric(38, 12) not null default 0 check (available >= 0),
  reserved   numeric(38, 12) not null default 0 check (reserved >= 0),
  updated_at timestamptz not null default now(),
  primary key (account_id, asset)
);

-- ---------------------------------------------------------------------------
-- Trade (eksekusi simulasi)
--   buy : gross_usdc = USDC yang dibayar; net_usdc = -gross_usdc
--   sell: gross_usdc = nilai setelah pajak token (sebelum fee); net_usdc = gross - fee
-- ---------------------------------------------------------------------------
create table public.rift_trades (
  id              uuid primary key default gen_random_uuid(),
  account_id      uuid not null references public.rift_accounts (id) on delete cascade,
  token_no        bigint not null check (token_no >= 0),
  side            text not null check (side in ('buy', 'sell')),
  status          text not null default 'filled' check (status = 'filled'),
  qty             numeric(38, 12) not null check (qty > 0),
  mid_price       numeric(38, 18) not null check (mid_price > 0),   -- USDC per token (harga pasar)
  exec_price      numeric(38, 18) not null check (exec_price > 0),  -- setelah price impact
  mc_at_exec      numeric(38, 6)  not null check (mc_at_exec > 0),
  gross_usdc      numeric(38, 12) not null check (gross_usdc > 0),
  tax_usdc        numeric(38, 12) not null default 0 check (tax_usdc >= 0),
  fee_usdc        numeric(38, 12) not null check (fee_usdc >= 0),
  net_usdc        numeric(38, 12) not null,
  realized_pnl    numeric(38, 12),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  created_at      timestamptz not null default now(),
  unique (account_id, idempotency_key)
);
create index rift_trades_account_time_idx on public.rift_trades (account_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Posisi (metode biaya rata-rata)
-- ---------------------------------------------------------------------------
create table public.rift_positions (
  account_id      uuid not null references public.rift_accounts (id) on delete cascade,
  token_no        bigint not null check (token_no >= 0),
  qty             numeric(38, 12) not null default 0 check (qty >= 0),
  cost_basis      numeric(38, 12) not null default 0 check (cost_basis >= 0),  -- termasuk fee
  avg_entry_price numeric generated always as (case when qty > 0 then cost_basis / qty end) stored,
  realized_pnl    numeric(38, 12) not null default 0,
  bought_usdc     numeric(38, 12) not null default 0,  -- total USDC dibayar utk beli (kumulatif)
  sold_usdc       numeric(38, 12) not null default 0,  -- total USDC bersih dari jual (kumulatif)
  buys            integer not null default 0,
  sells           integer not null default 0,
  fees_paid       numeric(38, 12) not null default 0,
  opened_at       timestamptz not null default now(),
  last_trade_at   timestamptz not null default now(),
  primary key (account_id, token_no),
  check ((qty = 0 and cost_basis = 0) or qty > 0)
);

-- ---------------------------------------------------------------------------
-- Ledger (append-only; amount bertanda: + kredit, - debit)
-- ---------------------------------------------------------------------------
create table public.rift_ledger_entries (
  id              bigint generated always as identity primary key,
  account_id      uuid not null references public.rift_accounts (id) on delete cascade,
  asset           text not null check (asset = 'USDC'),
  entry_type      text not null check (entry_type in ('welcome_bonus', 'trade_buy', 'trade_sell', 'trade_fee')),
  amount          numeric(38, 12) not null check (amount <> 0),
  balance_after   numeric(38, 12) not null check (balance_after >= 0),
  trade_id        uuid references public.rift_trades (id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 120),
  created_at      timestamptz not null default now(),
  unique (account_id, idempotency_key)
);
create index rift_ledger_account_idx on public.rift_ledger_entries (account_id, asset) include (amount);
-- Saldo awal hanya boleh ada SATU per akun, apa pun idempotency_key-nya.
create unique index rift_ledger_one_welcome_idx
  on public.rift_ledger_entries (account_id) where entry_type = 'welcome_bonus';

-- ---------------------------------------------------------------------------
-- Pengaman integritas
-- ---------------------------------------------------------------------------
create function rift_private.forbid_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'immutable_record' using errcode = 'P0001';
end $$;

create trigger rift_ledger_no_update before update on public.rift_ledger_entries
  for each row execute function rift_private.forbid_update();
create trigger rift_trades_no_update before update on public.rift_trades
  for each row execute function rift_private.forbid_update();

-- DELETE hanya diizinkan sebagai akibat cascade penghapusan akun (parent sudah tidak ada).
create function rift_private.forbid_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.rift_accounts a where a.id = old.account_id) then
    raise exception 'immutable_record' using errcode = 'P0001';
  end if;
  return old;
end $$;

create trigger rift_ledger_no_delete before delete on public.rift_ledger_entries
  for each row execute function rift_private.forbid_delete();
create trigger rift_trades_no_delete before delete on public.rift_trades
  for each row execute function rift_private.forbid_delete();

-- Saldo tidak boleh berubah tanpa ledger: dicek di akhir transaksi (deferred).
create function rift_private.check_balance_matches_ledger() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_av  numeric;
  v_sum numeric;
begin
  select b.available into v_av
    from public.rift_balances b
   where b.account_id = new.account_id and b.asset = new.asset;
  if not found then
    -- baris saldo hilang: wajar hanya jika akunnya ikut terhapus (cascade)
    if exists (select 1 from public.rift_accounts a where a.id = new.account_id) then
      raise exception 'ledger_mismatch: baris saldo tidak ada' using errcode = 'P0001';
    end if;
    return null;
  end if;
  select coalesce(sum(l.amount), 0) into v_sum
    from public.rift_ledger_entries l
   where l.account_id = new.account_id and l.asset = new.asset;
  if v_av <> v_sum then
    raise exception 'ledger_mismatch: saldo % != ledger %', v_av, v_sum using errcode = 'P0001';
  end if;
  return null;
end $$;

create constraint trigger rift_balance_ledger_check
  after insert or update on public.rift_balances
  deferrable initially deferred for each row
  execute function rift_private.check_balance_matches_ledger();
create constraint trigger rift_ledger_balance_check
  after insert on public.rift_ledger_entries
  deferrable initially deferred for each row
  execute function rift_private.check_balance_matches_ledger();

-- ---------------------------------------------------------------------------
-- RLS: klien hanya boleh MEMBACA data miliknya; tidak ada policy tulis sama sekali.
-- ---------------------------------------------------------------------------
alter table public.rift_config         enable row level security;
alter table public.rift_accounts       enable row level security;
alter table public.rift_balances       enable row level security;
alter table public.rift_trades         enable row level security;
alter table public.rift_positions      enable row level security;
alter table public.rift_ledger_entries enable row level security;

revoke all on public.rift_config, public.rift_accounts, public.rift_balances,
              public.rift_trades, public.rift_positions, public.rift_ledger_entries
  from public, anon, authenticated;
grant select on public.rift_config, public.rift_accounts, public.rift_balances,
                public.rift_trades, public.rift_positions, public.rift_ledger_entries
  to authenticated;

create policy rift_config_read on public.rift_config
  for select to authenticated using (true);
create policy rift_accounts_read_own on public.rift_accounts
  for select to authenticated using (user_id = (select auth.uid()));
create policy rift_balances_read_own on public.rift_balances
  for select to authenticated
  using (account_id in (select a.id from public.rift_accounts a where a.user_id = (select auth.uid())));
create policy rift_trades_read_own on public.rift_trades
  for select to authenticated
  using (account_id in (select a.id from public.rift_accounts a where a.user_id = (select auth.uid())));
create policy rift_positions_read_own on public.rift_positions
  for select to authenticated
  using (account_id in (select a.id from public.rift_accounts a where a.user_id = (select auth.uid())));
create policy rift_ledger_read_own on public.rift_ledger_entries
  for select to authenticated
  using (account_id in (select a.id from public.rift_accounts a where a.user_id = (select auth.uid())));
