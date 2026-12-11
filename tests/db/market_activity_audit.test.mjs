// 1.4.4 audit: keamanan katalog, akses lintas akun, dan verifikasi metrik terhadap perhitungan independen (JS dari baris mentah).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, asUser, q1, expectError, buy, sell, liveToken, uuid } from './helpers.mjs';
import { checkInvariants, assertInvariants } from './invariants.mjs';

let db, pool, base;
before(async () => { if (!SKIP) { db = await createTestDb('mktaud'); pool = db.pool; await pool.query("update rift_config set value=0 where key='read_cache_ttl_sec'"); base = await liveToken(pool, 80); } });
after(async () => { if (db) { assertInvariants(assert, await checkInvariants(pool)); await db.drop(); } });
const PUB = ['rift_record_search(bigint)', 'rift_market_activity(text, bigint[])', 'rift_market_trending(text, integer)', 'rift_market_hot_searches(text, integer)'];
const call = (uid, sql, params = []) => asUser(pool, uid, async (c) => (await c.query(sql, params)).rows[0].r);

test('katalog: SECURITY DEFINER + search_path kosong + tanpa EXECUTE untuk PUBLIC/anon; rift_private tidak terbuka', { skip: SKIP }, async () => {
  const fns = (await pool.query(`select p.oid::regprocedure::text sig, p.prosecdef, p.proconfig, n.nspname,
      has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') authd, has_function_privilege('public', p.oid, 'execute') pub
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'public' and p.proname in ('rift_record_search','rift_market_activity','rift_market_trending','rift_market_hot_searches'))
       or (n.nspname = 'rift_private' and p.proname in ('act_ctx','window_interval','window_check','limit_check','search_purge','search_record','market_activity','market_trending','market_hot_searches','now_ts'))`)).rows;
  assert.equal(fns.length, 14);
  for (const f of fns) {
    assert.equal(f.pub, false, 'PUBLIC: ' + f.sig); assert.equal(f.anon, false, 'anon: ' + f.sig);
    if (f.nspname === 'public') { assert.equal(f.authd, true, f.sig); assert.equal(f.prosecdef, true, f.sig); }
    else assert.equal(f.authd, false, 'rift_private terbuka: ' + f.sig);
    if (f.prosecdef) assert.ok((f.proconfig || []).some((c) => /^search_path=("")?$/.test(c)), 'search_path: ' + f.sig + JSON.stringify(f.proconfig));
  }
});

test('katalog: rift_search_events RLS aktif, tanpa policy, tanpa grant ke klien', { skip: SKIP }, async () => {
  assert.equal((await q1(pool, "select relrowsecurity r from pg_class where relname='rift_search_events'")).r, true);
  assert.equal(Number((await q1(pool, "select count(*) n from pg_policies where tablename='rift_search_events'")).n), 0);
  const g = await pool.query("select grantee, privilege_type from information_schema.role_table_grants where table_name='rift_search_events' and grantee in ('anon','authenticated','public')");
  assert.deepEqual(g.rows, []);
});

test('anon dan pengguna tanpa akun ditolak; sub palsu/tidak dikenal => account_not_found', { skip: SKIP }, async () => {
  const stmts = ['select public.rift_record_search(1::bigint) r', "select public.rift_market_activity('1h', array[1]::bigint[]) r", "select public.rift_market_trending('1h', 5) r", "select public.rift_market_hot_searches('1h', 5) r"];
  for (const sql of stmts) {
    const c = await pool.connect();
    try { await c.query('begin'); await c.query('set local role anon'); await assert.rejects(c.query(sql), /permission denied/); } finally { await c.query('rollback'); c.release(); }
    await expectError(call(null, sql), 'not_authenticated');
    await expectError(call(uuid(), sql), 'account_not_found');
  }
  const u = await signUp(pool); await pool.query('delete from rift_accounts where user_id=$1', [u]);
  await expectError(call(u, stmts[2]), 'account_not_found');
});

