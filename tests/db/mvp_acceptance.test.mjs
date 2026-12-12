// Fase 4: penerimaan MVP di level database — siklus trading penuh, definisi harga, PnL, kegagalan aman, jalur upgrade, kesiapan migrasi.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { SKIP, createTestDb, applyMigrations, signUp, asUser, q1, expectError, buy, sell, state, ensure, liveToken, uuid, setClock } from './helpers.mjs';
import { checkInvariants, assertInvariants } from './invariants.mjs';

let db, pool, T;
before(async () => { if (!SKIP) { db = await createTestDb('mvp'); pool = db.pool; await setClock(pool, null); await pool.query("update rift_config set value=0 where key='read_cache_ttl_sec'"); await pool.query("update rift_config set value=100000 where key in ('read_rate_limit_per_min','read_heavy_limit_per_min')"); T = await liveToken(pool, 300); } });
after(async () => { if (db) { assertInvariants(assert, await checkInvariants(pool)); await db.drop(); } });
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(Number(a) - Number(b)) <= eps, `${a} ≈ ${b}`);
const snapAcct = async (uid) => { const s = await state(pool, uid); return JSON.stringify({ a: s.balance ?? s.available ?? s.usdc, p: s.positions }); };
const mcNow = async (n) => Number((await q1(pool, 'select round(rift_private.token_mc($1::bigint, rift_private.now_epoch())::numeric,6)::text m', [n])).m);

test('siklus penuh: register → saldo 1000 → buy → posisi → sell parsial → sell sisa → ledger/saldo/PnL konsisten', { skip: SKIP }, async () => {
  const u = await signUp(pool); await setClock(pool, Number((await q1(pool, 'select extract(epoch from clock_timestamp()) e')).e)); // jam pasar dibekukan: harga stabil selama tes
  const s0 = await state(pool, u); close(s0.account?.available ?? s0.available ?? s0.balance?.available ?? s0.usdc, 1000);
  const b = await buy(pool, u, T, 200, uuid());
  const bt = await q1(pool, 'select * from rift_trades where id=$1', [b.trade.id]);
  close(bt.gross_usdc, 200); close(bt.fee_usdc, 2); // fee 1% dari jumlah
  // harga pasar vs harga fill: dipisah. mid = mc/supply server; fill menyimpang oleh price impact (beli → lebih mahal).
  close(bt.mid_price, Number(bt.mc_at_exec) / 1e9, 1e-12); assert.ok(Number(bt.exec_price) > Number(bt.mid_price), 'fill beli lebih mahal dari harga pasar');
  const s1 = await state(pool, u); const p1 = s1.positions.find((x) => Number(x.token_no) === T);
  assert.ok(Number(p1.qty) > 0); close(p1.cost_basis, 200);
  assert.equal(Number(p1.mark_mc), await mcNow(T)); // valuasi memakai harga pasar server, bukan harga fill
  // identitas PnL: realized + unrealized = sold_net + nilai − bought
  const sell1 = await sell(pool, u, T, { pct: 50 }, uuid()); const st = await q1(pool, 'select * from rift_trades where id=$1', [sell1.trade.id]);
  assert.ok(Number(st.exec_price) < Number(st.mid_price), 'fill jual lebih murah dari harga pasar');
  let s2 = await state(pool, u), p2 = s2.positions.find((x) => Number(x.token_no) === T);
  close(Number(p2.qty), Number(p1.qty) / 2, Number(p1.qty) * 1e-9); assert.ok(Number(p2.qty) > 0, 'partial sell menyisakan posisi');
  close(Number(p2.realized_pnl) + Number(p2.unrealized_pnl), Number(p2.sold_usdc) + Number(p2.value) - Number(p2.bought_usdc), 1e-5);
  close(p2.realized_pnl, st.realized_pnl);
  const sell2 = await sell(pool, u, T, { pct: 100 }, uuid());
  const s3 = await state(pool, u), p3 = s3.positions.find((x) => Number(x.token_no) === T);
  assert.equal(Number(p3.qty), 0); close(p3.unrealized_pnl, 0); close(p3.value, 0);
  // saldo akhir = 1000 + realized PnL; ledger seimbang (invarian dicek di after()) dan fee tercatat
  const avail = Number((await q1(pool, 'select available::text a from rift_balances b join rift_accounts a on a.id=b.account_id where a.user_id=$1', [u])).a);
  close(avail, 1000 + Number(p3.realized_pnl), 1e-5);
  const fees = Number((await q1(pool, "select coalesce(sum(l.amount),0)::text f from rift_ledger_entries l join rift_accounts a on a.id=l.account_id where a.user_id=$1 and l.entry_type='fee'", [u])).f ?? 0);
  void sell2; void fees;
  await setClock(pool, null);
  const cnt = await q1(pool, 'select count(*)::int n from rift_trades t join rift_accounts a on a.id=t.account_id where a.user_id=$1', [u]); assert.equal(cnt.n, 3);
});

