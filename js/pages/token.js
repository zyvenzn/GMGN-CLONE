// token.js — token detail: chart, indicators, trading panel, info sheets
import { S, M, save, on, tokenById, FEE_PCT, nowSec, buy, sell, addOrder, cancelOrder, liqUsd, ageSec, change, priceUsd, short, posValueUsdc, pnlUsdc, curPreset, curSellPreset, feesOf, rb58, rnd } from '../core.js';
import { Chart, OVERLAYS, SUBS } from '../chart.js';
import { isWatched, loadWatch } from '../watchlist.js';
import { collectionSheet } from './watch-ui.js';
import { $, $$, h, ico, usd, num, pct, price, amt, ageStr, cls, avatar, sheet, pickSheet, tabs, toast, empty, flash, esc, copy } from '../ui.js';
import { back } from '../main.js';
import { MKT } from '../market.js';
import { createCandleFeed, TIMEFRAMES } from '../candles.js';
import { openDeposit } from './feed.js';
import { A, getMetric, getTokData, fetchActivity, fetchHolders, fetchTraders, fetchTrades, createPoller } from '../activity.js';


const mHold = (t) => { const m = getMetric('24h', t.n); return m ? m.holders : '—'; };
export function page({ id }) {
  const t = tokenById(id);
  if (!t) return { el: h(`<div class="page"><div class="top"><button class="iconbtn l" id="bk">${ico('back', 22)}</button><h1>Token</h1><span class="r"></span></div>${empty('Token tidak ditemukan (sesi simulasi baru)')}</div>`) };
  const chainMini = '<span class="chain" style="margin:0 2px 0 6px">≡</span><span class="chain" style="background:#ff7a1a">●</span>';
  const el = h(`<div class="page">
    <div class="tk-h"><button class="iconbtn" id="bk" aria-label="Kembali">${ico('back', 22)}</button>${avatar(t, 38)}
      <div class="t"><div><b>${esc(t.sym)}</b>${chainMini}<small>${esc(t.name)}</small></div><div><span id="age" class="ag"></span><span>${ico('user', 11)} <span id="hold"></span></span><button id="ca" style="color:var(--tx2)">${short(t.ca)} ${ico('copy', 11)}</button></div></div>
      <button class="iconbtn" id="fav" aria-label="Favorit">${ico('star', 20)}</button><button class="iconbtn" id="bell" aria-label="Alert">${ico('bell', 20)}</button><button class="iconbtn" id="sh" aria-label="Bagikan">${ico('share', 20)}</button></div>
    <div class="scroll" id="sc">
      <div id="warn"></div>
      <div class="mcrow"><div><div class="lb">MC ⇆</div><div class="px"><span id="mc"></span><small id="chg"></small></div></div>
        <div><div class="badges"><button id="info2" class="bpill"><span class="o">${ico('pin', 12)}</span><span class="w">${ico('warn', 12)}</span>${ico('globe', 12)}${ico('search', 12)}${ico('menu', 12)}</button><button id="info" class="shield">${ico('check', 12)}${ico('check', 12)}${ico('check', 12)}${ico('check', 12)}</button></div><div class="lb ath">Puncak 24j <b id="ath"></b> ⇆</div><i class="athbar"><b id="athb"></b></i></div></div>
      <div class="infos"><div><small>Informasi Kolam</small><b id="i-liq"></b></div><div><small>Total biaya</small><b id="i-fee"></b></div><div><small>Total Tax</small><b id="i-tax"></b></div><div><small>10 Teratas</small><b class="up" id="i-top"></b></div></div>
      <div class="cbar" id="tf"></div>
      <div class="chart"><canvas id="cv"></canvas><div id="cst" class="cst" role="status" aria-live="polite"></div></div>
      <div class="ind" id="ind"></div>
      <div id="pos"></div>
      <div class="mini-tabs" id="mt"></div>
      <div id="tc" style="min-height:420px"></div>
      <div style="height:12px"></div>
    </div>
    <div class="tpanel" id="tp"></div></div>`);
  $('#bk', el).onclick = () => back('#/parit');
  const st = S.settings; let collapsed = false, manual = false; let interval = TIMEFRAMES.includes(st.interval) ? st.interval : '1m', sub = st.sub || 'VOL', ov = [...(st.indicators || ['EMA'])], tab = 'holders', mode = 'instan';
  const ch = new Chart($('#cv', el));
  let marks = () => S.trades.filter((x) => x.tid === t.id).map((x) => ({ t: Math.floor(x.at / 1000), side: x.side }));

  // header actions
  const favOn = () => isWatched(t.id);
  const paintFav = () => { $('#fav', el).style.color = favOn() ? 'var(--warn)' : ''; $('#fav svg', el).style.fill = favOn() ? 'currentColor' : 'none'; };
  $('#fav', el).onclick = () => collectionSheet(t, paintFav);
  loadWatch().then(paintFav);
  $('#bell', el).onclick = (e) => { const b = e.currentTarget; b.dataset.on = b.dataset.on ? '' : '1'; b.style.color = b.dataset.on ? 'var(--acc)' : ''; toast(b.dataset.on ? 'Alert harga aktif' : 'Alert dimatikan'); };
  $('#sh', el).onclick = () => copy(location.href); $('#ca', el).onclick = () => copy(t.ca);
  $('#info', el).onclick = () => infoSheet(t); $('#info2', el).onclick = () => infoSheet(t);

  // timeframe + indicators
  const drawTf = () => {
    $('#tf', el).innerHTML = TIMEFRAMES.map((k) => `<button data-i="${k}" class="${interval === k ? 'on' : ''}">${k}</button>`).join('') + `<span class="sp"></span><button id="trd" aria-label="Transaksi saya">${ico('pin', 16)}</button><button id="cfg" aria-label="Pengaturan chart">${ico('gear', 16)}</button>`;
  };
  const drawInd = () => {
    $('#ind', el).innerHTML = OVERLAYS.map((k) => `<button data-o="${k}" class="${ov.includes(k) ? 'on' : ''}">${k}</button>`).join('') + '<span class="div"></span>' + SUBS.map((k) => `<button data-s="${k}" class="${sub === k ? 'on' : ''}">${k}</button>`).join('');
  };
  // chart: candle NYATA dari server (rift_token_candles); status loading/empty/error/unavailable ditampilkan sebagai overlay (tidak mengubah tinggi chart)
  const cst = $('#cst', el);
  const paintState = () => {
    const f = feed; const msg = f.state === 'loading' ? 'Memuat riwayat harga…' : f.state === 'empty' ? (f.born ? 'Belum ada riwayat harga untuk timeframe ini.' : 'Token belum lahir — belum ada riwayat harga.')
      : f.state === 'error' ? 'Gagal memuat chart. Mencoba lagi otomatis…' : f.state === 'unavailable' ? 'Belum tersedia — layanan chart belum aktif di server.' : f.error ? 'Data chart mungkin usang — mencoba lagi…' : '';
    cst.textContent = msg; cst.dataset.state = f.state + (f.error ? '-stale' : ''); cst.style.display = msg ? '' : 'none';
    cst.classList.toggle('badge', f.state === 'ok' && !!msg);
  };
  const redraw = () => { ch.set(feed.candles, { overlays: ov, sub }, marks(), t.ath); paintState(); const cv = ch.c.dataset, l = feed.candles[feed.candles.length - 1]; cv.tf = feed.tf; cv.n = String(feed.candles.length); cv.last = l ? String(l.c) : ''; cv.vol = l ? String(l.v) : ''; };
  const feed = createCandleFeed(t.n, { tf: interval, onChange: () => redraw() });
  drawTf(); drawInd();
  el.addEventListener('click', (e) => {
    const i = e.target.closest('#tf [data-i]'); if (i) { interval = i.dataset.i; st.interval = interval; save(); ch.view.off = 0; drawTf(); feed.setTf(interval); return; }
    if (e.target.closest('#trd')) return toast('Penanda B/S di chart menunjukkan transaksi Anda');
    if (e.target.closest('#cfg')) return (location.hash = '#/settings/chart');
    const o = e.target.closest('#ind [data-o]'); if (o) { const k = o.dataset.o; ov.includes(k) ? ov.splice(ov.indexOf(k), 1) : ov.push(k); st.indicators = ov; save(); drawInd(); redraw(); return; }
    const s = e.target.closest('#ind [data-s]'); if (s) { sub = sub === s.dataset.s ? 'none' : s.dataset.s; st.sub = sub; save(); drawInd(); redraw(); }
  });
  // lower tabs
  const mt = tabs([{ k: 'holders', l: 'Pemegang' }, { k: 'act', l: 'Aktivitas' }, { k: 'traders', l: 'Trader' }, { k: 'orders', l: 'Pesanan' }, { k: 'mine', l: 'Kepemilikan' }, { k: 'dev', l: 'Dev Token' }, { k: 'liq', l: 'Liq' }, { k: 'pool', l: 'Informasi Kolam' }], tab, { cls: 'sm', onChange: (k) => { tab = k; drawTab(); poll.refresh(); } });
  $('#mt', el).append(mt); mt.style.padding = '0';

  // ---- tab data pasar (Fase 2): semua dari RPC server (rift_positions / rift_trades), anonim ----
  let trWin = '24h', actSub = 'market';
  const dataMsg = (hasData) => (hasData ? '' : A.status === 'unavailable' ? empty('Belum tersedia — layanan data token belum aktif di server.') : A.status === 'error' ? empty('Gagal memuat data. Mencoba lagi otomatis…') : empty('Memuat…'));
  const chipRow = (items, cur, attr) => `<div class="chips" style="padding:8px 14px">${items.map(([k, l]) => `<button class="chip ${k === cur ? 'on' : ''}" ${attr}="${k}">${l}</button>`).join('')}</div>`;
  const drawHolders = (c) => {
    const d = getTokData('holders', t.n);
    if (!d) { c.innerHTML = dataMsg(false); return; }
    c.innerHTML = d.total === 0 ? empty('Belum ada pemegang — belum ada akun yang memegang token ini.')
      : `<div class="mut" style="padding:8px 14px;font-size:12px">${d.total} pemegang (posisi aktif). Persentase = bagian dari total token yang dipegang pemain simulasi, bukan dari total pasokan. Identitas akun tidak ditampilkan.</div><table class="tbl"><tr><th>#</th><th>Pemegang</th><th>% dipegang</th><th>Jumlah</th></tr>${d.rows.map((r) => `<tr${r.me ? ' style="background:var(--s1)"' : ''}><td>${r.rank}</td><td>${r.me ? '<b>Anda</b>' : 'Pemegang #' + r.rank}</td><td>${r.share.toFixed(2)}%</td><td>${num(r.qty, 2)}</td></tr>`).join('')}</table>${d.total > d.rows.length ? `<div class="mut" style="padding:8px 14px;font-size:12px">Menampilkan ${d.rows.length} teratas dari ${d.total}.</div>` : ''}`;
  };
  const drawTraders = (c) => {
    const d = getTokData('traders', t.n, trWin);
    const chips = chipRow([['1h', '1j'], ['6h', '6j'], ['24h', '24j']], trWin, 'data-tw');
    if (!d) { c.innerHTML = chips + dataMsg(false); bindChips(c, '[data-tw]', 'tw', (k) => { trWin = k; }); return; }
    c.innerHTML = chips + (d.total === 0 ? empty('Belum ada transaksi pada jendela ini.')
      : `<div class="mut" style="padding:0 14px 8px;font-size:12px">${d.total} trader (akun berbeda dengan transaksi berhasil dalam jendela ini), urut volume. Identitas akun tidak ditampilkan.</div><table class="tbl"><tr><th>#</th><th>Trader</th><th>Beli</th><th>Jual</th><th>Tx</th></tr>${d.rows.map((r) => `<tr${r.me ? ' style="background:var(--s1)"' : ''}><td>${r.rank}</td><td>${r.me ? '<b>Anda</b>' : 'Trader #' + r.rank}</td><td class="up">${usd(r.buyUsd)}</td><td class="dn">${usd(r.sellUsd)}</td><td>${r.txs}</td></tr>`).join('')}</table>${d.total > d.rows.length ? `<div class="mut" style="padding:8px 14px;font-size:12px">Menampilkan ${d.rows.length} teratas dari ${d.total}.</div>` : ''}`);
    bindChips(c, '[data-tw]', 'tw', (k) => { trWin = k; });
  };
  const drawAct = (c) => {
    const chips = chipRow([['market', 'Pasar'], ['mine', 'Saya']], actSub, 'data-as');
    let body;
    if (actSub === 'mine') {
      const mine = S.trades.filter((x) => x.tid === t.id).sort((a, b) => b.at - a.at).slice(0, 30);
      body = `<div class="mut" style="padding:0 14px 8px;font-size:12px">Hanya transaksi akun Anda.</div>${mine.length ? `<table class="tbl"><tr><th>Waktu</th><th>Tipe</th><th>USD</th><th>Pelaku</th></tr>${mine.map((x) => `<tr style="background:var(--s1)"><td>${ageStr((Date.now() - x.at) / 1000)}</td><td class="${x.side === 'buy' ? 'up' : 'dn'}">${x.side === 'buy' ? 'Beli' : 'Jual'}</td><td>${usd(x.usd)}</td><td><b>Anda</b></td></tr>`).join('')}</table>` : empty('Belum ada transaksi Anda pada token ini')}`;
    } else {
      const d = getTokData('trades', t.n);
      body = !d ? dataMsg(false) : d.rows.length === 0 ? empty('Belum ada transaksi pada token ini.')
        : `<div class="mut" style="padding:0 14px 8px;font-size:12px">Transaksi simulasi nyata semua pemain (anonim). “Trader #n” hanya pembeda dalam daftar ini, bukan identitas.</div><table class="tbl"><tr><th>Waktu</th><th>Tipe</th><th>USD</th><th>Pelaku</th></tr>${d.rows.map((x) => `<tr${x.me ? ' style="background:var(--s1)"' : ''}><td>${ageStr((Date.now() - x.at) / 1000)}</td><td class="${x.side === 'buy' ? 'up' : 'dn'}">${x.side === 'buy' ? 'Beli' : 'Jual'}</td><td>${usd(x.usd)}</td><td>${x.me ? '<b>Anda</b>' : 'Trader #' + x.trader}</td></tr>`).join('')}</table>`;
    }
    c.innerHTML = chips + body; bindChips(c, '[data-as]', 'as', (k) => { actSub = k; });
  };
  const bindChips = (c, sel, key, set) => $$(sel, c).forEach((b) => (b.onclick = () => { set(b.dataset[key]); drawTab(); poll.refresh(); }));
  // data yang dibutuhkan tab aktif (selain metrik 24h token ini)
  const tabFetch = () => (tab === 'holders' ? fetchHolders(t.n) : tab === 'traders' ? fetchTraders(t.n, trWin) : tab === 'act' && actSub === 'market' ? fetchTrades(t.n) : null);
  const drawTab = () => {
    const c = $('#tc', el);
    if (tab === 'holders') drawHolders(c);
    else if (tab === 'act') drawAct(c);
    else if (tab === 'traders') drawTraders(c);
    else if (tab === 'orders') { const o = S.orders.filter((x) => x.tid === t.id); c.innerHTML = o.length ? `<div class="list">${o.map((x) => `<div class="hrow"><div class="grow"><b class="${x.side === 'buy' ? 'up' : 'dn'}">${x.side === 'buy' ? 'Beli' : 'Jual'} ${x.side === 'buy' ? x.amount + ' USDC' : x.amount + '%'}</b><small>Saat MC ${x.cond} ${usd(x.mc)}</small></div><button class="btn ghost sm" data-co="${x.id}">Batalkan</button></div>`).join('')}</div>` : empty('Belum ada pesanan limit'); $$('[data-co]', c).forEach((b) => (b.onclick = () => { cancelOrder(b.dataset.co); drawTab(); toast('Order dibatalkan'); })); }
    else if (tab === 'mine') { const p = S.positions[t.id]; c.innerHTML = p && p.qty > 0 ? `<div style="padding:14px"><div class="stat"><span>Saldo token</span><b>${num(p.qty, 2)} ${t.sym}</b></div><div class="stat"><span>Nilai</span><b>${amt(posValueUsdc(p), 4)} USDC (${usd(posValueUsdc(p))})</b></div><div class="stat"><span>Total diinvestasikan</span><b>${amt(p.invested, 4)} USDC</b></div><div class="stat"><span>Terjual</span><b>${amt(p.sold, 4)} USDC</b></div><div class="stat"><span>PnL</span><b class="${cls(pnlUsdc(p))}">${pnlUsdc(p) >= 0 ? '+' : ''}${amt(pnlUsdc(p), 4)} USDC</b></div><div class="stat"><span>Rata-rata MC beli</span><b>${usd(p.avgMc)}</b></div>${p.tpsl ? `<div class="stat"><span>TP/SL aktif</span><b>${p.tpsl.map((r) => `${r.at > 0 ? '+' : ''}${r.at}% → ${r.sell}%${r.done ? ' ✓' : ''}`).join(' · ')}</b></div>` : ''}</div>` : empty('Anda belum memiliki token ini'); }
    else if (tab === 'dev') c.innerHTML = `<div style="padding:14px"><div class="stat"><span>Dompet Dev</span><b>—</b></div><div class="stat"><span>Kepemilikan Dev</span><b>—</b></div><div class="stat"><span>Dev belum menjual</span><b>—</b></div><div class="stat"><span>Token dibuat Dev</span><b>—</b></div><div class="stat"><span>Migrasi Dev</span><b>—</b></div><div class="mut" style="font-size:12px;margin-top:8px">Belum tersedia: data dev belum memiliki sumber nyata di simulasi ini.</div></div>`;
    else if (tab === 'liq') c.innerHTML = `<div style="padding:14px"><div class="kvg"><div><small>Semua Pool</small>${usd(liqUsd(t))}</div><div><small>Jumlah Pool</small>1</div><div><small>Pelacak LP</small>—</div><div><small>Terkunci</small>${t.mc > 69000 ? '100%' : 'Kurva'}</div></div><div class="alert">Likuiditas berasal dari kurva bonding (simulasi). Harga bergerak sesuai arus beli/jual.</div></div>`;
    else c.innerHTML = `<div style="padding:6px 14px">${[['Total likuiditas', usd(liqUsd(t))], ['Kapitalisasi pasar', usd(t.mc)], ['Pemegang', mHold(t)], ['Total pasokan', num(MKT.supply, 0)], ['Pencipta', '—'], ['Platform', '—'], ['Token Created At', new Date(t.created).toLocaleString('id-ID')], ['Kolam Dibuat', new Date(t.created + 4000).toLocaleString('id-ID')]].map(([a, b]) => `<div class="stat"><span>${a}</span><b>${b}</b></div>`).join('')}</div>`;
  };

  // trading panel
  const bal = () => S.usdc.toFixed(2);
  // panel hanya digambar ulang bila isinya berubah (jangan lepas tombol saat pengguna sedang mengetuk)
  const panelSig = () => { const p = S.positions[t.id]; return [p ? p.qty : 0, S.settings.preset, mode, collapsed, st.buyAmts.join(), st.sellPcts.join()].join('|'); };
  let sigDrawn = '';
  const drawPanel = () => {
    sigDrawn = panelSig();
    const tp = $('#tp', el), pre = curPreset(), sp = curSellPreset(), p = S.positions[t.id];
    tp.classList.toggle('col', collapsed);
    if (collapsed) {
      tp.innerHTML = '<div class="bigbs"><button class="btn buy" data-x="buy">Beli</button><button class="btn sell" data-x="sell">Jual</button></div>';
      $$('[data-x]', tp).forEach((b) => (b.onclick = () => { collapsed = false; manual = true; drawPanel(); }));
      return;
    }
    const meta = (q) => `<div class="meta"><span>${q.slipAuto ? 'Auto' : q.slip + '%'}</span><span>Fee ${FEE_PCT()}%</span><span>Pajak ${t.tax}%</span>${q === pre && pre.tpsl ? '<span class="up">●TP/SL Telah Disetel</span>' : ''}</div>`;
    const head = `<div class="mode"><button id="cl" class="chev" aria-label="Lipat panel">${ico('down', 18)}</button><button data-m="instan" class="${mode === 'instan' ? 'on' : ''}">Instan</button><button data-m="pasar" class="${mode === 'pasar' ? 'on' : ''}">Pasar</button><button data-m="limit" class="${mode === 'limit' ? 'on' : ''}">Limit</button><span class="sp"></span><button id="wl" class="pill">W2 ▾</button><button id="pr" class="pill">${S.settings.preset} <span class="up">●</span> ▾</button></div>`;
    if (mode === 'instan') {
      tp.innerHTML = head + `<div class="lab"><b>Beli ${ico('edit', 12)}</b><small>Saldo <span class="f-bal">${bal()}</span> <button id="dp" style="color:var(--up)">${ico('plus', 13)}</button></small></div><div class="amts b">${st.buyAmts.map((a) => `<button data-b="${a}">${a}</button>`).join('')}</div>${meta(pre)}
      <div class="lab s"><b>Jual ${ico('edit', 12)}</b><small>Saldo ${p ? num(p.qty, 1) : 0} ${esc(t.sym)}</small></div><div class="amts s">${st.sellPcts.map((a) => `<button data-s="${a}">${a}%</button>`).join('')}</div>${meta(sp)}`;
    } else if (mode === 'pasar') {
      tp.innerHTML = head + `<div class="seg buy" id="sd"><button class="on" data-d="buy">Beli</button><button data-d="sell">Jual</button></div><label class="lbl" id="ml">Jumlah (USDC)</label><div class="field"><input id="amt" type="number" step="any" placeholder="0.0" inputmode="decimal"><em id="mu">USDC</em></div><div class="chips" style="padding:8px 0 0" id="qp"></div><button class="btn buy wide" id="go" style="margin-top:12px">Beli ${esc(t.sym)}</button>`;
      let side = 'buy'; const paintQ = () => { $('#qp', tp).innerHTML = (side === 'buy' ? [0.1, 0.25, 0.5, 1] : [25, 50, 75, 100]).map((v) => `<button class="chip" data-q="${v}">${side === 'buy' ? v + ' USDC' : v + '%'}</button>`).join(''); $$('[data-q]', tp).forEach((b) => (b.onclick = () => ($('#amt', tp).value = b.dataset.q))); };
      paintQ();
      $$('[data-d]', tp).forEach((b) => (b.onclick = () => { side = b.dataset.d; $$('[data-d]', tp).forEach((x) => x.classList.toggle('on', x === b)); const sd = $('#sd', tp); sd.className = 'seg ' + side; $('#ml', tp).textContent = side === 'buy' ? 'Jumlah (USDC)' : 'Persentase (%)'; $('#mu', tp).textContent = side === 'buy' ? 'USDC' : '%'; const g = $('#go', tp); g.className = 'btn wide ' + side; g.textContent = (side === 'buy' ? 'Beli ' : 'Jual ') + t.sym; paintQ(); }));
      $('#go', tp).onclick = () => { const v = +$('#amt', tp).value; trade(side, v); };
    } else {
      tp.innerHTML = head + `<div class="seg buy" id="sd"><button class="on" data-d="buy">Beli saat ≤</button><button data-d="sell">Jual saat ≥</button></div><label class="lbl">Target MC ($)</label><div class="field"><input id="lm" type="number" step="any" value="${Math.round(t.mc * 0.9)}"><em>USD</em></div><label class="lbl" id="la">Jumlah (USDC)</label><div class="field"><input id="amt" type="number" step="any" value="0.1"><em id="mu">USDC</em></div><button class="btn buy wide" id="go" style="margin-top:12px">Pasang order limit</button>`;
      let side = 'buy';
      $$('[data-d]', tp).forEach((b) => (b.onclick = () => { side = b.dataset.d; $$('[data-d]', tp).forEach((x) => x.classList.toggle('on', x === b)); $('#sd', tp).className = 'seg ' + side; $('#lm', tp).value = Math.round(t.mc * (side === 'buy' ? 0.9 : 1.5)); $('#la', tp).textContent = side === 'buy' ? 'Jumlah (USDC)' : 'Persentase (%)'; $('#mu', tp).textContent = side === 'buy' ? 'USDC' : '%'; $('#amt', tp).value = side === 'buy' ? 0.1 : 50; $('#go', tp).className = 'btn wide ' + side; }));
      $('#go', tp).onclick = () => { const mc = +$('#lm', tp).value, amount = +$('#amt', tp).value; if (!(mc > 0 && amount > 0)) return toast('Isi target MC dan jumlah', 'err'); if (side === 'sell' && !(S.positions[t.id]?.qty > 0)) return toast('Anda belum memiliki token ini', 'err'); addOrder({ tid: t.id, side, mc, amount, cond: side === 'buy' ? '<=' : '>=' }); toast('Order limit dipasang', 'ok'); tab = 'orders'; mt.set('orders'); drawTab(); };
    }
    $('#pr', tp).onclick = () => import('./feed.js').then((m) => m.presetSheet(drawPanel));
    $('#wl', tp).onclick = () => pickSheet({ title: 'Pilih Dompet', value: S.settings.wallet, options: S.wallets.map((w) => ({ v: w.id, l: w.name, sub: short(w.addr) })), onPick: (v) => { S.settings.wallet = v; save(); }, closeLabel: 'Tutup' });
    $('#cl', tp).onclick = () => { collapsed = true; manual = true; drawPanel(); };
    $$('[data-m]', tp).forEach((b) => (b.onclick = () => { mode = b.dataset.m; drawPanel(); }));
    $$('[data-b]', tp).forEach((b) => (b.onclick = () => trade('buy', +b.dataset.b)));
    $$('[data-s]', tp).forEach((b) => (b.onclick = () => trade('sell', +b.dataset.s)));
    const d = $('#dp', tp); if (d) d.onclick = () => openDeposit(drawPanel);
    const ed = $$('.lab b', tp); if (ed[0]) ed[0].onclick = () => editAmts('buy'); if (ed[1]) ed[1].onclick = () => editAmts('sell');
  };
  function editAmts(k) {
    const arr = k === 'buy' ? st.buyAmts : st.sellPcts;
    const s = sheet({ title: k === 'buy' ? 'Ubah jumlah beli cepat (USDC)' : 'Ubah persentase jual cepat (%)', body: `<div class="grid4">${arr.map((v, i) => `<div class="field"><input type="number" step="any" data-i="${i}" value="${v}"></div>`).join('')}</div>`, foot: '<button class="btn white wide">Simpan</button>' });
    s.q('.sheet-f button').onclick = () => { const v = s.qa('input').map((i) => +i.value); if (v.some((x) => !(x > 0))) return toast('Semua nilai harus > 0', 'err'); if (k === 'buy') st.buyAmts = v; else st.sellPcts = v.map((x) => Math.min(100, x)); save(); drawPanel(); s.close(); };
  }
  let busy = false;
  async function trade(side, v) {
    if (!(v > 0)) return toast('Masukkan jumlah valid', 'err');
    if (busy) return; busy = true; $$('[data-b],[data-s],#go', el).forEach((b) => (b.disabled = true));
    try {
      const r = side === 'buy' ? await buy(t, v) : await sell(t, v);
      if (r.ok) { toast(side === 'buy' ? `Beli ${t.sym}: ${v} USDC (${num(r.qty, 1)} token)` : `Jual ${v}% ${t.sym}: +${amt(r.usdc, 2)} USDC`, 'ok'); redraw(); paint(); drawTab(); }
      else toast(r.err, 'err');
    } finally { busy = false; $$('[data-b],[data-s],#go', el).forEach((b) => (b.disabled = false)); }
  }
  drawPanel(); drawTab(); paintFav();
  $('#sc', el).addEventListener('scroll', () => { if (manual) return; const y = $('#sc', el).scrollTop, want = collapsed ? y > 140 : y > 260; /* histeresis: tidak berkedip saat tinggi panel berubah */ if (want !== collapsed) { collapsed = want; drawPanel(); } }, { passive: true });

  // live paint
  let prevMc = t.mc; const mcEl = $('#mc', el);
  const paint = () => {
    mcEl.textContent = usd(t.mc); if (prevMc !== t.mc) flash(mcEl, t.mc - prevMc); prevMc = t.mc;
    $('#chg', el).textContent = pct(change(t, 60), 2); $('#chg', el).className = cls(change(t, 60));
    $('#ath', el).textContent = usd(t.ath); $('#athb', el).style.width = Math.min(100, (t.mc / t.ath) * 100) + '%'; $('#age', el).textContent = ageStr(ageSec(t)); $('#hold', el).textContent = mHold(t);
    $('#i-liq', el).textContent = usd(liqUsd(t)); $('#i-fee', el).textContent = '—'; $('#i-tax', el).textContent = `${t.tax}% / ${t.tax}%`; $('#i-top', el).textContent = '—';
    $('#warn', el).innerHTML = liqUsd(t) < 12000 ? `<div class="warnbar">${ico('warn', 16)}Likuiditas Rendah, Perdagangan dengan Hati-hati!</div>` : t.rug && t.dumping ? `<div class="warnbar" style="background:rgba(255,90,130,.15);color:var(--dn)">${ico('warn', 16)}Terdeteksi penarikan likuiditas (rug pull)!</div>` : '';
    const p = S.positions[t.id];
    $('#pos', el).innerHTML = p && p.qty > 0 ? `<div class="hrow" style="background:var(--s1);margin:6px 14px;border-radius:12px"><div class="grow"><small>Posisi Anda</small><b>${amt(posValueUsdc(p), 4)} USDC</b></div><div class="rt"><small>PnL</small><b class="${cls(pnlUsdc(p))}">${pnlUsdc(p) >= 0 ? '+' : ''}${amt(pnlUsdc(p), 4)} USDC</b></div></div>` : '';
    const fb = $('.f-bal', el); if (fb) fb.textContent = bal();
  };
  paint(); redraw();
  const off = on('tick', (n) => {
    if (!M.tokens.has(t.id)) return; paint(); feed.tick(t.mc, nowSec()); redraw();
    if (n % 2 === 0) { if (tab === 'act') drawTab(); if (tab === 'mine') drawTab(); }
  });
  const off2 = on('portfolio', () => { paint(); if (panelSig() !== sigDrawn) drawPanel(); });
  // metrik aktivitas nyata token ini (24h), polling 15 dtk saat halaman terlihat
  const poll = createPoller(() => Promise.allSettled([fetchActivity('24h', [t.n]), tabFetch()]));
  const offA = on('activity', () => { paint(); if (tab === 'holders' || tab === 'traders' || tab === 'act') drawTab(); }), offTr = on('trade-done', () => { poll.refresh(); feed.refresh(); });
  poll.start(); feed.start();
  return { el, destroy() { poll.stop(); feed.stop(); off(); off2(); offA(); offTr(); } };
}

