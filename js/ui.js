// ui.js — formatting, icons, sheet, toast, tabs, small widgets
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- formatting ----------
// compact formatter: rounds first, so 999.996 -> 1.00K and 999999 -> 1.00M (never "$1000.00")
function compact(a, d, kd) {
  const r = (x, k) => Number(x.toFixed(k));
  if (r(a, d) < 1e3) return a.toFixed(d);
  if (r(a / 1e3, kd) < 1e3) return (a / 1e3).toFixed(kd) + 'K';
  if (r(a / 1e6, 2) < 1e3) return (a / 1e6).toFixed(2) + 'M';
  return (a / 1e9).toFixed(2) + 'B';
}
export function usd(n, d = 2) {
  if (!Number.isFinite(n)) return '$0.00';
  const a = Math.abs(n), s = n < 0 && Number(a.toFixed(d)) !== 0 ? '-' : '';
  return s + '$' + compact(a, d, a >= 1e5 ? 1 : 2);
}
export function num(n, d = 2) {
  if (!Number.isFinite(n)) return '0';
  const a = Math.abs(n), s = n < 0 && Number(a.toFixed(d)) !== 0 ? '-' : '';
  return s + compact(a, d, 2);
}
const SUB = '₀₁₂₃₄₅₆₇₈₉';
export function price(n) { // $0.0₄1739 style
  if (n >= 1) return '$' + n.toFixed(2);
  if (n >= 0.01) return '$' + n.toFixed(4);
  if (!(n > 0)) return '$0';
  let e = Math.floor(-Math.log10(n)); let sig = Math.round(n * Math.pow(10, e + 4)); // e = zeros after the decimal point
  if (sig >= 10000) { sig = 1000; e -= 1; } // rounding carried into a 5th digit
  if (e < 2) return '$' + n.toFixed(4); sig = String(sig);
  return '$0.0' + String(e).split('').map((d) => SUB[+d]).join('') + sig;
}
export const pct = (n, d = 2) => (Number.isFinite(n) ? (n >= 0 ? '+' : '') + n.toFixed(d) : '0.00') + '%';
export const sol = (n, d = 4) => { if (!Number.isFinite(n)) return '0'; const f = n.toFixed(d); if (Number(f) === 0) return '0'; return f.includes('.') ? f.replace(/0+$/, '').replace(/\.$/, '') : f; };
export function ago(ms) {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return s + 's'; if (s < 3600) return Math.floor(s / 60) + 'm'; if (s < 86400) return Math.floor(s / 3600) + 'h'; return Math.floor(s / 86400) + 'd';
}
export const ageStr = (sec) => { sec = Math.floor(sec); if (sec < 60) return sec + 's'; if (sec < 3600) return Math.floor(sec / 60) + 'm'; if (sec < 86400) return Math.floor(sec / 3600) + 'h'; return Math.floor(sec / 86400) + 'd'; };
export const cls = (n) => (n > 0 ? 'up' : n < 0 ? 'dn' : '');

