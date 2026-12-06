// Regression e2e for the bug audit. Run: NODE_PATH=$(npm root -g) node tests/e2e-regress.cjs
const { chromium } = require('playwright');
const U = process.env.URL || 'http://localhost:8765/';
let pass = 0, fail = 0; const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + x); };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); await ctx.grantPermissions([]);
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.goto(U + '#/parit'); await p.evaluate(() => { __gm.S.sol = 5; __gm.S.deposited = 5; }); await p.waitForTimeout(600);
  const id = await p.evaluate(() => [...__gm.M.tokens.values()].find((t) => t.mc < 24000).id);
  await p.goto(U + '#/token/' + id); await p.waitForTimeout(900);
  await p.click('#fav'); await p.waitForTimeout(300);
  ok('favorite toggled on', await p.evaluate((i) => __gm.S.favs.includes(i), id));
  // immediate buy then reload without waiting for the debounce
  const solBefore = await p.evaluate((i) => { const r = __gm.buy(__gm.M.tokens.get(i), 0.1, { force: true }); return r.ok ? __gm.S.sol : -1; }, id);
  ok('test buy executed', solBefore > 0 && solBefore < 5, String(solBefore));
  await p.evaluate((i) => { __gm.S.orders.push({ id: 'o1', at: Date.now(), tid: i, side: 'buy', mc: 1000, amount: 0.05, cond: '<=' }); }, id);
  await p.reload(); await p.waitForTimeout(900);
  const st = await p.evaluate((i) => ({ sol: __gm.S.sol, fav: __gm.S.favs.includes(i), tok: __gm.M.tokens.has(i), pos: !!__gm.S.positions[i] }), id);
  ok('favorite survives reload and token is restored', st.fav && st.tok, JSON.stringify(st));
  ok('debounced save flushed on reload (balance + position kept)', Math.abs(st.sol - solBefore) < 1e-6 && st.pos, `${solBefore} vs ${st.sol}`);
  await p.goto(U + '#/temukan'); await p.waitForTimeout(600);
  ok('Temukan favorites tab lists restored favorite', (await p.locator('#favl .trow').count()) >= 1);
  // sort sheet applies and label updates
  await p.click('[data-sel="sort"]'); await p.waitForTimeout(400); await p.click('.radio[data-v="mc"]'); await p.waitForTimeout(500);
  ok('sort pill label updates', (await p.textContent('[data-sel="sort"]')).includes('MC'));
  // Escape closes sheets
  await p.click('[data-sel="age"]'); await p.waitForTimeout(400); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  ok('Escape closes bottom sheet', (await p.locator('.sheet-wrap').count()) === 0);
  // copytrade pages: back works without errors
  for (const r of ['copytrade', 'copyhist']) { await p.goto(U + '#/' + r); await p.waitForTimeout(500); await p.click('[data-back]'); await p.waitForTimeout(400); }
  ok('copytrade/copyhist back button works', await p.evaluate(() => !/copy/.test(location.hash)), await p.evaluate(() => location.hash));
  // clipboard denial must not raise unhandled rejections
  await p.goto(U + '#/gift'); await p.waitForTimeout(500); const n = await p.locator('.hrow').count(); if (n) await p.locator('.hrow').first().click(); await p.waitForTimeout(500);
  ok('copy() handles denied clipboard (no page error)', !errs.some((e) => /writeText|Clipboard/i.test(e)));
  // XSS: wallet name is escaped
  await p.evaluate(() => { __gm.S.wallets[0].name = '<img src=x onerror="window.__xss=1">'; __gm.S.wallets[0].tag = '<b id=xt>'; });
  for (const r of ['you', 'settings/wallets']) { await p.goto(U + '#/' + r); await p.waitForTimeout(500); }
  ok('wallet name cannot inject HTML', !(await p.evaluate(() => window.__xss)) && !(await p.locator('#xt').count()));
  ok('no runtime errors', errs.length === 0, errs.join(' | '));
  console.log(`\n${pass}/${pass + fail} passed`); await b.close(); process.exit(fail ? 1 : 0);
})();