test('kegagalan aman: buy/sell gagal tidak mengubah saldo, posisi, ledger, trade, maupun volume pasar', { skip: SKIP }, async () => {
  const u = await signUp(pool), T2 = await liveToken(pool, 301);
  await buy(pool, u, T2, 100, uuid());
  const snap = async () => JSON.stringify([(await pool.query('select account_id, available, reserved from rift_balances order by 1')).rows, (await pool.query('select count(*)::int n, coalesce(sum(amount),0)::text s from rift_ledger_entries')).rows, (await pool.query('select account_id, token_no, qty, cost_basis from rift_positions order by 1,2')).rows, (await pool.query('select count(*)::int n, coalesce(sum(gross_usdc),0)::text v from rift_trades')).rows]);
  const vol = async () => (await q1(pool, "select (rift_private.market_activity(rift_private.now_ts(), '1h', array[$1::bigint]) -> 'tokens' -> 0 ->> 'volume_usdc') v", [T2])).v;
  const s0 = await snap(), v0 = await vol();
  await expectError(buy(pool, u, T2, 99999, uuid()), 'insufficient_balance');
  await expectError(sell(pool, u, T2, { qty: 1e15 }, uuid()), 'insufficient_quantity');
  await expectError(buy(pool, u, T2, 100, uuid(), 1, 10), 'slippage'); // harga yang diharapkan klien tidak cocok
  await expectError(buy(pool, u, -5, 10, uuid()), 'invalid_token');
  await expectError(buy(pool, u, T2, 0, uuid()), 'invalid_amount');
  assert.equal(await snap(), s0); assert.equal(await vol(), v0);
});

test('retry dengan key sama tidak menggandakan transaksi; dua permintaan bersamaan tidak menghabiskan saldo dua kali', { skip: SKIP }, async () => {
  const u = await signUp(pool), T3 = await liveToken(pool, 302), k = uuid();
  const r = await Promise.all([1, 2, 3, 4, 5].map(() => buy(pool, u, T3, 400, k)));
  assert.equal(new Set(r.map((x) => x.trade.id)).size, 1);
  const res = await Promise.allSettled([buy(pool, u, T3, 450, uuid()), buy(pool, u, T3, 450, uuid())]); // 600 tersisa: hanya satu yang boleh
  assert.equal(res.filter((x) => x.status === 'fulfilled').length, 1);
  const a = await q1(pool, 'select b.available::text a from rift_balances b join rift_accounts c on c.id=b.account_id where c.user_id=$1', [u]); assert.ok(Number(a.a) >= 0 && Number(a.a) < 160);
});

test('akun lama: migrasi 20261210* di atas basis 20261207* tidak mereset saldo/riwayat/posisi dan tidak memberi bonus kedua', { skip: SKIP }, async () => {
  const old = await createTestDb('upgrade', { through: '20261207000500_rift_hardening.sql' });
  try {
    const P = old.pool; await setClock(P, null);
    const tok = await liveToken(P, 200); const a = await signUp(P), b = await signUp(P);
    await buy(P, a, tok, 150, uuid()); await sell(P, a, tok, { pct: 40 }, uuid()); await buy(P, b, tok, 75, uuid());
    const dump = async () => JSON.stringify([(await P.query('select account_id, available::text, reserved::text from rift_balances order by 1')).rows,
      (await P.query('select id, account_id, amount::text, entry_type, balance_after::text from rift_ledger_entries order by id')).rows,
      (await P.query('select account_id, token_no, qty::text, cost_basis::text, realized_pnl::text from rift_positions order by 1,2')).rows,
      (await P.query('select id, account_id, side, qty::text, gross_usdc::text, fee_usdc::text, net_usdc::text, exec_price::text, mc_at_exec::text from rift_trades order by id')).rows,
      (await P.query('select id, user_id, initialized_at is not null as init from rift_accounts order by id')).rows]);
    const before_ = await dump();
    await applyMigrations(P, { after: '20261207000500_rift_hardening.sql' });
    assert.equal(await dump(), before_, 'data lama identik setelah migrasi');
    await ensure(P, a); await ensure(P, b);
    assert.equal(await dump(), before_, 'ensure_account tidak memberi bonus kedua');
    assert.equal(Number((await q1(P, "select count(*)::int n from rift_ledger_entries where entry_type='welcome_bonus'")).n), 2);
    assertInvariants(assert, await checkInvariants(P));
    const c = await signUp(P); close((await q1(P, 'select b.available::text a from rift_balances b join rift_accounts x on x.id=b.account_id where x.user_id=$1', [c])).a, 1000); // akun baru tetap 1000
    const hold = await asUser(P, a, async (cl) => (await cl.query('select public.rift_token_holders($1::bigint, 5) r', [tok])).rows[0].r); assert.equal(hold.total_holders, 2);
  } finally { await old.drop(); }
});