// ---------- icons ----------
const P = {
  back: 'M15 5l-7 7 7 7', search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4', filter: 'M4 6h16M7 12h10M10 18h4',
  gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zM19 12l2-1-2-3-2 .6a7 7 0 00-1.6-1L15 5h-3.5l-.4 2.6a7 7 0 00-1.6 1L7.5 8 5.5 11l2 1a7 7 0 000 2l-2 1 2 3 2-.6a7 7 0 001.6 1l.4 2.6H15l.4-2.6a7 7 0 001.6-1l2 .6 2-3-2-1a7 7 0 000-2z',
  pause: 'M8 5v14M16 5v14', star: 'M12 3l2.7 5.6 6.1.8-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1L3.2 9.4l6.1-.8z', bell: 'M6 16V11a6 6 0 1112 0v5l2 2H4zM10 21h4',
  share: 'M12 3v12M8 7l4-4 4 4M5 12v8h14v-8', bolt: 'M13 2L5 14h6l-1 8 8-12h-6z', wallet: 'M4 7h14a2 2 0 012 2v9a2 2 0 01-2 2H4zM4 7V6a2 2 0 012-2h10M16 14h2',
  down: 'M6 9l6 6 6-6', up: 'M6 15l6-6 6 6', right: 'M9 5l7 7-7 7', check: 'M5 12l5 5 9-10', close: 'M6 6l12 12M18 6L6 18', copy: 'M9 9h10v10H9zM5 15V5h10',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z', eyeoff: 'M3 3l18 18M2 12s4-7 10-7c2 0 3.7.7 5.2 1.7M22 12s-4 7-10 7c-1.5 0-2.8-.4-4-1',
  menu: 'M4 7h16M4 12h16M4 17h16', plus: 'M12 5v14M5 12h14', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', info: 'M12 8v.01M12 11v6M12 3a9 9 0 100 18 9 9 0 000-18z',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', warn: 'M12 4l9 16H3zM12 10v4M12 17v.01', swap: 'M4 8h14l-3-3M20 16H6l3 3', gift: 'M4 10h16v10H4zM3 7h18v3H3zM12 7v13M12 7c-3 0-5-1-4-3s4 0 4 3zM12 7c3 0 5-1 4-3s-4 0-4 3z',
  arrowdown: 'M12 5v14M6 13l6 6 6-6', arrowup: 'M12 19V5M6 11l6-6 6 6', more: 'M5 12h.01M12 12h.01M19 12h.01', user: 'M12 4a4 4 0 100 8 4 4 0 000-8zM4 21c1-5 4-7 8-7s7 2 8 7',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', link: 'M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3A4 4 0 0011 18.7l1-1', tg: 'M21 4L3 11l6 2 2 6 3-4 5 4zM9 13l8-6',
  x: 'M4 4l16 16M20 4L4 20', globe: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', lock: 'M6 11h12v9H6zM8 11V8a4 4 0 018 0v3', send: 'M4 12l16-8-6 16-3-6z',
  chat: 'M4 5h16v11H9l-5 4z', bag: 'M5 8h14l-1 12H6zM9 8V6a3 3 0 016 0v2', cup: 'M6 4h12v6a6 6 0 01-12 0zM9 20h6M12 16v4', lang: 'M3 5h8M7 3v2M5 11c2 0 5-2 6-6M6 8c1 2 3 4 6 5M13 20l4-9 4 9M14.5 17h5', doc: 'M7 3h8l4 4v14H7zM15 3v4h4',
  key: 'M8 14a4 4 0 110-8 4 4 0 010 8zM11 11l9 9M16 16l3-3', phone: 'M8 3h8v18H8zM11 18h2', headset: 'M4 14v-2a8 8 0 0116 0v2M4 14h3v5H4zM17 14h3v5h-3z', trash2: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13',
  pin: 'M12 21s7-6 7-12a7 7 0 10-14 0c0 6 7 12 7 12zM12 7a2 2 0 100 4 2 2 0 000-4z', fire: 'M12 3c1 4 5 5 5 10a5 5 0 01-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z', refresh: 'M20 12a8 8 0 10-3 6.2M20 4v5h-5', chart: 'M4 19V5M4 19h16M8 15l3-4 3 2 4-6',
};
export const ico = (n, s = 20, extra = '') => `<svg class="i ${extra}" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${P[n] || ''}"/></svg>`;

// ---------- avatar ----------
export function avatar(t, size = 44, shape = 'sq') {
  const h1 = t.hue, h2 = (t.hue + 50) % 360;
  return `<span class="av ${shape}" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.52)}px;background:linear-gradient(135deg,hsl(${h1} 70% 52%),hsl(${h2} 75% 32%))">${t.emoji || t.sym?.[0] || '?'}</span>`;
}
export const chainDot = (c = 'SOL') => `<span class="chain ${c}">${c === 'SOL' ? '≡' : c[0]}</span>`;

// ---------- toast ----------
let toastEl, toastT;
export function toast(msg, kind = '') {
  if (!toastEl) { toastEl = h('<div class="toast" role="status"></div>'); $('#app').appendChild(toastEl); }
  toastEl.className = 'toast ' + kind; toastEl.textContent = msg; void toastEl.offsetWidth; toastEl.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('show'), 2400);
}

// ---------- bottom sheet ----------
export function sheet({ title = '', right = '', body = '', foot = '', onClose, cls: c = '', tall = false } = {}) {
  const wrap = h(`<div class="sheet-wrap"><div class="scrim"></div><div class="sheet ${c} ${tall ? 'tall' : ''}" role="dialog" aria-modal="true"><div class="grab"></div>${title || right ? `<div class="sheet-h"><b>${title}</b><span>${right}</span></div>` : ''}<div class="sheet-b">${body}</div>${foot ? `<div class="sheet-f">${foot}</div>` : ''}</div></div>`);
  $('#app').appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  let closed = false;
  const close = () => { if (closed) return; closed = true; wrap.classList.remove('open'); setTimeout(() => wrap.remove(), 260); onClose && onClose(); };
  $('.scrim', wrap).addEventListener('click', close);
  // drag to dismiss
  const sh = $('.sheet', wrap); let y0 = null, dy = 0;
  $('.grab', wrap).addEventListener('pointerdown', (e) => { y0 = e.clientY; sh.style.transition = 'none'; e.target.setPointerCapture(e.pointerId); });
  $('.grab', wrap).addEventListener('pointermove', (e) => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sh.style.transform = `translateY(${dy}px)`; });
  const up = () => { if (y0 == null) return; sh.style.transition = ''; sh.style.transform = ''; if (dy > 90) close(); y0 = null; dy = 0; };
  $('.grab', wrap).addEventListener('pointerup', up); $('.grab', wrap).addEventListener('pointercancel', up);
  return { el: wrap, body: $('.sheet-b', wrap), close, q: (s) => $(s, wrap), qa: (s) => $$(s, wrap) };
}

