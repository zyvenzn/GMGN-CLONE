// E2E Fase 3: chart candle nyata (Chromium -> gateway -> PostgreSQL dengan migrasi RIFT sebenarnya).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, asUser, buy } from './db/helpers.mjs';
import { startGateway } from './support/gateway.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

let db, gw, browser, chromium;
before(async () => {
  if (SKIP) return;
  ({ chromium } = require('playwright'));
  db = await createTestDb('chartui'); await db.pool.query("update rift_config set value=0 where key='read_cache_ttl_sec'"); gw = await startGateway(db.pool); browser = await chromium.launch();
});
after(async () => { await browser?.close(); await gw?.close(); await db?.drop(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const newPage = async (ctx) => {
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/401|400|404|503|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript((c) => { window.__RIFT_CONFIG__ = c; }, { supabaseUrl: gw.url, supabaseAnonKey: 'test-anon-key-0123456789abcdef' });
  page.errors = errors; return page;
};
const mk = async () => { const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); return { ctx, page: await newPage(ctx) }; };
async function signup(page, email) {
  await page.goto(gw.url + '/'); await page.click('#sw'); await page.fill('#em', email); await page.fill('#pw', 'password123'); await page.click('#go'); await page.waitForSelector('#nav');
}
const tokenN = async (back = 5) => Number((await db.pool.query('select rift_private.latest_token_no(rift_private.now_epoch()) - $1::int as n', [back])).rows[0].n);
const reset = () => { gw.stats.hideRpc = new Set(); gw.stats.failRpc = new Set(); };
const tab = (page, label) => page.locator('.tabs button', { hasText: label }).first().click();
const events = async (email) => Number((await db.pool.query(`select count(*) n from rift_search_events e join rift_accounts a on a.id=e.account_id join auth.users u on u.id=a.user_id where u.email=$1`, [email])).rows[0].n);
const uidOf = async (email) => (await db.pool.query('select id from auth.users where email=$1', [email])).rows[0].id;
const symOf = (page, id) => page.evaluate(async (id) => (await import('/js/core.js')).tokenById(id).sym, id);
const fmt = (page, v) => page.evaluate(async (v) => (await import('/js/ui.js')).usd(v), v);
const pollFor = async (fn, ms = 4000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) return v; await sleep(100); } };
let uniq = 0; const key = () => 'k-' + process.pid + '-' + ++uniq + '-xxxxxxxx';
async function trade(email, tok, usdc) { return buy(db.pool, await uidOf(email), tok, usdc, key()); }
const dbUser = async (email) => { await signUp(db.pool, email); return email; };


const cvData = (page) => page.evaluate(() => ({ ...document.querySelector('#cv').dataset, st: document.querySelector('#cst').dataset.state, msg: document.querySelector('#cst').textContent }));
const waitState = (page, st, ms = 8000) => pollFor(async () => (await cvData(page)).st === st, ms);
const capture = (page) => { const rs = []; page.on('response', async (r) => { if (/rift_token_candles/.test(r.url()) && r.status() === 200) { try { rs.push({ body: await r.json(), req: JSON.parse(r.request().postData() || '{}') }); } catch { /* ignore */ } } }); return rs; };

