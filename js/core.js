// core.js — state, market simulator, and trading engine (all simulated, no real funds)
const LS = 'gmgn-clone-sim-v1';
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
  sol: 0, deposited: 0, positions: {}, trades: [], orders: [], favs: [], watch: [], following: [], callouts: [],
  settings: {
    preset: 'P1', quick: 0.01, buyAmts: [0.01, 0.02, 0.03, 0.04], sellPcts: [10, 25, 50, 100],
    presets: {
      P1: { slipAuto: false, slip: 30, prio: 0.001, tip: 0.001, sandwich: false, tpsl: 'c' },
      P2: { slipAuto: true, slip: 30, prio: 0.0009, tip: 0.001, sandwich: false, tpsl: null },
      P3: { slipAuto: true, slip: 30, prio: 0.0009, tip: 0.001, sandwich: false, tpsl: null },
    },
    sellPresets: { P1: { slipAuto: false, slip: 25 }, P2: { slipAuto: true, slip: 30 }, P3: { slipAuto: true, slip: 30 } },
    colors: 'green', theme: 'dark', lang: 'id', secondConfirm: false, floatBall: true, chart: 'native',
    tradeMode: 'pro', chain: 'SOL', wallet: 'main', trenchTab: 'new', interval: '1s', indicators: ['EMA'], sub: 'VOL',
  },
  wallets: [{ id: 'main', name: 'Dompet saya', tag: 'Utama', addr: rb58(44), pub: false }, { id: 'z', name: 'Z', tag: 'Publik', addr: rb58(44), pub: true }],
  profile: { username: 'trader', display: 'Trader', bio: '' },
  rewards: { credits: 0, spins: 0 }, meta: {},
});
const fin = (v, dflt = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : dflt);
/** repair persisted state so one corrupt value (NaN, wrong type) cannot poison balances */
function sanitize(r, d) {
  r.sol = Math.max(0, fin(r.sol)); r.deposited = Math.max(0, fin(r.deposited));
  for (const k of ['trades', 'orders', 'favs', 'watch', 'following', 'callouts', 'wallets']) if (!Array.isArray(r[k])) r[k] = d[k];
  if (!r.positions || typeof r.positions !== 'object' || Array.isArray(r.positions)) r.positions = {};
  for (const [id, p] of Object.entries(r.positions)) { if (!p || typeof p !== 'object') { delete r.positions[id]; continue; } for (const k of ['qty', 'invested', 'sold', 'fees', 'avgMc']) p[k] = Math.max(0, fin(p[k])); p.buys = fin(p.buys); p.sells = fin(p.sells); }
  r.orders = r.orders.filter((o) => o && typeof o.tid === 'string' && fin(o.mc) > 0 && fin(o.amount) > 0);
  if (!r.meta || typeof r.meta !== 'object') r.meta = {};
  if (!r.rewards || typeof r.rewards !== 'object') r.rewards = d.rewards;
  return r;
}
function load() {
  try { const o = JSON.parse(localStorage.getItem(LS)); if (o && o.settings) { const d = defaults(); const r = { ...d, ...o, settings: { ...d.settings, ...o.settings, presets: { ...d.settings.presets, ...(o.settings.presets || {}) }, sellPresets: { ...d.settings.sellPresets, ...(o.settings.sellPresets || {}) } } }; return sanitize(r, d); } } catch (e) { /* ignore */ }
  return defaults();
}
export const S = load();
let saveT = 0;
let resetting = false;
/** write state immediately (used on page hide so a debounced save is never lost) */
export const flush = () => { clearTimeout(saveT); if (resetting) return; try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { /* ignore */ } };
export const save = () => { clearTimeout(saveT); saveT = setTimeout(flush, 200); };
export const resetAll = () => { resetting = true; clearTimeout(saveT); try { localStorage.removeItem(LS); } catch (e) { /* ignore */ } location.hash = '#/temukan'; location.reload(); };
/** remember enough about a token to rebuild it after a reload (favorites, orders) */
export const remember = (t) => { S.meta[t.id] = { id: t.id, sym: t.sym, name: t.name, emoji: t.emoji, hue: t.hue, ca: t.ca, mc: t.mc }; };
export function toggleFav(t) { const i = S.favs.indexOf(t.id); if (i >= 0) S.favs.splice(i, 1); else { S.favs.push(t.id); remember(t); } save(); return i < 0; }

