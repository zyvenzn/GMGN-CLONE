// core.js — state, market simulator, and trading engine (all simulated, no real funds)
import { MKT, configureMarket, birth, latestTokenNo, mc as mktMc, isDumping, liqOfMc, tokenMeta, tokenStats, tickVolume, tokenId, tokenNo } from './market.js';
import { rpc, select, trade as apiTrade } from './api.js';
const LS = 'gmgn-clone-sim-v1';
// Hanya PREFERENSI UI yang disimpan lokal. Saldo/posisi/riwayat berasal dari server dan TIDAK pernah dipersist di sini.
const VOLATILE = ['sol', 'deposited', 'usdc', 'positions', 'trades', 'reserved', 'account', 'totals', 'startingBalance']; // 'sol' = nama lama S.usdc; tetap dibuang agar data lama di localStorage tidak terbawa
export const rnd = (a, b) => a + Math.random() * (b - a);
export const rint = (a, b) => Math.floor(rnd(a, b + 1));
export const pick = (a) => a[Math.floor(Math.random() * a.length)];
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const rb58 = (n) => Array.from({ length: n }, () => B58[Math.floor(Math.random() * B58.length)]).join('');
export const short = (s, a = 4, b = 4) => s.slice(0, a) + '...' + s.slice(-b);

// ---------- events ----------
const bus = new EventTarget();
export const on = (evt, fn) => { const h = (e) => fn(e.detail); bus.addEventListener(evt, h); return () => bus.removeEventListener(evt, h); };
export const emit = (evt, detail) => bus.dispatchEvent(new CustomEvent(evt, { detail }));

// ---------- persisted state ----------
export const TPSL_OPTIONS = [
  { key: 'a', label: '2x:Ambil modal', rules: [{ at: 100, sell: 50 }] },
  { key: 'b', label: '2x:Jual semua', rules: [{ at: 100, sell: 100 }] },
  { key: 'c', label: '2x:Ambil modal&-50%:Jual semua', rules: [{ at: 100, sell: 50 }, { at: -50, sell: 100 }] },
  { key: 'd', label: '2x:Ambil modal&4x:Jual semua&-50%:Jual semua', rules: [{ at: 100, sell: 50 }, { at: 300, sell: 100 }, { at: -50, sell: 100 }] },
  { key: 'e', label: '2x:Ambil modal&-50%:Jual semua (lanjut)', rules: [{ at: 100, sell: 50 }, { at: 300, sell: 50 }, { at: -50, sell: 100 }] },
];
const defaults = () => ({
  usdc: 0, positions: {}, trades: [], tpsl: {}, orders: [], favs: [], watch: [], following: [], callouts: [],
  settings: {
    v: 2, preset: 'P1', quick: 10, buyAmts: [10, 25, 50, 100], sellPcts: [10, 25, 50, 100],
    presets: {
      P1: { slipAuto: false, slip: 30, tpsl: 'c' },
      P2: { slipAuto: true, slip: 30, tpsl: null },
      P3: { slipAuto: true, slip: 30, tpsl: null },
    },
    sellPresets: { P1: { slipAuto: false, slip: 25 }, P2: { slipAuto: true, slip: 30 }, P3: { slipAuto: true, slip: 30 } },
    colors: 'green', theme: 'dark', lang: 'id', secondConfirm: false, floatBall: true, chart: 'native',
    chain: 'SOL', wallet: 'main', trenchTab: 'new', interval: '1s', indicators: ['EMA'], sub: 'VOL',
  },
  wallets: [{ id: 'main', name: 'Dompet saya', tag: 'Utama', addr: rb58(44), pub: false }, { id: 'z', name: 'Z', tag: 'Publik', addr: rb58(44), pub: true }],
  profile: { username: 'trader', display: 'Trader', bio: '' },
  rewards: { credits: 0, spins: 0 },
});
function load() {
  try { const o = JSON.parse(localStorage.getItem(LS)); if (o && o.settings) { VOLATILE.forEach((k) => delete o[k]); const d = defaults(); const st = o.settings, migrated = !(st.v >= 2);
      if (migrated) { // v1: jumlah cepat bersatuan SOL (0.01…) dan preset berisi prio/tip/sandwich — tidak berlaku di simulasi USDC
        delete st.quick; delete st.buyAmts;
        Object.values(st.presets || {}).forEach((p) => { delete p.prio; delete p.tip; delete p.sandwich; });
      }
      const merged = { ...d, ...o, settings: { ...d.settings, ...st, v: 2, presets: { ...d.settings.presets, ...(st.presets || {}) } } };
      if (migrated) { try { localStorage.setItem(LS, JSON.stringify(Object.fromEntries(Object.entries(merged).filter(([k]) => !VOLATILE.includes(k))))); } catch (e) { /* ignore */ } }
      return merged; } } catch (e) { /* ignore */ }
  return defaults();
}
export const S = load();
let saveT = 0;
export const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(LS, JSON.stringify(Object.fromEntries(Object.entries(S).filter(([k]) => !VOLATILE.includes(k))))); } catch (e) { /* ignore */ } }, 200); };
export const resetAll = () => { try { localStorage.removeItem(LS); } catch (e) { /* ignore */ } location.hash = '#/temukan'; location.reload(); }; // hanya preferensi UI; saldo ada di server

