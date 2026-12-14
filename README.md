# GMGN Clone — Trading Simulation

Klon UI/UX aplikasi mobile bergaya GMGN sebagai **simulator trading memecoin**. Semua dana, token, harga, dan trader adalah data virtual acak — tidak ada uang, wallet, atau API sungguhan. Proyek penelitian UI; tidak berafiliasi dengan GMGN.

## Menjalankan
Tanpa build step (vanilla ES modules):
```
python3 -m http.server 8000   # lalu buka http://localhost:8000
```
Bisa juga di-deploy langsung ke GitHub Pages.

## Fitur
- **Temukan**: setoran pertama (faucet simulasi), Favorit / Pencarian Terpanas / Tren, pencarian, filter & urutan.
- **Parit (Trenches)**: Kreasi Baru / Sedang Selesai / Selesai, token baru muncul live, progres bonding curve, beli cepat ⚡, preset P1–P3, filter platform & rentang, jeda, bola mengambang.
- **Token**: chart candlestick canvas (1s–1D), MA/EMA/BOLL/SAR + VOL/MACD/KDJ/RSI/StochRSI/TRIX/OBV/WR, crosshair, penanda transaksi; Instan / Pasar / Limit; TP/SL otomatis; tab Pemegang, Aktivitas, Trader, Pesanan, Kepemilikan, Dev Token, Liq, Info Kolam; sheet Token/Media Sosial/Data.
- **Lacak**: Callouts, Friends Feed, Pelacak Dompet, Pantau X, Sinyal.
- **Trader**: peringkat, CopyTrade bot simulasi.
- **You**: saldo, PnL, distribusi, kalender, Kepemilikan/Aktivitas/Riwayat/Pesanan, Swap, Tarik, pengelola dompet.
- **Pengaturan**: perdagangan, preset cepat, tema gelap/terang, preferensi warna (hijau/merah naik), profil, reset.
- **Hadiah**: referral, credits, lucky spins.
- Motion: pergantian halaman, bottom sheet, underline tab, flash harga, token masuk, ring progres.

Data tersimpan di `localStorage` (`gmgn-clone-sim-v1`).

## Catatan
Terjemahan multi-bahasa belum diimplementasikan (UI Bahasa Indonesia). Pasar yang disimulasikan hanya Solana.

## Brand
Logo aplikasi ada di `assets/logo.svg` (versi vektor dari logo pixel-art ungu bermahkota). Logo token/market tidak diubah.
