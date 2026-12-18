// Tes unit statistik performa Account (fungsi murni; tanpa DB/browser).
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, reconstruct, balanceSeries } from '../js/analytics.js';

const M = 60e3, t0 = 1_700_000_000_000;
const buy = (tid, qty, usdc, at) => ({ side: 'buy', tid, qty, usdc, net: -usdc, pnl: null, at });
const sell = (tid, qty, net, pnl, at) => ({ side: 'sell', tid, qty, usdc: net, net, pnl, at });

test('tanpa transaksi: semua metrik null/0 (tidak ada angka karangan)', () => {
  const A = analyze([]);
  assert.equal(A.edge.n, 0); assert.equal(A.edge.winRate, null); assert.equal(A.edge.profitFactor, null); assert.equal(A.edge.maxDrawdown, null);
  assert.equal(A.tilt.revenge, 0); assert.equal(A.tilt.z, null); assert.ok(A.hold.every((r) => r.trades === 0 && r.wr === null));
});

test('edge: win rate, profit factor, payoff, drawdown dari transaksi jual', () => {
  const tr = [buy('a', 100, 10, t0), sell('a', 100, 15, 5, t0 + 2 * M), buy('b', 100, 10, t0 + 3 * M), sell('b', 100, 7, -3, t0 + 20 * M), buy('c', 100, 10, t0 + 30 * M), sell('c', 100, 8, -2, t0 + 31 * M)];
  const e = analyze(tr).edge;
  assert.equal(e.n, 3); assert.ok(Math.abs(e.winRate - 100 / 3) < 1e-9);
  assert.ok(Math.abs(e.profitFactor - 5 / 5) < 1e-9);          // laba 5, rugi 3+2
  assert.ok(Math.abs(e.payoff - 50 / 25) < 1e-9);              // median W 50%, median L -25% (rata2 -30,-20)
  assert.equal(e.maxDrawdown, 5);                              // puncak +5 → turun ke 0
  assert.equal(e.var95, null);                                 // < 10 jual: tidak ditampilkan
});

test('hold-time & ukuran beli memakai FIFO; jual tanpa lot beli tidak dihitung (tidak menebak)', () => {
  const tr = [buy('a', 100, 10, t0), sell('a', 100, 12, 2, t0 + 5 * M), sell('x', 50, 9, 1, t0 + 6 * M) /* tanpa beli di data */];
  const A = analyze(tr);
  assert.equal(A.hold.find((r) => r.label === '1-10m').trades, 1);
  assert.equal(A.hold.reduce((a, r) => a + r.trades, 0), 1);
  assert.equal(A.size.find((r) => r.label === '5-25').trades, 1);
  assert.equal(A.edge.n, 2);                                   // tetap masuk statistik edge (pnl dari server)
});

test('revenge: beli ≤10 menit setelah jual rugi; streak benar', () => {
  const tr = [buy('a', 10, 10, t0), sell('a', 10, 6, -4, t0 + M), buy('b', 10, 20, t0 + 3 * M), sell('b', 10, 30, 10, t0 + 40 * M), buy('c', 10, 10, t0 + 80 * M), sell('c', 10, 5, -5, t0 + 90 * M)];
  const { tilt } = analyze(tr);
  assert.equal(tilt.revenge, 1); assert.equal(tilt.revengeWR, 100); assert.equal(tilt.baseWR, 0);                       // a (-4) dan c (-5) bukan revenge
  assert.equal(tilt.bestWin, 1); assert.equal(tilt.bestLoss, 1);
  assert.ok(tilt.tiltRatio > 1);                               // beli setelah rugi (20) lebih besar dari baseline (10)
});

test('balanceSeries eksak: titik akhir = saldo sekarang, titik awal = saldo sebelum trade pertama', () => {
  const tr = [buy('a', 1, 100, t0), sell('a', 1, 130, 30, t0 + M)];
  const s = balanceSeries(tr, 1030);
  assert.equal(s[0].v, 1000); assert.equal(s[1].v, 900); assert.equal(s.at(-1).v, 1030);
});

test('reconstruct: lot parsial dan histogram 12 bin', () => {
  const tr = [buy('a', 100, 10, t0), sell('a', 40, 6, 2, t0 + M), sell('a', 60, 5, -1, t0 + 2 * M)];
  const r = reconstruct(tr); assert.equal(r.sells.length, 2); assert.ok(Math.abs(r.buys[0].res - 1) < 1e-9);
  assert.equal(analyze(tr).bins.length, 12);
});
