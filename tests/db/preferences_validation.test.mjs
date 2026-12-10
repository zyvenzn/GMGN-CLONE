import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, asUser, expectError, state } from './helpers.mjs';
import { checkInvariants, assertInvariants } from './invariants.mjs';
import { AGES, SORTS, DIRS, PLATFORMS, FLAGS, RANGE_LIMITS, nsOk, emptyFilter } from '../../js/prefs-spec.js';

let db, pool;
before(async () => { if (!SKIP) { db = await createTestDb('prefval'); pool = db.pool; } });
after(async () => { if (db) { assertInvariants(assert, await checkInvariants(pool)); await db.drop(); } });

const get = (u) => asUser(pool, u, async (c) => (await c.query('select public.rift_get_preferences() r')).rows[0].r);
const set = (u, patch, v = null) => asUser(pool, u, async (c) => (await c.query('select public.rift_set_preferences($1::jsonb,$2) r', [JSON.stringify(patch), v])).rows[0].r);
const bad = (u, patch) => expectError(set(u, patch), 'invalid_preferences');
const F = (o) => ({ ...emptyFilter(), ...o });

test('spesifikasi klien == server: semua nilai sah diterima (age, sort, dir, platform, flag, kunci rentang)', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  for (const age of AGES) await set(u, { discover: { age } });
  for (const [sort] of SORTS) await set(u, { discover: { sort } });
  for (const dir of DIRS) await set(u, { discover: { dir } });
  await set(u, { discover: { filter: F({ platforms: PLATFORMS, flags: FLAGS }) } });
  for (const [k, max] of Object.entries(RANGE_LIMITS)) {
    await set(u, { trenches: { filter: F({ ranges: { [k]: { min: 0, max } } }) } });
    assert.ok(nsOk('trenches', { filter: F({ ranges: { [k]: { min: 0, max } } }) }));
  }
});

test('nilai tak dikenal ditolak server (dan juga oleh validator klien yang sama)', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  const cases = [
    { discover: { age: '2h' } }, { discover: { age: 5 } }, { discover: { sort: 'drop table' } }, { discover: { sort: null } },
    { discover: { dir: 'up' } }, { discover: { surprise: 1 } }, { discover: { filter: 'x' } }, { discover: { filter: { foo: 1 } } },
    { discover: { filter: F({ platforms: ['Bukan Platform'] }) } }, { discover: { filter: F({ platforms: ['Bonk', 'Bonk'] }) } },
    { discover: { filter: F({ platforms: 'Bonk' }) } }, { discover: { filter: F({ flags: ['evil'] }) } },
    { discover: { filter: F({ ranges: { nope: { min: 1 } } }) } }, { discover: { filter: F({ ranges: { mc: { min: -1 } } }) } },
    { discover: { filter: F({ ranges: { mc: { min: 10, max: 5 } } }) } }, { discover: { filter: F({ ranges: { mc: { min: '5' } } }) } },
    { discover: { filter: F({ ranges: { mc: { avg: 5 } } }) } }, { discover: { filter: F({ ranges: { dev: { max: 101 } } }) } },
    { discover: { filter: F({ ranges: { age: { max: 525601 } } }) } }, { discover: { filter: F({ ranges: { mc: 5 } }) } },
    { trenches: { sort: 'vol' } }, { trenches: { filter: F({ ranges: { liq: { min: 2e9 } } }) } },
  ];
  for (const c of cases) {
    await bad(u, c);
    const [ns, val] = Object.entries(c)[0];
    assert.equal(nsOk(ns, val), false, 'validator klien harus ikut menolak: ' + JSON.stringify(c));
  }
  assert.deepEqual((await get(u)).data, {}, 'tidak ada yang tersimpan dari patch yang ditolak');
});

test('validasi atas hasil gabungan: patch sah tidak boleh menghasilkan data rusak; patch ditolak tidak mengubah versi', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await set(u, { discover: { age: '5m', sort: 'vol', dir: 'asc' } });
  const v1 = (await get(u)).version;
  await bad(u, { discover: { sort: 'nope', dir: 'asc' } });
  const r = await get(u);
  assert.equal(r.version, v1); assert.deepEqual(r.data.discover, { age: '5m', sort: 'vol', dir: 'asc' });
  // merge per namespace: age tidak hilang saat sort diubah
  assert.deepEqual((await set(u, { discover: { sort: 'mc' } })).data.discover, { age: '5m', sort: 'mc', dir: 'asc' });
});

test('isolasi antar akun: pengaturan A tidak terlihat/mempengaruhi B; persisten antar "sesi"', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool);
  await set(a, { discover: { age: '24h', sort: 'liq', dir: 'asc', filter: F({ ranges: { liq: { min: 10 } }, platforms: ['Bonk'] }) }, trenches: { filter: F({ flags: ['rug'] }) } });
  assert.deepEqual((await get(b)).data, {});
  await set(b, { discover: { age: '1m' } });
  const ra = await get(a), rb = await get(b);
  assert.equal(ra.data.discover.age, '24h'); assert.equal(rb.data.discover.age, '1m');
  assert.deepEqual(ra.data.trenches.filter.flags, ['rug']); assert.equal(rb.data.trenches, undefined);
  // sesi baru (koneksi/transaksi baru) membaca hal yang sama
  assert.deepEqual((await get(a)).data, ra.data);
});

test('konkurensi: patch paralel pada namespace berbeda tidak saling menghapus; versi konflik ditolak', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await Promise.all([set(u, { discover: { age: '6h' } }), set(u, { trenches: { filter: F({ flags: ['x'] }) } }), set(u, { discover: { dir: 'asc' } })]);
  const r = await get(u);
  assert.equal(r.data.discover.age, '6h'); assert.equal(r.data.discover.dir, 'asc'); assert.deepEqual(r.data.trenches.filter.flags, ['x']);
  assert.equal(r.version, 3);
  await expectError(set(u, { discover: { age: '1m' } }, r.version - 1), 'version_conflict');
});

test('pengaturan tidak memengaruhi saldo/ledger', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await set(u, { discover: { sort: 'txs' } });
  assert.equal(Number((await state(pool, u)).balance.available), 1000);
});