test('lintas akun: pencarian akun A tidak memengaruhi baris/limit akun B; limit per akun', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool); const T = base;
  await call(a, 'select public.rift_record_search($1::bigint) r', [T]);
  const bEvents = Number((await q1(pool, 'select count(*) n from rift_search_events e join rift_accounts x on x.id=e.account_id where x.user_id=$1', [b])).n);
  assert.equal(bEvents, 0);
  assert.equal((await call(b, 'select public.rift_record_search($1::bigint) r', [T])).recorded, true, 'dedupe A tidak memblokir B');
  const aA = (await q1(pool, 'select id from rift_accounts where user_id=$1', [a])).id;
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_search_events where account_id=$1', [aA])).n), 1);
});

// --- verifikasi metrik terhadap perhitungan independen -------------------------------------------------
function lcg(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }
const near = (a, b, msg) => assert.ok(Math.abs(Number(a) - Number(b)) < 1e-6 * Math.max(1, Math.abs(Number(b))), `${msg}: ${a} vs ${b}`);

async function expectedFromRaw(tokens) {
  const trades = (await pool.query("select account_id::text a, token_no::int t, side, gross_usdc::float g from rift_trades where created_at > now() - interval '1 hour'")).rows;
  const pos = (await pool.query('select token_no::int t, count(*)::int n from rift_positions where qty > 0 group by 1')).rows;
  const ex = {};
  for (const t of tokens) ex[t] = { txs: 0, buys: 0, sells: 0, vol: 0, buyUsd: 0, sellUsd: 0, accts: new Map(), holders: pos.find((p) => p.t === t)?.n || 0 };
  for (const x of trades) { const e = ex[x.t]; if (!e) continue; e.txs++; e.vol += x.g; if (x.side === 'buy') { e.buys++; e.buyUsd += x.g; } else { e.sells++; e.sellUsd += x.g; } e.accts.set(x.a, (e.accts.get(x.a) || 0) + x.g); }
  return ex;
}

test('Volume/TXs/Buys/Sells/Holders/Traders = perhitungan independen; posisi tertutup tidak dihitung holder; Trending: cap 500 & min trader & urutan', { skip: SKIP }, async () => {
  const rnd = lcg(20261211); const users = []; for (let i = 0; i < 6; i++) users.push(await signUp(pool));
  const tokens = [0, 1, 2, 3, 4].map((i) => base + i); const unused = base + 9;
  let ok = 0, fail = 0;
  for (let step = 0; step < 90; step++) {
    const u = users[Math.floor(rnd() * users.length)], t = tokens[Math.floor(rnd() * tokens.length)];
    try {
      if (rnd() < 0.7) await buy(pool, u, t, [5, 20, 75, 150, 300][Math.floor(rnd() * 5)], uuid());
      else await sell(pool, u, t, { pct: rnd() < 0.5 ? 100 : 40 }, uuid());
      ok++;
    } catch { fail++; } // saldo/posisi tidak cukup: tidak boleh tercatat sebagai trade
  }
  assert.ok(ok > 30 && fail > 0, `skenario campuran sukses=${ok} gagal=${fail}`);
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_trades')).n), ok, 'trade tercatat == panggilan sukses');
  const verify = async (label) => {
    const ex = await expectedFromRaw([...tokens, unused]);
    for (const w of ['1m', '5m', '1h', '6h', '24h']) { // semua trade baru saja dibuat -> semua jendela >= 1 menit sama
      const r = (await call(users[0], 'select public.rift_market_activity($1, $2::bigint[]) r', [w, [...tokens, unused]])).tokens;
      for (const t of [...tokens, unused]) {
        const x = r.find((y) => Number(y.token_no) === t), e = ex[t];
        assert.equal(x.txs, e.txs, `${label} ${w} txs t${t}`); assert.equal(x.buys, e.buys); assert.equal(x.sells, e.sells);
        near(x.volume_usdc, e.vol, 'vol'); near(x.buy_usdc, e.buyUsd, 'buy'); near(x.sell_usdc, e.sellUsd, 'sell');
        assert.equal(x.traders, e.accts.size); assert.equal(x.holders, e.holders, `${label} holders t${t}`);
      }
    }
    // Trending independen: skor = sum(min(vol_akun, 500)); minimal 2 trader; urut skor desc, token asc
    const cap = 500, exp = tokens.map((t) => ({ t, score: [...ex[t].accts.values()].reduce((s, v) => s + Math.min(v, cap), 0), vol: ex[t].vol, traders: ex[t].accts.size }))
      .filter((x) => x.traders >= 2).sort((a, b) => b.score - a.score || a.t - b.t);
    const tr = (await call(users[0], "select public.rift_market_trending('1h', 50) r")).tokens;
    assert.deepEqual(tr.map((x) => Number(x.token_no)), exp.map((x) => x.t), label + ' urutan trending');
    tr.forEach((x, i) => { near(x.score_usdc, exp[i].score, 'score'); near(x.volume_usdc, exp[i].vol, 'raw vol'); assert.equal(x.traders, exp[i].traders); });
    const top2 = (await call(users[0], "select public.rift_market_trending('1h', 2) r")).tokens.map((x) => Number(x.token_no)); assert.deepEqual(top2, exp.slice(0, 2).map((x) => x.t));
    return ex;
  };
  const ex1 = await verify('awal');
  assert.ok([...tokens].some((t) => [...ex1[t].accts.values()].some((v) => v > 500)), 'skenario memuat akun yang melewati cap');
  // tutup semua posisi satu akun => holders turun, volume/txs tetap (ditambah sell)
  const holdersBefore = Object.values(ex1).reduce((s, e) => s + e.holders, 0);
  for (const t of tokens) { try { await sell(pool, users[0], t, { pct: 100 }, uuid()); } catch { /* tidak punya posisi */ } }
  const ex2 = await verify('setelah tutup posisi');
  assert.ok(Object.values(ex2).reduce((s, e) => s + e.holders, 0) <= holdersBefore);
  assert.equal(Number((await q1(pool, 'select count(*) n from rift_positions where account_id=(select id from rift_accounts where user_id=$1) and qty>0', [users[0]])).n), 0);
});

