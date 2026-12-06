// wallet.js — You (Portfolio/Profile), Setor, Swap, Hadiah, Tarik
import { S, M, save, on, holdings, positions, equitySol, pnlSol, totalPnlSol, posValueSol, deposit, cancelOrder, rb58, short, rint } from '../core.js';
import { $, $$, h, ico, usd, num, pct, sol, ago, cls, avatar, sheet, pickSheet, tabs, toast, empty, esc, copy, rollNumber } from '../ui.js';
import { back } from '../main.js';
import { goToken } from './feed.js';

const topbar = (title, right = '') => `<div class="top"><button class="iconbtn l" data-back aria-label="Kembali">${ico('back', 22)}</button><h1>${title}</h1><span class="r">${right}</span></div>`;
const mainWallet = () => S.wallets.find((w) => w.id === S.settings.wallet) || S.wallets[0];

// ---------- QR-looking placeholder (NOT scannable; deterministic from address) ----------
export function qrCanvas(addr, px = 150) {
  const N = 29, c = document.createElement('canvas'); c.width = c.height = px; const g = c.getContext('2d'), m = px / N;
  let seed = 0; for (const ch of addr) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  g.fillStyle = '#fff'; g.fillRect(0, 0, px, px); g.fillStyle = '#000';
  const finder = (x, y) => { g.fillRect(x * m, y * m, 7 * m, 7 * m); g.fillStyle = '#fff'; g.fillRect((x + 1) * m, (y + 1) * m, 5 * m, 5 * m); g.fillStyle = '#000'; g.fillRect((x + 2) * m, (y + 2) * m, 3 * m, 3 * m); };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const inF = (x < 8 && y < 8) || (x > N - 9 && y < 8) || (x < 8 && y > N - 9); if (!inF && rnd() > 0.52) g.fillRect(x * m, y * m, m, m); }
  g.fillStyle = '#fff'; [[0, 0], [N - 8, 0], [0, N - 8]].forEach(([x, y]) => g.fillRect(x * m, y * m, 8 * m, 8 * m)); g.fillStyle = '#000';
  finder(0, 0); finder(N - 7, 0); finder(0, N - 7); return c;
}

// ---------- Setor ----------
export function openSetor(after) {
  const w = mainWallet();
  const s = sheet({
    title: 'Setor', body: `<div class="wcard" style="margin:0 0 12px"><div class="hrow" style="padding:4px 0">${ico('wallet', 20)}<b class="grow" style="font-size:17px">Transfer On-chain</b></div>
    <label class="lbl">Pilih Rantai</label><button class="field" style="width:100%;text-align:left">${'<span class="chain">≡</span>'}<span style="flex:1">Solana</span>${ico('down', 16)}</button>
    <p class="mut" style="font-size:12.5px;margin:10px 0">Alamat ini hanya mendukung setoran <b class="warn">SOL</b>, <b class="warn">USDC</b> di jaringan <b class="warn">Solana</b>. <b>Mode simulasi:</b> alamat dan QR di bawah adalah contoh dan tidak menerima dana sungguhan.</p>
    <label class="lbl">Alamat Penerimaan</label><div class="qbox" style="display:flex;gap:12px;background:var(--s2);border-radius:14px;padding:12px"><div id="qr" style="border-radius:8px;overflow:hidden;flex:none;line-height:0"></div><div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:6px"><span class="mut" style="font-size:12.5px">Dompet ▾ &nbsp; Saldo ≡ ${sol(S.sol, 3)}</span><span style="word-break:break-all;font-size:13px">${w.addr}</span><button class="pill" id="cp" style="align-self:flex-start">${ico('copy', 13)} Salin</button></div></div>
    <div class="chips" style="padding:12px 0 0"><button class="chip on">SOL</button><button class="chip">USDC</button></div></div>
    <button class="wcard hrow" id="sw" style="margin:0 0 12px;width:100%;text-align:left">${ico('swap', 20)}<div class="grow"><b>Swap</b><small>Tukar aset dari rantai lain ke SOL</small></div>${ico('right', 16)}</button>
    <div class="sec" style="padding:4px 0 8px">Dana simulasi (gratis)</div><div class="grid4">${[1, 5, 10, 50].map((v) => `<button class="opt" data-v="${v}">${v} SOL</button>`).join('')}</div>
    <div class="field" style="margin:10px 0 4px"><input id="dp" type="number" min="0" step="any" placeholder="Jumlah kustom" inputmode="decimal"><em>SOL</em></div>`,
    foot: '<button class="btn lime wide go">Klaim dana simulasi</button>', tall: true,
  });
  s.q('#qr').append(qrCanvas(w.addr, 118)); s.q('#cp').onclick = () => copy(w.addr); s.q('#sw').onclick = () => { s.close(); location.hash = '#/swap'; };
  let amt = 10; s.qa('.opt').forEach((b) => { b.classList.toggle('on', +b.dataset.v === 10); b.onclick = () => { amt = +b.dataset.v; s.q('#dp').value = ''; s.qa('.opt').forEach((x) => x.classList.toggle('on', x === b)); }; });
  s.q('#dp').oninput = (e) => { amt = +e.target.value; s.qa('.opt').forEach((x) => x.classList.remove('on')); };
  s.q('.go').onclick = () => { if (!(amt > 0)) return toast('Masukkan jumlah yang valid', 'err'); deposit(amt); toast(`Berhasil menyetor ${amt} SOL (simulasi)`, 'ok'); s.close(); after && after(); };
}

