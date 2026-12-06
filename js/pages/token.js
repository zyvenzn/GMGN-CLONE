// token.js — token detail: chart, indicators, trading panel, info sheets
import { S, M, save, on, toggleFav, candles, buy, sell, addOrder, cancelOrder, liqUsd, ageSec, change, priceUsd, short, fakeHolders, fakeTrades, fakeTraders, posValueSol, pnlSol, curPreset, curSellPreset, feesOf, rb58, rnd } from '../core.js';
import { Chart, OVERLAYS, SUBS } from '../chart.js';
import { $, $$, h, ico, usd, num, pct, price, sol, ageStr, cls, avatar, sheet, pickSheet, tabs, toast, empty, flash, esc, copy, withPending, rollNumber, toggle, bindToggles } from '../ui.js';
import { back } from '../main.js';
import { openDeposit } from './feed.js';

const INTERVALS = { '1s': 1, '3s': 3, '5s': 5, '15s': 15, '30s': 30, '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1H': 3600, '4H': 14400, '12H': 43200, '1D': 86400 };

export function page({ id }) {
  const t = M.tokens.get(id);
  if (!t) return { el: h(`<div class="page"><div class="top"><button class="iconbtn l" id="bk">${ico('back', 22)}</button><h1>Token</h1><span class="r"></span></div>${empty('Token tidak ditemukan (sesi simulasi baru)')}</div>`) };
  const chainMini = '<span class="chain" style="margin:0 2px 0 6px">≡</span><span class="chain" style="background:#ff7a1a">●</span>';
  const el = h(`<div class="page">
    <div class="tk-h"><button class="iconbtn" id="bk" aria-label="Kembali">${ico('back', 22)}</button>${avatar(t, 38)}
      <div class="t"><div><b>${esc(t.sym)}</b>${chainMini}<small>${esc(t.name)}</small></div><div><span id="age" class="ag"></span><span>${ico('user', 11)} <span id="hold"></span></span><button id="ca" style="color:var(--tx2)">${short(t.ca)} ${ico('copy', 11)}</button></div></div>
      <button class="iconbtn" id="fav" aria-label="Favorit">${ico('star', 20)}</button><button class="iconbtn" id="bell" aria-label="Alert">${ico('bell', 20)}</button><button class="iconbtn" id="sh" aria-label="Bagikan">${ico('share', 20)}</button></div>
    <div class="scroll" id="sc">
      <div id="warn"></div>
      <div class="mcrow"><div><div class="lb">MC ⇆</div><div class="px"><span id="mc"></span><small id="chg"></small></div></div>
        <div><div class="badges"><button id="info2" class="bpill"><span class="o">${ico('pin', 12)}</span><span class="w">${ico('warn', 12)}</span>${ico('globe', 12)}${ico('search', 12)}${ico('menu', 12)}</button><button id="info" class="shield">${ico('check', 12)}${ico('check', 12)}${ico('check', 12)}${ico('check', 12)}</button></div><div class="lb ath">ATH <b id="ath"></b> ⇆</div><i class="athbar"><b id="athb"></b></i></div></div>
      <div class="infos"><div><small>Informasi Kolam</small><b id="i-liq"></b></div><div><small>Total biaya</small><b id="i-fee"></b></div><div><small>Total Tax</small><b id="i-tax"></b></div><div><small>10 Teratas</small><b class="up" id="i-top"></b></div></div>
      <div class="cbar" id="tf"></div>
      <div class="chart"><canvas id="cv"></canvas><div class="skl" id="skl"></div></div>
      <div class="ind" id="ind"></div>
      <div id="pos"></div>
      <div class="mini-tabs" id="mt"></div>
      <div id="tc" style="min-height:160px"></div>
      <div style="height:12px"></div>
    </div>
    <div class="tpanel" id="tp"></div></div>`);
  $('#bk', el).onclick = () => back('#/parit');
  const st = S.settings; let collapsed = false, manual = false; let interval = st.interval || '1s', sub = st.sub || 'VOL', ov = [...(st.indicators || ['EMA'])], tab = 'holders', mode = 'instan';
  const ch = new Chart($('#cv', el));
  let marks = () => S.trades.filter((x) => x.tid === t.id).map((x) => ({ t: Math.floor(x.at / 1000), side: x.side }));

  // header actions
  const favOn = () => S.favs.includes(t.id);
  const paintFav = () => { $('#fav', el).style.color = favOn() ? 'var(--warn)' : ''; $('#fav svg', el).style.fill = favOn() ? 'currentColor' : 'none'; };
  $('#fav', el).onclick = () => { const on = toggleFav(t); paintFav(); toast(on ? 'Ditambahkan ke Favorit' : 'Dihapus dari Favorit'); };
  $('#bell', el).onclick = (e) => { const b = e.currentTarget; b.dataset.on = b.dataset.on ? '' : '1'; b.style.color = b.dataset.on ? 'var(--acc)' : ''; toast(b.dataset.on ? 'Alert harga aktif' : 'Alert dimatikan'); };
  $('#sh', el).onclick = () => copy(location.href); $('#ca', el).onclick = () => copy(t.ca);
  $('#info', el).onclick = () => infoSheet(t); $('#info2', el).onclick = () => infoSheet(t);

  // timeframe + indicators
  const drawTf = () => {
    $('#tf', el).innerHTML = ['1s', '30s', '1m', '1H'].map((k) => `<button data-i="${k}" class="${interval === k ? 'on' : ''}">${k}</button>`).join('') + `<button data-more class="${!['1s', '30s', '1m', '1H'].includes(interval) ? 'on' : ''}">${!['1s', '30s', '1m', '1H'].includes(interval) ? interval : 'Lebih'} ▾</button><span class="sp"></span><button id="trd" aria-label="Transaksi saya">${ico('pin', 16)}</button><button id="cfg" aria-label="Pengaturan chart">${ico('gear', 16)}</button>`;
  };
  const drawInd = () => {
    $('#ind', el).innerHTML = OVERLAYS.map((k) => `<button data-o="${k}" class="${ov.includes(k) ? 'on' : ''}">${k}</button>`).join('') + '<span class="div"></span>' + SUBS.map((k) => `<button data-s="${k}" class="${sub === k ? 'on' : ''}">${k}</button>`).join('');
  };
  const redraw = () => ch.set(candles(t, INTERVALS[interval]), { overlays: ov, sub }, marks(), t.ath);
  drawTf(); drawInd();
  el.addEventListener('click', (e) => {
    const i = e.target.closest('[data-i]'); if (i) { interval = i.dataset.i; st.interval = interval; save(); ch.view.off = 0; drawTf(); redraw(); return; }
    if (e.target.closest('[data-more]')) return pickInterval();
    if (e.target.closest('#trd')) return toast('Penanda B/S di chart menunjukkan transaksi Anda');
    if (e.target.closest('#cfg')) return (location.hash = '#/settings/chart');
    const o = e.target.closest('[data-o]'); if (o) { const k = o.dataset.o; ov.includes(k) ? ov.splice(ov.indexOf(k), 1) : ov.push(k); st.indicators = ov; save(); drawInd(); redraw(); return; }
    const s = e.target.closest('[data-s]'); if (s) { sub = sub === s.dataset.s ? 'none' : s.dataset.s; st.sub = sub; save(); drawInd(); redraw(); }
  });
  function pickInterval() {
    const s = sheet({ title: 'Lebih', body: `<div class="grid4" style="padding-bottom:12px">${Object.keys(INTERVALS).map((k) => `<button class="opt ${k === interval ? 'on' : ''}" data-k="${k}" style="border-radius:999px">${k}</button>`).join('')}</div>`, foot: '<button class="btn ghost wide">Ubah default</button>' });
    s.qa('[data-k]').forEach((b) => (b.onclick = () => { interval = b.dataset.k; st.interval = interval; save(); ch.view.off = 0; drawTf(); redraw(); s.close(); }));
    s.q('.sheet-f button').onclick = () => { st.interval = interval; save(); toast('Interval default disimpan'); s.close(); };
  }

  // lower tabs
  const mt = tabs([{ k: 'holders', l: 'Pemegang' }, { k: 'act', l: 'Aktivitas' }, { k: 'traders', l: 'Trader' }, { k: 'orders', l: 'Pesanan' }, { k: 'mine', l: 'Kepemilikan' }, { k: 'dev', l: 'Dev Token' }, { k: 'liq', l: 'Liq' }, { k: 'pool', l: 'Informasi Kolam' }], tab, { cls: 'sm', onChange: (k) => { tab = k; drawTab(); } });
  $('#mt', el).append(mt); mt.style.padding = '0';
  let holders = fakeHolders(t, 20), traders = fakeTraders(12), feedT = fakeTrades(t, 22);
  const drawTab = () => {
    const c = $('#tc', el);
    if (tab === 'holders') c.innerHTML = `<table class="tbl"><tr><th>Alamat</th><th>%</th><th>Jumlah</th><th>PnL</th></tr>${holders.map((x) => `<tr><td>${short(x.addr, 4, 4)} ${x.tag ? `<span class="tag b">${x.tag}</span>` : ''}</td><td>${x.pct.toFixed(2)}%</td><td>${num(x.amt, 1)}</td><td class="${cls(x.pnl)}">${pct(x.pnl, 0)}</td></tr>`).join('')}</table>`;
    else if (tab === 'act') { drawAct(c); }
    else if (tab === 'traders') c.innerHTML = `<table class="tbl"><tr><th>Trader</th><th>Beli</th><th>Jual</th><th>PnL</th></tr>${traders.map((x) => `<tr><td>${x.name}</td><td>${usd(x.vol * 0.4)}</td><td>${usd(x.vol * 0.25)}</td><td class="up">+${usd(x.pnl7 * 40)}</td></tr>`).join('')}</table>`;
    else if (tab === 'orders') { const o = S.orders.filter((x) => x.tid === t.id); c.innerHTML = o.length ? `<div class="list">${o.map((x) => `<div class="hrow"><div class="grow"><b class="${x.side === 'buy' ? 'up' : 'dn'}">${x.side === 'buy' ? 'Beli' : 'Jual'} ${x.side === 'buy' ? x.amount + ' SOL' : x.amount + '%'}</b><small>Saat MC ${x.cond} ${usd(x.mc)}</small></div><button class="btn ghost sm" data-co="${x.id}">Batalkan</button></div>`).join('')}</div>` : empty('Belum ada pesanan limit'); $$('[data-co]', c).forEach((b) => (b.onclick = () => { cancelOrder(b.dataset.co); drawTab(); toast('Order dibatalkan'); })); }
    else if (tab === 'mine') { const p = S.positions[t.id]; c.innerHTML = p && p.qty > 0 ? `<div style="padding:14px"><div class="stat"><span>Saldo token</span><b>${num(p.qty, 2)} ${t.sym}</b></div><div class="stat"><span>Nilai</span><b>${sol(posValueSol(p), 4)} SOL (${usd(posValueSol(p) * M.solUsd)})</b></div><div class="stat"><span>Total diinvestasikan</span><b>${sol(p.invested, 4)} SOL</b></div><div class="stat"><span>Terjual</span><b>${sol(p.sold, 4)} SOL</b></div><div class="stat"><span>PnL</span><b class="${cls(pnlSol(p))}">${pnlSol(p) >= 0 ? '+' : ''}${sol(pnlSol(p), 4)} SOL</b></div><div class="stat"><span>Rata-rata MC beli</span><b>${usd(p.avgMc)}</b></div>${p.tpsl ? `<div class="stat"><span>TP/SL aktif</span><b>${p.tpsl.map((r) => `${r.at > 0 ? '+' : ''}${r.at}% → ${r.sell}%${r.done ? ' ✓' : ''}`).join(' · ')}</b></div>` : ''}</div>` : empty('Anda belum memiliki token ini'); }
    else if (tab === 'dev') c.innerHTML = `<div style="padding:14px"><div class="stat"><span>Dompet Dev</span><b>${short(t.dev)}</b></div><div class="stat"><span>Kepemilikan Dev</span><b>${t.devPct.toFixed(2)}%</b></div><div class="stat"><span>Dev belum menjual</span><b class="up">Ya</b></div><div class="stat"><span>Token dibuat Dev</span><b>${1 + (t.holders % 7)}</b></div><div class="stat"><span>Migrasi Dev</span><b>${t.holders % 3}</b></div></div>`;
    else if (tab === 'liq') c.innerHTML = `<div style="padding:14px"><div class="kvg"><div><small>Semua Pool</small>${usd(liqUsd(t))}</div><div><small>Jumlah Pool</small>1</div><div><small>Pelacak LP</small>${t.holders % 5}</div><div><small>Terkunci</small>${t.mc > 69000 ? '100%' : 'Kurva'}</div></div><div class="alert">Likuiditas berasal dari kurva bonding (simulasi). Harga bergerak sesuai arus beli/jual.</div></div>`;
    else c.innerHTML = `<div style="padding:6px 14px">${[['Total likuiditas', usd(liqUsd(t))], ['Kapitalisasi pasar', usd(t.mc)], ['Pemegang', t.holders], ['Total pasokan', '1.00B'], ['Pencipta', short(t.dev)], ['Platform', t.platform], ['Token Created At', new Date(t.created).toLocaleString('id-ID')], ['Kolam Dibuat', new Date(t.created + 4000).toLocaleString('id-ID')]].map(([a, b]) => `<div class="stat"><span>${a}</span><b>${b}</b></div>`).join('')}</div>`;
  };

  // ----- activity tab (filters, tags, bot filter) -----
  const TAGS = { kol: ['K', '#ffb020'], track: ['T', '#4aa8ff'], note: ['N', '#a98bff'], creator: ['C', '#ff7a3d'], smart: ['S', '#4be37f'], fomo: ['F', '#ff5a82'], big: ['B', '#ffd23d'], fresh: ['D', '#6ee7b7'], sniper: ['X', '#ff8fa3'], top: ['P', '#9bff5e'], rug: ['R', '#ff4d4d'], bundler: ['U', '#7aa2ff'] };
  const TAG_LABEL = { kol: 'KOL', track: 'Tracking', note: 'Catatan', creator: 'Pencipta', smart: 'Uang Pintar', fomo: 'FOMO', big: 'Besar', fresh: 'Dompet Segar', sniper: 'Sniper', top: 'Pemegang Teratas', rug: 'Rug Pull', bundler: 'Bundler' };
  const deco = (x) => ({ ...x, kind: Math.random() < 0.06 ? (Math.random() < 0.5 ? 'add' : 'remove') : x.side, tags: Object.keys(TAGS).filter(() => Math.random() < 0.1), bot: Math.random() < 0.16 });
  feedT = feedT.map(deco);
  const af = { chip: 'all', type: 'all', min: null, max: null, trader: '', mine: false, bot: false }; if (!st.shownTags) st.shownTags = Object.fromEntries(Object.keys(TAGS).map((k) => [k, true]));
  const actList = () => {
    const mine = S.trades.filter((x) => x.tid === t.id).map((x) => ({ me: 1, at: x.at, side: x.side, kind: x.side, usd: x.usd, addr: 'Anda', mc: x.mc, qty: x.qty, tags: [] }));
    let rows = [...mine, ...feedT].sort((a, b) => b.at - a.at);
    if (af.chip !== 'all') rows = rows.filter((x) => (af.chip === 'gmgn' ? x.tags.length : x.tags.includes(af.chip)));
    if (af.type !== 'all') rows = rows.filter((x) => (af.type === 'latest' ? Date.now() - x.at < 60000 : x.kind === af.type));
    if (af.min != null) rows = rows.filter((x) => x.usd >= af.min); if (af.max != null) rows = rows.filter((x) => x.usd <= af.max);
    if (af.trader) rows = rows.filter((x) => x.addr.toLowerCase().includes(af.trader.toLowerCase())); if (af.mine) rows = rows.filter((x) => x.me); if (af.bot) rows = rows.filter((x) => !x.bot);
    return rows.slice(0, 40);
  };
  const KIND = { buy: ['Beli', 'up'], sell: ['Jual', 'dn'], add: ['Tambah', 'up'], remove: ['Hapus', 'dn'] };
  function drawAct(c) {
    const chips = [['gmgn', 'GMGN'], ['all', 'Semua'], ['kol', 'KOL'], ['track', 'Tracking'], ['note', 'Catatan'], ['creator', 'Pencipta'], ['smart', 'Uang Pintar']];
    const rows = actList();
    c.innerHTML = `<div class="filt"><div class="chips">${chips.map(([k, l]) => `<button class="chip ${af.chip === k ? 'on' : ''}" data-ch="${k}">${l}</button>`).join('')}</div><button class="iconbtn" id="tn" aria-label="Tampilkan">${ico('gear', 18)}</button></div>
    <div class="filt" style="padding-top:0"><label class="chk ${af.bot ? 'on' : ''}" id="fb" style="padding:0"><i>${ico('check', 12)}</i>Filter Bot</label><span class="sp" style="flex:1"></span><button class="iconbtn" id="fl" aria-label="Filter">${ico('filter', 18)}</button></div>
    <div class="actrow" style="border:0;color:var(--tx3);font-size:11.5px"><span>Tipe / Total / Usia</span><span>Jumlah / MC</span><span class="r">Trader</span></div>
    ${rows.length ? rows.map((x) => { const [kl, kc] = KIND[x.kind]; return `<div class="actrow" ${x.me ? 'style="background:var(--s1)"' : ''}><div><b class="${kc}">${kl}</b> <b>${usd(x.usd)}</b><small>${ageStr((Date.now() - x.at) / 1000)}</small></div><div>${num(x.qty || x.usd / (priceUsd(t) || 1e-9), 2)}<small>${usd(x.mc || t.mc)}</small></div><div class="r">${x.me ? '<b>Anda</b>' : short(x.addr, 4, 4)}<br><span class="bdg">${(x.tags || []).filter((k) => st.shownTags[k]).map((k) => `<i style="color:${TAGS[k][1]}">${TAGS[k][0]}</i>`).join('')}</span></div></div>`; }).join('') : empty()}<div class="mut" style="text-align:center;padding:14px;font-size:12px">Akhir Halaman</div>`;
    $$('[data-ch]', c).forEach((b) => (b.onclick = () => { af.chip = b.dataset.ch; drawAct(c); }));
    $('#fb', c).onclick = () => { af.bot = !af.bot; drawAct(c); }; $('#fl', c).onclick = () => actFilter(c); $('#tn', c).onclick = () => showSheet(c);
  }
  function actFilter(c) {
    const f = { ...af };
    const s = sheet({ title: 'Filter', tall: true, body: `<label class="lbl">Tipe</label><div class="grid3">${[['all', 'Semua'], ['buy', 'Beli'], ['sell', 'Jual'], ['add', 'Tambah'], ['remove', 'Hapus'], ['latest', 'Token Terbaru']].map(([k, l]) => `<button class="opt ${f.type === k ? 'on' : ''}" data-ty="${k}">${l}</button>`).join('')}</div>
    <label class="lbl">Total Jumlah ($)</label><div class="grid3">${[500, 1000, 5000].map((v) => `<button class="opt ${f.min === v ? 'on' : ''}" data-mn="${v}">&gt; ${v}</button>`).join('')}</div><div class="range" style="margin-top:10px"><div class="field"><input id="mn" type="number" placeholder="min" value="${f.min != null && ![500, 1000, 5000].includes(f.min) ? f.min / 1000 : ''}"><em>K</em></div>ke<div class="field"><input id="mx" type="number" placeholder="max" value="${f.max != null ? f.max / 1000 : ''}"><em>K</em></div></div>
    <label class="lbl">Trader</label><div class="field"><input id="tr" placeholder="Masukkan Alamat Dompet" value="${esc(f.trader)}"></div><div class="rowset" style="padding:14px 0"><span class="grow">Filter Dompet Anda</span>${toggle(f.mine)}</div>`, foot: '<div class="row2"><button class="btn ghost r">Atur Ulang</button><button class="btn white o">Konfirmasi</button></div>' });
    s.qa('[data-ty]').forEach((b) => (b.onclick = () => { f.type = b.dataset.ty; s.qa('[data-ty]').forEach((x) => x.classList.toggle('on', x === b)); }));
    s.qa('[data-mn]').forEach((b) => (b.onclick = () => { f.min = +b.dataset.mn; s.q('#mn').value = ''; s.qa('[data-mn]').forEach((x) => x.classList.toggle('on', x === b)); }));
    s.q('#mn').oninput = (e) => { f.min = e.target.value === '' ? null : +e.target.value * 1000; s.qa('[data-mn]').forEach((x) => x.classList.remove('on')); }; s.q('#mx').oninput = (e) => (f.max = e.target.value === '' ? null : +e.target.value * 1000); s.q('#tr').oninput = (e) => (f.trader = e.target.value);
    bindToggles(s.el, (_, v) => { f.mine = v; });
    s.q('.r').onclick = () => { Object.assign(af, { type: 'all', min: null, max: null, trader: '', mine: false }); s.close(); drawAct(c); };
    s.q('.o').onclick = () => { Object.assign(af, f); s.close(); drawAct(c); };
  }
  function showSheet(c) {
    const s = sheet({ title: 'Tampilkan', tall: true, body: `<div class="list">${Object.keys(TAGS).map((k) => `<div class="rowset" style="padding:13px 0"><span class="grow"><i style="color:${TAGS[k][1]};font-style:normal;font-weight:700;margin-right:8px">${TAGS[k][0]}</i>${TAG_LABEL[k]}</span>${toggle(st.shownTags[k], `data-k="${k}"`)}</div>`).join('')}</div>`, foot: '<div class="row2"><button class="btn ghost c">Batal</button><button class="btn white o">Konfirmasi</button></div>' });
    const tmp = { ...st.shownTags }; bindToggles(s.el, (b, v) => { tmp[b.dataset.k] = v; });
    s.q('.c').onclick = s.close; s.q('.o').onclick = () => { st.shownTags = tmp; save(); s.close(); drawAct(c); };
  }

  // trading panel
  const bal = () => sol(S.sol, 4);
  const drawPanel = () => {
    const tp = $('#tp', el), pre = curPreset(), sp = curSellPreset(), p = S.positions[t.id];
    tp.classList.toggle('col', collapsed);
    if (collapsed) {
      tp.innerHTML = '<div class="bigbs"><button class="btn buy" data-x="buy">Beli</button><button class="btn sell" data-x="sell">Jual</button></div>';
      $$('[data-x]', tp).forEach((b) => (b.onclick = () => { collapsed = false; manual = true; drawPanel(); }));
      return;
    }
    const meta = (q) => `<div class="meta"><span>${q.slipAuto ? 'Auto' : q.slip + '%'}</span><span>⛽ ${pre.prio}</span><span>◎ ${pre.tip}</span><span>${pre.sandwich ? 'Anti-Sandwich' : 'Red.'}</span>${q === pre && pre.tpsl ? '<span class="up">●TP/SL Telah Disetel</span>' : ''}</div>`;
    const head = `<div class="mode"><button id="cl" class="chev" aria-label="Lipat panel">${ico('down', 18)}</button><button data-m="instan" class="${mode === 'instan' ? 'on' : ''}">Instan</button><button data-m="pasar" class="${mode === 'pasar' ? 'on' : ''}">Pasar</button><button data-m="limit" class="${mode === 'limit' ? 'on' : ''}">Limit</button><span class="sp"></span><button id="wl" class="pill">${esc((S.wallets.find((w) => w.id === S.settings.wallet) || S.wallets[0]).name.slice(0, 6))} ▾</button><button id="pr" class="pill">${S.settings.preset} <span class="up">●</span> ▾</button></div>`;
    if (mode === 'instan') {
      tp.innerHTML = head + `<div class="lab"><b>Beli ${ico('edit', 12)}</b><small>Saldo ≡ <span class="f-bal">${bal()}</span> <button id="dp" style="color:var(--up)">${ico('plus', 13)}</button></small></div><div class="amts b">${st.buyAmts.map((a) => `<button data-b="${a}">${a}</button>`).join('')}</div>${meta(pre)}
      <div class="lab s"><b>Jual ${ico('edit', 12)}</b><small>Saldo ${p ? num(p.qty, 1) : 0} ${esc(t.sym)}</small></div><div class="amts s">${st.sellPcts.map((a) => `<button data-s="${a}">${a}%</button>`).join('')}</div>${meta(sp)}`;
    } else if (mode === 'pasar') {
      tp.innerHTML = head + `<div class="seg buy" id="sd"><button class="on" data-d="buy">Beli</button><button data-d="sell">Jual</button></div><label class="lbl" id="ml">Jumlah (SOL)</label><div class="field"><input id="amt" type="number" step="any" placeholder="0.0" inputmode="decimal"><em id="mu">SOL</em></div><div class="chips" style="padding:8px 0 0" id="qp"></div><button class="btn buy wide" id="go" style="margin-top:12px">Beli ${esc(t.sym)}</button>`;
      let side = 'buy'; const paintQ = () => { $('#qp', tp).innerHTML = (side === 'buy' ? [0.1, 0.25, 0.5, 1] : [25, 50, 75, 100]).map((v) => `<button class="chip" data-q="${v}">${side === 'buy' ? v + ' SOL' : v + '%'}</button>`).join(''); $$('[data-q]', tp).forEach((b) => (b.onclick = () => ($('#amt', tp).value = b.dataset.q))); };
      paintQ();
      $$('[data-d]', tp).forEach((b) => (b.onclick = () => { side = b.dataset.d; $$('[data-d]', tp).forEach((x) => x.classList.toggle('on', x === b)); const sd = $('#sd', tp); sd.className = 'seg ' + side; $('#ml', tp).textContent = side === 'buy' ? 'Jumlah (SOL)' : 'Persentase (%)'; $('#mu', tp).textContent = side === 'buy' ? 'SOL' : '%'; const g = $('#go', tp); g.className = 'btn wide ' + side; g.textContent = (side === 'buy' ? 'Beli ' : 'Jual ') + t.sym; paintQ(); }));
      $('#go', tp).onclick = (e) => { const v = +$('#amt', tp).value; trade(side, v, e.currentTarget); };
    } else {
      tp.innerHTML = head + `<div class="seg buy" id="sd"><button class="on" data-d="buy">Beli saat ≤</button><button data-d="sell">Jual saat ≥</button></div><label class="lbl">Target MC ($)</label><div class="field"><input id="lm" type="number" step="any" value="${Math.round(t.mc * 0.9)}"><em>USD</em></div><label class="lbl" id="la">Jumlah (SOL)</label><div class="field"><input id="amt" type="number" step="any" value="0.1"><em id="mu">SOL</em></div><button class="btn buy wide" id="go" style="margin-top:12px">Pasang order limit</button>`;
      let side = 'buy';
      $$('[data-d]', tp).forEach((b) => (b.onclick = () => { side = b.dataset.d; $$('[data-d]', tp).forEach((x) => x.classList.toggle('on', x === b)); $('#sd', tp).className = 'seg ' + side; $('#lm', tp).value = Math.round(t.mc * (side === 'buy' ? 0.9 : 1.5)); $('#la', tp).textContent = side === 'buy' ? 'Jumlah (SOL)' : 'Persentase (%)'; $('#mu', tp).textContent = side === 'buy' ? 'SOL' : '%'; $('#amt', tp).value = side === 'buy' ? 0.1 : 50; $('#go', tp).className = 'btn wide ' + side; }));
      $('#go', tp).onclick = () => { const mc = +$('#lm', tp).value, amount = +$('#amt', tp).value; if (!(mc > 0 && amount > 0)) return toast('Isi target MC dan jumlah', 'err'); if (side === 'sell' && amount > 100) return toast('Jumlah jual maksimal 100%', 'err'); if (side === 'sell' && !(S.positions[t.id]?.qty > 0)) return toast('Anda belum memiliki token ini', 'err'); addOrder({ tid: t.id, side, mc, amount, cond: side === 'buy' ? '<=' : '>=' }); toast('Order limit dipasang', 'ok'); tab = 'orders'; mt.set('orders'); drawTab(); };
    }
    $('#pr', tp).onclick = () => import('./feed.js').then((m) => m.presetSheet(drawPanel));
    $('#wl', tp).onclick = () => pickSheet({ title: 'Pilih Dompet', value: S.settings.wallet, options: S.wallets.map((w) => ({ v: w.id, l: w.name, sub: short(w.addr) })), onPick: (v) => { S.settings.wallet = v; save(); drawPanel(); }, closeLabel: 'Tutup' });
    $('#cl', tp).onclick = () => { collapsed = true; manual = true; drawPanel(); };
    $$('[data-m]', tp).forEach((b) => (b.onclick = () => { mode = b.dataset.m; drawPanel(); }));
    $$('[data-b]', tp).forEach((b) => (b.onclick = () => trade('buy', +b.dataset.b, b)));
    $$('[data-s]', tp).forEach((b) => (b.onclick = () => trade('sell', +b.dataset.s, b)));
    const d = $('#dp', tp); if (d) d.onclick = () => openDeposit(drawPanel);
    const ed = $$('.lab b', tp); if (ed[0]) ed[0].onclick = () => editAmts('buy'); if (ed[1]) ed[1].onclick = () => editAmts('sell');
  };
  function editAmts(k) {
    const arr = k === 'buy' ? st.buyAmts : st.sellPcts;
    const s = sheet({ title: k === 'buy' ? 'Ubah jumlah beli cepat (SOL)' : 'Ubah persentase jual cepat (%)', body: `<div class="grid4">${arr.map((v, i) => `<div class="field"><input type="number" step="any" data-i="${i}" value="${v}"></div>`).join('')}</div>`, foot: '<button class="btn white wide">Simpan</button>' });
    s.q('.sheet-f button').onclick = () => { const v = s.qa('input').map((i) => +i.value); if (v.some((x) => !(x > 0))) return toast('Semua nilai harus > 0', 'err'); if (k === 'buy') st.buyAmts = v; else st.sellPcts = v.map((x) => Math.min(100, x)); save(); drawPanel(); s.close(); };
  }
  function trade(side, v, btn) {
    if (!(v > 0) || !Number.isFinite(v)) return toast('Masukkan jumlah valid', 'err');
    if (side === 'sell' && v > 100) return toast('Persentase jual maksimal 100%', 'err');
    const run = () => {
    const r = side === 'buy' ? buy(t, v) : sell(t, v);
    if (r.ok) { toast(side === 'buy' ? `Beli ${t.sym}: ${v} SOL (${num(r.qty, 1)} token)` : `Jual ${v}% ${t.sym}: +${sol(r.sol, 4)} SOL`, 'ok'); redraw(); paint(); drawTab(); }
    else { toast(r.err, 'err'); if (r.deposit) setTimeout(() => openDeposit(drawPanel), 350); }
    return r.ok;
    };
    btn ? withPending(btn, run) : run();
  }
  drawPanel(); drawTab(); paintFav();
  $('#sc', el).addEventListener('scroll', () => { if (manual) return; const y = $('#sc', el).scrollTop, want = y > 260; if (want !== collapsed) { collapsed = want; drawPanel(); } }, { passive: true });

  // live paint
  let prevMc = t.mc; const mcEl = $('#mc', el);
  const paint = () => {
    mcEl.textContent = usd(t.mc); if (prevMc !== t.mc) flash(mcEl, t.mc - prevMc); prevMc = t.mc;
    const c = change(t, 3600 * 24); $('#chg', el).textContent = pct(change(t, 60), 2); $('#chg', el).className = cls(change(t, 60));
    $('#ath', el).textContent = usd(t.ath); $('#athb', el).style.width = Math.min(100, (t.mc / t.ath) * 100) + '%'; $('#age', el).textContent = ageStr(ageSec(t)); $('#hold', el).textContent = t.holders;
    $('#i-liq', el).textContent = usd(liqUsd(t)); $('#i-fee', el).textContent = '≡ ' + (4 + (t.txs % 300) / 100).toFixed(2); $('#i-tax', el).textContent = `${t.tax}% / ${t.tax}%`; $('#i-top', el).textContent = t.pct10.toFixed(2) + '%';
    $('#warn', el).innerHTML = liqUsd(t) < 12000 ? `<div class="warnbar">${ico('warn', 16)}Likuiditas Rendah, Perdagangan dengan Hati-hati!</div>` : t.rug && t.dumping ? `<div class="warnbar" style="background:rgba(255,90,130,.15);color:var(--dn)">${ico('warn', 16)}Terdeteksi penarikan likuiditas (rug pull)!</div>` : '';
    const p = S.positions[t.id];
    $('#pos', el).innerHTML = p && p.qty > 0 ? `<div class="hrow" style="background:var(--s1);margin:6px 14px;border-radius:12px"><div class="grow"><small>Posisi Anda</small><b>${sol(posValueSol(p), 4)} SOL</b></div><div class="rt"><small>PnL</small><b class="${cls(pnlSol(p))}">${pnlSol(p) >= 0 ? '+' : ''}${sol(pnlSol(p), 4)} SOL</b></div></div>` : '';
    const fb = $('.f-bal', el); if (fb) fb.textContent = bal();
  };
  paint(); redraw(); setTimeout(() => $('#skl', el)?.remove(), 420);
  const off = on('tick', (n) => {
    if (!M.tokens.has(t.id)) return; paint(); redraw();
    if (n % 2 === 0) { if (tab === 'act') { if (Math.random() < 0.8) { const b = Math.random() < 0.55, u = rnd(30, 1500); feedT.unshift(deco({ addr: rb58(44), side: b ? 'buy' : 'sell', usd: u, at: Date.now() })); feedT.length = 30; } drawTab(); } if (tab === 'mine') drawTab(); }
  });
  const off2 = on('portfolio', () => { paint(); if (mode === 'instan' || collapsed) drawPanel(); }); // never wipe amounts the user is typing in Pasar/Limit
  return { el, destroy() { off(); off2(); } };
}

