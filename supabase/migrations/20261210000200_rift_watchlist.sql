-- Fase 1.2: watchlist, grup, dan remark per akun (aditif; tidak menyentuh saldo/ledger/trading).
-- Semua penulisan lewat RPC SECURITY DEFINER; klien hanya punya SELECT (RLS: milik sendiri).

create table public.rift_watch_groups (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references public.rift_accounts(id) on delete cascade,
  name        text not null,
  is_default  boolean not null default false,
  position    integer not null default 0,
  created_at  timestamptz not null default now(),
  unique (id, account_id),
  constraint rift_watch_group_name check (char_length(name) between 1 and 30 and name = btrim(name) and name !~ '[[:cntrl:]]')
);
create unique index rift_watch_group_name_uq on public.rift_watch_groups (account_id, lower(name));
create unique index rift_watch_group_default_uq on public.rift_watch_groups (account_id) where is_default;

create table public.rift_watch_items (
  group_id    uuid   not null,
  account_id  uuid   not null,
  token_no    bigint not null check (token_no >= 0),
  remark      text   not null default '' check (char_length(remark) <= 100 and remark !~ '[[:cntrl:]]'),
  created_at  timestamptz not null default now(),
  primary key (group_id, token_no),
  -- FK komposit: item selalu milik akun yang sama dengan grupnya.
  foreign key (group_id, account_id) references public.rift_watch_groups (id, account_id) on delete cascade
);
create index rift_watch_items_acct_idx on public.rift_watch_items (account_id, token_no);

alter table public.rift_watch_groups enable row level security;
alter table public.rift_watch_items  enable row level security;
revoke all on public.rift_watch_groups, public.rift_watch_items from public, anon, authenticated;
grant select on public.rift_watch_groups, public.rift_watch_items to authenticated;
create policy rift_watch_groups_read_own on public.rift_watch_groups for select to authenticated
  using (account_id in (select a.id from public.rift_accounts a where a.user_id = (select auth.uid())));
create policy rift_watch_items_read_own on public.rift_watch_items for select to authenticated
  using (account_id in (select a.id from public.rift_accounts a where a.user_id = (select auth.uid())));

-- Batas per akun.
insert into public.rift_config(key, value) values ('watch_max_groups', 20), ('watch_max_items', 500)
  on conflict (key) do nothing;

-- Mengunci akun, memastikan grup Default ada, mengembalikan account_id.
create function rift_private.watch_ctx() returns uuid
  language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_acct public.rift_accounts;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select * into v_acct from public.rift_accounts a where a.user_id = v_uid for update;
  if not found then raise exception 'account_not_found' using errcode = 'P0001'; end if;
  if v_acct.status <> 'active' then raise exception 'account_suspended' using errcode = 'P0001'; end if;
  insert into public.rift_watch_groups(account_id, name, is_default, position) values (v_acct.id, 'Default', true, 0)
    on conflict do nothing;
  return v_acct.id;
end $$;

create function rift_private.watch_clean_text(p text, p_max int, p_err text) returns text
  language plpgsql immutable set search_path = '' as $$
declare v text := btrim(coalesce(p, ''));
begin
  if char_length(v) > p_max or v ~ '[[:cntrl:]]' then raise exception '%', p_err using errcode = 'P0001'; end if;
  return v;
end $$;

create function rift_private.watch_state(p_acct uuid) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'is_default', g.is_default, 'position', g.position)
                        order by g.is_default desc, g.position, g.created_at) from public.rift_watch_groups g where g.account_id = p_acct), '[]'::jsonb),
    'items',  coalesce((select jsonb_agg(jsonb_build_object('group_id', i.group_id, 'token_no', i.token_no, 'remark', i.remark, 'created_at', i.created_at)
                        order by i.created_at, i.token_no) from public.rift_watch_items i where i.account_id = p_acct), '[]'::jsonb))
$$;

create function public.rift_watch_get() returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_acct uuid := rift_private.watch_ctx();
begin return rift_private.watch_state(v_acct); end $$;

