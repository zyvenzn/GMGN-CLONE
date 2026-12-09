# 02 — Klasifikasi Fitur

Dasar: `01-inventory.md` (579 screenshot). Tiga kategori:

- **K1 — Langsung diterapkan**: tidak bergantung pada blockchain/uang nyata; bisa dibangun di atas mesin simulasi RIFT apa adanya.
- **K2 — Diadaptasi menjadi simulasi**: konsepnya dipakai, tetapi sumber data/eksekusinya harus diganti versi virtual (deterministik atau DB), tanpa dompet, kunci, atau data on-chain nyata.
- **K3 — Dikecualikan**: bertentangan dengan konsep game simulasi (uang/dompet/kunci nyata, transaksi on-chain, data pihak ketiga nyata).

Penanda bukti: [DIRECT] / [INFERRED] / [UNKNOWN]. Fitur dengan referensi [UNKNOWN] tidak boleh dirancang detailnya dari asumsi.

## Referensi yang TIDAK tersedia (dinyatakan eksplisit)

Dari 579 screenshot, **tidak ada** screenshot untuk:
1. **Panel Trading manual (Buy/Sell)** dan layar **"Adjust Order"**. Yang terlihat hanya tombol "Buy", "Sell", petir (quick buy) dan chip "⚡ 0.01" (#1, #29, dst.). Isi panel setelah tombol ditekan, input jumlah, persentase 25/50/75/100, ringkasan biaya, konfirmasi, dan hasil order **tidak diketahui**. Yang ada hanya: preset P1–P3 (Buy/Sell terpisah), Edit Preset, Trade Settings, dan form biaya CopyTrade/Signal. Panel Trading RIFT harus dirancang dari kebutuhan mesin RIFT sendiri, bukan diklaim sebagai replika GMGN.
2. Tab utama **Discover**, **Track** dan **Portfolio** sebagai halaman penuh dengan data, sebagian hanya terlihat sebagai sub-halaman (Discover & Trenches terlihat di bagian 2; Positions list tidak terlihat isinya).
3. Isi tab token **Holders, Activity, Trader, Order** (hanya judul tab), baris feed Wallet Tracker dan Friends Feed (kosong), hasil pencarian tab Trader/Wallet, layar History CopyTrade, hasil/konfirmasi order, parameter indikator DMI/VR/PSY/BIAS/DMA/ATR.
4. Algoritma Hot Searches/Trending/"hype", arti badge 1X/2X/4X pada Signal, semantik "Red."/"Sec."/"Sell Inits" (hanya [INFERRED]).

## 1. Market Discovery

| Fitur | Bukti | Kategori | Catatan adaptasi |
|---|---|---|---|
| Tab Discover: Watchlist / Hot Searches / Trending | [DIRECT] | K2 | Hot Searches/Trending harus dihitung dari data nyata RIFT (volume, jumlah transaksi pemain, perubahan harga), bukan acak. Algoritma GMGN [UNKNOWN] → definisi RIFT sendiri. |
| Kolom Age/Liq, Vol/TXs, MC/1h% | [DIRECT] | K1 | Semua tersedia dari mesin pasar. |
| Filter chip (Age 1m–24h), Sort (Time Saved, Created, Liquidity, Price, Vol, TXs, MC, 1h%; High↔Low) | [DIRECT] | K1 | Preferensi disimpan per akun (DB). |
| Filter lanjut (Liq/MC/Vol/TXs, range custom, holders, top10, dev, sniper, bundler, age) | [DIRECT] | K1/K2 | Metrik holders/sniper/bundler/dev hanya bermakna bila disimulasikan deterministik; label "simulasi". |
| Filter Launchpads, Quote Tokens, Social Media, Hidden Developer Address | [DIRECT] | K2/K3 | Launchpad/quote nyata dikecualikan; ganti kategori fiktif atau sembunyikan. |
| Watchlist (grup, "Add to Collection", remark) | [DIRECT] | K1 | Perlu tabel DB per akun. |
| Pilih chain (14 chain, Select Chain) | [DIRECT] | K3 | Satu pasar virtual; tampilkan hanya bila ada >1 pasar sungguhan. |
| Trenches New / Almost bonded / Migrated | [DIRECT] | K2 | Siklus hidup token harus dimodelkan deterministik di server (bonding progress virtual). |
| Kartu token Trenches (umur, holders, MC, V, F, TX, %, Tax, tombol petir) | [DIRECT] | K1/K2 | Petir = quick buy melalui RPC `rift_buy`. |
| Toolbar Trenches (layout, quick buy, preset, pause, mute, filter) | [DIRECT] | K1 | Preferensi per akun. |
| Pencarian (Token / Trader / Wallet) | [DIRECT] tab, hasil Trader/Wallet [UNKNOWN] | K2 | Cari token & trader simulasi; "Wallet/Contract" nyata dikecualikan. |

## 2. Token Detail

| Fitur | Bukti | Kategori | Catatan |
|---|---|---|---|
| Header (nama, umur, MC, bintang, lonceng, share) | [DIRECT] | K1 | Share = salin tautan/kartu internal. |
| MC ⇆ Price toggle, ATH + bar | [DIRECT] | K1 | ATH harus dihitung server-side. |
| Recent Transaction 1m/5m/1h/24h, Vol/Buy/Sell/Net Buy | [DIRECT] | K1 | Dihitung dari data nyata RIFT (bukan acak). |
| Total Fees, Liq, 24h Volume, Holders | [DIRECT] | K1/K2 | |
| Token Audit (NoMint, Blacklist, Burnt, Top 10), Phishing, Insiders, Snipers, Bundler, Dev Migrated/Rug/BlueChip | [DIRECT] | K2 | Aman hanya sebagai atribut simulasi deterministik, ditandai "simulasi"; Goplus/Solscan nyata K3. |
| Tab Holders/Activity/Trader/Order | judul [DIRECT], isi [UNKNOWN] | K2 | Perlu dirancang dari data `rift_trades`/posisi nyata; tidak boleh diklaim replika. |
| Tab Callouts | [DIRECT] | K2 | Callout buatan pemain dalam game, bukan data X. |
| Sheet info (Token / Social Media / Data) | [DIRECT] | K2 | Social/X, "Dex Paid", CTO, deskripsi AI diganti konten fiktif; tanpa tautan X nyata. |
| Page Settings (toggle tab) | [DIRECT] | K1 | Preferensi per akun. |
| Add to Collection | [DIRECT] | K1 | |
| Price Alert (6 tipe, Repeat) | [DIRECT] | K1 | Trigger nyata dievaluasi server/klien terhadap harga deterministik; tidak boleh sekadar UI. |
| Adjust Order / panel Buy-Sell | [UNKNOWN] | — | Lihat bagian Trading Panel. |

## 3. Chart

| Fitur | Bukti | Kategori | Catatan |
|---|---|---|---|
| Timeframe 1s,3s,5s,15s,30s,1m,3m,5m,15m,30m,1H,4H,12H,1D + default | [DIRECT] | K1 | Ada sebagian di repo. |
| Mode Live / 1H / All | [DIRECT] | K1 | |
| Overlay MA, EMA, BOLL, SAR | [DIRECT] | K1 | |
| Sub: VOL, MACD, KDJ, RSI, STOCH_RSI, TRIX, OBV, WR, CCI, ROC, EMV | [DIRECT] | K1 | Parameter default terlihat. |
| Sub: DMI, VR, PSY, BIAS, DMA, ATR | nama [DIRECT], parameter [UNKNOWN] | K1 | Rumus standar industri boleh dipakai, tetapi parameter default harus ditandai "belum ada referensi". |
| Edit parameter (stepper, Reset/Confirm) | [DIRECT] | K1 | Disimpan per akun. |
| Icon Settings (14 chip avatar) | [DIRECT] | K2 | Hanya yang ada datanya di RIFT (Tracking, DEV, Top Holders, Snipers, Callout) ; Telegram/Discord/X Call, Dex Paid, KOL nyata K3. |
| Transaction Display (limit order, transaksi, average cost, migration line) | [DIRECT] | K1/K2 | Tanda beli/jual & avg cost dari posisi nyata akun. Migration line terikat siklus hidup token virtual. |
| Chart Settings (Countdown, Price/Market Cap, Quote USD/SOL) | [DIRECT] | K1/K3 | Quote SOL dikecualikan; hanya USD/USDC. |
| Chart Display Native/WebView | [DIRECT] | K3 | Tidak relevan. |

## 4. Trading Panel

| Fitur | Bukti | Kategori | Catatan |
|---|---|---|---|
| Panel Buy/Sell manual, Adjust Order | **TIDAK ADA REFERENSI** | — | Dirancang dari mesin RIFT (jumlah USDC, % posisi, slippage, ringkasan biaya 1%+pajak, konfirmasi). Perlu persetujuan desain sebelum implementasi. |
| Quick buy (chip ⚡ 0.01, edit via keypad, 4 jumlah cepat) | [DIRECT] | K1 | Satuan USDC, bukan SOL. |
| Preset P1/P2/P3 Buy & Sell terpisah (Slippage, TP/SL flag) | [DIRECT] | K1 | Slippage memetakan `p_max_slippage_bps` nyata. |
| Fees (Priority/Tip), Max Auto Fee, Anti-MEV Off/Red./Sec., Gwei | [DIRECT] | K3 | Konsep jaringan; satu-satunya biaya adalah fee 1% simulasi. |
| TP/SL (TP 2x/4x, SL -50%, TSL/TTP, Recommended Config) | [DIRECT] | K2 | Harus dieksekusi server (order bersyarat) melalui mesin trading yang sama. |
| Limit order, Cancel All, tab Order Limit/Advanced | [DIRECT] | K2 | Kosong saja yang terlihat; perilaku [UNKNOWN]; server-side. |
| Order Confirmation, Floating Button, Sell Inits | [DIRECT] | K1 | "Sell Inits" semantik [UNKNOWN]. |
| Lightning Mode | [DIRECT] | K3 | Konsep eksekusi on-chain. |

## 5. Account Balance
| Fitur | Bukti | Kategori | Catatan |
|---|---|---|---|
| Total Assets, Buying Power | [DIRECT] | K1 | Saldo dari DB (`rift_accounts`), sudah ada. |
| Tombol "+" / Deposit / Withdraw / Send USDC | [DIRECT] | K3 | Tidak ada setoran atau penarikan. Saldo awal 1.000 USDC sekali. |
| View Assets per chain | [DIRECT] | K3 | Satu saldo USDC. |

## 6. Portfolio
| Fitur | Bukti | Kategori | Catatan |
|---|---|---|---|
| Positions / Trades / Order / Callouts, sort Value/Return/Recent | judul [DIRECT], isi Positions [UNKNOWN] | K1 | Data dari DB. |
| Open/Closed, Total Return, Unrealized, Realized, Win Rate, Volume, kalender bulanan | [DIRECT] | K1 | Dihitung server dari `rift_trades`. |
| Filter Trades (Buy/Sell/Transfer/Liq), toggle USD/SOL | [DIRECT] | K1/K3 | Hanya USD/USDC; badge "Burnt Token"/"Liq" hanya jika ada di model. |
| Share card (Portfolio, Top Trade, Fumble), Replay, Save Video | [DIRECT] | K2 | Kartu gambar lokal; tidak ada ref-code uang nyata. |

## 7. Trading History
Referensi khusus layar riwayat tidak ada selain tab Trades (#569–576) dan History CopyTrade ([UNKNOWN]). K1: riwayat dari ledger/trades yang sudah append-only.

## 8. Wallet Tracker
| Fitur | Bukti | Kategori | Catatan |
|---|---|---|---|
| Follow wallet, grup, Remark, sort (Follow time, Last Activity, Avg Duration, Win Rate) | [DIRECT] | K2 | "Wallet" = akun pemain RIFT (atau bot simulasi) yang dipilih; alamat on-chain nyata K3. |
| Filter aktivitas (Buy, Sell, First Buy, Buy More, Sell Partial, Sell All, Min Trade, MC, Token Age) | [DIRECT] | K2 | Dari `rift_trades`; tipe Add/Remove/Burnt/Transfer/Launch/Fee Claim tidak punya padanan → ditandai tidak ada. |
| Notifikasi grup (tipe, volume, MC) | [DIRECT] | K2 | Dengan trigger nyata. |
| Renames | [DIRECT] | K3/K2 | Tidak ada konsep rename token on-chain; opsional. |
| Feed baris aktivitas | [UNKNOWN] | — | Perlu rancangan sendiri. |

## 9. Copy Trading Simulation
| Fitur | Bukti | Kategori | Catatan |
|---|---|---|---|
| Wallet Copy (mode Fixed/Max/Ratio, Buy Once Only, Increase Times) | [DIRECT] | K2 | Eksekusi **wajib** lewat `rift_buy`/`rift_sell` yang sama (cek saldo, fee, idempotensi). |
| Sell Method (Copy Sell, TP&SL, Dev Sell, Migrated Sell, Random Delay) | [DIRECT] | K2 | Dev/Migrated Sell hanya bila model token virtual punya konsep itu. |
| Filter copy (MC, Liq, Holders, Token Age, Burnt, Launchpads, Blacklist CA) | [DIRECT] | K2/K3 | Launchpad & CA nyata K3. |
| Signal Copy + "AI Filter" | [DIRECT] | K2/K3 | "AI" tidak boleh dipalsukan; gunakan aturan deterministik berlabel. |
| Lightning Mode, Fee Settings on-chain, Anti-MEV | [DIRECT] | K3 | |
| Order CopyTrade aktif/History | [UNKNOWN] | — | |
| Profil trader (Follow/Send, Public Assets, Buying Power) | [DIRECT] | K2 | "Send" K3. |

## 10. Callouts / Social Feed
| Fitur | Bukti | Kategori | Catatan |
|---|---|---|---|
| Callouts (kartu posisi+PnL, Hot/Latest, detail, Follow) | [DIRECT] | K2 | Callout dibuat pemain RIFT dari posisi nyata mereka. Handle/kutipan acak yang ada sekarang harus dibuang. |
| Friends / Friends Feed | judul [DIRECT], isi [UNKNOWN] | K2 | |
| Leaderboard (Traders & Clans; 24h/7d/30d/All), Top Callers | [DIRECT] | K2 | Dari PnL nyata pemain RIFT; clans opsional. |
| X Tracker (tweet, KOL tag, Top Subscriptions, filter) | [DIRECT] | K3 | Data X nyata dilarang; tidak boleh dipalsukan. |
| Signal (KOL/Smart Money net inflow) | [DIRECT] | K3 / K2 | Hanya bila diturunkan dari aktivitas pemain nyata dan dilabeli. |

## 11. Alerts / Notifications
| Fitur | Bukti | Kategori | Catatan |
|---|---|---|---|
| Price Alert (6 tipe, repeat, daftar) | [DIRECT] | K1 | Trigger: harga/MC deterministik; evaluasi server. |
| Toast jenis: Key MC, Pump Live, Price Up, ATH | [DIRECT] | K2 | Hanya jenis yang punya trigger nyata. "Pump Live"/"CTO"/"Dex Paid" K3. |
| Trenches Alerts, Wallet Tracker notif, X Tracker Alerts | [DIRECT] | K2/K3 | X K3. |
| Notifikasi Deposit/Withdraw, chain alerts | [DIRECT] | K3 | |

## 12. Advanced Settings
| Fitur | Bukti | Kategori | Catatan |
|---|---|---|---|
| Bahasa, Tampilan (Light/Dark/System), Color Preference | [DIRECT] | K1 | Per akun di DB. |
| Preferences, Blacklist token | [DIRECT] | K1 | |
| Trading Settings (confirm, floating button, quick trade) | [DIRECT] | K1 | |
| Security (Passkey, Email, GA, Devices, password) | [DIRECT] | K3 / K1 | Cukup auth Supabase; ganti password opsional. |
| Wallet Manager / Import private key / Create wallet / Archived | [DIRECT] | K3 | Tidak boleh ada kunci/seed. Opsional: "profil simulasi" bernama. |
| Rewards, Referral, Lucky Spins, Raffle, Claim Free SOL, GMGN Card/KYC | [DIRECT] | K3 | Hadiah/uang nyata. |

## 13. Di luar prioritas: "Cooking" (token launcher)
139 screenshot (#348–560 mayoritas) menampilkan peluncuran token on-chain (platform Pump/Four/Clanker, Dev Wallet Buy, Bundle/Sniper, Send Supply, Gwei, Custom Pool, RWA/saham tokenisasi bermerek nyata). **K3** seluruhnya. Opsi masa depan (tidak direncanakan): "buat token fiktif" tanpa chain, hanya bila Anda menyetujui.