// radio-list sheet (Urutkan / Usia / Periode ...)
export function pickSheet({ title, options, value, onPick, closeLabel = 'Tutup', right = '' }) {
  const s = sheet({
    title, right, body: `<div class="radios">${options.map((o) => `<button class="radio ${o.v === value ? 'on' : ''}" data-v="${esc(o.v)}"><span>${o.l}${o.sub ? `<small>${o.sub}</small>` : ''}</span><i></i></button>`).join('')}</div>`,
    foot: closeLabel ? `<button class="btn ghost wide close">${closeLabel}</button>` : '',
  });
  s.qa('.radio').forEach((b) => b.addEventListener('click', () => { s.qa('.radio').forEach((x) => x.classList.toggle('on', x === b)); onPick(b.dataset.v); setTimeout(s.close, 160); }));
  const c = s.q('.close'); c && c.addEventListener('click', s.close);
  return s;
}

// confirm sheet with two buttons
export function confirmSheet({ title, body, ok = 'Konfirmasi', cancel = 'Batal', onOk }) {
  const s = sheet({ title, body, foot: `<div class="row2"><button class="btn ghost c">${cancel}</button><button class="btn white o">${ok}</button></div>` });
  s.q('.c').onclick = s.close; s.q('.o').onclick = () => { const r = onOk && onOk(s); if (r !== false) s.close(); };
  return s;
}

// ---------- tabs (sliding underline) ----------
export function tabs(items, active, { cls: c = '', onChange } = {}) {
  const el = h(`<div class="tabs ${c}">${items.map((i) => `<button data-k="${i.k}" class="${i.k === active ? 'on' : ''}">${i.l}</button>`).join('')}<i class="bar"></i></div>`);
  const place = () => { const b = $('.on', el); const bar = $('.bar', el); if (!b) return; bar.style.width = Math.min(b.offsetWidth, 28) + 'px'; bar.style.transform = `translateX(${b.offsetLeft + (b.offsetWidth - Math.min(b.offsetWidth, 28)) / 2}px)`; };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    $$('button', el).forEach((x) => x.classList.toggle('on', x === b)); place(); b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); onChange && onChange(b.dataset.k);
  });
  el.place = place; requestAnimationFrame(() => { place(); setTimeout(place, 120); });
  el.set = (k) => { $$('button', el).forEach((x) => x.classList.toggle('on', x.dataset.k === k)); place(); };
  return el;
}

export function toggle(on, attr = '') { return `<button class="tg ${on ? 'on' : ''}" role="switch" aria-checked="${!!on}" ${attr}><i></i></button>`; }
export function bindToggles(root, fn) {
  root.addEventListener('click', (e) => { const b = e.target.closest('.tg'); if (!b) return; const v = !b.classList.contains('on'); b.classList.toggle('on', v); b.setAttribute('aria-checked', v); fn && fn(b, v); });
}
export const empty = (msg = 'Tidak Ada Data') => `<div class="empty"><svg width="72" height="56" viewBox="0 0 72 56" fill="none" stroke="currentColor" stroke-width="1.6" opacity=".55"><ellipse cx="34" cy="30" rx="26" ry="12"/><circle cx="40" cy="26" r="11"/><path d="M48 34l12 12M18 18l-8-8"/></svg><p>${msg}</p></div>`;

// flash a number element on change
export function flash(el, dir) {
  if (!el || !dir) return; el.classList.remove('fu', 'fd'); void el.offsetWidth; el.classList.add(dir > 0 ? 'fu' : 'fd');
}
export function copy(text) {
  const ok = () => toast('Tersalin'), fail = () => toast('Gagal menyalin — izin clipboard ditolak', 'err');
  try { navigator.clipboard.writeText(text).then(ok, () => { try { const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select(); const r = document.execCommand('copy'); t.remove(); r ? ok() : fail(); } catch (e) { fail(); } }); } catch (e) { fail(); }
}

// ---------- motion helpers ----------
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** staggered entrance for the main blocks of a freshly mounted page */
export function stagger(root, sel = '.scroll > *, .list > *', max = 14) {
  if (reduce()) return;
  $$(sel, root).slice(0, max).forEach((el, i) => { el.style.setProperty('--i', i); el.classList.add('rise'); el.addEventListener('animationend', () => el.classList.remove('rise'), { once: true }); });
}
const lastVals = new Map();
/** count-up/down a number between renders; `key` identifies the value across re-renders */
export function rollNumber(el, key, value, fmt = (v) => v.toFixed(2)) {
  const from = lastVals.has(key) ? lastVals.get(key) : value; lastVals.set(key, value);
  if (reduce() || from === value || !el) { if (el) el.textContent = fmt(value); return; }
  const t0 = performance.now(), D = 450;
  const step = (t) => { const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 3); if (!el.isConnected) return; el.textContent = fmt(from + (value - from) * e); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
/** run `fn` after a short "pending" state on a button (spinner), then flash ok/err */
export function withPending(btn, fn, ms = 380) {
  if (!btn || btn.classList.contains('busy')) return;
  btn.classList.add('busy');
  setTimeout(() => {
    btn.classList.remove('busy'); const ok = fn(); if (!btn.isConnected) return;
    const k = ok === false ? 'shake' : 'okflash'; btn.classList.remove('shake', 'okflash'); void btn.offsetWidth; btn.classList.add(k); setTimeout(() => btn.classList.remove(k), 600);
  }, reduce() ? 0 : ms);
}