create function public.rift_watch_create_group(p_name text) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_acct uuid := rift_private.watch_ctx(); v_name text := rift_private.watch_clean_text(p_name, 30, 'invalid_group_name');
begin
  if v_name = '' then raise exception 'invalid_group_name' using errcode = 'P0001'; end if;
  if (select count(*) from public.rift_watch_groups where account_id = v_acct) >= rift_private.cfg('watch_max_groups') then
    raise exception 'group_limit' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.rift_watch_groups where account_id = v_acct and lower(name) = lower(v_name)) then
    raise exception 'group_exists' using errcode = 'P0001';
  end if;
  insert into public.rift_watch_groups(account_id, name, position)
    values (v_acct, v_name, (select coalesce(max(position), 0) + 1 from public.rift_watch_groups where account_id = v_acct));
  return rift_private.watch_state(v_acct);
end $$;

create function public.rift_watch_rename_group(p_group_id uuid, p_name text) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_acct uuid := rift_private.watch_ctx(); v_name text := rift_private.watch_clean_text(p_name, 30, 'invalid_group_name'); g public.rift_watch_groups;
begin
  if v_name = '' then raise exception 'invalid_group_name' using errcode = 'P0001'; end if;
  select * into g from public.rift_watch_groups where id = p_group_id and account_id = v_acct;
  if not found then raise exception 'group_not_found' using errcode = 'P0001'; end if;
  if g.is_default then raise exception 'default_group' using errcode = 'P0001'; end if;
  if exists (select 1 from public.rift_watch_groups where account_id = v_acct and lower(name) = lower(v_name) and id <> g.id) then
    raise exception 'group_exists' using errcode = 'P0001';
  end if;
  update public.rift_watch_groups set name = v_name where id = g.id;
  return rift_private.watch_state(v_acct);
end $$;

create function public.rift_watch_delete_group(p_group_id uuid) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_acct uuid := rift_private.watch_ctx(); g public.rift_watch_groups;
begin
  select * into g from public.rift_watch_groups where id = p_group_id and account_id = v_acct;
  if not found then raise exception 'group_not_found' using errcode = 'P0001'; end if;
  if g.is_default then raise exception 'default_group' using errcode = 'P0001'; end if;
  delete from public.rift_watch_groups where id = g.id; -- item ikut terhapus (cascade)
  return rift_private.watch_state(v_acct);
end $$;

-- Menetapkan keanggotaan token PERSIS pada kumpulan grup yang diberikan (kosong = hapus dari semua).
create function public.rift_watch_set_item(p_token_no bigint, p_group_ids uuid[], p_remark text default '') returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare
  v_acct uuid := rift_private.watch_ctx();
  v_remark text := rift_private.watch_clean_text(p_remark, 100, 'invalid_remark');
  v_ids uuid[];
  v_new int;
begin
  if p_token_no is null or p_token_no < 0 then raise exception 'invalid_token' using errcode = 'P0001'; end if;
  if p_group_ids is null then raise exception 'invalid_group' using errcode = 'P0001'; end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(p_group_ids) x where x is not null;
  if (select count(*) from public.rift_watch_groups where account_id = v_acct and id = any (v_ids)) <> coalesce(array_length(v_ids, 1), 0) then
    raise exception 'invalid_group' using errcode = 'P0001';
  end if;
  delete from public.rift_watch_items where account_id = v_acct and token_no = p_token_no and not (group_id = any (v_ids));
  if coalesce(array_length(v_ids, 1), 0) > 0 then
    if rift_private.token_mc(p_token_no, rift_private.now_epoch()) is null then
      raise exception 'invalid_token' using errcode = 'P0001';
    end if;
    select count(*) into v_new from unnest(v_ids) g
      where not exists (select 1 from public.rift_watch_items i where i.group_id = g and i.token_no = p_token_no);
    if (select count(*) from public.rift_watch_items where account_id = v_acct) + v_new > rift_private.cfg('watch_max_items') then
      raise exception 'watch_limit' using errcode = 'P0001';
    end if;
    insert into public.rift_watch_items(group_id, account_id, token_no, remark)
      select g, v_acct, p_token_no, v_remark from unnest(v_ids) g
      on conflict (group_id, token_no) do update set remark = excluded.remark;
  end if;
  return rift_private.watch_state(v_acct);
end $$;

