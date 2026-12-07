import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, state, buy, sell, q1, liveToken, setClock, expectError, asUser } from './helpers.mjs';
import { checkInvariants, assertInvariants } from './invariants.mjs';

let db, pool, N;
before(async () => { if (!SKIP) { db = await createTestDb('trading'); pool = db.pool; N = await liveToken(pool); } });
after(async () => { if (db) { assertInvariants(assert, await checkInvariants(pool)); await db.drop(); } });

const avail = async (u) => Number((await state(pool, u)).balance.available);
const pos = async (u, n = N) => (await state(pool, u)).positions.find((p) => p.token_no === n);

test('buy: saldo turun sebesar jumlah (fee 1% dari dalamnya), posisi & ledger terbentuk', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  const r = await buy(pool, u, N, 100, 'buy-basic-0001');
  assert.equal(r.ok, true); assert.equal(r.replayed, false);
  assert.equal(await avail(u), 900);
  assert.equal(Number(r.trade.fee), 1);
  const p = await pos(u);
  assert.ok(Number(p.qty) > 0);
  assert.ok(Number(p.avg_entry_price) > 0);
  const l = await pool.query("select entry_type, amount from rift_ledger_entries l join rift_accounts a on a.id=l.account_id where a.user_id=$1 order by l.id", [u]);
  assert.deepEqual(l.rows.map((x) => x.entry_type), ['welcome_bonus', 'trade_buy', 'trade_fee']);
});

test('buy: saldo tidak cukup ditolak, tanpa efek samping', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await expectError(buy(pool, u, N, 1000.01, 'buy-over-0001'), 'insufficient_balance');
  assert.equal(await avail(u), 1000);
  assert.equal((await state(pool, u)).positions.length, 0);
});

test('buy: seluruh saldo (1000) boleh, saldo tepat 0, tidak pernah negatif', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await buy(pool, u, N, 1000, 'buy-all-00001');
  assert.equal(await avail(u), 0);
  await expectError(buy(pool, u, N, 1, 'buy-all-00002'), 'insufficient_balance');
});

test('input tidak valid ditolak (jumlah 0/negatif/NaN/terlalu kecil, token, slippage, key)', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  for (const [amt, code] of [[0, 'invalid_amount'], [-5, 'invalid_amount'], ['NaN', 'invalid_amount'], [0.0001, 'invalid_amount']])
    await expectError(buy(pool, u, N, amt, 'bad-amt-' + String(amt).replace(/\W/g, 'x') + '-1'), code);
  await expectError(buy(pool, u, -1, 10, 'bad-token-0001'), 'invalid_token');
  await expectError(buy(pool, u, N + 100000, 10, 'bad-token-0002'), 'invalid_token');
  await expectError(buy(pool, u, N, 10, 'bad-slip-00001', null, -1), 'invalid_slippage');
  await expectError(buy(pool, u, N, 10, 'x'), 'invalid_idempotency_key');
  await expectError(buy(pool, u, N, 10, null), 'invalid_idempotency_key');
  assert.equal(await avail(u), 1000);
});

test('idempotensi: retry key sama -> trade yang sama, saldo tidak berubah dua kali', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  const a = await buy(pool, u, N, 100, 'idem-buy-00001');
  const b = await buy(pool, u, N, 100, 'idem-buy-00001');
  assert.equal(b.replayed, true);
  assert.equal(b.trade.id, a.trade.id);
  assert.equal(await avail(u), 900);
  assert.equal(Number((await pool.query('select count(*) from rift_trades t join rift_accounts a on a.id=t.account_id where a.user_id=$1', [u])).rows[0].count), 1);
});

test('idempotensi: key sama dengan parameter beda -> idempotency_conflict', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await buy(pool, u, N, 100, 'idem-conf-0001');
  await expectError(buy(pool, u, N, 200, 'idem-conf-0001'), 'idempotency_conflict');
  await expectError(sell(pool, u, N, { pct: 10 }, 'idem-conf-0001'), 'idempotency_conflict');
  assert.equal(await avail(u), 900);
});

test('idempotensi: key yang sama milik akun lain tidak bentrok', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool);
  await buy(pool, a, N, 10, 'shared-key-0001');
  const r = await buy(pool, b, N, 10, 'shared-key-0001');
  assert.equal(r.replayed, false);
});

test('buy bersamaan dengan key SAMA (20 paralel) hanya tereksekusi sekali', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  const rs = await Promise.allSettled(Array.from({ length: 20 }, () => buy(pool, u, N, 100, 'race-same-key-01')));
  assert.equal(rs.filter((r) => r.status === 'rejected').length, 0);
  assert.equal(rs.filter((r) => r.value.replayed === false).length, 1);
  assert.equal(await avail(u), 900);
});

test('buy bersamaan dengan key BERBEDA tidak bisa membelanjakan lebih dari saldo', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  const rs = await Promise.allSettled(Array.from({ length: 25 }, (_, i) => buy(pool, u, N, 100, 'race-diff-key-' + i)));
  const ok = rs.filter((r) => r.status === 'fulfilled').length;
  const bad = rs.filter((r) => r.status === 'rejected');
  assert.equal(ok, 10);
  for (const b of bad) assert.match(String(b.reason.message), /insufficient_balance/);
  assert.equal(await avail(u), 0);
});

