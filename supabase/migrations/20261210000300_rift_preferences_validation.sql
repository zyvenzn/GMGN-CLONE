-- Fase 1.3: validasi ketat preferensi Discover/Trenches di backend (sort, arah, age, filter).
-- Tidak mengubah tabel; hanya mengganti fungsi dari 20261210000100_rift_preferences.sql (aditif, belum live).
-- Nilai dari frontend TIDAK dipercaya: setiap patch dan hasil gabungan divalidasi sebelum disimpan.

create or replace function rift_private.pref_namespaces() returns text[]
  language sql immutable set search_path = '' as
  $$ select array['general','display','discover','trenches','chart','trade','watch']::text[] $$;

-- Angka JSON non-null dalam rentang [0, p_max]; null diizinkan (batas kosong).
create function rift_private.pref_num_ok(p jsonb, p_max numeric) returns boolean
  language sql immutable set search_path = '' as $$
  select p is null or jsonb_typeof(p) = 'null' or (jsonb_typeof(p) = 'number' and (p #>> '{}')::numeric between 0 and p_max)
$$;

-- Filter: {platforms:[...], flags:[...], ranges:{kunci:{min,max}}}
create function rift_private.pref_filter_ok(f jsonb) returns boolean
  language plpgsql immutable set search_path = '' as $$
declare k text; r jsonb; lim numeric; x jsonb;
  v_platforms constant text[] := array['Pumpfun','Mayhem','Bonk','Bonkers','Bags','Moonshot','Believe','Boop','Pump AMM','Meteora','Radium','Moonit','Stonk.fun','Kickstart','Orynth','Heaven','Launchlab','Trends.fun','Sugar','Zora','Studio'];
  v_flags constant text[] := array['x','tg','web','rug'];
begin
  if jsonb_typeof(f) <> 'object' then return false; end if;
  for k in select jsonb_object_keys(f) loop
    if k <> all (array['platforms','flags','ranges']) then return false; end if;
  end loop;
  if f ? 'platforms' then
    if jsonb_typeof(f -> 'platforms') <> 'array' or jsonb_array_length(f -> 'platforms') > 21 then return false; end if;
    for x in select * from jsonb_array_elements(f -> 'platforms') loop
      if jsonb_typeof(x) <> 'string' or not ((x #>> '{}') = any (v_platforms)) then return false; end if;
    end loop;
    if (select count(distinct e) from jsonb_array_elements_text(f -> 'platforms') e) <> jsonb_array_length(f -> 'platforms') then return false; end if;
  end if;
  if f ? 'flags' then
    if jsonb_typeof(f -> 'flags') <> 'array' or jsonb_array_length(f -> 'flags') > 4 then return false; end if;
    for x in select * from jsonb_array_elements(f -> 'flags') loop
      if jsonb_typeof(x) <> 'string' or not ((x #>> '{}') = any (v_flags)) then return false; end if;
    end loop;
    if (select count(distinct e) from jsonb_array_elements_text(f -> 'flags') e) <> jsonb_array_length(f -> 'flags') then return false; end if;
  end if;
  if f ? 'ranges' then
    if jsonb_typeof(f -> 'ranges') <> 'object' then return false; end if;
    for k, r in select * from jsonb_each(f -> 'ranges') loop
      -- batas dalam satuan tampilan UI (K = ribuan USD, m = menit, % = persen)
      lim := case k when 'mc' then 1e9 when 'liq' then 1e9 when 'vol' then 1e9 when 'holders' then 1e9 when 'txs' then 1e9
                    when 'pct10' then 100 when 'dev' then 100 when 'sniper' then 100 when 'bundler' then 100
                    when 'age' then 525600 else null end;
      if lim is null or jsonb_typeof(r) <> 'object' then return false; end if;
      if exists (select 1 from jsonb_object_keys(r) kk where kk <> all (array['min','max'])) then return false; end if;
      if not rift_private.pref_num_ok(r -> 'min', lim) or not rift_private.pref_num_ok(r -> 'max', lim) then return false; end if;
      if jsonb_typeof(r -> 'min') = 'number' and jsonb_typeof(r -> 'max') = 'number'
         and (r ->> 'min')::numeric > (r ->> 'max')::numeric then return false; end if;
    end loop;
  end if;
  return true;
end $$;

-- Validasi per namespace. 'discover': age/sort/dir/filter. 'trenches': filter. Lainnya: hanya batas ukuran (sudah ada).
create function rift_private.pref_ns_ok(p_ns text, p jsonb) returns boolean
  language plpgsql immutable set search_path = '' as $$
declare k text;
begin
  if p_ns = 'discover' then
    for k in select jsonb_object_keys(p) loop
      if k <> all (array['age','sort','dir','filter']) then return false; end if;
    end loop;
    if p ? 'age'  and not (jsonb_typeof(p -> 'age') = 'string'  and (p ->> 'age')  = any (array['1m','5m','1h','6h','24h'])) then return false; end if;
    if p ? 'sort' and not (jsonb_typeof(p -> 'sort') = 'string' and (p ->> 'sort') = any (array['saved','created','liq','price','vol','txs','mc','pct'])) then return false; end if;
    if p ? 'dir'  and not (jsonb_typeof(p -> 'dir') = 'string'  and (p ->> 'dir')  = any (array['asc','desc'])) then return false; end if;
    if p ? 'filter' and not rift_private.pref_filter_ok(p -> 'filter') then return false; end if;
  elsif p_ns = 'trenches' then
    for k in select jsonb_object_keys(p) loop
      if k <> 'filter' then return false; end if;
    end loop;
    if p ? 'filter' and not rift_private.pref_filter_ok(p -> 'filter') then return false; end if;
  end if;
  return true;
end $$;

create or replace function public.rift_set_preferences(p_patch jsonb, p_expected_version integer default null) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_acct uuid; r public.rift_preferences; k text; v_new jsonb; v_ns jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'invalid_preferences' using errcode = 'P0001'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any (rift_private.pref_namespaces())) or jsonb_typeof(p_patch -> k) <> 'object' then
      raise exception 'invalid_preferences' using errcode = 'P0001';
    end if;
    if not rift_private.pref_ns_ok(k, p_patch -> k) then raise exception 'invalid_preferences' using errcode = 'P0001'; end if;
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
    v_ns := coalesce(v_new -> k, '{}'::jsonb) || (p_patch -> k);
    if not rift_private.pref_ns_ok(k, v_ns) then raise exception 'invalid_preferences' using errcode = 'P0001'; end if;
    v_new := jsonb_set(v_new, array[k], v_ns);
  end loop;
  if pg_column_size(v_new) > 32768 then raise exception 'preferences_too_large' using errcode = 'P0001'; end if;
  update public.rift_preferences set data = v_new, version = version + 1, updated_at = now() where account_id = v_acct
    returning * into r;
  return jsonb_build_object('data', r.data, 'version', r.version, 'updated_at', r.updated_at);
end $$;

revoke all on function rift_private.pref_num_ok(jsonb, numeric), rift_private.pref_filter_ok(jsonb), rift_private.pref_ns_ok(text, jsonb)
  from public, anon, authenticated;
revoke all on function public.rift_set_preferences(jsonb, integer) from public, anon;
grant execute on function public.rift_set_preferences(jsonb, integer) to authenticated;