// ---------- market ----------
export const M = { tokens: new Map(), solUsd: 148.2, tickN: 0 };
const SEEDS = [
  ['QVLT', 'Quantum Vault', '🔮'], ['LNTN', 'Moon Lantern', '🏮'], ['POTR', 'Pixel Otter', '🦦'], ['NPGN', 'Neon Pigeon', '🕊️'], ['TOST', 'Sad Toaster', '🍞'],
  ['GFRG', 'Gigachad Frog', '🐸'], ['HLMA', 'Hyper Llama', '🦙'], ['BMGO', 'Blue Mango', '🥭'], ['KRMA', 'Karma Cat', '🐱'], ['DOGW', 'Dog With Hat', '🐶'],
  ['SHRK', 'Shark Tank Bot', '🦈'], ['PLNT', 'Planet Nine', '🪐'], ['RCKT', 'Rocket Ramen', '🍜'], ['BNKR', 'Bunker Bunny', '🐰'], ['GLCH', 'Glitch', '👾'],
  ['SNWM', 'Snow Man', '⛄'], ['LUCK', 'Lucky Clover', '🍀'], ['VNLA', 'Vanilla Sky', '🍦'], ['TCAN', 'Tin Can', '🥫'], ['MNKY', 'Monkey Magic', '🐵'],
  ['PHNX', 'Phoenix Fund', '🔥'], ['ZZZ', 'Sleepy Sloth', '🦥'], ['CRNK', 'Crank Wallet', '🎛️'], ['AURA', 'Aura Farm', '✨'], ['BEAN', 'Mr Bean Coin', '🫘'],
  ['WSPR', 'Whisper', '🌫️'], ['OWLY', 'Night Owl', '🦉'], ['PNDA', 'Panda Express Lane', '🐼'], ['TIDE', 'High Tide', '🌊'], ['KOI', 'Koi Pond', '🎏'],
  ['MOCHI', 'Mochi Moon', '🍡'], ['CYBR', 'Cyber Duck', '🦆'], ['TRFL', 'Truffle Pig', '🐗'], ['NOVA', 'Nova Burst', '💥'], ['BYTE', 'Byte Me', '💾'],
];
const PLAT = ['Pumpfun', 'Bonk', 'Moonshot', 'Believe', 'Boop', 'Bags', 'Mayhem', 'Meteora'];
export const PLATFORMS = ['Pumpfun', 'Mayhem', 'Bonk', 'Bonkers', 'Bags', 'Moonshot', 'Believe', 'Boop', 'Pump AMM', 'Meteora', 'Radium', 'Moonit', 'Stonk.fun', 'Kickstart', 'Orynth', 'Heaven', 'Launchlab', 'Trends.fun', 'Sugar', 'Zora', 'Studio'];
const usedSeeds = new Set();
function nextSeed() {
  const free = SEEDS.filter((s) => !usedSeeds.has(s[0]));
  if (!free.length) { const s = pick(SEEDS); const n = rint(2, 99); return [s[0] + n, s[1] + ' ' + n, s[2]]; }
  const s = pick(free); usedSeeds.add(s[0]); return s;
}
export const GRAD_CAP = 69000;
export const stageOf = (t) => (t.mc >= GRAD_CAP ? 'done' : t.mc >= 24000 ? 'soon' : 'new');