// ---------- series of total assets (sampled by the app) ----------
function lineChart(points, w = 340, hh = 150) {
  if (points.length < 2) points = [[Date.now() - 6e4, points[0]?.[1] ?? 0], [Date.now(), points[0]?.[1] ?? 0]];
  const ys = points.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys), rg = hi - lo || 1;
  const X = (i) => (i / (points.length - 1)) * w, Y = (v) => hh - 14 - ((v - lo) / rg) * (hh - 34);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(' ');
  const up = ys[ys.length - 1] >= ys[0], col = up ? 'var(--up)' : 'var(--dn)';
  return `<svg viewBox="0 0 ${w} ${hh}" style="width:100%;height:${hh}px;display:block"><defs><linearGradient id="lg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${up ? '#4be37f' : '#ff5a82'}" stop-opacity=".28"/><stop offset="1" stop-color="${up ? '#4be37f' : '#ff5a82'}" stop-opacity="0"/></linearGradient></defs><path d="${d} L${w} ${hh} L0 ${hh}Z" fill="url(#lg)"/><path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"><animate attributeName="stroke-dashoffset" from="1" to="0" dur=".9s" fill="freeze"/></path><circle cx="${X(points.length - 1)}" cy="${Y(ys[ys.length - 1])}" r="4" fill="${col}"/></svg>`;
}
const PERIOD_MS = { '24h': 864e5, '7d': 6048e5, '30d': 2592e6, All: Infinity };

