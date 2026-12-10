// prefs-spec.js — spesifikasi murni (tanpa DOM/jaringan) untuk preferensi Discover/Trenches.
// HARUS sama dengan validasi server (migrasi 20261210000300). Tes DB memeriksa kesamaannya.
export const AGES = ['1m', '5m', '1h', '6h', '24h'];
export const AGE_SEC = { '1m': 60, '5m': 300, '1h': 3600, '6h': 21600, '24h': 86400 };
export const SORTS = [['saved', 'Time Saved'], ['created', 'Token Created Date'], ['liq', 'Liquidity'], ['price', 'Harga'], ['vol', 'Vol'], ['txs', 'Transaksi'], ['mc', 'Market Cap'], ['pct', 'Perubahan %']];
export const DIRS = ['desc', 'asc'];
export const PLATFORMS = ['Pumpfun', 'Mayhem', 'Bonk', 'Bonkers', 'Bags', 'Moonshot', 'Believe', 'Boop', 'Pump AMM', 'Meteora', 'Radium', 'Moonit', 'Stonk.fun', 'Kickstart', 'Orynth', 'Heaven', 'Launchlab', 'Trends.fun', 'Sugar', 'Zora', 'Studio'];
export const FLAGS = ['x', 'tg', 'web', 'rug'];
// batas atas per kunci rentang, dalam satuan tampilan UI (K = ribuan USD, m = menit, % = persen)
export const RANGE_LIMITS = { mc: 1e9, liq: 1e9, vol: 1e9, holders: 1e9, txs: 1e9, pct10: 100, dev: 100, sniper: 100, bundler: 100, age: 525600 };

export const emptyFilter = () => ({ platforms: [], ranges: {}, flags: [] });
export const DEFAULTS = () => ({ discover: { age: '1h', sort: 'saved', dir: 'desc', filter: emptyFilter() }, trenches: { filter: emptyFilter() } });

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const numOk = (v, max) => v === null || v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max);
const uniqIn = (arr, allowed, maxLen) => Array.isArray(arr) && arr.length <= maxLen && arr.every((x) => typeof x === 'string' && allowed.includes(x)) && new Set(arr).size === arr.length;

export function filterOk(f) {
  if (!isObj(f) || Object.keys(f).some((k) => !['platforms', 'flags', 'ranges'].includes(k))) return false;
  if ('platforms' in f && !uniqIn(f.platforms, PLATFORMS, 21)) return false;
  if ('flags' in f && !uniqIn(f.flags, FLAGS, 4)) return false;
  if ('ranges' in f) {
    if (!isObj(f.ranges)) return false;
    for (const [k, r] of Object.entries(f.ranges)) {
      if (!(k in RANGE_LIMITS) || !isObj(r) || Object.keys(r).some((x) => x !== 'min' && x !== 'max')) return false;
      if (!numOk(r.min, RANGE_LIMITS[k]) || !numOk(r.max, RANGE_LIMITS[k])) return false;
      if (typeof r.min === 'number' && typeof r.max === 'number' && r.min > r.max) return false;
    }
  }
  return true;
}
const FIELD_OK = {
  age: (v) => AGES.includes(v), sort: (v) => SORTS.some(([k]) => k === v), dir: (v) => DIRS.includes(v), filter: filterOk,
};
export function nsOk(ns, p) {
  if (!isObj(p)) return false;
  const keys = ns === 'discover' ? ['age', 'sort', 'dir', 'filter'] : ns === 'trenches' ? ['filter'] : null;
  if (!keys) return true;
  return Object.keys(p).every((k) => keys.includes(k) && FIELD_OK[k](p[k]));
}
// Ambil hanya field yang valid (data rusak/lama tidak boleh merusak tampilan); sisanya jatuh ke default.
export function sanitizeNs(ns, p) {
  const out = {}; if (!isObj(p)) return out;
  const keys = ns === 'discover' ? ['age', 'sort', 'dir', 'filter'] : ns === 'trenches' ? ['filter'] : [];
  for (const k of keys) if (k in p && FIELD_OK[k](p[k])) out[k] = JSON.parse(JSON.stringify(p[k]));
  return out;
}
