-- RIFT: pemeriksaan PASCA-MIGRASI (hanya-baca; aman dijalankan di staging). Setiap baris: check, violations (harus 0).
-- Jalankan:  psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f scripts/rift-verify.sql
select 'balance_vs_ledger' as check, count(*) as violations from public.rift_balances b
 where b.available <> coalesce((select sum(l.amount) from public.rift_ledger_entries l where l.account_id=b.account_id and l.asset=b.asset),0)
union all select 'trade_vs_ledger', count(*) from public.rift_trades t
 where (select coalesce(sum(l.amount),0) from public.rift_ledger_entries l where l.trade_id=t.id) <> t.net_usdc
union all select 'position_vs_trades', count(*) from public.rift_positions p
 where p.qty <> coalesce((select sum(case t.side when 'buy' then t.qty else -t.qty end) from public.rift_trades t where t.account_id=p.account_id and t.token_no=p.token_no),0)
union all select 'welcome_exactly_once', count(*) from public.rift_accounts a
 where a.initialized_at is not null and (select count(*) from public.rift_ledger_entries l where l.account_id=a.id and l.entry_type='welcome_bonus') <> 1
union all select 'welcome_amount_not_1000', count(*) from public.rift_ledger_entries where entry_type='welcome_bonus' and amount <> 1000
union all select 'negative_balance', count(*) from public.rift_balances where available < 0 or reserved < 0
union all select 'rls_disabled_tables', count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname in ('public','rift_private') and c.relkind='r' and c.relname like 'rift\_%' and not c.relrowsecurity
union all select 'client_write_grants', count(*) from information_schema.role_table_grants
 where table_schema='public' and table_name like 'rift\_%' and grantee in ('anon','authenticated','PUBLIC') and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE')
union all select 'security_definer_without_search_path', count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname in ('public','rift_private') and p.prosecdef and p.proname like any (array['rift\_%','token\_%','market\_%','ensure\_%'])
   and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) c where c like 'search_path=%')
union all select 'anon_can_execute_rift_rpc', count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname like 'rift\_%' and has_function_privilege('anon', p.oid, 'execute')
union all select 'authenticated_can_execute_private', count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='rift_private' and has_function_privilege('authenticated', p.oid, 'execute')
order by 1;
