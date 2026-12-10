// feed.js — Temukan, Parit (Trenches), Lacak, Trader
import { S, M, FEE_PCT, tokenById, save, on, tokensByStage, stageOf, progress, liqUsd, ageSec, change, buy, rnd, rint, pick, rb58, short, PLATFORMS, HANDLES, QUOTES, fakeTraders, priceUsd, holdings } from '../core.js';
import { W, loadWatch, watchTokens, importPending, importLocal, dismissImport, localSummary } from '../watchlist.js';
import { manageGroupsSheet } from './watch-ui.js';
import { getPref, setPref, loadPrefs, P } from '../prefs.js';
import { AGES, AGE_SEC, SORTS, nsOk, emptyFilter } from '../prefs-spec.js';
import { $, $$, h, ico, usd, num, pct, price, amt, ageStr, cls, avatar, chainDot, sheet, pickSheet, confirmSheet, tabs, toast, toggle, bindToggles, empty, flash, esc, copy } from '../ui.js';

export const goToken = (id) => { location.hash = '#/token/' + id; };
const CHAINS = [['SOL', 'Solana'], ['BSC', 'BSC'], ['HOOD', 'Robinhood'], ['BASE', 'Base'], ['HYPE', 'HyperEVM'], ['ETH', 'Ethereum'], ['XLAYER', 'X Layer'], ['ARB', 'Arbitrum'], ['STABLE', 'Stable'], ['ARC', 'Arc'], ['MEGA', 'MegaETH'], ['MONAD', 'Monad']];

export function openDeposit(after) {
  const s = sheet({
    title: 'Saldo Simulasi', body: `<p class="mut" style="margin:0 0 12px;font-size:13px;line-height:1.5">Akun Anda otomatis menerima <b>${S.startingBalance || 1000} USDC</b> simulasi satu kali saat mendaftar. Tidak ada setoran, klaim, atau top-up tambahan. Saldo disimpan di server dan tidak bisa diubah dari aplikasi.</p>
    <div class="stat"><span>Saldo tersedia</span><b>${S.usdc.toFixed(2)} USDC</b></div>`,
    foot: '<button class="btn lime wide go">Mengerti</button>',
  });
  s.q('.go').onclick = () => { s.close(); after && after(); };
}

// ---------------- shared token pieces ----------------
const BD = ['#ff6a3d', '#ff4d4d', '#ff8a3d', '#3ddc84'];
const bdOf = (t) => (progress(t) >= 100 ? '#4aa8ff' : BD[t.hue % BD.length]);
const circ = (n, extra = '') => `<span class="cic ${extra}">${ico(n, 12)}</span>`;
function icsRow(t) {
  return `<span class="ics">${circ('pin', 'b')}${t.social.web ? circ('globe') : ''}${circ('menu', 'p')}${circ('search')}</span>`;
}
function tcardHtml(t) {
  return `<div class="tcard" data-id="${t.id}">
  <div class="tav" style="--bd:${bdOf(t)}">${avatar(t, 62, 'sq')}<i class="cb">${chainDot()}</i></div>
  <div class="tm">
    <div class="r1"><span class="sy">${esc(t.sym.length > 8 ? t.sym.slice(0, 8) : t.sym)}<small>${esc(t.name)}</small></span><span class="mcv">MC <b class="f-mc"></b></span></div>
    <div class="r2"><span class="age f-age"></span>${icsRow(t)}<span class="vv">V <b class="f-v"></b></span></div>
    <div class="r3"><span>${ico('user', 13)}<span class="f-h"></span></span><span>${ico('trash2', 13)}${t.kol}</span><span>${ico('bag', 13)}${t.buys % 4}/${(t.sells % 5) + 1}</span><span>${ico('eye', 13)}<span class="f-views"></span></span><span class="fx">F ≡ <b class="f-f">${(0.0004 * t.holders + 0.001).toFixed(4)}</b></span><span class="txx">TX <u class="f-tx"></u></span></div>
  </div>
  <div class="r4 f-tags"></div>
  <button class="qbuy" data-q aria-label="Beli cepat">${ico('bolt', 14)}<span>${S.settings.quick}</span></button></div>`;
}
function tagsHtml(t) {
  const g = (v) => (v > 20 ? 'r' : v > 8 ? 'o' : 'g');
  return `<span class="tg2 ${g(t.pct10 / 2.5)}">${ico('user', 13)}${t.pct10.toFixed(0)}%</span><span class="tg2 ${g(t.devPct)}">${ico('star', 13)}${t.devPct.toFixed(0)}%</span><span class="tg2 ${g(t.sniper)}">${ico('fire', 13)}${t.sniper.toFixed(0)}%</span><span class="tg2 ${g(t.bundler / 2)}">${ico('menu', 13)}${t.bundler.toFixed(0)}%</span><span class="taxv">Tax ${t.tax}%</span>`;
}
function patchCard(el, t) {
  const q = (s) => $(s, el), mc = q('.f-mc'); const prev = +mc.dataset.v || 0;
  mc.textContent = usd(t.mc); if (prev && prev !== t.mc) flash(mc, t.mc - prev); mc.dataset.v = t.mc;
  q('.f-v').textContent = usd(t.volUsd); q('.f-h').textContent = t.holders; q('.f-views').textContent = t.views; q('.f-tx').textContent = num(t.txs, 0);
  q('.f-age').textContent = ageStr(ageSec(t)); q('.tav').style.setProperty('--bd', bdOf(t));
  q('.f-tags').innerHTML = tagsHtml(t);
}
function syncList(box, list, mk, patch) {
  const want = list.map((t) => t.id), have = new Map($$('[data-id]', box).map((e) => [e.dataset.id, e]));
  have.forEach((e, id) => { if (!want.includes(id)) e.remove(); });
  let prev = null;
  list.forEach((t) => {
    let e = have.get(t.id);
    if (!e) { e = h(mk(t)); if (box.dataset.ready) e.classList.add('enter'); patch(e, t); }
    const nxt = prev ? prev.nextElementSibling : box.firstElementChild; if (e !== nxt) box.insertBefore(e, nxt);
    prev = e; if (have.has(t.id)) patch(e, t);
  });
  box.dataset.ready = '1';
}

