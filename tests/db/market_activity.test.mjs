import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, asUser, q1, expectError, buy, sell, liveToken, uuid } from './helpers.mjs';
import { checkInvariants, assertInvariants } from './invariants.mjs';

let db, pool, base;
before(async () => { if (!SKIP) { db = await createTestDb('mktact'); pool = db.pool; await pool.query("update rift_config set value=0 where key='read_cache_ttl_sec'"); base = await liveToken(pool, 60); } });
after(async () => { if (db) { assertInvariants(assert, await checkInvariants(pool)); await db.drop(); } });

let nextTok = 0; const tok = () => base + (nextTok++);
const rpc = (uid, sql, params = []) => asUser(pool, uid, async (c) => (await c.query(sql, params)).rows[0].r);
const act = (u, w, toks) => rpc(u, 'select public.rift_market_activity($1,$2::bigint[]) r', [w, toks]);
const trend = (u, w = '24h', l = 20) => rpc(u, 'select public.rift_market_trending($1,$2) r', [w, l]);
const hot = (u, w = '24h', l = 20) => rpc(u, 'select public.rift_market_hot_searches($1,$2) r', [w, l]);
const rec = (u, t) => rpc(u, 'select public.rift_record_search($1::bigint) r', [t]);
const row = (r, t) => r.tokens.find((x) => Number(x.token_no) === t);
const snap = async () => ({
  b: (await pool.query('select account_id, asset, available from rift_balances order by 1,2')).rows,
  l: (await pool.query('select count(*)::int n, coalesce(sum(amount),0)::text s from rift_ledger_entries')).rows,
  p: (await pool.query('select account_id, token_no, qty::text, cost_basis::text from rift_positions order by 1,2')).rows,
  t: (await pool.query('select count(*)::int n from rift_trades')).rows,
});

test('TXs/Volume hanya trade berhasil; percobaan gagal tidak dihitung', { skip: SKIP }, async () => {
  const u = await signUp(pool), T = tok();
  await buy(pool, u, T, 100, uuid());
  await expectError(buy(pool, u, T, 5000, uuid()), 'insufficient_balance'); // gagal
  await expectError(buy(pool, u, T, 0, uuid()), 'invalid_amount');           // gagal
  const k = uuid(); await buy(pool, u, T, 50, k); await buy(pool, u, T, 50, k); // replay idempoten = 1 trade
  const r = row(await act(u, '24h', [T]), T);
  assert.equal(r.txs, 2); assert.equal(Number(r.volume_usdc), 150); assert.equal(r.traders, 1);
});

test('Buys/Sells menurut side; buy_usdc/sell_usdc terpisah', { skip: SKIP }, async () => {
  const u = await signUp(pool), T = tok();
  await buy(pool, u, T, 200, uuid()); await buy(pool, u, T, 100, uuid());
  await sell(pool, u, T, { pct: 50 }, uuid());
  const r = row(await act(u, '1h', [T]), T);
  assert.equal(r.buys, 2); assert.equal(r.sells, 1); assert.equal(r.txs, 3);
  assert.equal(Number(r.buy_usdc), 300);
  assert.ok(Number(r.sell_usdc) > 0);
  const db_ = await q1(pool, "select sum(gross_usdc) filter (where side='sell')::text s from rift_trades where token_no=$1", [T]);
  assert.equal(Number(r.sell_usdc), Number(db_.s));
});

test('Holders = akun dengan qty > 0 (snapshot), turun saat posisi dijual habis', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool), T = tok();
  assert.equal(row(await act(a, '1h', [T]), T).holders, 0);
  await buy(pool, a, T, 100, uuid()); await buy(pool, b, T, 100, uuid());
  assert.equal(row(await act(a, '1h', [T]), T).holders, 2);
  await sell(pool, b, T, { pct: 100 }, uuid());
  assert.equal(row(await act(a, '1h', [T]), T).holders, 1);
  // holders bukan metrik berjendela: tetap terhitung walau jendela di masa depan tidak memuat trade
  const far = await q1(pool, "select rift_private.market_activity(now() + interval '3 days', '1m', array[$1::bigint]) r", [T]);
  assert.equal(far.r.tokens[0].txs, 0); assert.equal(far.r.tokens[0].holders, 1);
});

