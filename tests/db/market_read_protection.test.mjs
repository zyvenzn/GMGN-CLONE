// 1.4.5: rate limit baca per akun + cache agregat singkat bersama untuk RPC market activity.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, asUser, q1, expectError, buy, liveToken, uuid } from './helpers.mjs';
import { checkInvariants, assertInvariants } from './invariants.mjs';

let db, pool, base;
before(async () => { if (!SKIP) { db = await createTestDb('mktrp'); pool = db.pool; base = await liveToken(pool, 40); } });
after(async () => { if (db) { assertInvariants(assert, await checkInvariants(pool)); await db.drop(); } });

const cfg = (k, v) => pool.query('update rift_config set value=$2 where key=$1', [k, v]);
const call = (uid, sql, params = []) => asUser(pool, uid, async (c) => (await c.query(sql, params)).rows[0].r);
const trend = (u, w = '1h', l = 20) => call(u, 'select public.rift_market_trending($1,$2) r', [w, l]);
const act = (u, w, toks) => call(u, 'select public.rift_market_activity($1,$2::bigint[]) r', [w, toks]);
const hot = (u, w = '1h', l = 20) => call(u, 'select public.rift_market_hot_searches($1,$2) r', [w, l]);
// hindari melintasi batas menit (penghitung memakai jendela tetap per menit)
async function safeMinute() { const s = Number((await q1(pool, 'select extract(second from clock_timestamp()) s')).s); if (s > 48) await new Promise((r) => setTimeout(r, (61 - s) * 1000)); }
const snap = async () => JSON.stringify([(await pool.query('select account_id, available from rift_balances order by 1')).rows, (await pool.query('select count(*) n, coalesce(sum(amount),0) s from rift_ledger_entries')).rows, (await pool.query('select account_id, token_no, qty from rift_positions order by 1,2')).rows, (await pool.query('select count(*) n from rift_trades')).rows]);

test('katalog: tabel penghitung & cache tertutup untuk klien; fungsi baru tidak bisa dieksekusi PUBLIC/anon/authenticated', { skip: SKIP }, async () => {
  for (const t of ['rift_read_counters', 'rift_market_cache']) {
    assert.equal((await q1(pool, 'select relrowsecurity r from pg_class where relname=$1', [t])).r, true);
    assert.deepEqual((await pool.query("select 1 from information_schema.role_table_grants where table_name=$1 and grantee in ('anon','authenticated','public')", [t])).rows, []);
  }
  const u = await signUp(pool);
  for (const t of ['rift_read_counters', 'rift_market_cache']) await assert.rejects(asUser(pool, u, (c) => c.query(`select * from ${t}`)), /permission denied/);
  for (const f of ['read_guard(uuid, boolean)', 'cache_get(text)', 'cache_put(text, jsonb)', 'cache_key(text, text, text)']) {
    const r = await q1(pool, `select has_function_privilege('anon','rift_private.${f}','execute') a, has_function_privilege('authenticated','rift_private.${f}','execute') b, has_function_privilege('public','rift_private.${f}','execute') c`);
    assert.deepEqual([r.a, r.b, r.c], [false, false, false], f);
  }
});

test('rate limit baca: batas total per menit per akun; akun lain tidak terpengaruh; reset di menit berikutnya', { skip: SKIP }, async () => {
  await safeMinute(); await cfg('read_rate_limit_per_min', 5); await cfg('read_heavy_limit_per_min', 3);
  const a = await signUp(pool), b = await signUp(pool);
  for (let i = 0; i < 5; i++) await trend(a);
  await expectError(trend(a), 'rate_limited'); await expectError(hot(a), 'rate_limited'); await expectError(act(a, '1h', [base]), 'rate_limited'); // semua RPC baca berbagi batas
  await trend(b); // akun lain bebas
  await pool.query("update rift_read_counters set bucket = bucket - interval '1 minute'"); // menit berikutnya
  await trend(a);
  assert.ok(Number((await q1(pool, 'select count(*) n from rift_read_counters')).n) >= 2);
});

test('rate limit berbobot: jendela 6h/24h punya batas sendiri yang lebih ketat; 1h tidak terpengaruh', { skip: SKIP }, async () => {
  await safeMinute(); await cfg('read_rate_limit_per_min', 50); await cfg('read_heavy_limit_per_min', 3);
  const a = await signUp(pool);
  await trend(a, '24h'); await hot(a, '6h'); await act(a, '24h', [base]);
  await expectError(trend(a, '24h'), 'rate_limited'); await expectError(act(a, '6h', [base]), 'rate_limited');
  await trend(a, '1h'); await trend(a, '5m'); await hot(a, '1m'); // jendela ringan masih boleh
});

test('rate limit konkurensi: 30 panggilan paralel dengan batas 10 => tepat 10 berhasil', { skip: SKIP }, async () => {
  await safeMinute(); await cfg('read_rate_limit_per_min', 10); await cfg('read_heavy_limit_per_min', 30);
  const a = await signUp(pool);
  const res = await Promise.allSettled(Array.from({ length: 30 }, (_, i) => trend(a, '1h', 1 + (i % 5))));
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 10);
  assert.equal(res.filter((r) => r.status === 'rejected' && /rate_limited/.test(String(r.reason.message))).length, 20);
});

