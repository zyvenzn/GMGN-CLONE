// account.js — You/Portfolio, Settings (+sub pages), Rewards, Withdraw
import { S, M, save, on, holdings, positions, equityUsdc, pnlUsdc, totalPnlUsdc, posValueUsdc, resetAll, sync, refreshPortfolio, FEE_PCT, TPSL_OPTIONS, rb58, short, rint, rnd, pick } from '../core.js';
import { $, $$, h, ico, usd, num, pct, amt, ago, ageStr, cls, avatar, chainDot, sheet, pickSheet, confirmSheet, tabs, toast, toggle, bindToggles, empty, esc, copy } from '../ui.js';
import { back, applyTheme } from '../main.js';
import { openDeposit, goToken } from './feed.js';
import { signOut, user } from '../api.js';
import { analyze, balanceSeries } from '../analytics.js';

const topbar = (title, right = '', fb = '#/you') => `<div class="top"><button class="iconbtn l" data-back aria-label="Kembali">${ico('back', 22)}</button><h1>${title}</h1><span class="r">${right}</span></div>`;
function subPage(title, body, bind, { right = '', fb = '#/settings' } = {}) {
  const el = h(`<div class="page">${topbar(title, right)}<div class="scroll" id="b">${body}</div></div>`);
  $('[data-back]', el).onclick = () => back(fb); bind && bind(el); return { el };
}

// ---------------- Profile / Portfolio ----------------
const stateBanner = () => (sync.error ? `<div class="alert" style="margin:8px 14px">Gagal memuat saldo dari server: ${esc(sync.error.message)} <button class="pill" id="rt">Coba lagi</button></div>`
  : !sync.loaded ? '<div class="alert" style="margin:8px 14px">Memuat saldo dari server…</div>' : '');
