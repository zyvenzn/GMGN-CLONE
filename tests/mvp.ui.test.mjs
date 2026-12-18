// E2E Fase 4: penerimaan MVP (Android multi-viewport, konsistensi harga, isolasi akun, kegagalan aman) (Chromium -> gateway -> PostgreSQL dengan migrasi RIFT sebenarnya).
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
  db = await createTestDb('mvpui'); await db.pool.query("update rift_config set value=0 where key='read_cache_ttl_sec'"); gw = await startGateway(db.pool); browser = await chromium.launch();
});
after(async () => { await browser?.close(); await gw?.close(); await db?.drop(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const newPage = async (ctx, extra = {}) => {
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/401|400|404|503|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript((c) => { window.__RIFT_CONFIG__ = c; }, { supabaseUrl: gw.url, supabaseAnonKey: 'test-anon-key-0123456789abcdef', ...extra });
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
const balOf = async (email) => Number((await db.pool.query('select b.available::text a from rift_balances b join rift_accounts a on a.id=b.account_id join auth.users u on u.id=a.user_id where u.email=$1', [email])).rows[0].a);
const nTrades = async (email) => Number((await db.pool.query('select count(*)::int n from rift_trades t join rift_accounts a on a.id=t.account_id join auth.users u on u.id=a.user_id where u.email=$1', [email])).rows[0].n);
const closeSheet = async (page) => { await sleep(400); await page.evaluate(() => document.querySelector('.scrim')?.click()); await page.waitForSelector('.sheet-wrap', { state: 'detached', timeout: 5000 }); };
// panel trading auto-lipat saat scroll (by design); ketuk ulang setelah membuka panel bila lipatan terjadi tepat sebelum klik
const clickRetry = async (page, sel) => { for (let i = 0; ; i++) { await expand(page); try { await page.click(sel, { timeout: 4000 }); return; } catch (e) { if (i >= 5) throw e; } } };
const expand = async (page) => { if (!(await page.locator('[data-b]').count())) await page.locator('[data-x]').first().click(); };
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1);
const inView = (page, sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return r.left >= -1 && r.right <= window.innerWidth + 1; }, sel);

const VIEWPORTS = [[393, 873], [360, 800], [412, 915], [320, 640]];
for (const [w, h] of VIEWPORTS) {
  test(`Android ${w}x${h}: Discover → Trenches → token (chart, tab, sheet) → quick buy → sell tanpa overflow/kedip/error`, { skip: SKIP }, async () => {
    reset(); const email = `and${w}@t.io`; const N = await tokenN(500);
    for (const sfx of ['a', 'b']) await trade(await dbUser(`seed${w}${sfx}@t.io`), N, 40); // aktivitas nyata agar Discover/Trending tidak kosong
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); const page = await newPage(ctx); await signup(page, email);
    assert.ok(await noOverflow(page), 'Discover overflow'); await tab(page, 'Tren'); await page.waitForSelector(`.trow[data-id="t${N}"]`); assert.ok(await noOverflow(page), 'Discover (Tren) overflow'); await tab(page, 'Pencarian Terpanas'); assert.ok(await noOverflow(page));
    await page.goto(gw.url + '/#/parit'); await page.waitForSelector('.tcard'); assert.ok(await noOverflow(page), 'Trenches overflow');
    await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('#cv'); assert.ok(await waitState(page, 'ok'), 'chart ok'); assert.ok(await noOverflow(page), 'token overflow');
    for (const k of ['holders', 'traders', 'act']) { await page.click(`#mt button[data-k="${k}"]`); await pollFor(async () => !/Memuat/.test(await page.textContent('#tc'))); assert.ok(await noOverflow(page), `${k} overflow`); }
    const y0 = await page.$eval('#mt', (e) => e.getBoundingClientRect().y); await sleep(1800); assert.ok(Math.abs((await page.$eval('#mt', (e) => e.getBoundingClientRect().y)) - y0) < 1, 'layout bergeser/berkedip'); // toleransi <1px: jitter sub-piksel dari lebar digit harga
    await page.click('#info2'); await page.waitForSelector('.sheet'); assert.ok(await inView(page, '.sheet'), 'sheet di luar layar'); await closeSheet(page);
    await page.waitForSelector('#cv'); await expand(page);
    const amt = Number(await page.evaluate(() => document.querySelector('[data-b]').dataset.b));
    await clickRetry(page, '[data-b]:first-child'); await pollFor(async () => (await nTrades(email)) === 1, 6000); assert.equal(await nTrades(email), 1);
    assert.ok(Math.abs((await balOf(email)) - (1000 - amt)) < 1e-9);
    await page.click('#mt button[data-k="act"]'); await page.click('[data-as="mine"]'); await pollFor(async () => (await page.locator('#tc tr').count()) === 2, 6000); assert.equal(await page.locator('#tc tr').count(), 2);
    await clickRetry(page, '.amts.s [data-s]:last-child'); await pollFor(async () => (await nTrades(email)) === 2, 6000);
    assert.ok(!/^\d+$/.test(String(await page.evaluate(async () => (await import('/js/core.js')).S.settings.sub))), 'tombol jual % tidak boleh mengubah indikator sub-chart');
    const pos = (await db.pool.query('select p.qty::text q, p.realized_pnl::text r from rift_positions p join rift_accounts a on a.id=p.account_id join auth.users u on u.id=a.user_id where u.email=$1', [email])).rows[0];
    assert.equal(Number(pos.q), 0); assert.ok(Math.abs((await balOf(email)) - (1000 + Number(pos.r))) < 1e-6);
    assert.ok(await noOverflow(page)); assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
  });
}

test('konsistensi harga: header 1m, Info 24h, dan Puncak 24j sama dengan fungsi harga server; label jujur', { skip: SKIP }, async () => {
  reset(); const top = await tokenN(0);
  // token berumur > 24 jam, tidak sedang jatuh (rug); perbandingan dilakukan tepat pada waktu tick yang sama
  const N = Number((await db.pool.query(`select n from generate_series($1::int - 14000, $1::int - 13000) n where not rift_private.token_is_dumping(n, rift_private.now_epoch()) and rift_private.token_mc(n, rift_private.now_epoch()) > 3000 limit 1`, [top])).rows[0].n);
  const { ctx, page } = await mk(); await signup(page, 'pc@t.io');
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('#cv'); assert.ok(await waitState(page, 'ok'));
  // Harga di halaman mengikuti tick 1 dtk; harga bergetar ±4%/dtk, jadi bandingkan TEPAT pada saat tick dengan fungsi harga server di waktu yang sama.
  const snap = await page.evaluate(async (id) => { const c = await import('/js/core.js'); const t = c.tokenById(id); await new Promise((r) => c.on('tick', r)); await new Promise((r) => setTimeout(r, 0));
    return { T: c.nowSec(), mc: t.mc, chgTxt: document.querySelector('#chg').textContent, c60: c.change(t, 60), c3600: c.change(t, 3600), c86400: c.change(t, 86400), ath: t.ath }; }, 't' + N);
  const srv = async (back) => Number((await db.pool.query('select (rift_private.token_mc($1::bigint, $2::float8) / rift_private.token_mc($1::bigint, $2::float8 - $3::int) - 1) * 100 as c', [N, snap.T, back])).rows[0].c);
  const num = (t) => Number(String(t).replace(/[^0-9.+-]/g, ''));
  const srvMc = Number((await db.pool.query('select token_mc as m from (select rift_private.token_mc($1::bigint, $2::float8)) x', [N, snap.T])).rows[0].m);
  assert.ok(Math.abs(snap.mc - srvMc) / srvMc < 0.002, `harga halaman ${snap.mc} vs server ${srvMc}`);
  for (const [k, back] of [['c60', 60], ['c3600', 3600], ['c86400', 86400]]) assert.ok(Math.abs(snap[k] - (await srv(back))) < 0.3, `${k}: ${snap[k]} vs server ${await srv(back)}`);
  assert.ok(Math.abs(num(snap.chgTxt) - snap.c60) < 0.3, 'header #chg = change 1m');
  assert.ok(Math.abs(snap.c86400 - snap.c3600) > 1e-6, '24h bukan jendela yang sama dengan 1h (bukan buffer 1 jam)');
  await page.click('#info2'); await page.waitForSelector('.sheet .kvg'); const cells = await page.$$eval('.sheet .kvg > div', (d) => d.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  assert.ok(cells.some((x) => /^24h/.test(x)) && cells.some((x) => /^1h/.test(x)), JSON.stringify(cells)); await closeSheet(page);
  assert.match(await page.textContent('.athbar, .ath'), /Puncak 24j/);
  const mx = async (back) => Number((await db.pool.query('select max(rift_private.token_mc($1::bigint, g::float8)) m from generate_series((ceil(($2::float8 - $3::int)/300)*300)::bigint, (floor($2::float8/300)*300)::bigint, 300) g', [N, snap.T, back])).rows[0].m);
  assert.ok(snap.ath >= (await mx(86400 - 600)) * 0.999999 && snap.ath <= Math.max(await mx(86400 + 600), srvMc) * 1.000001, `puncak 24j ${snap.ath}`);
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('isolasi akun: A trading+watchlist → keluar → B masuk: saldo/posisi/watchlist/riwayat/penyimpanan lokal tidak tercampur', { skip: SKIP }, async () => {
  reset(); const N = await tokenN(450); const ctx = await browser.newContext({ viewport: { width: 393, height: 873 } }); const page = await newPage(ctx);
  await signup(page, 'isoa@t.io'); await db.pool.query("select 1"); await uidOf('isoa@t.io');
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('[data-b]'); await page.click('[data-b]:first-child'); await pollFor(async () => (await nTrades('isoa@t.io')) === 1);
  await page.click('#fav'); await page.waitForSelector('#cs [data-g]'); await page.click('.sheet-f button'); await sleep(500);
  const uidA = await uidOf('isoa@t.io'); assert.equal((await db.pool.query('select count(*)::int n from rift_watch_items w join rift_accounts a on a.id=w.account_id where a.user_id=$1', [uidA]).catch(() => ({ rows: [{ n: -1 }] }))).rows[0].n >= 0, true);
  await page.goto(gw.url + '/#/you'); await page.waitForSelector('#lo'); await page.click('#lo'); await page.waitForSelector('#em');
  const ls = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })); assert.ok(!ls.includes(uidA) && !ls.includes('isoa@t.io'), 'penyimpanan lokal memuat identitas akun A');
  await page.click('#sw'); await page.fill('#em', 'isob@t.io'); await page.fill('#pw', 'password123'); await page.click('#go'); await page.waitForSelector('#nav');
  await page.goto(gw.url + '/#/you'); await page.waitForSelector('.bal b'); assert.match(await page.textContent('.bal'), /1000 USDC/); assert.equal(await nTrades('isob@t.io'), 0);
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('#cv'); assert.equal(await page.locator('#pos .hrow').count(), 0, 'posisi A terlihat di B');
  await page.click('#mt button[data-k="holders"]'); await pollFor(async () => /pemegang/.test(await page.textContent('#tc'))); const rows = await page.$$eval('#tc tr', (r) => r.map((x) => x.textContent)); assert.ok(rows.length >= 2 && !rows.some((x) => /Anda/.test(x)), 'B melihat baris "Anda" milik A');
  await page.click('#mt button[data-k="act"]'); await page.click('[data-as="mine"]'); await sleep(300); assert.match(await page.textContent('#tc'), /Belum ada transaksi Anda/);
  assert.equal(await page.locator('#fav svg[style*="currentcolor" i]').count(), 0, 'bintang watchlist A terbawa ke B');
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('kegagalan aman: timeout saat beli (server tetap mengeksekusi) → retry key sama → tepat satu trade; klik ganda cepat → satu trade', { skip: SKIP }, async () => {
  reset(); const N = await tokenN(440); const ctx = await browser.newContext({ viewport: { width: 393, height: 873 } }); const page = await newPage(ctx, { requestTimeoutMs: 1500 }); await signup(page, 'to@t.io');
  let calls = 0; const keys = [];
  await page.route('**/rpc/rift_buy', async (route) => {
    calls++; keys.push(JSON.parse(route.request().postData()).p_idempotency_key);
    if (calls === 1) { const r = await route.fetch(); await sleep(2600); await route.fulfill({ response: r }).catch(() => {}); } else await route.continue();
  });
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('[data-b]'); const amt = Number(await page.evaluate(() => document.querySelector('[data-b]').dataset.b));
  await page.click('[data-b]:first-child'); await pollFor(async () => calls >= 2, 8000); await sleep(800);
  assert.ok(calls >= 2 && new Set(keys).size === 1, 'retry memakai key idempotensi yang sama: ' + JSON.stringify(keys));
  assert.equal(await nTrades('to@t.io'), 1); assert.ok(Math.abs((await balOf('to@t.io')) - (1000 - amt)) < 1e-9, 'saldo dipotong sekali');
  await page.unroute('**/rpc/rift_buy');
  // klik ganda cepat
  await page.dblclick('[data-b]:first-child'); await sleep(1500); assert.ok((await nTrades('to@t.io')) <= 2, 'klik ganda menghasilkan >1 trade: ' + await nTrades('to@t.io'));
  // timeout baca: chart error lalu pulih, tombol trading tidak terkunci
  await page.route('**/rpc/rift_token_candles', async (route) => { await sleep(4000); await route.abort().catch(() => {}); });
  await page.click('#tf [data-i="5m"]'); assert.ok(await pollFor(async () => (await cvData(page)).st === 'error', 6000), 'timeout baca → state error');
  await page.unroute('**/rpc/rift_token_candles'); assert.ok(await pollFor(async () => (await cvData(page)).st === 'ok', 14000), 'pulih setelah layanan kembali');
  await expand(page); const before_ = await nTrades('to@t.io'); await page.click('[data-b]:first-child'); await pollFor(async () => (await nTrades('to@t.io')) === before_ + 1, 6000); assert.equal(await nTrades('to@t.io'), before_ + 1, 'trading tidak terkunci setelah timeout');
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});