function infoSheet(t) {
  let tab = 'data';
  const s = sheet({ title: '', tall: true, body: '<div id="ib"></div>' });
  const hd = tabs([{ k: 'token', l: 'Token' }, { k: 'social', l: 'Media Sosial' }, { k: 'data', l: 'Data' }], tab, { onChange: (k) => { tab = k; draw(); } }); hd.style.padding = '0 0 8px'; hd.style.gap = '24px'; s.body.prepend(hd);
  const draw = () => {
    const b = s.q('#ib');
    if (tab === 'token') b.innerHTML = `<div style="display:flex;gap:12px;align-items:center;padding:10px 0">${avatar(t, 52)}<div><b style="font-size:18px">${esc(t.sym)}</b><div class="mut">${esc(t.name)}</div></div></div><div class="stat"><span>Progres Penuh</span><b>${Math.min(100, (t.mc / 69000) * 100).toFixed(0)}%</b></div><div class="stat"><span>Created</span><b>${new Date(t.created).toLocaleString('id-ID')}</b></div><div class="sg-title">Holder rewards</div><div class="alert" style="background:var(--s2);color:var(--tx2)">0.3% biaya kreator dari setiap transaksi dibagikan kepada pemegang token.</div><div class="stat"><span>Total distributed</span><b class="warn">—</b></div><div class="sg-title">Token dengan nama yang sama</div><div class="hrow" style="padding:6px 0">${avatar(t, 38)}<div class="grow"><b>${esc(t.sym)}</b><small>Last TX 12/04</small></div><b>${usd(t.mc * 3.1)}</b></div>`;
    else if (tab === 'social') b.innerHTML = `<div class="sg-title">Post</div><div class="cal" style="border:0;padding:0"><div class="hd">${avatar({ hue: 210, emoji: '✦' }, 40, 'round')}<b>Proyek ${esc(t.sym)}</b><small>1d</small></div><div>Pernyataan resmi komunitas: roadmap, burn, dan partnership akan diumumkan minggu ini. (konten simulasi)</div></div><div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap"><button class="pill">${ico('globe', 14)} Website</button><button class="pill">${ico('x', 14)} Twitter</button><button class="pill">${ico('tg', 14)} Telegram</button></div><div class="sg-title">Cari di X</div><div style="display:flex;gap:8px"><button class="pill">${ico('search', 14)} Nama</button><button class="pill">${ico('search', 14)} Kontrak</button></div>`;
    else b.innerHTML = `<div class="sg-title" style="margin-top:4px">Indikator inti</div><div class="kvg"><div><small>Pajak Transaksi</small>${t.tax}%</div><div><small>10 Teratas</small>—</div><div><small>Bundler</small>—</div><div><small>Dompet Phishing</small>—</div><div><small>Rug Pull</small>${t.rug ? 'Risiko' : '0%'}</div><div><small>Sniper</small>—</div><div><small>Kepemilikan Dev</small>—</div><div><small>Dev telah dimigrasi</small>—</div></div><div class="mut" style="font-size:12px">“—” = belum tersedia (belum ada sumber data nyata).</div>
    <div class="sg-title">Transaksi Terbaru</div><div class="kvg">${[['1m', change(t, 60)], ['5m', change(t, 300)], ['1h', change(t, 3600)], ['24h', change(t, 86400)]].map(([k, v]) => `<div><small>${k}</small><span class="${cls(v)}">${pct(v, 2)}</span></div>`).join('')}</div><div class="kvg">${(() => { const m = getMetric('24h', t.n); return m ? `<div><small>Vol 24h</small>${usd(m.volume)}</div><div><small>Beli</small>${m.buys}/${usd(m.buyUsd)}</div><div><small>Jual</small>${m.sells}/${usd(m.sellUsd)}</div><div><small>Beli Bersih</small><span class="${cls(m.buyUsd - m.sellUsd)}">${usd(m.buyUsd - m.sellUsd)}</span></div>` : '<div><small>Vol 24h</small>—</div><div><small>Beli</small>—</div><div><small>Jual</small>—</div><div><small>Beli Bersih</small>—</div>'; })()}</div>
    <div class="sg-title">Audit Keamanan</div>${t.rug ? '<div class="alert">Token baru mungkin tidak terdeteksi perdagangan berbahaya. Perdagangan dengan hati-hati.</div>' : ''}<div class="mut" style="font-size:12px">Belum tersedia: mint, daftar hitam, kolam terbakar, dan konsentrasi pemegang belum memiliki sumber data nyata.</div>`;
  };
  draw();
}
