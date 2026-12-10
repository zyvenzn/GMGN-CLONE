// prefs.js — preferensi per akun (Discover: age/sort/arah/filter; Trenches: filter) di atas rift_preferences.
// Mode (sama seperti watchlist.js):
//   'server' : RPC rift_get/set_preferences ada -> server adalah sumber kebenaran; tulis dengan debounce + cek versi.
//   'local'  : RPC belum ada (404/PGRST202) -> localStorage per user id.
//   'error'  : backend ada tapi gagal sementara -> perubahan hanya di memori sesi ini (TIDAK ditulis ke server/lokal,
//              karena versi server tidak diketahui; mencegah menimpa data server). Dimuat ulang saat halaman dibuka lagi.
// Tidak ada sinkronisasi otomatis lokal -> server. Pengaturan lama S.settings.tf (global) hanya diklaim oleh akun
// pertama yang memakai mode lokal; di mode server tidak dikirim.
import { S, save, emit } from './core.js';
import { rpc, user, ApiError } from './api.js';
import { DEFAULTS, nsOk, sanitizeNs } from './prefs-spec.js';

export const P = { mode: 'unknown', data: {}, version: 0, notice: '' };
const isMissingRpc = (e) => e instanceof ApiError && (e.status === 404 || e.code === 'PGRST202');
const uid = () => user()?.id || 'anon';
const clone = (x) => JSON.parse(JSON.stringify(x));
const NS = ['discover', 'trenches'];

function sanitizeAll(d) { const out = {}; for (const ns of NS) { const s = sanitizeNs(ns, d?.[ns]); if (Object.keys(s).length) out[ns] = s; } return out; }
function localStore() {
  const all = (S.prefsLocal ||= {});
  if (!all[uid()]) {
    all[uid()] = {};
    if (!S.tfClaimed && S.settings?.tf) { // filter Trenches lama (global per perangkat) -> klaim akun pertama
      const s = sanitizeNs('trenches', { filter: S.settings.tf }); if (s.filter) all[uid()].trenches = s;
      S.tfClaimed = uid();
    }
    save();
  }
  return all[uid()];
}

export function getPref(ns) {
  const base = DEFAULTS()[ns];
  return { ...base, ...clone(P.data[ns] || {}) };
}

let loading = null;
export function loadPrefs(force = false) {
  if (!force && P.mode !== 'unknown' && P.mode !== 'error') return Promise.resolve(P.mode);
  loading ||= (async () => {
    try {
      const r = await rpc('rift_get_preferences'); P.data = sanitizeAll(r.data); P.version = r.version; P.mode = 'server';
    } catch (e) {
      if (isMissingRpc(e)) { P.mode = 'local'; P.data = sanitizeAll(localStore()); P.version = 0; } else if (e.code === 'not_authenticated') P.mode = 'unknown'; else P.mode = 'error';
    } finally { loading = null; emit('prefs'); }
    return P.mode;
  })();
  return loading;
}
export function resetPrefs() { clearTimeout(timer); timer = null; pending = {}; P.mode = 'unknown'; P.data = {}; P.version = 0; P.notice = ''; loading = null; emit('prefs'); }

let pending = {}, timer = null, flushing = false;
export async function setPref(ns, patch) {
  if (!NS.includes(ns) || !nsOk(ns, patch)) throw new ApiError('invalid_preferences', 'Nilai pengaturan tidak valid.', 0);
  await loadPrefs();
  P.data[ns] = { ...(P.data[ns] || {}), ...clone(patch) };
  if (P.mode === 'local') { const l = localStore(); l[ns] = { ...(l[ns] || {}), ...clone(patch) }; save(); } else if (P.mode === 'server') {
    pending[ns] = { ...(pending[ns] || {}), ...clone(patch) }; clearTimeout(timer); timer = setTimeout(flushPrefs, 250);
  } else P.notice = 'Pengaturan tidak tersimpan (server tidak terjangkau).';
  emit('prefs');
}

export async function flushPrefs() {
  clearTimeout(timer); timer = null;
  if (flushing) { timer = setTimeout(flushPrefs, 100); return; }
  if (!Object.keys(pending).length || P.mode !== 'server') return;
  const snap = pending; pending = {}; flushing = true;
  try {
    const r = await rpc('rift_set_preferences', { p_patch: snap, p_expected_version: P.version });
    P.version = r.version; P.data = { ...sanitizeAll(r.data) };
    for (const [ns, p] of Object.entries(pending)) P.data[ns] = { ...(P.data[ns] || {}), ...p }; // perubahan yang tiba selama penyimpanan
  } catch (e) {
    if (e.code === 'version_conflict' || e.code === 'invalid_preferences') { // server menang; jangan menimpa
      pending = {}; P.notice = e.code === 'version_conflict' ? 'Pengaturan diperbarui dari sesi lain; perubahan terakhir tidak diterapkan.' : 'Pengaturan ditolak server.';
      flushing = false; await loadPrefs(true); return;
    }
    for (const [ns, p] of Object.entries(snap)) pending[ns] = { ...p, ...(pending[ns] || {}) }; // jaringan: coba lagi nanti
    P.notice = 'Pengaturan belum tersimpan; akan dicoba lagi.'; timer = setTimeout(flushPrefs, 3000);
  } finally { flushing = false; emit('prefs'); }
}
