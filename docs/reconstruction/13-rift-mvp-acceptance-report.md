# RIFT Personal MVP v1 — Laporan Akseptasi (Fase 4)

Branch `feat/rift-account-based-usdc`. Seluruh hasil di bawah adalah **hasil lokal** (PostgreSQL 16 lokal + gateway uji + Chromium/Playwright). **Tidak ada staging, tidak ada Supabase live.**

## 1. Ringkasan integrasi
Alur Register → Init (1.000 USDC, ledger) → Buy → Posisi → Harga → Sell (parsial/penuh) → Ledger → Saldo → Portfolio terbukti end-to-end di DB (`mvp_acceptance`) dan UI (`mvp.ui`). Harga pasar, candle, header, mc_at_exec, valuasi portofolio dan PnL berasal dari satu fungsi harga server (`rift_private.token_mc`); harga fill (price impact + fee 1%) tidak dicampur dengan harga pasar. Detail audit: `12-phase4-integration-audit.md`.

## 2. Masalah ditemukan / diperbaiki / terbuka
| # | Sev | Masalah | Status |
|---|---|---|---|
| F4-1 | Critical | `token_mc` underflow pada token rug lama (~15% token) merusak get_state/buy/sell/candle | Diperbaiki (migrasi 0800 + tes) |
| F4-2 | High | Perubahan 24h & "ATH" dari buffer klien ≤1 jam | Diperbaiki (eksak dari fungsi harga; label "Puncak 24j") |
| F4-3 | High | Tanpa timeout request → trade/poller menggantung | Diperbaiki (timeout 15 dtk, retry idempotent) |
| F4-4 | Medium | Panel trading digambar ulang tiap refresh (ketukan bisa hilang) | Diperbaiki |
| F4-5 | Low | Halaman Lacak/Trader/Callout memakai data acak | **Terbuka** — di luar scope MVP (wallet tracker/social), tidak menyentuh saldo/trading |
| — | Info | Flake waktu pada tes lama bila mesin terbebani (nomor token dihitung dari jam) | Teramati sekali di run yang berbarengan dengan proses lain; run bersih 195/195 |

Tidak ada Critical/High terbuka.

## 3. Hasil tes (lokal)
`npm test` (concurrency 1) pada HEAD: **195 tes, 195 lulus, 0 gagal, 0 skip** (baseline 180 + 15 baru: 7 DB acceptance, 1 paritas rug, 7 E2E Android). Catatan jujur: satu run penuh sebelumnya (dijalankan bersamaan dengan skrip lain) gagal di 3 tes yang lulus saat dijalankan terpisah dan pada run bersih ulang; ini tidak dianggap regresi tetapi tercatat sebagai kerentanan flake.

## 4. Hasil Android (Chromium, isMobile+touch, DPR 2)
Viewport 393×873, 360×800, 412×915, 320×640: Discover (Tren/Pencarian Terpanas) → Trenches → token (chart ok, tab Holders/Traders/Activity, layout tidak bergeser 1,8 dtk) → Info sheet di dalam layar → Quick Buy → aktivitas sendiri → Sell 100% → saldo/ledger DB sesuai; tanpa horizontal overflow; tanpa error konsol. **Batasan:** ini emulasi Chromium, bukan perangkat Android fisik/WebView; tidak diuji Firefox/Safari.

## 5. Skenario akseptasi (H)
1. Akun baru: 1.000 USDC, bonus sekali, relogin tidak berubah — `accounts.test`, `mvp_acceptance` ✔
2. Trading: buy → chart/volume → sell parsial → sell sisa → ledger/saldo/PnL — `mvp_acceptance`, `mvp.ui` ✔
3. Market: Discover, Trenches, Watchlist, holder/trader, chart/timeframe, UI vs DB — `activity.ui`, `chart.ui`, `mvp.ui` ✔
4. Isolasi A→B (saldo, posisi, watchlist, riwayat, localStorage) — `mvp.ui` ✔
5. Kegagalan: RPC 503/hilang, timeout (server tetap mengeksekusi → retry key sama → 1 trade), gagal trade tanpa efek, duplikat, 2 request bersamaan, sesi kedaluwarsa — `mvp_acceptance`, `mvp.ui`, `activity.ui` ✔

