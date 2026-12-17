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
  { k: 'temukan', l: 'Trending', i: 'cup' }, { k: 'lacak', l: 'Track', i: 'compass' }, { k: 'parit', l: 'Pulse', i: 'pulse' }, { k: 'trader', l: 'Trader', i: 'grid' }, { k: 'you', l: 'Account', i: 'acct' },
];
const NAVI = {
  compass: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 18l2-12 14-2-2 14z"/><path d="M9 14l1.5-5 5-.5-1.5 5z" fill="currentColor" stroke="none"/></svg>',
  cup: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c1 4 6 5 6 11a6 6 0 01-12 0c0-3 1.5-4.5 3-6 0 2 1 3.5 2.5 3.5C11 8 10.5 5 12 2z"/></svg>',
  diamond: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 3l9 9-9 9-9-9z"/></svg>',
  grid: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="4" width="6" height="6" rx="2"/><rect x="14" y="4" width="6" height="6" rx="2"/><rect x="4" y="14" width="6" height="6" rx="2"/><rect x="14" y="14" width="6" height="6" rx="2"/></svg>',
  pulse: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2.5-6 4 12 2.5-6H21"/></svg>',
  acct: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z"/><circle cx="12" cy="12.5" r="2"/><path d="M8.5 17c.6-1.6 1.9-2.4 3.5-2.4s2.9.8 3.5 2.4"/></svg>',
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
  $('#app').classList.toggle('has-gh', showNav); const gh = $('#gh'); if (gh) gh.hidden = !showNav;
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

let booted = false, ghBound = false;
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
  app.appendChild(h(`<header class="gh" id="gh"><a class="gh-logo" href="#/temukan" aria-label="RIFT"><img src="assets/rift-logo.png" alt="RIFT" width="34" height="34"></a><span class="sp"></span><a class="gh-pill" id="gh-bal" href="#/you" aria-label="Saldo">${ico('wallet', 18)}<b id="gh-v">0</b></a><button class="gh-pill" id="gh-ca" type="button">${ico('copy', 17)}<span>Paste CA</span></button><button class="gh-ic" id="gh-s" type="button" aria-label="Cari">${ico('search', 19)}</button><a class="gh-av" href="#/you" aria-label="Akun" id="gh-av">R</a></header>`));
  const focusSearch = () => { if (location.hash !== '#/temukan') location.hash = '#/temukan'; setTimeout(() => { const q = $('#q'); q && q.focus(); }, 60); };
  $('#gh-ca').onclick = focusSearch; $('#gh-s').onclick = focusSearch;
  const ghPaint = () => { const v = $('#gh-v'); if (v) v.textContent = S.usdc.toLocaleString('en-US', { maximumFractionDigits: 2 }); };
  ghPaint(); if (!ghBound) { ghBound = true; on('portfolio', ghPaint); }
  app.appendChild(h(`<nav class="nav" id="nav" aria-label="Navigasi utama">${TABS.map((t) => `<a href="#/${t.k}" data-k="${t.k}">${NAVI[t.i]}<span>${t.l}</span></a>`).join('')}</nav>`));
  app.appendChild(h('<div class="simtag" style="position:fixed;top:2px;left:50%;transform:translateX(-50%);z-index:50;font-size:9px;letter-spacing:.8px;opacity:.55;white-space:nowrap;pointer-events:none">SIMULASI · USDC virtual</div>'));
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
