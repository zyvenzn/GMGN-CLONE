// Benchmark rift_token_candles: data besar (trade sintetis HANYA untuk pengukuran, di DB sementara) — bukan bagian produk.
// Jalankan: RIFT_TEST_PG_URL=... NODE_PATH=$(npm root -g) node scripts/bench-token-candles.mjs [jumlahTrade]
import { createTestDb, signUp, asUser, liveToken, q1 } from '../tests/db/helpers.mjs';
const N = Number(process.argv[2] || 200000);
const db = await createTestDb('bnch'); const pool = db.pool;
await pool.query("update rift_config set value=0 where key='read_cache_ttl_sec'");
await pool.query("update rift_config set value=1000000 where key in ('read_rate_limit_per_min','read_heavy_limit_per_min')");
const tok = await liveToken(pool, 15000); const u = await signUp(pool);
const acct = (await q1(pool, 'select id from rift_accounts limit 1')).id;
await pool.query(`insert into rift_trades (account_id, token_no, side, qty, mid_price, exec_price, mc_at_exec, gross_usdc, fee_usdc, net_usdc, idempotency_key, created_at)
  select $1, $2, case when g % 2 = 0 then 'buy' else 'sell' end, 1, 0.000001, 0.000001, 1000, 10, 0.1, 9.9, 'bench-key-' || g, now() - (g * 86400.0 / $3) * interval '1 second' from generate_series(1, $3) g`, [acct, tok, N]);
await pool.query('analyze rift_trades');
const ms = async (f) => { const t = process.hrtime.bigint(); const r = await f(); return [Number(process.hrtime.bigint() - t) / 1e6, r]; };
const call = (tf, l) => asUser(pool, u, async (c) => (await c.query('select public.rift_token_candles($1::bigint,$2,$3) r', [tok, tf, l])).rows[0].r);
console.log(`trades pada token: ${N}`);
for (const [tf, l] of [['1m', 120], ['1m', 300], ['5m', 300], ['15m', 300], ['1h', 300], ['4h', 300], ['24h', 300]]) {
  const xs = []; let r; for (let i = 0; i < 5; i++) { const [t, x] = await ms(() => call(tf, l)); xs.push(t); r = x; }
  xs.sort((a, b) => a - b);
  console.log(`${tf.padEnd(3)} limit ${l}: candle=${r.candles.length} median=${xs[2].toFixed(0)}ms max=${xs[4].toFixed(0)}ms`);
}
const [tc, r] = await ms(() => call('24h', 300));
const sum = r.candles.reduce((s, c) => s + Number(c.v), 0);
console.log(`check: sum volume 24h candle(s)=${sum} (trade dalam <=24h ~ ${N * 10})`);
await db.drop();
