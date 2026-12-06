// Dead-control crawler: clicks every visible control on every route and reports ones with no observable effect.
const { chromium } = require('playwright');
const U = process.env.URL || 'http://localhost:8765/';
const ROUTES = ['temukan','parit','lacak','trader','you','settings','settings/trading','settings/quick','settings/usdx','settings/chart','settings/multi','settings/second','settings/wallets','settings/security','settings/passkey','settings/notif','settings/prefs','settings/lang','settings/look','settings/colors','settings/blacklist','settings/help','settings/about','settings/profile','rewards','swap','gift','withdraw','updates','copytrade','copyhist'];
const SEL = 'button, a[href], [role=button], [role=switch], .tcard, .row, .hrow, .radio, [data-k], [data-v], [onclick]';
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push('pageerror ' + e.message)); p.on('console', (m) => m.type() === 'error' && errs.push('console ' + m.text()));
  const dead = [];
  for (const r of ROUTES) {
    await p.goto(U + '#/' + r); await p.evaluate(() => { __gm.S.sol = 5; }); await p.waitForTimeout(500);
    const n = await p.evaluate((s) => document.querySelectorAll('#app ' + s).length, SEL);
    for (let i = 0; i < Math.min(n, 60); i++) {
      if (!(await p.evaluate(() => location.hash)).includes(r)) { await p.goto(U + '#/' + r); await p.waitForTimeout(400); }
      const info = await p.evaluate(([s, i]) => {
        const el = document.querySelectorAll('#app ' + s)[i]; if (!el) return null;
        const rc = el.getBoundingClientRect(); const vis = rc.width > 2 && rc.height > 2 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('.hide') && !el.disabled;
        if (!vis) return null; el.scrollIntoView({ block: 'center' });
        window.__mut = 0; window.__mo?.disconnect(); window.__mo = new MutationObserver((m) => { window.__mut += m.length; }); window.__mo.observe(document.getElementById('app'), { subtree: true, childList: true, attributes: true, characterData: true });
        const r2 = el.getBoundingClientRect(); return { x: r2.x + r2.width / 2, y: r2.y + r2.height / 2, label: (el.getAttribute('aria-label') || el.textContent || el.className).trim().replace(/\s+/g, ' ').slice(0, 40), cls: el.className.toString().slice(0, 30), tag: el.tagName, hash: location.hash };
      }, [SEL, i]);
      if (!info) continue;
      // ignore ambient ticks: measure baseline mutations over same window first
      await p.evaluate(() => { window.__mut = 0; }); await p.waitForTimeout(120); const base = await p.evaluate(() => window.__mut);
      await p.evaluate(() => { window.__mut = 0; });
      await p.mouse.click(info.x, info.y).catch(() => {}); await p.waitForTimeout(350);
      const after = await p.evaluate(() => ({ mut: window.__mut, hash: location.hash, sheet: document.querySelectorAll('.sheet-wrap').length }));
      if (after.hash === info.hash && after.mut <= base && after.sheet === 0) dead.push(`${r} :: <${info.tag.toLowerCase()} .${info.cls}> "${info.label}"`);
      await p.keyboard.press('Escape'); await p.waitForTimeout(280);
      await p.evaluate(() => document.querySelectorAll('.sheet-wrap').forEach((s) => s.remove()));
    }
  }
  console.log('DEAD CONTROLS (' + dead.length + '):\n' + dead.join('\n')); console.log('\nERRORS (' + errs.length + '):\n' + [...new Set(errs)].join('\n'));
  await b.close();
})();
