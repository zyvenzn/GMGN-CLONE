-- Fase 0: preferensi per akun (aditif; tidak mengubah tabel/fungsi yang ada).
-- Preferensi BUKAN data keuangan: tidak memengaruhi saldo, ledger, harga atau PnL.
create table public.rift_preferences (
  account_id uuid primary key references public.rift_accounts(id) on delete cascade,
  data       jsonb  not null default '{}'::jsonb,
  version    integer not null default 0,
  updated_at timestamptz not null default now(),
  constraint rift_preferences_data_object check (jsonb_typeof(data) = 'object'),
  constraint rift_preferences_data_size  check (pg_column_size(data) <= 32768)
);
alter table public.rift_preferences enable row level security;
revoke all on public.rift_preferences from public, anon, authenticated;
grant select on public.rift_preferences to authenticated;
create policy rift_preferences_read_own on public.rift_preferences for select to authenticated
  using (account_id in (select a.id from public.rift_accounts a where a.user_id = (select auth.uid())));

-- Ruang nama yang diizinkan; kunci lain ditolak (mencegah klien menyimpan data sembarang).
create function rift_private.pref_namespaces() returns text[]
  language sql immutable set search_path = '' as
  $$ select array['general','display','discover','chart','trade','watch']::text[] $$;

-- Membaca (membuat baris kosong bila belum ada).
create function public.rift_get_preferences() returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_acct uuid; r public.rift_preferences;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select a.id into v_acct from public.rift_accounts a where a.user_id = v_uid;
  if v_acct is null then raise exception 'account_not_found' using errcode = 'P0001'; end if;
  insert into public.rift_preferences(account_id) values (v_acct) on conflict do nothing;
  select * into r from public.rift_preferences where account_id = v_acct;
  return jsonb_build_object('data', r.data, 'version', r.version, 'updated_at', r.updated_at);
end $$;

-- Menyimpan patch per ruang nama (shallow-merge per namespace). Optimistic concurrency via p_expected_version.
create function public.rift_set_preferences(p_patch jsonb, p_expected_version integer default null) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_acct uuid; r public.rift_preferences; k text; v_new jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'invalid_preferences' using errcode = 'P0001'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any (rift_private.pref_namespaces())) or jsonb_typeof(p_patch -> k) <> 'object' then
      raise exception 'invalid_preferences' using errcode = 'P0001';
    end if;
  end loop;
  select a.id into v_acct from public.rift_accounts a where a.user_id = v_uid;
  if v_acct is null then raise exception 'account_not_found' using errcode = 'P0001'; end if;
  insert into public.rift_preferences(account_id) values (v_acct) on conflict do nothing;
  select * into r from public.rift_preferences where account_id = v_acct for update;
  if p_expected_version is not null and p_expected_version <> r.version then
    raise exception 'version_conflict' using errcode = 'P0001';
  end if;
  v_new := r.data;
  for k in select jsonb_object_keys(p_patch) loop
    v_new := jsonb_set(v_new, array[k], coalesce(v_new -> k, '{}'::jsonb) || (p_patch -> k));
  end loop;
  if pg_column_size(v_new) > 32768 then raise exception 'preferences_too_large' using errcode = 'P0001'; end if;
  update public.rift_preferences set data = v_new, version = version + 1, updated_at = now() where account_id = v_acct
    returning * into r;
  return jsonb_build_object('data', r.data, 'version', r.version, 'updated_at', r.updated_at);
end $$;

revoke all on function public.rift_get_preferences() from public, anon;
revoke all on function public.rift_set_preferences(jsonb, integer) from public, anon;
grant execute on function public.rift_get_preferences() to authenticated;
grant execute on function public.rift_set_preferences(jsonb, integer) to authenticated;
revoke all on function rift_private.pref_namespaces() from public, anon, authenticated;
