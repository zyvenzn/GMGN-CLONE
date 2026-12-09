// E2E: frontend nyata (Chromium) -> gateway tes -> PostgreSQL dengan migrasi RIFT sebenarnya.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb } from './db/helpers.mjs';
import { startGateway } from './support/gateway.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

let db, gw, browser, chromium;
before(async () => {
  if (SKIP) return;
  ({ chromium } = require('playwright')); // dipasang terpisah (lihat docs/RIFT.md)
  db = await createTestDb('ui'); gw = await startGateway(db.pool);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await gw?.close(); await db?.drop(); });

const newPage = async (ctx) => {
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/401|400|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript((c) => { window.__RIFT_CONFIG__ = c; }, { supabaseUrl: gw.url, supabaseAnonKey: 'test-anon-key-0123456789abcdef' });
  page.errors = errors; return page;
};
async function signup(page, email) {
  await page.goto(gw.url + '/');
  await page.click('#sw'); await page.fill('#em', email); await page.fill('#pw', 'password123'); await page.click('#go');
  await page.waitForSelector('#nav');
}
const balance = async (db_, email) => Number((await db_.pool.query(`select b.available from rift_balances b join rift_accounts a on a.id=b.account_id join auth.users u on u.id=a.user_id where u.email=$1`, [email])).rows[0].available);

test('tanpa konfigurasi: layar setup, tidak crash', { skip: SKIP }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); const page = await ctx.newPage();
  await page.addInitScript(() => { window.__RIFT_CONFIG__ = { supabaseUrl: '', supabaseAnonKey: '' }; }); // default repo sudah berisi proyek nyata
  await page.goto(gw.url + '/');
  assert.match(await page.textContent('body'), /belum dikonfigurasi/i);
  await ctx.close();
});

test('daftar -> saldo 1.000 USDC dari server; refresh tidak menambah; localStorage tanpa saldo', { skip: SKIP }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); const page = await newPage(ctx);
  await signup(page, 'ui1@t.io');
  await page.goto(gw.url + '/#/you');
  await page.waitForSelector('.bal b');
  assert.match(await page.textContent('.bal'), /1000 USDC/);
  assert.match(await page.textContent('.bal'), /USDC/);
  assert.equal(await balance(db, 'ui1@t.io'), 1000);
  await page.reload(); await page.waitForSelector('.bal b');
  assert.match(await page.textContent('.bal'), /1000 USDC/);
  const ls = await page.evaluate(() => Object.entries(localStorage).map(([k, v]) => k + '=' + v).join('\n'));
  assert.ok(!/"sol"|"usdc"|"positions"|"trades"|"deposited"/.test(ls), 'saldo/posisi tidak boleh ada di localStorage');
  assert.equal(page.errors.length, 0, page.errors.join('\n'));
  await ctx.close();
});

test('tidak ada tombol setor/tarik/swap/klaim; ada label simulasi', { skip: SKIP }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); const page = await newPage(ctx);
  await signup(page, 'ui2@t.io'); await page.goto(gw.url + '/#/you'); await page.waitForSelector('.bal b');
  const txt = (await page.textContent('body')).toLowerCase();
  for (const w of ['setor', 'tarik', 'swap', 'claim free']) assert.ok(!txt.includes(w), 'ditemukan: ' + w);
  assert.match(txt, /simulasi/);
  await ctx.close();
});

test('beli lewat UI: saldo turun sesuai server, posisi tampil; refresh tetap sama; token baru tidak memberi bonus', { skip: SKIP }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); const page = await newPage(ctx);
  await signup(page, 'ui3@t.io');
  const tokenId = await page.evaluate(() => [...document.querySelectorAll('[data-id]')][0]?.dataset.id);
  const n = Number((await db.pool.query('select rift_private.latest_token_no(rift_private.now_epoch()) - 5 as n')).rows[0].n);
  await page.goto(gw.url + `/#/token/t${n}`);
  await page.waitForSelector('[data-b]');
  await page.click('[data-b]:first-child');
  await page.waitForFunction(() => /Beli/.test(document.querySelector('.toast, #toasts')?.textContent || document.body.textContent));
  await page.waitForTimeout(800);
  const amt = Number(await page.evaluate(() => document.querySelector('[data-b]').dataset.b));
  const bal = await balance(db, 'ui3@t.io');
  assert.ok(Math.abs(bal - (1000 - amt)) < 1e-9, `saldo DB ${bal} != ${1000 - amt}`);
  const cnt = Number((await db.pool.query("select count(*) c from rift_trades t join rift_accounts a on a.id=t.account_id join auth.users u on u.id=a.user_id where u.email='ui3@t.io'")).rows[0].c);
  assert.equal(cnt, 1);
  await page.reload(); await page.waitForSelector('[data-b]');
  assert.equal(await balance(db, 'ui3@t.io'), bal);
  assert.equal(page.errors.length, 0, page.errors.join('\n'));
  void tokenId; await ctx.close();
});