// ---------------- Temukan ----------------
export function discover() {
  const el = h('<div class="page"><div class="search"><button class="iconbtn" aria-label="Pengaturan" data-go="#/settings">' + ico('gear', 22) + '</button><label class="box">' + ico('search', 16) + '<input id="q" placeholder="🔥 Cari token / CA / nama" autocomplete="off"></label></div><div class="scroll pad-nav" id="sc"></div></div>');
  const sc = $('#sc', el); let tab = 'fav', wg = '';
  let D = getPref('discover'); // salinan terkini; diperbarui pada setiap draw
  const sortSheet = () => {
    const sh = sheet({ title: 'Urutkan', body: `<div class="radios">${SORTS.map(([k, l]) => `<button class="radio ${k === D.sort ? 'on' : ''}" data-sort="${k}"><span>${esc(l)}</span><i></i></button>`).join('')}</div><label class="lbl" style="margin-top:12px">Arah</label><div class="radios">${[['desc', 'High to Low'], ['asc', 'Low to High']].map(([k, l]) => `<button class="radio ${k === D.dir ? 'on' : ''}" data-dir="${k}"><span>${l}</span><i></i></button>`).join('')}</div>`, foot: '<button class="btn ghost wide close">Tutup</button>' });
    sh.qa('[data-sort]').forEach((b) => (b.onclick = () => { setPref('discover', { sort: b.dataset.sort }).catch((er) => toast(er.message, 'err')); sh.qa('[data-sort]').forEach((x) => x.classList.toggle('on', x === b)); }));
    sh.qa('[data-dir]').forEach((b) => (b.onclick = () => { setPref('discover', { dir: b.dataset.dir }).catch((er) => toast(er.message, 'err')); sh.qa('[data-dir]').forEach((x) => x.classList.toggle('on', x === b)); }));
    sh.q('.close').onclick = sh.close;
  };
  const hot = () => [...M.tokens.values()].sort((a, b) => b.views * 5 + b.txs - (a.views * 5 + a.txs));
  const body = h('<div></div>');
  const heroBox = h('<div></div>');
  const renderHero = () => {
    heroBox.innerHTML = S.trades.length ? '' : `<div class="hero"><div class="vault"></div><h2>Saldo Awal Siap</h2><p>${S.usdc.toFixed(2)} USDC simulasi sudah ada di akun Anda. Mulai trading sekarang.</p><button class="btn lime wide" data-dep>Lihat Saldo</button></div>
    <div class="insight"><div><b>GMGN Insights Delivered!</b><span>View Today's Alpha!</span></div>${ico('doc', 26)}</div>`;
    const d = $('[data-dep]', heroBox); if (d) d.onclick = () => openDeposit(() => { renderHero(); });
  };
  renderHero();
  const tb = tabs([{ k: 'fav', l: 'Favorit' }, { k: 'hot', l: 'Pencarian Terpanas' }, { k: 'trend', l: 'Tren' }], tab, { onChange: (k) => { tab = k; draw(); } });
  tb.style.paddingTop = '12px';
  sc.append(heroBox, tb, body);
  const row = (t, k, win = 3600) => {
    const c5 = change(t, 300), c1 = change(t, win);
    return `<div class="trow ${k === 'hot' ? 'hot' : ''}" data-id="${t.id}" style="--c:hsl(${t.hue} 80% 60%)">${avatar(t, 46)}<div><div class="nm">${esc(t.sym)}<small>${ageStr(ageSec(t))}</small></div><div class="sub">${k === 'trend' ? `<span>${ico('user', 11)} ${t.holders}</span><span>${ico('eye', 11)} ${t.views}</span>` : `<span class="warn">🔥 ${t.views}</span>`}</div></div>
    <div class="col"><b>${usd(t.volUsd)}</b><small>${num(t.txs, 0)}</small></div><div class="col"><b>${usd(t.mc)}</b><small class="${cls(k === 'trend' ? c5 : c1)}">${pct(k === 'trend' ? c5 : c1, 1)}</small></div></div>`;
  };
  const draw = () => {
    D = getPref('discover');
    body.innerHTML = '';
    if (tab === 'fav') {
      const chips = W.mode === 'server' || W.mode === 'local' ? `<button class="chip ${wg ? '' : 'on'}" data-wg="">Semua</button>${W.groups.map((g) => `<button class="chip ${wg === g.id ? 'on' : ''}" data-wg="${g.id}">${esc(g.name)}</button>`).join('')}<button class="iconbtn" data-wmanage aria-label="Kelola grup">${ico('gear', 16)}</button>` : '';
      body.append(h(`<div class="tb" style="padding-top:12px"><button class="pill" data-sel="chain">${chainDot()} ▾</button>${chips}<span class="sp"></span></div>`));
      if (W.mode === 'local') body.append(h('<div class="mut" style="padding:4px 14px;font-size:12px">Watchlist disimpan di perangkat ini (server belum mendukung watchlist).</div>'));
      if (importPending()) { const n = localSummary().items; body.append(h(`<div class="opbox" style="margin:6px 14px"><small>Ada ${n} item watchlist tersimpan di perangkat ini. Impor ke akun? Data akun tidak akan dihapus atau ditimpa.</small><div class="row2" style="margin-top:8px"><button class="btn white sm" data-wimp>Impor</button><button class="btn ghost sm" data-wskip>Abaikan</button></div></div>`)); }
      body.append(h(`<div class="tb"><button class="pill" data-sel="age">${D.age} ▾</button><button class="pill" data-sel="sort">${D.dir === 'desc' ? '↓' : '↑'} Pengurutan ${esc(SORTS.find(([k]) => k === D.sort)[1])} ▾</button><span class="sp"></span><button class="iconbtn" data-sel="filter">${ico('filter', 18)}</button></div>`));
      const all = watchTokens(wg).map((w) => ({ t: tokenById(w.id), remark: w.remark, at: w.at })).filter((x) => x.t);
      const favs = arrangeWatch(all, D);
      const hidden = all.length - favs.length;
      body.append(h(`<div class="rowh"><span>Usia / Liq</span><span>Vol / Transaksi</span><span>MC / ${D.age}%</span></div>`));
      if (P.notice) body.append(h(`<div class="mut" style="padding:2px 14px;font-size:11.5px">${esc(P.notice)}</div>`));
      body.append(h(`<div class="list" id="favl">${favs.length ? favs.map((x) => row(x.t, 'fav', AGE_SEC[D.age]) + (x.remark ? `<div class="mut" style="padding:0 14px 6px 70px;font-size:11.5px">📝 ${esc(x.remark)}</div>` : '')).join('') : W.mode === 'error' ? `<div style="padding:18px;text-align:center"><small class="mut">Watchlist gagal dimuat.</small><br><button class="btn ghost sm" data-wretry>Coba lagi</button></div>` : W.mode === 'unknown' ? empty('Memuat watchlist…') : hidden ? empty(`${hidden} token disembunyikan oleh penyaring`) : empty('Belum ada token — ketuk ★ di halaman token')}</div>`));
    } else if (tab === 'hot') {
      body.append(h('<div class="rowh" style="padding-top:12px"><span>Usia / Popularitas</span><span>1h Vol / Transaksi</span><span>MC / 1h%</span></div>'));
      body.append(h(`<div class="list">${hot().slice(0, 14).map((t) => row(t, 'hot')).join('')}</div>`));
    } else {
      body.append(h(`<div class="tb" style="padding-top:12px"><button class="pill">${chainDot()} ▾</button><button class="pill">5m ▾</button><button class="pill">↓ Pengurutan Hot ▾</button><span class="sp"></span><button class="iconbtn">${ico('filter', 18)}</button></div>`));
      body.append(h('<div class="rowh"><span>Usia / Pemegang / Viewing</span><span>Vol / Transaksi</span><span>MC / 5m%</span></div>'));
      body.append(h(`<div class="list">${[...M.tokens.values()].sort((a, b) => Math.abs(change(b, 300)) - Math.abs(change(a, 300))).slice(0, 14).map((t) => row(t, 'trend')).join('')}</div>`));
    }
  };
  draw();
  el.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]'); if (go) return (location.hash = go.dataset.go);
    const r = e.target.closest('.trow'); if (r) return goToken(r.dataset.id);
    const wgb = e.target.closest('[data-wg]'); if (wgb) { wg = wgb.dataset.wg; return draw(); }
    if (e.target.closest('[data-wmanage]')) return manageGroupsSheet(() => { if (wg && !W.groups.some((g) => g.id === wg)) wg = ''; draw(); });
    if (e.target.closest('[data-wretry]')) return loadWatch(true);
    if (e.target.closest('[data-wskip]')) return dismissImport();
    if (e.target.closest('[data-wimp]')) return importLocal().then((r) => toast(`Diimpor: ${r.added} item (dilewati ${r.skipped})`, 'ok'), (er) => toast(er.message, 'err'));
    const s = e.target.closest('[data-sel]'); if (!s) return;
    if (s.dataset.sel === 'age') pickSheet({ title: 'Usia', value: D.age, options: AGES.map((v) => ({ v, l: v })), onPick: (v) => setPref('discover', { age: v }).catch((er) => toast(er.message, 'err')), closeLabel: '' });
    if (s.dataset.sel === 'sort') sortSheet();
    if (s.dataset.sel === 'chain') chainSheet();
    if (s.dataset.sel === 'filter') filterSheet(null, 'discover');
  });
  // search
  $('#q', el).addEventListener('input', (e) => {
    const v = e.target.value.trim().toLowerCase();
    if (!v) { sc.innerHTML = ''; sc.append(heroBox, tb, body); return; }
    const res = [...M.tokens.values()].filter((t) => t.sym.toLowerCase().includes(v) || t.name.toLowerCase().includes(v) || t.ca.toLowerCase().includes(v));
    sc.innerHTML = `<div class="list" style="padding-top:8px">${res.length ? res.map((t) => row(t, 'hot')).join('') : empty('Token tidak ditemukan')}</div>`;
  });
  const off0 = on('tick', (n) => { if (n % 3 === 0 && !document.activeElement?.matches?.('#q')) { if (tab !== 'fav') draw(); } });
  const redrawFav = () => { if (tab === 'fav' && !$('#q', el).value.trim()) draw(); };
  const offW = on('watch', redrawFav), offP = on('prefs', redrawFav);
  loadWatch(); loadPrefs();
  return { el, destroy: () => { off0(); offW(); offP(); } };
}

