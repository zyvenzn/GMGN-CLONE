# Fase 0 — Laporan Baseline, Audit, dan Rencana Perubahan

## 1. Baseline (sebelum perubahan)
PostgreSQL 16.15 lokal (port 54329) + auth shim dibuat ulang. `npm test`: **57/57 lulus** (termasuk tes E2E "tanpa konfigurasi" yang sebelumnya belum dijalankan ulang).
Setelah migrasi preferensi + 7 tes baru: **64/64 lulus**.

## 2. Audit (skema hasil semua migrasi pada DB kosong)
- RLS aktif di 6 tabel (`rift_accounts, rift_balances, rift_config, rift_ledger_entries, rift_positions, rift_trades`); hanya 1 policy SELECT per tabel untuk `authenticated`; tidak ada policy INSERT/UPDATE/DELETE; grant tabel hanya SELECT. Tidak ada grant ke `anon`.
- RPC publik: `rift_buy, rift_sell, rift_get_state, rift_ensure_account, rift_server_time` — semuanya `SECURITY DEFINER`, `search_path=''`, tidak bisa dieksekusi `anon`/PUBLIC.
- `rift_private`: 16 fungsi, 0 yang bisa dieksekusi `anon/authenticated`; `USAGE` skema ditolak.
- Ledger & trades: trigger no-update dan no-delete; ledger↔saldo dijaga trigger (deferred).
- Inisialisasi akun: 2 pengguna baru → 2 akun, saldo masing-masing 1.000 USDC, tepat 1 `welcome_bonus` per akun.
- Belum diaudit ulang: proyek Supabase live (advisor) — tidak dijalankan pada fase ini; dapat dilakukan saat migrasi diterapkan.

## 3. Temuan penting untuk fase berikutnya
1. **TP/SL dan limit order dieksekusi di klien** (`processAutomation` di `js/core.js`): kondisi dievaluasi di browser lalu memanggil `sell/buy`. Eksekusi tetap lewat RPC server (aman untuk saldo), tetapi pemicunya hanya jalan saat aplikasi terbuka, dan aturannya ada di `localStorage`. Harus dipindah ke server di Fase 4.
2. **Dependensi "SOL" bukan sekadar label**: `S.sol` sebenarnya menampung saldo USDC dari server (`core.js:120`) dan dipakai di `core.js`, `account.js`, `feed.js`, `token.js`; helper `sol()` dipakai untuk format USDC. `S.settings.quick/buyAmts/presets.prio/tip` bersatuan "SOL". `S.wallets` (alamat acak) dipakai pemilih dompet di `account.js` dan `token.js`. **Tidak aman dihapus sekaligus** → akan diganti bertahap (rename `S.sol`→`S.usdc` berikut semua pemanggil, dengan tes UI), bukan hapus buta.
3. Penyimpanan lokal: sesi (`rift.session.v1`, hanya token) dan seluruh `S` non-volatil (`settings`, `favs`, `watch`, `tpsl`, `orders`, `wallets`, `profile`, dll.) di `localStorage`.

## 4. Perubahan yang sudah dibuat (Fase 0)
- `supabase/migrations/20261210000100_rift_preferences.sql` (aditif; **belum diterapkan ke Supabase live**):
  - tabel `rift_preferences(account_id PK, data jsonb, version, updated_at)`, RLS select-own, tanpa grant tulis;
  - RPC `rift_get_preferences()` dan `rift_set_preferences(p_patch, p_expected_version)`: namespace diizinkan `general, display, discover, chart, trade, watch`; merge per namespace; ditolak jika bukan objek/namespace asing; batas 32 KB; optimistic concurrency (`version_conflict`).
  - Tidak mengubah saldo/ledger/trading atau fungsi yang ada.
- `tests/db/preferences.test.mjs` (7 tes) dan pembaruan daftar RPC pada `tests/db/security.test.mjs`.
- Tidak ada perubahan frontend, SOL/wallet, atau data live.

## 5. Rencana migrasi preferensi (bertahap, belum dilakukan)
1. Terapkan migrasi ke Supabase live setelah persetujuan; jalankan advisor.
2. Klien: `api.js` mendapat `getPrefs/setPrefs`; `core.js` memuat prefs sesudah `rift_get_state`, tulis dengan debounce + `version`.
3. Pindah per namespace, satu per satu, masing-masing dengan tes: `display` (tema/warna/bahasa) → `discover` (sort/filter/age) → `chart` (interval/indikator) → `trade` (quick/preset). `localStorage` dipertahankan sebagai cache/fallback sampai namespace terbukti.
4. Data lama di `localStorage` diimpor sekali (bila DB masih kosong), tidak ditimpa.
5. Order/TP/SL/watchlist TIDAK masuk preferensi: mereka butuh tabel khusus di Fase 1 (watch) dan Fase 4 (order).

## 6. Keputusan yang saya butuhkan
1. Terapkan migrasi `rift_preferences` ke Supabase live sekarang?
2. Rename `S.sol`→`S.usdc` dikerjakan di awal Fase 1 (disarankan) atau sebagai langkah terpisah di Fase 0?
3. Lanjut ke Fase 1 setelah itu?
