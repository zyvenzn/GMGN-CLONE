// activity.js — metrik aktivitas pasar NYATA dari backend (Fase 1.4.3).
// Sumber: RPC rift_market_activity / rift_market_trending / rift_market_hot_searches (agregat dari trade sukses
// dan event pencarian). Klien TIDAK mengarang angka: bila belum ada data atau RPC belum tersedia, nilai = null ("—").
// Polling 15 detik, hanya saat halaman terlihat, tanpa request tumpang tindih, tanpa request ganda dalam satu siklus.
import { rpc, ApiError, user } from './api.js';
import { emit } from './core.js';
import { tokenNo } from './market.js';

export const POLL_MS = 15000;
export const WINDOWS = ['1m', '5m', '1h', '6h', '24h'];
let epoch = 0; // naik saat reset (logout/ganti akun): hasil request lama dibuang
const CHUNK = 100; // batas p_token_nos di backend

export const A = {
  status: 'unknown',                // 'unknown' | 'ok' | 'unavailable' (RPC belum ada) | 'error' (gagal sementara, data lama dipertahankan)
  metrics: new Map(),               // `${win}:${n}` -> metrik token
  trend: {}, hot: {},               // win -> { tokens: [...], asOf }
  asOf: 0,
};
const isMissingRpc = (e) => e instanceof ApiError && (e.status === 404 || e.code === 'PGRST202');
const num = (v) => (v == null ? 0 : Number(v));

function note(e) {
  if (!e) { A.status = 'ok'; return; }
  if (isMissingRpc(e)) A.status = 'unavailable';
  else if (A.status !== 'unavailable') A.status = 'error';
  if (e.code === 'not_authenticated') emit('session-expired');
}
export function resetActivity() { epoch++; A.status = 'unknown'; A.metrics.clear(); A.trend = {}; A.hot = {}; A.asOf = 0; inflight.clear(); recorded.clear(); emit('activity'); }

// Permintaan identik yang sedang berjalan dipakai bersama (tidak ada request ganda).
const inflight = new Map();
function once(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p); return p;
}

const normTok = (r) => ({
  n: Number(r.token_no), txs: num(r.txs), buys: num(r.buys), sells: num(r.sells), volume: num(r.volume_usdc), buyUsd: num(r.buy_usdc), sellUsd: num(r.sell_usdc),
  traders: num(r.traders), searchers: num(r.searchers), holders: num(r.holders), score: num(r.score_usdc),
});

// Metrik token (sudah diverifikasi server) untuk jendela tertentu, atau null bila belum dimuat.
export const getMetric = (win, n) => A.metrics.get(win + ':' + n) || null;
export const getTrend = (win) => A.trend[win] || null;
export const getHot = (win) => A.hot[win] || null;

export async function fetchActivity(win, tokenNos) {
  const uniq = [...new Set(tokenNos.filter((n) => Number.isInteger(n) && n >= 0))].sort((a, b) => a - b);
  for (let i = 0; i < uniq.length; i += CHUNK) {
    const part = uniq.slice(i, i + CHUNK);
    try {
      const e0 = epoch; const r = await once(`act|${win}|${part.join(',')}`, () => rpc('rift_market_activity', { p_window: win, p_token_nos: part }));
      if (e0 !== epoch) return;
      for (const x of r.tokens || []) A.metrics.set(win + ':' + Number(x.token_no), normTok(x));
      A.asOf = Number(r.as_of) || A.asOf; note(null);
    } catch (e) { note(e); throw e; }
  }
  emit('activity');
}
export async function fetchTrending(win, limit = 20) {
  try {
    const e0 = epoch; const r = await once(`trend|${win}|${limit}`, () => rpc('rift_market_trending', { p_window: win, p_limit: limit }));
    if (e0 !== epoch) return;
    A.trend[win] = { tokens: (r.tokens || []).map(normTok), asOf: Number(r.as_of) || 0 }; note(null);
  } catch (e) { note(e); throw e; }
  emit('activity');
}
export async function fetchHot(win, limit = 20) {
  try {
    const e0 = epoch; const r = await once(`hot|${win}|${limit}`, () => rpc('rift_market_hot_searches', { p_window: win, p_limit: limit }));
    if (e0 !== epoch) return;
    A.hot[win] = { tokens: (r.tokens || []).map((x) => ({ n: Number(x.token_no), searchers: num(x.searchers) })), asOf: Number(r.as_of) || 0 }; note(null);
  } catch (e) { note(e); throw e; }
  emit('activity');
}

// ---------- pencatatan pencarian ----------
// Dipanggil HANYA saat pengguna memilih token dari hasil pencarian. Tidak menyimpan teks query. Tidak pernah menghalangi navigasi.
const recorded = new Map(); // `${uid}:${n}` -> ms (hanya mengurangi panggilan percuma; dedupe sebenarnya ada di backend)
export function recordSearch(id) {
  const n = tokenNo(id); if (n === null || A.status === 'unavailable') return Promise.resolve(false);
  const k = (user()?.id || 'anon') + ':' + n, last = recorded.get(k);
  if (last && Date.now() - last < 10 * 60 * 1000) return Promise.resolve(false);
  recorded.set(k, Date.now());
  return rpc('rift_record_search', { p_token_no: n }).then(() => true, (e) => { recorded.delete(k); if (isMissingRpc(e)) A.status = 'unavailable'; return false; }); // kegagalan ditelan
}

// ---------- poller ----------
// job() dijalankan segera, lalu 15 dtk setelah job SEBELUMNYA selesai (setTimeout berantai => tidak tumpang tindih).
// Berhenti saat halaman tersembunyi atau stop(); lanjut segera saat terlihat lagi. refresh() digabung bila job masih berjalan.
export function createPoller(job, { interval = POLL_MS, visible = () => document.visibilityState === 'visible', enabled = () => A.status !== 'unavailable' } = {}) {
  let timer = null, running = false, again = false, alive = false, gen = 0;
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const schedule = () => { clear(); if (alive && visible()) timer = setTimeout(run, interval); };
  async function run() {
    clear();
    if (!alive || !visible() || !enabled()) return;
    if (running) { again = true; return; }
    running = true; const my = gen;
    try { await job(); } catch (e) { /* status ditangani di fetch*; data lama dipertahankan */ }
    running = false;
    if (!alive) return;
    if (again || my !== gen) { again = false; return run(); }
    schedule();
  }
  const onVis = () => { if (!alive) return; if (visible()) run(); else clear(); };
  return {
    start() { if (alive) return; alive = true; gen++; document.addEventListener('visibilitychange', onVis); run(); },
    stop() { alive = false; gen++; clear(); again = false; document.removeEventListener('visibilitychange', onVis); },
    refresh() { if (alive) run(); },
    get running() { return running; },
  };
}
