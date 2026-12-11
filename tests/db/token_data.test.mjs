// Phase 2: RPC data token (pemegang / trader / transaksi) — sumber rift_positions & rift_trades, anonim, konsisten dengan market_activity.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, asUser, q1, expectError, buy, sell, liveToken, uuid } from './helpers.mjs';
import { checkInvariants, assertInvariants } from './invariants.mjs';

let db, pool, base;
before(async () => { if (!SKIP) { db = await createTestDb('tokdata'); pool = db.pool; await pool.query("update rift_config set value=0 where key='read_cache_ttl_sec'"); await pool.query("update rift_config set value=100000 where key in ('read_rate_limit_per_min','read_heavy_limit_per_min')"); base = await liveToken(pool, 60); } });
after(async () => { if (db) { assertInvariants(assert, await checkInvariants(pool)); await db.drop(); } });

let nextTok = 0; const tok = () => base + (nextTok++);
const rpc = (uid, sql, params = []) => asUser(pool, uid, async (c) => (await c.query(sql, params)).rows[0].r);
const holders = (u, t, l = 20) => rpc(u, 'select public.rift_token_holders($1::bigint,$2) r', [t, l]);
const traders = (u, t, w = '24h', l = 20) => rpc(u, 'select public.rift_token_traders($1::bigint,$2,$3) r', [t, w, l]);
const trades = (u, t, l = 30) => rpc(u, 'select public.rift_token_trades($1::bigint,$2) r', [t, l]);
const act = (u, w, toks) => rpc(u, 'select public.rift_market_activity($1,$2::bigint[]) r', [w, toks]);
const row = (r, t) => r.tokens.find((x) => Number(x.token_no) === t);
const snap = async () => JSON.stringify([(await pool.query('select account_id, available from rift_balances order by 1')).rows, (await pool.query('select count(*) n, coalesce(sum(amount),0) s from rift_ledger_entries')).rows, (await pool.query('select account_id, token_no, qty from rift_positions order by 1,2')).rows, (await pool.query('select count(*) n from rift_trades')).rows]);
const leaks = (o) => { const s = JSON.stringify(o); return /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(s) || /account_id|user_id|email/i.test(s); };

test('tanpa data: token tanpa trade/posisi mengembalikan nol/kosong (bukan error, bukan data palsu)', { skip: SKIP }, async () => {
  const u = await signUp(pool), T = tok();
  const h = await holders(u, T), t = await traders(u, T), x = await trades(u, T);
  assert.equal(h.total_holders, 0); assert.deepEqual(h.holders, []);
  assert.equal(t.total_traders, 0); assert.deepEqual(t.traders, []);
  assert.deepEqual(x.trades, []);
});

test('holder = akun dengan posisi aktif; setelah dijual habis tidak dihitung', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool), T = tok();
  await buy(pool, a, T, 100, uuid()); await buy(pool, b, T, 300, uuid());
  let h = await holders(a, T);
  assert.equal(h.total_holders, 2); assert.equal(h.holders.length, 2);
  assert.ok(Number(h.holders[0].qty) > Number(h.holders[1].qty)); assert.equal(h.holders[0].rank, 1);
  assert.equal(h.holders[0].is_me, false); assert.equal(h.holders[1].is_me, true);
  assert.ok(Math.abs(h.holders.reduce((s, r) => s + Number(r.share_pct), 0) - 100) < 0.01);
  await sell(pool, b, T, { pct: 100 }, uuid()); // posisi b tertutup (baris qty=0 tetap ada)
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_positions where token_no=$1 and qty=0', [T])).n), 1);
  h = await holders(a, T);
  assert.equal(h.total_holders, 1); assert.equal(h.holders.length, 1); assert.equal(h.holders[0].is_me, true);
  assert.equal(Number(h.holders[0].share_pct), 100);
});

