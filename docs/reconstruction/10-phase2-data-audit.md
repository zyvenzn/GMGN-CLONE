# Phase 2 — Token Data Integrity: audit & hasil

Basis: HEAD `3540ac4` (Phase 1.4.5). Cakupan: data token, pemegang, trader, aktivitas transaksi, konsistensi antarhalaman.
Tidak dalam cakupan: sosial/KOL, CopyTrade, wallet tracker (halaman Lacak/Trader), Phase 3 (volume candle).

## 1. Data yang sudah nyata (sumber DB)
| Data | Sumber | Definisi |
|---|---|---|
| Harga / Market cap / umur token | fungsi deterministik server `rift_private.token_mc(n, waktu)` (+ mirror klien `market.js`, diuji paritas) | model simulasi, bukan data bursa |
| Likuiditas | `rift_private.liq_usd(mc)` — parameter yang sama dipakai price-impact trading | model simulasi; ditampilkan sebagai "kurva bonding (simulasi)" |
| Pajak token, risiko rug | fungsi deterministik server | simulasi |
| Txs / Buys / Sells / Volume / Traders (per jendela) | `rift_trades` (hanya fill `filled`; kegagalan di-rollback, tidak pernah tersimpan) via `rift_market_activity` | 1.4.x |
| Holders (header, Discover, Trenches) | `rift_positions` qty > 0 via `rift_market_activity` | 1.4.x |
| Transaksi akun sendiri | `rift_trades` (RLS: hanya milik sendiri) | |

## 2. Data yang masih sintetis (sebelum Phase 2) dan penanganannya
| Data | Lokasi | Tindakan Phase 2 |
|---|---|---|
| Daftar pemegang / peringkat trader / transaksi pasar | token.js tab Pemegang, Trader, Aktivitas ("Belum tersedia" sejak 1.4.5) | **Diganti data nyata** via 3 RPC baru (anonim) |
| `Platform` token | token.js Informasi Kolam; filter Landasan Trenches | Ditampilkan "—"; filter dinonaktifkan & diabaikan di `passes()` |
| Flag X/Telegram/Web (`t.social`) | filter Media Sosial, ikon globe Trenches | Dihapus dari filter & ikon (flag `rug` tetap — data nyata) |
| Total pasokan "1.00B" hard-coded | token.js | Memakai `MKT.supply` (= `rift_config.token_supply`) |
| pct10/dev/sniper/bundler/KOL/phish/insider | sudah "—" sejak 1.4.5 | tidak berubah |
| Volume candle (`tickVolume`) | chart | **Phase 3**, tidak disentuh |
| `fakeHolders/fakeTraders/fakeTrades`, `S.wallets`, callouts acak | halaman Lacak/Trader/Callout di feed.js, core.js | **Di luar cakupan** (wallet tracker / sosial); tercatat sebagai risiko terbuka. Tidak dipakai token.js (dijaga tes statis). |
| `ca` (id kontrak) | token.js/feed.js | identifier simulasi deterministik, bukan alamat blockchain; tidak diklaim sebagai alamat dompet |

## 3. Data yang belum tersedia (ditampilkan "—"/"Belum tersedia")
Alamat dompet pemegang, identitas trader, kepemilikan dev, top-10 holder %, sniper, bundler, phishing, insider, KOL, platform peluncuran, media sosial token, dev history. Tidak ada sumber DB: akun bersifat anonim & simulasi.

## 4. Sumber DB yang dipakai
`rift_positions` (index parsial `rift_positions_holders_idx`), `rift_trades` (index `rift_trades_token_time_idx`), `rift_config`. Tanpa tabel baru.

## 5. Perubahan
Migrasi baru `20261210000600_rift_token_data.sql` (tidak mengubah migrasi lama; TIDAK diterapkan ke Supabase live):
- `rift_token_holders(p_token_no, p_limit≤50)` → total pemegang (qty>0), `held_qty`, baris `{rank, qty, share_pct, is_me}`. `share_pct` = porsi dari total yang dipegang pemain, **bukan** dari total pasokan.
- `rift_token_traders(p_token_no, p_window, p_limit)` → `total_traders` (akun berbeda, fill sukses dalam jendela) + baris `{rank, txs, buys, sells, buy_usdc, sell_usdc, volume_usdc, is_me}` urut volume.
- `rift_token_trades(p_token_no, p_limit≤50)` → transaksi terbaru semua pemain `{at, side, usd, qty, mc, trader, is_me}`; `trader` = indeks padat per-respons (bukan identitas, tidak stabil antar panggilan).
- Keamanan: `SECURITY DEFINER`, `search_path=''`, `act_ctx()` (auth + akun aktif), `read_guard` (rate limit baca bersama RPC pasar; jendela 6h/24h = berat), validasi token/limit/jendela, tanpa cache (karena `is_me`), tanpa `account_id`/UUID di keluaran, grant hanya `authenticated`.
- Frontend: `activity.js` (`fetchHolders/Traders/Trades`, store `A.tok`, di-reset + epoch-guard bersama metrik), `token.js` (tab Pemegang, Trader dengan chip 1j/6j/24j, Aktivitas dengan chip **Pasar** vs **Saya**; poller sadar-tab 15 dtk + refresh saat ganti tab & setelah trade; pesan jujur memuat / gagal / tidak tersedia / kosong), `feed.js` (platform & flag sosial dinonaktifkan).
- Perbaikan layout kecil: tinggi minimum `#tc` 420px — konten tab pendek memicu loop collapse panel trading (scroll clamp ↔ toggle `collapsed`).

## 6. Konsistensi definisi
Satu definisi, satu rumus: holders = `count(rift_positions where qty>0)`; traders = `count(distinct account_id)` fill sukses dalam jendela; keduanya dihitung dengan SQL yang sama di `market_activity` dan RPC baru (diuji identik untuk 1m/1h/24h). Jendela eksplisit: Discover = chip Age, Trenches = 1h, header/info token = 24h; tab Trader memakai jendela pilihan pengguna. Total di header (via RPC pasar, cache 5 dtk) dapat tertinggal ≤5 dtk dari total tab Pemegang (tanpa cache).

## 7. Risiko
- Cache 5 dtk pada RPC pasar → selisih sesaat header vs tab (didokumentasikan; tes menonaktifkan cache).
- Dengan sedikit pemain, daftar "pasar" sempit dan trader dapat dikenali dari konteks (mis. hanya 2 pemegang); indeks anonim per-respons membatasi pelacakan lintas waktu.
- Halaman Lacak/Trader/Callout masih memakai data acak (di luar cakupan).
- Migrasi 0100–0600 belum diterapkan ke Supabase live; RPC baru → frontend memakai status `unavailable` jujur bila belum ada.

## 8. Strategi pengujian
DB (`tests/db/token_data.test.mjs`, 11 tes): tanpa data, holder aktif/tertutup, limit, trader unik/gagal/replay idempoten, jendela, transaksi anonim, konsistensi dengan `rift_market_activity`, privasi/isolasi (tanpa UUID/email), read-only, katalog keamanan/validasi, rate limit.
E2E (`tests/activity.ui.test.mjs`): data nyata di tab + konsistensi header/DB, isolasi akun & token kosong, layanan tidak tersedia, tidak ada transaksi acak.
Statis (`tests/source.test.mjs`): token.js/feed.js bebas data sintetis (termasuk platform/sosial); allowlist RPC (`security.test.mjs`, gateway). Full suite dijalankan sebelum commit.
