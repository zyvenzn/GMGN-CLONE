// Latensi rift_buy / rift_sell dengan vs tanpa index baru (migrasi 0400) pada dataset benchmark yang sama.
// DB scratch lokal; data sintetis hanya untuk pengukuran. Pakai: RIFT_TEST_PG_URL=... node scripts/bench-trade-latency.mjs [jumlah_trade]
import { createTestDb, signUp, asUser, buy, sell, liveToken } from '../tests/db/helpers.mjs';
import { randomUUID } from 'node:crypto';

const N = Number(process.argv[2]) || 1000000, ACCTS = 2000, TOKENS = 3000, OPS = 300, ROUNDS = 3;
const db = await createTestDb('benchlat'); const pool = db.pool;
const uids = []; for (let i = 0; i < ACCTS; i++) uids.push(await signUp(pool, `l${i}@bench.io`));
const c = await pool.connect();
await c.query('set session_replication_role = replica'); await c.query('select setseed(0.42)');
await c.query(`insert into rift_trades (account_id, token_no, side, qty, mid_price, exec_price, mc_at_exec, gross_usdc, fee_usdc, net_usdc, idempotency_key, created_at)
  select a.id, floor($2 * power(random(), 3))::bigint, case when random() < 0.55 then 'buy' else 'sell' end, 1, 0.000001, 0.000001, 10000,
         round((1 + random() * 400)::numeric, 6), 1, 1, 'bench-key-' || g, now() - random() * interval '24 hours'
    from generate_series(1, $1) g join lateral (select id from (select id, row_number() over (order by id) rn from rift_accounts) x where rn = 1 + (g % $3)) a on true`, [N, TOKENS, ACCTS]);
await c.query(`insert into rift_positions (account_id, token_no, qty, cost_basis)
  select a.id, t, 1, 1 from (select id, row_number() over (order by id) rn from rift_accounts) a, generate_series(0, 149) t where (a.rn * 31 + t) % 3 = 0 limit 100000`);
await c.query('set session_replication_role = origin'); c.release();
await pool.query('analyze rift_trades, rift_positions');
const IDX = [['rift_trades_token_time_idx', 'on public.rift_trades (token_no, created_at desc) include (account_id, side, gross_usdc)'],
  ['rift_trades_time_idx', 'on public.rift_trades (created_at desc) include (token_no, account_id, side, gross_usdc)'],
  ['rift_positions_holders_idx', 'on public.rift_positions (token_no) include (account_id) where qty > 0']];
const setIdx = async (on) => { for (const [n, d] of IDX) await pool.query(on ? `create index if not exists ${n} ${d}` : `drop index if exists ${n}`); await pool.query('analyze rift_trades, rift_positions'); };
const tok = await liveToken(pool, 5);
const pct = (a, p) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.ceil(a.length * p) - 1)];
let acctCursor = 0;
async function round() {
  const b = [], s = [];
  for (let i = 0; i < OPS; i++) {
    const u = uids[acctCursor++ % ACCTS];
    let t0 = performance.now(); await buy(pool, u, tok, 2, randomUUID()); b.push(performance.now() - t0);
    t0 = performance.now(); await sell(pool, u, tok, { pct: 50 }, randomUUID()); s.push(performance.now() - t0);
  }
  return { b, s };
}
const res = { with: { b: [], s: [] }, without: { b: [], s: [] } };
await round(); // pemanasan
for (let r = 0; r < ROUNDS; r++) for (const mode of r % 2 ? ['without', 'with'] : ['with', 'without']) {
  await setIdx(mode === 'with'); const x = await round(); res[mode].b.push(...x.b); res[mode].s.push(...x.s);
}
const sum = (a) => ({ n: a.length, median_ms: +pct(a, 0.5).toFixed(2), p95_ms: +pct(a, 0.95).toFixed(2), mean_ms: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) });
console.log(JSON.stringify({ trades_in_table: N, accounts: ACCTS, env: 'PostgreSQL lokal fsync=off, sekuensial, RPC publik sebagai authenticated',
  with_indexes: { buy: sum(res.with.b), sell: sum(res.with.s) }, without_indexes: { buy: sum(res.without.b), sell: sum(res.without.s) } }, null, 1));
await db.drop();