function chainSheet(multi = true) {
  const sel = new Set([S.settings.chain]);
  const s = sheet({
    title: 'Pilih Rantai', right: '<button class="mut" id="all">Atur Ulang</button>',
    body: `<div class="grid4">${CHAINS.map(([k, n]) => `<button class="chainpick ${sel.has(k) ? 'on' : ''}" data-k="${k}">${chainDot(k)}<span>${k}</span></button>`).join('')}</div><p class="mut" style="font-size:12px;margin:12px 0 0">Simulasi ini hanya mensimulasikan pasar Solana.</p>`,
    foot: '<div class="row2"><button class="btn ghost c">Batal</button><button class="btn white o">Konfirmasi</button></div>',
  });
  s.qa('.chainpick').forEach((b) => (b.onclick = () => { b.classList.toggle('on'); }));
  s.q('.c').onclick = s.close; s.q('.o').onclick = () => { toast('Rantai Solana aktif (simulasi)'); s.close(); };
}

export const FILTERS = [
  ['mc', 'Kapitalisasi pasar ($)', 'K', 1000, 'mc'], ['liq', 'Pool likuiditas', 'K', 1000, 'liq'], ['holders', 'Jumlah Pemegang', '', 1, 'holders'], ['txs', 'Jumlah transaksi', 'Txs', 1, 'txs'],
  ['vol', 'Vol', 'K', 1000, 'vol'], ['pct10', 'Persentase 10 pemegang teratas', '%', 1, 'pct10'], ['dev', 'Persentase kepemilikan pengembang', '%', 1, 'dev'], ['sniper', 'Rasio kepemilikan sniper', '%', 1, 'sniper'],
  ['bundler', 'Bundler', '%', 1, 'bundler'], ['age', 'Waktu pembuatan', 'm', 1, 'age'],
];
const valOf = (t, k) => ({ mc: t.mc, liq: liqUsd(t), holders: t.holders, txs: t.txs, vol: t.volUsd, pct10: t.pct10, dev: t.devPct, sniper: t.sniper, bundler: t.bundler, age: ageSec(t) / 60 }[k]);
export const getFilters = (ns = 'trenches') => ({ ...emptyFilter(), ...getPref(ns).filter });
export function passes(t, f = getFilters('trenches')) {
  if (f.platforms.length && !f.platforms.includes(t.platform)) return false;
  for (const [k, , , mult] of FILTERS) { const r = f.ranges[k]; if (!r) continue; const v = valOf(t, k); if (r.min != null && v < r.min * mult) return false; if (r.max != null && v > r.max * mult) return false; }
  if (f.flags.includes('x') && !t.social.x) return false; if (f.flags.includes('tg') && !t.social.tg) return false; if (f.flags.includes('web') && !t.social.web) return false;
  if (f.flags.includes('rug') && t.rug) return false;
  return true;
}
// Urut + saring daftar watchlist. Semua nilai berasal dari model deterministik (market.js) dan jam server; tanpa acak.
const SORT_VAL = {
  saved: (x) => x.at, created: (x) => x.t.created, liq: (x) => liqUsd(x.t), price: (x) => priceUsd(x.t),
  vol: (x) => x.t.volUsd, txs: (x) => x.t.txs, mc: (x) => x.t.mc,
};
export function arrangeWatch(items, D) {
  const f = { ...emptyFilter(), ...D.filter };
  const out = items.filter((x) => passes(x.t, f));
  const val = D.sort === 'pct' ? (x) => change(x.t, AGE_SEC[D.age]) : SORT_VAL[D.sort];
  const sign = D.dir === 'asc' ? 1 : -1;
  return out.sort((a, b) => sign * (val(a) - val(b)) || (a.t.id < b.t.id ? -1 : 1)); // urutan stabil (tie-break id)
}
export function filterSheet(onApply, ns = 'trenches') {
  const f = JSON.parse(JSON.stringify(getFilters(ns))); let tab = 'Landasan';
  const s = sheet({ title: 'Pilih&nbsp;&nbsp;<span style="color:var(--tx3);font-weight:400">Penyaring</span>', right: '<button id="rs">Atur Ulang</button>', tall: true, body: '<div id="fb"></div>', foot: '<div class="row2"><button class="btn ghost c">Batal</button><button class="btn white o">Konfirmasi</button></div>' });
  const draw = () => {
    const b = s.q('#fb'); b.innerHTML = `<div class="chips" style="padding:0 0 12px">${['Landasan', 'Penyaringan Dasar', 'Media Sosial'].map((x) => `<button class="chip ${x === tab ? 'on' : ''}" data-t="${x}">${x}</button>`).join('')}</div>`;
    if (tab === 'Landasan') b.insertAdjacentHTML('beforeend', `<label class="lbl">Pilih Platform</label><div class="grid3">${PLATFORMS.map((p) => `<button class="opt ${f.platforms.includes(p) ? 'on' : ''}" data-p="${p}">${p}</button>`).join('')}</div>`);
    else if (tab === 'Media Sosial') b.insertAdjacentHTML('beforeend', `<div class="grid2">${[['x', 'Twitter'], ['tg', 'Telegram'], ['web', 'Situs web'], ['rug', 'Sembunyikan token rug-risk']].map(([k, l]) => `<div class="chk ${f.flags.includes(k) ? 'on' : ''}" data-f="${k}"><i>${ico('check', 12)}</i>${l}</div>`).join('')}</div>`);
    else b.insertAdjacentHTML('beforeend', FILTERS.map(([k, l, u]) => { const r = f.ranges[k] || {}; return `<label class="lbl">${l}</label><div class="range"><div class="field"><input data-r="${k}" data-e="min" type="number" placeholder="Min" value="${r.min ?? ''}"><em>${u}</em></div>-<div class="field"><input data-r="${k}" data-e="max" type="number" placeholder="Max" value="${r.max ?? ''}"><em>${u}</em></div></div>`; }).join(''));
  };
  draw();
  s.el.addEventListener('click', (e) => {
    const t = e.target.closest('[data-t]'); if (t) { tab = t.dataset.t; draw(); }
    const p = e.target.closest('[data-p]'); if (p) { const i = f.platforms.indexOf(p.dataset.p); i < 0 ? f.platforms.push(p.dataset.p) : f.platforms.splice(i, 1); p.classList.toggle('on'); }
    const c = e.target.closest('[data-f]'); if (c) { const i = f.flags.indexOf(c.dataset.f); i < 0 ? f.flags.push(c.dataset.f) : f.flags.splice(i, 1); c.classList.toggle('on'); }
  });
  s.el.addEventListener('input', (e) => { const i = e.target.closest('[data-r]'); if (!i) return; const r = (f.ranges[i.dataset.r] ||= {}); r[i.dataset.e] = i.value === '' ? null : +i.value; });
  s.q('#rs').onclick = () => { f.platforms = []; f.ranges = {}; f.flags = []; draw(); };
  s.q('.c').onclick = s.close;
  s.q('.o').onclick = async () => {
    if (!nsOk(ns, { filter: f })) return toast('Rentang penyaring tidak valid (nilai ≥ 0 dan Min ≤ Max)', 'err');
    try { await setPref(ns, { filter: f }); } catch (er) { return toast(er.message, 'err'); }
    onApply && onApply(); s.close(); toast('Penyaring diterapkan');
  };
}

