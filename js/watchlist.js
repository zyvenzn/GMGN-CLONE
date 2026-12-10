// watchlist.js — watchlist/grup/remark per akun.
// Mode:
//   'server' : RPC rift_watch_* tersedia -> server adalah SATU-SATUNYA sumber kebenaran.
//   'local'  : RPC belum ada di backend (PostgREST 404/PGRST202) -> data disimpan di localStorage perangkat, per user id.
//   'error'  : backend ada tetapi gagal sementara (jaringan/5xx) -> tidak ada tulis lokal (mencegah data bercabang).
// Tidak ada sinkronisasi otomatis. Data lokal TIDAK PERNAH dikirim, dihapus, atau menimpa data server
// kecuali pengguna menekan "Impor" (RPC rift_watch_import: hanya menambah). Data lokal selalu dipertahankan.
import { S, save, emit } from './core.js';
import { rpc, user, ApiError } from './api.js';
import { tokenId, tokenNo } from './market.js';

export const W = { mode: 'unknown', groups: [], items: [] }; // items: {gid, id, tok, remark}

const isMissingRpc = (e) => e instanceof ApiError && (e.status === 404 || e.code === 'PGRST202');
const uid = () => user()?.id || 'anon';
const newId = () => 'L' + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')).slice(0, 16);

// ---------- penyimpanan lokal (per user id) ----------
function local() {
  const all = (S.watchLocal ||= {});
  let l = all[uid()];
  if (!l) {
    l = all[uid()] = { groups: [{ id: 'default', name: 'Default', is_default: true }], items: [] };
    // Favorit lama (S.favs, global per perangkat) diklaim oleh akun pertama yang memakai mode lokal; S.favs sendiri tidak dihapus.
    if (!S.favsClaimed && Array.isArray(S.favs)) {
      S.favs.forEach((id) => { const n = tokenNo(id); if (n !== null) l.items.push({ gid: 'default', tok: n, remark: '' }); });
      S.favsClaimed = uid();
    }
    save();
  }
  return l;
}
const fromLocal = () => {
  const l = local();
  W.groups = l.groups.map((g, i) => ({ id: g.id, name: g.name, is_default: !!g.is_default, position: i }));
  W.items = l.items.map((i) => ({ gid: i.gid, tok: i.tok, id: tokenId(i.tok), remark: i.remark || '', at: i.at || 0 }));
};
const fromServer = (st) => {
  W.groups = (st.groups || []).map((g) => ({ id: g.id, name: g.name, is_default: !!g.is_default, position: g.position }));
  W.items = (st.items || []).map((i) => ({ gid: i.group_id, tok: Number(i.token_no), id: tokenId(Number(i.token_no)), remark: i.remark || '', at: Date.parse(i.created_at) || 0 }));
};

// ---------- muat ----------
let loading = null;
export function loadWatch(force = false) {
  if (!force && W.mode !== 'unknown' && W.mode !== 'error') return Promise.resolve(W.mode);
  loading ||= (async () => {
    try { fromServer(await rpc('rift_watch_get')); W.mode = 'server'; } catch (e) {
      if (isMissingRpc(e)) { W.mode = 'local'; fromLocal(); } else if (e.code === 'not_authenticated') { W.mode = 'unknown'; } else { W.mode = 'error'; }
    } finally { loading = null; emit('watch'); }
    return W.mode;
  })();
  return loading;
}
export function resetWatch() { W.mode = 'unknown'; W.groups = []; W.items = []; loading = null; emit('watch'); }

// ---------- baca ----------
export const watchReady = () => W.mode === 'server' || W.mode === 'local';
export const isWatched = (tid) => W.items.some((i) => i.id === tid);
export const groupIdsOf = (tid) => W.items.filter((i) => i.id === tid).map((i) => i.gid);
export const remarkOf = (tid) => (W.items.find((i) => i.id === tid && i.remark) || {}).remark || '';
export const defaultGroup = () => W.groups.find((g) => g.is_default);
// Token unik pada grup (atau semua grup bila gid kosong), urut sesuai waktu ditambahkan.
export function watchTokens(gid) {
  const seen = new Set(); const out = [];
  for (const i of W.items) if ((!gid || i.gid === gid) && !seen.has(i.id)) {
    seen.add(i.id);
    const at = Math.min(...W.items.filter((x) => x.id === i.id && (!gid || x.gid === gid)).map((x) => x.at || 0)); // saat pertama disimpan
    out.push({ id: i.id, remark: gid ? i.remark : remarkOf(i.id), at });
  }
  return out;
}

// ---------- tulis ----------
const unavailable = () => new ApiError('watch_unavailable', 'Watchlist belum bisa dimuat. Periksa koneksi lalu coba lagi.', 0);
async function ready() { if (!watchReady()) await loadWatch(true); if (!watchReady()) throw unavailable(); }

