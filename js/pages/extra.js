// extra.js — Share card, Price alerts, Cooking (launch your own simulated token)
import { S, M, save, on, buy, change, priceUsd, launchToken, PLATFORMS, equitySol, totalPnlSol, positions, pnlSol, posValueSol, short, GRAD_CAP } from '../core.js';
import { $, h, ico, esc, toast, sheet, toggle, bindToggles, usd, price, pct, sol, num, copy, empty } from '../ui.js';
import { openDeposit } from './feed.js';

// ======================================================================
// Share card (canvas) — token card & PnL portfolio card, PNG download
// ======================================================================
let logoImg;
const loadLogo = () => new Promise((res) => {
  if (logoImg) return res(logoImg);
  const i = new Image(); i.onload = () => res((logoImg = i)); i.onerror = () => res(null); i.src = 'assets/logo.svg';
});
const rr = (c, x, y, w, h2, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h2, r); c.arcTo(x + w, y + h2, x, y + h2, r); c.arcTo(x, y + h2, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };

async function drawCard(cv, d) {
  const W = 360, H = 520, k = 2; cv.width = W * k; cv.height = H * k; const c = cv.getContext('2d'); c.scale(k, k);
  const logo = await loadLogo();
  const g = c.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#0b0714'); g.addColorStop(1, '#050308');
  c.fillStyle = g; rr(c, 0, 0, W, H, 22); c.fill();
  const rg = c.createRadialGradient(W * 0.8, H * 0.32, 10, W * 0.8, H * 0.32, 230); rg.addColorStop(0, d.up ? 'rgba(124,58,237,.38)' : 'rgba(255,90,130,.3)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = rg; c.fillRect(0, 0, W, H);
  // header
  if (logo) { c.imageSmoothingEnabled = false; c.drawImage(logo, 20, 18, 34, 34); }
  c.fillStyle = '#e9e1ff'; c.font = '700 15px system-ui,sans-serif'; c.textBaseline = 'middle'; c.fillText('GMGN Clone', 62, 35);
  c.fillStyle = '#8c8e95'; c.font = '11px system-ui,sans-serif'; c.textAlign = 'right'; c.fillText('SIMULASI • dana virtual', W - 20, 35); c.textAlign = 'left';
  // sparkline
  if (d.spark && d.spark.length > 2) {
    const mn = Math.min(...d.spark), mx = Math.max(...d.spark), x0 = 20, x1 = W - 20, y0 = 78, y1 = 150; c.beginPath();
    d.spark.forEach((v, i) => { const x = x0 + ((x1 - x0) * i) / (d.spark.length - 1), y = y1 - ((v - mn) / (mx - mn || 1)) * (y1 - y0); i ? c.lineTo(x, y) : c.moveTo(x, y); });
    c.strokeStyle = d.up ? '#4be37f' : '#ff5a82'; c.lineWidth = 1.6; c.stroke();
  }
  // title
  c.font = '34px system-ui,sans-serif'; c.fillText(d.emoji || '🪙', 20, 196);
  c.fillStyle = '#fff'; c.font = '700 20px system-ui,sans-serif'; c.fillText(d.title, 66, 188);
  c.fillStyle = '#8c8e95'; c.font = '12px system-ui,sans-serif'; c.fillText(d.sub, 66, 208);
  // label + big pill
  c.fillStyle = '#9aa0a8'; c.font = '12px system-ui,sans-serif'; c.fillText(d.label, 20, 246);
  c.font = '800 34px system-ui,sans-serif'; const tw = c.measureText(d.big).width + 28;
  c.fillStyle = d.up ? '#b8ff6a' : '#ff5a82'; rr(c, 20, 258, tw, 56, 14); c.fill();
  c.fillStyle = '#0a0a0a'; c.textBaseline = 'middle'; c.fillText(d.big, 34, 287);
  c.fillStyle = d.up ? '#4be37f' : '#ff5a82'; c.font = '600 15px system-ui,sans-serif'; c.fillText(d.small, 20, 340);
  // stats
  c.fillStyle = '#8c8e95'; c.font = '12px system-ui,sans-serif';
  d.rows.forEach(([a, b], i) => { c.textAlign = 'left'; c.fillStyle = '#8c8e95'; c.fillText(a, 20, 374 + i * 22); c.textAlign = 'right'; c.fillStyle = '#fff'; c.font = '600 13px system-ui,sans-serif'; c.fillText(b, W - 20, 374 + i * 22); c.font = '12px system-ui,sans-serif'; });
  c.textAlign = 'left';
  // footer
  c.fillStyle = 'rgba(255,255,255,.06)'; rr(c, 16, H - 56, W - 32, 40, 12); c.fill();
  c.fillStyle = '#c9b8ff'; c.font = '600 12px system-ui,sans-serif'; c.fillText(d.footer, 28, H - 36);
  
}

function tokenCardData(t, hide) {
  const ch = change(t, t.ticks.length), up = ch >= 0;
  return {
    up, emoji: t.emoji, title: t.sym, sub: t.name, label: 'Perubahan sejak dibuat', big: pct(ch, 2).replace('.00', ''), small: `Harga ${price(priceUsd(t))}`,
    spark: t.ticks.slice(-120).map((x) => x.p),
    rows: [['Market Cap', usd(t.mc)], ['Volume', usd(t.volUsd)], ['Holder', num(t.holders, 0)], [hide ? 'Dompet' : 'Dompet', hide ? '••••••••' : short((S.wallets[0] || {}).addr || '----------')]],
    footer: 'Kode undangan: ' + (S.refCode || (S.refCode = 'SIM' + Math.random().toString(36).slice(2, 7).toUpperCase())),
  };
}
function pnlCardData(mode, hide) {
  const pn = totalPnlSol(), eq = equitySol(), up = pn >= 0; const ps = positions().filter((p) => p.buys > 0);
  if (mode === 'top') {
    const best = ps.slice().sort((a, b) => pnlSol(b) - pnlSol(a))[0];
    if (best) { const p = pnlSol(best), r = best.invested ? (p / best.invested) * 100 : 0; return { up: p >= 0, emoji: best.emoji, title: best.sym, sub: 'Top Trade', label: 'Profit terbesar', big: pct(r, 1), small: `${p >= 0 ? '+' : ''}${sol(p, 3)} SOL (${usd(p * M.solUsd)})`, spark: null, rows: [['Diinvestasikan', sol(best.invested, 3) + ' SOL'], ['Dijual', sol(best.sold, 3) + ' SOL'], ['Nilai sekarang', sol(posValueSol(best), 3) + ' SOL'], ['Dompet', hide ? '••••••••' : short((S.wallets[0] || {}).addr || '-')]], footer: 'Top trade simulasi' }; }
  }
  const wins = ps.filter((p) => pnlSol(p) > 0).length;
  return {
    up, emoji: '🧑‍🚀', title: (S.profile && S.profile.display) || 'Trader', sub: 'Portfolio', label: 'Total PnL', big: (up ? '+' : '') + usd(pn * M.solUsd), small: `${up ? '+' : ''}${sol(pn, 3)} SOL`,
    spark: S.trades.length > 2 ? S.trades.slice(0, 40).reverse().map((x, i, a) => a.slice(0, i + 1).reduce((s, y) => s + (y.side === 'sell' ? y.sol : -y.sol), 0)) : null,
    rows: [['Total aset', usd(eq * M.solUsd)], ['Transaksi', String(S.trades.length)], ['Win rate', ps.length ? ((wins / ps.length) * 100).toFixed(0) + '%' : '-'], ['Dompet', hide ? '••••••••' : short((S.wallets[0] || {}).addr || '-')]],
    footer: 'Portfolio simulasi',
  };
}

export function openShare({ token = null, kind = 'token' } = {}) {
  let hide = false, mode = 'pnl';
  const s = sheet({
    title: 'Bagikan', tall: true,
    body: `${token ? '' : '<div class="seg2" id="sg"><button data-m="pnl" class="on">Portfolio</button><button data-m="top">Top Trade</button></div>'}<div class="share-wrap"><canvas id="shc" class="share-cv"></canvas></div>
      <label class="hidew"><input type="checkbox" id="hw"> Sembunyikan dompet</label>
      <div class="share-acts"><button data-a="x"><span>𝕏</span>X</button><button data-a="wa"><span>${ico('chat', 22)}</span>WhatsApp</button><button data-a="link"><span>${ico('link', 22)}</span>Salin tautan</button><button data-a="dl"><span>${ico('arrowdown', 22)}</span>Unduh</button><button data-a="more"><span>${ico('more', 22)}</span>Lainnya</button></div>`,
  });
  const cv = $('#shc', s.el); let busy = 0;
  const draw = async () => { const my = ++busy; const d = token ? tokenCardData(token, hide) : pnlCardData(mode, hide); await drawCard(cv, d); if (my !== busy) return; };
  draw();
  $('#hw', s.el).onchange = (e) => { hide = e.target.checked; draw(); };
  const sg = $('#sg', s.el); if (sg) sg.onclick = (e) => { const b = e.target.closest('button[data-m]'); if (!b) return; mode = b.dataset.m; sg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); draw(); };
  const text = token ? `${token.sym} ${pct(change(token, token.ticks.length), 1)} — simulasi trading memecoin` : 'Hasil trading simulasi saya';
  s.qa('[data-a]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.a;
    if (a === 'x') window.open('https://twitter.com/intent/tweet?text=' + encodeURIComponent(text + ' ' + location.href), '_blank', 'noopener');
    else if (a === 'wa') window.open('https://wa.me/?text=' + encodeURIComponent(text + ' ' + location.href), '_blank', 'noopener');
    else if (a === 'link') copy(location.href);
    else if (a === 'dl') cv.toBlob((bl) => { if (!bl) return toast('Gagal membuat gambar', 'err'); const u = URL.createObjectURL(bl), l = document.createElement('a'); l.href = u; l.download = (token ? token.sym : 'portfolio') + '-share.png'; l.click(); setTimeout(() => URL.revokeObjectURL(u), 2000); toast('Gambar tersimpan', 'ok'); });
    else if (navigator.share) navigator.share({ title: 'GMGN Clone', text, url: location.href }).catch(() => {}); else copy(text);
  }));
  return s;
}

