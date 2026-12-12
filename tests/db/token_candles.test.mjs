// Phase 3: RPC candle OHLC + volume. Harga = token_mc (authoritative); volume = trade sukses. Diverifikasi dengan query independen.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, asUser, q1, expectError, buy, sell, liveToken, uuid } from './helpers.mjs';
import { checkInvariants, assertInvariants } from './invariants.mjs';

let db, pool, old, young;
const TFS = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '24h': 86400 };
before(async () => {
  if (SKIP) return;
  db = await createTestDb('cdl'); pool = db.pool;
  await pool.query("update rift_config set value=0 where key='read_cache_ttl_sec'");
  await pool.query("update rift_config set value=100000 where key in ('read_rate_limit_per_min','read_heavy_limit_per_min')");
  old = await liveToken(pool, 700); young = await liveToken(pool, 8);
});
after(async () => { if (db) { assertInvariants(assert, await checkInvariants(pool)); await db.drop(); } });

const rpc = (uid, sql, params = []) => asUser(pool, uid, async (c) => (await c.query(sql, params)).rows[0].r);
const candles = (u, n, tf = '1m', l = 120) => rpc(u, 'select public.rift_token_candles($1::bigint,$2,$3) r', [n, tf, l]);
const nowE = async () => Number((await q1(pool, 'select extract(epoch from clock_timestamp()) e')).e);
const priv = async (n, tf, l, at) => (await q1(pool, 'select rift_private.token_candles($1::float8,$2::bigint,$3,$4) r', [at, n, tf, l])).r;
const mcAt = async (n, at) => Number((await q1(pool, 'select round(rift_private.token_mc($1::bigint,$2::float8)::numeric,6)::text m', [n, at])).m);

// Hitung ulang OHLC secara independen (grid titik sampel dibangun dari sisi JS, harga dari token_mc).
async function expected(n, tf, at, bs) {
  const w = TFS[tf], birth = Number((await q1(pool, 'select rift_private.mkt_birth($1::bigint) b', [n])).b);
  const s = Math.max(bs, birth), e = Math.min(bs + w, at);
  const ts = new Set([s, e]); for (let k = 0; k <= 60; k++) { const x = bs + (k * w) / 60; if (x >= s && x <= e) ts.add(x); }
  const arr = [...ts].sort((a, b) => a - b); const px = []; for (const t of arr) px.push(await mcAt(n, t));
  return { o: px[0], c: px[px.length - 1], h: Math.max(...px), l: Math.min(...px) };
}

test('struktur: urut menaik, jarak = bucket, bucket terakhir live, batas limit, tf valid', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  for (const tf of Object.keys(TFS)) {
    const r = await candles(u, old, tf, 30), w = TFS[tf];
    assert.equal(r.timeframe, tf); assert.equal(r.bucket_sec, w); assert.equal(r.born, true);
    assert.ok(r.candles.length >= 1 && r.candles.length <= 30);
    r.candles.forEach((c, i) => {
      assert.equal(c.t % w, 0, 'bucket selaras epoch server');
      if (i) assert.equal(c.t - r.candles[i - 1].t, w);
      assert.equal(c.live, i === r.candles.length - 1);
      assert.ok(c.h >= Math.max(c.o, c.c) && c.l <= Math.min(c.o, c.c) && c.l > 0);
      if (i) assert.equal(c.o, r.candles[i - 1].c, 'close = open candle berikutnya (kontinu)');
    });
    assert.equal(Math.floor(r.as_of / w) * w, r.candles[r.candles.length - 1].t);
  }
  assert.equal((await candles(u, old, '1m', 5)).candles.length, 5);
});

test('OHLC identik dengan perhitungan independen untuk semua timeframe', { skip: SKIP }, async () => {
  for (const tf of Object.keys(TFS)) {
    const at = Math.floor(await nowE()), r = await priv(old, tf, 6, at);
    assert.ok(r.candles.length >= 1);
    for (const c of r.candles) {
      const x = await expected(old, tf, at, c.t);
      assert.deepEqual([c.o, c.h, c.l, c.c].map(Number), [x.o, x.h, x.l, x.c], `${tf} @${c.t}`);
    }
  }
});