test('saldo tidak cukup: ditolak server dengan pesan jelas, saldo tidak berubah', { skip: SKIP }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); const page = await newPage(ctx);
  await signup(page, 'ui4@t.io');
  const n = Number((await db.pool.query('select rift_private.latest_token_no(rift_private.now_epoch()) - 5 as n')).rows[0].n);
  await page.goto(gw.url + `/#/token/t${n}`); await page.waitForSelector('[data-m="pasar"]');
  await page.click('[data-m="pasar"]'); await page.fill('#amt', '1100'); await page.click('#go');
  await page.waitForSelector('text=/Saldo USDC tidak cukup/');
  assert.equal(await balance(db, 'ui4@t.io'), 1000);
  await ctx.close();
});

test('dua pengguna terpisah: masing-masing 1.000, tidak saling memengaruhi', { skip: SKIP }, async () => {
  const c1 = await browser.newContext({ viewport: { width: 390, height: 780 } }), c2 = await browser.newContext({ viewport: { width: 390, height: 780 } });
  const p1 = await newPage(c1), p2 = await newPage(c2);
  await signup(p1, 'ui5a@t.io'); await signup(p2, 'ui5b@t.io');
  assert.equal(await balance(db, 'ui5a@t.io'), 1000); assert.equal(await balance(db, 'ui5b@t.io'), 1000);
  await c1.close(); await c2.close();
});

test('login ulang di perangkat/konteks lain membaca saldo yang sama; keluar membersihkan sesi', { skip: SKIP }, async () => {
  const c1 = await browser.newContext({ viewport: { width: 390, height: 780 } }); const p1 = await newPage(c1);
  await signup(p1, 'ui6@t.io');
  const c2 = await browser.newContext({ viewport: { width: 390, height: 780 } }); const p2 = await newPage(c2);
  await p2.goto(gw.url + '/'); await p2.fill('#em', 'ui6@t.io'); await p2.fill('#pw', 'password123'); await p2.click('#go'); await p2.waitForSelector('#nav');
  await p2.goto(gw.url + '/#/you'); await p2.waitForSelector('.bal b');
  assert.match(await p2.textContent('.bal'), /1000 USDC/);
  assert.equal(await balance(db, 'ui6@t.io'), 1000);
  await p2.click('#lo'); await p2.waitForSelector('#em');
  assert.equal(await p2.evaluate(() => localStorage.getItem('rift.session.v1')), null);
  await c1.close(); await c2.close();
});

test('sesi kedaluwarsa saat trading: UI kembali ke layar masuk (tidak diam-diam gagal)', { skip: SKIP }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); const page = await newPage(ctx);
  await signup(page, 'ui7@t.io');
  const n = Number((await db.pool.query('select rift_private.latest_token_no(rift_private.now_epoch()) - 5 as n')).rows[0].n);
  await page.goto(gw.url + `/#/token/t${n}`); await page.waitForSelector('[data-b]');
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('rift.session.v1')); s.refresh_token = 'invalid'; s.access_token = 'invalid'; localStorage.setItem('rift.session.v1', JSON.stringify(s)); });
  await page.reload().catch(() => {});
  await page.waitForSelector('#em', { timeout: 10000 });
  assert.equal(await balance(db, 'ui7@t.io'), 1000);
  await ctx.close();
});

test('jual lewat UI: posisi tertutup di server, saldo = 1000 + realized PnL, profil tampil tanpa error', { skip: SKIP }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); const page = await newPage(ctx);
  await signup(page, 'ui8@t.io');
  const n = Number((await db.pool.query('select rift_private.latest_token_no(rift_private.now_epoch()) - 5 as n')).rows[0].n);
  await page.goto(gw.url + `/#/token/t${n}`); await page.waitForSelector('[data-b]');
  await page.click('[data-b]:first-child'); await page.waitForTimeout(900);
  await page.click('.amts.s [data-s]:last-child'); await page.waitForTimeout(900);
  const r = (await db.pool.query(`select p.qty, p.realized_pnl from rift_positions p join rift_accounts a on a.id=p.account_id join auth.users u on u.id=a.user_id where u.email='ui8@t.io'`)).rows[0];
  assert.equal(Number(r.qty), 0);
  const bal = await balance(db, 'ui8@t.io');
  assert.ok(Math.abs(bal - (1000 + Number(r.realized_pnl))) < 1e-6);
  await page.goto(gw.url + '/#/you'); await page.waitForSelector('.bal b');
  assert.equal(page.errors.length, 0, page.errors.join('\n'));
  await ctx.close();
});