export function makeToken({ mc, age, held } = {}) {
  const [sym, name, emoji] = held ? [held.sym, held.name, held.emoji] : nextSeed();
  const now = Date.now();
  const t = {
    id: held ? held.id : rb58(8), sym, name, emoji, hue: held ? held.hue : rint(0, 359), ca: held ? held.ca : rb58(40) + 'pump',
    dev: rb58(44), platform: pick(PLAT), created: now - age * 1000, mc, ath: mc, trend: gauss() * 0.01, vol: rnd(0.008, 0.045),
    tax: pick([0.1, 0.25, 0.3, 1.25, 1.25, 0.55]), rug: Math.random() < 0.16, rugAt: rint(60, 500), dumping: 0,
    holders: Math.max(3, Math.floor(mc / rnd(120, 420))), txs: 0, buys: 0, sells: 0, volUsd: 0, buyUsd: 0, sellUsd: 0,
    pct10: rnd(12, 48), devPct: rnd(0, 9), sniper: rnd(0, 14), bundler: rnd(0, 30), fresh: rnd(0, 22), insider: rnd(0, 18), phish: rnd(0, 12),
    views: rint(1, 260), kol: rint(0, 6), sound: Math.random() < 0.3, social: { x: Math.random() < 0.7, tg: Math.random() < 0.5, web: Math.random() < 0.45 },
    ticks: [], flash: 0, lastMc: mc, ageBase: age,
  };
  t.buys = Math.floor(t.holders * rnd(1.4, 2.6)); t.sells = Math.floor(t.buys * rnd(0.4, 0.9)); t.txs = t.buys + t.sells;
  t.volUsd = mc * rnd(0.6, 5); t.buyUsd = t.volUsd * rnd(0.45, 0.6); t.sellUsd = t.volUsd - t.buyUsd;
  // backfill price history
  const n = Math.min(Math.floor(age), 7200);
  const start = now / 1000 - n;
  let p = mc * rnd(0.25, 1.6), tr = 0;
  const arr = [];
  for (let i = 0; i < n; i++) {
    if (Math.random() < 0.03) tr = gauss() * 0.01;
    tr *= 0.95; p = Math.max(500, p * Math.exp(tr + gauss() * t.vol * 0.8));
    arr.push({ t: Math.floor(start + i), p, v: Math.abs(gauss()) * mc * 0.004 * (1 + Math.abs(tr) * 40), b: 0 });
  }
  const k = n ? mc / arr[arr.length - 1].p : 1;
  arr.forEach((c) => { c.p *= k; c.b = c.v * rnd(0.3, 0.7); });
  if (!arr.length) arr.push({ t: Math.floor(now / 1000), p: mc, v: 0, b: 0 });
  t.ticks = arr; t.ath = Math.max(mc, ...arr.map((c) => c.p));
  M.tokens.set(t.id, t);
  return t;
}
export const priceUsd = (t) => t.mc / 1e9;
export const liqUsd = (t) => t.mc * (t.mc >= GRAD_CAP ? 0.2 : 0.34) + 1500;
export const ageSec = (t) => (Date.now() - t.created) / 1000;
export const progress = (t) => Math.min(100, (t.mc / GRAD_CAP) * 100);
export const change = (t, sec) => { const a = t.ticks; if (!a.length) return 0; const i = Math.max(0, a.length - 1 - sec); return (t.mc / a[i].p - 1) * 100; };
export const tokensByStage = (s) => [...M.tokens.values()].filter((t) => stageOf(t) === s).sort((a, b) => b.created - a.created);

function seedMarket() {
  // restore held tokens first
  Object.values(S.positions).forEach((p) => { if (p.qty > 0 && !M.tokens.has(p.id)) makeToken({ mc: p.lastMc || 12000, age: Math.max(120, (Date.now() - p.openedAt) / 1000), held: p }); });
  const want = new Set([...S.favs, ...S.orders.map((o) => o.tid)]);
  for (const id of want) { const m = S.meta[id]; if (m && !M.tokens.has(id)) makeToken({ mc: m.mc || 12000, age: 600, held: m }); }
  S.favs = S.favs.filter((id) => M.tokens.has(id) || S.meta[id]);
  for (let i = 0; i < 9; i++) makeToken({ mc: rnd(4000, 19000), age: rint(3, 600) });
  for (let i = 0; i < 8; i++) makeToken({ mc: rnd(25000, 64000), age: rint(300, 5400) });
  for (let i = 0; i < 9; i++) makeToken({ mc: rnd(70000, 320000), age: rint(1800, 86000) });
}