// ---------- You ----------
export function profile() {
  const el = h(`<div class="page"><div class="scroll pad-nav" id="sc"></div></div>`); const sc = $('#sc', el);
  let view = S.settings.youView || 'portfolio', wOpen = true, tab = 'hold', ptab = 'pnl', period = '7d', sort = 'pnl', pos = 'open', apd = 'All';
  const setView = (v) => { view = v; S.settings.youView = v; save(); draw(); };
  const stats = () => {
    const pn = totalPnlSol(), invested = positions().reduce((a, p) => a + p.invested, 0), unreal = holdings().reduce((a, p) => a + posValueSol(p) - (p.invested - p.sold), 0);
    const wins = positions().filter((p) => pnlSol(p) > 0).length, tot = positions().filter((p) => p.sells > 0 || p.qty > 0).length; return { pn, invested, unreal, wins, tot };
  };
  const seg = (v) => `<div class="seg"><button data-v="profile" class="${v === 'profile' ? 'on' : ''}">Profile</button><button data-v="portfolio" class="${v === 'portfolio' ? 'on' : ''}">Portfolio</button></div>`;
  const drawPortfolio = () => {
    const eq = equitySol(), st = stats(), w = mainWallet();
    sc.innerHTML = `<div class="banner">${seg('portfolio')}<div class="bal"><small>Total saldo ${ico('eye', 14)}</small><b id="bt">${usd(eq * M.solUsd)}</b><small>≡ ${sol(eq, 4)}</small></div></div>
    <div class="acts"><button class="btn g" id="dep">${ico('arrowdown', 15)} Setor</button><button class="btn ghost" id="swp">${ico('swap', 15)} Swap</button><button class="btn ghost hot-b" id="rw">${ico('gift', 15)} Hadiah</button><button class="btn ghost" id="mr" style="padding:0 12px">${ico('more', 18)}</button></div>
    <div class="wcard"><div class="wh"><button id="wsel" style="display:flex;gap:6px;align-items:center">${ico('wallet', 14)} ${esc(w.name)} ▾</button><span style="display:flex;gap:10px;align-items:center">≡ ${holdings().length} <button id="wt">${ico(wOpen ? 'up' : 'down', 16)}</button></span></div>
    ${wOpen ? `<div class="hrow" style="padding:14px 0 6px">${avatar({ hue: 190, emoji: '🧑‍🚀' }, 44, 'round')}<div class="grow"><b>${short(w.addr, 4, 4)} ${ico('copy', 12)}</b><small>Pengikut 0 &nbsp;Renamed 0</small></div><button class="pill" style="color:var(--blue)" id="lx">${ico('x', 12)} Link X</button></div>
    <div class="chips" style="padding:6px 0">${[['pnl', 'PnL'], ['ana', 'Analysis'], ['dist', 'Distribusi'], ['phi', 'Pemeriksa']].map(([k, l]) => `<button class="chip ${ptab === k ? 'on' : ''}" data-p="${k}">${l}</button>`).join('')}<button class="chip" id="per">${period} ▾</button></div>${ptabHtml(st)}` : ''}</div>
    <div id="tabs"></div><div id="tc"></div>`;
    rollNumber($('#bt', sc), 'equity', eq * M.solUsd, (v) => usd(v));
    const tb = tabs([{ k: 'hold', l: 'Kepemilikan' }, { k: 'act', l: 'Aktivitas' }, { k: 'hist', l: 'Riwayat' }, { k: 'ord', l: 'Pesanan' }, { k: 'call', l: 'Callouts' }, { k: 'dev', l: 'Token Dev (0)' }], tab, { cls: 'sm', onChange: (k) => { tab = k; drawTab(); } }); $('#tabs', sc).append(tb); drawTab();
  };
  const ptabHtml = ({ pn, unreal, wins, tot, invested }) => {
    if (ptab === 'pnl') return `<div class="stat"><span>Total PnL</span><b class="${cls(pn)}">${pn >= 0 ? '+' : ''}${sol(pn, 4)} SOL (${invested ? pct((pn / invested) * 100, 2) : '0.00%'})</b></div><div class="stat"><span>Keuntungan Belum Direalisasi</span><b>${sol(unreal, 4)} SOL</b></div><div class="stat"><span>Realized PnL</span><b>${sol(pn - unreal, 4)} SOL</b></div><div class="stat"><span>Tingkat Kemenangan</span><b>${tot ? Math.round((wins / tot) * 100) : 0}%</b></div><button class="btn ghost wide" id="cal" style="margin-top:8px">${ico('doc', 15)} Kalender Laba Rugi</button>`;
    if (ptab === 'ana') return `<div class="stat"><span>${period} TXs</span><b>${S.trades.length} (<span class="up">${S.trades.filter((x) => x.side === 'buy').length}</span>/<span class="dn">${S.trades.filter((x) => x.side === 'sell').length}</span>)</b></div><div class="stat"><span>Total Biaya</span><b>${sol(positions().reduce((a, p) => a + p.fees, 0), 4)} SOL</b></div><div class="stat"><span>Vol</span><b>${usd(S.trades.reduce((a, x) => a + x.usd, 0))}</b></div>`;
    if (ptab === 'dist') { const b = [0, 0, 0, 0, 0]; positions().forEach((p) => { const r = p.invested ? (pnlSol(p) / p.invested) * 100 : 0; b[r > 500 ? 0 : r > 200 ? 1 : r > 0 ? 2 : r > -50 ? 3 : 4]++; }); return ['>500%', '200% - 500%', '0% - 200%', '-50% - 0%', '< -50%'].map((l, i) => `<div class="stat"><span><span style="color:${i < 3 ? 'var(--up)' : 'var(--dn)'}">●</span> ${l}</span><b>${b[i]}</b></div>`).join(''); }
    return `<div class="stat"><span>Tidak Dijual</span><b class="up">${holdings().filter((p) => p.sells === 0).length}</b></div><div class="stat"><span>Beli/Jual dalam 10 Detik</span><b>0</b></div>`;
  };
  const holdRow = (p) => { const v = posValueSol(p), pn = pnlSol(p); return `<div class="hrow" data-tk="${p.id}">${avatar(p, 42)}<div class="grow"><b>${esc(p.sym)}</b><small>${ago(p.lastAt || p.openedAt)}</small></div><div class="rt"><b>${usd(v * M.solUsd)}</b><small>${usd(p.invested * M.solUsd)}</small></div><div class="rt" style="width:92px"><b class="${cls(pn)}">${pn >= 0 ? '+' : ''}${usd(pn * M.solUsd)}</b><small class="${cls(pn)}">${pct(p.invested ? (pn / p.invested) * 100 : 0, 2)}</small></div></div>`; };
  const drawTab = () => {
    const c = $('#tc', sc);
    if (tab === 'hold') {
      const hs = holdings().sort((a, b) => (sort === 'pnl' ? pnlSol(b) - pnlSol(a) : sort === 'bal' ? posValueSol(b) - posValueSol(a) : b.lastAt - a.lastAt));
      c.innerHTML = `<div class="tb" style="padding-top:12px"><button class="pill" id="srt">↓ Pengurutan ${{ pnl: 'PnL', bal: 'Saldo', last: 'Terakhir Aktif' }[sort]} ▾</button></div><div class="rowh"><span>Token / Terakhir Aktif</span><span>Saldo / Dibeli</span><span>PnL</span></div>` + (hs.length ? `<div class="list">${hs.map(holdRow).join('')}</div>` : empty('Belum ada kepemilikan — mulai trading di Parit'));
      $('#srt', c)?.addEventListener('click', () => pickSheet({ title: 'Urutkan', value: sort, options: [['last', 'Terakhir Aktif'], ['bal', 'Saldo'], ['pnl', 'PnL']].map(([v, l]) => ({ v, l })), onPick: (v) => { sort = v; drawTab(); } }));
    } else if (tab === 'act') c.innerHTML = S.trades.length ? `<div class="list">${S.trades.slice(0, 60).map((x) => `<div class="hrow" data-tk="${x.tid}">${avatar(x, 40)}<div class="grow"><b>${esc(x.sym)}</b><small>${ago(x.at)} lalu · MC ${usd(x.mc)}</small></div><div class="rt"><b class="${x.side === 'buy' ? 'up' : 'dn'}">${x.side === 'buy' ? 'Beli' : 'Jual'} ${sol(x.sol, 4)} SOL</b><small>${usd(x.usd)}</small></div></div>`).join('')}</div>` : empty();
    else if (tab === 'hist') { const cl = positions().filter((p) => p.qty === 0 && p.sells > 0); c.innerHTML = cl.length ? `<div class="list">${cl.map((p) => `<div class="hrow" data-tk="${p.id}">${avatar(p, 40)}<div class="grow"><b>${esc(p.sym)}</b><small>Dibeli ${sol(p.invested, 3)} · Dijual ${sol(p.sold, 3)} SOL</small></div><div class="rt"><b class="${cls(pnlSol(p))}">${pnlSol(p) >= 0 ? '+' : ''}${sol(pnlSol(p), 4)} SOL</b></div></div>`).join('')}</div>` : empty(); }
    else if (tab === 'ord') c.innerHTML = S.orders.length ? `<div class="list">${S.orders.map((o) => { const t = M.tokens.get(o.tid); return `<div class="hrow"><div class="grow"><b>${t ? esc(t.sym) : '—'}</b><small>${o.side === 'buy' ? 'Beli' : 'Jual'} saat MC ${o.cond} ${usd(o.mc)}</small></div><button class="btn ghost sm" data-x="${o.id}">Batalkan</button></div>`; }).join('')}</div>` : empty();
    else if (tab === 'call') c.innerHTML = `<div class="callbest"><div class="seg" style="width:170px"><button>Minggu Ini</button><button class="on">Bulan Ini</button></div><div class="cb"><div><small>BEST MULTIPLE</small><b>${S.trades.length ? '1x' : '--'}</b></div><div style="text-align:right"><small>Avg</small>1x<br><small>Hit 2x+</small>0%</div></div></div>${empty('Belum ada callout')}`;
    else c.innerHTML = `<div class="devcard"><div class="mut" style="font-size:12.5px">Migrated</div><b style="font-size:30px">0%</b><div class="mut" style="font-size:12px">Non Migrated / Migrated <b>0 / 0</b></div></div>${empty('Belum ada token yang dibuat')}`;
    $$('[data-tk]', c).forEach((r) => (r.onclick = () => goToken(r.dataset.tk))); $$('[data-x]', c).forEach((b) => (b.onclick = () => { cancelOrder(b.dataset.x); drawTab(); }));
  };
  const drawProfile = () => {
    const eq = equitySol() * M.solUsd, hist = (S.eqHist || []).filter((p) => Date.now() - p[0] <= PERIOD_MS[apd]), first = hist[0]?.[1] ?? eq, delta = eq - first, w = mainWallet();
    const pnlUsd = totalPnlSol() * M.solUsd;
    sc.innerHTML = `<div class="cover">${seg('profile')}<button class="iconbtn cvr l" id="cfg" aria-label="Pengaturan">${ico('gear', 20)}</button><button class="iconbtn cvr r" id="shr" aria-label="Bagikan">${ico('share', 20)}</button><span class="cav">${avatar({ hue: 270, emoji: '👾' }, 76, 'round')}<i class="ed">${ico('edit', 12)}</i></span><button class="gift" id="gf">${ico('gift', 14)} Hadiah</button></div>
    <div class="pinfo"><h2>${esc(S.profile.display.toUpperCase())}</h2><div class="mut">@${esc(S.profile.username)}</div><button class="pill" id="lx" style="margin:10px 0;color:var(--blue)">${ico('x', 12)} Hubungkan X</button><div class="mut" style="font-size:13px">Mengikuti <b style="color:var(--tx)">0</b> &nbsp; Followers <b style="color:var(--tx)">0</b></div><div class="mut" style="font-size:12.5px;margin-top:6px">${ico('refresh', 12)} ${S.trades.length ? Math.max(1, Math.round((Date.now() - S.trades[S.trades.length - 1].at) / 60000)) + 'm' : '0m'} avg.hold &nbsp; ${ico('chart', 12)} ${S.trades.length} trades &nbsp; ${ico('doc', 12)} joined ${new Date(S.joined ||= Date.now()).toISOString().slice(0, 7).replace('-', '/')}</div></div>
    <div class="ta"><div style="display:flex;justify-content:space-between;align-items:center"><span class="mut">Total assets ▾</span><div class="seg sm">${['24h', '7d', '30d', 'All'].map((p) => `<button data-ap="${p}" class="${apd === p ? 'on' : ''}">${p}</button>`).join('')}</div></div><b class="big2" id="ta">${usd(eq)}</b><div class="${cls(delta)}" style="font-size:13px">${delta >= 0 ? '+' : '-'}${usd(Math.abs(delta))} <span class="mut">${apd}</span></div>${lineChart(hist.length ? hist : [[Date.now(), eq]])}</div>
    <div class="wcard balc"><div class="hrow" style="padding:0">${ico('wallet', 22)}<div class="grow"><small>Balance</small><b style="font-size:18px">${usd(eq)}</b></div><button class="btn lime sm" id="dep2">${ico('arrowdown', 13)} Deposit</button><button class="iconbtn" id="mr2" style="background:var(--s3)">${ico('more', 18)}</button></div></div>
    <div id="ptabs"></div><div id="pc"></div>`;
    rollNumber($('#ta', sc), 'pf-eq', eq, (v) => usd(v));
    const pt = tabs([{ k: 'pos', l: 'Posisi' }, { k: 'call', l: 'Callouts' }], 'pos', { onChange: (k) => { $('#pc', sc).innerHTML = k === 'pos' ? posHtml() : empty('Belum ada callout'); bindPos(); } }); $('#ptabs', sc).append(pt);
    $('#pc', sc).innerHTML = posHtml(); bindPos(); void pnlUsd; void w;
  };
  const posHtml = () => { const list = positions().filter((p) => (pos === 'open' ? p.qty > 0 : p.qty === 0 && p.sells > 0)); return `<div class="chips" style="padding:12px 14px"><button class="chip ${pos === 'open' ? 'on' : ''}" data-pos="open">Terbuka</button><button class="chip ${pos === 'closed' ? 'on' : ''}" data-pos="closed">Ditutup</button></div>${list.length ? `<div class="list">${list.map(holdRow).join('')}</div>` : empty('Tidak Ada Aset')}`; };
  const bindPos = () => { $$('[data-pos]', sc).forEach((b) => (b.onclick = () => { pos = b.dataset.pos; $('#pc', sc).innerHTML = posHtml(); bindPos(); })); $$('[data-tk]', sc).forEach((r) => (r.onclick = () => goToken(r.dataset.tk))); };
  const draw = () => (view === 'profile' ? drawProfile() : drawPortfolio());
  draw();
  sc.addEventListener('click', (e) => {
    const sv = e.target.closest('.seg [data-v]'); if (sv) return setView(sv.dataset.v);
    const ap = e.target.closest('[data-ap]'); if (ap) { apd = ap.dataset.ap; return drawProfile(); }
    if (e.target.closest('#dep, #dep2')) return openSetor(draw);
    if (e.target.closest('#swp')) return (location.hash = '#/swap');
    if (e.target.closest('#rw, #gf')) return (location.hash = '#/gift');
    if (e.target.closest('#mr, #mr2')) return moreSheet();
    if (e.target.closest('#cfg')) return (location.hash = '#/settings');
    if (e.target.closest('#shr')) return copy(location.href);
    if (e.target.closest('#wt')) { wOpen = !wOpen; return draw(); }
    if (e.target.closest('#wsel')) return pickSheet({ title: 'Pilih Dompet', right: '<span>Pengelola Dompet</span>', value: S.settings.wallet, options: S.wallets.map((w) => ({ v: w.id, l: `${esc(w.name)}${w.tag ? ' · ' + esc(w.tag) : ''}`, sub: short(w.addr) })), onPick: (v) => { S.settings.wallet = v; save(); draw(); }, closeLabel: 'Batal' });
    if (e.target.closest('#lx')) return (location.hash = '#/settings/profile');
    if (e.target.closest('#cal')) return calendarSheet();
    if (e.target.closest('#per')) return pickSheet({ title: 'Periode', value: period, options: ['1d', '7d', '30d', 'Semua'].map((v) => ({ v, l: v })), onPick: (v) => { period = v; draw(); }, closeLabel: '' });
    const p = e.target.closest('[data-p]'); if (p) { ptab = p.dataset.p; draw(); }
  });
  const off = on('tick', (n) => { if (n % 2 === 0 && !$('.sheet-wrap') && view === 'portfolio') { const y = sc.scrollTop; draw(); sc.scrollTop = y; } else if (n % 3 === 0 && !$('.sheet-wrap') && view === 'profile') { const y = sc.scrollTop; drawProfile(); sc.scrollTop = y; } });
  return { el, destroy: off };
}
function calendarSheet() {
  const days = [...Array(28)].map((_, i) => { const d = new Date(Date.now() - (27 - i) * 864e5); const v = S.trades.filter((x) => new Date(x.at).toDateString() === d.toDateString()); const net = v.reduce((a, x) => a + (x.side === 'sell' ? x.sol : -x.sol), 0); return { d, net, n: v.length }; });
  sheet({ title: 'Kalender Laba Rugi', body: `<div class="grid4" style="grid-template-columns:repeat(7,1fr);gap:6px;padding-bottom:14px">${days.map((x) => `<div style="aspect-ratio:1;border-radius:8px;display:grid;place-items:center;font-size:11px;background:${x.n ? (x.net >= 0 ? 'rgba(75,227,127,.2)' : 'rgba(255,90,130,.2)') : 'var(--s2)'};color:${x.n ? (x.net >= 0 ? 'var(--up)' : 'var(--dn)') : 'var(--tx3)'}">${x.d.getDate()}</div>`).join('')}</div>` });
}
function moreSheet() {
  const it = (ic, l, k) => `<button data-k="${k}"><span style="width:46px;height:46px;border-radius:14px;background:var(--s2);display:grid;place-items:center">${ico(ic, 22)}</span>${l}</button>`;
  const s = sheet({ title: 'Lebih', body: `<div class="sec" style="padding:0 0 8px">Setoran & Penarikan</div><div class="more-grid">${it('arrowup', 'Tarik', 'wd')}${it('swap', 'Transfer', 'tr')}${it('wallet', 'Consolidate', 'na')}${it('menu', 'Distribute', 'na')}</div><div class="sec" style="padding:0 0 8px">Hadiah</div><div class="more-grid">${it('user', 'Undangan', 'rw')}${it('star', 'Poin', 'rw')}${it('doc', 'Tarik sewa', 'na')}${it('gift', 'Creator Rewards', 'gf')}</div><div class="sec" style="padding:0 0 8px">Lainnya</div><div class="more-grid">${it('key', 'AI Key', 'na')}${it('wallet', 'GMGN Card', 'na')}</div>` });
  s.qa('[data-k]').forEach((b) => (b.onclick = () => { s.close(); const k = b.dataset.k; if (k === 'wd' || k === 'tr') location.hash = '#/withdraw'; else if (k === 'rw') location.hash = '#/rewards'; else if (k === 'gf') location.hash = '#/gift'; else toast('Fitur ini tidak tersedia dalam simulasi'); }));
}