// ---------------- Parit / Trenches ----------------
export function trenches() {
  const el = h(`<div class="page"><div class="top" style="padding-bottom:0"><div style="flex:1" id="tt"></div><button class="iconbtn" id="srch">${ico('search', 20)}</button><button class="pill" id="chn">${chainDot()} ▾</button></div>
  <div class="tb"><button class="iconbtn" aria-label="Tata letak">${ico('menu', 18)}</button><button class="pill" id="qa"><span class="bolt">${ico('bolt', 13)}</span><span id="qv">${S.settings.quick}</span> ≡</button><button class="pill" id="pre">${S.settings.preset} <span class="up">●</span> ▾</button><span class="sp"></span><button class="iconbtn" id="ps">${ico('pause', 18)}</button><button class="iconbtn" id="mu">${ico('bell', 18)}</button><button class="iconbtn" id="fl">${ico('filter', 18)}</button></div>
  <div class="scroll pad-nav" id="lst"></div><button class="floatball" id="fb" aria-label="Posisi">${ico('wallet', 22)}<b id="fbn">0</b></button></div>`);
  let tab = S.settings.trenchTab || 'new', paused = false; const lst = $('#lst', el);
  const tt = tabs([{ k: 'new', l: 'Kreasi Baru' }, { k: 'soon', l: 'Sedang Selesai' }, { k: 'done', l: 'Selesai' }], tab, { onChange: (k) => { tab = k; S.settings.trenchTab = k; save(); lst.innerHTML = ''; lst.dataset.ready = ''; draw(); } });
  $('#tt', el).append(tt); tt.style.padding = '0'; tt.style.gap = '16px';
  const draw = () => { if (paused) return; const flt = getFilters('trenches'); const list = tokensByStage(tab).filter((t) => passes(t, flt)).slice(0, 40); syncList(lst, list, tcardHtml, patchCard); if (!list.length) { if (!$('.empty', lst)) lst.innerHTML = empty('Tidak ada token yang cocok dengan penyaring'); } else $('.empty', lst)?.remove(); $('#fbn', el).textContent = holdings().length; $('#fb', el).style.display = S.settings.floatBall ? '' : 'none'; };
  draw();
  lst.addEventListener('click', (e) => {
    const c = e.target.closest('.tcard'); if (!c) return; const t = M.tokens.get(c.dataset.id); if (!t) return;
    if (e.target.closest('[data-q]')) {
      const b = e.target.closest('[data-q]'); b.disabled = true;
      buy(t, S.settings.quick).then((r) => { b.disabled = false; quickDone(b, t, r); });
      return;
    }
    goToken(t.id);
  });
  $('#ps', el).onclick = (e) => { paused = !paused; e.currentTarget.style.color = paused ? 'var(--warn)' : ''; toast(paused ? 'Pembaruan dijeda' : 'Pembaruan dilanjutkan'); };
  $('#mu', el).onclick = (e) => { toast('Notifikasi suara dimatikan'); e.currentTarget.style.opacity = 0.5; };
  $('#fl', el).onclick = () => filterSheet(() => { lst.innerHTML = ''; lst.dataset.ready = ''; draw(); });
  $('#chn', el).onclick = () => chainSheet(); $('#srch', el).onclick = () => (location.hash = '#/temukan');
  $('#fb', el).onclick = () => (location.hash = '#/you');
  $('#qa', el).onclick = () => { const o = S.settings.buyAmts; pickSheet({ title: 'Jumlah Beli Cepat', value: String(S.settings.quick), options: o.map((v) => ({ v: String(v), l: v + ' USDC' })), onPick: (v) => { S.settings.quick = +v; save(); $('#qv', el).textContent = v; lst.innerHTML = ''; lst.dataset.ready = ''; draw(); }, closeLabel: 'Tutup' }); };
  $('#pre', el).onclick = () => presetSheet(() => { $('#pre', el).innerHTML = `${S.settings.preset} <span class="up">●</span> ▾`; });
  const offT = on('tick', draw), offS = on('spawn', () => {}), offP = on('portfolio', draw);
  // draggable float ball
  const fb = $('#fb', el); let d = null; fb.addEventListener('pointerdown', (e) => { d = { x: e.clientX, y: e.clientY, l: fb.offsetLeft, t: fb.offsetTop, m: false }; fb.setPointerCapture(e.pointerId); });
  fb.addEventListener('pointermove', (e) => { if (!d) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if (Math.abs(dx) + Math.abs(dy) > 6) d.m = true; if (d.m) { fb.style.left = d.l + dx + 'px'; fb.style.top = d.t + dy + 'px'; fb.style.right = 'auto'; fb.style.bottom = 'auto'; } });
  fb.addEventListener('pointerup', () => { const m = d && d.m; d = null; if (m) fb.dataset.moved = '1'; }); fb.addEventListener('click', (e) => { if (fb.dataset.moved) { e.stopImmediatePropagation(); fb.dataset.moved = ''; } }, true);
  return { el, destroy() { offT(); offS(); offP(); } };
}

