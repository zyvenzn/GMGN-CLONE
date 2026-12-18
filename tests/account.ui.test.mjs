// E2E halaman Account (gaya Axiom): angka UI = data DB; keadaan kosong jujur; tab Balance/Performance.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, buy, sell } from './db/helpers.mjs';
import { startGateway } from './support/gateway.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let db, gw, browser;
before(async () => { if (SKIP) return; const { chromium } = require('playwright'); db = await createTestDb('acctui'); gw = await startGateway(db.pool); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await gw?.close(); await db?.drop(); });
const mkPage = async (email) => {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 873 }, isMobile: true, hasTouch: true }); const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((c) => { window.__RIFT_CONFIG__ = c; }, { supabaseUrl: gw.url, supabaseAnonKey: 'test-anon-key-0123456789abcdef' });
  await page.goto(gw.url + '/'); await page.click('#sw'); await page.fill('#em', email); await page.fill('#pw', 'password123'); await page.click('#go'); await page.waitForSelector('#nav');
  page.errors = errors; return { ctx, page };
};
const money = (t) => Number(t.replace(/[^0-9.+-]/g, ''));

test('Account kosong: 1.000 USDC, tanpa angka karangan di Performance', { skip: SKIP }, async () => {
  const { ctx, page } = await mkPage('a0@t.io');
  await page.goto(gw.url + '/#/you'); await page.waitForSelector('.pcard.tv');
  assert.equal(await page.locator('.chartbox.empty').count(), 1);
  assert.equal(money(await page.locator('.pcard.tv .big').first().textContent()), 1000);
  await page.click('[data-top=perf]'); await page.waitForSelector('.pcard');
  const kv = await page.$$eval('.pcard .kv b', (b) => b.map((x) => x.textContent.trim()));
  assert.ok(kv.length >= 8 && kv.filter((x) => x === '—').length >= 6, kv.join('|'));
  assert.equal(await page.locator('.hist i').count(), 12);
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});

test('Account setelah trading: Total/Realized/Tradeable & Win Rate sama dengan DB; Keluar bekerja', { skip: SKIP }, async () => {
  const email = 'a1@t.io'; const { ctx, page } = await mkPage(email);
  const uid = (await db.pool.query('select id from auth.users where email=$1', [email])).rows[0].id;
  const N = Number((await db.pool.query('select rift_private.latest_token_no(rift_private.now_epoch()) - 300 as n')).rows[0].n); let k = 0; const key = () => 'ak-' + process.pid + '-' + ++k + '-xxxxxxxx';
  for (let i = 0; i < 4; i++) await buy(db.pool, uid, N + i, 40, key());
  for (let i = 0; i < 4; i++) await sell(db.pool, uid, N + i, { pct: 100 }, key());
  await page.reload(); await page.waitForSelector('#nav'); await page.goto(gw.url + '/#/you'); await page.waitForSelector('.chartbox svg');
  const d = (await db.pool.query(`select (select available from rift_balances b where b.account_id=a.id)::float8 bal, (select coalesce(sum(realized_pnl),0) from rift_trades t where t.account_id=a.id)::float8 real, (select count(*) filter (where realized_pnl>0) from rift_trades t where t.account_id=a.id and side='sell')::int w, (select count(*) from rift_trades t where t.account_id=a.id and side='sell')::int n from rift_accounts a where a.user_id=$1`, [uid])).rows[0];
  const big = await page.$$eval('.pcard.tv .big', (e) => e.map((x) => x.textContent.trim()));
  assert.ok(Math.abs(money(big[3]) - d.bal) < 0.01, `tradeable ${big[3]} vs ${d.bal}`); assert.ok(Math.abs(money(big[2]) - d.real) < 0.01, `realized ${big[2]} vs ${d.real}`);
  assert.ok(Math.abs(money(big[0]) - d.bal) < 0.01, 'tanpa posisi terbuka: total = saldo');
  await page.click('[data-top=perf]'); await page.waitForSelector('.pcard');
  const wr = await page.$$eval('.pcard .kv', (r) => r.find((x) => /Win Rate/.test(x.textContent)).querySelector('b').textContent);
  assert.ok(Math.abs(money(wr) - (d.w / d.n) * 100) < 0.06, `win rate ${wr} vs ${(d.w / d.n) * 100}`);
  assert.equal(await page.locator('.tr:not(.h)').evaluateAll((r) => r.filter((x) => /^\d/.test(x.children[1].textContent) && Number(x.children[1].textContent) > 0).length > 0), true);
  await page.click('[data-top=bal]'); await page.click('#lo'); await page.waitForSelector('#em');
  assert.equal(page.errors.length, 0, page.errors.join('\n')); await ctx.close();
});