// ---------- Swap ----------
const SWAP_TOKENS = { SOL: { n: 'SOL', ch: 'Solana', g: 'linear-gradient(135deg,#9945ff,#14f195)' }, USDC: { n: 'USDC', ch: 'Solana', g: '#2775ca' }, USDT: { n: 'USDT', ch: 'Solana', g: '#26a17b' }, USD1: { n: 'USD1', ch: 'Solana', g: '#e0a82e' } };
const bal = (k) => (k === 'SOL' ? S.sol : (S.stable ||= { USDC: 0, USDT: 0, USD1: 0 })[k] || 0);
const setBal = (k, v) => { if (k === 'SOL') S.sol = v; else (S.stable ||= { USDC: 0, USDT: 0, USD1: 0 })[k] = v; };
const rate = (a, b) => (a === 'SOL' ? M.solUsd : b === 'SOL' ? 1 / M.solUsd : 1) * 0.998;
export function swap() {
  let from = 'SOL', to = 'USDC', amt = 0;
  const el = h(`<div class="page">${topbar('Swap', `<button class="iconbtn" id="hist">${ico('refresh', 20)}</button>`)}<div class="scroll" id="b" style="padding:0 14px 20px"></div></div>`);
  $('[data-back]', el).onclick = () => back('#/you');
  const draw = () => {
    const b = $('#b', el), have = bal(from), out = amt * rate(from, to), pctv = have ? Math.min(100, (amt / have) * 100) : 0;
    b.innerHTML = `<div class="swc"><div class="sw1"><span>${ico('wallet', 14)} ${esc(mainWallet().name)} ${short(mainWallet().addr, 6, 4)} ▾</span><span>${sol(have, 4)} ${from}</span></div><div class="sw2"><button class="pill tkp" data-pick="from"><i class="tkd" style="background:${SWAP_TOKENS[from].g}"></i><b>${from}</b> ▾</button><input id="am" type="number" min="0" step="any" inputmode="decimal" placeholder="0" value="${amt || ''}"></div>
    <input id="sl" type="range" min="0" max="100" step="1" value="${pctv}" aria-label="Persentase saldo"><div class="ticks"><span>0%</span><span>25%</span><span>50%</span><span>75%</span><span>100%</span></div></div>
    <div style="display:grid;place-items:center;margin:-10px 0"><button class="iconbtn" id="flip" style="background:var(--s3);z-index:2;width:38px;height:38px">${ico('arrowdown', 18)}</button></div>
    <div class="swc"><div class="sw1"><span>${ico('wallet', 14)} ${short(mainWallet().addr, 6, 4)} ▾</span><span>${sol(bal(to), 4)} ${to}</span></div><div class="sw2"><button class="pill tkp" data-pick="to"><i class="tkd" style="background:${SWAP_TOKENS[to].g}"></i><b>${to}</b> ▾</button><b class="swo">${out ? out.toFixed(to === 'SOL' ? 6 : 4) : '0'}</b></div></div>
    <button class="btn white wide" id="go" style="margin-top:16px" ${amt > 0 ? '' : 'disabled'}>Konfirmasi</button><div class="sw1" style="margin-top:14px"><span>Penyedia</span><span>Simulasi ▾ · kurs 1 SOL = ${usd(M.solUsd)}</span></div>`;
    $('#am', b).oninput = (e) => { amt = Math.max(0, +e.target.value); const sl = $('#sl', b); sl.value = have ? Math.min(100, (amt / have) * 100) : 0; $('.swo', b).textContent = amt ? (amt * rate(from, to)).toFixed(to === 'SOL' ? 6 : 4) : '0'; $('#go', b).disabled = !(amt > 0); };
    $('#sl', b).oninput = (e) => { amt = +(have * (+e.target.value / 100)).toFixed(6); $('#am', b).value = amt || ''; $('.swo', b).textContent = amt ? (amt * rate(from, to)).toFixed(to === 'SOL' ? 6 : 4) : '0'; $('#go', b).disabled = !(amt > 0); };
    $('#flip', b).onclick = () => { [from, to] = [to, from]; amt = 0; draw(); };
    $$('[data-pick]', b).forEach((x) => (x.onclick = () => tokenSheet(x.dataset.pick)));
    $('#go', b).onclick = (e) => { if (!(amt > 0)) return; if (amt > have + 1e-12) return toast(`Saldo ${from} tidak cukup`, 'err'); const o = amt * rate(from, to); setBal(from, have - amt); setBal(to, bal(to) + o); (S.swaps ||= []).unshift({ at: Date.now(), from, to, amt, out: o }); save(); toast(`Swap ${sol(amt, 4)} ${from} → ${o.toFixed(4)} ${to}`, 'ok'); amt = 0; draw(); };
  };
  const tokenSheet = (side) => {
    const chains = ['Solana', 'BSC', 'Robinhood', 'Base', 'HyperEVM', 'Ethereum', 'X Layer'];
    const s = sheet({ title: 'Pilih token', body: `<div class="chips" style="padding:0 0 12px">${chains.map((c, i) => `<button class="chip ${i === 0 ? 'on' : ''}" data-c="${c}">${c}</button>`).join('')}</div><div id="tl"></div>`, tall: true });
    const list = (c) => { s.q('#tl').innerHTML = c === 'Solana' ? Object.values(SWAP_TOKENS).map((t) => `<button class="radio ${(side === 'from' ? from : to) === t.n ? 'on' : ''}" data-t="${t.n}" style="margin-bottom:10px"><span style="display:flex;gap:10px;align-items:center"><i class="tkd" style="background:${t.g};width:34px;height:34px"></i><span><b>${t.n}</b><small>${t.ch} Rantai</small></span></span><span style="display:flex;gap:12px;align-items:center">${sol(bal(t.n), 4)}<i></i></span></button>`).join('') : empty(`${c}: tidak tersedia di simulasi`); s.qa('[data-t]').forEach((x) => (x.onclick = () => { const t = x.dataset.t; if (side === 'from') { if (t === to) to = from; from = t; } else { if (t === from) from = to; to = t; } amt = 0; s.close(); draw(); })); };
    s.qa('[data-c]').forEach((x) => (x.onclick = () => { s.qa('[data-c]').forEach((y) => y.classList.toggle('on', y === x)); list(x.dataset.c); })); list('Solana');
  };
  $('#hist', el).onclick = () => sheet({ title: 'Riwayat Swap', body: (S.swaps || []).length ? `<div class="list">${S.swaps.slice(0, 30).map((x) => `<div class="hrow"><div class="grow"><b>${sol(x.amt, 4)} ${x.from} → ${x.out.toFixed(4)} ${x.to}</b><small>${ago(x.at)} lalu</small></div></div>`).join('')}</div>` : empty('Belum ada swap') });
  draw(); return { el };
}

