# Phase 3 — Arsitektur harga, riwayat harga & candle

Basis: HEAD `b1ae190` (Phase 2).

## 1. Arsitektur harga SEBELUM Phase 3
- **Harga pasar** token = fungsi murni deterministik `rift_private.token_mc(token_no, waktu_server)` (market cap USD; harga = mc / `token_supply`). Bukan hasil buy/sell: **trade tidak menggeser harga pasar**; trade hanya menggeser *harga fill* lewat price impact (`v_imp = f(invest / liq)`), dengan `liq = liq_usd(mc)`.
- `rift_buy/rift_sell` membaca harga di server: `v_mc = round(token_mc(n, now_epoch())::numeric, 6)`, `v_mid = round(v_mc / supply, 18)`, `v_exec = v_mid·(1 ± impact/2)` — semuanya `numeric`. Klien hanya mengirim `expected_mc` + slippage (batas perlindungan, bukan penentu harga).
- `rift_trades` menyimpan per fill sukses: `mid_price`, `exec_price`, `mc_at_exec`, `gross_usdc`, `qty`, `created_at` (append-only; kegagalan di-rollback, tidak tersimpan). Tidak ada tabel harga historis.
- **Harga terakhir**: tidak disimpan karena tidak perlu — ia fungsi waktu server; setelah reload dihitung ulang identik. Portofolio memakai `qty × harga` (mirror klien `mc/supply`, tes paritas klien↔server di `market-parity`); PnL = `sold + nilai − invested` dari kolom numeric server.
- **Frontend sebelum**: chart dibangun di klien dari `t.ticks` (sampel per detik dari mirror klien selama ≤1 jam) dan **volume sintetis** `tickVolume()` (`u(n,k)` acak-deterministik) — volume tidak berasal dari transaksi. Riwayat terbatas ±1 jam sejak halaman dibuka; timeframe 1s…1D.

## 2. Sumber harga yang authoritative
`rift_private.token_mc` pada jam database (`rift_private.now_epoch()`), dibulatkan 6 desimal — persis nilai yang dipakai eksekusi (`mc_at_exec`). Mirror klien (`market.js`) hanya untuk tampilan & header (diuji paritas) dan tidak dipakai untuk menentukan eksekusi maupun candle tersimpan.

## 3. Kekurangan arsitektur lama
1. Volume chart sintetis (tidak ada hubungannya dengan trade).
2. Candle dihitung klien, hilang saat reload, berbeda antar klien (tergantung kapan halaman dibuka).
3. Riwayat ≤1 jam, timeframe bebas (1s) tanpa definisi bucket server.
4. Harga eksekusi tidak terlihat di chart.
Tidak ditemukan ketidakamanan pada jalur eksekusi (harga dari server, numeric, idempotensi, ledger) → **tidak ada perubahan pada buy/sell/ledger/posisi/fee**.

## 4. Desain historical price (tanpa tabel baru)
Karena harga = fungsi deterministik dari waktu server, riwayat adalah evaluasi ulang fungsi yang sama pada waktu lampau: sumber tunggal, selalu konsisten dengan harga eksekusi, dapat dipulihkan setelah reload, dan tidak bisa dimanipulasi klien. Menyimpan snapshot baru hanya akan menduplikasi sumber kebenaran, jadi **tidak dibuat tabel** (sesuai instruksi). Yang *tercatat* dan dipakai langsung: `rift_trades.mc_at_exec` & `gross_usdc`.

## 5. Desain OHLC (`rift_token_candles(p_token_no, p_timeframe, p_limit)`)
- Timeframe tertutup: `1m 5m 15m 1h 4h 24h`; limit 1–300 (default UI 120). Bucket = `floor(epoch_server / detik_tf) * detik_tf` (jam database).
- Per bucket: sampel harga pada grid 61 titik merata (`bucket_start + k·w/60`, k=0..60) ∪ awal efektif (`max(bucket, lahir)`) ∪ akhir efektif (`min(bucket+w, sekarang)`), semuanya `round(token_mc,6)`.
  - **open** = harga awal efektif; **close** = harga akhir efektif (bucket berjalan: harga "sekarang"; = open bucket berikutnya, jadi kontinu).
  - **high/low** = ekstrem dari titik sampel **dan** `mc_at_exec` setiap trade tercatat di bucket itu (sehingga harga eksekusi selalu berada dalam [low, high]).
  - **volume** = `sum(gross_usdc)` trade sukses token itu di bucket (seluruh pasar, USDC; buy = USDC dibayar, sell = nilai setelah pajak token sebelum fee), `n` = jumlah trade. Bucket tanpa trade: `v=0,n=0` — tidak diisi buatan.
  - Candle berjalan: `live=true`; candle tertutup tidak berubah lagi (diuji).