test('harga terakhir = harga token server; close candle live = harga pada as_of; closed candle stabil (dapat dipulihkan)', { skip: SKIP }, async () => {
  const u = await signUp(pool); const at = Math.floor(await nowE());
  const a = await priv(old, '1m', 10, at), b = await priv(old, '1m', 10, at + 25);
  assert.equal(Number(a.last.mc), await mcAt(old, at));
  assert.equal(Number(a.candles.at(-1).c), await mcAt(old, at));
  assert.ok(Math.abs(Number(a.last.price) - Number(a.last.mc) / 1e9) < 1e-15);
  const live = a.candles.at(-1).t; // candle yang sudah tutup tidak berubah ketika waktu maju
  assert.deepEqual(b.candles.filter((c) => c.t < live && c.t >= b.candles[0].t && c.t >= a.candles[0].t), a.candles.filter((c) => c.t < live && c.t >= b.candles[0].t));
  const pub = await candles(u, old, '1m', 5); assert.equal(Number(pub.last.mc), await mcAt(old, pub.as_of));
});

test('volume = jumlah gross_usdc trade sukses per bucket; gagal & replay idempoten tidak dihitung; bucket kosong = 0', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool), T = await liveToken(pool, 650);
  await buy(pool, a, T, 100, uuid()); await buy(pool, b, T, 40, uuid());
  const k = uuid(); await buy(pool, a, T, 25, k); await buy(pool, a, T, 25, k); // replay
  await expectError(buy(pool, a, T, 999999, uuid()), 'insufficient_balance');
  await sell(pool, a, T, { pct: 50 }, uuid());
  const at = await nowE(), r = await priv(T, '1m', 10, at);
  const live = r.candles.at(-1);
  const ind = await q1(pool, "select sum(gross_usdc)::text v, count(*)::int n from rift_trades where token_no=$1 and floor(extract(epoch from created_at)/60)*60 = $2", [T, live.t]);
  assert.equal(Number(live.v), Number(ind.v)); assert.equal(live.n, ind.n);
  const totalAll = await q1(pool, 'select sum(gross_usdc)::text v, count(*)::int n from rift_trades where token_no=$1', [T]);
  const h = await priv(T, '24h', 3, at);
  assert.equal(h.candles.reduce((s, c) => s + Number(c.v), 0), Number(totalAll.v)); // semua trade, tanpa duplikasi/gagal
  assert.equal(h.candles.reduce((s, c) => s + c.n, 0), totalAll.n); assert.equal(totalAll.n, 4);
  const empty = r.candles.filter((c) => c.n === 0); assert.ok(empty.length > 0); assert.ok(empty.every((c) => Number(c.v) === 0), 'bucket tanpa trade bervolume 0');
  assert.ok(Number(live.v) > 0);
});

test('mc_at_exec setiap trade berada dalam [low, high] candle bucket-nya (konsisten dengan engine eksekusi)', { skip: SKIP }, async () => {
  const a = await signUp(pool), T = await liveToken(pool, 640);
  for (let i = 0; i < 4; i++) { await buy(pool, a, T, 10 + i, uuid()); await new Promise((r) => setTimeout(r, 300)); }
  const trades = (await pool.query('select mc_at_exec::float8 mc, extract(epoch from created_at)::float8 e from rift_trades where token_no=$1', [T])).rows;
  for (const tf of ['1m', '5m', '1h']) {
    const r = await priv(T, tf, 5, await nowE()), w = TFS[tf];
    for (const t of trades) { const c = r.candles.find((x) => x.t === Math.floor(t.e / w) * w); assert.ok(c, 'candle ada'); assert.ok(t.mc >= Number(c.l) && t.mc <= Number(c.h), `${tf} ${t.mc} di luar [${c.l},${c.h}]`); }
  }
  // harga eksekusi tercatat sama dengan fungsi harga server pada waktu eksekusi (selisih waktu < 1 dtk)
  const tr = (await pool.query('select mc_at_exec::float8 mc, extract(epoch from created_at)::float8 e from rift_trades where token_no=$1 order by created_at limit 1', [T])).rows[0];
  const near = await Promise.all([-1, 0, 1].map((d) => mcAt(T, tr.e + d))); assert.ok(near.some((x) => Math.abs(x - tr.mc) / tr.mc < 0.01));
});

test('token muda: candle dimulai saat lahir (tanpa candle sebelum lahir); token belum lahir: kosong', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  const r = await candles(u, young, '1m', 50), birth = Number((await q1(pool, 'select rift_private.mkt_birth($1::bigint) b', [young])).b);
  assert.equal(r.candles[0].t, Math.floor(birth / 60) * 60); assert.ok(r.candles.length <= 2);
  assert.equal(Number(r.candles[0].o), await mcAt(young, birth), 'open = harga saat lahir');
  const unborn = young + 100000, x = await candles(u, unborn, '1h', 10);
  assert.equal(x.born, false); assert.deepEqual(x.candles, []); assert.equal(x.last, null);
});