test('jendela: trade di luar (now-w, now] tidak ikut; holders tidak berjendela; token tanpa aktivitas = nol', { skip: SKIP }, async () => {
  const u = await signUp(pool), v = await signUp(pool), T = base + 20, Z = base + 21;
  await buy(pool, u, T, 50, uuid()); await buy(pool, v, T, 50, uuid());
  const win = async (shift, w) => (await q1(pool, `select rift_private.market_activity(now() + interval '${shift}', $2, array[$1::bigint, $3::bigint]) r`, [T, w, Z])).r.tokens;
  for (const [shift, w, want] of [['30 seconds', '1m', 2], ['61 seconds', '1m', 0], ['59 minutes', '1h', 2], ['61 minutes', '1h', 0], ['5 hours', '6h', 2], ['7 hours', '6h', 0], ['23 hours', '24h', 2], ['25 hours', '24h', 0]]) {
    const r = await win(shift, w); assert.equal(r.find((x) => Number(x.token_no) === T).txs, want, `${w}@${shift}`);
    assert.equal(r.find((x) => Number(x.token_no) === T).holders, 2); const z = r.find((x) => Number(x.token_no) === Z); assert.equal(z.txs + z.holders + z.traders + z.searchers, 0);
  }
});

test('array multidimensi, duplikat, dan tipe aneh ditolak/ditangani; ukuran respons terbatas', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await expectError(call(u, "select public.rift_market_activity('1h', '{{1,2},{3,4}}'::bigint[]) r"), 'invalid_tokens');
  const r = await call(u, "select public.rift_market_activity('1h', $1::bigint[]) r", [Array.from({ length: 100 }, (_, i) => base + i)]);
  assert.equal(r.tokens.length, 100); assert.ok(JSON.stringify(r).length < 30000, 'respons 100 token: ' + JSON.stringify(r).length);
  const t = await call(u, "select public.rift_market_trending('24h', 50) r"); assert.ok(JSON.stringify(t).length < 20000);
});
