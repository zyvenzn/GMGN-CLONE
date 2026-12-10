// main.js — shell, router, bottom nav, theming
import { S, save, start, stop, on, M, clearPortfolio } from './core.js';
import { restore, onAuth, hasSession, isConfigured } from './api.js';
import { authScreen, setupNeeded } from './pages/auth.js';
import { $, h, ico, toast, usd } from './ui.js';
import * as feed from './pages/feed.js';
import * as account from './pages/account.js';
import * as token from './pages/token.js';
import { loadWatch, resetWatch } from './watchlist.js';
import { loadPrefs, resetPrefs } from './prefs.js';
import { resetActivity } from './activity.js';

export const TABS = [
  { k: 'temukan', l: 'Temukan', i: 'compass' }, { k: 'parit', l: 'Parit', i: 'cup' }, { k: 'lacak', l: 'Lacak', i: 'diamond' }, { k: 'trader', l: 'Trader', i: 'grid' }, { k: 'you', l: 'You', i: 'orb' },
];
const NAVI = {
  compass: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 18l2-12 14-2-2 14z"/><path d="M9 14l1.5-5 5-.5-1.5 5z" fill="currentColor" stroke="none"/></svg>',
  cup: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c1 4 6 5 6 11a6 6 0 01-12 0c0-3 1.5-4.5 3-6 0 2 1 3.5 2.5 3.5C11 8 10.5 5 12 2z"/></svg>',
  diamond: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 3l9 9-9 9-9-9z"/></svg>',
  grid: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="4" width="6" height="6" rx="2"/><rect x="14" y="4" width="6" height="6" rx="2"/><rect x="4" y="14" width="6" height="6" rx="2"/><rect x="14" y="14" width="6" height="6" rx="2"/></svg>',
  orb: '<span class="orb"></span>',
};

export function applyTheme() {
  const r = document.documentElement, t = S.settings.theme;
  r.dataset.theme = t === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : t;
  r.dataset.colors = S.settings.colors === 'red' ? 'red' : 'green';
}
let navDepth = 0, routeSeq = 0, hist = 0;
export const back = (fallback = '#/you') => { if (hist > 0) history.back(); else location.hash = fallback; };
const depthOf = (a, b) => (TABS.some((t) => t.k === a) ? 0 : a === 'settings' && b ? 2 : 1);

const view = { destroy: null, el: null };
function mount(mod, params, anim) {
  if (view.destroy) { try { view.destroy(); } catch (e) { console.error(e); } view.destroy = null; }
  document.querySelectorAll('.sheet-wrap').forEach((s) => s.remove());
  const old = view.el;
  const res = mod(params) || {}; const el = res.el; el.classList.add('page', anim);
  $('#app').insertBefore(el, $('#nav'));
  if (old) { old.remove(); }
  view.el = el; view.destroy = res.destroy || null;
}
function route() {
  const [a = 'temukan', b, c] = location.hash.replace(/^#\/?/, '').split('/');
  const d = depthOf(a, b), anim = d > navDepth ? 'push' : d < navDepth ? 'pop' : 'fade'; navDepth = d; routeSeq++;
  const showNav = TABS.some((t) => t.k === a);
  $('#nav').classList.toggle('hide', !showNav);
  document.querySelectorAll('#nav a').forEach((x) => x.classList.toggle('on', x.dataset.k === a));
  const P = { b, c };
  if (a === 'temukan') mount(feed.discover, P, anim);
  else if (a === 'parit') mount(feed.trenches, P, anim);
  else if (a === 'lacak') mount(feed.track, P, anim);
  else if (a === 'trader') mount(feed.trader, P, anim);
  else if (a === 'you') mount(account.profile, P, anim);
  else if (a === 'token') mount(token.page, { id: b }, anim);
  else if (a === 'settings') mount(account.settings, P, anim);
  else if (a === 'rewards') mount(account.rewards, P, anim);
  else location.hash = '#/temukan';
}

let booted = false;
function showAuth() {
  // hentikan halaman aktif (poller, listener, timer) sebelum layar login menggantikannya
  if (view.destroy) { try { view.destroy(); } catch (e) { console.error(e); } view.destroy = null; }
  view.el = null; document.querySelectorAll('.sheet-wrap').forEach((x) => x.remove());
  stop(); clearPortfolio(); resetWatch(); resetPrefs(); resetActivity(); booted = false;
  const app = $('#app'); app.innerHTML = '';
  app.appendChild(authScreen(() => enter()));
}
async function enter() {
  const app = $('#app'); app.innerHTML = '<div class="page" style="display:grid;place-items:center"><small class="mut">Memuat akun simulasi…</small></div>';
  try { await start(); } catch (e) { if (!hasSession()) return showAuth(); }
  loadPrefs(); loadWatch(); // tidak diblokir: layar tetap tampil bila watchlist gagal dimuat
  app.innerHTML = '';
  boot();
}

function boot() {
  if (booted) return; booted = true;
  applyTheme();
  const app = $('#app');
  app.appendChild(h(`<nav class="nav" id="nav" aria-label="Navigasi utama">${TABS.map((t) => `<a href="#/${t.k}" data-k="${t.k}">${NAVI[t.i]}<span>${t.l}</span></a>`).join('')}</nav>`));
  app.appendChild(h('<div class="simtag" style="position:fixed;top:6px;right:8px;z-index:50;font-size:10px;letter-spacing:.6px;opacity:.7;pointer-events:none">SIMULASI · USDC virtual</div>'));
  window.addEventListener('hashchange', () => { hist++; route(); });
  route(); hist = 0;
  matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', applyTheme);
  on('auto', (e) => {
    if (e.kind === 'LIMIT') toast(e.ok ? `Order limit ${e.side === 'buy' ? 'beli' : 'jual'} ${e.t.sym} terisi` : `Order limit gagal: ${e.err}`, e.ok ? 'ok' : 'err');
    else toast(`${e.kind === 'TP' ? 'Take profit' : 'Stop loss'} ${e.t.sym} terpicu — +${e.usdc.toFixed(2)} USDC`, e.kind === 'TP' ? 'ok' : 'err');
  });
  on('session-expired', () => { toast('Sesi berakhir. Silakan masuk lagi.', 'err'); setTimeout(showAuth, 600); });
}

(async function init() {
  applyTheme();
  if (!isConfigured()) { $('#app').innerHTML = ''; $('#app').appendChild(setupNeeded()); return; }
  onAuth((s) => { if (!s && booted) showAuth(); });
  await restore();
  if (hasSession()) enter(); else showAuth();
})();
