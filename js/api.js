// api.js — klien tipis ke Supabase (GoTrue + PostgREST) memakai fetch. Tanpa service-role key.
// Semua perubahan saldo/posisi terjadi lewat RPC server; klien hanya mengirim niat + batas slippage.
import { CONFIG, configured } from './config.js';

const SK = 'rift.session.v1'; // hanya token sesi; BUKAN saldo/posisi
let session = null;
const listeners = new Set();

const ERR = {
  not_authenticated: 'Sesi berakhir. Silakan masuk lagi.',
  account_not_found: 'Akun simulasi belum siap. Coba muat ulang.',
  account_suspended: 'Akun ini dinonaktifkan.',
  invalid_amount: 'Jumlah tidak valid.',
  invalid_token: 'Token tidak ditemukan.',
  invalid_slippage: 'Batas slippage tidak valid.',
  invalid_idempotency_key: 'Permintaan tidak valid.',
  idempotency_conflict: 'Permintaan ganda dengan parameter berbeda ditolak.',
  insufficient_balance: 'Saldo USDC tidak cukup',
  insufficient_quantity: 'Jumlah token tidak cukup untuk dijual',
  slippage_exceeded: 'Harga bergerak melebihi batas slippage — coba lagi atau naikkan slippage',
  rug_pull_in_progress: 'Pool ditarik (rug pull) — jual tidak dapat dieksekusi',
  rate_limited: 'Terlalu banyak permintaan, coba sesaat lagi',
  group_exists: 'Nama grup sudah dipakai.',
  group_limit: 'Maksimal 20 grup.',
  default_group: 'Grup Default tidak bisa diubah atau dihapus.',
  group_not_found: 'Grup tidak ditemukan.',
  invalid_group: 'Grup tidak valid.',
  invalid_group_name: 'Nama grup harus 1–30 karakter tanpa karakter kontrol.',
  invalid_remark: 'Remark maksimal 100 karakter tanpa karakter kontrol.',
  watch_limit: 'Watchlist penuh (maksimal 500 item).',
  invalid_import: 'Data impor tidak valid.',
  version_conflict: 'Pengaturan diperbarui dari sesi lain.',
  invalid_preferences: 'Nilai pengaturan tidak valid.',
  preferences_too_large: 'Pengaturan terlalu besar.',
};
export class ApiError extends Error {
  constructor(code, message, status) { super(message); this.code = code; this.status = status || 0; }
}
export const isConfigured = configured;
export const onAuth = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const notify = () => listeners.forEach((f) => { try { f(session); } catch (e) { console.error(e); } });

function saveSession() { try { session ? localStorage.setItem(SK, JSON.stringify(session)) : localStorage.removeItem(SK); } catch (e) { /* ignore */ } }
function loadSession() { try { const s = JSON.parse(localStorage.getItem(SK)); if (s && s.access_token && s.refresh_token) return s; } catch (e) { /* ignore */ } return null; }
function setSession(r) {
  session = { access_token: r.access_token, refresh_token: r.refresh_token, expires_at: r.expires_at || Math.floor(Date.now() / 1000) + (r.expires_in || 3600), user: r.user || session?.user };
  saveSession();
}
export const user = () => session?.user || null;
export const hasSession = () => Boolean(session);

async function raw(path, { method = 'GET', body, token, headers = {} } = {}) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), CONFIG.requestTimeoutMs);
  try {
    const res = await fetch(CONFIG.supabaseUrl.replace(/\/$/, '') + path, {
      method, headers: { apikey: CONFIG.supabaseAnonKey, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal,
    });
    let data = null; try { data = await res.json(); } catch (e) { /* kosong */ }
    return { res, data };
  } catch (e) {
    // Timeout/jaringan: error transien (status 0). Trade mengulang dengan key idempotensi yang SAMA, sehingga tidak pernah ganda.
    throw new ApiError('network', ctl.signal.aborted ? 'Permintaan melebihi batas waktu. Coba lagi.' : 'Jaringan bermasalah. Cek koneksi lalu coba lagi.', 0);
  } finally { clearTimeout(to); }
}
function parseError(res, data) {
  const msg = String(data?.message || data?.msg || data?.error_description || data?.error || res.statusText || 'Kesalahan');
  const code = Object.keys(ERR).find((c) => msg.includes(c)) || data?.error_code || data?.code || '';
  return new ApiError(code, ERR[code] || msg, res.status);
}

export async function restore() {
  if (!isConfigured()) return null;
  session = loadSession();
  if (session) { try { await ensureFresh(true); } catch (e) { if (e.code === 'not_authenticated') signOutLocal(); } }
  return session;
}
function signOutLocal() { session = null; saveSession(); notify(); }

let refreshing = null;
async function ensureFresh(force = false) {
  if (!session) throw new ApiError('not_authenticated', ERR.not_authenticated, 401);
  if (!force && session.expires_at - Math.floor(Date.now() / 1000) > 60) return;
  refreshing ||= (async () => {
    try {
      const { res, data } = await raw('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session.refresh_token } });
      if (!res.ok) { if (res.status >= 400 && res.status < 500) { signOutLocal(); throw new ApiError('not_authenticated', ERR.not_authenticated, 401); } throw parseError(res, data); }
      setSession(data);
    } finally { refreshing = null; }
  })();
  return refreshing;
}

export async function signUp(email, password) {
  const { res, data } = await raw('/auth/v1/signup', { method: 'POST', body: { email, password } });
  if (!res.ok) throw parseError(res, data);
  if (data.access_token) { setSession(data); notify(); return { signedIn: true }; }
  return { signedIn: false, needsConfirm: true };
}
export async function signIn(email, password) {
  const { res, data } = await raw('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  if (!res.ok) throw parseError(res, data);
  setSession(data); notify(); return { signedIn: true };
}
export async function signOut() {
  try { if (session) await raw('/auth/v1/logout', { method: 'POST', token: session.access_token }); } catch (e) { /* ignore */ }
  signOutLocal();
}

// Panggilan terautentikasi. 401 => coba refresh sekali, lalu paksa keluar.
async function authed(path, opts = {}, retried = false) {
  await ensureFresh();
  const { res, data } = await raw(path, { ...opts, token: session.access_token });
  if (res.status === 401 && !retried) { await ensureFresh(true); return authed(path, opts, true); }
  if (!res.ok) {
    const e = parseError(res, data);
    if (res.status === 401) { signOutLocal(); throw new ApiError('not_authenticated', ERR.not_authenticated, 401); }
    throw e;
  }
  return data;
}
export const rpc = (fn, args = {}) => authed('/rest/v1/rpc/' + fn, { method: 'POST', body: args });
export const select = (table, query = '') => authed(`/rest/v1/${table}?${query}`);

// Trade dengan retry aman: key idempotensi SAMA dipakai ulang saat gagal jaringan/5xx.
export async function trade(fn, args) {
  const key = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()).replace(/-/g, '');
  let last;
  for (let i = 0; i < 3; i++) {
    try { return await rpc(fn, { ...args, p_idempotency_key: key }); } catch (e) {
      last = e;
      const transient = !(e instanceof ApiError) || e.status >= 500 || e.status === 0;
      if (!transient) throw e;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw last instanceof ApiError ? last : new ApiError('network', 'Jaringan bermasalah. Cek koneksi lalu coba lagi.', 0);
}