// ---------- market (deterministik; harga = f(token, waktu server)) ----------
// Klien HANYA menampilkan. Harga eksekusi dihitung ulang oleh server (lihat supabase/migrations).
export const M = { tokens: new Map(), tickN: 0, offset: 0, ready: false };
export const PLATFORMS = ['Pumpfun', 'Mayhem', 'Bonk', 'Bonkers', 'Bags', 'Moonshot', 'Believe', 'Boop', 'Pump AMM', 'Meteora', 'Radium', 'Moonit', 'Stonk.fun', 'Kickstart', 'Orynth', 'Heaven', 'Launchlab', 'Trends.fun', 'Sugar', 'Zora', 'Studio'];
export const GRAD_CAP = 69000;
export const stageOf = (t) => (t.mc >= GRAD_CAP ? 'done' : t.mc >= 24000 ? 'soon' : 'new');
export const nowSec = () => Date.now() / 1000 + M.offset;
// 1 USDC = 1 USD (stablecoin, dipatok 1:1 oleh desain simulasi; tidak ada kurs lain).

function makeToken(n, tSec) {
  const meta = tokenMeta(n), age = Math.max(0, tSec - birth(n));
  const t = { ...meta, mc: mcOf(n, tSec), dumping: 0, ticks: [], flash: 0, ath: 0, lastMc: 0 };
  const from = Math.max(Math.floor(birth(n)), Math.floor(tSec) - Math.min(Math.floor(age), 3600));
  for (let s = from; s <= Math.floor(tSec); s++) {
    const m = mcOf(n, s), tv = tickVolume(n, s, m);
    t.ticks.push({ t: s, p: m, v: tv.v, b: tv.b });
  }
  Object.assign(t, tokenStats(n, t.mc, age));
  t.ath = Math.max(...t.ticks.map((c) => c.p)); t.lastMc = t.mc;
  M.tokens.set(t.id, t); return t;
}
const mcOf = (n, s) => mktMc(n, s) ?? 600;
function stepToken(t, tSec) {
  const prev = t.mc, n = t.n;
  t.mc = mcOf(n, tSec); t.flash = Math.sign(t.mc - prev); t.lastMc = t.mc;
  t.dumping = isDumping(n, tSec) ? 1 : 0;
  const tv = tickVolume(n, Math.floor(tSec), t.mc);
  const last = t.ticks[t.ticks.length - 1], sec = Math.floor(tSec);
  if (!last || last.t !== sec) t.ticks.push({ t: sec, p: t.mc, v: tv.v, b: tv.b });
  if (t.ticks.length > 7300) t.ticks.splice(0, 200);
  Object.assign(t, tokenStats(n, t.mc, tSec - birth(n)));
  if (t.mc > t.ath) t.ath = t.mc;
}
export const priceUsd = (t) => t.mc / MKT.supply;
export const liqUsd = (t) => liqOfMc(t.mc);
export const ageSec = (t) => (Date.now() - t.created) / 1000 + M.offset;
export const progress = (t) => Math.min(100, (t.mc / GRAD_CAP) * 100);
export const change = (t, sec) => { const a = t.ticks; if (!a.length) return 0; const i = Math.max(0, a.length - 1 - sec); return (t.mc / a[i].p - 1) * 100; };
export const tokensByStage = (s) => [...M.tokens.values()].filter((t) => stageOf(t) === s).sort((a, b) => b.created - a.created);
export function tokenById(id) { const n = tokenNo(id); if (n === null) return null; return M.tokens.get(id) || (M.ready && birth(n) <= nowSec() ? makeToken(n, nowSec()) : null); }

