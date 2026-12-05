import test from 'node:test';
import assert from 'node:assert/strict';
import { S, M, makeToken, buy, sell, deposit, holdings, positions, pnlSol, equitySol, addOrder, processAutomation, curPreset, TPSL_OPTIONS, priceUsd } from '../js/core.js';

const fresh = () => { S.sol = 0; S.deposited = 0; S.positions = {}; S.trades = []; S.orders = []; M.tokens.clear(); };
const tok = (mc = 20000) => { const t = makeToken({ mc, age: 300 }); t.rug = false; t.dumping = 0; t.tax = 0.25; return t; };

test('deposit credits the ledger', () => { fresh(); deposit(5); assert.equal(S.sol, 5); assert.equal(S.deposited, 5); });

test('buy rejects when balance is insufficient', () => {
  fresh(); const t = tok(); const r = buy(t, 1);
  assert.equal(r.ok, false); assert.match(r.err, /Saldo/); assert.equal(S.sol, 0); assert.equal(holdings().length, 0);
});

test('buy validates amount', () => { fresh(); deposit(1); assert.equal(buy(tok(), 0).ok, false); assert.equal(buy(tok(), -1).ok, false); assert.equal(buy(tok(), NaN).ok, false); });

test('buy debits sol+fee, creates consistent position and trade record', () => {
  fresh(); deposit(5); const t = tok(); const pre = curPreset(); const fee = pre.prio + pre.tip;
  const r = buy(t, 0.1, { force: true });
  assert.ok(r.ok); const p = S.positions[t.id];
  assert.ok(Math.abs(S.sol - (5 - 0.1 - fee)) < 1e-9);
  assert.ok(p.qty > 0 && Math.abs(p.invested - (0.1 + fee)) < 1e-9 && p.buys === 1);
  assert.equal(S.trades[0].side, 'buy'); assert.equal(S.trades[0].tid, t.id);
});

test('token quantity respects tax and fill price', () => {
  fresh(); deposit(5); const t = tok(30000); const mc0 = t.mc; const price0 = priceUsd(t);
  const r = buy(t, 0.1, { force: true }); const usd = 0.1 * M.solUsd;
  assert.ok(r.qty <= (usd * (1 - 0.0025)) / price0 + 1e-6, 'qty cannot exceed tax-adjusted spot quantity');
  assert.ok(t.mc >= mc0, 'buying never lowers price');
});

test('full round-trip keeps ledger consistent (equity + pnl identities)', () => {
  fresh(); deposit(10); const t = tok(); const before = S.sol;
  buy(t, 0.5, { force: true }); const rs = sell(t, 100, { force: true });
  assert.ok(rs.ok); const p = S.positions[t.id];
  assert.equal(p.qty, 0);
  // cash identity: balance change equals realized PnL of the closed position
  assert.ok(Math.abs((S.sol - before) - pnlSol(p)) < 1e-9, 'cash delta == position pnl when closed');
  assert.ok(Math.abs(equitySol() - S.sol) < 1e-12, 'no holdings → equity == cash');
});

test('partial sell reduces quantity proportionally', () => {
  fresh(); deposit(10); const t = tok(); buy(t, 0.5, { force: true }); const q0 = S.positions[t.id].qty;
  sell(t, 25, { force: true }); assert.ok(Math.abs(S.positions[t.id].qty - q0 * 0.75) < q0 * 1e-9);
});

test('sell without position fails', () => { fresh(); assert.equal(sell(tok(), 50).ok, false); });

test('oversized order is rejected by slippage guard (non-forced)', () => {
  fresh(); deposit(1000); const t = tok(5000); const r = buy(t, 800);
  assert.equal(r.ok, false); assert.match(r.err, /Slippage/); assert.equal(S.sol, 1000);
});

test('rug pull blocks sells', () => {
  fresh(); deposit(5); const t = tok(); buy(t, 0.1, { force: true }); t.rug = true; t.dumping = 5;
  const r = sell(t, 100); assert.equal(r.ok, false); assert.match(r.err, /rug/i);
});

test('limit buy fills when MC falls to trigger', () => {
  fresh(); deposit(5); const t = tok(30000); addOrder({ tid: t.id, side: 'buy', mc: 20000, amount: 0.1, cond: '<=' });
  processAutomation(); assert.equal(S.orders.length, 1, 'not filled yet'); t.mc = 19000; processAutomation();
  assert.equal(S.orders.length, 0); assert.ok(S.positions[t.id].qty > 0);
});

test('TP rule sells configured share once price doubles', () => {
  fresh(); deposit(5); const t = tok(20000); curPreset().tpsl = 'a'; buy(t, 0.2, { force: true });
  const p = S.positions[t.id]; assert.ok(p.tpsl && p.tpsl.length === 1); const q0 = p.qty;
  t.mc = p.avgMc * 2.1; processAutomation();
  assert.ok(Math.abs(p.qty - q0 * 0.5) < q0 * 0.02, 'sold ~50%'); assert.ok(p.tpsl[0].done); processAutomation();
  assert.ok(Math.abs(p.qty - q0 * 0.5) < q0 * 0.02, 'rule fires only once');
});

test('SL rule exits the position on -50%', () => {
  fresh(); deposit(5); const t = tok(20000); curPreset().tpsl = 'c'; buy(t, 0.2, { force: true });
  const p = S.positions[t.id]; t.mc = p.avgMc * 0.4; processAutomation(); assert.equal(p.qty, 0);
});

test('TPSL options are well-formed', () => { for (const o of TPSL_OPTIONS) { assert.ok(o.rules.length); o.rules.forEach((r) => assert.ok(r.sell > 0 && r.sell <= 100 && r.at !== 0)); } });