test('pengaturan lokal lama (SOL: quick 0.01, prio/tip) dimigrasi ke USDC; beli cepat memakai USDC dan saldo DB turun tepat', { skip: SKIP }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); const page = await newPage(ctx);
  await page.addInitScript(() => {
    if (!localStorage.getItem('gmgn-clone-sim-v1')) {
      localStorage.setItem('gmgn-clone-sim-v1', JSON.stringify({ sol: 999, settings: { quick: 0.01, buyAmts: [0.01, 0.02, 0.03, 0.04], preset: 'P2', presets: { P2: { slipAuto: false, slip: 12, prio: 0.001, tip: 0.001, sandwich: true, tpsl: null } } } }));
    }
  });
  await signup(page, 'ui-mig@t.io');
  const n = Number((await db.pool.query('select rift_private.latest_token_no(rift_private.now_epoch()) - 5 as n')).rows[0].n);
  await page.goto(gw.url + `/#/token/t${n}`); await page.waitForSelector('[data-b]');
  const amts = await page.$$eval('[data-b]', (els) => els.map((e) => Number(e.dataset.b)));
  assert.deepEqual(amts, [10, 25, 50, 100]);
  assert.match(await page.textContent('.f-bal'), /^1000/, 'saldo harus dari server, bukan "sol":999 lama');
  await page.click('[data-b]:first-child'); await page.waitForTimeout(900);
  const bal = await balance(db, 'ui-mig@t.io');
  assert.ok(Math.abs(bal - 990) < 1e-9, `saldo DB ${bal}`);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gmgn-clone-sim-v1') || '{}'));
  assert.equal(saved.settings?.v, 2);
  assert.equal(saved.settings?.preset, 'P2'); // preferensi lain dipertahankan
  assert.equal(saved.settings?.presets?.P2?.slip, 12);
  for (const p of Object.values(saved.settings?.presets || {})) assert.ok(!('prio' in p) && !('tip' in p) && !('sandwich' in p));
  assert.equal(page.errors.length, 0, page.errors.join('\n'));
  await ctx.close();
});

// ---------------- Watchlist (Fase 1.2) ----------------
const WATCH_FNS = ['rift_watch_get', 'rift_watch_create_group', 'rift_watch_rename_group', 'rift_watch_delete_group', 'rift_watch_set_item', 'rift_watch_import'];
const tokenN = async (back = 5) => Number((await db.pool.query('select rift_private.latest_token_no(rift_private.now_epoch()) - $1::int as n', [back])).rows[0].n);
const watchRows = async (email) => (await db.pool.query(`select i.token_no::int tok, i.remark, g.name from rift_watch_items i join rift_watch_groups g on g.id=i.group_id join rift_accounts a on a.id=i.account_id join auth.users u on u.id=a.user_id where u.email=$1 order by tok, g.name`, [email])).rows;
const lsWatch = (page) => page.evaluate(() => { const o = JSON.parse(localStorage.getItem('gmgn-clone-sim-v1') || '{}'); return o.watchLocal || null; });
const starSheet = async (page, n, { remark, newGroup } = {}) => {
  await page.goto(gw.url + `/#/token/t${n}`); await page.waitForSelector('#fav');
  await page.click('#fav'); await page.waitForSelector('#cs [data-g]');
  if (newGroup) { await page.click('#gnew'); await page.fill('#gn', newGroup); await page.click('#gok'); await page.waitForFunction((g) => [...document.querySelectorAll('#cs [data-g]')].some((e) => e.textContent.includes(g)), newGroup); }
  if (remark !== undefined) await page.fill('#rm', remark);
  await page.click('.sheet-f .o'); await page.waitForTimeout(500);
};

test('watchlist (server): koleksi + grup baru + remark tersimpan di DB, tampil di tab Favorit, tahan refresh', { skip: SKIP }, async () => {
  gw.stats.hideRpc.clear(); gw.stats.failRpc.clear();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); const page = await newPage(ctx);
  await signup(page, 'w1@t.io'); const n = await tokenN();
  await starSheet(page, n, { remark: 'pantau terus', newGroup: 'Scalp' });
  const rows = await watchRows('w1@t.io');
  assert.deepEqual(rows.map((r) => [r.tok, r.remark, r.name]), [[n, 'pantau terus', 'Default'], [n, 'pantau terus', 'Scalp']]);
  assert.equal(await lsWatch(page), null, 'mode server tidak boleh menulis watchlist lokal');
  await page.reload(); await page.waitForSelector('#fav');
  await page.waitForFunction(() => /^currentcolor$/i.test(document.querySelector('#fav svg')?.style.fill));
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector(`.trow[data-id="t${n}"]`);
  assert.match(await page.textContent('#sc, body'), /pantau terus/);
  await page.click('[data-wg]:not([data-wg=""]) >> nth=1'); // chip Scalp
  await page.waitForSelector(`.trow[data-id="t${n}"]`);
  // hapus dari semua grup lewat sheet: lepas centang semua lalu simpan
  await page.goto(gw.url + `/#/token/t${n}`); await page.waitForSelector('#fav');
  await page.click('#fav'); await page.waitForSelector('#cs [data-g]');
  for (let i = 0; i < 2; i++) await page.locator('#cs [data-g]').nth(i).click(); // sheet digambar ulang tiap klik
  await page.click('.sheet-f .o'); await page.waitForTimeout(600);
  assert.equal((await watchRows('w1@t.io')).length, 0);
  await page.waitForFunction(() => document.querySelector('#fav svg')?.style.fill !== 'currentcolor');
  assert.equal(page.errors.length, 0, page.errors.join('\n'));
  await ctx.close();
});