- Batasan jujur: high/low dari grid 61 titik, bukan setiap detik (untuk 24h grid 1440 detik). Karena fungsinya halus ini aproksimasi dekat; kecuali lonjakan rug (τ≈8 dtk) pada tf besar, yang tetap terlihat di titik sampel berikutnya. Tidak ada candle sebelum token lahir; token belum lahir → `born=false`, kosong.
- Payload juga memuat `last` (harga engine pada `as_of`) dan `last_trade` (`at`, `mc` fill terakhir token itu, anonim).
- Keamanan: `SECURITY DEFINER`, `search_path=''`, `act_ctx()`, validasi token/timeframe/limit, `read_guard` kategori *heavy*, cache single-flight 5 dtk (data publik identik untuk semua akun → aman), tanpa `account_id`/UUID, grant hanya `authenticated`. Kunci cache menyertakan token, timeframe, limit.

## 6. Hubungan dengan trading, portofolio, PnL
Tidak berubah: eksekusi memakai `token_mc(now)`; chart memakai fungsi yang sama → close candle live = harga pasar saat `as_of`, dan tiap `mc_at_exec` ∈ [low, high] candle bucket-nya (diuji). Portofolio/PnL tetap dari `rift_positions` & harga yang sama. Volume chart tidak memengaruhi harga.

## 7. Frontend
`js/candles.js` (feed per halaman token): muat penuh 120 candle saat buka/ganti timeframe, lalu polling 10 dtk **inkremental** (limit kecil ≈ candle yang terlewat + 2) digabung per `t`; hasil usang (ganti token/timeframe/destroy) dibuang lewat `gen`; poller berantai tanpa tumpang tindih. Candle live digeser mengikuti harga mirror engine per tick agar sama dengan header MC (display saja; server mengoreksi pada polling berikutnya). State loading/empty/error/unavailable sebagai overlay absolut (tinggi chart tetap). Timeframe lama 1s–1D diganti 6 timeframe server; `tickVolume`, `ticks.v/b`, dan `candles()` klien dihapus. Sub-panel VOL berlabel "VOL pasar (USDC)"; penanda B/S tetap hanya transaksi akun sendiri (juga memperbaiki penanda untuk candle terakhir).

## 8. Migrasi & pengujian
Migrasi baru `20261210000700_rift_token_candles.sql` (tidak diterapkan ke Supabase live). Tes: `tests/db/token_candles.test.mjs` (10: struktur/urutan/kontinuitas, OHLC vs perhitungan independen untuk 6 tf, harga terakhir & stabilitas candle tertutup, volume vs SQL independen + gagal/replay, `mc_at_exec` ∈ [L,H], token muda/belum lahir, last_trade, validasi/keamanan/isolasi/read-only, rate limit, cache), `tests/chart.ui.test.mjs` (5 E2E: data nyata & 6 timeframe, konsistensi DB/header/trade via UI, empty/loading/error/unavailable + pemulihan, ganti token/tanpa request menumpuk/layout stabil, Pixel 7), statis (`source.test.mjs`). Benchmark `scripts/bench-token-candles.mjs`.

## 9. Benchmark (DB lokal PostgreSQL 16, 200.000 trade pada satu token, cache dimatikan, median 5 kali)
| tf / limit | candle | median |
|---|---|---|
| 1m / 120 | 120 | 528 ms |
| 1m / 300 | 300 | 1322 ms |
| 5m / 300 | 300 | 1415 ms |
| 15m / 300 | 118 | 607 ms |
| 1h / 300 | 30 | 213 ms |
| 4h / 300 | 8 | 119 ms |
| 24h / 300 | 2 | 95 ms |
Biaya didominasi evaluasi `token_mc` (~0,1 ms/panggilan; 61 titik × candle), bukan agregasi trade (volume 24h = 2.000.000 USDC cocok dengan data). Polling inkremental (limit ≈ 3) hanya ±10–20 ms.

## 10. Risiko terbuka
- Muat awal 300 candle ≈ 1,3 dtk (UI memakai 120 ≈ 0,5 dtk); dilindungi rate-limit heavy 30/mnt dan cache 5 dtk. Jika perlu, kurangi grid atau tambah rollup (belum dibutuhkan).
- High/low berbasis grid (lihat §5).
- `ATH` di header token & perubahan 1m/5m/1h/24h masih dihitung dari mirror klien (fungsi harga yang sama, ≤1 jam riwayat) — bukan sintetis, tetapi belum dari server.
- Fungsi `token_mc` bertipe double precision (tidak bit-identik lintas platform di teori); semua nilai tersimpan/dikirim sudah dibulatkan ke `numeric` 6 desimal.
- Migrasi 0100–0700 belum diterapkan ke Supabase live; frontend menampilkan "Belum tersedia" bila RPC belum ada.