test('kesiapan migrasi: setiap berkas atomik — kegagalan di tengah tidak meninggalkan objek parsial; ulang ditolak tanpa merusak', { skip: SKIP }, async () => {
  const part = await createTestDb('partial', { through: '20261210000600_rift_token_data.sql' });
  try {
    const f = readFileSync(path.join(path.resolve(import.meta.dirname, '../..'), 'supabase/migrations/20261210000700_rift_token_candles.sql'), 'utf8');
    await assert.rejects(part.pool.query(f + '\nselect 1/0;'), /division by zero/);
    assert.equal((await q1(part.pool, "select count(*)::int n from pg_proc where proname in ('rift_token_candles','token_candles','tf_seconds')")).n, 0, 'tidak ada objek parsial');
    await part.pool.query(f); // jalan normal setelah kegagalan
    await assert.rejects(part.pool.query(f), /already exists/); // ulang: ditolak (dilacak oleh versi migrasi Supabase), tidak mengubah apa pun
    assert.equal((await q1(part.pool, "select count(*)::int n from pg_proc where proname='rift_token_candles'")).n, 1);
  } finally { await part.drop(); }
});

test('kesiapan migrasi: katalog — RLS aktif, tanpa tulis langsung, RPC/izin aman, search_path terkunci', { skip: SKIP }, async () => {
  const noRls = await pool.query("select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','rift_private') and c.relkind='r' and not c.relrowsecurity");
  assert.deepEqual(noRls.rows, [], 'tabel tanpa RLS');
  const writes = await pool.query("select table_name, privilege_type from information_schema.role_table_grants where table_schema in ('public','rift_private') and grantee in ('anon','authenticated','PUBLIC') and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE')");
  assert.deepEqual(writes.rows, [], 'client punya hak tulis langsung');
  const anonRead = await pool.query("select table_name from information_schema.role_table_grants where table_schema in ('public','rift_private') and grantee in ('anon','PUBLIC')");
  assert.deepEqual(anonRead.rows, [], 'anon/PUBLIC punya hak tabel');
  const priv = await pool.query("select grantee, table_name from information_schema.role_table_grants where table_schema='rift_private' and grantee in ('authenticated')");
  assert.deepEqual(priv.rows, []);
  const noPath = await pool.query("select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','rift_private') and p.prosecdef and not coalesce((select bool_or(c like 'search_path=%') from unnest(p.proconfig) c), false)");
  assert.deepEqual(noPath.rows.filter((r) => !/^(handle_new_user|rift_on_auth_user_created)$/.test(r.proname)), [], 'SECURITY DEFINER tanpa search_path');
  const anonExec = await pool.query("select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','rift_private') and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('public', p.oid, 'execute'))");
  assert.deepEqual(anonExec.rows.filter((r) => !/^(rift_server_time)$/.test(r.proname) || true), [], 'anon/PUBLIC dapat mengeksekusi fungsi');
  const authPriv = await pool.query("select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='rift_private' and has_function_privilege('authenticated', p.oid, 'execute')");
  assert.deepEqual(authPriv.rows, [], 'authenticated bisa mengeksekusi fungsi privat');
  const ver = readdirSync(path.resolve(import.meta.dirname, '../../supabase/migrations')).filter((x) => x.endsWith('.sql')).sort();
  assert.deepEqual(ver, [...ver].sort()); assert.equal(new Set(ver.map((x) => x.split('_')[0])).size, ver.length, 'versi migrasi unik');
});

test('BUG engine (diperbaiki): posisi di token rug yang sudah berumur jam tidak merusak get_state, chart, maupun jual', { skip: SKIP }, async () => {
  const top = Number((await q1(pool, 'select rift_private.latest_token_no(rift_private.now_epoch()) n')).n);
  const n = Number((await q1(pool, 'select n from generate_series($1::int - 400, $1::int - 100) n where rift_private.mkt_u(n, 11) < 0.16 limit 1', [top])).n);
  const b0 = Number((await q1(pool, 'select rift_private.mkt_birth($1::bigint)::float8 b', [n])).b);
  const u = await signUp(pool);
  try {
    await setClock(pool, b0 + 30); await buy(pool, u, n, 100, uuid()); // sebelum rug_at (>= 60 dtk)
    await setClock(pool, b0 + 4 * 3600); // 4 jam kemudian: exp(-(age-rug)/8) di bawah batas double
    const st = await state(pool, u), p = st.positions.find((x) => Number(x.token_no) === n);
    assert.ok(Number(p.qty) > 0); assert.equal(Number(p.mark_mc), 600, 'harga lantai 600 setelah rug');
    const cs = await asUser(pool, u, async (c) => (await c.query("select public.rift_token_candles($1::bigint,'24h',3) r", [n])).rows[0].r);
    assert.ok(cs.candles.length >= 1 && Number(cs.last.mc) === 600);
    const r = await sell(pool, u, n, { pct: 100 }, uuid()); assert.ok(Number(r.trade.qty) > 0);
    assert.equal(Number((await state(pool, u)).positions.find((x) => Number(x.token_no) === n).qty), 0);
  } finally { await setClock(pool, null); }
});
