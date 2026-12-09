# 04 — Rencana Implementasi Berurutan (BELUM DIIMPLEMENTASI)

Prasyarat tetap: branch `feat/rift-account-based-usdc`; tidak menyentuh `main`; tidak ada commit kode sebelum Anda menyetujui; tiap fase diakhiri tes (DB, unit, E2E) dan status per fitur (Implemented / Partially / Not implemented / Excluded / Blocked) hanya setelah diuji, bukan dari screenshot.

## Fase 0 — Persiapan (tanpa perubahan fungsi)
- Buat ulang Postgres lokal + auth shim, jalankan 57 tes sebagai baseline.
- Migrasi dasar `rift_preferences` (jsonb per akun, RLS, RPC `rift_set_preferences`) agar semua fase berikut menyimpan preferensi di DB.
- Hapus sisa konsep SOL/dompet (`S.sol` label, `S.wallets`, UID acak).

## Fase 1 — Market Discovery
1. Satuan quick buy & preset → USDC; slippage preset memetakan `p_max_slippage_bps`.
2. Watchlist + grup + remark di DB (`rift_watch_groups`, `rift_watch_items`), RPC + RLS + tes.
3. Sort/filter/age tersimpan per akun; semua nilai filter dari model deterministik.
4. Hot Searches/Trending dari aktivitas nyata (`rift_trades`, volume, jumlah transaksi); definisi ditulis di dokumen dan ditandai "definisi RIFT (referensi GMGN tidak diketahui)".
5. Trenches New/Almost bonded/Migrated dari siklus hidup virtual server.
6. Hapus filter Launchpad/Quote nyata; sembunyikan chain selector.

## Fase 2 — Token Detail
1. Ganti `fakeHolders/Trades/Traders` dengan data `rift_trades`/posisi nyata (RPC read) atau seed deterministik berlabel.
2. Atribut audit/insider/sniper/bundler/dev sebagai fungsi deterministik server.
3. Price Alert nyata: tabel `rift_alerts`, evaluator (server cron/pada `rift_get_state` + klien) dengan tipe yang ada di referensi, repeat, daftar; tes trigger.
4. Add to Collection, Page Settings (toggle tab), sheet info tanpa konten X/Goplus/Solscan.

## Fase 3 — Chart
1. Tambah CCI, ROC, EMV, lalu DMI, VR, PSY, BIAS, DMA, ATR (parameter default ditandai "tanpa referensi" untuk yang [UNKNOWN]).
2. Edit parameter + Reset, tersimpan di preferensi akun.
3. Mode Live/1H/All, Transaction Display (marker beli/jual, average cost dari posisi nyata, limit order), Chart Settings (Price/MC, Countdown, USD).
4. Icon Settings hanya untuk atribut yang datanya ada.

## Fase 4 — Trading Panel
**Referensi tidak tersedia; sebelum dibangun, saya akan mengajukan desain panel (jumlah USDC, % posisi, slippage, ringkasan fee 1% + pajak token + price impact, konfirmasi) untuk persetujuan Anda.**
Sesudah disetujui: preset P1–P3, TP/SL & limit order sebagai order bersyarat server-side (tabel + RPC + eksekutor idempoten lewat mesin yang sama), tes konkurensi, order confirmation.

## Fase 5 — Account Balance & Portfolio
Performance (win rate, realized/unrealized, kalender), filter Trades/Orders, share card lokal.

## Fase 6 — Trading History
Riwayat dari `rift_trades`/ledger dengan filter, ekspor opsional.

## Fase 7 — Wallet Tracker (versi simulasi)
Follow pemain/bot simulasi, grup, filter aktivitas dari `rift_trades`, notifikasi dengan trigger nyata.

## Fase 8 — Copy Trading Simulation
Tugas copy (Fixed/Max/Ratio, Buy Once Only, TP/SL) yang selalu memanggil `rift_buy/rift_sell`; tes: saldo tidak cukup, idempotensi, tidak ada duplikasi.

## Fase 9 — Callouts/Social, Fase 10 — Alerts/Notifikasi, Fase 11 — Advanced Settings
Callout dari posisi pemain nyata, leaderboard dari PnL nyata, pusat notifikasi, pengaturan tersimpan di DB.

## Dikecualikan dari rencana
Cooking/token launcher, deposit/withdraw/send, wallet manager/private key, multi-chain, Anti-MEV/priority fee, X Tracker, Rewards/Lucky Spins/Card/KYC, passkey/2FA.

## Keputusan yang saya butuhkan dari Anda
1. Setuju urutan fase dan fase 0 (preferensi di DB)?
2. Desain Trading Panel (karena referensi tidak ada): boleh saya ajukan rancangan sendiri?
3. Fase 7–9 (sosial/copy): lanjutkan versi simulasi, atau tunda?
