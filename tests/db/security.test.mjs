import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, buy, state, liveToken, asUser, expectError, q1 } from './helpers.mjs';
import { checkInvariants, assertInvariants } from './invariants.mjs';

let db, pool, N;
before(async () => { if (!SKIP) { db = await createTestDb('security'); pool = db.pool; N = await liveToken(pool); } });
after(async () => { if (db) { assertInvariants(assert, await checkInvariants(pool)); await db.drop(); } });

const asAnon = async (sql, params = []) => {
  const c = await pool.connect();
  try { await c.query('begin'); await c.query('set local role anon'); return await c.query(sql, params); }
  finally { try { await c.query('rollback'); } catch { /* ignore */ } c.release(); }
};
const TABLES = ['rift_config', 'rift_accounts', 'rift_balances', 'rift_trades', 'rift_positions', 'rift_ledger_entries'];

test('RLS aktif di semua tabel RIFT', { skip: SKIP }, async () => {
  const r = await pool.query("select relname, relrowsecurity from pg_class where relname = any($1) and relnamespace='public'::regnamespace", [TABLES]);
  assert.equal(r.rows.length, TABLES.length);
  for (const t of r.rows) assert.equal(t.relrowsecurity, true, t.relname);
});

test('anon tidak bisa membaca tabel maupun memanggil RPC', { skip: SKIP }, async () => {
  for (const t of TABLES) await assert.rejects(asAnon(`select * from ${t}`), /permission denied/, t);
  for (const f of ['rift_get_state()', 'rift_ensure_account()', "rift_buy(1,10,'anon-key-000001')", "rift_sell(1,1,null,'anon-key-000002')"])
    await assert.rejects(asAnon(`select public.${f}`), /permission denied/, f);
});

test('authenticated hanya melihat baris miliknya sendiri (RLS)', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool);
  await buy(pool, a, N, 100, 'rls-buy-a-0001');
  await buy(pool, b, N, 50, 'rls-buy-b-0001');
  for (const [t, col] of [['rift_accounts', 'user_id'], ['rift_balances', null], ['rift_trades', null], ['rift_positions', null], ['rift_ledger_entries', null]]) {
    const rows = (await asUser(pool, a, (c) => c.query(`select * from ${t}`))).rows;
    assert.ok(rows.length > 0, t);
    const mine = (await q1(pool, 'select id from rift_accounts where user_id=$1', [a])).id;
    for (const r of rows) assert.equal(col ? r[col] : r.account_id, col ? a : mine, `${t} bocor`);
  }
});

test('authenticated tidak bisa INSERT/UPDATE/DELETE tabel apa pun langsung', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  for (const t of TABLES) {
    await assert.rejects(asUser(pool, u, (c) => c.query(`delete from ${t}`)), /permission denied/, 'delete ' + t);
    await assert.rejects(asUser(pool, u, (c) => c.query(`update ${t} set id = id`)), /permission denied|column/, 'update ' + t);
  }
  await assert.rejects(asUser(pool, u, (c) => c.query("update rift_balances set available = 999999")), /permission denied/);
  await assert.rejects(asUser(pool, u, (c) => c.query("insert into rift_accounts (user_id) values ($1)", [u])), /permission denied/);
  assert.equal(Number((await state(pool, u)).balance.available), 1000);
});

test('authenticated tidak punya akses ke schema rift_private (fungsi internal / init_account)', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await assert.rejects(asUser(pool, u, (c) => c.query('select rift_private.init_account($1)', [u])), /permission denied/);
  await assert.rejects(asUser(pool, u, (c) => c.query('select rift_private.token_mc(1, 0)')), /permission denied/);
  await assert.rejects(asUser(pool, u, (c) => c.query('select * from rift_private.rift_config')), /permission denied|does not exist/);
});

test('tidak ada endpoint untuk mengubah saldo/harga: RPC publik hanya yang diharapkan', { skip: SKIP }, async () => {
  const r = await pool.query(`select p.proname from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'rift\\_%' order by 1`);
  assert.deepEqual(r.rows.map((x) => x.proname), ['rift_buy', 'rift_ensure_account', 'rift_get_preferences', 'rift_get_state', 'rift_market_activity', 'rift_market_hot_searches', 'rift_market_trending', 'rift_record_search', 'rift_sell', 'rift_server_time', 'rift_set_preferences', 'rift_token_candles', 'rift_token_holders', 'rift_token_traders', 'rift_token_trades', 'rift_watch_create_group', 'rift_watch_delete_group', 'rift_watch_get', 'rift_watch_import', 'rift_watch_rename_group', 'rift_watch_set_item']);
});

test('semua fungsi SECURITY DEFINER memakai search_path kosong dan tidak bisa dieksekusi PUBLIC/anon', { skip: SKIP }, async () => {
  const r = await pool.query(`select p.oid::regprocedure::text sig, p.prosecdef, p.proconfig,
      has_function_privilege('anon', p.oid, 'execute') anon_x,
      has_function_privilege('public', p.oid, 'execute') pub_x
    from pg_proc p where p.pronamespace in ('public'::regnamespace, 'rift_private'::regnamespace) and p.proname !~ '^(pg_|gen_)'`);
  assert.ok(r.rows.length > 5);
  for (const f of r.rows.filter((x) => /rift/.test(x.sig))) {
    if (f.prosecdef) assert.ok((f.proconfig || []).some((c) => /^search_path=("")?$/.test(c)), 'search_path: ' + f.sig);
    assert.equal(f.anon_x, false, 'anon boleh eksekusi: ' + f.sig);
    assert.equal(f.pub_x, false, 'PUBLIC boleh eksekusi: ' + f.sig);
  }
});

test('identitas selalu dari JWT: tidak ada parameter user id, dan klaim berbeda memberi akun berbeda', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool);
  await buy(pool, a, N, 200, 'ident-buy-a-001');
  assert.equal(Number((await state(pool, a)).balance.available), 800);
  assert.equal(Number((await state(pool, b)).balance.available), 1000);
});

test('payload berbahaya di idempotency key / parameter tidak merusak data (parameterized + validasi)', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await expectError(buy(pool, u, N, 10, "'; drop table rift_balances; --"), 'invalid_idempotency_key');
  await expectError(buy(pool, u, N, 10, 'a'.repeat(300)), 'invalid_idempotency_key');
  await expectError(buy(pool, u, N, 'Infinity', 'inj-buy-0000001'), 'invalid_amount');
  await expectError(buy(pool, u, N, 1e30, 'inj-buy-0000002'), 'invalid_amount');
  assert.equal(Number((await state(pool, u)).balance.available), 1000);
});

test('tabel konfigurasi tidak bisa diubah klien (starting balance tidak bisa dimanipulasi)', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await assert.rejects(asUser(pool, u, (c) => c.query("update rift_config set value = 1e9 where key='starting_balance_usdc'")), /permission denied/);
  const v = await q1(pool, "select value from rift_config where key='starting_balance_usdc'");
  assert.equal(Number(v.value), 1000);
});
