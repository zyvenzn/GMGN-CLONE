import test from 'node:test';
import assert from 'node:assert/strict';
import { S, M, makeToken, buy, sell, deposit, addOrder, processAutomation, toggleFav } from '../js/core.js';
import { usd, num, sol, price, pct } from '../js/ui.js';

const fresh = () => { S.sol = 0; S.deposited = 0; S.positions = {}; S.trades = []; S.orders = []; S.favs = []; S.meta = {}; M.tokens.clear(); };
const tok = (mc = 20000) => { const t = makeToken({ mc, age: 300 }); t.rug = false; t.dumping = 0; t.tax = 0.25; return t; };

test('sell rejects NaN / zero / negative percentages without touching the ledger', () => {
  fresh(); deposit(5); const t = tok(); assert.ok(buy(t, 0.1, { force: true }).ok);
  const before = JSON.stringify([S.sol, S.positions, S.trades.length]);
  for (const bad of [NaN, 0, -10, Infinity, undefined]) assert.equal(sell(t, bad, { force: true }).ok, false);
  assert.equal(JSON.stringify([S.sol, S.positions, S.trades.length]), before);
  assert.ok(Number.isFinite(S.sol));
});

test('buy rejects Infinity and tokens that no longer exist', () => {
  fresh(); deposit(5); const t = tok();
  assert.equal(buy(t, Infinity, { force: true }).ok, false);
  M.tokens.delete(t.id); assert.equal(buy(t, 0.1, { force: true }).ok, false);
  assert.equal(S.sol, 5);
});

test('TP/SL and limit sells do not execute while the pool is being rugged, and retry afterwards', () => {
  fresh(); deposit(5); const t = tok(); t.tax = 0; buy(t, 0.5, { force: true });
  S.positions[t.id].tpsl = [{ at: -10, sell: 100, done: false }];
  t.rug = true; t.dumping = 5; t.mc *= 0.5;
  processAutomation();
  assert.ok(S.positions[t.id].qty > 0, 'position must remain while dumping');
  assert.equal(S.positions[t.id].tpsl[0].done, false, 'rule must stay armed');
  t.dumping = 0; processAutomation();
  assert.equal(S.positions[t.id].qty, 0, 'rule fires once the pool is tradable');
});

test('limit order stays pending during a rug and is kept for the next tick', () => {
  fresh(); deposit(5); const t = tok(); t.tax = 0; buy(t, 0.5, { force: true });
  addOrder({ tid: t.id, side: 'sell', mc: 1, amount: 100, cond: '>=' });
  t.rug = true; t.dumping = 3; processAutomation();
  assert.equal(S.orders.length, 1); t.dumping = 0; processAutomation(); assert.equal(S.orders.length, 0);
});

test('orders and favorites remember token identity so they survive a reload', () => {
  fresh(); const t = tok(); toggleFav(t); addOrder({ tid: t.id, side: 'buy', mc: 5000, amount: 0.1, cond: '<=' });
  assert.equal(S.meta[t.id].sym, t.sym); assert.ok(S.favs.includes(t.id));
  assert.equal(toggleFav(t), false); assert.equal(S.favs.length, 0);
});

test('compact formatters never print four digits before a unit', () => {
  assert.equal(usd(999.996), '$1.00K'); assert.equal(usd(999999), '$1.00M'); assert.equal(usd(999_999_999), '$1.00B');
  assert.equal(usd(-0.001), '$0.00'); assert.equal(usd(NaN), '$0.00'); assert.equal(num(999999), '1.00M');
  assert.equal(usd(1234.5), '$1.23K'); assert.equal(usd(150000), '$150.0K');
});

test('sol() does not strip zeros from integers and has no negative zero', () => {
  assert.equal(sol(100, 0), '100'); assert.equal(sol(10), '10'); assert.equal(sol(0.5), '0.5'); assert.equal(sol(-0.00000001), '0'); assert.equal(sol(NaN), '0');
});

test('price() and pct() handle rounding carry and NaN', () => {
  assert.equal(price(0.00009999999), '$0.0₃1000'); assert.equal(price(NaN), '$0'); assert.equal(pct(NaN), '0.00%');
  assert.equal(price(0.00001739), '$0.0₄1739'); assert.equal(price(0.0000123), '$0.0₄1230'); assert.equal(price(0.0099999), '$0.0100');
});

test('fuzz: random buys/sells keep the ledger finite, non-negative and self-consistent', () => {
  fresh(); deposit(50); const toks = [tok(8000), tok(30000), tok(150000)]; toks.forEach((t) => { t.tax = 0.25; });
  let seed = 12345; const r = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  let spent = 0, got = 0;
  for (let i = 0; i < 400; i++) {
    const t = toks[Math.floor(r() * toks.length)];
    if (r() < 0.55) { const a = +(r() * 0.5).toFixed(3) || 0.01; const before = S.sol; const res = buy(t, a, { force: true }); if (res.ok) spent += before - S.sol; }
    else { const before = S.sol; const res = sell(t, [10, 25, 50, 100, 150, -5, NaN][Math.floor(r() * 7)], { force: true }); if (res.ok) got += S.sol - before; }
    assert.ok(Number.isFinite(S.sol) && S.sol >= 0, 'sol finite and >= 0 at step ' + i);
    for (const p of Object.values(S.positions)) assert.ok(Number.isFinite(p.qty) && p.qty >= 0 && Number.isFinite(p.invested) && p.sold >= 0);
  }
  assert.ok(Math.abs(S.sol - (50 - spent + got)) < 1e-6, 'balance equals deposits - spend + proceeds');
});