export function profile() {
  const el = h(`<div class="page"><div class="scroll pad-nav" id="sc"></div></div>`); const sc = $('#sc', el);
  let top = 'bal', tab = 'hold', sort = 'pnl';
  const usdF = (v) => (v < 0 ? '-' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dash = '<b>—</b>', fnum = (v, d = 2) => (v === null || v === undefined || Number.isNaN(v) ? dash : `<b>${v === Infinity ? '∞' : v.toFixed(d)}</b>`);
  const fpct = (v, signed = false) => (v === null ? dash : `<b class="${signed ? cls(v) : ''}">${signed && v > 0 ? '+' : ''}${v.toFixed(1)}%</b>`);
  const fusd = (v) => (v === null ? dash : `<b class="${cls(v)}">${v > 0 ? '+' : ''}${amt(v, 2)}</b>`);
  const info = (t) => `<span class="ic-i" title="${esc(t)}">${ico('info', 14)}</span>`;
  const row = (l, v, tip) => `<div class="kv"><span>${l}${tip ? ' ' + info(tip) : ''}</span>${v}</div>`;
  const chart = () => {
    if (!S.trades.length) return `<div class="chartbox empty"><span class="mut">Belum ada transaksi — grafik saldo muncul setelah trade pertama.</span></div>`;
    const pts = balanceSeries(S.trades, S.usdc), vs = pts.map((x) => x.v), lo = Math.min(...vs), hi = Math.max(...vs), rg = hi - lo || 1, W = 340, H = 150;
    const xy = pts.map((x, i) => `${(i / Math.max(1, pts.length - 1)) * W},${H - 12 - ((x.v - lo) / rg) * (H - 28)}`).join(' ');
    return `<div class="chartbox"><div class="cb-h"><span>Saldo USDC setelah tiap transaksi</span><b>${amt(S.usdc, 2)}</b></div><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Grafik saldo"><polyline fill="none" stroke="var(--blue)" stroke-width="2" vector-effect="non-scaling-stroke" points="${xy}"/></svg><div class="cb-f"><span>${amt(lo, 2)}</span><span>${amt(hi, 2)}</span></div></div>`;
  };
  const tblHead = (first) => `<div class="tr h"><span>${first}</span><span>TRADES</span><span>WR %</span><span>MED %</span><span>PNL</span></div>`;
  const tblRows = (rows) => rows.map((r) => `<div class="tr"><span>${r.label}</span><span>${r.trades}</span><span>${r.wr === null ? '—' : r.wr.toFixed(0)}</span><span>${r.med === null ? '—' : r.med.toFixed(0)}</span><span class="${r.pnl === null ? '' : cls(r.pnl)}">${r.pnl === null ? '—' : amt(r.pnl, 2)}</span></div>`).join('');
  const perf = () => {
    const A = analyze(S.trades), e = A.edge, mx = Math.max(1, ...A.bins);
    const note = S.trades.length >= 100 ? 'Berdasarkan 100 transaksi terakhir.' : `Berdasarkan ${S.trades.length} transaksi.`;
    const hist = `<div class="hist">${A.bins.map((n, i) => `<i class="${i < 5 ? 'r' : 'g'}" style="height:${n ? Math.max(8, (n / mx) * 100) : 4}%;opacity:${n ? 1 : .35}"></i>`).join('')}</div><div class="hist-l"><span>&lt; -90%</span><span>0%</span><span>&gt; 1000%</span></div>`;
    return `<div class="chips-row"><button class="chip on">USDC</button></div><div class="pcard"><div class="ph"><b>Edge Card</b></div>
      ${row('Win Rate', fpct(e.winRate), 'Persentase transaksi jual yang menghasilkan laba.')}${row('Profit Factor', fnum(e.profitFactor), 'Total laba dibagi total rugi.')}
      ${row('Payoff (med W / med L)', fnum(e.payoff), 'Median return transaksi menang dibagi median return transaksi kalah.')}${row('Value at Risk (95%)', fpct(e.var95, true), 'Return persentil ke-5 per transaksi jual. Perlu ≥10 transaksi jual.')}
      ${row('CVaR 95 (tail mean)', fpct(e.cvar95, true), 'Rata-rata return pada ekor terburuk 5%. Perlu ≥10 transaksi jual.')}${row('Max Drawdown', e.maxDrawdown === null ? dash : `<b class="dn">${e.maxDrawdown > 0 ? '−' : ''}${amt(e.maxDrawdown, 2)} USDC</b>`, 'Penurunan terbesar dari puncak PnL terealisasi kumulatif.')}${hist}</div>
      <div class="pcard"><div class="ph"><b>Hold-Time Alpha</b> ${info('Hasil transaksi jual berdasarkan lama menahan (FIFO).')}</div>${tblHead('HOLD')}${tblRows(A.hold)}</div>
      <div class="pcard"><div class="ph"><b>Size Discipline</b> ${info('Hasil berdasarkan ukuran beli (USDC) pada lot yang dijual.')}</div>${tblHead('USDC IN')}${tblRows(A.size)}<div class="sep"></div>
      ${row('Single buy', `<b>${A.sizing.single ? A.sizing.single + ' token' : '—'}</b>`)}${row('DCA (2+ buys)', `<b>${A.sizing.dca ? A.sizing.dca + ' token' : '—'}</b>`)}${row('Sizing consistency (CV)', fnum(A.sizing.cv))}</div>
      <div class="pcard"><div class="ph"><b>Tilt &amp; Revenge Meter</b> ${info('Beli dalam 10 menit setelah jual rugi dianggap revenge trade.')}</div>
      ${row('Revenge trades', `<b>${A.tilt.revenge}</b>`)}${row('Revenge win rate', fpct(A.tilt.revengeWR))}${row('Baseline win rate', fpct(A.tilt.baseWR))}
      ${row('Longest win streak', `<b class="up">${A.tilt.bestWin}</b>`)}${row('Longest loss streak', `<b class="dn">${A.tilt.bestLoss}</b>`)}${row('Streakiness (runs Z)', fnum(A.tilt.z))}
      ${row('Tilt sizing ratio', fnum(A.tilt.tiltRatio))}${row('Martingale tendency', fpct(A.tilt.martingale))}</div><p class="mut" style="font-size:12px;padding:4px 16px 0">${note} “—” = data belum cukup.</p>`;
  };
  const draw = () => {
    const eq = equityUsdc(), hs = holdings(), unreal = hs.reduce((a, p) => a + posValueUsdc(p) - p.costBasis, 0);
    const real = positions().reduce((a, p) => a + (p.realized || 0), 0);
    sc.innerHTML = `${stateBanner()}${top === 'bal' ? chart() : ''}
    <div class="ptabs"><button class="${top === 'bal' ? 'on' : ''}" data-top="bal">Balance</button><button class="${top === 'perf' ? 'on' : ''}" data-top="perf">Performance</button><span class="sp"></span><button class="iconbtn" id="cal" aria-label="Kalender laba rugi">${ico('doc', 20)}</button></div>
    ${top === 'bal' ? `<div class="pcard tv"><small>Total Value</small><div class="big">${usdF(eq)}</div><small>Unrealized PNL</small><div class="big ${cls(unreal)}">${unreal > 0 ? '+' : ''}${usdF(unreal)}</div><small>Realized PNL</small><div class="big ${cls(real)}">${real > 0 ? '+' : ''}${usdF(real)}</div><small>Tradeable Balance</small><div class="big">${usdF(S.usdc)}</div><div class="bal acctline"><small><b>${amt(S.usdc, 2)} USDC</b> · simulasi · ${esc(user()?.email || '')}</small></div></div>
    <div class="acts wrapacts"><button class="btn g" id="dep">${ico('wallet', 15)} Saldo</button><button class="btn ghost hot-b" id="rw">${ico('gift', 15)} Hadiah</button><button class="btn ghost" id="mr" style="padding:0 12px">${ico('more', 16)}</button><button class="btn ghost" id="lo">${ico('x', 15)} Keluar</button></div>
    <div id="tabs" style="margin-top:10px"></div><div id="tc"></div>` : perf()}`;
    if (top === 'bal') { const tb = tabs([{ k: 'hold', l: 'Kepemilikan' }, { k: 'act', l: 'Aktivitas' }, { k: 'hist', l: 'Riwayat' }, { k: 'ord', l: 'Pesanan' }], tab, { onChange: (k) => { tab = k; drawTab(); } }); $('#tabs', sc).appendChild(tb); drawTab(); }
  };
  const drawTab = () => {
    const c = $('#tc', sc);
    if (tab === 'hold') {
      const hs = holdings().sort((a, b) => (sort === 'pnl' ? pnlUsdc(b) - pnlUsdc(a) : sort === 'bal' ? posValueUsdc(b) - posValueUsdc(a) : b.lastAt - a.lastAt));
      c.innerHTML = `<div class="tb" style="padding-top:12px"><button class="pill" id="srt">↓ Pengurutan ${sort === 'pnl' ? 'PnL' : sort === 'bal' ? 'Saldo' : 'Terakhir Aktif'} ▾</button><span class="sp"></span><button class="iconbtn">${ico('filter', 18)}</button></div><div class="rowh"><span>Token / Terakhir Aktif</span><span>Saldo / Dibeli</span><span>PnL</span></div>` + (hs.length ? `<div class="list">${hs.map((p) => { const v = posValueUsdc(p), pn = pnlUsdc(p); return `<div class="hrow" data-tk="${p.id}">${avatar(p, 42)}<div class="grow"><b>${esc(p.sym)}</b><small>${ago(p.lastAt || p.openedAt)}</small></div><div class="rt"><b>${usd(v)}</b><small>${usd(p.invested)}</small></div><div class="rt" style="width:90px"><b class="${cls(pn)}">${pn >= 0 ? '+' : ''}${usd(pn)}</b><small class="${cls(pn)}">${pct(p.invested ? (pn / p.invested) * 100 : 0, 2)}</small></div></div>`; }).join('')}</div>` : empty('Belum ada kepemilikan — mulai trading di Parit'));
      const sb = $('#srt', c); sb && (sb.onclick = () => pickSheet({ title: 'Urutkan', value: sort, options: [['last', 'Terakhir Aktif'], ['bal', 'Saldo'], ['pnl', 'PnL']].map(([v, l]) => ({ v, l })), onPick: (v) => { sort = v; drawTab(); } }));
    } else if (tab === 'act') c.innerHTML = S.trades.length ? `<div class="list">${S.trades.slice(0, 60).map((x) => `<div class="hrow" data-tk="${x.tid}">${avatar(x, 40)}<div class="grow"><b>${esc(x.sym)}</b><small>${ago(x.at)} lalu · MC ${usd(x.mc)}</small></div><div class="rt"><b class="${x.side === 'buy' ? 'up' : 'dn'}">${x.side === 'buy' ? 'Beli' : 'Jual'} ${amt(x.usdc, 4)} USDC</b><small>${usd(x.usd)}</small></div></div>`).join('')}</div>` : empty();
    else if (tab === 'hist') { const cl = positions().filter((p) => p.qty === 0 && p.sells > 0); c.innerHTML = cl.length ? `<div class="list">${cl.map((p) => `<div class="hrow" data-tk="${p.id}">${avatar(p, 40)}<div class="grow"><b>${esc(p.sym)}</b><small>Dibeli ${amt(p.invested, 3)} · Dijual ${amt(p.sold, 3)} USDC</small></div><div class="rt"><b class="${cls(pnlUsdc(p))}">${pnlUsdc(p) >= 0 ? '+' : ''}${amt(pnlUsdc(p), 4)} USDC</b></div></div>`).join('')}</div>` : empty(); }
    else c.innerHTML = S.orders.length ? `<div class="list">${S.orders.map((o) => { const t = M.tokens.get(o.tid); return `<div class="hrow"><div class="grow"><b>${t ? esc(t.sym) : '—'}</b><small>${o.side === 'buy' ? 'Beli' : 'Jual'} saat MC ${o.cond} ${usd(o.mc)}</small></div><button class="btn ghost sm" data-x="${o.id}">Batalkan</button></div>`; }).join('')}</div>` : empty();
    $$('[data-tk]', c).forEach((r) => (r.onclick = () => goToken(r.dataset.tk))); $$('[data-x]', c).forEach((b) => (b.onclick = async () => { const { cancelOrder } = await import('../core.js'); cancelOrder(b.dataset.x); drawTab(); }));
  };
  draw();
  sc.addEventListener('click', (e) => {
    const tp = e.target.closest('[data-top]'); if (tp) { top = tp.dataset.top; return draw(); }
    if (e.target.closest('#dep')) return openDeposit(draw);
    if (e.target.closest('#lo')) return signOut().then(() => location.reload());
    if (e.target.closest('#rt')) return refreshPortfolio();
    if (e.target.closest('#rw')) return (location.hash = '#/rewards');
    if (e.target.closest('#mr')) return moreSheet(draw);
    if (e.target.closest('#cal')) return calendarSheet();
  });
  const off = on('tick', (n) => { if (n % 2 === 0 && !$('.sheet-wrap')) { const y = sc.scrollTop; draw(); sc.scrollTop = y; } });
  return { el, destroy: off };
}
function calendarSheet() {
  const days = [...Array(28)].map((_, i) => { const d = new Date(Date.now() - (27 - i) * 864e5); const v = S.trades.filter((x) => new Date(x.at).toDateString() === d.toDateString()); const net = v.reduce((a, x) => a + (x.side === 'sell' ? x.usdc : -x.usdc), 0); return { d, net, n: v.length }; });
  sheet({ title: 'Kalender Laba Rugi', body: `<div class="grid4" style="grid-template-columns:repeat(7,1fr);gap:6px;padding-bottom:14px">${days.map((x) => `<div style="aspect-ratio:1;border-radius:8px;display:grid;place-items:center;font-size:11px;background:${x.n ? (x.net >= 0 ? 'rgba(75,227,127,.2)' : 'rgba(255,90,130,.2)') : 'var(--s2)'};color:${x.n ? (x.net >= 0 ? 'var(--up)' : 'var(--dn)') : 'var(--tx3)'}">${x.d.getDate()}</div>`).join('')}</div>` });
}
function moreSheet(done) {
  const it = (ic, l, k) => `<button data-k="${k}"><span style="width:46px;height:46px;border-radius:14px;background:var(--s2);display:grid;place-items:center">${ico(ic, 22)}</span>${l}</button>`;
  const s = sheet({ title: 'Lebih', body: `<div class="sec" style="padding:0 0 8px">Simulasi</div><div class="more-grid">${it('wallet', 'Consolidate', 'co')}${it('menu', 'Distribute', 'di')}</div><div class="sec" style="padding:0 0 8px">Hadiah</div><div class="more-grid">${it('user', 'Undangan', 'rw')}${it('star', 'Poin', 'rw')}${it('doc', 'Tarik sewa', 'rw')}${it('gift', 'Creator Rewards', 'rw')}</div><div class="sec" style="padding:0 0 8px">Lainnya</div><div class="more-grid">${it('key', 'AI Key', 'na')}${it('wallet', 'GMGN Card', 'na')}</div>` });
  s.qa('[data-k]').forEach((b) => (b.onclick = () => { s.close(); const k = b.dataset.k; if (k === 'rw') location.hash = '#/rewards'; else toast('Fitur ini tidak tersedia dalam simulasi'); }));
}
// ---------------- Settings ----------------
const ROW = (ic, l, r = '', go = '') => `<button class="rowset" ${go ? `data-go="${go}"` : ''}>${ico(ic, 20)}<span class="grow">${l}</span>${r ? `<small>${r}</small>` : ''}${ico('right', 16)}</button>`;
export function settings({ b, c }) {
  const go = (el) => el.addEventListener('click', (e) => { const g = e.target.closest('[data-go]'); if (g) location.hash = g.dataset.go; });
  const st = S.settings;
  if (!b) return subPage('Pengaturan', `<div style="padding:12px 14px"><div class="hrow" style="background:var(--s1);border-radius:14px;padding:14px">${avatar({ hue: 270, emoji: '🧑‍🚀' }, 46, 'round')}<div class="grow"><b>${esc(S.profile.display)}@sim.local</b><small>UID: ${(S.uid ||= String(rint(10000000, 99999999)))}</small></div></div></div><div class="list">${ROW('user', 'Undang Teman 💰', 'Dapatkan Komisi', '#/rewards')}${ROW('shield', 'Pengaturan Perdagangan', '', '#/settings/trading')}${ROW('wallet', 'Pengelola Dompet', '', '#/settings/wallets')}${ROW('lock', 'Keamanan', '', '#/settings/security')}${ROW('bell', 'Pengaturan Pemberitahuan', '', '#/settings/notif')}${ROW('menu', 'Preferensi', '', '#/settings/prefs')}${ROW('doc', 'Daftar Hitam', '', '#/settings/blacklist')}${ROW('headset', 'Bantuan & Dukungan', '', '#/settings/help')}${ROW('info', 'Tentang Kami', '3.2.7.5', '#/settings/about')}</div><div style="text-align:center;padding:22px"><button class="btn ghost sm" id="rs">Putuskan Sambungan / Reset simulasi</button></div>`, (el) => { go(el); $('#rs', el).onclick = () => confirmSheet({ title: 'Reset simulasi?', body: '<p class="mut">Seluruh saldo, posisi, riwayat, dan pengaturan akan dihapus.</p>', ok: 'Reset', onOk: () => resetAll() }); }, { right: '', fb: '#/you' });
  if (b === 'trading') return subPage('Pengaturan Perdagangan', `<div class="list"><button class="rowset"><span class="grow"><b>Preferensi Perdagangan</b></span><span class="seg" style="width:110px"><button class="on">PRO</button><button>GO</button></span></button>${ROW('swap', 'Trading dengan USDX', '', '#/settings/usdx')}${ROW('bolt', 'Pengaturan Trend Cepat', '', '#/settings/quick')}${ROW('chart', 'Tampilan Chart', st.chart === 'native' ? 'Perdagangan Asli' : 'WebView', '#/settings/chart')}${ROW('wallet', 'Perdagangan Multi Dompet', '', '#/settings/multi')}${ROW('check', 'Konfirmasi Pesanan Kedua', st.secondConfirm ? 'Aktif' : 'Sekarang Mati', '#/settings/second')}<div class="rowset">${ico('pin', 20)}<span class="grow">Bola Mengambang</span>${toggle(st.floatBall, 'data-fb')}</div></div>`, (el) => { go(el); bindToggles(el, (_, v) => { st.floatBall = v; save(); }); }, { fb: '#/settings' });
  if (b === 'usdx') return subPage('Trading dengan USDX', `<div class="list">${['USDC dengan USDC', 'BSC dengan USDC', 'HOOD dengan USDG', 'BASE dengan USDC', 'HYPER dengan USDC'].map((n, i) => `<div class="rowset">${chainDot(['USDC', 'BSC', 'HOOD', 'BASE', 'HYPE'][i])}<span class="grow">Trading ${n}</span>${toggle(!!(st.usdx || {})[i], `data-i="${i}"`)}</div>`).join('')}</div>`, (el) => bindToggles(el, (t, v) => { (st.usdx ||= {})[t.dataset.i] = v; save(); }), { fb: '#/settings/trading' });
  if (b === 'chart') return subPage('Tampilan Chart', `<div class="radios" style="padding:12px 14px">${[['native', 'Perdagangan Asli'], ['web', 'Perdagangan WebView']].map(([v, l]) => `<button class="radio ${st.chart === v ? 'on' : ''}" data-v="${v}">${l}<i></i></button>`).join('')}</div>`, (el) => $$('.radio', el).forEach((r) => (r.onclick = () => { st.chart = r.dataset.v; save(); $$('.radio', el).forEach((x) => x.classList.toggle('on', x === r)); })), { fb: '#/settings/trading' });
  if (b === 'multi') return subPage('Perdagangan Multi Dompet', `<div class="list">${['USDC', 'BSC', 'HOOD', 'ARC', 'STABLE', 'ARB'].map((n, i) => `<div class="rowset">${chainDot(n)}<span class="grow">Trading Multi-Dompet di jaringan ${n}</span>${toggle(!!(st.multi || {})[i], `data-i="${i}"`)}</div>`).join('')}</div>`, (el) => bindToggles(el, (t, v) => { (st.multi ||= {})[t.dataset.i] = v; save(); }), { fb: '#/settings/trading' });
  if (b === 'second') return subPage('Konfirmasi Pesanan Kedua', `<div class="rowset"><span class="grow">Konfirmasi Pesanan Kedua</span>${toggle(st.secondConfirm)}</div>`, (el) => bindToggles(el, (_, v) => { st.secondConfirm = v; save(); }), { fb: '#/settings/trading' });
  if (b === 'quick') return quickSettings();
  if (b === 'wallets') return walletMgr();
  if (b === 'security') return subPage('Keamanan', `<div class="sec">Account Security</div><div class="list">${ROW('key', 'Kunci masuk', '', '#/settings/passkey')}<div class="rowset">${ico('shield', 20)}<span class="grow">Email Verification</span><span class="up">${ico('check', 16)}</span></div><div class="rowset">${ico('lock', 20)}<span class="grow">Google Authenticator</span><span class="up">${ico('check', 16)}</span></div></div><div class="sec">Terkait Akun</div><div class="list">${ROW('phone', 'Perangkat yang Masuk', '2')}${ROW('lock', 'Ganti password')}</div>`, go, { fb: '#/settings' });
  if (b === 'passkey') return subPage('Kunci masuk', `<div style="padding:16px;font-weight:600">Anda telah membuat 0 kunci masuk</div>${empty('Anda belum membuat kunci masuk')}<div style="position:absolute;left:14px;right:14px;bottom:18px"><button class="btn white wide" onclick="">Buat kunci masuk</button></div>`, null, { fb: '#/settings/security' });
  if (b === 'notif') return subPage('Pengaturan Pemberitahuan', `<div class="list">${['Notifikasi transaksi', 'Order limit terisi', 'Alert harga', 'Callout KOL', 'Hadiah & kampanye'].map((n, i) => `<div class="rowset"><span class="grow">${n}</span>${toggle((st.notif || {})[i] ?? i < 3, `data-i="${i}"`)}</div>`).join('')}</div>`, (el) => bindToggles(el, (t, v) => { (st.notif ||= {})[t.dataset.i] = v; save(); }), { fb: '#/settings' });
  if (b === 'prefs') return subPage('Preferensi', `<div class="list">${ROW('lang', 'Bahasa', 'Bahasa Indonesia', '#/settings/lang')}${ROW('eye', 'Penampilan', { system: 'Ikuti sistem', light: 'Mode terang', dark: 'Mode gelap' }[st.theme], '#/settings/look')}${ROW('star', 'Preferensi Warna', st.colors === 'green' ? 'Hijau Naik' : 'Merah Naik', '#/settings/colors')}</div>`, go, { fb: '#/settings' });
  if (b === 'lang') return radioPage('Pengaturan Bahasa', [['id', 'Bahasa Indonesia'], ['en', 'English'], ['fr', 'Français'], ['ru', 'Русский'], ['es', 'Español'], ['ko', '한국어'], ['de', 'Deutsch'], ['tr', 'Türkçe'], ['it', 'Italiano'], ['pl', 'Polski'], ['ja', '日本語'], ['vi', 'Tiếng Việt'], ['pt', 'Português']], () => st.lang, (v) => { st.lang = v; save(); toast('Bahasa disimpan — terjemahan UI penuh belum tersedia di simulasi'); }, '#/settings/prefs');
  if (b === 'look') return radioPage('Penampilan', [['system', 'Ikuti pengaturan sistem', 'Tema akan mengikuti pengaturan sistem'], ['light', 'Mode terang'], ['dark', 'Mode gelap']], () => st.theme, (v) => { st.theme = v; save(); applyTheme(); }, '#/settings/prefs');
  if (b === 'colors') return radioPage('Preferensi Warna', [['green', 'Hijau Naik/Merah Turun'], ['red', 'Merah Naik/Hijau Turun']], () => st.colors, (v) => { st.colors = v; save(); applyTheme(); }, '#/settings/prefs');
  if (b === 'blacklist') return subPage('Daftar Hitam', empty('Tidak ada data'), null, { fb: '#/settings' });
  if (b === 'help') return subPage('Bantuan & Dukungan', `<div class="list">${ROW('doc', 'Tutorial')}${ROW('star', 'Definisi Ikon Unggulan')}${ROW('warn', 'Alasan Kegagalan Pesanan Perdagangan')}${ROW('wallet', 'GMGN Biaya dan Pengaturan Umum')}</div>`, (el) => $$('.rowset', el).forEach((r) => (r.onclick = () => toast('Konten bantuan tidak tersedia di simulasi'))), { fb: '#/settings' });
  if (b === 'about') return subPage('Tentang Kami', `<div style="margin:12px;border-radius:18px;background:var(--s1);padding:28px;text-align:center"><div style="font-size:54px">🐸</div><b style="font-size:22px;letter-spacing:1px">RIFT</b><div class="mut" style="font-size:12px;margin-top:4px">Trading simulation · v1.0</div></div><div class="list">${ROW('doc', 'Kirim Laporan Diagnostik')}${ROW('refresh', 'Periksa pembaruan')}${ROW('shield', 'Kebijakan privasi')}${ROW('doc', 'Syarat layanan')}</div><p class="mut" style="padding:16px;font-size:12px">Proyek penelitian UI. Bukan produk resmi dan tidak berafiliasi dengan GMGN. Seluruh harga, token, dan trader adalah data acak buatan; tidak ada dana sungguhan.</p>`, null, { fb: '#/settings' });
  if (b === 'profile') return subPage('Edit profil', `<div style="padding:14px"><div class="banner" style="height:120px;border-radius:16px"></div><label class="lbl">Username</label><div class="field"><em>@</em><input id="u" value="${esc(S.profile.username)}"></div><label class="lbl">Nama tampilan</label><div class="field"><input id="d" value="${esc(S.profile.display)}"></div><label class="lbl">Bio <span style="float:right">0 / 160</span></label><textarea id="bio" maxlength="160" placeholder="Ceritakan tentang diri Anda">${esc(S.profile.bio)}</textarea><label class="lbl">Akun X</label><button class="btn ghost wide">${ico('x', 14)} Tautkan X</button><button class="btn white wide" id="sv" style="margin-top:22px">Simpan perubahan</button></div>`, (el) => { $('#sv', el).onclick = () => { S.profile = { username: $('#u', el).value.trim() || 'trader', display: $('#d', el).value.trim() || 'Trader', bio: $('#bio', el).value }; save(); toast('Profil disimpan', 'ok'); back('#/you'); }; }, { fb: '#/you' });
  return subPage('Pengaturan', empty('Halaman tidak ditemukan'), null);
}
function radioPage(title, opts, get, set, fb) {
  return subPage(title, `<div class="radios" style="padding:12px 14px">${opts.map(([v, l, s]) => `<button class="radio ${get() === v ? 'on' : ''}" data-v="${v}"><span>${l}${s ? `<small>${s}</small>` : ''}</span><i></i></button>`).join('')}</div>`, (el) => $$('.radio', el).forEach((r) => (r.onclick = () => { set(r.dataset.v); $$('.radio', el).forEach((x) => x.classList.toggle('on', x === r)); })), { fb });
}
function quickSettings() {
  let preset = S.settings.preset, side = 'buy', scope = 'cepat';
  const el = h(`<div class="page">${topbar('Pengaturan cepat')}<div id="tt"></div><div class="scroll" id="b" style="padding:0 14px 90px"></div><div style="position:absolute;left:14px;right:14px;bottom:16px"><button class="btn white wide" id="sv">Simpan</button></div></div>`);
  $('[data-back]', el).onclick = () => back('#/settings/trading');
  const tt = tabs([{ k: 'cepat', l: 'Pengaturan cepat' }, { k: 'umum', l: 'Pengaturan umum' }], scope, { onChange: (k) => { scope = k; draw(); } }); $('#tt', el).append(tt);
  const draw = () => {
    const b = $('#b', el), P = S.settings.presets[preset], SP = S.settings.sellPresets[preset];
    if (scope === 'umum') { b.innerHTML = `<div class="list" style="margin:0 -14px">${[['Trading dengan USDX', 'usdx'], ['Konfirmasi Pesanan Kedua', 'secondConfirm'], ['Jual']].map(([l, k]) => `<div class="rowset"><span class="grow">${l}</span>${k ? toggle(!!S.settings[k], `data-k="${k}"`) : toggle(false)}</div>`).join('')}</div>`; bindToggles(b, (t, v) => { if (t.dataset.k) { S.settings[t.dataset.k] = v; save(); } }); return; }
    const q = side === 'buy' ? P : SP;
    b.innerHTML = `<div class="presetsel">${['P1', 'P2', 'P3'].map((k) => `<button class="${k === preset ? 'on' : ''}" data-pr="${k}">${k}</button>`).join('')}</div><div class="seg ${side}"><button data-sd="buy" class="${side === 'buy' ? 'on' : ''}">Pengaturan Beli</button><button data-sd="sell" class="${side === 'sell' ? 'on' : ''}">Pengaturan Jual</button></div>
    <label class="lbl">Batas Slippage</label><div class="ci"><button class="opt ${q.slipAuto ? 'on' : ''}" id="auto" style="width:90px">Otomatis</button><div class="field"><input id="sl" type="number" value="${q.slip}"><em>%</em></div></div>
    <label class="lbl" style="font-weight:600;color:var(--tx)">Biaya</label><div class="opbox"><small class="mut">Biaya trading tetap ${FEE_PCT()}% dari nilai transaksi, dihitung server dalam USDC. Tidak ada biaya prioritas/tip pada simulasi ini.</small></div>
    ${side === 'buy' ? `<div class="chk ${P.tpsl ? 'on' : ''}" id="tpc"><i>${ico('check', 12)}</i><b>TP&SL</b></div>${P.tpsl ? `<button class="field wide" id="tps" style="width:100%;text-align:left;margin-top:6px"><span style="flex:1;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${TPSL_OPTIONS.find((o) => o.key === P.tpsl)?.label || ''}</span>▾</button>` : ''}` : ''}`;
    $$('[data-pr]', b).forEach((x) => (x.onclick = () => { preset = x.dataset.pr; draw(); }));
    $$('[data-sd]', b).forEach((x) => (x.onclick = () => { side = x.dataset.sd; draw(); }));
    $('#auto', b).onclick = () => { q.slipAuto = !q.slipAuto; draw(); }; $('#sl', b).oninput = (e) => (q.slip = +e.target.value);
    const tc = $('#tpc', b); tc && (tc.onclick = () => { P.tpsl = P.tpsl ? null : 'c'; draw(); });
    const ts = $('#tps', b); ts && (ts.onclick = () => pickSheet({ title: 'Pilih Take Profit / Stop Loss', value: P.tpsl, options: TPSL_OPTIONS.map((o) => ({ v: o.key, l: o.label, sub: o.rules.map((r) => `${r.at > 0 ? '↑' : '↓'} Jual ${r.sell}% pada ${r.at > 0 ? '+' : ''}${r.at}%`).join(' · ') })), onPick: (v) => { P.tpsl = v; draw(); }, closeLabel: 'Tutup' }));
  };
  draw();
  $('#sv', el).onclick = () => { S.settings.preset = preset; save(); toast('Pengaturan disimpan', 'ok'); back('#/settings/trading'); };
  return { el };
}
function walletMgr() {
  return subPage('Pengelola Dompet', `<div class="chips" style="padding:12px 14px">${['USDC', 'BSC', 'ROBINHOOD', 'BASE'].map((c, i) => `<button class="chip ${i === 0 ? 'on' : ''}">${c}</button>`).join('')}</div><div class="list" id="wl"></div><div style="position:absolute;left:14px;right:14px;bottom:16px" class="row2"><button class="btn ghost" id="imp">Import Private key</button><button class="btn white" id="mk">Buat Dompet</button></div>`, (el) => {
    const d = () => { $('#wl', el).innerHTML = S.wallets.map((w, i) => `<div class="hrow">${avatar({ hue: i * 80 + 190, emoji: '🧑‍🚀' }, 42, 'round')}<div class="grow"><b>${esc(w.name)} <span class="tag ${w.pub ? 'g' : 'o'}">${w.tag || (w.pub ? 'Publik' : '')}</span></b><small>${short(w.addr)} ${i === 0 ? '· ' + amt(S.usdc, 3) + ' USDC' : ''}</small></div><button class="iconbtn" data-w="${i}">${ico('more', 18)}</button></div>`).join(''); $$('[data-w]', el).forEach((b) => (b.onclick = () => walletMenu(+b.dataset.w, d))); };
    d(); $('#mk', el).onclick = () => { S.wallets.push({ id: rb58(5), name: 'Dompet ' + (S.wallets.length + 1), tag: '', addr: rb58(44), pub: false }); save(); d(); toast('Dompet baru dibuat', 'ok'); };
    $('#imp', el).onclick = () => toast('Import private key dinonaktifkan di simulasi');
  }, { fb: '#/settings' });
}
function walletMenu(i, done) {
  const w = S.wallets[i];
  const s = sheet({ title: esc(w.name), body: `<div class="list">${[['pub', w.pub ? 'Jadikan dompet privat' : 'Jadikan dompet publik'], ['rn', 'Ganti nama'], ['cp', 'Salin alamat'], ['dl', 'Hapus dompet']].map(([k, l]) => `<button class="rowset" data-k="${k}"><span class="grow">${l}</span></button>`).join('')}</div>` });
  s.qa('[data-k]').forEach((b) => (b.onclick = () => { const k = b.dataset.k; s.close(); if (k === 'pub') { w.pub = !w.pub; w.tag = w.pub ? 'Publik' : w.tag === 'Publik' ? '' : w.tag; } else if (k === 'cp') copy(w.addr); else if (k === 'rn') { const n = prompt('Nama dompet', w.name); if (n) w.name = n; } else if (k === 'dl') { if (i === 0) return toast('Dompet utama tidak bisa dihapus', 'err'); S.wallets.splice(i, 1); } save(); done(); }));
}

// ---------------- Rewards ----------------
// Tidak ada program hadiah/referral/bonus di RIFT: satu-satunya dana adalah saldo awal sekali per akun.
export function rewards() {
  const el = h(`<div class="page">${topbar('Hadiah', '')}<div class="scroll" id="b" style="padding:24px 18px"><b style="font-size:18px">Tidak ada hadiah tambahan</b><p class="mut" style="line-height:1.5;font-size:13.5px">RIFT adalah simulasi. Akun Anda menerima saldo awal ${S.startingBalance || 1000} USDC virtual satu kali. Tidak ada klaim, referral, kredit, atau top-up.</p></div></div>`);
  $('[data-back]', el).onclick = () => back('#/you');
  return { el };
}