test('sell: parsial lalu semua; realized PnL dihitung server; posisi menjadi 0', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await setClock(pool, null);
  await buy(pool, u, N, 200, 'sell-flow-buy-1');
  const p0 = await pos(u);
  const s1 = await sell(pool, u, N, { pct: 50 }, 'sell-flow-sell1');
  assert.ok(Math.abs(Number(s1.trade.qty) - Number(p0.qty) / 2) <= Number(p0.qty) * 1e-9);
  assert.notEqual(s1.trade.realized_pnl, null);
  const s2 = await sell(pool, u, N, { pct: 100 }, 'sell-flow-sell2');
  const p2 = await pos(u);
  assert.equal(Number(p2?.qty ?? 0), 0);
  const total = Number(s1.trade.realized_pnl) + Number(s2.trade.realized_pnl);
  assert.ok(Math.abs(Number(p2.realized_pnl) - total) < 1e-6);
  // saldo akhir = 1000 + realized PnL (semua posisi tertutup)
  assert.ok(Math.abs((await avail(u)) - (1000 + total)) < 1e-6);
});

test('sell: lebih dari kepemilikan / tanpa posisi ditolak (tidak ada overselling)', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await expectError(sell(pool, u, N, { pct: 100 }, 'sell-none-00001'), 'insufficient_quantity');
  await buy(pool, u, N, 50, 'sell-over-buy-1');
  const p = await pos(u);
  await expectError(sell(pool, u, N, { qty: Number(p.qty) * 1.01 }, 'sell-over-00001'), 'insufficient_quantity');
  await expectError(sell(pool, u, N, { qty: -1 }, 'sell-neg-000001'), 'invalid_amount');
  await expectError(sell(pool, u, N, { pct: 101 }, 'sell-pct-000001'), 'invalid_amount');
  await expectError(sell(pool, u, N, { qty: 1, pct: 10 }, 'sell-both-00001'), 'invalid_amount');
  await expectError(sell(pool, u, N, {}, 'sell-nothing-001'), 'invalid_amount');
});

test('sell bersamaan 100% (15 paralel, key beda) hanya satu yang berhasil', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await buy(pool, u, N, 300, 'race-sell-buy-01');
  const rs = await Promise.allSettled(Array.from({ length: 15 }, (_, i) => sell(pool, u, N, { pct: 100 }, 'race-sell-key-' + i)));
  assert.equal(rs.filter((r) => r.status === 'fulfilled').length, 1);
  for (const r of rs.filter((x) => x.status === 'rejected')) assert.match(String(r.reason.message), /insufficient_quantity/);
  assert.equal(Number((await pos(u))?.qty ?? 0), 0);
});

test('slippage: harga yang diharapkan klien jauh dari harga server ditolak', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  const mc = Number((await q1(pool, 'select rift_private.token_mc($1::bigint, rift_private.now_epoch()) as m', [N])).m);
  // Beli: harga server jauh LEBIH TINGGI dari yang diharapkan -> ditolak.
  await expectError(buy(pool, u, N, 10, 'slip-bad-000001', mc / 3, 100), 'slippage_exceeded');
  // Jual: harga server jauh LEBIH RENDAH dari yang diharapkan -> ditolak.
  await buy(pool, u, N, 10, 'slip-bad-buy-001');
  await expectError(sell(pool, u, N, { pct: 100 }, 'slip-bad-000002', mc * 3, 100), 'slippage_exceeded');
  assert.equal(await avail(u), 990);
  // Fill yang lebih menguntungkan dari harapan tidak ditolak.
  assert.equal((await buy(pool, u, N, 10, 'slip-fav-0000001', mc * 3, 100)).ok, true);
  await pool.query('select 1');
  const ok = await buy(pool, u, N, 10, 'slip-ok-0000001', mc, 2000);
  assert.equal(ok.ok, true);
});

test('harga eksekusi tidak bisa dipengaruhi klien (tidak ada parameter harga; hasil = harga server)', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await setClock(pool, Math.floor(Date.now() / 1000));
  const r = await buy(pool, u, N, 100, 'srv-price-00001', null);
  const mc = Number((await q1(pool, 'select rift_private.token_mc($1::bigint, rift_private.now_epoch()) as m', [N])).m);
  assert.ok(Math.abs(Number(r.trade.mc) - mc) / mc < 1e-9);
  await setClock(pool, null);
});


test('ledger: setiap trade seimbang dengan saldo; fee tercatat; append-only', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await buy(pool, u, N, 77.77, 'ledger-buy-00001');
  await sell(pool, u, N, { pct: 33 }, 'ledger-sell-0001');
  assertInvariants(assert, await checkInvariants(pool));
  await assert.rejects(pool.query("update rift_ledger_entries set amount = amount + 1"), /immutable_record/);
  await assert.rejects(pool.query('delete from rift_ledger_entries'), /immutable_record/);
  await assert.rejects(pool.query("update rift_trades set qty = qty + 1"), /immutable_record/);
  await assert.rejects(pool.query('delete from rift_trades'), /immutable_record/);
  // klien (role authenticated) bahkan tidak punya hak tulis sama sekali
  for (const sql of ['delete from rift_ledger_entries', "update rift_balances set available = 1e9", 'insert into rift_ledger_entries (account_id) values (gen_random_uuid())'])
    await assert.rejects(asUser(pool, u, (c) => c.query(sql)), /permission denied/);
});

test('akun disuspend tidak bisa trading', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await pool.query("update rift_accounts set status='suspended' where user_id=$1", [u]);
  await expectError(buy(pool, u, N, 10, 'susp-buy-000001'), 'account_suspended');
});

test('pengguna tak terautentikasi tidak bisa trading', { skip: SKIP }, async () => {
  await expectError(buy(pool, null, N, 10, 'anon-buy-000001'), 'not_authenticated');
  await expectError(sell(pool, null, N, { pct: 10 }, 'anon-sell-00001'), 'not_authenticated');
});