-- Impor eksplisit (aksi pengguna) dari data lokal perangkat: HANYA menambah. Tidak pernah menghapus atau
-- menimpa data server; remark server yang sudah terisi tidak diubah.
create function public.rift_watch_import(p_data jsonb) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare
  v_acct uuid := rift_private.watch_ctx(); v_now double precision := rift_private.now_epoch();
  g jsonb; it jsonb; v_gid uuid; v_name text; v_tok bigint; v_rem text; v_added int := 0; v_skipped int := 0; v_total int := 0;
  v_max_items int := rift_private.cfg('watch_max_items')::int; v_max_groups int := rift_private.cfg('watch_max_groups')::int;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or jsonb_typeof(p_data -> 'groups') <> 'array'
     or jsonb_array_length(p_data -> 'groups') > 20 then
    raise exception 'invalid_import' using errcode = 'P0001';
  end if;
  for g in select * from jsonb_array_elements(p_data -> 'groups') loop
    if jsonb_typeof(g) <> 'object' or jsonb_typeof(g -> 'items') <> 'array' then raise exception 'invalid_import' using errcode = 'P0001'; end if;
    v_total := v_total + jsonb_array_length(g -> 'items');
  end loop;
  if v_total > 1000 then raise exception 'invalid_import' using errcode = 'P0001'; end if;

  for g in select * from jsonb_array_elements(p_data -> 'groups') loop
    begin
      v_name := rift_private.watch_clean_text(g ->> 'name', 30, 'invalid_group_name');
    exception when others then v_skipped := v_skipped + jsonb_array_length(g -> 'items'); continue;
    end;
    if v_name = '' then v_skipped := v_skipped + jsonb_array_length(g -> 'items'); continue; end if;
    select id into v_gid from public.rift_watch_groups where account_id = v_acct and lower(name) = lower(v_name);
    if v_gid is null then
      if (select count(*) from public.rift_watch_groups where account_id = v_acct) >= v_max_groups then
        v_skipped := v_skipped + jsonb_array_length(g -> 'items'); continue;
      end if;
      insert into public.rift_watch_groups(account_id, name, position)
        values (v_acct, v_name, (select coalesce(max(position), 0) + 1 from public.rift_watch_groups where account_id = v_acct))
        returning id into v_gid;
    end if;
    for it in select * from jsonb_array_elements(g -> 'items') loop
      begin
        v_tok := (it ->> 'token_no')::bigint;
        v_rem := rift_private.watch_clean_text(it ->> 'remark', 100, 'invalid_remark');
      exception when others then v_skipped := v_skipped + 1; continue;
      end;
      if v_tok is null or v_tok < 0 or rift_private.token_mc(v_tok, v_now) is null
         or (select count(*) from public.rift_watch_items where account_id = v_acct) >= v_max_items then
        v_skipped := v_skipped + 1; continue;
      end if;
      insert into public.rift_watch_items(group_id, account_id, token_no, remark) values (v_gid, v_acct, v_tok, v_rem)
        on conflict (group_id, token_no) do update set remark = excluded.remark
          where public.rift_watch_items.remark = '' and excluded.remark <> '';
      if found then v_added := v_added + 1; else v_skipped := v_skipped + 1; end if;
    end loop;
  end loop;
  return jsonb_build_object('state', rift_private.watch_state(v_acct), 'added', v_added, 'skipped', v_skipped);
end $$;

-- Hak eksekusi: hanya authenticated untuk RPC publik; fungsi rift_private tidak terbuka.
revoke all on function rift_private.watch_ctx(), rift_private.watch_clean_text(text, int, text), rift_private.watch_state(uuid) from public, anon, authenticated;
revoke all on function public.rift_watch_get(), public.rift_watch_create_group(text), public.rift_watch_rename_group(uuid, text),
  public.rift_watch_delete_group(uuid), public.rift_watch_set_item(bigint, uuid[], text), public.rift_watch_import(jsonb) from public, anon;
grant execute on function public.rift_watch_get(), public.rift_watch_create_group(text), public.rift_watch_rename_group(uuid, text),
  public.rift_watch_delete_group(uuid), public.rift_watch_set_item(bigint, uuid[], text), public.rift_watch_import(jsonb) to authenticated;