// ---------- Hadiah ----------
export function gift() {
  const code = (S.refCode ||= rb58(8)), link = location.origin + location.pathname + '?ref=' + code;
  const el = h(`<div class="page">${topbar('Hadiah')}<div class="scroll" id="b"><div class="gh"><div><small>Total hadiah</small><b>$${(S.rewards.total || 0).toFixed(0)}</b><small style="margin-top:14px">Menunggu diklaim</small><b>$0</b></div><div class="coin"><i></i><span>$</span></div></div>
  <div class="grid2" style="padding:12px 14px;gap:12px"><button class="wcard rc" data-go="#/rewards" style="margin:0"><div>${ico('user', 18)} <b>Referral</b></div><b style="font-size:22px;display:block;margin:8px 0">$0</b><small class="mut">Lihat detail ›</small></button><button class="wcard rc" data-go="#/rewards" style="margin:0"><div>${ico('chat', 18)} <b>Callout</b></div><b style="font-size:22px;display:block;margin:8px 0">$0</b><small class="mut">Lihat detail ›</small></button></div>
  <div class="wcard" style="margin:0 14px"><div class="hrow" style="padding:6px 0"><div class="grow"><small>Kode Undangan</small><b style="font-size:20px;letter-spacing:.5px">${code} ${ico('edit', 13)}</b></div><button class="btn white sm" data-cp="${code}">Salin</button></div><div class="hrow" style="padding:6px 0"><div class="grow" style="min-width:0"><small>Tautan Undangan</small><b style="font-size:17px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(link.replace(/^https?:\/\//, ''))}</b></div><button class="btn white sm" data-cp="${esc(link)}">Salin</button></div></div>
  <div class="shr">${[['x', 'X'], ['tg', 'Telegram'], ['grid', 'Kode QR'], ['more', 'Lainnya']].map(([i, l]) => `<button data-sh="${l}"><span>${i === 'grid' ? '▦' : ico(i, 22)}</span>${l}</button>`).join('')}</div></div></div>`);
  $('[data-back]', el).onclick = () => back('#/you');
  el.addEventListener('click', (e) => { const g = e.target.closest('[data-go]'); if (g) return (location.hash = g.dataset.go); const c = e.target.closest('[data-cp]'); if (c) return copy(c.dataset.cp); const s = e.target.closest('[data-sh]'); if (s) { if (s.dataset.sh === 'Lainnya' && navigator.share) navigator.share({ url: link, title: 'GMGN Clone' }).catch(() => {}); else copy(link); } });
  return { el };
}

