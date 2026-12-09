# 03 — Gap Analysis terhadap Repository RIFT Aktual

Basis: branch `feat/rift-account-based-usdc` (HEAD `3c759c5` saat analisis), diperiksa langsung di kode: `js/core.js`, `js/pages/{feed,token,account,auth}.js`, `js/chart.js`, `js/market.js`, `js/api.js`, migrasi `supabase/migrations/20261207000100…0500`. Tidak ada kode diubah pada fase ini.

Status: **ADA** (sesuai referensi) · **SEBAGIAN** · **TIDAK ADA** · **PERLU DIGANTI** (ada tetapi memakai data acak/lokal yang bertentangan dengan aturan proyek).

## A. Yang sudah benar dan tidak boleh dirusak
- Saldo USDC, posisi, trade: DB sebagai sumber kebenaran; RPC `SECURITY DEFINER`, RLS, ledger append-only, bonus awal 1.000 USDC satu kali, idempotensi, harga dihitung ulang di server (`rift_buy`/`rift_sell`). Klien hanya mengirim batas slippage.
- Pasar deterministik (`js/market.js` ↔ `rift_private.token_mc`), jam server.
- Sesi hanya token di `localStorage` (`rift.session.v1`); `S.sol`, `S.positions`, `S.trades` volatil, tidak dipersist.

## B. Per modul (urut prioritas)

### 1. Market Discovery
| Item referensi | Status di repo | Bukti |
|---|---|---|
| Tab Discover/Trenches/Track/Traders, bottom nav | SEBAGIAN | `feed.js` memiliki discover/trenches/track/trader; nav 5 tab sesuai referensi Track |
| Watchlist / Hot Searches / Trending | PERLU DIGANTI | Hot/Trending sintetis, bukan dari aktivitas pemain nyata |
| Chip Age (1m,5m,1h,6h,24h) | ADA (UI) | `pickSheet` 'Usia' di `feed.js` |
| Sort 8 kunci + High/Low | SEBAGIAN | `pickSheet` 'Urutkan' hadir; arah & persisten per akun belum terverifikasi |
| Filter lanjut (10 field: mc, liq, holders, txs, vol, pct10, dev, sniper, bundler, age) | SEBAGIAN | `FILTERS` ada; nilai holders/sniper/bundler dsb. berasal dari generator, bukan model tetap |
| Filter Launchpads/Quote/Social/Hidden Dev | TIDAK ADA | (dan sebagian K3) |
| Pilih chain (14) | SEBAGIAN | UI ada (`S.settings.chain`); tidak relevan → sederhanakan |
| Trenches New/Almost bonded/Migrated | SEBAGIAN | tab ada (`trenchTab`); siklus hidup virtual perlu diperiksa di market.js |
| Quick buy chip + preset P1 | SEBAGIAN | `S.settings.quick` bersatuan SOL (0.01) — **harus USDC**; `buyAmts` [0.01…] |
| Watchlist/favorit | PERLU DIGANTI | `S.favs`, `S.watch` hanya di `localStorage`, bukan DB; grup/remark tidak ada |
| Pencarian token/trader | SEBAGIAN | ikon ada; trader search tidak berbasis data nyata |

### 2. Token Detail
| Item | Status | Bukti |
|---|---|---|
| Header, MC/Price, ATH, ikon aksi | SEBAGIAN | `token.js` |
| Recent Transaction 1m/5m/1h/24h | SEBAGIAN | memakai `change(t, …)` deterministik |
| Tab Holders/Activity/Trader | PERLU DIGANTI | `fakeHolders/fakeTrades/fakeTraders` memakai `Math.random` — melanggar aturan "tanpa data palsu"; harus dari `rift_trades` nyata atau seed deterministik berlabel |
| Tab Order, Callouts | SEBAGIAN | order lokal (`S.orders`, localStorage); tidak ada di DB |
| Token Audit/Insider/Sniper/Bundler/Dev | SEBAGIAN | nilai diturunkan dari generator; belum atribut tetap server |
| Add to Collection (grup, remark) | TIDAK ADA | hanya `S.favs` |
| Price Alert 6 tipe + repeat | TIDAK ADA (trigger nyata) | hanya UI lonceng; tidak ada tabel/evaluator |
| Page Settings (toggle tab) | TIDAK ADA | |
| Sheet info 3 tab | SEBAGIAN | konten sosial/X tidak boleh nyata |