function stepToken(t) {
  const prev = t.mc;
  if (t.rug && !t.dumping && ageSec(t) > t.rugAt && Math.random() < 0.02) t.dumping = rint(8, 20);
  let r;
  if (t.dumping > 0) { r = -rnd(0.06, 0.18); t.dumping--; } else {
    if (Math.random() < 0.025) t.trend = gauss() * 0.014;
    t.trend *= 0.97; r = t.trend + gauss() * t.vol;
    if (ageSec(t) > 3600) r -= 0.0003;
  }
  t.mc = Math.max(600, t.mc * Math.exp(r));
  t.flash = Math.sign(t.mc - prev);
  const act = 0.4 + Math.abs(r) * 40, n = Math.max(0, Math.round(rnd(0, 3) * act));
  const up = r >= 0, v = (liqUsd(t) * 0.006) * n * rnd(0.3, 1.8);
  t.txs += n; if (up) t.buys += n; else t.sells += n;
  t.volUsd += v; if (up) t.buyUsd += v; else t.sellUsd += v;
  if (up && Math.random() < 0.35) t.holders += 1; else if (!up && Math.random() < 0.12) t.holders = Math.max(2, t.holders - 1);
  t.views = Math.max(1, t.views + rint(-3, 4));
  if (t.mc > t.ath) t.ath = t.mc;
  t.ticks.push({ t: Math.floor(Date.now() / 1000), p: t.mc, v, b: up ? v : 0 });
  if (t.ticks.length > 7300) t.ticks.splice(0, 200);
}

function spawn() {
  const t = makeToken({ mc: rnd(3200, 6500), age: 1 });
  t.trend = Math.abs(gauss()) * 0.01; emit('spawn', t);
}

export function candles(t, interval) {
  const out = []; let cur = null;
  for (const k of t.ticks) {
    const b = Math.floor(k.t / interval) * interval;
    if (!cur || cur.t !== b) { cur = { t: b, o: cur ? cur.c : k.p, h: k.p, l: k.p, c: k.p, v: 0, b: 0 }; out.push(cur); }
    if (k.p > cur.h) cur.h = k.p; if (k.p < cur.l) cur.l = k.p; cur.c = k.p; cur.v += k.v; cur.b += k.b;
  }
  return out;
}

// ---------- portfolio ----------
export const posValueSol = (p) => { const t = M.tokens.get(p.id); return t ? (p.qty * priceUsd(t)) / M.solUsd : (p.qty * (p.lastMc || 0) / 1e9) / M.solUsd; };
export const positions = () => Object.values(S.positions);
export const holdings = () => positions().filter((p) => p.qty > 1e-9);
export const equitySol = () => S.sol + holdings().reduce((a, p) => a + posValueSol(p), 0);
export const pnlSol = (p) => p.sold + posValueSol(p) - p.invested;
export const totalPnlSol = () => positions().reduce((a, p) => a + pnlSol(p), 0);
export const feesOf = (pre) => pre.prio + pre.tip;
export const curPreset = () => S.settings.presets[S.settings.preset];
export const curSellPreset = () => S.settings.sellPresets[S.settings.preset];

export function deposit(sol) { S.sol += sol; S.deposited += sol; save(); emit('portfolio'); }

function impactOf(t, usd) { return Math.min(0.9, usd / (liqUsd(t) * 1.6)); }