// ---------- Tarik ----------
export function withdraw() {
  let tk = 'SOL';
  const el = h(`<div class="page">${topbar('Tarik')}<div class="scroll" style="padding:14px"><div class="alert" style="background:var(--s2);color:var(--tx2)">${ico('info', 14)} Penarikan hanya simulasi — dana virtual tidak keluar ke dompet sungguhan.</div><label class="lbl">Dari</label><div class="field"><span>${short(mainWallet().addr)}</span><span style="flex:1"></span><button id="tk" class="pill"></button></div><label class="lbl">Jumlah <span style="float:right" id="bl"></span></label><div class="field"><input id="a" type="number" step="any" placeholder="0"><button id="mx" class="pill">MAX</button></div><label class="lbl">Alamat penerima</label><div class="field"><input id="ad" placeholder="Alamat dompet Solana"></div><button class="btn white wide" id="go" style="margin-top:18px">Tarik</button></div></div>`);
  $('[data-back]', el).onclick = () => back('#/you');
  const upd = () => { $('#bl', el).textContent = `Saldo ${bal(tk).toFixed(4)} ${tk}`; $('#tk', el).textContent = tk + ' ▾'; }; upd();
  $('#tk', el).onclick = () => pickSheet({ title: 'Pilih token', value: tk, options: Object.keys(SWAP_TOKENS).map((v) => ({ v, l: v })), onPick: (v) => { tk = v; upd(); }, closeLabel: '' });
  $('#mx', el).onclick = () => ($('#a', el).value = bal(tk));
  $('#go', el).onclick = () => { const v = +$('#a', el).value; if (!(v > 0) || v > bal(tk)) return toast('Jumlah tidak valid / saldo kurang', 'err'); if ($('#ad', el).value.trim().length < 8) return toast('Isi alamat penerima', 'err'); setBal(tk, bal(tk) - v); save(); toast(`Penarikan ${v} ${tk} berhasil (simulasi)`, 'ok'); back('#/you'); };
  return { el };
}