test('watchlist (fallback lokal): RPC belum ada -> tersimpan lokal; backend kembali -> TIDAK menimpa/menyinkron otomatis; impor eksplisit hanya menambah', { skip: SKIP }, async () => {
  gw.stats.hideRpc = new Set(WATCH_FNS);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); const page = await newPage(ctx);
  await signup(page, 'w2@t.io'); const a = await tokenN(5), b = await tokenN(6);
  await starSheet(page, a, { remark: 'lokal A' });
  await starSheet(page, b, { remark: 'lokal B' });
  assert.equal((await watchRows('w2@t.io')).length, 0, 'DB harus kosong saat backend belum mendukung');
  const l1 = await lsWatch(page); const items1 = Object.values(l1)[0].items;
  assert.deepEqual(items1.map((i) => [i.tok, i.remark]).sort(), [[a, 'lokal A'], [b, 'lokal B']].sort());
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector(`.trow[data-id="t${a}"]`);
  assert.match(await page.textContent('body'), /disimpan di perangkat ini/);

  // Backend kembali. Server sudah punya data untuk token A (remark berbeda).
  gw.stats.hideRpc = new Set();
  const uidRow = (await db.pool.query(`select u.id from auth.users u where u.email='w2@t.io'`)).rows[0].id;
  await db.pool.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uidRow]);
  await page.reload(); await page.waitForSelector('[data-wmanage]');           // server mode: grup server muncul
  await db.pool.query(`insert into rift_watch_items(group_id, account_id, token_no, remark)
    select g.id, g.account_id, $1, 'remark server' from rift_watch_groups g join rift_accounts a on a.id=g.account_id where a.user_id=$2 and g.is_default`, [a, uidRow]);
  await page.reload(); await page.waitForSelector('[data-wimp]');
  assert.equal((await watchRows('w2@t.io')).length, 1, 'tidak ada sinkron otomatis: hanya baris server yang ada');
  assert.deepEqual(await lsWatch(page), l1, 'data lokal tidak boleh berubah/terhapus');
  assert.equal(await page.locator(`.trow[data-id="t${b}"]`).count(), 0, 'tampilan mengikuti server, bukan data lokal');

  await page.click('[data-wimp]'); await page.waitForFunction(() => !document.querySelector('[data-wimp]'));
  const rows = await watchRows('w2@t.io');
  assert.deepEqual(rows.map((r) => [r.tok, r.remark]).sort(), [[a, 'remark server'], [b, 'lokal B']].sort()); // A tidak ditimpa, B ditambah
  assert.deepEqual(await lsWatch(page), l1, 'data lokal dipertahankan sebagai cadangan setelah impor');
  assert.equal(page.errors.length, 0, page.errors.join('\n'));
  await ctx.close();
});

test('watchlist (backend error sementara): tidak ada tulis lokal yang bisa bercabang; pulih setelah coba lagi', { skip: SKIP }, async () => {
  gw.stats.hideRpc = new Set(); gw.stats.failRpc = new Set(['rift_watch_get']);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); const page = await newPage(ctx);
  await signup(page, 'w3@t.io'); const n = await tokenN();
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('[data-wretry]');
  await page.click('[data-wretry]'); await page.waitForTimeout(500);
  assert.ok(await page.locator('[data-wretry]').count(), 'masih gagal -> tombol coba lagi tetap ada');
  await page.goto(gw.url + `/#/token/t${n}`); await page.waitForSelector('#fav');
  await page.click('#fav'); await page.waitForTimeout(600);
  assert.equal(await page.locator('#cs').count(), 0, 'sheet tidak boleh terbuka saat watchlist tidak termuat');
  assert.equal(await lsWatch(page), null);
  assert.equal((await watchRows('w3@t.io')).length, 0);
  gw.stats.failRpc = new Set();
  await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('[data-wmanage]'); // pulih otomatis saat dibuka lagi
  await ctx.close();
});
