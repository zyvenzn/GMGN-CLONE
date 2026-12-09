import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, asUser, q1, expectError, state } from './helpers.mjs';
import { checkInvariants, assertInvariants } from './invariants.mjs';

let db, pool;
before(async () => { if (!SKIP) { db = await createTestDb('prefs'); pool = db.pool; } });
after(async () => { if (db) { assertInvariants(assert, await checkInvariants(pool)); await db.drop(); } });

const get = (uid) => asUser(pool, uid, async (c) => (await c.query('select public.rift_get_preferences() r')).rows[0].r);
const set = (uid, patch, v = null) => asUser(pool, uid, async (c) => (await c.query('select public.rift_set_preferences($1::jsonb,$2) r', [JSON.stringify(patch), v])).rows[0].r);

test('baca pertama: kosong, versi 0', { skip: SKIP }, async () => {
  const u = await signUp(pool); const r = await get(u);
  assert.deepEqual(r.data, {}); assert.equal(r.version, 0);
});
test('simpan: merge per namespace, versi naik, pengguna lain tidak terpengaruh', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool);
  await set(a, { chart: { interval: '1m' } });
  const r = await set(a, { chart: { sub: 'MACD' }, discover: { sort: 'vol' } });
  assert.deepEqual(r.data, { chart: { interval: '1m', sub: 'MACD' }, discover: { sort: 'vol' } });
  assert.equal(r.version, 2);
  assert.deepEqual((await get(b)).data, {});
});
test('namespace tidak dikenal / bukan objek / non-objek ditolak', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await expectError(set(u, { balance: { x: 1 } }), 'invalid_preferences');
  await expectError(set(u, { chart: 5 }), 'invalid_preferences');
  await expectError(asUser(pool, u, (c) => c.query(`select public.rift_set_preferences('[1]'::jsonb)`)), 'invalid_preferences');
});
test('konflik versi ditolak; versi cocok diterima', { skip: SKIP }, async () => {
  const u = await signUp(pool); await set(u, { general: { a: 1 } });
  await expectError(set(u, { general: { a: 2 } }, 0), 'version_conflict');
  assert.equal((await set(u, { general: { a: 2 } }, 1)).version, 2);
});
test('batas ukuran 32KB', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await expectError(set(u, { general: { big: 'x'.repeat(40000) } }), 'preferences_too_large');
});
test('klien tidak bisa menulis tabel langsung; anon tidak bisa memanggil RPC; saldo tak berubah', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await get(u);
  await assert.rejects(asUser(pool, u, (c) => c.query(`update public.rift_preferences set data='{"x":1}'`)));
  await assert.rejects(asUser(pool, u, (c) => c.query(`insert into public.rift_preferences(account_id) select id from public.rift_accounts`)));
  await assert.rejects(pool.query(`set role anon; select public.rift_get_preferences()`));
  await pool.query('reset role');
  assert.equal(Number((await state(pool, u)).balance.available), 1000);
});
test('RLS: hanya baris milik sendiri terlihat', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool);
  await set(a, { general: { k: 1 } }); await set(b, { general: { k: 2 } });
  const n = await asUser(pool, a, async (c) => (await c.query('select count(*)::int n from public.rift_preferences')).rows[0].n);
  assert.equal(n, 1);
});
