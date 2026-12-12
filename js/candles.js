// candles.js — riwayat harga & candle OHLC+volume NYATA dari server (Fase 3).
// Sumber: RPC rift_token_candles (harga = fungsi engine server token_mc; volume = trade sukses, seluruh pasar, USDC).
// Klien tidak menghasilkan harga/volume: hanya menampilkan, menggabungkan candle baru, dan (opsional) menggeser candle LIVE
// mengikuti harga mirror engine agar sama dengan header; koreksi server menggantikannya pada polling berikutnya.
import { rpc, ApiError } from './api.js';
import { emit } from './core.js';
import { createPoller } from './activity.js';

export const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '24h'];
export const TF_SEC = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '24h': 86400 };
export const FULL = 120, POLL = 10000;
const isMissing = (e) => e instanceof ApiError && (e.status === 404 || e.code === 'PGRST202');
const norm = (c) => ({ t: Number(c.t), o: Number(c.o), h: Number(c.h), l: Number(c.l), c: Number(c.c), v: Number(c.v), n: Number(c.n), live: !!c.live });

// Satu feed per halaman token. state: 'loading' | 'ok' | 'empty' | 'error' | 'unavailable'
export function createCandleFeed(tokenNo, { onChange = () => {}, tf = '1m' } = {}) {
  const f = { tokenNo, tf: TIMEFRAMES.includes(tf) ? tf : '1m', state: 'loading', candles: [], last: null, lastTrade: null, asOf: 0, supply: 0, born: true, loadedTf: null, lastOk: 0 };
  let gen = 0, alive = true;
  const bucket = (sec) => Math.floor(sec / TF_SEC[f.tf]) * TF_SEC[f.tf];
  const merge = (arr) => { const m = new Map(f.candles.map((c) => [c.t, c])); arr.forEach((c) => m.set(c.t, c)); f.candles = [...m.values()].sort((a, b) => a.t - b.t).slice(-300); };
  async function job() {
    const my = gen, tfNow = f.tf, w = TF_SEC[tfNow];
    const full = f.loadedTf !== tfNow || !f.candles.length;
    const limit = full ? FULL : Math.min(FULL, Math.ceil((Date.now() - f.lastOk) / (w * 1000)) + 2);
    try {
      const r = await rpc('rift_token_candles', { p_token_no: tokenNo, p_timeframe: tfNow, p_limit: limit });
      if (!alive || my !== gen) return; // token/timeframe sudah berganti: hasil lama dibuang
      f.asOf = Number(r.as_of) || f.asOf; f.born = r.born !== false; f.supply = Number(r.supply) || f.supply;
      f.last = r.last ? { mc: Number(r.last.mc), price: Number(r.last.price) } : null;
      f.lastTrade = r.last_trade ? { at: Number(r.last_trade.at) * 1000, mc: Number(r.last_trade.mc) } : null;
      const cs = (r.candles || []).map(norm);
      if (full || limit >= FULL) f.candles = cs; else merge(cs);
      f.loadedTf = tfNow; f.lastOk = Date.now();
      f.state = f.candles.length ? 'ok' : 'empty';
    } catch (e) {
      if (!alive || my !== gen) return;
      f.state = isMissing(e) ? 'unavailable' : f.candles.length ? 'ok' : 'error';
      f.error = !isMissing(e) && f.candles.length > 0; // data lama dipertahankan, ditandai usang
      if (e.code === 'not_authenticated') emit('session-expired');
      onChange(f); throw e;
    }
    f.error = false; onChange(f);
  }
  const poll = createPoller(job, { interval: POLL, enabled: () => f.state !== 'unavailable' });
  f.start = () => poll.start();
  f.stop = () => { alive = false; gen++; poll.stop(); };
  f.setTf = (tf) => { if (!TIMEFRAMES.includes(tf) || tf === f.tf) return; f.tf = tf; gen++; f.candles = []; f.state = 'loading'; f.loadedTf = null; f.error = false; onChange(f); poll.refresh(); };
  f.refresh = () => poll.refresh();
  // Geser candle live mengikuti harga mirror engine (display saja; server mengoreksi di polling berikutnya).
  f.tick = (mc, serverSec) => {
    const l = f.candles[f.candles.length - 1]; if (!l || f.state !== 'ok' || !Number.isFinite(mc)) return false;
    const b = bucket(serverSec);
    if (b === l.t) { l.c = mc; l.h = Math.max(l.h, mc); l.l = Math.min(l.l, mc); l.live = true; }
    else if (b > l.t && b <= l.t + TF_SEC[f.tf] * 2) { l.live = false; f.candles.push({ t: b, o: l.c, h: Math.max(l.c, mc), l: Math.min(l.c, mc), c: mc, v: 0, n: 0, live: true }); }
    else return false;
    return true;
  };
  return f;
}