function infoSheet(t) {
  let tab = 'data';
  const s = sheet({ title: '', tall: true, body: '<div id="ib"></div>' });
  const hd = tabs([{ k: 'token', l: 'Token' }, { k: 'social', l: 'Media Sosial' }, { k: 'data', l: 'Data' }], tab, { onChange: (k) => { tab = k; draw(); } }); hd.style.padding = '0 0 8px'; hd.style.gap = '24px'; s.body.prepend(hd);
  const draw = () => {
    const b = s.q('#ib');
    if (tab === 'token') b.innerHTML = `<div style="display:flex;gap:12px;align-items:center;padding:10px 0">${avatar(t, 52)}<div><b style="font-size:18px">${esc(t.sym)}</b><div class="mut">${esc(t.name)}</div></div></div><div class="stat"><span>Progres Penuh</span><b>${Math.min(100, (t.mc / 69000) * 100).toFixed(0)}%</b></div><div class="stat"><span>Created</span><b>${new Date(t.created).toLocaleString('id-ID')}</b></div><div class="sg-title">Holder rewards</div><div class="alert" style="background:var(--s2);color:var(--tx2)">0.3% biaya kreator dari setiap transaksi dibagikan kepada pemegang token.</div><div class="stat"><span>Total distributed</span><b class="warn">${(t.holders * 0.0031).toFixed(4)} SOL</b></div><div class="sg-title">Token dengan nama yang sama</div><div class="hrow" style="padding:6px 0">${avatar(t, 38)}<div class="grow"><b>${esc(t.sym)}</b><small>Last TX 12/04</small></div><b>${usd(t.mc * 3.1)}</b></div>`;
    else if (tab === 'social') b.innerHTML = `<div class="sg-title">Post</div><div class="cal" style="border:0;padding:0"><div class="hd">${avatar({ hue: 210, emoji: '✦' }, 40, 'round')}<b>Proyek ${esc(t.sym)}</b><small>1d</small></div><div>Pernyataan resmi komunitas: roadmap, burn, dan partnership akan diumumkan minggu ini. (konten simulasi)</div></div><div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap"><button class="pill">${ico('globe', 14)} Website</button><button class="pill">${ico('x', 14)} Twitter</button><button class="pill">${ico('tg', 14)} Telegram</button></div><div class="sg-title">Cari di X</div><div style="display:flex;gap:8px"><button class="pill">${ico('search', 14)} Nama</button><button class="pill">${ico('search', 14)} Kontrak</button></div>`;
    else b.innerHTML = `<div class="sg-title" style="margin-top:4px">Indikator inti</div><div class="kvg"><div><small>Pajak Transaksi</small>${t.tax}%</div><div><small>10 Teratas</small>${t.pct10.toFixed(1)}%</div><div><small>Bundler</small><span class="dn">${t.bundler.toFixed(1)}%</span></div><div><small>Dompet Phishing</small>${t.phish.toFixed(0)}%</div><div><small>Rug Pull</small>${t.rug ? 'Risiko' : '0%'}</div><div><small>Sniper</small>${t.sniper.toFixed(0)}%</div><div><small>Kepemilikan Dev</small>${t.devPct.toFixed(0)}%</div><div><small>Dev telah dimigrasi</small>${t.holders % 3}</div></div>
    <div class="sg-title">Transaksi Terbaru</div><div class="kvg">${[['1m', change(t, 60)], ['5m', change(t, 300)], ['1h', change(t, 3600)], ['24h', change(t, 7200)]].map(([k, v]) => `<div><small>${k}</small><span class="${cls(v)}">${pct(v, 2)}</span></div>`).join('')}</div><div class="kvg"><div><small>Vol</small>${usd(t.volUsd)}</div><div><small>Beli</small>${t.buys}/${usd(t.buyUsd)}</div><div><small>Jual</small>${t.sells}/${usd(t.sellUsd)}</div><div><small>Beli Bersih</small><span class="${cls(t.buyUsd - t.sellUsd)}">${usd(t.buyUsd - t.sellUsd)}</span></div></div>
    <div class="sg-title">Audit Keamanan</div>${t.rug ? '<div class="alert">Token baru mungkin tidak terdeteksi perdagangan berbahaya. Perdagangan dengan hati-hati.</div>' : ''}<div class="kvg"><div><small>Mint Dibuang</small><span class="up">Ya</span></div><div><small>Daftar Hitam</small><span class="up">Tidak</span></div><div><small>Kolam Terbakar</small><span class="up">Ya</span></div><div><small>10 Teratas</small><span class="up">${t.pct10.toFixed(1)}%</span></div></div>`;
  };
  draw();
}