export function candles(t, interval) {
  const out = []; let cur = null;
  for (const k of t.ticks) {
    const b = Math.floor(k.t / interval) * interval;
    if (!cur || cur.t !== b) { cur = { t: b, o: cur ? cur.c : k.p, h: k.p, l: k.p, c: k.p, v: 0, b: 0 }; out.push(cur); }
    if (k.p > cur.h) cur.h = k.p; if (k.p < cur.l) cur.l = k.p; cur.c = k.p; cur.v += k.v; cur.b += k.b;
  }
  return out;
}

// ---------- portofolio: CERMIN read-only dari server (tidak pernah ditulis klien, tidak disimpan lokal) ----------
export const posValueUsdc = (p) => { const t = M.tokens.get(p.id); return p.qty * (t ? priceUsd(t) : (p.lastMc || 0) / MKT.supply); };
export const positions = () => Object.values(S.positions);
export const holdings = () => positions().filter((p) => p.qty > 1e-9);
export const equityUsdc = () => S.usdc + holdings().reduce((a, p) => a + posValueUsdc(p), 0);
export const pnlUsdc = (p) => p.sold + posValueUsdc(p) - p.invested;
export const totalPnlUsdc = () => positions().reduce((a, p) => a + pnlUsdc(p), 0);
export const feesOf = () => 0;
export const curPreset = () => S.settings.presets[S.settings.preset];
export const curSellPreset = () => S.settings.sellPresets[S.settings.preset];
export const FEE_PCT = () => MKT.feeBps / 100;

export const sync = { loading: false, error: null, loaded: false, at: 0 };
function applyServer(st) {
  configureMarket(st.config);
  S.usdc = Number(st.balance.available); S.reserved = Number(st.balance.reserved || 0);
  S.account = st.account; S.totals = st.totals; S.startingBalance = Number(st.config.starting_balance_usdc);
  const next = {};
  for (const sp of st.positions) {
    const id = tokenId(sp.token_no), meta = tokenMeta(sp.token_no), qty = Number(sp.qty);
    next[id] = { id, sym: meta.sym, name: meta.name, emoji: meta.emoji, hue: meta.hue, ca: meta.ca, qty, invested: Number(sp.bought_usdc), sold: Number(sp.sold_usdc),
      buys: sp.buys, sells: sp.sells, fees: Number(sp.fees_paid), openedAt: Date.parse(sp.opened_at), lastAt: Date.parse(sp.last_trade_at), lastMc: Number(sp.mark_mc),
      avgMc: Number(sp.avg_entry_price) * MKT.supply, realized: Number(sp.realized_pnl), costBasis: Number(sp.cost_basis), tpsl: (S.tpsl || {})[id] || null };
    if (qty > 0 && !M.tokens.has(id) && M.ready) makeToken(sp.token_no, nowSec());
  }
  S.positions = next;
}
export async function refreshPortfolio({ quiet = false } = {}) {
  if (sync.loading) return; sync.loading = true; if (!quiet) emit('portfolio');
  try {
    const t0 = Date.now();
    const st = await rpc('rift_get_state');
    M.offset = Number(st.server_time) - (t0 + Date.now()) / 2000;
    applyServer(st);
    const tr = await select('rift_trades', 'select=id,token_no,side,qty,exec_price,mc_at_exec,gross_usdc,fee_usdc,net_usdc,realized_pnl,created_at&order=created_at.desc&limit=100');
    S.trades = tr.map((x) => { const meta = tokenMeta(x.token_no); return { id: x.id, tid: tokenId(x.token_no), sym: meta.sym, emoji: meta.emoji, hue: meta.hue, side: x.side, usdc: Number(x.gross_usdc), usd: Number(x.gross_usdc), qty: Number(x.qty), mc: Number(x.mc_at_exec), at: Date.parse(x.created_at), fee: Number(x.fee_usdc), net: Number(x.net_usdc), pnl: x.realized_pnl === null ? null : Number(x.realized_pnl) }; });
    sync.error = null; sync.loaded = true; sync.at = Date.now();
  } catch (e) { sync.error = e; if (e.code === 'not_authenticated') emit('session-expired'); } finally { sync.loading = false; emit('portfolio'); }
}
export function clearPortfolio() { S.usdc = 0; S.positions = {}; S.trades = []; S.totals = null; S.account = null; sync.loaded = false; emit('portfolio'); }