export function presetSheet(done) {
  const P = S.settings.presets;
  const card = (k) => { const p = P[k], act = S.settings.preset === k; return `<button class="radio ${act ? 'on' : ''}" data-v="${k}" style="flex-direction:row;align-items:flex-start"><span><b>${k}</b> <small style="display:inline;color:var(--up)">${p.tpsl ? '●TP/SL Telah Disetel' : '(TP/SL Tidak Diatur)'}</small><small style="margin-top:6px">Beli: ${p.slipAuto ? 'Otomatis' : p.slip + '%'} · Fee ${FEE_PCT()}%</small><small>Jual: ${S.settings.sellPresets[k].slipAuto ? 'Otomatis' : S.settings.sellPresets[k].slip + '%'} · Fee ${FEE_PCT()}%</small></span><i></i></button>`; };
  const s = sheet({ title: 'Pilihan Cepat', right: `<button data-set>${ico('gear', 14)} Pengaturan</button>`, body: `<div class="radios">${['P1', 'P2', 'P3'].map(card).join('')}</div>` });
  s.qa('.radio').forEach((b) => (b.onclick = () => { S.settings.preset = b.dataset.v; save(); s.qa('.radio').forEach((x) => x.classList.toggle('on', x === b)); done && done(); setTimeout(s.close, 160); }));
  s.q('[data-set]').onclick = () => { s.close(); location.hash = '#/settings/quick'; };
}

