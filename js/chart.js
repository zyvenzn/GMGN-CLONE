// chart.js — canvas candlestick chart with overlays + sub-indicators
import { price as fmtPrice, usd } from './ui.js';

const sma = (a, n) => a.map((_, i) => (i < n - 1 ? null : a.slice(i - n + 1, i + 1).reduce((s, x) => s + x, 0) / n));
const ema = (a, n) => { const k = 2 / (n + 1); let e = null; return a.map((x) => (e = e == null ? x : x * k + e * (1 - k))); };
const std = (a, n) => a.map((_, i) => { if (i < n - 1) return null; const s = a.slice(i - n + 1, i + 1), m = s.reduce((x, y) => x + y, 0) / n; return Math.sqrt(s.reduce((x, y) => x + (y - m) ** 2, 0) / n); });
const rsi = (c, n = 14) => { const out = []; let g = 0, l = 0; c.forEach((x, i) => { if (!i) { out.push(null); return; } const d = x - c[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; out.push(i < n ? null : l === 0 ? 100 : 100 - 100 / (1 + g / l)); }); return out; };

export const OVERLAYS = ['MA', 'EMA', 'BOLL', 'SAR'];
export const SUBS = ['VOL', 'MACD', 'KDJ', 'RSI', 'StochRsi', 'TRIX', 'OBV', 'WR'];

export class Chart {
  constructor(canvas) {
    this.c = canvas; this.ctx = canvas.getContext('2d'); this.candles = []; this.opts = { overlays: ['EMA'], sub: 'VOL' }; this.view = { n: 60, off: 0 }; this.cross = null; this.marks = []; this.ath = 0; this.reveal = 0; this.revealed = false;
    const pt = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    let drag = null, long = null;
    canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); const p = pt(e); drag = { x: p.x, off: this.view.off, moved: false }; long = setTimeout(() => { if (drag && !drag.moved) { this.cross = p; drag.cross = true; this.draw(); } }, 280); });
    canvas.addEventListener('pointermove', (e) => {
      const p = pt(e);
      if (drag) { const dx = p.x - drag.x; if (Math.abs(dx) > 4) drag.moved = true; if (drag.cross) { this.cross = p; this.draw(); } else if (drag.moved) { const cw = this.cw(); this.view.off = Math.max(0, Math.min(Math.max(0, this.candles.length - 10), drag.off + Math.round(dx / cw))); this.draw(); } } else if (e.pointerType === 'mouse') { this.cross = p; this.draw(); }
    });
    const end = () => { clearTimeout(long); if (drag && drag.cross) { setTimeout(() => { this.cross = null; this.draw(); }, 1400); } drag = null; };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', () => { if (!drag) { this.cross = null; this.draw(); } });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.view.n = Math.max(20, Math.min(160, this.view.n + (e.deltaY > 0 ? 6 : -6))); this.draw(); }, { passive: false });
    new ResizeObserver(() => this.draw()).observe(canvas);
  }
  cw() { return (this.c.clientWidth - 54) / this.view.n; }
  set(candles, opts, marks, ath) { if (!this.revealed && candles.length > 3) { this.revealed = true; if (matchMedia('(prefers-reduced-motion: reduce)').matches) this.reveal = 1; else { const t0 = performance.now(), run = (t) => { this.reveal = Math.min(1, (t - t0) / 650); this.draw(); if (this.reveal < 1) requestAnimationFrame(run); }; requestAnimationFrame(run); } } this.candles = candles; Object.assign(this.opts, opts || {}); this.marks = marks || []; this.ath = ath || 0; this.draw(); }
  draw() {
    const cv = this.c, W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
    const dpr = window.devicePixelRatio || 1; if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = this.ctx; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const st = getComputedStyle(document.documentElement), UP = st.getPropertyValue('--up').trim() || '#4be37f', DN = st.getPropertyValue('--dn').trim() || '#ff5a82', TX = st.getPropertyValue('--tx2').trim() || '#888', LN = st.getPropertyValue('--line').trim() || '#222', TXB = st.getPropertyValue('--tx').trim() || '#fff';
    const all = this.candles; if (!all.length) return;
    const n = this.view.n, end = all.length - this.view.off, start = Math.max(0, end - n), vis = all.slice(start, end), cw = (W - 54) / n;
    const sub = this.opts.sub && this.opts.sub !== 'none' ? this.opts.sub : null, axisH = 16;
    const subH = sub ? Math.round(H * 0.26) : 0, mainH = H - axisH - subH - (sub ? 4 : 0), mt = 22;
    // series for indicators (computed on all candles, then sliced)
    const closes = all.map((c) => c.c), ov = this.opts.overlays || [];
    const lines = [];
    if (ov.includes('MA')) [5, 10, 20].forEach((p, i) => lines.push({ d: sma(closes, p), col: ['#f5c542', '#4aa8ff', '#c77dff'][i], lb: `MA${p}` }));
    if (ov.includes('EMA')) [5, 10, 20].forEach((p, i) => lines.push({ d: ema(closes, p), col: ['#f5c542', '#4aa8ff', '#c77dff'][i], lb: `EMA${p}` }));
    let boll = null; if (ov.includes('BOLL')) { const m = sma(closes, 21), s = std(closes, 21); boll = { m, u: m.map((x, i) => x == null ? null : x + 2 * s[i]), l: m.map((x, i) => x == null ? null : x - 2 * s[i]) }; }
    let sar = null; if (ov.includes('SAR')) { sar = []; let up = true, ep = all[0].h, af = 0.02, s = all[0].l; all.forEach((c, i) => { if (!i) { sar.push(s); return; } s = s + af * (ep - s); if (up) { if (c.l < s) { up = false; s = ep; ep = c.l; af = 0.02; } else if (c.h > ep) { ep = c.h; af = Math.min(0.2, af + 0.02); } } else { if (c.h > s) { up = true; s = ep; ep = c.h; af = 0.02; } else if (c.l < ep) { ep = c.l; af = Math.min(0.2, af + 0.02); } } sar.push(s); }); }
    let hi = -Infinity, lo = Infinity; vis.forEach((c) => { hi = Math.max(hi, c.h); lo = Math.min(lo, c.l); });
    lines.forEach((l) => l.d.slice(start, end).forEach((v) => { if (v != null) { hi = Math.max(hi, v); lo = Math.min(lo, v); } }));
    if (boll) { boll.u.slice(start, end).forEach((v) => v != null && (hi = Math.max(hi, v))); boll.l.slice(start, end).forEach((v) => v != null && (lo = Math.min(lo, v))); }
    const padv = (hi - lo || hi * 0.02) * 0.12; hi += padv; lo = Math.max(0, lo - padv);
    const Y = (p) => mt + (1 - (p - lo) / (hi - lo)) * (mainH - mt - 6), X = (i) => i * cw + cw / 2;
    // grid + axis
    g.font = '10px system-ui,sans-serif'; g.textAlign = 'right'; g.textBaseline = 'middle'; g.lineWidth = 1;
    for (let i = 0; i <= 6; i++) { const y = mt + (i / 6) * (mainH - mt - 6), v = hi - (i / 6) * (hi - lo); g.strokeStyle = LN; g.globalAlpha = 0.5; g.beginPath(); g.moveTo(0, y); g.lineTo(W - 54, y); g.stroke(); g.globalAlpha = 1; g.fillStyle = TX; g.fillText(usd(v), W - 4, y); }
    // watermark
    g.save(); g.globalAlpha = 0.07; g.fillStyle = TXB; g.font = '800 54px system-ui,sans-serif'; g.textAlign = 'center'; g.fillText('SIM', (W - 54) / 2, mainH / 2 + 8); g.restore(); g.textAlign = 'right';
    // boll fill/lines
    const lineOf = (arr, col, w = 1.1) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); let s = false; arr.slice(start, end).forEach((v, i) => { if (v == null) return; const x = X(i), y = Y(v); if (!s) { g.moveTo(x, y); s = true; } else g.lineTo(x, y); }); g.stroke(); };
    if (boll) { lineOf(boll.m, '#f5c542'); lineOf(boll.u, '#c77dff'); lineOf(boll.l, '#4aa8ff'); }
    // candles (left-to-right reveal on first paint)
    g.save(); if (this.reveal < 1) { g.beginPath(); g.rect(0, 0, (W - 54) * (1 - Math.pow(1 - this.reveal, 3)), H); g.clip(); }
    vis.forEach((c, i) => {
      const up = c.c >= c.o, col = up ? UP : DN, x = X(i), bw = Math.max(1, cw * 0.66);
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1; g.beginPath(); g.moveTo(x, Y(c.h)); g.lineTo(x, Y(c.l)); g.stroke();
      const y1 = Y(Math.max(c.o, c.c)), y2 = Y(Math.min(c.o, c.c)); g.fillRect(x - bw / 2, y1, bw, Math.max(1, y2 - y1));
    });
    lines.forEach((l) => lineOf(l.d, l.col));
    g.restore();
    if (sar) { sar.slice(start, end).forEach((v, i) => { g.fillStyle = '#4be37f'; g.beginPath(); g.arc(X(i), Y(v), 1.6, 0, 7); g.fill(); }); }
    // ATH + high/low labels
    const hiC = vis.reduce((m, c, i) => (c.h > vis[m].h ? i : m), 0), loC = vis.reduce((m, c, i) => (c.l < vis[m].l ? i : m), 0);
    g.font = '10px system-ui'; g.fillStyle = TX; g.textAlign = hiC > vis.length / 2 ? 'right' : 'left'; g.fillText('┈ ' + usd(vis[hiC].h), X(hiC) + (hiC > vis.length / 2 ? -3 : 3), Y(vis[hiC].h) - 6);
    g.textAlign = loC > vis.length / 2 ? 'right' : 'left'; g.fillText(usd(vis[loC].l), X(loC) + (loC > vis.length / 2 ? -3 : 3), Y(vis[loC].l) + 9);
    // user trade marks
    this.marks.forEach((m) => { const i = all.findIndex((c) => c.t > m.t) - 1 - start; if (i < 0 || i >= vis.length) return; const x = X(i), y = Y(vis[i].c); g.fillStyle = m.side === 'buy' ? UP : DN; g.beginPath(); g.arc(x, y + (m.side === 'buy' ? 12 : -12), 7, 0, 7); g.fill(); g.fillStyle = '#000'; g.font = '700 9px system-ui'; g.textAlign = 'center'; g.fillText(m.side === 'buy' ? 'B' : 'S', x, y + (m.side === 'buy' ? 12.5 : -11.5)); });
    // last price line + tag
    const last = all[all.length - 1], ly = Y(last.c), lcol = last.c >= last.o ? UP : DN;
    g.setLineDash([3, 3]); g.strokeStyle = lcol; g.globalAlpha = 0.8; g.beginPath(); g.moveTo(0, ly); g.lineTo(W - 54, ly); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    g.fillStyle = lcol; g.fillRect(W - 54, ly - 9, 54, 18); g.fillStyle = '#000'; g.textAlign = 'center'; g.font = '700 10px system-ui'; g.fillText(usd(last.c), W - 27, ly + 0.5);
    // indicator legend
    g.textAlign = 'left'; g.font = '10px system-ui'; let lx = 4; lines.forEach((l) => { const v = l.d[l.d.length - 1]; if (v == null) return; g.fillStyle = l.col; const t = `${l.lb}:${usd(v)}`; g.fillText(t, lx, 10); lx += g.measureText(t).width + 8; });
    if (boll) { g.fillStyle = '#f5c542'; g.fillText(`BOLL(21,2) MID:${usd(boll.m[boll.m.length - 1] || 0)}`, 4, 10); }
    // sub pane
    if (sub) this.drawSub(g, sub, all, start, end, W, mainH + 4, subH, cw, { UP, DN, TX, LN });
    // time axis
    g.fillStyle = TX; g.textAlign = 'center'; g.font = '10px system-ui'; const iv = all.length > 1 ? all[1].t - all[0].t : 1, p2 = (x) => String(x).padStart(2, '0'); for (let k = 1; k < 3; k++) { const i = Math.floor((vis.length * k) / 3), c = vis[i]; if (!c) continue; const d = new Date(c.t * 1000); g.fillText(iv < 60 ? `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}` : `${p2(d.getMonth() + 1)}/${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`, X(i), H - 6); }
    // crosshair
    if (this.cross) {
      const cx = Math.max(0, Math.min(W - 54, this.cross.x)), idx = Math.max(0, Math.min(vis.length - 1, Math.floor(cx / cw))), c = vis[idx], x = X(idx);
      g.strokeStyle = TX; g.setLineDash([2, 3]); g.lineWidth = 1; g.beginPath(); g.moveTo(x, mt - 4); g.lineTo(x, H - axisH); g.moveTo(0, this.cross.y); g.lineTo(W - 54, this.cross.y); g.stroke(); g.setLineDash([]);
      const v = hi - ((this.cross.y - mt) / (mainH - mt - 6)) * (hi - lo);
      g.fillStyle = TXB; g.fillRect(W - 54, this.cross.y - 9, 54, 18); g.fillStyle = '#000'; g.textAlign = 'center'; g.font = '700 10px system-ui'; g.fillText(usd(Math.max(0, v)), W - 27, this.cross.y);
      const tip = `O ${usd(c.o)}  H ${usd(c.h)}  L ${usd(c.l)}  C ${usd(c.c)}`; g.font = '10px system-ui'; const tw = g.measureText(tip).width + 12; g.fillStyle = 'rgba(30,30,34,.92)'; g.fillRect(6, 14, tw, 18); g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText(tip, 12, 23);
    }
  }
  drawSub(g, sub, all, start, end, W, y0, h, cw, col) {
    const { UP, DN, TX, LN } = col; const closes = all.map((c) => c.c);
    g.strokeStyle = LN; g.lineWidth = 1; g.beginPath(); g.moveTo(0, y0); g.lineTo(W - 54, y0); g.stroke();
    const X = (i) => i * cw + cw / 2; let series = [], bars = null, label = '', fixed = null;
    if (sub === 'VOL') { bars = all.map((c) => ({ v: c.v, up: c.c >= c.o })); label = 'VOL:' + usd(all[all.length - 1].v); }
    else if (sub === 'MACD') { const e12 = ema(closes, 12), e26 = ema(closes, 26), dif = e12.map((v, i) => v - e26[i]), dea = ema(dif, 9); bars = dif.map((v, i) => ({ v: v - dea[i], up: v - dea[i] >= 0, sig: true })); series = [{ d: dif, c: '#f5c542' }, { d: dea, c: '#4aa8ff' }]; label = `MACD(12,26,9)`; }
    else if (sub === 'RSI') { series = [6, 12, 24].map((p, i) => ({ d: rsi(closes, p), c: ['#f5c542', '#4aa8ff', '#c77dff'][i] })); fixed = [0, 100]; label = 'RSI(6,12,24)'; }
    else if (sub === 'KDJ') { let k = 50, d = 50; const K = [], D = [], J = []; all.forEach((c, i) => { const s = all.slice(Math.max(0, i - 8), i + 1), hh = Math.max(...s.map((x) => x.h)), ll = Math.min(...s.map((x) => x.l)), rsv = hh === ll ? 50 : ((c.c - ll) / (hh - ll)) * 100; k = (2 / 3) * k + rsv / 3; d = (2 / 3) * d + k / 3; K.push(k); D.push(d); J.push(3 * k - 2 * d); }); series = [{ d: K, c: '#f5c542' }, { d: D, c: '#4aa8ff' }, { d: J, c: '#c77dff' }]; label = 'KDJ(9,3,3)'; }
    else if (sub === 'StochRsi') { const r = rsi(closes, 14).map((v) => v ?? 50); const s = r.map((_, i) => { const w = r.slice(Math.max(0, i - 13), i + 1), a = Math.min(...w), b = Math.max(...w); return b === a ? 50 : ((r[i] - a) / (b - a)) * 100; }); series = [{ d: s, c: '#f5c542' }, { d: sma(s, 3).map((v) => v ?? 50), c: '#4aa8ff' }]; fixed = [0, 100]; label = 'StochRSI(14,14,3,3)'; }
    else if (sub === 'TRIX') { const t = ema(ema(ema(closes, 12), 12), 12), tr = t.map((v, i) => (i ? ((v - t[i - 1]) / t[i - 1]) * 100 : 0)); series = [{ d: tr, c: '#f5c542' }, { d: sma(tr, 9).map((v) => v ?? 0), c: '#4aa8ff' }]; label = 'TRIX(12,9)'; }
    else if (sub === 'OBV') { let o = 0; const ob = all.map((c, i) => (o += i ? (c.c > all[i - 1].c ? c.v : c.c < all[i - 1].c ? -c.v : 0) : 0)); series = [{ d: ob, c: '#f5c542' }, { d: sma(ob, 30).map((v) => v ?? ob[0]), c: '#4aa8ff' }]; label = 'OBV'; }
    else if (sub === 'WR') { const w = all.map((c, i) => { const s = all.slice(Math.max(0, i - 13), i + 1), hh = Math.max(...s.map((x) => x.h)), ll = Math.min(...s.map((x) => x.l)); return hh === ll ? -50 : ((hh - c.c) / (hh - ll)) * -100; }); series = [{ d: w, c: '#f5c542' }]; fixed = [-100, 0]; label = 'WR(14)'; }
    let hi = -Infinity, lo = Infinity;
    if (bars) { bars.slice(start, end).forEach((b) => { hi = Math.max(hi, b.v); lo = Math.min(lo, b.sig ? b.v : 0); }); }
    series.forEach((s) => s.d.slice(start, end).forEach((v) => { if (v != null && isFinite(v)) { hi = Math.max(hi, v); lo = Math.min(lo, v); } }));
    if (fixed) [lo, hi] = fixed; if (hi === lo) hi = lo + 1; const pad = (hi - lo) * 0.1; hi += pad; if (!fixed) lo -= pad * (bars && !bars.some?.((b) => b.sig) ? 0 : 1);
    const Y = (v) => y0 + 14 + (1 - (v - lo) / (hi - lo)) * (h - 20);
    if (bars) bars.slice(start, end).forEach((b, i) => { g.fillStyle = b.up ? UP : DN; g.globalAlpha = 0.85; const z = bars.some((q) => q.sig) ? Y(0) : Y(0); const y = Y(b.v); g.fillRect(X(i) - Math.max(1, cw * 0.55) / 2, Math.min(y, z), Math.max(1, cw * 0.55), Math.max(1, Math.abs(z - y))); g.globalAlpha = 1; });
    series.forEach((s) => { g.strokeStyle = s.c; g.lineWidth = 1.1; g.beginPath(); let st = false; s.d.slice(start, end).forEach((v, i) => { if (v == null || !isFinite(v)) return; const x = X(i), y = Y(v); if (!st) { g.moveTo(x, y); st = true; } else g.lineTo(x, y); }); g.stroke(); });
    g.fillStyle = TX; g.font = '10px system-ui'; g.textAlign = 'left'; g.fillText(label, 4, y0 + 10);
    g.textAlign = 'right'; g.fillText(fixed ? String(fixed[1]) : sub === 'VOL' ? usd(hi) : '', W - 4, y0 + 12);
  }
}
export { fmtPrice };