test('holder: limit membatasi baris tetapi total tetap seluruh pemegang', { skip: SKIP }, async () => {
  const T = tok(); const us = [];
  for (let i = 0; i < 4; i++) { const u = await signUp(pool); us.push(u); await buy(pool, u, T, 50 * (i + 1), uuid()); }
  const h = await holders(us[0], T, 2);
  assert.equal(h.total_holders, 4); assert.equal(h.holders.length, 2); assert.deepEqual(h.holders.map((r) => r.rank), [1, 2]);
});

test('trader: akun berbeda dengan fill sukses; kegagalan & replay idempoten tidak dihitung ganda', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool), c = await signUp(pool), T = tok();
  await buy(pool, a, T, 100, uuid()); await buy(pool, a, T, 100, uuid()); // satu akun, dua tx
  const k = uuid(); await buy(pool, b, T, 50, k); await buy(pool, b, T, 50, k); // replay = 1 trade
  await expectError(buy(pool, c, T, 99999, uuid()), 'insufficient_balance'); // gagal: c bukan trader
  const r = await traders(a, T);
  assert.equal(r.total_traders, 2); assert.equal(r.traders.length, 2);
  const me = r.traders.find((x) => x.is_me); assert.equal(me.txs, 2); assert.equal(me.buys, 2); assert.equal(me.sells, 0); assert.equal(Number(me.buy_usdc), 200);
  const other = r.traders.find((x) => !x.is_me); assert.equal(other.txs, 1);
  assert.equal(r.traders[0].rank, 1); assert.ok(Number(r.traders[0].volume_usdc) >= Number(r.traders[1].volume_usdc));
  await sell(pool, a, T, { pct: 50 }, uuid());
  const r2 = await traders(a, T); const me2 = r2.traders.find((x) => x.is_me);
  assert.equal(me2.sells, 1); assert.equal(me2.txs, 3); assert.ok(Number(me2.sell_usdc) > 0);
});

test('trader: jendela waktu menyaring trade lama; jendela tidak valid ditolak', { skip: SKIP }, async () => {
  const a = await signUp(pool), T = tok();
  await buy(pool, a, T, 100, uuid());
  assert.equal((await traders(a, T, '1m')).total_traders, 1);
  await pool.query("alter table rift_trades disable trigger rift_trades_no_update");
  await pool.query("update rift_trades set created_at = created_at - interval '2 hours' where token_no=$1", [T]);
  await pool.query("alter table rift_trades enable trigger rift_trades_no_update");
  assert.equal((await traders(a, T, '1h')).total_traders, 0);
  assert.equal((await traders(a, T, '6h')).total_traders, 1);
  await expectError(traders(a, T, '7d'), 'invalid_window'); await expectError(traders(a, T, null), 'invalid_window');
});

test('transaksi: trade nyata terbaru, anonim, indeks trader padat per-respons, is_me benar', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool), T = tok();
  await buy(pool, a, T, 100, uuid()); await buy(pool, b, T, 200, uuid()); await sell(pool, a, T, { pct: 50 }, uuid());
  const x = await trades(b, T);
  assert.equal(x.trades.length, 3);
  assert.deepEqual(x.trades.map((r) => r.side), ['sell', 'buy', 'buy']); // terbaru dulu
  assert.deepEqual(x.trades.map((r) => r.is_me), [false, true, false]);
  assert.deepEqual([...new Set(x.trades.map((r) => r.trader))].sort(), [1, 2]);
  assert.equal(x.trades[0].trader, x.trades[2].trader); // akun a konsisten dalam satu respons
  assert.equal(Number(x.trades[2].usd), 100); assert.ok(Number(x.trades[0].mc) > 0 && Number(x.trades[0].qty) > 0);
  const lim = await trades(b, T, 1); assert.equal(lim.trades.length, 1);
});

