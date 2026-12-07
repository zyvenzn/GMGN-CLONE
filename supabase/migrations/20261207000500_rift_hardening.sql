-- Hardening setelah advisor keamanan Supabase.
alter function rift_private.now_epoch() set search_path = '';
-- rls_auto_enable() dibuat Supabase untuk event trigger; tidak boleh bisa dipanggil lewat API.
do $$ begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke all on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;
