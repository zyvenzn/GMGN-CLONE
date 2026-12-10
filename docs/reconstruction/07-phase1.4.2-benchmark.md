# 1.4.2 — Benchmark agregasi aktivitas pasar

Skrip: `scripts/bench-market-activity.mjs` (dijalankan pada DB scratch lokal; tidak menyentuh Supabase live).

## Kondisi (terukur)
- PostgreSQL 16.15 lokal, `fsync=off`, satu koneksi per panggilan, panggilan lewat RPC publik sebagai role `authenticated`, 7 pengulangan, median / p95 (ms).
- Data **sintetis** hanya untuk mengukur query (bukan data aplikasi): 2.000 akun, 3.000 token (distribusi condong ke token kecil), trade tersebar merata 24 jam terakhir, ±20% event pencarian relatif jumlah trade, 100.000 posisi.
- Trigger dimatikan saat bulk-insert (`session_replication_role=replica`); `ANALYZE` dijalankan sebelum pengukuran.

## Hasil terukur

| Query | 100k trade/24j (20k search) | 1M trade/24j (200k search) |
|---|---|---|
| Trending 1h (limit 20) | 6,3 / 8,7 | 130,2 / 140,1 |
| Trending 24h | 120,6 / 197,7 | 1287 / 1595 |
| Hot Searches 1h | 1,7 / 2,8 | 6,5 / 12,2 |
| Hot Searches 24h | 7,8 / 8,3 | 83,4 / 90,3 |
| Activity 100 token 1h | 28,7 / 30,0 | 32,6 / 46,5 |
| Activity 100 token 24h | 74,4 / 81,9 | 744 / 1091 |
| record_search | 0,6 / 2,9 | 0,9 / 2,3 |

Catatan pengukuran: `record_search` pada benchmark memakai satu token yang sama berulang, sehingga sebagian besar panggilan adalah jalur dedupe (hanya baca); angka itu bukan latensi insert murni. Dampak dua index baru terhadap latensi tulis `rift_buy/rift_sell` **tidak diukur**. Pengukuran tidak mencakup latensi jaringan, PostgREST, maupun beban bersamaan.

## Estimasi (bukan hasil ukur)
- Biaya skala kira-kira linear terhadap jumlah baris di jendela. Dari data di atas, jendela 24h pada ~1M trade/hari menghasilkan ±1,3 dtk untuk Trending — terlalu lambat untuk dipolling sering.
- Perkiraan: sampai ±100–300 ribu trade/hari agregasi langsung masih di bawah ±0,2–0,4 dtk; di atas itu jendela 6h/24h sebaiknya memakai rollup per menit atau cache singkat. Kontrak RPC tidak perlu berubah.
- Jendela pendek (1m/5m/1h) tetap murah pada 1M trade/hari (≤ ±130 ms).

## Latensi rift_buy / rift_sell dengan vs tanpa index baru (1.4.3)

Skrip: `scripts/bench-trade-latency.mjs`. Dataset sama dengan di atas (1.000.000 trade, 2.000 akun, 100.000 posisi). Tiga putaran bergantian (with/without), masing-masing 300 pasang buy+sell (buy 2 USDC lalu sell 50%), dipanaskan dulu; total 900 sampel per sel. PostgreSQL lokal, `fsync=off`, sekuensial, lewat RPC publik sebagai `authenticated`.

| | buy median / p95 / mean (ms) | sell median / p95 / mean (ms) |
|---|---|---|
| Dengan 3 index baru | 1,13 / 2,17 / 1,32 | 1,14 / 2,04 / 1,30 |
| Tanpa index baru | 1,10 / 1,53 / 1,18 | 1,10 / 1,56 / 1,18 |

Selisih terukur: ±0,03 ms (median) dan ±0,1 ms (rata-rata) per transaksi — kecil, tetapi p95 sedikit lebih tinggi dengan index. Keterbatasan: `fsync=off` mengecilkan biaya WAL index tambahan; tanpa beban tulis bersamaan; mesin lokal, bukan Supabase.