// ---------------- Lacak ----------------
export function track() {
  const el = h(`<div class="page"><div class="top" style="padding-bottom:0"><div style="flex:1;min-width:0" id="tt"></div><button class="iconbtn">${ico('search', 20)}</button></div><div class="scroll pad-nav" id="sc"></div></div>`);
  let tab = 'call'; const sc = $('#sc', el);
  const tt = tabs([{ k: 'call', l: 'Callouts' }, { k: 'friends', l: 'Friends Feed' }, { k: 'wallet', l: 'Pelacak Dompet' }, { k: 'x', l: 'Pantau X' }, { k: 'sig', l: 'Sinyal' }], tab, { onChange: (k) => { tab = k; draw(); } });
  tt.style.padding = '0'; $('#tt', el).append(tt);
  const callouts = [...Array(8)].map(() => ({ who: pick(HANDLES), q: pick(QUOTES), tid: null, at: Date.now() - rint(10, 900) * 1000, entry: 0 }));
  const attach = () => { const arr = [...M.tokens.values()]; callouts.forEach((c) => { if (!c.tid || !M.tokens.has(c.tid)) { const t = pick(arr); c.tid = t.id; c.entry = t.mc * rnd(0.4, 1.1); } }); };
  const callHtml = () => { attach(); return callouts.map((c) => { const t = M.tokens.get(c.tid); const g = (t.mc / c.entry - 1) * 100; return `<div class="cal" data-id="${t.id}" style="border-left-color:hsl(${t.hue} 70% 55%)"><div class="hd">${avatar({ hue: c.who.length * 29, emoji: c.who[0].toUpperCase() }, 28, 'round')}<b>${c.who}</b><small>${ageStr((Date.now() - c.at) / 1000)} sebelum</small></div><div>${esc(c.q)}</div><div class="box">${avatar(t, 38)}<div class="grow"><b>${esc(t.sym)}</b> <small style="display:inline">${ageStr(ageSec(t))}</small><small>MC ${usd(c.entry)}</small></div><div style="text-align:right"><small>Posisi</small><b>${usd(t.mc)}</b></div><div style="text-align:right"><small>PnL</small><b class="${cls(g)}">${pct(g, 1)}</b></div></div></div>`; }).join(''); };
  const draw = () => {
    sc.innerHTML = '';
    if (tab === 'call') { sc.append(h(`<div class="tb" style="padding-top:12px"><button class="pill" id="rt">${chainDot()} +12 ▾</button><span class="sp"></span><button class="iconbtn">${ico('pin', 18)}</button><button class="iconbtn" id="cf">${ico('filter', 18)}</button></div>`), h(`<div class="feed" id="cl">${callHtml()}</div>`)); $('#cf', sc).onclick = () => calloutFilter(); $('#rt', sc).onclick = () => chainSheet(); }
    else if (tab === 'friends') sc.append(h(`<div class="tb" style="padding-top:12px"><button class="pill">${chainDot()} ▾</button><span class="sp"></span><button class="iconbtn">${ico('filter', 18)}</button></div>`), h(empty()));
    else if (tab === 'wallet') {
      sc.append(h(`<div class="chips" style="padding-top:12px"><button class="chip on">Activity</button><button class="chip">Signal</button></div>`), h(`<div class="tb" style="padding-top:10px"><button class="pill">${chainDot()} ▾</button><button class="pill"><span class="bolt">${ico('bolt', 12)}</span> ${S.settings.quick}</button><button class="pill">${S.settings.preset} ▾</button><span class="sp"></span><button class="iconbtn">${ico('filter', 18)}</button></div>`));
      const w = S.watch; sc.append(h(w.length ? `<div class="list">${w.map((a) => `<div class="sigrow">${avatar({ hue: a.length * 13, emoji: '👛' }, 40, 'round')}<div style="flex:1"><b>${short(a)}</b><small class="mut" style="display:block">Dilacak</small></div><button class="btn ghost sm" data-rm="${a}">Hapus</button></div>`).join('')}</div>` : empty()), h('<div style="padding:10px 14px"><button class="btn white wide" id="aw">Tambahkan dompet</button></div>'));
      $('#aw', sc).onclick = () => { S.watch.push(rb58(44)); save(); draw(); toast('Dompet ditambahkan ke Pelacak', 'ok'); };
      $$('[data-rm]', sc).forEach((b) => (b.onclick = () => { S.watch = S.watch.filter((x) => x !== b.dataset.rm); save(); draw(); }));
    } else if (tab === 'x') xTab();
    else sc.append(h(`<div class="tb" style="padding-top:12px"><button class="pill">24h ▾</button><button class="pill">${S.settings.quick}</button><span class="sp"></span><button class="iconbtn">${ico('filter', 18)}</button></div>`), h(empty()));
  };
  const xTab = () => {
    const KOL = [['Donald J. Trump', 'politics', '41.9K'], ['Binance Blog', 'binance_square', '8.41K'], ['CZ', 'binance_square', '38.75K'], ['Yi He', 'binance_square', '29.19K'], ['Binance Wallet', 'binance_square', '15.92K'], ['币安广场', 'binance_square', '13.05K']];
    sc.append(h(`<div class="chips" style="padding-top:12px"><button class="chip on">Langganan Teratas</button><button class="chip">Saya</button></div>`), h('<div style="padding:12px 14px"><div class="field">' + ico('search', 16) + '<input placeholder="Cari handle"></div></div>'), h(`<div class="list">${KOL.map(([n, s, f], i) => `<div class="sigrow">${avatar({ hue: i * 55, emoji: n[0] }, 40, 'round')}<div style="flex:1"><b>${esc(n)}</b><small class="mut" style="display:block">${s}</small></div><span style="width:70px;text-align:right">${f}</span><button class="iconbtn" data-fol="${i}" style="background:var(--s2)">${S.following.includes('k' + i) ? ico('check', 16) : ico('plus', 16)}</button></div>`).join('')}</div>`));
    $$('[data-fol]', sc).forEach((b) => (b.onclick = () => { const k = 'k' + b.dataset.fol; const i = S.following.indexOf(k); i < 0 ? S.following.push(k) : S.following.splice(i, 1); save(); b.innerHTML = S.following.includes(k) ? ico('check', 16) : ico('plus', 16); toast(i < 0 ? 'Ditambahkan ke Pantau X' : 'Dihapus'); }));
  };
  draw();
  sc.addEventListener('click', (e) => { const c = e.target.closest('.cal'); if (c) goToken(c.dataset.id); });
  const off = on('tick', (n) => { if (tab === 'call' && n % 2 === 0) { const l = $('#cl', sc); if (l) l.innerHTML = callHtml(); } });
  return { el, destroy: off };
}
function calloutFilter() {
  const s = sheet({ title: 'Filter Callout', right: '<button>Atur Ulang</button>', body: `<label class="lbl">Jenis Callout</label><div class="chips" style="padding:0"><button class="opt on" style="padding:0 12px">Hanya Manifesto</button><button class="opt" style="padding:0 12px">Hanya KOL</button><button class="opt on" style="padding:0 12px">Hanya Token Aman</button></div><label class="lbl">Kepemilikan Caller</label><div class="field"><input value="100"><em>USD</em></div>`, foot: '<div class="row2"><button class="btn ghost c">Batal</button><button class="btn white o">Terapkan</button></div>' });
  s.qa('.opt').forEach((b) => (b.onclick = () => b.classList.toggle('on'))); s.q('.c').onclick = s.close; s.q('.o').onclick = () => { s.close(); toast('Filter diterapkan'); };
}

