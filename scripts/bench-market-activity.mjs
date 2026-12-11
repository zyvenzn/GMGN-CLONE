// Benchmark agregasi aktivitas pasar pada DB scratch lokal (BUKAN produksi).
// Data sintetis hanya untuk mengukur performa query; bukan data aplikasi.
// Pakai: RIFT_TEST_PG_URL=... node scripts/bench-market-activity.mjs [jumlah_trade ...]
import { createTestDb, signUp, asUser } from '../tests/db/helpers.mjs';

const sizes = process.argv.slice(2).map(Number).filter(Boolean);
if (!sizes.length) sizes.push(100000, 1000000);
const db = await createTestDb('bench');
const pool = db.pool;
await pool.query("update rift_config set value=0 where key='read_cache_ttl_sec'"); await pool.query("update rift_config set value=1000000 where key like 'read_%limit%'"); // benchmark mengukur query, bukan proteksi
let rift_tok = 0;
const ACCTS = 2000, TOKENS = 3000;
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const p95 = (a) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.ceil(a.length * 0.95) - 1)];
async function timeIt(fn, n = 7) { const t = []; for (let i = 0; i < n; i++) { const s = performance.now(); await fn(); t.push(performance.now() - s); } return { median: +median(t).toFixed(1), p95: +p95(t).toFixed(1) }; }

rift_tok = Number((await pool.query('select rift_private.latest_token_no(rift_private.now_epoch()) - 5 n')).rows[0].n);
const uids = [];
for (let i = 0; i < ACCTS; i++) uids.push(await signUp(pool, `b${i}@bench.io`));
console.log(JSON.stringify({ env: 'PostgreSQL ' + (await pool.query('show server_version')).rows[0].server_version + ' lokal, fsync=off, 1 koneksi per query', accounts: ACCTS, tokens: TOKENS }));
for (const N of sizes) {
  const c = await pool.connect();
  await c.query('truncate rift_trades, rift_search_events, rift_positions cascade');
  await c.query("set session_replication_role = replica");
  await c.query('select setseed(0.42)');
  await c.query(`
    insert into rift_trades (account_id, token_no, side, qty, mid_price, exec_price, mc_at_exec, gross_usdc, fee_usdc, net_usdc, idempotency_key, created_at)
    select a.id, floor($2 * power(random(), 3))::bigint, case when random() < 0.55 then 'buy' else 'sell' end,
           1, 0.000001, 0.000001, 10000, round((1 + random() * 400)::numeric, 6), 1, 1, 'bench-key-' || g, now() - random() * interval '24 hours'
      from generate_series(1, $1) g
      join lateral (select id from (select id, row_number() over (order by id) rn from rift_accounts) x where rn = 1 + (g % $3)) a on true`, [N, TOKENS, ACCTS]);
  await c.query(`
    insert into rift_search_events (account_id, token_no, bucket, created_at)
    select a.id, floor($2 * power(random(), 3))::bigint, date_bin('10 minutes', ts, timestamptz '2000-01-01'), ts
      from (select now() - random() * interval '24 hours' ts, g from generate_series(1, $1 / 5) g) s
      join lateral (select id from (select id, row_number() over (order by id) rn from rift_accounts) x where rn = 1 + (s.g % $3)) a on true
    on conflict do nothing`, [N, TOKENS, ACCTS]);
  await c.query(`
    insert into rift_positions (account_id, token_no, qty, cost_basis)
    select a.id, t, 1, 1 from (select id, row_number() over (order by id) rn from rift_accounts) a,
         generate_series(0, 149) t where (a.rn * 31 + t) % 3 = 0 and $1 > 0 limit 100000`, [N]);
  await c.query("set session_replication_role = origin");
  c.release();
  await pool.query('analyze rift_trades, rift_search_events, rift_positions');
  const cnt = (await pool.query('select (select count(*) from rift_trades) t, (select count(*) from rift_search_events) s, (select count(*) from rift_positions) p')).rows[0];
  const toks100 = Array.from({ length: 100 }, (_, i) => i);
  const uid = uids[0];
  const call = (sql, params) => () => asUser(pool, uid, (cl) => cl.query(sql, params));
  const res = { rows: cnt };
  for (const w of ['1h', '24h']) {
    res['trending_' + w] = await timeIt(call('select public.rift_market_trending($1, 20)', [w]));
    res['hot_' + w] = await timeIt(call('select public.rift_market_hot_searches($1, 20)', [w]));
    res['activity100_' + w] = await timeIt(call('select public.rift_market_activity($1, $2::bigint[])', [w, toks100]));
  }
  res.record_search = await timeIt(async () => { await asUser(pool, uid, (cl) => cl.query('select public.rift_record_search($1::bigint)', [rift_tok])); }, 7).catch((e) => String(e.message));
  const plan = (await pool.query("explain (analyze, buffers, format text) select rift_private.market_trending(now(), '24h', 20)")).rows.map((r) => r['QUERY PLAN']).slice(-2).join(' | ');
  res.note = plan;
  console.log(JSON.stringify({ N, ...res }, null, 1));
}
await db.drop();