const slipBps = (pre) => Math.round(((pre.slipAuto ? 30 : pre.slip) + 0.5) * 100);
let inflight = false;
// Eksekusi lewat server. Mengembalikan {ok, err, ...}; saldo/posisi baru diambil dari server.
export async function buy(t, usdc, opts = {}) {
  if (!(usdc > 0)) return { ok: false, err: 'Masukkan jumlah USDC yang valid' };
  if (!opts.force && inflight) return { ok: false, err: 'Transaksi sebelumnya masih diproses' };
  inflight = true;
  try {
    const pre = opts.preset || curPreset();
    const r = await apiTrade('rift_buy', { p_token_no: t.n, p_usdc: usdc, p_expected_mc: opts.force ? null : t.mc, p_max_slippage_bps: opts.force ? 10000 : slipBps(pre) });
    if (pre.tpsl && !(S.tpsl || {})[t.id]) { const o = TPSL_OPTIONS.find((x) => x.key === pre.tpsl); if (o) { (S.tpsl ||= {})[t.id] = o.rules.map((x) => ({ ...x, done: false })); save(); } }
    await refreshPortfolio({ quiet: true });
    return { ok: true, qty: Number(r.trade.qty), fill: Number(r.trade.exec_price), fee: Number(r.trade.fee), replayed: r.replayed };
  } catch (e) { return fail(e); } finally { inflight = false; }
}
export async function sell(t, pct, opts = {}) {
  const p = S.positions[t.id]; if (!p || p.qty <= 1e-9) return { ok: false, err: 'Anda tidak memiliki token ini' };
  if (!opts.force && inflight) return { ok: false, err: 'Transaksi sebelumnya masih diproses' };
  inflight = true;
  try {
    const pre = opts.preset || curSellPreset();
    const r = await apiTrade('rift_sell', { p_token_no: t.n, p_qty: null, p_pct: Math.min(100, Math.max(0.0001, pct)), p_expected_mc: opts.force ? null : t.mc, p_max_slippage_bps: opts.force ? 10000 : slipBps(pre) });
    await refreshPortfolio({ quiet: true });
    if (!S.positions[t.id] || S.positions[t.id].qty <= 1e-9) { delete (S.tpsl || {})[t.id]; save(); }
    return { ok: true, usdc: Number(r.trade.net), qty: Number(r.trade.qty), pnl: r.trade.realized_pnl === null ? null : Number(r.trade.realized_pnl), replayed: r.replayed };
  } catch (e) { return fail(e); } finally { inflight = false; }
}
function fail(e) { if (e.code === 'not_authenticated') emit('session-expired'); return { ok: false, err: e.message || 'Transaksi gagal', code: e.code, deposit: false }; }

// Order limit & TP/SL: preferensi lokal yang dieksekusi KLIEN hanya saat tab terbuka, lewat RPC server yang sama.
export function addOrder(o) { S.orders.unshift({ id: rb58(8), at: Date.now(), ...o }); save(); emit('portfolio'); }
export function cancelOrder(id) { S.orders = S.orders.filter((o) => o.id !== id); save(); emit('portfolio'); }

let autoBusy = false;
async function processAutomation() {
  if (autoBusy || !sync.loaded) return; autoBusy = true;
  try {
    for (const p of holdings()) {
      const t = M.tokens.get(p.id), rules = (S.tpsl || {})[p.id]; if (!t || !rules) continue;
      const gain = (t.mc / Math.max(1, p.avgMc) - 1) * 100;
      for (const r of rules) {
        if (r.done) continue;
        if ((r.at > 0 && gain >= r.at) || (r.at < 0 && gain <= r.at)) {
          r.done = true; save(); const res = await sell(t, r.sell, { force: true });
          if (res.ok) emit('auto', { kind: r.at > 0 ? 'TP' : 'SL', t, usdc: res.usdc, at: r.at });
          break;
        }
      }
    }
    for (const o of [...S.orders]) {
      const t = M.tokens.get(o.tid); if (!t) continue;
      if (!(o.cond === '<=' ? t.mc <= o.mc : t.mc >= o.mc)) continue;
      S.orders = S.orders.filter((x) => x.id !== o.id); save();
      const res = o.side === 'buy' ? await buy(t, o.amount, { force: true }) : await sell(t, o.amount, { force: true });
      emit('auto', { kind: 'LIMIT', t, ok: res.ok, side: o.side, err: res.err });
    }
  } finally { autoBusy = false; }
}