test('jendela: rolling (now-w, now]; data lama keluar, tidak ada campur kumulatif', { skip: SKIP }, async () => {
  const u = await signUp(pool), T = tok();
  await buy(pool, u, T, 100, uuid());
  const at = (iv, w) => q1(pool, `select rift_private.market_activity(now() + interval '${iv}', $2, array[$1::bigint]) r`, [T, w]).then((x) => x.r.tokens[0].txs);
  assert.equal(await at('0 seconds', '1m'), 1);
  assert.equal(await at('2 minutes', '1m'), 0); assert.equal(await at('2 minutes', '5m'), 1);
  assert.equal(await at('2 hours', '1h'), 0); assert.equal(await at('2 hours', '6h'), 1);
  assert.equal(await at('7 hours', '6h'), 0); assert.equal(await at('7 hours', '24h'), 1);
  assert.equal(await at('25 hours', '24h'), 0);
  // batas kanan: trade di masa depan relatif p_now tidak ikut
  assert.equal(await at('-1 hour', '24h'), 0);
});

test('Trending: kontribusi per akun dibatasi (cap 500) dan volume mentah tetap ditampilkan', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool), c = await signUp(pool);
  const whale = tok(), spread = tok();
  await buy(pool, a, whale, 900, uuid()); await buy(pool, b, whale, 20, uuid());   // mentah 920, skor 500+20
  const x = await signUp(pool), y = await signUp(pool);
  await buy(pool, x, spread, 300, uuid()); await buy(pool, y, spread, 300, uuid()); await buy(pool, c, spread, 100, uuid()); // mentah 700, skor 700
  const t = await trend(a); const w = row(t, whale), s = row(t, spread);
  assert.equal(Number(w.volume_usdc), 920); assert.equal(Number(w.score_usdc), 520);
  assert.equal(Number(s.volume_usdc), 700); assert.equal(Number(s.score_usdc), 700);
  assert.ok(t.tokens.findIndex((x) => Number(x.token_no) === spread) < t.tokens.findIndex((x) => Number(x.token_no) === whale), 'spread peringkat lebih tinggi walau volume mentah lebih kecil');
});

test('Trending: minimum trader (2) diterapkan; token 1 trader tidak masuk', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool), solo = tok(), duo = tok();
  await buy(pool, a, solo, 10, uuid()); await buy(pool, a, solo, 10, uuid());
  await buy(pool, a, duo, 5, uuid()); await buy(pool, b, duo, 5, uuid());
  const t = await trend(a, '1h', 50);
  assert.equal(row(t, solo), undefined); assert.ok(row(t, duo));
  assert.equal(row(await act(a, '1h', [solo]), solo).txs, 2); // aktivitas mentah tetap terlihat
  await pool.query("update rift_config set value = 1 where key = 'trend_min_traders'");
  assert.ok(row(await trend(a, '1h', 50), solo));
  await pool.query("update rift_config set value = 2 where key = 'trend_min_traders'");
});

test('Trending deterministik: urutan sama untuk jendela sama, tie-break token_no, limit dihormati', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool), t1 = tok(), t2 = tok();
  for (const t of [t2, t1]) { await buy(pool, a, t, 10, uuid()); await buy(pool, b, t, 10, uuid()); }
  const q = await q1(pool, "select rift_private.market_trending(now() + interval '1 second', '1h', 50) r");
  const q2 = await q1(pool, "select rift_private.market_trending(now() + interval '1 second', '1h', 50) r");
  assert.deepEqual(q.r.tokens, q2.r.tokens);
  const ids = q.r.tokens.map((x) => Number(x.token_no)); assert.ok(ids.indexOf(t1) !== -1 && ids.indexOf(t2) !== -1);
  assert.equal((await trend(a, '1h', 1)).tokens.length, 1);
});

test('Search: dedupe per akun+token; akun lain terhitung; Hot Searches = distinct akun', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool), T = tok();
  assert.equal((await rec(a, T)).recorded, true);
  const d = await rec(a, T); assert.equal(d.recorded, false); assert.equal(d.reason, 'duplicate');
  assert.equal((await rec(b, T)).recorded, true);
  const h = row(await hot(a), T); assert.equal(h.searchers, 2);
  assert.equal(row(await act(a, '1h', [T]), T).searchers, 2);
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_search_events where token_no=$1', [T])).n), 2);
});

