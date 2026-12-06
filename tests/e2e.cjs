// End-to-end checks (needs Playwright + a static server on :8765). Run: node tests/e2e.cjs
const { chromium } = require('playwright');
const U = process.env.URL || 'http://localhost:8765/';
const results = []; const ok = (n, c, d = '') => { results.push([c ? 'PASS' : 'FAIL', n, d]); };
(async () => {
  const b = await chromium.launch(); const errs = [];
  const mk = async (w, h) => { const ctx = await b.newContext({ viewport: { width: w, height: h } }); const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(`[${w}] ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error') errs.push(`[${w}] console: ${m.text()}`); }); p.on('requestfailed', (r) => errs.push(`[${w}] reqfail ${r.url()}`)); return p; };
  const routes = ['temukan', 'parit', 'lacak', 'trader', 'you', 'settings', 'settings/trading', 'settings/quick', 'settings/wallets', 'settings/security', 'settings/notif', 'settings/prefs', 'settings/lang', 'settings/look', 'settings/colors', 'settings/profile', 'settings/about', 'settings/help', 'settings/blacklist', 'rewards', 'gift', 'swap', 'withdraw', 'copytrade', 'copyhist', 'updates'];
  // 1. every route renders at 3 viewports without overflow/errors
  for (const [w, h] of [[320, 640], [360, 800], [412, 915], [768, 1024], [1280, 800]]) {
    const p = await mk(w, h);
    for (const r of routes) {
      await p.goto(U + '#/' + r); await p.waitForTimeout(250);
      const m = await p.evaluate(() => { const a = document.querySelector('#app'), pg = document.querySelector('.page'); const over = [...document.querySelectorAll('.page *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > a.getBoundingClientRect().right + 2 && !e.closest('.chips,.tabs,.ind,.mini-tabs,.scroll [style*=overflow]') && getComputedStyle(e).position !== 'fixed'; }).length; return { empty: !pg || pg.children.length === 0, over, sw: pg ? pg.scrollWidth - pg.clientWidth : 0 }; });
      ok(`route ${r} @${w}`, !m.empty && m.sw <= 2, m.over ? `${m.over} elements poke past the frame` : '');
    }
    await p.context().close();
  }
  // 2. trading flow + persistence
  let p = await mk(390, 844);
  await p.goto(U + '#/parit'); await p.waitForTimeout(600);
  await p.evaluate(() => { __gm.S.sol = 10; __gm.S.deposited = 10; });
  const id = await p.evaluate(() => [...__gm.M.tokens.values()].find((t) => t.mc < 40000 && !t.rug).id);
  await p.goto(U + '#/token/' + id); await p.waitForTimeout(900);
  const bal0 = await p.evaluate(() => __gm.S.sol);
  await p.click('[data-b]'); await p.waitForTimeout(900);
  const s1 = await p.evaluate(() => ({ sol: __gm.S.sol, n: Object.keys(__gm.S.positions).length, tr: __gm.S.trades.length }));
  ok('buy debits balance and creates position', s1.sol < bal0 && s1.n === 1 && s1.tr === 1, JSON.stringify(s1));
  await p.click('[data-s="100"]'); await p.waitForTimeout(900);
  const s2 = await p.evaluate(() => ({ q: Object.values(__gm.S.positions)[0].qty, tr: __gm.S.trades.length }));
  ok('sell 100% closes position', s2.q === 0 && s2.tr === 2, JSON.stringify(s2));
  await p.waitForTimeout(500); await p.reload(); await p.waitForTimeout(500);
  const s3 = await p.evaluate(() => ({ trades: __gm.S.trades.length, sol: __gm.S.sol }));
  ok('state persists across reload', s3.trades === 2 && Math.abs(s3.sol - 10) < 1, JSON.stringify(s3));
  // 3. chart timeframe + indicator
  const id2 = await p.evaluate(() => [...__gm.M.tokens.values()][0].id);
  await p.goto(U + '#/token/' + id2); await p.waitForTimeout(800);
  await p.click('[data-i="1m"]'); await p.waitForTimeout(300);
  ok('timeframe button switches', await p.evaluate(() => document.querySelector('[data-i="1m"]').classList.contains('on')));
  await p.click('[data-s="MACD"]'); await p.waitForTimeout(200);
  ok('sub-indicator toggles', await p.evaluate(() => document.querySelector('[data-s="MACD"]').classList.contains('on')));
  // 4. settings: theme + color
  await p.goto(U + '#/settings/look'); await p.click('[data-v="light"]'); ok('light theme applies', await p.evaluate(() => document.documentElement.dataset.theme === 'light'));
  await p.goto(U + '#/settings/colors'); await p.click('[data-v="red"]'); ok('red-up color applies', await p.evaluate(() => document.documentElement.dataset.colors === 'red'));
  await p.evaluate(() => { __gm.S.settings.theme = 'dark'; __gm.S.settings.colors = 'green'; });
  // 5. swap
  await p.goto(U + '#/swap'); await p.fill('#am', '1'); await p.click('#go'); await p.waitForTimeout(300);
  const sw = await p.evaluate(() => ({ sol: __gm.S.sol, usdc: __gm.S.stable.USDC })); ok('swap moves balances', sw.usdc > 100 && sw.sol < 10, JSON.stringify(sw));
  // 6. search
  await p.goto(U + '#/temukan'); await p.waitForTimeout(400); await p.fill('#q', 'zzzz-nope'); await p.waitForTimeout(200);
  ok('search shows empty state for no match', await p.evaluate(() => !!document.querySelector('.empty')));
  // 7. motion: reduced motion is honoured
  const rp = await (await b.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } })).newPage();
  await rp.goto(U + '#/parit'); await rp.waitForTimeout(400);
  ok('reduced-motion disables animation', await rp.evaluate(() => { const e = document.querySelector('.tcard'); return !e || parseFloat(getComputedStyle(e).animationDuration) < 0.05 || getComputedStyle(e).animationName === 'none'; }));
  await b.close();
  results.forEach(([s, n, d]) => console.log(s, n, d)); const f = results.filter((r) => r[0] === 'FAIL').length;
  const uniq = [...new Set(errs)]; console.log(`\n${results.length - f}/${results.length} passed; runtime errors: ${uniq.length}`); uniq.slice(0, 10).forEach((e) => console.log('  ', e)); process.exit(f || uniq.length ? 1 : 0);
})();