## 6. Kesiapan migrasi (belum terbukti di staging)
Urutan: `20261207000100…0500` (schema, market, accounts, trading, hardening) → `20261210000100…0800`. Lokal: berjalan berurutan pada DB kosong; jalur upgrade 0500→0800 dengan data memberi dump identik dan tanpa bonus kedua; atomik (kegagalan di tengah file migrasi tidak meninggalkan objek parsial); re-apply ditolak ("already exists") sesuai desain (tanpa `if not exists`; pakai tabel migrasi Supabase agar tak diulang). **Belum diuji:** versi Postgres/extension/role Supabase sebenarnya, PostgREST schema cache, pooler. Maka status: **siap diuji di staging**, bukan "terbukti aman".

### Prosedur (jalankan HANYA di staging terisolasi / setelah persetujuan; jangan di live tanpa langkah 1–3)
1. **Backup**: `pg_dump --format=custom --no-owner "$URL" -f rift_pre_$(date +%F).dump` (+ simpan daftar `select version from supabase_migrations.schema_migrations`). Uji restore ke DB kosong: `pg_restore -d "$SCRATCH" rift_pre_*.dump`.
2. **Pra-cek**: `select count(*) from rift_accounts; select sum(available) from rift_balances;` catat angkanya.
3. **Migrasi**: terapkan file berurutan yang belum ada di `schema_migrations` (`supabase db push` terhadap project staging, atau `psql -v ON_ERROR_STOP=1 -1 -f <file>` per file; `-1` = satu transaksi).
4. **Verifikasi**: `psql "$URL" -f scripts/rift-verify.sql` → semua `violations` harus 0; bandingkan angka langkah 2 (harus sama); `get_advisors` (security) di dashboard; jalankan smoke: signup baru → saldo 1.000 → buy → sell.
5. **Rollback**: migrasi 0800 hanya `create or replace` fungsi → rollback = terapkan ulang definisi fungsi dari `20261207000200_rift_market.sql` (menghidupkan lagi bug underflow; hanya bila terpaksa). Rollback skema/data lain = restore dump langkah 1 ke DB baru lalu alihkan; migrasi 0100–0700 menambah tabel/fungsi dan tidak mengubah data akun lama, jadi `drop` objek baru mungkin, tetapi **restore dari backup adalah jalur rollback yang diandalkan**.

**Status backup/rollback:** prosedur ditulis; **belum pernah dieksekusi** di staging (tidak ada staging). Uji restore belum dilakukan.

## 7. Git & lingkungan
- Commit Fase 4: `bf78bf2` (DB fix + tes + verify), `8d8ea10` (UI fix + E2E), plus commit dokumen ini (SHA final pada laporan chat).
- `main` tidak disentuh (tetap `75805d4`). Supabase live/APEX tidak disentuh; tidak ada kredensial produksi dipakai; tidak ada force-push.

## 8. Keputusan per kriteria MVP
| # | Kriteria | Hasil |
|---|---|---|
| 1 | Akun dibuat & diinisialisasi | PASS |
| 2 | Akun baru tepat 1.000 USDC | PASS |
| 3 | Buy/sell simulasi | PASS |
| 4 | Saldo/posisi/ledger/PnL konsisten | PASS |
| 5 | Harga pasar & chart konsisten | PASS |
| 6 | Candle & volume tidak sintetis | PASS (high/low = sampel grid ∪ trade, terdokumentasi) |
| 7 | Discovery & Watchlist | PASS |
| 8 | Holder/Trader/Activity dari DB | PASS |
| 9 | Isolasi akun | PASS |
| 10 | Tanpa Critical/High terbuka | PASS |
| 11 | Full suite lulus | PASS (195/195 lokal) |
| 12 | Android acceptance | PASS pada emulasi Chromium 4 viewport; perangkat fisik belum diuji |
| 13 | Migrasi siap staging, belum di live | PASS (siap diuji; belum terbukti di staging) |
| 14 | Semua di-commit & push | lihat laporan chat (diverifikasi via `git ls-remote`) |
| 15 | Remote HEAD = local HEAD | lihat laporan chat |
| 16 | `main` tak disentuh | PASS |

**Keputusan akhir:** MVP **READY untuk uji staging dan pemakaian pribadi di bawah syarat**: migrasi harus dijalankan di staging dulu (belum terbukti di Supabase asli) dan sebaiknya satu uji manual di ponsel Android fisik. Tidak ada kriteria wajib yang belum diuji secara lokal.