test('Search: dedupe 10 menit — bucket baru mencatat lagi (waktu deterministik)', { skip: SKIP }, async () => {
  const a = await signUp(pool), T = tok();
  const acct = (await q1(pool, 'select id from rift_accounts where user_id=$1', [a])).id;
  const t0 = "timestamptz '2030-01-01 00:03:00+00'";
  const call = (ts) => q1(pool, `select rift_private.search_record($1::uuid, $2::bigint, ${ts}) r`, [acct, T]).then((x) => x.r.recorded);
  assert.equal(await call(t0), true);
  assert.equal(await call("timestamptz '2030-01-01 00:09:59+00'"), false);   // bucket sama
  assert.equal(await call("timestamptz '2030-01-01 00:10:00+00'"), true);    // bucket berikutnya
});

test('Search konkurensi: 40 request bersamaan token sama => tepat 1 event', { skip: SKIP }, async () => {
  const u = await signUp(pool), T = tok();
  const res = await Promise.allSettled(Array.from({ length: 30 }, () => rec(u, T)));
  assert.ok(res.every((r) => r.status === 'fulfilled'));
  assert.equal(res.filter((r) => r.value.recorded).length, 1);
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_search_events e join rift_accounts a on a.id=e.account_id where a.user_id=$1', [u])).n), 1);
});

test('Search konkurensi: rate limit 20/menit tepat walau 30 request token berbeda bersamaan', { skip: SKIP }, async () => {
  const u = await signUp(pool), toks = Array.from({ length: 30 }, tok);
  const res = await Promise.allSettled(toks.map((t) => rec(u, t)));
  const ok = res.filter((r) => r.status === 'fulfilled' && r.value.recorded).length;
  const limited = res.filter((r) => r.status === 'rejected' && /rate_limited/.test(String(r.reason.message))).length;
  assert.equal(ok, 20); assert.equal(limited, 10);
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_search_events e join rift_accounts a on a.id=e.account_id where a.user_id=$1', [u])).n), 20);
  // akun lain tidak terpengaruh rate limit akun ini
  assert.equal((await rec(await signUp(pool), toks[0])).recorded, true);
});

test('Retensi 7 hari: purge hanya menghapus event lebih tua; agregasi tidak melihatnya', { skip: SKIP }, async () => {
  const u = await signUp(pool), T = tok();
  const acct = (await q1(pool, 'select id from rift_accounts where user_id=$1', [u])).id;
  await rec(u, T);
  await pool.query("insert into rift_search_events(account_id, token_no, bucket, created_at) values ($1,$2, now() - interval '8 days', now() - interval '8 days')", [acct, T]);
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_search_events where token_no=$1', [T])).n), 2);
  const n = await q1(pool, 'select rift_private.search_purge(now(), 500) n');
  assert.ok(n.n >= 1);
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_search_events where token_no=$1', [T])).n), 1);
  assert.equal(row(await act(u, '24h', [T]), T).searchers, 1);
  await pool.query("insert into rift_search_events(account_id, token_no, bucket, created_at) values ($1,$2, now() - interval '6 days', now() - interval '6 days')", [acct, T + 1000000]);
  await q1(pool, 'select rift_private.search_purge(now(), 500)');
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_search_events where token_no=$1', [T + 1000000])).n), 1);
});

test('Input tidak valid ditolak (window, limit, token_nos, token)', { skip: SKIP }, async () => {
  const u = await signUp(pool), T = tok();
  for (const w of ['bad', '7d', '', '1H', null, "1m'; --"]) {
    await expectError(act(u, w, [T]), 'invalid_window'); await expectError(trend(u, w), 'invalid_window'); await expectError(hot(u, w), 'invalid_window');
  }
  for (const l of [0, -1, 51, null]) { await expectError(trend(u, '1h', l), 'invalid_limit'); await expectError(hot(u, '1h', l), 'invalid_limit'); }
  await expectError(act(u, '1h', null), 'invalid_tokens');
  await expectError(act(u, '1h', Array.from({ length: 101 }, (_, i) => i)), 'invalid_tokens');
  await expectError(act(u, '1h', [1, null]), 'invalid_tokens');
  await expectError(act(u, '1h', [-1]), 'invalid_tokens');
  assert.equal((await act(u, '1h', [])).tokens.length, 0);
  assert.equal((await act(u, '1h', Array.from({ length: 100 }, (_, i) => i))).tokens.length, 100);
  assert.equal((await act(u, '1h', [T, T, T])).tokens.length, 1);
  for (const t of [-1, null, 9007199254740993]) await expectError(rec(u, t), 'invalid_token');
  const future = Number((await q1(pool, 'select rift_private.latest_token_no(rift_private.now_epoch()) + 100000 n')).n);
  await expectError(rec(u, future), 'invalid_token');
});