let started = false, lastN = -1, timer = 0;
export async function start() {
  if (started) return; started = true;
  const t0 = Date.now();
  const st = await rpc('rift_server_time').catch(() => null);
  if (st !== null && Number.isFinite(Number(st))) M.offset = Number(st) - (t0 + Date.now()) / 2000;
  const now = nowSec(); const latest = latestTokenNo(now);
  for (let n = Math.max(0, latest - 59); n <= latest; n++) makeToken(n, now);
  lastN = latest; M.ready = true;
  await refreshPortfolio({ quiet: true });
  timer = setInterval(() => {
    const s = nowSec(); M.tickN++;
    for (const t of M.tokens.values()) stepToken(t, s);
    const ln = latestTokenNo(s);
    while (lastN < ln) { lastN++; const t = makeToken(lastN, s); emit('spawn', t); }
    if (M.tokens.size > 70) {
      const keep = new Set(holdings().map((p) => p.id));
      [...M.tokens.values()].filter((t) => !keep.has(t.id)).sort((a, b) => a.created - b.created).slice(0, M.tokens.size - 62).forEach((t) => M.tokens.delete(t.id));
    }
    processAutomation();
    emit('tick', M.tickN);
  }, 1000);
}
export function stop() { clearInterval(timer); started = false; M.tokens.clear(); M.ready = false; lastN = -1; }

// ---------- synthetic social data (deterministic-ish, fictional) ----------
export const HANDLES = ['0xretardtrade', 'NeatApedIbis', 'IcyPoorCrow', 'BurntLentRig', 'alpha_hunter', 'solgrinder', 'moonwhale', 'degenpapi', 'chartwizard', 'siliconape', 'ghostbid', 'wenlambo'];
export const QUOTES = ['long term, this one has a narrative', 'His kingdom has no planetary borders.', 'An empire powered by imagination.', 'Throne is a different kind of power.', 'cooking something quietly', 'ape in early, size small', 'chart looks clean, volume is real', 'dev is doxxed, locked liq', 'community took over', 'this is the one'];
export function fakeHolders(t, n = 20) {
  const out = []; let left = t.pct10 || 30;
  for (let i = 0; i < n; i++) { const p = Math.max(0.15, left * rnd(0.05, 0.2)); left -= p; out.push({ addr: rb58(44), pct: p, tag: i === 0 ? 'Kolam' : i === 3 ? 'Dev' : '', amt: (p / 100) * 1e9, pnl: rnd(-60, 400) }); }
  return out;
}
export function fakeTrades(t, n = 24) {
  const out = []; const now = Date.now();
  for (let i = 0; i < n; i++) { const buyS = Math.random() < 0.56; const usd = rnd(30, 1800); out.push({ addr: rb58(44), side: buyS ? 'buy' : 'sell', usd, usdc: usd, qty: usd / (priceUsd(t) || 1e-9), at: now - i * rint(1500, 9000), mc: t.mc * rnd(0.9, 1.1) }); }
  return out;
}
export function fakeTraders(n = 24) {
  const names = ['yenni', 'cupsey', 'frank', 'ansem', 'gake', 'marcell', 'kev', 'jijo', 'dv', 'leens', 'orange', 'sweep', 'exy', 'mitch', 'chair', 'euris', 'bandit', 'pow', 'zrool', 'cooker', 'bastille', 'insyder', 'dior', 'clukz'];
  return names.slice(0, n).map((nm, i) => ({ name: nm, addr: rb58(44), pnl7: rnd(2, 280) * (1 - i / 40), roi: rnd(40, 900), win: rnd(38, 82), txs: rint(40, 900), vol: rnd(10, 900) * 1000, hue: rint(0, 359), followers: rint(100, 9000) })).sort((a, b) => b.pnl7 - a.pnl7);
}