test('last_trade: trade terbaru tersimpan dan dikembalikan (anonim); tanpa trade = null', { skip: SKIP }, async () => {
  const a = await signUp(pool), T = await liveToken(pool, 630), T2 = await liveToken(pool, 631);
  assert.equal((await candles(a, T2, '1m', 3)).last_trade, null);
  await buy(pool, a, T, 30, uuid());
  const r = await candles(a, T, '1m', 3), row = await q1(pool, 'select mc_at_exec::float8 mc from rift_trades where token_no=$1 order by created_at desc limit 1', [T]);
  assert.equal(Number(r.last_trade.mc), row.mc); assert.deepEqual(Object.keys(r.last_trade).sort(), ['at', 'mc']);
});

test('validasi & keamanan: timeframe/limit/token; anon ditolak; tanpa UUID/identitas; hasil sama untuk akun berbeda; read-only', { skip: SKIP }, async () => {
  const a = await signUp(pool, 'cdl-a@t.io'), b = await signUp(pool, 'cdl-b@t.io'), T = await liveToken(pool, 620);
  await buy(pool, a, T, 50, uuid());
  for (const tf of ['2m', '', null, '1d', '1M']) await expectError(candles(a, T, tf), 'invalid_timeframe');
  for (const l of [0, 301, -1, null]) await expectError(candles(a, T, '1m', l), 'invalid_limit');
  for (const n of [-1, null, '9007199254740992']) await expectError(candles(a, n), 'invalid_token');
  await expectError(asUser(pool, null, (c) => c.query("select public.rift_token_candles(1,'1m',5)")), 'not_authenticated');
  const f = 'public.rift_token_candles(bigint, text, integer)';
  const p = await q1(pool, `select has_function_privilege('anon','${f}','execute') x, has_function_privilege('public','${f}','execute') y, has_function_privilege('authenticated','${f}','execute') z, has_function_privilege('authenticated','rift_private.token_candles(double precision,bigint,text,integer)','execute') w`);
  assert.deepEqual([p.x, p.y, p.z, p.w], [false, false, true, false]);
  const snap = async () => JSON.stringify([(await pool.query('select * from rift_balances order by 1')).rows, (await pool.query('select count(*) n, sum(amount) s from rift_ledger_entries')).rows, (await pool.query('select count(*) n from rift_trades')).rows]);
  const s0 = await snap(); const ra = await candles(a, T, '1h', 3), rb = await candles(b, T, '1h', 3);
  assert.equal(await snap(), s0);
  assert.equal(JSON.stringify(ra.candles.filter((c) => !c.live)), JSON.stringify(rb.candles.filter((c) => !c.live)), 'isolasi: data publik sama untuk semua akun');
  assert.deepEqual(Object.keys(ra.candles[0]).sort(), Object.keys(rb.candles[0]).sort());
  const s = JSON.stringify(ra); assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(s) && !/account_id|user_id|email|is_me/i.test(s));
});

test('rate limit baca berlaku untuk candle (heavy)', { skip: SKIP }, async () => {
  const s = Number((await q1(pool, 'select extract(second from clock_timestamp()) s')).s); if (s > 50) await new Promise((r) => setTimeout(r, (61 - s) * 1000));
  await pool.query("update rift_config set value=2 where key='read_heavy_limit_per_min'");
  const u = await signUp(pool); await candles(u, old, '1m', 5); await candles(u, old, '5m', 5);
  await expectError(candles(u, old, '1h', 5), 'rate_limited');
  await pool.query("update rift_config set value=100000 where key='read_heavy_limit_per_min'");
});

test('cache singkat: panggilan kedua dalam TTL memakai hasil yang sama; TTL 0 menghitung ulang', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await pool.query("update rift_config set value=30 where key='read_cache_ttl_sec'");
  const a = await candles(u, old, '5m', 7), b = await candles(u, old, '5m', 7);
  assert.equal(a.as_of, b.as_of);
  await pool.query("update rift_config set value=0 where key='read_cache_ttl_sec'");
  const c = await candles(u, old, '5m', 7); assert.ok(c.as_of > a.as_of);
});
