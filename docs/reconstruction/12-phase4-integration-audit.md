# Fase 4 — Audit Integrasi (RIFT Personal MVP v1)

Basis audit: branch `feat/rift-account-based-usdc`, HEAD `e6479bb` (lokal = remote, working tree bersih saat mulai), suite 180/180.
Cakupan: dokumen Fase 0–3, migrasi `20261207000100…0500` + `20261210000100…0700`, alur frontend ↔ RPC ↔ DB ↔ auth.
Semua hasil di bawah adalah hasil **lokal** (PostgreSQL 16 + gateway uji + Chromium). Tidak ada staging, tidak ada Supabase live.

## 1. Integrasi yang sudah benar (dibuktikan tes)
| Area | Bukti |
|---|---|
| Grant 1.000 USDC sekali per akun, tercatat ledger, 30 init paralel, relogin, akun lama tidak direset, tidak ada endpoint top-up | `tests/db/accounts.test.mjs`, `mvp_acceptance` (jalur upgrade 0500→0800: dump data identik, tanpa bonus kedua) |
| Buy/sell: fee 1%, fill dari server (buy > mid, sell < mid), idempotency, oversell/slippage/saldo kurang, 2 request bersamaan | `trading.test.mjs`, `mvp_acceptance` |
| Invarian saldo = Σ ledger, ledger per trade = net, qty posisi = Σ trade, welcome tepat 1 | `tests/db/invariants.mjs` dijalankan di akhir tiap suite DB |
| RLS aktif di semua tabel, tanpa grant tulis ke client, tanpa grant anon/PUBLIC, SECURITY DEFINER ber-`search_path`, `rift_private` tak bisa dieksekusi client | `security.test.mjs`, `mvp_acceptance` (katalog) |
| Harga server = mirror JS (paritas), candle/volume dari DB (bukan sintetis), holder/trader/activity dari DB | `market-parity`, `token_data`, `token_candles` tests |
| Rate limit baca per akun + cache single-flight | `market_read_protection` tests |
| Poller berhenti saat tab tersembunyi / sesi habis; logout membersihkan cache | `activity.ui`, `chart.ui`, `mvp.ui` (isolasi) |

## 2. Temuan Fase 4
| # | Severity | Temuan | Status |
|---|---|---|---|
| F4-1 | **Critical** | `rift_private.token_mc` melempar `value out of range: underflow` untuk token rug berumur > ~1,7 jam setelah rug (`exp(-(age-rug_at)/8)`). Pindai 4.286 token: 664 (~15%) gagal. Akibat: `rift_get_state` (seluruh akun), buy/sell, candle, market_activity gagal bagi siapa pun yang memegang/membuka token rug lama. | **Diperbaiki** — migrasi baru `20261210000800_rift_token_mc_underflow_fix.sql` (batas eksponen 700; nilai identik dengan mirror JS). Tes regresi: DB (posisi di token rug lama, umur 4 jam) + paritas 3600…400000 dtk. |
| F4-2 | High | Perubahan "24h" di header/Discover/Info dihitung dari buffer tick ≤1 jam (label salah); "ATH" hanya maks ≤1 jam. (Temuan Fase 3.) | **Diperbaiki** — `change(t,sec)` = evaluasi fungsi harga deterministik pada `now-sec` (eksak untuk semua jendela, terpotong di waktu lahir); "ATH" diganti **"Puncak 24j"** (maks fungsi harga pada grid 300 dtk 24 jam ∪ sekarang). Tanpa RPC baru: sumbernya fungsi harga yang sama dengan server (paritas teruji); tes E2E membandingkan angka halaman dengan `token_mc` server pada waktu tick yang sama. Keterbatasan: puncak adalah sampel grid 300 dtk, bukan setiap tick (didokumentasikan, tidak diklaim sebagai semua tick). |
| F4-3 | High | `fetch` tanpa timeout: request menggantung mengunci flag `inflight` trade dan poller selamanya. | **Diperbaiki** — `CONFIG.requestTimeoutMs` (15 dtk) via AbortController → `ApiError('network')` (transien; trade di-retry dengan **idempotency key yang sama**). Tes: server mengeksekusi tapi klien timeout → retry → tepat 1 trade, saldo terdebit sekali. |
| F4-4 | Medium | Panel trading digambar ulang di setiap refresh portfolio (tombol Beli/Jual terlepas dari DOM saat ketukan → ketukan bisa hilang di ponsel). | **Diperbaiki** — gambar ulang hanya bila tanda tangan panel (qty posisi, preset, mode, collapsed, jumlah cepat) berubah. |
| F4-5 | Low | Halaman Lacak/Trader/Callout memakai `Math.random` (fake wallet/trader). | **Terbuka, di luar scope MVP** (wallet tracker/social dilarang masuk Fase 4). Tidak tersambung ke saldo/trading; tidak dipakai di alur MVP. |
| F4-6 | Info | `main` dan Supabase live tidak disentuh; migrasi 0100–0800 belum diterapkan di live. | Dipertahankan. |

## 3. Integrasi belum lengkap / batasan yang diketahui
- Staging Supabase **belum ada**; hasil migrasi hanya terbukti di PostgreSQL lokal dengan stub `auth`. Perbedaan yang tak teruji lokal: versi Postgres, extension, role/grant bawaan Supabase, PostgREST schema cache, pooler. Lihat prosedur di dokumen 13.
- Harga bersifat deterministik (bukan feed pasar riil) — keputusan desain simulasi, bukan bug.
- High/low candle: sampel grid 61 titik ∪ harga eksekusi trade; ekstrem antar-sampel yang tak ditradekan dapat terlewat (terdokumentasi di dok 11).
- Stat Dev/Top10/Bundler/Sniper menampilkan "—" (tidak ada sumber nyata) — jujur, tidak disintetis.

## 4. Risiko keamanan yang dievaluasi
Isolasi akun (RLS + RPC memakai `auth.uid()`), tanpa UUID/email di payload RPC publik (tes), tanpa jalur tulis langsung, rate limit baca, idempotency, validasi input, kedaluwarsa sesi → `session-expired` → logout bersih, localStorage tak memuat uid/email akun sebelumnya. Tidak ada temuan Critical/High terbuka setelah F4-1…F4-3.

## 5. Tes yang ditambahkan (hanya untuk celah)
`tests/db/mvp_acceptance.test.mjs` (7), tambahan di `market-parity.test.mjs`, `tests/mvp.ui.test.mjs` (7: 4 viewport Android 393×873, 360×800, 412×915, 320×640; konsistensi harga; isolasi; kegagalan/timeout/duplikat), `scripts/rift-verify.sql` (verifikasi pasca-migrasi).
