# 1.4.4 — Regression & Security Audit: Market Activity

Cakupan: migrasi `20261210000400_rift_market_activity.sql`, `js/activity.js`, integrasi `feed.js` / `token.js` / `main.js`. Tidak ada fitur baru, tidak ada perubahan saldo/ledger/trading, tidak ada migrasi lama yang diubah.

## Ringkasan temuan

| # | Tingkat | Temuan | Status |
|---|---|---|---|
| F1 | **High** | Saat sesi berakhir / refresh gagal (jalur in-page `showAuth`), halaman aktif tidak di-`destroy`: poller 15 dtk, listener, dan timer tetap hidup di balik layar login; berlanjut setelah login akun lain di halaman yang sama (poller ganda, request dengan sesi lama). Terbukti oleh tes (request aktivitas masih terkirim setelah layar login tampil). | **Diperbaiki** (`main.js` `showAuth` memanggil `view.destroy`) + tes |
| F2 | Medium | Hasil request lama bisa mengisi ulang cache aktivitas setelah reset (logout/ganti akun) bila request masih berjalan | **Diperbaiki** (penghitung `epoch`; hasil sebelum reset dibuang) |
| F3 | Medium | RPC agregasi baca (`rift_market_activity/trending/hot_searches`) tidak punya rate limit per akun; jendela 24h pada ±1M trade/hari ±1,3 dtk (lihat 07-benchmark). Akun terautentikasi bisa memanggil berulang sebagai beban baca. Penahan yang ada: `statement_timeout` platform (belum diverifikasi di repo ini), dan klien polling 15 dtk | **Belum diselesaikan** — rekomendasi: cache/rollup untuk 6h/24h (sudah ditunda atas keputusan Anda), dan timeout/rate limit baca bila monitoring menunjukkan kebutuhan |
| F4 | Medium | Tab Pemegang/Aktivitas/Trader di halaman token masih memakai data acak (`fakeHolders/fakeTrades/fakeTraders`, `Math.random`) dan menambah "transaksi" palsu tiap ±2 detik. Tidak memengaruhi Vol/TXs/Buys/Sells/Holders (yang kini nyata) tetapi menampilkan aktivitas palsu | **Belum diselesaikan** — dijadwalkan Fase 2 (bukan fitur 1.4) |
| F5 | Medium (diterima) | Sybil: banyak akun dapat mendorong Trending/Hot Searches. Dimitigasi biaya (fee 1% + tax + impact), cap per akun 500 USDC, min 2 trader, dedupe & rate limit pencarian; tidak dapat dihilangkan | Risiko sisa yang sudah diketahui |
| F6 | Low | Agregat dapat mengungkap nilai trade seorang akun untuk token ber-1-trader via `rift_market_activity` (tanpa identitas; Trending menyembunyikannya) | Diterima (tanpa `account_id`) |
| F7 | Low | Status `unavailable` bersifat global dan menetap sampai muat ulang halaman; satu RPC yang belum ada menghentikan polling aktivitas lain | Diterima; pulih saat reload |
| F8 | Low | Kartu Trenches masih menampilkan `kol`, top10%, dev%, sniper%, bundler% dari model deterministik token (bukan metrik aktivitas; Fase 2) | Diketahui |
| F9 | Low | Purge retensi hanya oportunistik di `rift_record_search` (batch 200); tabel tidak menyusut bila tidak ada pencarian baru. Pembacaan selalu mengabaikan baris > jendela, sehingga tidak memengaruhi benar-tidaknya metrik | Diterima |
| F10 | Low | Permintaan pencarian duplikat (sudah dedupe) tidak mengonsumsi rate limit; murni baca + advisory lock per akun | Diterima |

Tidak ditemukan Critical.

## A. Keamanan database (terverifikasi tes)
- 4 RPC publik + 10 fungsi `rift_private`: semuanya tanpa EXECUTE untuk PUBLIC/anon; `rift_private` tidak dapat dieksekusi `authenticated`; semua SECURITY DEFINER memakai `search_path` kosong (dibaca dari katalog, bukan diasumsikan).
- `rift_search_events`: RLS aktif, 0 policy, 0 grant ke klien. Klien tidak bisa baca/tulis/hapus langsung (tes sebelumnya + katalog).
- Autentikasi: anon → `permission denied`; tanpa JWT → `not_authenticated`; sub tak dikenal / akun dihapus → `account_not_found`; akun suspended → `account_suspended`.
- Akses lintas akun: tidak ada parameter akun; pencarian A tidak memengaruhi dedupe/limit B; keluaran tidak memuat `account_id` / UUID (tes memindai JSON).
- Input: window (himpunan tertutup), limit 1–50, array ≤100, null/negatif/multidimensi ditolak, token harus sudah lahir.
- Dedupe & rate limit pada konkurensi: tes 30 paralel (1 event; 20 tercatat + 10 `rate_limited`). Tidak berubah.

## B. Frontend (terverifikasi E2E)
- Mode server/lokal/error: metrik tetap nyata pada watchlist mode lokal dan tidak menulis ke watchlist server; RPC belum ada → "—"/notice tanpa crash; error sementara mempertahankan data lama + notice.
- Polling: 15 dtk terukur, berhenti saat tersembunyi dan saat meninggalkan halaman, tidak tumpang tindih, navigasi berulang 18× tidak menumpuk poller.
- Login/logout/ganti akun: setelah F1/F2 diperbaiki, tidak ada request setelah layar login, cache aktivitas dikosongkan, login akun lain di halaman yang sama → tepat satu poller dan watchlist akun lama tidak tampak.

## C. Metrik (dibandingkan perhitungan independen)
Skenario campuran acak-deterministik (6 akun, 5 token, 90 operasi: sukses & gagal, buy/sell sebagian/penuh): per token dan per jendela 1m–24h, `txs, buys, sells, volume, buy/sell_usdc, traders, holders` identik dengan perhitungan JS dari baris mentah; jumlah trade == jumlah panggilan sukses (gagal tidak tercatat); posisi tertutup tidak dihitung holder; Trending (cap 500, min 2 trader, urutan, limit) identik dengan perhitungan independen; jendela rolling dan token tanpa aktivitas = nol diuji pada batas ±1 detik/menit. Tes statis memastikan `tokenStats`, `volUsd`, `views` tidak ada di frontend dan `activity.js` bebas `Math.random`.

## D. Performa (terukur, Chromium + DB lokal; skrip `scripts/audit-frontend-perf.mjs`)
Jendela 16 dtk per fase:

| Skenario | RPC | Ukuran respons |
|---|---|---|
| Favorit, 150 token | 4 `rift_market_activity` (2 chunk × 2 siklus) | maks 12,9 KB/request |
| Hot | 2 `hot_searches` | 53 B |
| Trending (limit 20) | 2 `trending` | 1,9 KB |
| Trenches (satu tab) | 2 `activity` | 8,3 KB |

Render ulang: Hot/Trending ≈ 32–36 mutasi DOM/16 dtk (render ulang tiap 3 tick + tiap event aktivitas); Trenches ≈ 5.000 rekaman mutasi/16 dtk dari patch kartu tiap detik (perilaku yang sudah ada sebelum 1.4); FPS idle 60. **Tidak ada bukti bottleneck**, jadi tidak ada optimasi.

Rekomendasi terpisah (belum mendesak): (1) cache/rollup 6h/24h bila volume > ±100–300 ribu trade/hari; (2) di Favorit, hanya minta token yang lolos filter/terlihat bila watchlist mendekati 500; (3) render ulang diferensial (seperti `syncList`) untuk Hot/Trending; (4) rate limit/timeout baca.
