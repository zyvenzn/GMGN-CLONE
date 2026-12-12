// Paritas rumus pasar JS (js/market.js) <-> SQL (rift_private.token_mc). Jika berbeda,
// chart klien akan menampilkan harga yang tidak sama dengan harga eksekusi server.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb } from './helpers.mjs';
import { mc, u, isDumping, taxBps, birth } from '../../js/market.js';

let db;
before(async () => { if (!SKIP) db = await createTestDb('parity'); });
after(async () => { if (db) await db.drop(); });

test('mkt_u identik', { skip: SKIP }, async () => {
  for (let n = 0; n < 400; n += 13) for (let k = 0; k < 40; k += 3) {
    const r = await db.pool.query('select rift_private.mkt_u($1::bigint,$2::int) as v', [n, k]);
    assert.equal(Number(r.rows[0].v), u(n, k), `u(${n},${k})`);
  }
});

test('token_mc identik (toleransi relatif 1e-9) di banyak token dan umur', { skip: SKIP }, async () => {
  let checked = 0;
  for (const n of [0, 1, 2, 3, 17, 255, 4096, 74063, 99999, 123456]) {
    for (const age of [0, 1, 5, 33, 59.5, 60, 125, 300, 499, 500, 520, 800, 5000]) {
      const t = birth(n) + age;
      const r = await db.pool.query('select rift_private.token_mc($1::bigint,$2::double precision) as v', [n, t]);
      const sqlV = Number(r.rows[0].v), jsV = mc(n, t);
      assert.ok(Math.abs(sqlV - jsV) / jsV < 1e-9, `n=${n} age=${age} sql=${sqlV} js=${jsV}`);
      checked++;
    }
  }
  assert.ok(checked >= 100);
});

test('token belum lahir -> null di SQL dan JS; dumping & pajak identik', { skip: SKIP }, async () => {
  const r = await db.pool.query('select rift_private.token_mc(5::bigint, $1::double precision) as v', [birth(5) - 1]);
  assert.equal(r.rows[0].v, null);
  for (let n = 0; n < 300; n++) {
    const t = birth(n) + 60 + 440 * u(n, 12) + 5;
    const d = await db.pool.query('select rift_private.token_is_dumping($1::bigint,$2::double precision) as d, rift_private.token_tax_bps($1::bigint) as tax', [n, t]);
    assert.equal(d.rows[0].d, isDumping(n, t), `dumping n=${n}`);
    assert.equal(d.rows[0].tax, taxBps(n), `tax n=${n}`);
  }
});

test('token rug berumur jam–hari: token_mc tidak melempar underflow dan tetap identik dengan JS', { skip: SKIP }, async () => {
  let rugs = 0;
  for (let n = 0; n < 3000 && rugs < 40; n++) {
    if (!(u(n, 11) < 0.16)) continue; rugs++;
    for (const age of [3600, 6000, 7000, 12000, 86400, 400000]) {
      const t = birth(n) + age;
      const r = await db.pool.query('select rift_private.token_mc($1::bigint,$2::double precision) as v', [n, t]);
      assert.ok(Math.abs(Number(r.rows[0].v) - mc(n, t)) / mc(n, t) < 1e-9, `n=${n} age=${age}`);
    }
  }
  assert.ok(rugs >= 40);
  // sapuan: tidak ada token (umur apa pun) yang membuat token_mc melempar
  const bad = await db.pool.query(`select count(*)::int n from (select n, rift_private.token_mc(n, rift_private.mkt_birth(n) + 90000) v from generate_series(0, 4000) n) x where v is null`);
  assert.equal(bad.rows[0].n, 0);
});
