// Konfigurasi PUBLIK klien. Hanya URL proyek dan anon/publishable key (aman di frontend; data dilindungi RLS).
// JANGAN pernah menaruh service-role key di sini. Lihat docs/RIFT.md.
// Untuk tes/otomasi, nilai dapat ditimpa lewat window.__RIFT_CONFIG__ sebelum modul dimuat.
const injected = (typeof window !== 'undefined' && window.__RIFT_CONFIG__) || {};
export const CONFIG = {
  supabaseUrl: injected.supabaseUrl ?? '',
  supabaseAnonKey: injected.supabaseAnonKey ?? '',
};
export const configured = () => /^https?:\/\//.test(CONFIG.supabaseUrl) && CONFIG.supabaseAnonKey.length > 20;
