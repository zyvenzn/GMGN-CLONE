import test from 'node:test';
import assert from 'node:assert/strict';
import { mc, u, birth, latestTokenNo, isRug, rugAt, isDumping, taxBps, tokenMeta, tokenId, tokenNo, MKT, liqOfMc } from '../js/market.js';

test('u(n,k) deterministik dan berada di [0,1)', () => {
  for (let n = 0; n < 2000; n += 37) for (let k = 0; k < 40; k++) {
    const a = u(n, k);
    assert.equal(a, u(n, k));
    assert.ok(a >= 0 && a < 1, `u(${n},${k})=${a}`);
  }
});

test('mc deterministik, positif, >= 600, dan null sebelum token lahir', () => {
  const n = 1234;
  assert.equal(mc(n, birth(n) - 1), null);
  for (let a = 0; a < 700; a += 7) {
    const v = mc(n, birth(n) + a);
    assert.equal(v, mc(n, birth(n) + a));
    assert.ok(Number.isFinite(v) && v >= 600);
  }
});

test('token rug jatuh tajam setelah rugAt; non-rug tidak', () => {
  let rug = null, safe = null;
  for (let n = 0; n < 500 && !(rug !== null && safe !== null); n++) {
    if (isRug(n) && rug === null) rug = n;
    if (!isRug(n) && safe === null) safe = n;
  }
  const r = rugAt(rug);
  const before = mc(rug, birth(rug) + r - 1), after = mc(rug, birth(rug) + r + 60);
  // Anjlok >= 80%, atau mentok di lantai harga (600) bila sebelumnya sudah rendah.
  assert.ok(after < before && after <= Math.max(600, before * 0.2), `rug harus anjlok: ${before} -> ${after}`);
  // Pada token rug yang harganya tinggi, penurunan harus benar-benar tajam.
  let big = null;
  for (let n = 0; n < 500 && big === null; n++) if (isRug(n) && mc(n, birth(n) + rugAt(n) - 1) > 4000) big = n;
  assert.ok(big !== null);
  assert.ok(mc(big, birth(big) + rugAt(big) + 60) < mc(big, birth(big) + rugAt(big) - 1) * 0.2);
  assert.ok(isDumping(rug, birth(rug) + r + 5));
  assert.ok(!isDumping(rug, birth(rug) + r + 25));
  assert.ok(!isDumping(safe, birth(safe) + 100));
});

test('proporsi token rug mendekati 16%', () => {
  let c = 0; const N = 5000;
  for (let n = 0; n < N; n++) if (isRug(n)) c++;
  assert.ok(c / N > 0.12 && c / N < 0.20, `rug ratio ${c / N}`);
});

test('latestTokenNo konsisten dengan birth', () => {
  const t = MKT.epoch + 7 * 100 + 3;
  assert.equal(latestTokenNo(t), 100);
  assert.ok(birth(latestTokenNo(t)) <= t && birth(latestTokenNo(t) + 1) > t);
});

test('pajak token berasal dari daftar yang sah; likuiditas naik setelah graduasi', () => {
  for (let n = 0; n < 300; n++) assert.ok([10, 25, 30, 125, 125, 55].includes(taxBps(n)));
  assert.ok(liqOfMc(80000) / 80000 < liqOfMc(10000) / 10000);
});

test('tokenId/tokenNo bolak-balik dan menolak id asing', () => {
  assert.equal(tokenNo(tokenId(42)), 42);
  assert.equal(tokenNo('abc'), null);
  assert.equal(tokenNo('t-1'), null);
  assert.equal(tokenMeta(7).id, 't7');
});