export function buy(t, sol, opts = {}) {
  const pre = opts.preset || curPreset(); const fee = feesOf(pre);
  if (!t || !M.tokens.has(t.id)) return { ok: false, err: 'Token tidak tersedia' };
  if (!(sol > 0) || !Number.isFinite(sol)) return { ok: false, err: 'Masukkan jumlah SOL yang valid' };
  if (S.sol < sol + fee) return { ok: false, err: 'Saldo SOL tidak cukup', deposit: true };
  const usd = sol * M.solUsd, imp = impactOf(t, usd), slip = pre.slipAuto ? 30 : pre.slip;
  if (!opts.force && (imp * 50 > slip)) return { ok: false, err: `Slippage ${(imp * 50).toFixed(1)}% melebihi batas ${slip}%` };
  if (Math.random() < 0.015 && !opts.force) return { ok: false, err: 'Transaksi gagal: jaringan padat, coba lagi' };
  const fill = priceUsd(t) * (1 + imp / 2), qty = (usd * (1 - t.tax / 100)) / fill;
  S.sol -= sol + fee;
  const p = S.positions[t.id] || (S.positions[t.id] = { id: t.id, sym: t.sym, name: t.name, emoji: t.emoji, hue: t.hue, ca: t.ca, qty: 0, invested: 0, sold: 0, buys: 0, sells: 0, fees: 0, openedAt: Date.now(), lastMc: t.mc, tpsl: null, avgMc: 0 });
  p.avgMc = (p.avgMc * p.qty + t.mc * qty) / (p.qty + qty || 1);
  p.qty += qty; p.invested += sol + fee; p.buys++; p.fees += fee; p.lastMc = t.mc; p.lastAt = Date.now();
  if (pre.tpsl && !p.tpsl) { const o = TPSL_OPTIONS.find((x) => x.key === pre.tpsl); if (o) p.tpsl = o.rules.map((r) => ({ ...r, done: false, basis: p.invested })); }
  t.mc *= 1 + imp * 0.5; t.buyUsd += usd; t.volUsd += usd; t.buys++; t.txs++; t.holders++;
  S.trades.unshift({ id: rb58(10), tid: t.id, sym: t.sym, emoji: t.emoji, hue: t.hue, side: 'buy', sol, usd, qty, mc: t.mc, at: Date.now(), fee });
  S.trades.length = Math.min(S.trades.length, 300); S.rewards.credits += Math.floor(usd / 10); save(); emit('portfolio');
  return { ok: true, qty, fill, fee };
}

export function sell(t, pct, opts = {}) {
  const p = S.positions[t.id]; if (!p || p.qty <= 1e-9) return { ok: false, err: 'Anda tidak memiliki token ini' };
  const pre = opts.preset || curSellPreset(), fee = feesOf(curPreset());
  if (!(pct > 0) || !Number.isFinite(pct)) return { ok: false, err: 'Persentase jual tidak valid' };
  const qty = p.qty * Math.min(1, pct / 100), usd0 = qty * priceUsd(t), imp = impactOf(t, usd0), slip = pre.slipAuto ? 30 : pre.slip;
  if (!opts.force && imp * 50 > slip) return { ok: false, err: `Slippage ${(imp * 50).toFixed(1)}% melebihi batas ${slip}%` };
  if (t.rug && t.dumping > 0) return { ok: false, err: 'Pool ditarik (rug pull) — jual tidak dapat dieksekusi', retry: true };
  const usd = usd0 * (1 - imp / 2) * (1 - t.tax / 100), sol = usd / M.solUsd;
  S.sol += Math.max(0, sol - fee); p.qty -= qty; if (p.qty < 1e-9) p.qty = 0;
  p.sold += Math.max(0, sol - fee); p.sells++; p.fees += fee; p.lastMc = t.mc; p.lastAt = Date.now();
  if (p.qty === 0) p.tpsl = null;
  t.mc *= 1 - imp * 0.5; t.sellUsd += usd; t.volUsd += usd; t.sells++; t.txs++;
  S.trades.unshift({ id: rb58(10), tid: t.id, sym: t.sym, emoji: t.emoji, hue: t.hue, side: 'sell', sol, usd, qty, mc: t.mc, at: Date.now(), fee });
  S.trades.length = Math.min(S.trades.length, 300); save(); emit('portfolio');
  return { ok: true, sol, qty };
}

export function addOrder(o) { const t = M.tokens.get(o.tid); if (t) remember(t); S.orders.unshift({ id: rb58(8), at: Date.now(), ...o }); save(); emit('portfolio'); }
export function cancelOrder(id) { S.orders = S.orders.filter((o) => o.id !== id); save(); emit('portfolio'); }

