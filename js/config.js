// Konfigurasi PUBLIK klien. Hanya URL proyek dan anon/publishable key (aman di frontend; data dilindungi RLS).
// JANGAN pernah menaruh service-role key di sini. Lihat docs/RIFT.md.
// Untuk tes/otomasi, nilai dapat ditimpa lewat window.__RIFT_CONFIG__ sebelum modul dimuat.
const injected = (typeof window !== 'undefined' && window.__RIFT_CONFIG__) || {};
export const CONFIG = {
  supabaseUrl: injected.supabaseUrl ?? 'https://sesvnjyqnncycvfzdxzs.supabase.co',
  // Publishable key (publik by design; data dilindungi RLS). BUKAN service-role.
  supabaseAnonKey: injected.supabaseAnonKey ?? 'sb_publishable_zojSOHcCQscjuBY_EGVPFQ_VTxFtVeN',
  // Batas waktu satu permintaan jaringan (ms). Tanpa ini permintaan yang menggantung mengunci tombol trading & polling selamanya.
  requestTimeoutMs: Number(injected.requestTimeoutMs) > 0 ? Number(injected.requestTimeoutMs) : 15000,
};
export const configured = () => /^https?:\/\//.test(CONFIG.supabaseUrl) && CONFIG.supabaseAnonKey.length > 20;