async function viaServer(fn, args) {
  const st = await rpc(fn, args); fromServer(st); emit('watch'); return st;
}
const nm = (s) => String(s ?? '').trim();

export async function setItem(tid, groupIds, remark = '') {
  await ready(); const n = tokenNo(tid); if (n === null) throw new ApiError('invalid_token', 'Token tidak ditemukan.', 0);
  if (W.mode === 'server') return viaServer('rift_watch_set_item', { p_token_no: n, p_group_ids: groupIds, p_remark: nm(remark) });
  const l = local(); const r = nm(remark);
  if (r.length > 100) throw new ApiError('invalid_remark', 'Remark maksimal 100 karakter.', 0);
  l.items = l.items.filter((i) => i.tok !== n || groupIds.includes(i.gid));
  for (const g of groupIds) { const ex = l.items.find((i) => i.tok === n && i.gid === g); if (ex) ex.remark = r; else l.items.push({ gid: g, tok: n, remark: r, at: Date.now() }); }
  save(); fromLocal(); emit('watch');
}
export async function toggleWatch(tid) { // bintang cepat: tambah ke Default / hapus dari semua grup
  await ready();
  if (isWatched(tid)) return setItem(tid, []);
  return setItem(tid, [defaultGroup().id], '');
}
export async function createGroup(name) {
  await ready(); const v = nm(name);
  if (W.mode === 'server') return viaServer('rift_watch_create_group', { p_name: v });
  if (!v || v.length > 30) throw new ApiError('invalid_group_name', 'Nama grup 1–30 karakter.', 0);
  const l = local();
  if (l.groups.some((g) => g.name.toLowerCase() === v.toLowerCase())) throw new ApiError('group_exists', 'Nama grup sudah dipakai.', 0);
  if (l.groups.length >= 20) throw new ApiError('group_limit', 'Maksimal 20 grup.', 0);
  l.groups.push({ id: newId(), name: v, is_default: false }); save(); fromLocal(); emit('watch');
}
export async function renameGroup(id, name) {
  await ready(); const v = nm(name);
  if (W.mode === 'server') return viaServer('rift_watch_rename_group', { p_group_id: id, p_name: v });
  const l = local(); const g = l.groups.find((x) => x.id === id);
  if (!g) throw new ApiError('group_not_found', 'Grup tidak ditemukan.', 0);
  if (g.is_default) throw new ApiError('default_group', 'Grup Default tidak bisa diubah.', 0);
  if (!v || v.length > 30) throw new ApiError('invalid_group_name', 'Nama grup 1–30 karakter.', 0);
  if (l.groups.some((x) => x.id !== id && x.name.toLowerCase() === v.toLowerCase())) throw new ApiError('group_exists', 'Nama grup sudah dipakai.', 0);
  g.name = v; save(); fromLocal(); emit('watch');
}
export async function deleteGroup(id) {
  await ready();
  if (W.mode === 'server') return viaServer('rift_watch_delete_group', { p_group_id: id });
  const l = local(); const g = l.groups.find((x) => x.id === id);
  if (!g) throw new ApiError('group_not_found', 'Grup tidak ditemukan.', 0);
  if (g.is_default) throw new ApiError('default_group', 'Grup Default tidak bisa dihapus.', 0);
  l.groups = l.groups.filter((x) => x.id !== id); l.items = l.items.filter((i) => i.gid !== id); save(); fromLocal(); emit('watch');
}

// ---------- impor eksplisit data perangkat -> server ----------
export function localSummary() { // ringkasan data lokal milik user ini (tanpa membuat data baru)
  const l = (S.watchLocal || {})[uid()];
  if (!l || !l.items.length) return { items: 0, groups: 0 };
  return { items: l.items.length, groups: new Set(l.items.map((i) => i.gid)).size };
}
export const importPending = () => W.mode === 'server' && localSummary().items > 0 && !(S.watchImport || {})[uid()];
export function dismissImport() { (S.watchImport ||= {})[uid()] = 'dismissed'; save(); emit('watch'); }
export async function importLocal() {
  if (W.mode !== 'server') throw new ApiError('watch_unavailable', 'Impor hanya tersedia saat server mendukung watchlist.', 0);
  const l = (S.watchLocal || {})[uid()]; if (!l) return { added: 0, skipped: 0 };
  const groups = l.groups.map((g) => ({ name: g.name, items: l.items.filter((i) => i.gid === g.id).map((i) => ({ token_no: i.tok, remark: i.remark || '' })) })).filter((g) => g.items.length);
  const r = await rpc('rift_watch_import', { p_data: { groups } });
  fromServer(r.state); (S.watchImport ||= {})[uid()] = 'imported'; save(); emit('watch');
  return { added: r.added, skipped: r.skipped };
}