test('input tidak valid ditolak sebelum rate limit dan tidak mengonsumsi kuota', { skip: SKIP }, async () => {
  await safeMinute(); await cfg('read_rate_limit_per_min', 3); const a = await signUp(pool);
  for (let i = 0; i < 6; i++) { await expectError(trend(a, 'bad'), 'invalid_window'); await expectError(trend(a, '1h', 0), 'invalid_limit'); await expectError(act(a, '1h', [-1]), 'invalid_tokens'); }
  for (let i = 0; i < 3; i++) await trend(a);
  await expectError(trend(a), 'rate_limited');
});

test('trading tidak terpengaruh rate limit baca; baca tidak mengubah saldo/ledger/posisi', { skip: SKIP }, async () => {
  await safeMinute(); await cfg('read_rate_limit_per_min', 2); const a = await signUp(pool);
  await trend(a); await trend(a); await expectError(trend(a), 'rate_limited');
  const before_ = await snap();
  await buy(pool, a, base + 1, 25, uuid()); // tetap bisa trading walau kuota baca habis
  const after_ = JSON.parse(await snap()); assert.equal(after_[3][0].n, '1');
  await cfg('read_rate_limit_per_min', 1000); const s1 = await snap(); for (let i = 0; i < 5; i++) { await trend(a); await act(a, '24h', [base + 1]); await hot(a); } assert.equal(await snap(), s1);
  assert.notEqual(before_, s1);
});

test('cache: hasil identik dipakai bersama dalam TTL, lalu dihitung ulang; window & token berbeda tidak tercampur', { skip: SKIP }, async () => {
  await cfg('read_rate_limit_per_min', 1000); await cfg('read_heavy_limit_per_min', 1000); await cfg('read_cache_ttl_sec', 5);
  await pool.query('truncate rift_market_cache');
  const a = await signUp(pool), b = await signUp(pool), T = base + 2, T2 = base + 3;
  const r1 = await act(a, '1h', [T]); assert.equal(r1.tokens[0].txs, 0);
  await buy(pool, b, T, 30, uuid());
  const r2 = await act(b, '1h', [T]); // akun lain, parameter sama => dari cache (belum melihat trade)
  assert.equal(r2.tokens[0].txs, 0); assert.deepEqual(r2, r1);
  const rW = await act(a, '24h', [T]); assert.equal(rW.tokens[0].txs, 1, 'window lain = kunci lain, hasil segar'); assert.equal(rW.window, '24h');
  const rT = await act(a, '1h', [T, T2]); assert.equal(rT.tokens.length, 2, 'daftar token lain = kunci lain');
  assert.equal(rT.tokens.find((x) => Number(x.token_no) === T).txs, 1);
  assert.equal((await act(a, '1h', [T2, T, T])).tokens.length, 2); // urutan/duplikat dinormalisasi ke kunci yang sama
  await pool.query("update rift_market_cache set computed_at = computed_at - interval '10 seconds'"); // TTL lewat
  assert.equal((await act(b, '1h', [T])).tokens[0].txs, 1, 'dihitung ulang setelah TTL');
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_market_cache')).n), 3);
});

test('cache: tidak memuat data akun/UUID; sama untuk semua akun; tidak bocor lintas akun', { skip: SKIP }, async () => {
  await cfg('read_cache_ttl_sec', 5); await pool.query('truncate rift_market_cache');
  const a = await signUp(pool), b = await signUp(pool), T = base + 4;
  await buy(pool, a, T, 10, uuid()); await buy(pool, b, T, 10, uuid());
  await trend(a, '1h', 50); await hot(a); await act(a, '1h', [T]);
  const rows = (await pool.query('select key, payload::text p from rift_market_cache')).rows; assert.equal(rows.length, 3);
  const ids = (await pool.query('select id::text from rift_accounts union select user_id::text from rift_accounts')).rows.map((r) => r.id);
  for (const r of rows) { assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-/.test(r.p + r.key), 'tidak ada UUID'); for (const id of ids) assert.ok(!r.p.includes(id)); }
  assert.deepEqual(await trend(b, '1h', 50), await trend(a, '1h', 50));
  assert.ok(rows.every((r) => /^(act|trend|hot)\|(1m|5m|1h|6h|24h)\|[0-9a-f]{64}$/.test(r.key)));
});

test('cache single-flight: 20 panggilan paralel identik => satu perhitungan (as_of sama), satu baris', { skip: SKIP }, async () => {
  await cfg('read_cache_ttl_sec', 5); await pool.query('truncate rift_market_cache'); const us = []; for (let i = 0; i < 20; i++) us.push(await signUp(pool));
  const res = await Promise.all(us.map((u) => trend(u, '24h', 7)));
  assert.equal(new Set(res.map((r) => r.as_of)).size, 1);
  assert.equal(Number((await q1(pool, "select count(*) n from rift_market_cache where key like 'trend|24h|%'")).n), 1);
});

test('cache: TTL 0 menonaktifkan (selalu segar, tidak menulis); baris > 2 menit dibersihkan', { skip: SKIP }, async () => {
  await cfg('read_cache_ttl_sec', 0); await pool.query('truncate rift_market_cache');
  const a = await signUp(pool), T = base + 5;
  assert.equal((await act(a, '1h', [T])).tokens[0].txs, 0); await buy(pool, a, T, 10, uuid()); assert.equal((await act(a, '1h', [T])).tokens[0].txs, 1);
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_market_cache')).n), 0);
  await cfg('read_cache_ttl_sec', 5);
  await pool.query("insert into rift_market_cache(key, payload, computed_at) values ('old|1h|x', '{}', now() - interval '3 minutes')");
  await act(a, '1h', [T + 1]);
  assert.equal(Number((await q1(pool, "select count(*) n from rift_market_cache where key='old|1h|x'")).n), 0);
});
