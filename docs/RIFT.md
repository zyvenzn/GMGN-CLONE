# RIFT — simulasi trading berbasis akun (1.000 USDC virtual)

Semua dana adalah **simulasi**. Tidak ada uang sungguhan, deposit, penarikan, klaim, atau top-up.

## Arsitektur
- Frontend: SPA statis (ES modules), tanpa build. Memanggil Supabase (Auth + PostgREST) lewat `js/api.js` hanya dengan anon key.
- Backend: PostgreSQL/Supabase. Semua penulisan lewat RPC `SECURITY DEFINER` (`search_path=''`); role `anon`/`authenticated` tidak punya hak tulis ke tabel dan tidak bisa mengakses schema `rift_private`.
- Migrasi: `supabase/migrations/2026120710*` (schema, pasar, akun, trading).

## Saldo awal 1.000 USDC
- Diberikan **sekali** per akun oleh trigger `auth.users` -> `rift_private.init_account` (baris `rift_ledger_entries` tipe `welcome_bonus`).
- Aman dari balapan: baris akun dikunci (`FOR UPDATE`), `unique(user_id)`, indeks unik parsial satu `welcome_bonus` per akun, dan trigger deferred yang menjamin saldo == jumlah ledger.
- `rift_ensure_account()` idempoten (untuk pengguna yang ada sebelum RIFT). Tidak pernah me-reset akun yang sudah ada.
- Tidak bergantung pada localStorage/flag frontend.

## Mesin trading (server-authoritative)
- `rift_buy`, `rift_sell`, `rift_get_state`. Harga eksekusi dihitung server dari rumus deterministik `token_mc(token, waktu server)`; klien hanya mengirim batas slippage (`p_expected_mc`, `p_max_slippage_bps`).
- Fee 1% dari nilai kotor (USDC), pajak token (0,1%–1,25%), price impact memengaruhi harga fill. Posisi memakai biaya rata-rata (basis biaya termasuk fee); realized PnL = net − biaya dilepas.
- Idempotensi: `unique(account_id, idempotency_key)`; key sama + parameter beda => `idempotency_conflict`.
- Konkurensi: baris saldo dikunci per transaksi; tidak ada saldo negatif/overselling (check constraint + tes paralel).
- Ledger dan trade append-only (trigger tolak UPDATE/DELETE kecuali cascade hapus akun).
- Rug pull (~16% token) memblokir jual saat jendela dump.

## Konversi USD/USDC
1 USDC = 1 USD (stablecoin; tidak ada kurs lain). Market cap, likuiditas, dan harga dalam USD; saldo dalam USDC.

## Batasan yang diketahui
- Price impact hanya memengaruhi harga fill pengguna; tidak menggeser harga pasar bersama (pasar deterministik).
- Order limit & TP/SL adalah preferensi lokal yang dieksekusi **klien hanya saat tab terbuka** lewat RPC server yang sama; belum ada eksekusi server-side/cron.
- Data sosial (holder, trader, callout) bersifat sintetis/fiktif untuk tampilan. Fitur CopyTrade otomatis, hadiah, referral dinonaktifkan.
- Saldo lama di localStorage versi sebelumnya **tidak dimigrasikan** (tidak terverifikasi, hanya ada di browser). Aplikasi mengabaikan dan membuang kunci tersebut.
- Rate limiting dasar ada di RPC (`rate_limited`); batas Auth (captcha/email) harus diatur di dashboard Supabase.

## Setup Supabase (manual, butuh otorisasi pemilik)
Tidak ada proyek Supabase RIFT yang dibuat otomatis (proyek APEX terpisah dan tidak boleh dipakai).
1. Buat proyek Supabase baru khusus RIFT (cek biaya/plan dulu).
2. Terapkan migrasi: `supabase db push` (atau jalankan file di `supabase/migrations` berurutan).
3. Auth: aktifkan email/password; atur konfirmasi email, rate limit, dan captcha sesuai kebutuhan.
4. `js/config.js` sudah berisi URL + publishable key proyek GMGN-CLONE (publik by design). Jangan commit service-role key.
5. Deploy folder ini sebagai situs statis.

## Menjalankan tes
Butuh PostgreSQL 14+ lokal (superuser) dan, untuk E2E, Playwright + Chromium terpasang terpisah.
```
export RIFT_TEST_PG_URL=postgres://postgres@127.0.0.1:54329/postgres
npm install
npm run test:market   # rumus pasar JS (tanpa DB)
npm run test:db       # akun, trading, keamanan, paritas JS<->SQL
npm run test:ui       # E2E Chromium -> gateway tes -> Postgres (tests/support/gateway.mjs meniru kontrak Supabase; BUKAN produksi)
```
Tes DB memakai shim `auth.users`/`auth.uid()` (`tests/db/auth-shim.sql`), bukan Supabase sungguhan: perilaku GoTrue/PostgREST/RLS nyata belum diuji di proyek Supabase.

## Status Supabase
Proyek Supabase `GMGN-CLONE` (ref `sesvnjyqnncycvfzdxzs`) berisi migrasi 0100-0500. Smoke test di proyek nyata (transaksi dibatalkan): saldo awal 1.000 (1 baris welcome_bonus), ensure_account berulang tidak menambah, buy 100 USDC -> fee 1, saldo 900, buy 5.000 -> `insufficient_balance`. Advisor keamanan: hanya peringatan yang disengaja (RPC `rift_*` dapat dipanggil `authenticated`).