// ---------------- Trader ----------------
let TRADERS = null;
export function trader() {
  TRADERS ||= fakeTraders(24);
  const el = h(`<div class="page"><div class="top" style="padding-bottom:0"><div style="flex:1" id="tt"></div><button class="iconbtn">${ico('search', 20)}</button></div><div class="scroll pad-nav" id="sc"></div></div>`);
  let tab = 'rank', per = '7d'; const sc = $('#sc', el);
  const tt = tabs([{ k: 'rank', l: 'Peringkat' }, { k: 'copy', l: 'CopyTrade' }, { k: 'follow', l: 'Ikuti' }, { k: 'note', l: 'Catatan' }], tab, { onChange: (k) => { tab = k; draw(); } }); tt.style.padding = '0'; $('#tt', el).append(tt);
  const draw = () => {
    sc.innerHTML = '';
    if (tab === 'rank') {
      sc.append(h(`<div class="chips" style="padding-top:12px">${['1d', '7d', '30d'].map((p) => `<button class="chip ${p === per ? 'on' : ''}" data-p="${p}">${p}</button>`).join('')}</div>`), h('<div class="rowh" style="padding-top:12px"><span>Trader</span><span>PnL / ROI</span><span>Win rate</span></div>'),
        h(`<div class="list">${TRADERS.map((t, i) => { const f = per === '1d' ? 0.3 : per === '30d' ? 3 : 1; return `<div class="hrow" data-t="${i}">${avatar({ hue: t.hue, emoji: t.name[0].toUpperCase() }, 42, 'round')}<div class="grow"><b>${t.name}</b><small>${short(t.addr)} · ${num(t.followers, 0)} pengikut</small></div><div class="rt"><b class="up">+${(t.pnl7 * f).toFixed(1)} USDC</b><small>${t.roi.toFixed(0)}%</small></div><div class="rt" style="width:54px"><b>${t.win.toFixed(0)}%</b></div></div>`; }).join('')}</div>`));
      $$('[data-p]', sc).forEach((b) => (b.onclick = () => { per = b.dataset.p; draw(); }));
      $$('[data-t]', sc).forEach((b) => (b.onclick = () => copySheet(TRADERS[+b.dataset.t])));
    } else if (tab === 'copy') {
      const f = S.copies || (S.copies = []);
      sc.append(h(`<div style="padding:12px 14px"><button class="btn white wide" id="nw">${ico('plus', 16)} Buat CopyTrade</button></div>`), h(f.length ? `<div class="list">${f.map((c, i) => `<div class="hrow">${avatar({ hue: c.hue, emoji: c.name[0].toUpperCase() }, 42, 'round')}<div class="grow"><b>${c.name}</b><small>${c.amt} USDC per salinan · ${c.n} transaksi</small></div><button class="btn ghost sm" data-d="${i}">Hentikan</button></div>`).join('')}</div>` : empty('Belum ada CopyTrade aktif')));
      $('#nw', sc).onclick = () => copySheet(TRADERS[rint(0, 5)]);
      $$('[data-d]', sc).forEach((b) => (b.onclick = () => { S.copies.splice(+b.dataset.d, 1); save(); draw(); toast('CopyTrade dihentikan'); }));
    } else sc.append(h(empty()));
  };
  draw(); return { el };
}
function copySheet(tr) {
  const s = sheet({
    title: `CopyTrade · ${tr.name}`, tall: true, right: '<span>Tutorial</span>',
    body: `<div class="hrow" style="padding:0 0 10px">${avatar({ hue: tr.hue, emoji: tr.name[0].toUpperCase() }, 44, 'round')}<div class="grow"><b>${tr.name}</b><small>${short(tr.addr)}</small></div><div class="rt"><b class="up">+${tr.pnl7.toFixed(1)} SOL</b><small>7d PnL</small></div></div>
    <label class="lbl">Jumlah salinan per transaksi</label><div class="field"><input id="ca" type="number" value="0.05" step="any"><em>USDC</em></div>
    <label class="lbl">Metode Jual</label><div class="chk on" data-c><i>${ico('check', 12)}</i>Jual Otomatis (ikuti trader)</div><div class="chk" data-c><i>${ico('check', 12)}</i>TP/SL</div><div class="chk" data-c><i>${ico('check', 12)}</i>Jangan beli tambahan</div>
    <div class="alert">Saldo kurang dari jumlah salinan? Setor dana simulasi terlebih dahulu.</div>`,
    foot: '<button class="btn white wide go">Salin</button>',
  });
  s.qa('[data-c]').forEach((c) => (c.onclick = () => c.classList.toggle('on')));
  s.q('.go').onclick = () => { const amt = +s.q('#ca').value; if (!(amt > 0)) return toast('Masukkan jumlah valid', 'err'); (S.copies ||= []).push({ name: tr.name, hue: tr.hue, amt, n: 0 }); save(); toast(`Meniru ${tr.name} — ${amt} USDC / transaksi`, 'ok'); s.close(); };
}
function quickDone(b, t, r) {
  if (r.ok) { b.classList.add('done'); b.innerHTML = ico('check', 14) + 'Dibeli'; setTimeout(() => { b.classList.remove('done'); b.innerHTML = ico('bolt', 13) + `<span>${S.settings.quick}</span>`; }, 1200); toast(`Beli ${t.sym}: ${S.settings.quick} USDC @ ${usd(t.mc)}`, 'ok'); }
  else toast(r.err, 'err');
}

export function startCopyBots() {
  return; // CopyTrade otomatis dinonaktifkan: tidak ada sumber trader nyata di simulasi ini.
  setInterval(() => {
    (S.copies || []).forEach((c) => { if (Math.random() < 0.12) { const arr = tokensByStage(pick(['new', 'soon'])); const t = pick(arr); if (!t) return; const r = buy(t, c.amt); if (r.ok) { c.n++; save(); toast(`CopyTrade ${c.name}: beli ${t.sym} ${c.amt} SOL`, 'ok'); } } });
  }, 5000);
}
