# 1.4.5 — Read RPC Protection & Market UI Integrity

## A. Perlindungan RPC baca (migrasi `20261210000500_rift_market_read_protection.sql`, belum diterapkan ke live)

| Kontrol | Implementasi | Nilai awal (`rift_config`) |
|---|---|---|
| Rate limit per akun | Penghitung jendela tetap per menit (`rift_read_counters`, upsert atomik → benar pada konkurensi). Dibagi oleh ketiga RPC. Error `rate_limited`. Input tidak valid ditolak **sebelum** menghitung kuota | `read_rate_limit_per_min` = 90 |
| Batas berbobot | Jendela 6h/24h punya hitungan tambahan yang lebih ketat | `read_heavy_limit_per_min` = 30 |
| Cache agregat singkat | `rift_market_cache` (global, tanpa data akun). Kunci = `jenis\|window\|sha256(parameter ternormalisasi)`; token diurutkan + dedupe. Single-flight lewat advisory lock: N pemanggil identik bersamaan → satu perhitungan. Baris > 2 menit dibersihkan oportunistik | `read_cache_ttl_sec` = 5 (0 = nonaktif) |
| Batas input/kompleksitas | Tetap dari 0400: window himpunan tertutup, ≤100 token, limit 1–50, array multidimensi/NULL/negatif ditolak | – |
| Timeout | **Tidak diimplementasikan di DB** — lihat temuan di bawah | – |
| Isolasi | Cache hanya menyimpan agregat global (diverifikasi: tidak ada UUID/`account_id` di kunci maupun payload); kunci memuat window, jadi tidak tercampur; trading tidak memakai jalur ini | – |

**Temuan timeout (terukur di PostgreSQL 16):** `SET statement_timeout` pada definisi fungsi dan `set_config('statement_timeout', …, true)` di dalam fungsi **tidak** memengaruhi timer statement yang sedang berjalan (fungsi tidur 2 dtk dengan timeout 200 ms tetap selesai 2 dtk). Timeout yang efektif hanya lewat setelan role atau PostgREST/gateway, yang akan memengaruhi RPC trading, sehingga sengaja tidak dipakai. Rekomendasi operasional (di luar repo): timeout per-request di lapisan API atau role terpisah untuk RPC baca bila monitoring menunjukkan kebutuhan.

**Konsekuensi yang perlu diketahui**
- RPC baca kini `VOLATILE` (menulis penghitung/cache) — klien memang memakai POST.
- Data bisa tertinggal sampai `read_cache_ttl_sec` (5 dtk) setelah trade; polling 15 dtk berikutnya mengoreksi. Pada refresh segera setelah trade sendiri, angka bisa belum memuat trade itu selama ≤5 dtk.
- Polling normal jauh di bawah batas: Favorit 150 token pada 24h = 2 request/15 dtk (8/menit); terbukti E2E ±35 dtk tanpa penolakan. Watchlist maksimum (500 item) pada 24h = 5 request/15 dtk = 20 heavy/menit untuk satu tab; **dua tab 24h bersamaan melewati batas heavy 30** (data lama dipertahankan + notice "tertunda").
- Sybil/banyak akun tetap dapat melipatgandakan beban; cache + single-flight membatasi biaya per kunci identik, tetapi bukan per kunci berbeda.

## Kapan rollup diperlukan (tidak dibuat sekarang)
Mulai rollup per menit per token (+ penghitung per akun-token untuk batas Trending) bila salah satu terpenuhi dalam monitoring:
1. Trade > ±100–300 ribu per 24 jam, atau median `rift_market_trending('24h')` > ±400 ms (benchmark: 121 ms @100k, 1,3 dtk @1M trade/24j).
2. `rate_limited` pada pemakaian normal atau CPU DB didominasi query agregasi (`pg_stat_statements`).
3. Cache hit rate rendah akibat variasi daftar token (Favorit/Trenches) sehingga single-flight tidak membantu.
Kontrak RPC tidak perlu berubah; rollup hanya mengganti sumber di `rift_private.market_*`.

## B. Integritas UI — data sintetis tidak tampil sebagai nyata
| Lokasi | Sebelum | Sekarang |
|---|---|---|
| Token › Pemegang | daftar alamat/persen/PnL acak | "Belum tersedia" (jumlah pemegang nyata tetap di Informasi Kolam) |
| Token › Aktivitas | transaksi acak muncul tiap ±2 dtk (`Math.random`) | hanya transaksi akun sendiri + catatan "Hanya transaksi Anda"; tanpa baris acak |
| Token › Trader | tabel trader/PnL acak | "Belum tersedia" |
| Token › Dev, Pencipta | alamat & persentase acak, klaim "Dev belum menjual: Ya" | "—" + "Belum tersedia" |
| Token › Info › Indikator/Audit | 10 teratas, bundler, phishing, sniper, dev%, serta klaim hard-code "Mint dibuang: Ya / Daftar hitam: Tidak / Kolam terbakar: Ya" | "—" / "Belum tersedia". **Tetap nyata:** Pajak, Rug Pull (model server), Likuiditas |
| Trenches kartu | KOL, top10%, dev%, sniper%, bundler% berwarna | "—" (Pajak tetap nyata) |
| Filter Trenches/Discover | rentang top10/dev/sniper/bundler menyaring token berdasarkan nilai sintetis | input dinonaktifkan ("belum tersedia"); `passes()` mengabaikan kunci tersebut, termasuk preferensi lama yang tersimpan (data pengguna tidak dihapus) |
Tes statis menjamin `token.js` tidak memakai `fakeHolders/fakeTrades/fakeTraders/Math.random` maupun atribut sintetis, dan `feed.js` tidak menampilkannya.

**Masih sintetis (dilaporkan, tidak diubah — di luar permintaan/di fase terdeferred):** Platform & flag sosial (X/TG/Web) token dan filternya; halaman Lacak (Callouts, Pelacak Dompet, Pantau X) dan Trader (peringkat/CopyTrade) memakai `fakeTraders`/handle & kutipan acak (Fase 7–9 ditunda); dompet acak `S.wallets`.