test('konsistensi: total holders/traders identik dengan rift_market_activity (definisi tunggal)', { skip: SKIP }, async () => {
  const us = []; const T = tok(), T2 = tok();
  for (let i = 0; i < 3; i++) { const u = await signUp(pool); us.push(u); await buy(pool, u, T, 80, uuid()); }
  await buy(pool, us[0], T2, 60, uuid()); await sell(pool, us[0], T2, { pct: 100 }, uuid());
  await sell(pool, us[2], T, { pct: 100 }, uuid());
  for (const tk of [T, T2]) for (const w of ['1m', '1h', '24h']) {
    const m = row(await act(us[0], w, [tk]), tk);
    assert.equal((await holders(us[0], tk)).total_holders, m.holders, `holders ${tk}`);
    assert.equal((await traders(us[0], tk, w)).total_traders, m.traders, `traders ${tk} ${w}`);
  }
});

test('privasi & isolasi: tidak ada UUID/identitas di keluaran; akun lain tidak bisa menyamar is_me', { skip: SKIP }, async () => {
  const a = await signUp(pool, 'privacy-a@t.io'), b = await signUp(pool, 'privacy-b@t.io'), T = tok();
  await buy(pool, a, T, 100, uuid()); await buy(pool, b, T, 100, uuid());
  for (const o of [await holders(a, T), await traders(a, T), await trades(a, T)]) assert.equal(leaks(o), false);
  const ma = (await trades(a, T)).trades.filter((r) => r.is_me).length, mb = (await trades(b, T)).trades.filter((r) => r.is_me).length;
  assert.equal(ma, 1); assert.equal(mb, 1);
  assert.equal((await holders(a, T)).holders.filter((r) => r.is_me).length, 1);
});

test('read-only: RPC tidak mengubah saldo/ledger/posisi/trade', { skip: SKIP }, async () => {
  const a = await signUp(pool), T = tok(); await buy(pool, a, T, 100, uuid());
  const before_ = await snap();
  await holders(a, T); await traders(a, T); await trades(a, T);
  assert.equal(await snap(), before_);
});

test('keamanan: anon/PUBLIC tidak bisa eksekusi; tanpa sesi ditolak; input tidak valid ditolak', { skip: SKIP }, async () => {
  for (const f of ['rift_token_holders(bigint, integer)', 'rift_token_traders(bigint, text, integer)', 'rift_token_trades(bigint, integer)']) {
    const r = await q1(pool, `select has_function_privilege('anon','public.${f}','execute') a, has_function_privilege('public','public.${f}','execute') p, has_function_privilege('authenticated','public.${f}','execute') u`);
    assert.deepEqual([r.a, r.p, r.u], [false, false, true], f);
  }
  const g = await q1(pool, "select has_function_privilege('authenticated','rift_private.token_check(bigint)','execute') a");
  assert.equal(g.a, false);
  await expectError(asUser(pool, null, (c) => c.query('select public.rift_token_holders(1,5)')), 'not_authenticated');
  const u = await signUp(pool);
  for (const bad of [-1, null, '9007199254740992']) {
    await expectError(holders(u, bad), 'invalid_token'); await expectError(traders(u, bad), 'invalid_token'); await expectError(trades(u, bad), 'invalid_token');
  }
  for (const l of [0, 51, -3, null]) { await expectError(holders(u, base, l), 'invalid_limit'); await expectError(trades(u, base, l), 'invalid_limit'); }
});

test('rate limit baca berlaku (berbagi penghitung dengan RPC pasar)', { skip: SKIP }, async () => {
  const s = Number((await q1(pool, 'select extract(second from clock_timestamp()) s')).s); if (s > 50) await new Promise((r) => setTimeout(r, (61 - s) * 1000));
  await pool.query("update rift_config set value=3 where key='read_rate_limit_per_min'");
  const u = await signUp(pool);
  await holders(u, base); await traders(u, base, '1h'); await trades(u, base);
  await expectError(holders(u, base), 'rate_limited');
  await pool.query("update rift_config set value=100000 where key='read_rate_limit_per_min'");
});
