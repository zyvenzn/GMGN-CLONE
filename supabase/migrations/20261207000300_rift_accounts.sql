-- RIFT — inisialisasi akun + saldo awal 1.000 USDC (simulasi), sekali per akun.
--
-- Jaminan "tepat sekali":
--   1. rift_accounts.user_id UNIQUE  -> satu akun per pengguna.
--   2. Baris akun dikunci (FOR UPDATE) saat inisialisasi -> inisialisasi bersamaan diserialisasi.
--   3. rift_accounts.initialized_at menandai saldo awal sudah diberikan.
--   4. Ledger: UNIQUE (account_id, idempotency_key) + indeks unik parsial untuk 'welcome_bonus'.
--   5. Seluruh langkah berjalan dalam satu transaksi: gagal di tengah = rollback total.
--   6. Trigger deferred memastikan saldo == jumlah ledger saat commit.
-- Tidak ada pengecekan di frontend / localStorage yang dipercaya.
--
-- Akun lama: sebelum migrasi ini tidak ada akun server. Saldo yang tersimpan di localStorage
-- peramban lama tidak dapat diverifikasi sehingga TIDAK dimigrasikan (lihat docs/RIFT.md).

create function rift_private.init_account(p_user uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_acct  uuid;
  v_init  timestamptz;
  v_start numeric;
  v_bal   numeric;
begin
  if p_user is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  insert into public.rift_accounts (user_id) values (p_user)
  on conflict (user_id) do nothing
  returning id into v_acct;

  if v_acct is null then
    select a.id into v_acct from public.rift_accounts a where a.user_id = p_user;
  end if;

  -- serialisasi inisialisasi bersamaan untuk akun yang sama
  select a.initialized_at into v_init
    from public.rift_accounts a where a.id = v_acct for update;

  if v_init is null then
    v_start := rift_private.cfg('starting_balance_usdc');

    insert into public.rift_balances (account_id, asset, available)
    values (v_acct, 'USDC', 0)
    on conflict (account_id, asset) do nothing;

    update public.rift_balances b
       set available = b.available + v_start, updated_at = now()
     where b.account_id = v_acct and b.asset = 'USDC'
    returning b.available into v_bal;

    insert into public.rift_ledger_entries
      (account_id, asset, entry_type, amount, balance_after, idempotency_key)
    values (v_acct, 'USDC', 'welcome_bonus', v_start, v_bal, 'welcome_bonus');

    update public.rift_accounts set initialized_at = now() where id = v_acct;
  end if;

  return v_acct;
end $$;

-- Akun dibuat otomatis (dan atomik dengan pendaftaran) saat pengguna baru terdaftar.
create function rift_private.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform rift_private.init_account(new.id);
  return new;
end $$;

create trigger rift_on_auth_user_created
  after insert on auth.users
  for each row execute function rift_private.handle_new_auth_user();

-- Jaring pengaman untuk pengguna yang ada sebelum trigger (idempoten, aman dipanggil berulang).
create function public.rift_ensure_account() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  perform rift_private.init_account(v_uid);
  return public.rift_get_state();
end $$;