test('Fase 3: chart memuat candle nyata; enam timeframe; data = hasil server; tanpa Math.random', { skip: SKIP }, async () => {
  reset(); const N = await tokenN(700); const { ctx, page } = await mk(); await signup(page, 'c1@t.io'); const rs = capture(page);
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('#cv'); assert.ok(await waitState(page, 'ok'));
  assert.deepEqual(await page.$$eval('#tf [data-i]', (b) => b.map((x) => x.textContent)), ['1m', '5m', '15m', '1h', '4h', '24h']);
  const d = await cvData(page); assert.equal(d.tf, '1m'); assert.ok(Number(d.n) >= 60, 'candle historis dimuat'); assert.equal(rs[0].req.p_timeframe, '1m'); assert.equal(rs[0].req.p_token_no, N);
  assert.equal(rs[0].body.candles.length, Number(d.n));
  // canvas benar-benar tergambar (bukan kosong)
  const painted = await page.$eval('#cv', (c) => { const g = c.getContext('2d'); const w = c.width, h = c.height; const px = g.getImageData(0, 0, w, h).data; let n = 0; for (let i = 3; i < px.length; i += 4 * 7) if (px[i] > 0) n++; return n; });
  assert.ok(painted > 200, 'canvas tergambar');
  for (const tf of ['5m', '15m', '1h', '4h', '24h']) {
    await page.click(`#tf [data-i="${tf}"]`); await pollFor(async () => (await cvData(page)).tf === tf && (await cvData(page)).st === 'ok');
    const r = rs.filter((x) => x.req.p_timeframe === tf).at(-1); assert.ok(r, tf); assert.equal(r.body.bucket_sec, { '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '24h': 86400 }[tf]);
    assert.equal(Number((await cvData(page)).n), r.body.candles.length);
  }
  const src = await page.evaluate(async () => (await (await fetch('/js/candles.js')).text()) + (await (await fetch('/js/chart.js')).text())); assert.ok(!/Math\.random/.test(src));
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('Fase 3: candle konsisten dengan DB (volume = trade sukses; OHLC = query independen) dan dengan header harga', { skip: SKIP }, async () => {
  reset(); const N = await tokenN(380); const other = await dbUser('c2o@t.io');
  const { ctx, page } = await mk(); await signup(page, 'c2@t.io'); const rs = capture(page);
  await trade('c2@t.io', N, 60); await trade(other, N, 90);
  await asUser(db.pool, await uidOf(other), (c) => c.query('select public.rift_buy($1::bigint,999999,$2,null,3000)', [N, key()])).catch(() => {}); // gagal: tidak masuk
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('#cv'); assert.ok(await waitState(page, 'ok'));
  const r = rs.at(-1).body, live = r.candles.at(-1);
  const ind = await db.pool.query("select coalesce(sum(gross_usdc),0)::text v, count(*)::int n from rift_trades where token_no=$1 and floor(extract(epoch from created_at)/60)*60=$2", [N, live.t]);
  assert.equal(Number(live.v), Number(ind.rows[0].v)); assert.equal(live.n, ind.rows[0].n); assert.equal(live.n, 2);
  // header harga == close candle live (candle live mengikuti harga engine yang sama)
  await pollFor(async () => (await cvData(page)).last !== '' && (await page.textContent('#mc')) === (await fmt(page, Number((await cvData(page)).last))), 4000);
  assert.equal(await page.textContent('#mc'), await fmt(page, Number((await cvData(page)).last)));
  // beli lewat UI -> refresh candle -> volume live naik sesuai DB
  if (!(await page.locator('[data-b]').count())) await page.locator('[data-x]').first().click();
  const before_ = rs.length; await page.click('[data-b]:first-child'); await pollFor(async () => rs.length > before_, 6000);
  await sleep(300); const r2 = rs.at(-1).body.candles.at(-1);
  const ind2 = await db.pool.query("select coalesce(sum(gross_usdc),0)::text v, count(*)::int n from rift_trades where token_no=$1 and floor(extract(epoch from created_at)/$3)*$3=$2", [N, r2.t, 60]);
  assert.equal(Number(r2.v), Number(ind2.rows[0].v)); assert.equal(r2.n, 3);
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('Fase 3: empty / loading / error / unavailable jujur; pulih setelah error; tanpa candle buatan', { skip: SKIP }, async () => {
  reset(); const N = await tokenN(300); const { ctx, page } = await mk(); await signup(page, 'c3@t.io');
  // empty: server mengembalikan nol candle
  await page.route('**/rpc/rift_token_candles', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token_no: N, timeframe: '1m', bucket_sec: 60, as_of: 1, born: true, last: null, last_trade: null, candles: [] }) }));
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('#cv'); assert.ok(await waitState(page, 'empty'));
  assert.match((await cvData(page)).msg, /Belum ada riwayat harga/); assert.equal((await cvData(page)).n, '0');
  await page.unroute('**/rpc/rift_token_candles');
  // loading terlihat selama respons tertunda
  await page.route('**/rpc/rift_token_candles', async (route) => { await sleep(1200); route.continue(); });
  await page.click('#tf [data-i="5m"]'); assert.ok(await waitState(page, 'loading', 1500)); assert.match((await cvData(page)).msg, /Memuat/);
  assert.ok(await waitState(page, 'ok')); await page.unroute('**/rpc/rift_token_candles');
  // error: tanpa data => pesan galat; lalu pulih
  gw.stats.failRpc = new Set(['rift_token_candles']); await page.click('#tf [data-i="15m"]'); assert.ok(await waitState(page, 'error')); assert.match((await cvData(page)).msg, /Gagal memuat/); assert.equal((await cvData(page)).n, '0');
  gw.stats.failRpc = new Set(); assert.ok(await waitState(page, 'ok', 14000), 'pulih otomatis'); assert.ok(Number((await cvData(page)).n) > 0);
  // unavailable: RPC belum ada di server
  gw.stats.hideRpc = new Set(['rift_token_candles']); await page.click('#tf [data-i="1h"]'); assert.ok(await waitState(page, 'unavailable')); assert.match((await cvData(page)).msg, /Belum tersedia/); assert.equal((await cvData(page)).n, '0');
  reset(); assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('Fase 3: ganti token membersihkan chart lama; permintaan tidak menumpuk saat ganti timeframe cepat; layout stabil', { skip: SKIP }, async () => {
  reset(); const A_ = await tokenN(350), B_ = await tokenN(360); const { ctx, page } = await mk(); await signup(page, 'c4@t.io'); const reqs = []; let inflight = 0, maxInflight = 0;
  await page.route('**/rpc/rift_token_candles', async (route) => { reqs.push(JSON.parse(route.request().postData())); inflight++; maxInflight = Math.max(maxInflight, inflight); await sleep(250); inflight--; route.continue(); });
  await page.goto(gw.url + `/#/token/t${A_}`); await page.waitForSelector('#cv'); assert.ok(await waitState(page, 'ok'));
  for (const tf of ['5m', '15m', '1h', '4h', '24h', '1m']) await page.click(`#tf [data-i="${tf}"]`); // klik beruntun
  assert.ok(await pollFor(async () => { const d = await cvData(page); return d.tf === '1m' && d.st === 'ok'; }, 8000));
  assert.ok(maxInflight <= 1, 'maks 1 request candle berjalan; saat ini ' + maxInflight);
  const y0 = await page.$eval('#mt', (e) => e.getBoundingClientRect().y), h0 = await page.$eval('.chart', (e) => e.getBoundingClientRect().height);
  await sleep(2500); assert.equal(await page.$eval('#mt', (e) => e.getBoundingClientRect().y), y0, 'tab bawah tidak bergeser'); assert.equal(await page.$eval('.chart', (e) => e.getBoundingClientRect().height), h0);
  assert.equal(await page.locator('[data-b]').count() > 0, true, 'panel trading tidak collapse');
  const lastA = (await cvData(page)).last;
  reqs.length = 0; await page.goto(gw.url + `/#/token/t${B_}`); await page.waitForSelector('#cv');
  assert.ok(await pollFor(async () => reqs.length > 0)); await sleep(1500);
  assert.ok(reqs.every((r) => r.p_token_no === B_), 'tidak ada request untuk token lama setelah berpindah');
  assert.ok(await waitState(page, 'ok')); assert.notEqual((await cvData(page)).last, lastA, 'data chart token lama tidak terbawa');
  reqs.length = 0; await page.goto(gw.url + '/#/temukan'); await sleep(1500); const n0 = reqs.length; await sleep(11000); assert.equal(reqs.length, n0, 'polling berhenti setelah keluar dari halaman token');
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('Fase 3: Android (Pixel) — tanpa overflow horizontal, timeframe terjangkau, panel trading stabil', { skip: SKIP }, async () => {
  reset(); const N = await tokenN(320); const dev = require('playwright').devices['Pixel 7'];
  const ctx = await browser.newContext({ ...dev }); const page = await newPage(ctx); await signup(page, 'c5@t.io');
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('#cv'); assert.ok(await waitState(page, 'ok'));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'tidak ada scroll horizontal halaman');
  const bw = await page.$$eval('#tf [data-i]', (b) => b.map((x) => { const r = x.getBoundingClientRect(); return [r.left, r.right]; }));
  const vw = await page.evaluate(() => window.innerWidth); assert.ok(bw.every(([l, r]) => l >= 0 && r <= vw), 'semua tombol timeframe terlihat: ' + JSON.stringify(bw) + ' vw=' + vw);
  const y0 = await page.$eval('#mt', (e) => e.getBoundingClientRect().y); await sleep(2000); assert.equal(await page.$eval('#mt', (e) => e.getBoundingClientRect().y), y0);
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});
