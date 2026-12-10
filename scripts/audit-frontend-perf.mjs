// Pengukuran (bukan tes lulus/gagal): jumlah & ukuran RPC aktivitas, serta frekuensi render ulang Discover/Trenches, di Chromium + DB lokal.
import { createTestDb, signUp, buy, liveToken } from '../tests/db/helpers.mjs';
import { startGateway } from '../tests/support/gateway.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const db = await createTestDb('perf'); const gw = await startGateway(db.pool); const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }); const page = await ctx.newPage();
await page.addInitScript((c) => { window.__RIFT_CONFIG__ = c; }, { supabaseUrl: gw.url, supabaseAnonKey: 'test-anon-key-0123456789abcdef' });
const base = await liveToken(db.pool, 100);
// data: 30 akun, 40 token ber-trade, 60 event pencarian
const us = []; for (let i = 0; i < 30; i++) us.push(await signUp(db.pool, `p${i}@t.io`));
for (let i = 0; i < 40; i++) for (let k = 0; k < 3; k++) await buy(db.pool, us[(i + k) % 30], base + i, 10 + k, crypto.randomUUID());
await page.goto(gw.url + '/'); await page.click('#sw'); await page.fill('#em', 'perf@t.io'); await page.fill('#pw', 'password123'); await page.click('#go'); await page.waitForSelector('#nav');
const uid = (await db.pool.query("select id from auth.users where email='perf@t.io'")).rows[0].id;
const acc = (await db.pool.query('select a.id aid, g.id gid from rift_accounts a join rift_watch_groups g on g.account_id=a.id and g.is_default where a.user_id=$1', [uid])).rows[0].aid ? null : null;
await page.goto(gw.url + '/#/temukan'); await page.waitForSelector('#sc');
const a2 = (await db.pool.query('select a.id aid, g.id gid from rift_accounts a join rift_watch_groups g on g.account_id=a.id and g.is_default where a.user_id=$1', [uid])).rows[0];
for (let i = 0; i < 150; i++) await db.pool.query('insert into rift_watch_items(group_id, account_id, token_no) values ($1,$2,$3)', [a2.gid, a2.aid, base + i]);
const net = []; page.on('response', async (r) => { const m = /rpc\/(rift_market_\w+)/.exec(r.url()); if (m) { const b = await r.body().catch(() => Buffer.alloc(0)); net.push({ fn: m[1], bytes: b.length, req: (r.request().postData() || '').length, t: Date.now() }); } });
const out = {};
async function phase(name, setup, ms = 16000) {
  net.length = 0; await setup();
  await page.evaluate(() => { window.__mut = 0; window.__mo?.disconnect(); window.__mo = new MutationObserver((l) => { window.__mut += l.length; }); window.__mo.observe(document.querySelector('#app'), { childList: true, subtree: true, characterData: true }); });
  await sleep(ms);
  const mut = await page.evaluate(() => window.__mut);
  const by = {}; for (const n of net) { const k = by[n.fn] ||= { requests: 0, resp_bytes: 0, max_resp_bytes: 0, req_bytes: 0 }; k.requests++; k.resp_bytes += n.bytes; k.max_resp_bytes = Math.max(k.max_resp_bytes, n.bytes); k.req_bytes += n.req; }
  out[name] = { window_s: ms / 1000, rpc: by, dom_mutation_records: mut };
}
await phase('discover_fav_150_watch_tokens', async () => { await page.reload(); await page.waitForSelector('#favl .trow'); });
await phase('discover_hot', async () => { await page.locator('.tabs button', { hasText: 'Pencarian Terpanas' }).click(); });
await phase('discover_trending', async () => { await page.locator('.tabs button', { hasText: 'Tren' }).click(); });
await phase('trenches_new', async () => { await page.goto(gw.url + '/#/parit'); await page.waitForSelector('.tcard'); });
const cpu = await page.evaluate(() => { const t0 = performance.now(); let n = 0; return new Promise((res) => { const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else res(n / 2); }; f(); }); });
out.fps_trenches_idle = +cpu.toFixed(1);
console.log(JSON.stringify(out, null, 1));
await browser.close(); await gw.close(); await db.drop();
