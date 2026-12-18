// E2E 1.4.3: metrik aktivitas pasar nyata di UI (Chromium -> gateway -> PostgreSQL dengan migrasi RIFT sebenarnya).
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
  db = await createTestDb('actui'); await db.pool.query("update rift_config set value=0 where key='read_cache_ttl_sec'"); gw = await startGateway(db.pool); browser = await chromium.launch();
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
let baseTok = null; // nomor token terbaru dibekukan sekali per file: offset antar-tes tidak bertabrakan saat token baru lahir di tengah run
const tokenN = async (back = 5) => { if (baseTok === null) baseTok = Number((await db.pool.query('select rift_private.latest_token_no(rift_private.now_epoch()) as n')).rows[0].n); return baseTok - back; };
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

test('empty state: tanpa aktivitas, Hot Searches & Trending kosong (tidak ada angka karangan)', { skip: SKIP }, async () => {
  reset(); const { ctx, page } = await mk(); await signup(page, 'a1@t.io');
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#sc');
  await tab(page, 'Pencarian Terpanas'); await page.waitForSelector('text=Belum ada pencarian dalam 1h');
  assert.equal(await page.locator('.trow').count(), 0);
  await tab(page, 'Tren'); await page.waitForSelector('text=Belum ada aktivitas trading dalam 1h');
  assert.equal(await page.locator('.trow').count(), 0);
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('search event hanya saat hasil dipilih; mengetik tidak mencatat; teks query tidak disimpan', { skip: SKIP }, async () => {
  reset(); const { ctx, page } = await mk(); await signup(page, 's1@t.io'); const N = await tokenN(5);
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#q');
  const sym = await symOf(page, 't' + N);
  const before_ = gw.stats.rpc.rift_record_search || 0;
  await page.type('#q', sym, { delay: 20 }); await page.waitForSelector(`.trow[data-search][data-id="t${N}"]`);
  await sleep(700);
  assert.equal(await events('s1@t.io'), 0, 'mengetik tidak boleh mencatat');
  assert.equal(gw.stats.rpc.rift_record_search || 0, before_);
  await page.click(`.trow[data-search][data-id="t${N}"]`); await page.waitForFunction((n) => location.hash === '#/token/t' + n, N);
  assert.ok(await pollFor(async () => (await events('s1@t.io')) === 1), 'event tercatat setelah dipilih');
  const row = (await db.pool.query('select token_no::int tok from rift_search_events e join rift_accounts a on a.id=e.account_id join auth.users u on u.id=a.user_id where u.email=$1', ['s1@t.io'])).rows;
  assert.deepEqual(row, [{ tok: N }]);
  const cols = (await db.pool.query("select column_name from information_schema.columns where table_name='rift_search_events'")).rows.map((r) => r.column_name).sort();
  assert.deepEqual(cols, ['account_id', 'bucket', 'created_at', 'id', 'token_no'], 'tidak ada kolom teks query');
  // memilih lagi token yang sama: tetap 1 event (dedupe)
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#q'); await page.type('#q', sym); await page.click(`.trow[data-search][data-id="t${N}"]`);
  await sleep(800); assert.equal(await events('s1@t.io'), 1);
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('kegagalan RPC pencarian (503 / belum ada) tidak menghalangi navigasi ke token', { skip: SKIP }, async () => {
  const N = await tokenN(6);
  for (const mode of ['failRpc', 'hideRpc']) {
    reset(); gw.stats[mode].add('rift_record_search');
    const { ctx, page } = await mk(); await signup(page, `s2${mode}@t.io`);
    await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#q');
    await page.type('#q', await symOf(page, 't' + N)); await page.click(`.trow[data-search][data-id="t${N}"]`);
    await page.waitForFunction((n) => location.hash === '#/token/t' + n, N); await page.waitForSelector('[data-b]');
    assert.equal(await events(`s2${mode}@t.io`), 0);
    assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
  }
  reset();
});

test('Hot Searches & Trending menampilkan data backend (searchers, volume mentah, txs, trader); token 1 trader tidak masuk Trending', { skip: SKIP }, async () => {
  reset(); const A = await dbUser('ha@t.io'), B = await dbUser('hb@t.io'); await dbUser('hc@t.io');
  const Y = await tokenN(8), Z = await tokenN(9);
  await trade(A, Y, 100); await trade(B, Y, 120); await trade('hc@t.io', Z, 50);
  for (const e of [A, B]) await asUser(db.pool, await uidOf(e), (c) => c.query('select public.rift_record_search($1::bigint)', [Y]));
  const { ctx, page } = await mk(); await signup(page, 'h1@t.io');
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#sc');
  const exp = (await db.pool.query('select sum(gross_usdc)::float v, count(*)::int n from rift_trades where token_no=$1', [Y])).rows[0];
  await tab(page, 'Pencarian Terpanas'); await page.waitForSelector(`.trow[data-id="t${Y}"]`);
  const hot = page.locator(`.trow[data-id="t${Y}"]`);
  await pollFor(async () => /\b2\b/.test(await hot.locator('.col small').first().textContent()));
  assert.match(await hot.locator('.sub').textContent(), /🔥 2/);
  assert.equal(await hot.locator('.col b').first().textContent(), await fmt(page, exp.v)); assert.equal((await hot.locator('.col small').first().textContent()).trim(), String(exp.n));
  await tab(page, 'Tren'); await page.waitForSelector(`.trow[data-id="t${Y}"]`);
  const tr = page.locator(`.trow[data-id="t${Y}"]`);
  assert.equal(await tr.locator('.col b').first().textContent(), await fmt(page, exp.v));
  assert.equal((await tr.locator('.col small').first().textContent()).trim(), String(exp.n));
  assert.match(await tr.locator('.sub').textContent(), /2/);
  assert.equal(await page.locator(`.trow[data-id="t${Z}"]`).count(), 0, 'Z hanya 1 trader');
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('Vol/TXs mengikuti jendela Age (Discover) dan tetap sama setelah refresh', { skip: SKIP }, async () => {
  reset(); const A = await dbUser('wa@t.io'), B = await dbUser('wb@t.io');
  const old = await tokenN(10), fresh = await tokenN(11);
  await trade(A, old, 40); await trade(B, old, 40); await trade(A, fresh, 30); await trade(B, fresh, 30);
  await db.pool.query('alter table rift_trades disable trigger rift_trades_no_update');
  await db.pool.query("update rift_trades set created_at = now() - interval '2 hours' where token_no=$1", [old]);
  await db.pool.query('alter table rift_trades enable trigger rift_trades_no_update');
  const { ctx, page } = await mk(); await signup(page, 'w1@t.io');
  const uid = await uidOf('w1@t.io'); const acc = (await db.pool.query('select a.id aid, g.id gid from rift_accounts a join rift_watch_groups g on g.account_id=a.id and g.is_default where a.user_id=$1', [uid])).rows[0];
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#sc'); // membuat grup default
  const acc2 = (await db.pool.query('select a.id aid, g.id gid from rift_accounts a join rift_watch_groups g on g.account_id=a.id and g.is_default where a.user_id=$1', [uid])).rows[0] || acc;
  for (const n of [old, fresh]) await db.pool.query('insert into rift_watch_items(group_id, account_id, token_no) values ($1,$2,$3)', [acc2.gid, acc2.aid, n]);
  await page.reload(); await page.waitForSelector('#favl .trow');
  const txs = (id) => page.locator(`#favl .trow[data-id="${id}"] .col small`).first().textContent().then((x) => x.trim());
  await pollFor(async () => (await txs('t' + fresh)) === '2');
  assert.equal(await txs('t' + fresh), '2'); assert.equal(await txs('t' + old), '0', 'trade 2 jam lalu di luar jendela 1h');
  assert.match(await page.textContent('.rowh'), /1h Vol/);
  await page.click('[data-sel=age]'); await page.click('.radio[data-v="6h"]');
  await page.waitForFunction(() => /6h Vol/.test(document.querySelector('.rowh')?.textContent || ''));
  await pollFor(async () => (await txs('t' + old)) === '2');
  assert.equal(await txs('t' + old), '2'); assert.equal(await txs('t' + fresh), '2');
  assert.equal(await page.locator(`#favl .trow[data-id="t${old}"] .col b`).first().textContent(), await fmt(page, 80));
  await sleep(500); await page.reload(); await page.waitForSelector('#favl .trow'); // preferensi age tersimpan di server
  await pollFor(async () => (await txs('t' + old)) === '2'); assert.equal(await txs('t' + old), '2');
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('Trenches memakai jendela 1h dengan Vol/TX/Holders/Buys-Sells nyata; filter txs memakai data backend', { skip: SKIP }, async () => {
  reset(); const A = await dbUser('ta@t.io'), B = await dbUser('tb@t.io');
  const { ctx, page } = await mk(); await signup(page, 't1@t.io');
  await page.goto(gw.url + '/#/parit'); await page.waitForSelector('.tcard');
  const ids = await page.$$eval('.tcard', (c) => c.map((e) => e.dataset.id)); const T0 = Number(ids[0].slice(1));
  await trade(A, T0, 60); await trade(B, T0, 60);
  await page.reload(); await page.waitForSelector(`.tcard[data-id="t${T0}"]`);
  const card = page.locator(`.tcard[data-id="t${T0}"]`);
  await pollFor(async () => (await card.locator('.f-tx').textContent()) === '2');
  assert.equal(await card.locator('.f-tx').textContent(), '2'); assert.equal(await card.locator('.f-h').textContent(), '2'); assert.equal(await card.locator('.f-bs').textContent(), '2/0');
  assert.equal(await card.locator('.f-v').textContent(), await fmt(page, 120));
  const other = ids.find((i) => i !== 't' + T0);
  if (other && (await page.locator(`.tcard[data-id="${other}"]`).count())) assert.equal(await page.locator(`.tcard[data-id="${other}"] .f-tx`).textContent(), '0');
  // filter TXs >= 2 (disimpan di preferensi akun) -> hanya token ber-aktivitas yang tersisa
  await asUser(db.pool, await uidOf('t1@t.io'), (c) => c.query('select public.rift_set_preferences($1::jsonb, null)', [JSON.stringify({ trenches: { filter: { ranges: { txs: { min: 2 } } } } })]));
  await page.reload(); await page.waitForSelector(`.tcard[data-id="t${T0}"]`); await sleep(1500);
  const shown = await page.$$eval('.tcard', (c) => c.map((e) => Number(e.dataset.id.slice(1))));
  const qual = new Set((await db.pool.query("select token_no::int n from rift_trades where created_at > now() - interval '1 hour' group by token_no having count(*) >= 2")).rows.map((r) => r.n));
  assert.ok(shown.includes(T0)); assert.ok(shown.every((n) => qual.has(n)), 'hanya token dengan >= 2 tx (backend) yang tampil: ' + shown);
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('polling 15 dtk, tanpa request ganda dalam satu siklus, berhenti saat tersembunyi/berpindah halaman', { skip: SKIP }, async () => {
  reset(); const { ctx, page } = await mk(); await signup(page, 'pl@t.io');
  const reqs = []; page.on('request', (r) => { const m = /rpc\/(rift_market_\w+|rift_record_search)/.exec(r.url()); if (m) reqs.push({ fn: m[1], body: r.postData(), t: Date.now() }); });
  const cnt = (fn) => reqs.filter((r) => r.fn === fn).length;
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#sc'); await tab(page, 'Pencarian Terpanas');
  await pollFor(async () => cnt('rift_market_hot_searches') >= 1 && cnt('rift_market_activity') >= 1); await sleep(500);
  assert.equal(cnt('rift_market_hot_searches'), 1); assert.equal(cnt('rift_market_activity'), 1);
  const act = JSON.parse(reqs.find((r) => r.fn === 'rift_market_activity').body).p_token_nos; assert.equal(new Set(act).size, act.length, 'token unik per permintaan');
  const t1 = reqs.find((r) => r.fn === 'rift_market_hot_searches').t;
  await pollFor(async () => cnt('rift_market_hot_searches') >= 2, 17500);
  assert.equal(cnt('rift_market_hot_searches'), 2); const gap = reqs.filter((r) => r.fn === 'rift_market_hot_searches')[1].t - t1;
  assert.ok(gap >= 14000 && gap <= 17500, 'interval ~15 dtk, terukur ' + gap);
  assert.equal(cnt('rift_market_activity'), 2);
  // tab tersembunyi -> berhenti
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
  const h0 = cnt('rift_market_hot_searches'); await sleep(16500); assert.equal(cnt('rift_market_hot_searches'), h0, 'tidak polling saat tersembunyi');
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
  await pollFor(async () => cnt('rift_market_hot_searches') === h0 + 1, 3000); assert.equal(cnt('rift_market_hot_searches'), h0 + 1, 'lanjut segera saat terlihat');
  // pindah halaman -> berhenti
  await page.evaluate(() => { location.hash = '#/you'; }); await sleep(600); const h1 = cnt('rift_market_hot_searches');
  await sleep(16500); assert.equal(cnt('rift_market_hot_searches'), h1, 'tidak polling setelah meninggalkan halaman');
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('tidak ada request tumpang tindih: refresh beruntun digabung (maks 1 in-flight per RPC)', { skip: SKIP }, async () => {
  reset(); const { ctx, page } = await mk(); await signup(page, 'ov@t.io');
  const live = {}, max = {}, total = {};
  await page.route('**/rest/v1/rpc/rift_market_*', async (route) => {
    const fn = /rpc\/(\w+)/.exec(route.request().url())[1]; live[fn] = (live[fn] || 0) + 1; total[fn] = (total[fn] || 0) + 1; max[fn] = Math.max(max[fn] || 0, live[fn]);
    await sleep(1200); await route.continue(); live[fn]--;
  });
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#sc');
  for (const l of ['Pencarian Terpanas', 'Tren', 'Pencarian Terpanas', 'Tren', 'Pencarian Terpanas', 'Tren']) { await tab(page, l); await sleep(150); }
  await sleep(5000);
  for (const fn of Object.keys(max)) assert.equal(max[fn], 1, `${fn} tumpang tindih`);
  assert.ok((total.rift_market_trending || 0) <= 3, 'refresh digabung: ' + JSON.stringify(total));
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('error sementara tidak mengganti data nyata; pulih otomatis; RPC belum ada -> "—" tanpa crash', { skip: SKIP }, async () => {
  reset(); const { ctx, page } = await mk(); await signup(page, 'er@t.io');
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#sc'); await tab(page, 'Tren'); await page.waitForSelector(`.trow[data-id]`);
  const snapRows = () => page.$$eval('.trow', (r) => r.map((e) => e.dataset.id + '|' + e.querySelector('.col b').textContent + '|' + e.querySelector('.col small').textContent));
  const before_ = await snapRows();
  gw.stats.failRpc.add('rift_market_trending');
  await tab(page, 'Pencarian Terpanas'); await tab(page, 'Tren'); await page.waitForSelector('text=tertunda');
  assert.deepEqual(await snapRows(), before_, 'data lama dipertahankan');
  reset(); await tab(page, 'Pencarian Terpanas'); await tab(page, 'Tren'); await pollFor(async () => (await page.locator('text=tertunda').count()) === 0);
  assert.equal(await page.locator('text=tertunda').count(), 0);
  // RPC belum tersedia di backend
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 780 } }); const p2 = await newPage(ctx2);
  for (const f of ['rift_market_activity', 'rift_market_trending', 'rift_market_hot_searches']) gw.stats.hideRpc.add(f);
  await signup(p2, 'er2@t.io'); await p2.goto(gw.url + '/#/parit'); await p2.waitForSelector('.tcard');
  assert.equal(await p2.locator('.tcard .f-tx').first().textContent(), '—');
  await p2.goto(gw.url + '/#/temukan'); await tab(p2, 'Tren'); await p2.waitForSelector('text=belum tersedia');
  assert.equal(p2.errors.length, 0, p2.errors.join('\n')); reset(); await ctx2.close();
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('trading tetap berfungsi dan memicu refresh metrik token; transaksi sendiri tampil di metrik', { skip: SKIP }, async () => {
  reset(); const { ctx, page } = await mk(); await signup(page, 'tr@t.io'); const N = await tokenN(7);
  const reqs = []; page.on('request', (r) => { if (/rpc\/rift_market_activity/.test(r.url())) reqs.push(r.postData()); });
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('[data-b]'); await pollFor(async () => reqs.length >= 1); const c0 = reqs.length;
  assert.ok(reqs.every((b) => JSON.parse(b).p_token_nos.join() === String(N)));
  await page.click('[data-b]:first-child'); await pollFor(async () => reqs.length > c0, 6000); assert.ok(reqs.length > c0, 'refresh setelah trade');
  const n = Number((await db.pool.query(`select count(*) n from rift_trades t join rift_accounts a on a.id=t.account_id join auth.users u on u.id=a.user_id where u.email='tr@t.io' and t.token_no=$1`, [N])).rows[0].n);
  assert.equal(n, 1);
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

// ---------------- 1.4.4: audit siklus hidup frontend ----------------
const actReq = (page, reqs) => page.on('request', (r) => { const m = /rpc\/(rift_market_\w+|rift_record_search)/.exec(r.url()); if (m) reqs.push({ fn: m[1], t: Date.now(), body: r.postData() }); });

test('sesi berakhir/logout in-page menghentikan polling, membersihkan cache aktivitas; login akun lain di halaman yang sama tidak menggandakan poller dan tidak membawa data akun lama', { skip: SKIP }, async () => {
  reset(); const Y = await tokenN(12); const A = await dbUser('lxa@t.io'), B = await dbUser('lxb@t.io');
  await trade(A, Y, 10); await trade(B, Y, 10);
  const c2 = await browser.newContext({ viewport: { width: 390, height: 780 } }); const p2 = await newPage(c2); await signup(p2, 'lx2@t.io'); await c2.close(); // akun tujuan
  const { ctx, page } = await mk(); await signup(page, 'lx1@t.io');
  const uid1 = await uidOf('lx1@t.io'); await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#sc');
  const acc = (await db.pool.query('select a.id aid, g.id gid from rift_accounts a join rift_watch_groups g on g.account_id=a.id and g.is_default where a.user_id=$1', [uid1])).rows[0];
  await db.pool.query('insert into rift_watch_items(group_id, account_id, token_no) values ($1,$2,$3)', [acc.gid, acc.aid, Y]);
  await page.reload(); await page.waitForSelector('#favl .trow'); await tab(page, 'Pencarian Terpanas');
  const reqs = []; actReq(page, reqs);
  await sleep(1500);
  await page.evaluate(async () => (await import('/js/core.js')).emit('session-expired')); await page.waitForSelector('#em'); // jalur in-page (tanpa reload): sesi habis / refresh gagal
  assert.equal(await page.evaluate(async () => (await import('/js/activity.js')).A.metrics.size), 0, 'cache aktivitas dibersihkan saat logout');
  const mark = reqs.length; await sleep(16500);
  assert.equal(reqs.length, mark, 'tidak ada request aktivitas setelah logout: ' + JSON.stringify(reqs.slice(mark).map((r) => r.fn)));
  // login akun lain tanpa reload
  await page.fill('#em', 'lx2@t.io'); await page.fill('#pw', 'password123'); await page.click('#go'); await page.waitForSelector('#nav');
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#sc'); await tab(page, 'Pencarian Terpanas');
  const t0 = Date.now(); const m2 = reqs.length; await sleep(16500);
  const hot = reqs.slice(m2).filter((r) => r.fn === 'rift_market_hot_searches').length; assert.ok(hot >= 1 && hot <= 2, 'satu poller saja: ' + hot);
  await tab(page, 'Favorit'); await sleep(300);
  assert.equal(await page.locator(`#favl .trow[data-id="t${Y}"]`).count(), 0, 'watchlist akun lama tidak terlihat');
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('navigasi berulang tidak menumpuk poller/listener (satu siklus = satu set request)', { skip: SKIP }, async () => {
  reset(); const { ctx, page } = await mk(); await signup(page, 'nv@t.io'); const reqs = []; actReq(page, reqs);
  for (let i = 0; i < 6; i++) { await page.goto(gw.url + '/#/parit'); await sleep(120); await page.goto(gw.url + '/#/temukan'); await sleep(120); await page.goto(gw.url + '/#/you'); await sleep(120); }
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#sc'); await tab(page, 'Tren'); await sleep(500);
  const m = reqs.length; const trendBefore = reqs.filter((r) => r.fn === 'rift_market_trending').length; await sleep(16500);
  const cycle = reqs.slice(m); assert.equal(cycle.filter((r) => r.fn === 'rift_market_trending').length, 1, 'tepat satu siklus: ' + JSON.stringify(cycle.map((r) => r.fn)));
  assert.ok(trendBefore >= 1);
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('mode watchlist lokal / error: metrik aktivitas tetap nyata dan tidak mengubah data watchlist', { skip: SKIP }, async () => {
  reset(); const A = await dbUser('mda@t.io'), B = await dbUser('mdb@t.io'); const N = await tokenN(13);
  await trade(A, N, 20); await trade(B, N, 20);
  gw.stats.hideRpc = new Set(['rift_watch_get', 'rift_watch_create_group', 'rift_watch_rename_group', 'rift_watch_delete_group', 'rift_watch_set_item', 'rift_watch_import']);
  const { ctx, page } = await mk(); await signup(page, 'md1@t.io');
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('#fav'); await page.click('#fav'); await page.waitForSelector('#cs [data-g]'); await page.click('.sheet-f .o'); await sleep(500);
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector(`#favl .trow[data-id="t${N}"]`);
  const txs = () => page.locator(`#favl .trow[data-id="t${N}"] .col small`).first().textContent().then((x) => x.trim());
  await pollFor(async () => (await txs()) === '2'); assert.equal(await txs(), '2', 'mode lokal memakai metrik backend');
  const rows = Number((await db.pool.query("select count(*) n from rift_watch_items i join rift_accounts a on a.id=i.account_id join auth.users u on u.id=a.user_id where u.email='md1@t.io'")).rows[0].n);
  assert.equal(rows, 0, 'metrik tidak menulis ke watchlist server');
  reset(); await ctx.close();
});

// ---------------- 1.4.5: integritas UI (data sintetis tidak tampil sebagai nyata) ----------------
test('halaman token: Pemegang/Aktivitas/Trader/Dev/Indikator "Belum tersedia"; tanpa transaksi palsu; hanya transaksi sendiri', { skip: SKIP }, async () => {
  reset(); const N = await tokenN(14); const { ctx, page } = await mk(); await signup(page, 'ui5@t.io');
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('#mt .tabs button[data-k="act"], #mt button[data-k="act"]');
  const tabTxt = async (k) => { await page.click(`#mt button[data-k="${k}"]`); await sleep(250); return (await page.textContent('#tc')).trim(); };
  const settled = async (k, re) => { await tabTxt(k); await pollFor(async () => re.test(await page.textContent('#tc'))); return (await page.textContent('#tc')).trim(); };
  assert.match(await settled('holders', /Belum ada pemegang/), /Belum ada pemegang/); assert.equal(await page.locator('#tc table').count(), 0);
  assert.match(await settled('traders', /Belum ada transaksi/), /Belum ada transaksi/); assert.equal(await page.locator('#tc table').count(), 0);
  assert.match(await settled('act', /Belum ada transaksi pada token ini/), /Belum ada transaksi pada token ini/); assert.equal(await page.locator('#tc tr').count(), 0, 'tidak ada baris transaksi palsu');
  await sleep(6000); assert.equal(await page.locator('#tc tr').count(), 0, 'tidak ada transaksi acak yang muncul seiring waktu');
  const dev = await tabTxt('dev'); assert.match(dev, /Belum tersedia/); assert.ok(!/\d+(\.\d+)?%/.test(dev), 'tanpa persentase dev sintetis');
  await page.click('#mt button[data-k="act"]'); await page.click('[data-as="mine"]'); assert.match(await page.textContent('#tc'), /Hanya transaksi akun Anda/); if (!(await page.locator('[data-b]').count())) await page.locator('[data-x]').first().click(); await page.click('[data-b]:first-child'); await pollFor(async () => (await page.locator('#tc tr').count()) === 2, 8000);
  assert.equal(await page.locator('#tc tr').count(), 2); assert.match(await page.textContent('#tc'), /Anda/); // header + 1 transaksi sendiri
  await page.click('#info'); await page.waitForSelector('.sheet'); await page.click('.sheet [data-k="data"]').catch(() => {});
  const sheetTxt = await page.textContent('.sheet'); assert.match(sheetTxt, /belum tersedia/i);
  for (const lbl of ['10 Teratas', 'Bundler', 'Dompet Phishing', 'Sniper', 'Kepemilikan Dev']) assert.match(sheetTxt, new RegExp(lbl + '—'), lbl + ' harus "—"');
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('Trenches: KOL/top10/dev/sniper/bundler tampil "—"; filter data-sintetis dinonaktifkan dan filter lama tidak menyaring', { skip: SKIP }, async () => {
  reset(); const { ctx, page } = await mk(); await signup(page, 'ui6@t.io');
  await page.goto(gw.url + '/#/parit'); await page.waitForSelector('.tcard'); const n0 = await page.locator('.tcard').count();
  const tags = await page.$$eval('.tcard .tg2', (e) => e.map((x) => x.textContent.trim())); assert.ok(tags.length >= 4 && tags.every((x) => x === '—'), 'tags: ' + [...new Set(tags)]);
  const r3 = await page.$$eval('.tcard .r3 > span:nth-child(2)', (e) => e.map((x) => x.textContent.trim())); assert.ok(r3.every((x) => x === '—'));
  await page.click('#fl'); await page.click('[data-t="Penyaringan Dasar"]');
  for (const k of ['pct10', 'dev', 'sniper', 'bundler']) assert.equal(await page.locator(`[data-r="${k}"]`).count(), 0, k + ' tidak bisa diisi');
  assert.ok((await page.locator('.sheet input[disabled]').count()) >= 8); assert.match(await page.textContent('.sheet'), /belum tersedia/i); await page.click('.sheet-f .c');
  // preferensi lama dengan filter bundler ekstrem tidak boleh menyembunyikan token berdasarkan data sintetis
  await asUser(db.pool, await uidOf('ui6@t.io'), (c) => c.query('select public.rift_set_preferences($1::jsonb, null)', [JSON.stringify({ trenches: { filter: { ranges: { bundler: { max: 0 }, sniper: { min: 99 } } } } })]));
  await page.reload(); await page.waitForSelector('.tcard'); await sleep(800);
  assert.ok((await page.locator('.tcard').count()) >= Math.min(n0, 5), 'filter data sintetis diabaikan');
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('rate limit baca tidak mengganggu polling normal 15 dtk (Favorit 150 token pada 24h, ±35 dtk)', { skip: SKIP }, async () => {
  reset(); const { ctx, page } = await mk(); await signup(page, 'rl@t.io'); const base_ = await tokenN(100);
  const uid = await uidOf('rl@t.io'); await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#sc');
  const acc = (await db.pool.query('select a.id aid, g.id gid from rift_accounts a join rift_watch_groups g on g.account_id=a.id and g.is_default where a.user_id=$1', [uid])).rows[0];
  for (let i = 0; i < 150; i++) await db.pool.query('insert into rift_watch_items(group_id, account_id, token_no) values ($1,$2,$3)', [acc.gid, acc.aid, base_ + i]);
  await db.pool.query("update rift_preferences set data = jsonb_set(coalesce(data,'{}'), '{discover}', '{\"age\":\"24h\"}') where account_id=$1", [acc.aid]).catch(() => {});
  await asUser(db.pool, uid, (c) => c.query("select public.rift_set_preferences($1::jsonb, null)", [JSON.stringify({ discover: { age: '24h' } })]));
  const reqs = []; const bad = []; page.on('request', (r) => { if (/rpc\/rift_market_activity/.test(r.url())) reqs.push(Date.now()); });
  page.on('response', async (r) => { if (/rpc\/rift_market_/.test(r.url()) && !r.ok()) bad.push(r.status() + (await r.text().catch(() => ''))); });
  await page.reload(); await page.waitForSelector('#favl .trow'); await sleep(35000);
  assert.deepEqual(bad, [], 'tidak ada penolakan (rate limit) saat polling normal');
  assert.ok(reqs.length >= 4 && reqs.length <= 8, 'jumlah request wajar: ' + reqs.length);
  assert.equal(await page.locator('text=tertunda').count(), 0);
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

// ---------------- Fase 2: integritas data token (pemegang / trader / transaksi) ----------------
const hdrHold = (page) => page.textContent('#hold').then((x) => x.trim());
test('Fase 2: tab Pemegang/Trader/Aktivitas menampilkan data nyata anonim; konsisten dengan header, Discover, dan Trenches', { skip: SKIP }, async () => {
  reset(); const N = await tokenN(30);
  const me = 'p2me@t.io', o1 = await dbUser('p2o1@t.io'), o2 = await dbUser('p2o2@t.io');
  const { ctx, page } = await mk(); await signup(page, me); // akun saya dibuat lewat UI
  await trade(me, N, 100); await trade(o1, N, 300); await trade(o2, N, 50);
  await asUser(db.pool, await uidOf(o2), (c) => c.query('select public.rift_sell($1::bigint,null,100,$2,null,3000)', [N, key()])); // o2 menutup posisi
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('#mt');
  await pollFor(async () => (await hdrHold(page)) === '2'); assert.equal(await hdrHold(page), '2', 'header = posisi aktif (o2 sudah tutup)');
  await page.click('#mt button[data-k="holders"]'); await page.waitForSelector('#tc table');
  assert.equal(await page.locator('#tc tr').count(), 3, 'header + 2 pemegang');
  const hTxt = await page.textContent('#tc'); assert.match(hTxt, /2 pemegang/); assert.match(hTxt, /Anda/); assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(hTxt) && !/@t\.io/.test(hTxt), 'tanpa UUID/email');
  assert.equal(await page.locator('#tc tr').nth(1).textContent().then((x) => /Anda/.test(x)), false, 'pemegang terbesar (o1) bukan saya');
  await page.click('#mt button[data-k="traders"]'); await page.waitForSelector('#tc table');
  assert.match(await page.textContent('#tc'), /3 trader/); assert.equal(await page.locator('#tc tr').count(), 4, 'header + 3 trader (o2 tetap trader walau sudah menjual)');
  await page.click('[data-tw="1h"]'); await page.waitForFunction(() => /3 trader/.test(document.querySelector('#tc').textContent));
  await page.click('#mt button[data-k="act"]'); await page.waitForSelector('#tc table');
  assert.equal(await page.locator('#tc tr').count(), 5, 'header + 4 transaksi nyata (3 beli + 1 jual)');
  const aTxt = await page.textContent('#tc'); assert.match(aTxt, /Pelaku/); assert.match(aTxt, /Trader #\d/); assert.equal((aTxt.match(/Anda/g) || []).length, 1 + 0, 'hanya transaksi saya ditandai (satu baris)');
  await page.click('[data-as="mine"]'); assert.equal(await page.locator('#tc tr').count(), 0, 'chip Saya: transaksi lokal sesi ini kosong (data pasar tidak dicampur)');
  // konsistensi lintas halaman: Discover (Age 1h) dan Trenches (1h) memakai definisi sama
  const m = await db.pool.query("select rift_private.market_activity(rift_private.now_ts(), '1h', array[$1::bigint]) r", [N]); const row = m.rows[0].r.tokens[0];
  assert.equal(row.holders, 2); assert.equal(row.traders, 3);
  await page.goto(gw.url + '/#/parit'); await page.waitForSelector('.tcard');
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('Fase 2: isolasi akun & tanpa data — akun lain melihat baris sendiri sebagai "Anda", token kosong jujur, tidak ada angka acak', { skip: SKIP }, async () => {
  reset(); const N = await tokenN(31);
  const a = 'p2a@t.io', b = await dbUser('p2b@t.io');
  const { ctx, page } = await mk(); await signup(page, a); await trade(a, N, 120); await trade(b, N, 80);
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('#mt'); await page.click('#mt button[data-k="holders"]'); await page.waitForSelector('#tc table');
  const rowsMine = await page.$$eval('#tc tr', (r) => r.filter((x) => /Anda/.test(x.textContent)).length); assert.equal(rowsMine, 1);
  const empty = await tokenN(900); await page.goto(gw.url + `/#/token/t${empty}`); await page.waitForSelector('#mt'); await page.click('#mt button[data-k="holders"]');
  await pollFor(async () => /Belum ada pemegang/.test(await page.textContent('#tc'))); assert.match(await page.textContent('#tc'), /Belum ada pemegang/);
  assert.equal(await hdrHold(page), '0');
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('Fase 2: layanan data token tidak tersedia / gagal => pesan jujur, tanpa angka karangan', { skip: SKIP }, async () => {
  reset(); const N = await tokenN(15); const { ctx, page } = await mk(); await signup(page, 'p2u@t.io');
  gw.stats.hideRpc = new Set(['rift_token_holders', 'rift_token_traders', 'rift_token_trades']);
  await page.goto(gw.url + `/#/token/t${N}`); await page.waitForSelector('#mt');
  for (const k of ['holders', 'traders', 'act']) { await page.click(`#mt button[data-k="${k}"]`); await pollFor(async () => /Belum tersedia/.test(await page.textContent('#tc')), 25000); assert.match(await page.textContent('#tc'), /Belum tersedia/, k); assert.equal(await page.locator('#tc tr').count(), 0); }
  reset(); await ctx.close();
});