test('Keamanan: wajib login, tabel event tertutup, tidak ada account_id di output', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool), T = tok();
  await buy(pool, a, T, 100, uuid()); await buy(pool, b, T, 100, uuid()); await rec(a, T);
  for (const f of [(u) => act(u, '1h', [T]), (u) => trend(u), (u) => hot(u), (u) => rec(u, T)]) await expectError(f(null), 'not_authenticated');
  await expectError(asUser(pool, null, (c) => c.query('select public.rift_market_trending($1,$2)', ['1h', 5])), 'not_authenticated');
  await assert.rejects(asUser(pool, a, (c) => c.query('select * from rift_search_events')), /permission denied/);
  await assert.rejects(asUser(pool, a, (c) => c.query('insert into rift_search_events(account_id, token_no, bucket) values ($1,1,now())', [uuid()])), /permission denied/);
  await assert.rejects(asUser(pool, a, (c) => c.query('delete from rift_search_events')), /permission denied/);
  await assert.rejects(asUser(pool, a, (c) => c.query('select rift_private.market_activity(now(), $1, array[1::bigint])', ['1h'])), /permission denied/);
  await assert.rejects(asUser(pool, a, (c) => c.query('select rift_private.search_record($1::uuid, 1, now())', [uuid()])), /permission denied/);
  const ids = (await pool.query('select id::text from rift_accounts')).rows.map((r) => r.id);
  const out = JSON.stringify([await act(a, '24h', [T]), await trend(a), await hot(a), await rec(b, T)]);
  assert.ok(!/account/i.test(out), 'tidak ada kunci account*');
  for (const id of ids) assert.ok(!out.includes(id), 'tidak ada uuid akun');
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-/.test(out));
});

test('Isolasi: search/agregasi tidak mengubah saldo, ledger, posisi, trade; record_search hanya menulis baris sendiri', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool), T = tok();
  await buy(pool, a, T, 100, uuid()); await buy(pool, b, T, 100, uuid());
  const before_ = await snap();
  for (let i = 0; i < 3; i++) { await rec(a, T); await act(a, '24h', [T]); await trend(a); await hot(b); }
  assert.deepEqual(await snap(), before_);
  const owners = (await pool.query('select a.user_id from rift_search_events e join rift_accounts a on a.id=e.account_id where e.token_no=$1', [T])).rows.map((r) => r.user_id);
  assert.deepEqual(owners, [a]);
  // akun suspended tidak bisa memakai RPC
  await pool.query("update rift_accounts set status='suspended' where user_id=$1", [b]);
  await expectError(rec(b, T), 'account_suspended'); await expectError(trend(b), 'account_suspended');
  await pool.query("update rift_accounts set status='active' where user_id=$1", [b]);
});

test('Tanpa aktivitas: kosong/nol, bukan angka karangan', { skip: SKIP }, async () => {
  const u = await signUp(pool), T = tok();
  const r = row(await act(u, '1m', [T]), T);
  for (const k of ['txs', 'buys', 'sells', 'traders', 'searchers', 'holders']) assert.equal(r[k], 0, k);
  assert.equal(Number(r.volume_usdc), 0);
  const empty = await q1(pool, "select rift_private.market_trending(now() + interval '30 days', '24h', 10) r");
  assert.deepEqual(empty.r.tokens, []);
  assert.deepEqual((await q1(pool, "select rift_private.market_hot_searches(now() + interval '30 days', '24h', 10) r")).r.tokens, []);
});

test('Retensi oportunistik: rift_record_search ikut menghapus event > 7 hari', { skip: SKIP }, async () => {
  const u = await signUp(pool), T = tok(), T2 = tok();
  const acct = (await q1(pool, 'select id from rift_accounts where user_id=$1', [u])).id;
  await pool.query("insert into rift_search_events(account_id, token_no, bucket, created_at) values ($1,$2, now() - interval '9 days', now() - interval '9 days')", [acct, T]);
  await rec(u, T2);
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_search_events where token_no=$1', [T])).n), 0);
});