// ======================================================================
// Price alerts — rules, repeat, list, evaluated every tick
// ======================================================================
const RULES = [['pu', 'Harga naik ke'], ['pd', 'Harga turun ke'], ['mu', 'Market cap naik ke'], ['md', 'Market cap turun ke']];
export const parseVal = (v) => { const m = String(v).trim().toUpperCase().replace(/[$,\s]/g, '').match(/^([\d.]+)([KMB]?)$/); if (!m) return NaN; return parseFloat(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1); };
const metric = (t, rule) => (rule[0] === 'm' ? t.mc : priceUsd(t));
const fmtVal = (rule, v) => (rule[0] === 'm' ? usd(v) : price(v));
export const alertsOf = (tid) => (S.alerts || []).filter((a) => !tid || a.tid === tid);

export function openAlert(t, onChange) {
  S.alerts ||= []; let rule = 'mu', rep = false;
  const s = sheet({
    title: 'Alert Harga', tall: true,
    body: `<div class="al-tk"><b>${esc(t.emoji || '')} ${esc(t.sym)}</b><span>${price(priceUsd(t))} · MC ${usd(t.mc)}</span></div>
    <div class="chips al-rules">${RULES.map(([k, l]) => `<button class="chip ${k === rule ? 'on' : ''}" data-r="${k}">${l}</button>`).join('')}</div>
    <div class="al-in"><span id="alrl"></span><input id="alv" inputmode="decimal" placeholder="mis. 50K / 0.00005" autocomplete="off"></div>
    <div class="al-q" id="alq"></div>
    <div class="al-rep"><span>Ulangi alert</span>${toggle(false, 'id="alr"')}</div>
    <button class="btn white wide" id="alc">Buat alert</button>
    <div class="sec">Alert saat ini</div><div id="all"></div>`,
  });
  const inp = $('#alv', s.el), lab = $('#alrl', s.el);
  const quick = () => { const up = rule[1] === 'u', base = metric(t, rule); $('#alq', s.el).innerHTML = (up ? [20, 50, 100, 200] : [10, 20, 30, 50]).map((p) => `<button data-p="${up ? p : -p}">${up ? '+' : '-'}${p}%</button>`).join(''); lab.textContent = RULES.find((r) => r[0] === rule)[1]; inp.placeholder = rule[0] === 'm' ? usd(base) : price(base); };
  const list = () => { const a = alertsOf(t.id); $('#all', s.el).innerHTML = a.length ? a.map((x) => `<div class="al-row"><span><b>${RULES.find((r) => r[0] === x.rule)[1]}</b> ${fmtVal(x.rule, x.value)}${x.repeat ? ' · ulang' : ''}${x.done ? ' · tercapai' : ''}</span><button data-d="${x.id}" aria-label="Hapus">${ico('trash', 16)}</button></div>`).join('') : empty('Tidak ada data'); };
  quick(); list();
  s.el.addEventListener('click', (e) => {
    const r = e.target.closest('[data-r]'); if (r) { rule = r.dataset.r; s.qa('[data-r]').forEach((x) => x.classList.toggle('on', x === r)); quick(); return; }
    const q = e.target.closest('[data-p]'); if (q) { const v = metric(t, rule) * (1 + +q.dataset.p / 100); inp.value = rule[0] === 'm' ? String(Math.round(v)) : v.toPrecision(4); return; }
    const d = e.target.closest('[data-d]'); if (d) { S.alerts = S.alerts.filter((x) => x.id !== d.dataset.d); save(); list(); onChange && onChange(); }
  });
  bindToggles(s.el, (b, v) => { if (b.id === 'alr') rep = v; });
  $('#alc', s.el).onclick = () => {
    const v = parseVal(inp.value); if (!(v > 0)) return toast('Masukkan nilai yang valid', 'err');
    const cur = metric(t, rule), up = rule[1] === 'u';
    if (up && v <= cur) return toast('Nilai harus di atas posisi saat ini', 'err'); if (!up && v >= cur) return toast('Nilai harus di bawah posisi saat ini', 'err');
    S.alerts.push({ id: Math.random().toString(36).slice(2, 9), tid: t.id, sym: t.sym, rule, value: v, repeat: rep, done: false, armed: true }); save(); inp.value = ''; list(); toast('Alert dibuat', 'ok'); onChange && onChange();
  };
  return s;
}