### 3. Chart (`js/chart.js`, `token.js`)
| Item | Status |
|---|---|
| Timeframe | SEBAGIAN: `INTERVALS` 14 nilai ada, tombol cepat hanya 1s/30s/1m/1H + More (sesuai referensi) |
| Overlay MA/EMA/BOLL/SAR | ADA |
| Sub VOL/MACD/KDJ/RSI/StochRsi/TRIX/OBV/WR | ADA |
| CCI, ROC, DMI, VR, PSY, BIAS, DMA, EMV, ATR | TIDAK ADA |
| Edit parameter indikator + Reset | TIDAK ADA |
| Mode Live/1H/All, avatar callout di chart | TIDAK ADA |
| Icon Settings / Transaction Display / Chart Settings / Page Settings | TIDAK ADA (marker beli/jual & garis average cost pada chart perlu data posisi) |
| Persistensi pilihan indikator/interval | SEBAGIAN: `S.settings` di localStorage, bukan DB |
| Toggle Price/MC, Countdown | belum diverifikasi → periksa saat implementasi |

### 4. Trading Panel
**Referensi panel Buy/Sell manual dan "Adjust Order" tidak ada di 579 screenshot.** Status repo: tombol Buy/Sell memanggil `buy`/`sell` async di `core.js` (terhubung RPC). Slippage preset P1–P3 ada di `S.settings.presets` tetapi nilai default memakai SOL (`prio`, `tip`) dan flag `sandwich`: **PERLU DIGANTI** (konsep on-chain). TP/SL (`S.tpsl`) dan limit order (`S.orders`) hanya lokal dan tidak dieksekusi server: PERLU DIGANTI. Tidak ada tabel DB untuk order bersyarat.

### 5. Account Balance
ADA (sesuai aturan). Sisa: `S.wallets` berisi alamat acak (`rb58`) dan "Dompet saya/Z" → hapus konsep dompet nyata; tombol Deposit/Withdraw/Swap/Claim sudah dihapus.

### 6. Portfolio
SEBAGIAN: data dari `rift_get_state`/`refreshPortfolio`. Belum ada: Performance (Win Rate, realized/unrealized terpisah, kalender), filter Trades, share card server-side.

### 7. Trading History
SEBAGIAN: tabel `rift_trades` + ledger ada; UI riwayat dengan filter belum setara referensi.

### 8–10. Wallet Tracker / Copy Trading / Callouts
PERLU DIGANTI/TIDAK ADA: `track()` memakai `HANDLES`, `QUOTES`, `pick`, `rnd` (callout acak), `fakeTraders(24)`; `startCopyBots` dinonaktifkan. Tidak ada tabel untuk: tracked wallets/grup, copy-trade tasks, callouts, follows, leaderboard, profil sosial. Harus dibuat di DB bila disetujui dan wajib memakai `rift_buy/rift_sell`.

### 11. Alerts/Notifications
TIDAK ADA di DB. Tidak ada evaluator trigger, tabel `alerts`, maupun notifikasi tersimpan.

### 12. Advanced Settings
SEBAGIAN: `account.js` memiliki Pengaturan (bahasa, tema, warna, trading, chart, prefs, blacklist) tetapi `localStorage` saja; "Trading dengan USDX", "Undang Teman", "Keamanan", "Perdagangan Asli/WebView", UID acak → PERLU DIGANTI/DIHAPUS. Tidak ada tabel `rift_preferences`.

## C. Kesenjangan lintas modul
1. **Preferensi per akun**: tidak ada tabel DB; `save()` ke localStorage → harus dipindah (kecuali tema/bahasa lokal pun sebaiknya disinkronkan).
2. **Data acak**: `Math.random` dipakai di `token.js`, `feed.js`, `core.js` (alamat dompet, UID) → bertentangan dengan "jangan palsukan data".
3. **Satuan SOL** pada quick buy/preset/`S.sol` → ganti ke USDC.
4. **Tidak ada skema** untuk: preferences, watchlist/groups, alerts, conditional orders, social/copy-trade.
5. **Tes**: 57 tes sebelumnya lulus (sebelum fase dokumen); Postgres lokal sudah dihapus, harus dibuat ulang sebelum implementasi dan tes untuk RPC baru wajib ditambah.
6. **Ketidakpastian**: daftar di atas diambil dari pembacaan kode; item bertanda "belum diverifikasi" harus dicek ulang sebelum dipakai sebagai dasar status "Implemented".