export function processAutomation() {
  // TP / SL
  for (const p of holdings()) {
    const t = M.tokens.get(p.id); if (!t) continue; p.lastMc = t.mc;
    if (!p.tpsl) continue;
    const roi = (posValueSol(p) / (p.invested - p.sold + 1e-9) - 1) * 100;
    const gain = ((priceUsd(t) * 1e9) / Math.max(1, p.avgMc) - 1) * 100;
    for (const r of p.tpsl) {
      if (r.done) continue;
      if ((r.at > 0 && gain >= r.at) || (r.at < 0 && gain <= r.at)) {
        const res = sell(t, r.sell, { force: true });
        if (res.ok) { r.done = true; emit('auto', { kind: r.at > 0 ? 'TP' : 'SL', t, sol: res.sol, at: r.at }); }
        else if (!res.retry) r.done = true; // permanent failure: stop retrying
        break;
      }
    }
    void roi;
  }
  // limit orders
  for (const o of [...S.orders]) {
    const t = M.tokens.get(o.tid); if (!t) continue;
    const hit = o.cond === '<=' ? t.mc <= o.mc : t.mc >= o.mc;
    if (!hit) continue;
    const res = o.side === 'buy' ? buy(t, o.amount, { force: true }) : sell(t, o.amount, { force: true });
    if (res.retry) continue; // pool is being rugged: keep the order pending
    S.orders = S.orders.filter((x) => x.id !== o.id); save();
    emit('auto', { kind: 'LIMIT', t, ok: res.ok, side: o.side, err: res.err });
  }
}

let started = false;
export function start() {
  if (started) return; started = true; seedMarket();
  let spawnIn = 4;
  setInterval(() => {
    M.tickN++; M.solUsd = Math.max(100, M.solUsd * Math.exp(gauss() * 0.00035));
    for (const t of M.tokens.values()) stepToken(t);
    if (--spawnIn <= 0) { spawn(); spawnIn = rint(4, 9); }
    // prune
    if (M.tokens.size > 70) {
      const keep = new Set([...holdings().map((p) => p.id), ...S.favs, ...S.orders.map((o) => o.tid)]);
      const old = [...M.tokens.values()].filter((t) => !keep.has(t.id) && stageOf(t) === 'new').sort((a, b) => a.created - b.created);
      old.slice(0, M.tokens.size - 62).forEach((t) => M.tokens.delete(t.id));
    }
    processAutomation();
    if (M.tickN % 4 === 0) { const h = (S.eqHist ||= []); h.push([Date.now(), equitySol() * M.solUsd]); if (h.length > 900) h.splice(0, h.length - 900); }
    if (M.tickN % 20 === 0) save();
    emit('tick', M.tickN);
  }, 1000);
}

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
  for (let i = 0; i < n; i++) { const buyS = Math.random() < 0.56; const usd = rnd(30, 1800); out.push({ addr: rb58(44), side: buyS ? 'buy' : 'sell', usd, sol: usd / M.solUsd, qty: usd / (priceUsd(t) || 1e-9), at: now - i * rint(1500, 9000), mc: t.mc * rnd(0.9, 1.1) }); }
  return out;
}
export function fakeTraders(n = 24) {
  const names = ['yenni', 'cupsey', 'frank', 'ansem', 'gake', 'marcell', 'kev', 'jijo', 'dv', 'leens', 'orange', 'sweep', 'exy', 'mitch', 'chair', 'euris', 'bandit', 'pow', 'zrool', 'cooker', 'bastille', 'insyder', 'dior', 'clukz'];
  return names.slice(0, n).map((nm, i) => ({ name: nm, addr: rb58(44), pnl7: rnd(2, 280) * (1 - i / 40), roi: rnd(40, 900), win: rnd(38, 82), txs: rint(40, 900), vol: rnd(10, 900) * 1000, hue: rint(0, 359), followers: rint(100, 9000) })).sort((a, b) => b.pnl7 - a.pnl7);
}