export function startAlerts() {
  on('tick', () => {
    if (!S.alerts || !S.alerts.length) return; let dirty = false;
    for (const a of S.alerts) {
      const t = M.tokens.get(a.tid); if (!t || a.done) continue; const m = metric(t, a.rule), up = a.rule[1] === 'u', hit = up ? m >= a.value : m <= a.value;
      if (!hit) { if (!a.armed) { a.armed = true; dirty = true; } continue; }
      if (!a.armed) continue;
      toast(`Alert ${a.sym}: ${RULES.find((r) => r[0] === a.rule)[1]} ${fmtVal(a.rule, a.value)}`, 'ok'); dirty = true;
      if (a.repeat) a.armed = false; else a.done = true;
    }
    if (dirty) save();
  });
}

// ======================================================================
// Cooking — launch your own (simulated) token
// ======================================================================
const EMOJIS = ['🐸', '🦊', '🐱', '🚀', '👑', '🔥', '🍜', '🦄', '💎', '🐶', '🌙', '👾'];
export const COOK_FEE = 0.02;
export function cook() {
  const plats = PLATFORMS.slice(0, 12);
  const st = { name: '', sym: '', desc: '', emoji: EMOJIS[0], plat: plats[0], dev: 0.1 };
  const el = h(`<div class="page"><div class="top"><button class="iconbtn l" id="bk" aria-label="Kembali">${ico('back', 22)}</button><h1>Cooking</h1><span class="r"><button class="iconbtn" id="rs" aria-label="Reset">${ico('refresh', 18)}</button></span></div>
  <div class="scroll" id="sc" style="padding:4px 14px 110px">
    <div class="cook-hero"><span class="cook-em" id="cem">${st.emoji}</span><div><b>Luncurkan token simulasi</b><small>Token milikmu muncul di Parit &amp; bisa diperdagangkan. Dana virtual.</small></div></div>
    <label class="lbl">Nama koin <i id="cn">0/32</i></label><div class="field"><input id="nm" maxlength="32" placeholder="beri nama koinmu" autocomplete="off"></div>
    <label class="lbl">Ticker <i id="ct">0/10</i></label><div class="field"><input id="tk" maxlength="10" placeholder="mis. FROGGY" autocomplete="off" style="text-transform:uppercase"></div>
    <label class="lbl">Ikon</label><div class="cook-em-row" id="ems">${EMOJIS.map((e) => `<button data-e="${e}" class="${e === st.emoji ? 'on' : ''}">${e}</button>`).join('')}</div>
    <label class="lbl">Deskripsi <i id="cd">0/150</i></label><div class="field" style="height:auto;padding:10px 12px"><textarea id="ds" maxlength="150" rows="2" placeholder="ceritakan narasi koinmu" style="flex:1;background:none;border:0;outline:0;color:inherit;resize:none;font:inherit"></textarea></div>
    <label class="lbl">Platform</label><div class="chips cook-plat" id="pl">${plats.map((p) => `<button class="chip ${p === st.plat ? 'on' : ''}" data-pl="${p}">${esc(p)}</button>`).join('')}</div>
    <label class="lbl">Beli dev (SOL)</label><div class="field"><input id="dv" inputmode="decimal" value="0.1"><span class="mut">SOL</span></div>
    <div class="cook-q" id="dq">${[0, 0.1, 0.3, 0.5, 1, 2].map((v) => `<button data-v="${v}">${v || 'Tanpa'}</button>`).join('')}</div>
    <div class="cook-sum" id="sum"></div>
  </div>
  <div class="cook-bar"><button class="btn lime wide" id="go">Cooking on <span id="gp"></span></button></div></div>`);
  const upd = () => {
    const dv = Math.max(0, parseFloat($('#dv', el).value) || 0); st.dev = dv; $('#gp', el).textContent = st.plat; $('#cem', el).textContent = st.emoji;
    $('#cn', el).textContent = st.name.length + '/32'; $('#ct', el).textContent = st.sym.length + '/10'; $('#cd', el).textContent = st.desc.length + '/150';
    $('#sum', el).innerHTML = `<div><span>Biaya pembuatan</span><b>${COOK_FEE} SOL</b></div><div><span>Beli dev</span><b>${sol(dv, 3) || 0} SOL</b></div><div><span>Saldo</span><b class="${S.sol < COOK_FEE + dv ? 'dn' : ''}">${sol(S.sol, 4)} SOL</b></div><div><span>Bonding curve</span><b>sampai ${usd(GRAD_CAP)}</b></div>`;
  };
  $('#bk', el).onclick = () => { history.length > 1 ? history.back() : (location.hash = '#/parit'); };
  $('#nm', el).oninput = (e) => { st.name = e.target.value; upd(); }; $('#tk', el).oninput = (e) => { st.sym = e.target.value.toUpperCase().replace(/[^A-Z0-9$]/g, ''); e.target.value = st.sym; upd(); }; $('#ds', el).oninput = (e) => { st.desc = e.target.value; upd(); }; $('#dv', el).oninput = upd;
  $('#ems', el).onclick = (e) => { const b = e.target.closest('[data-e]'); if (!b) return; st.emoji = b.dataset.e; el.querySelectorAll('#ems button').forEach((x) => x.classList.toggle('on', x === b)); upd(); };
  $('#pl', el).onclick = (e) => { const b = e.target.closest('[data-pl]'); if (!b) return; st.plat = b.dataset.pl; el.querySelectorAll('#pl .chip').forEach((x) => x.classList.toggle('on', x === b)); upd(); };
  $('#dq', el).onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; $('#dv', el).value = b.dataset.v; upd(); };
  $('#rs', el).onclick = () => { ['nm', 'tk', 'ds'].forEach((i) => ($('#' + i, el).value = '')); st.name = st.sym = st.desc = ''; $('#dv', el).value = '0.1'; upd(); };
  $('#go', el).onclick = () => {
    if (st.name.trim().length < 2) return toast('Nama koin minimal 2 karakter', 'err');
    if (st.sym.length < 2) return toast('Ticker minimal 2 karakter', 'err');
    const need = COOK_FEE + st.dev + 0.002; if (S.sol < need) { toast('Saldo SOL tidak cukup', 'err'); return openDeposit(upd); }
    S.sol -= COOK_FEE; const t = launchToken({ sym: st.sym, name: st.name.trim(), emoji: st.emoji, platform: st.plat, desc: st.desc });
    if (st.dev > 0) { const r = buy(t, st.dev, { force: true }); if (!r.ok) toast(r.err, 'err'); }
    (S.created ||= []).unshift({ id: t.id, sym: t.sym, at: Date.now() }); save();
    toast(`${t.sym} diluncurkan di ${st.plat}`, 'ok'); location.hash = '#/token/' + t.id;
  };
  upd(); return { el };
}
