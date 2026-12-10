# Subfase 1.4.1 — Audit sumber data & rancangan arsitektur (Activity-Based Market Discovery)

Status: USULAN. Belum ada kode/migrasi yang diubah. Menunggu evaluasi sebelum 1.4.2.

## 1. Hasil audit data yang sudah ada

| Sumber | Isi | Layak untuk metrik? |
|---|---|---|
| `rift_trades` | Hanya fill yang berhasil (`status='filled'`); kegagalan melempar exception → rollback, tidak ada baris. `idempotency_key` UNIQUE(account_id, key) → tidak ada duplikat. `created_at default now()` (waktu DB). Kolom: token_no, side, gross_usdc, fee/tax, account_id | **Ya** — sumber tunggal TXs, Volume, Trending |
| `rift_ledger_entries` | Mutasi saldo (append-only) | Tidak perlu (turunan trade; tidak ada info token langsung) |
| `rift_positions` | Posisi per akun | Tidak (state, bukan event; tidak ber-jendela waktu) |
| Event pencarian | **Tidak ada** | Perlu tabel baru |
| `tokenStats()` di `js/market.js` | `views/volUsd/txs/buys/sells/holders` hash deterministik **kosmetik**; bukan aktivitas | Harus berhenti dipakai untuk Hot/Trending/Vol/TXs |
| `tickVolume` (chart) | Volume candle sintetis | Di luar 1.4 (Fase 3) |

Pembatasan RLS: klien hanya bisa membaca trade miliknya sendiri → agregat lintas-akun wajib lewat RPC `SECURITY DEFINER` yang hanya mengembalikan agregat (tanpa `account_id`).

Konsekuensi: **tidak perlu tabel event transaksi baru**. Hanya satu tabel baru (pencarian).

## 2. Perubahan database (satu migrasi lokal, TIDAK diterapkan ke live)

`20261210000400_rift_market_activity.sql`:

1. Index pada `rift_trades`:
   - `(token_no, created_at desc) include (account_id, side, gross_usdc)`
   - `(created_at desc) include (token_no, account_id, gross_usdc)`
2. Tabel `rift_search_events(id, account_id, token_no, bucket timestamptz, created_at)`
   - RLS aktif, tanpa grant ke klien; tulis hanya lewat RPC. Tidak menyimpan teks query.
   - UNIQUE(account_id, token_no, bucket) dengan bucket = `date_bin('10 minutes', now())` → pencarian berulang pada token yang sama dalam 10 menit dihitung 1.
   - Index `(token_no, created_at desc)` dan `(created_at desc)`.
   - Retensi 7 hari, dibersihkan oportunistik di dalam RPC.
3. Config di `rift_config`: `trend_account_cap_usdc` (usulan 500), `trend_min_traders` (usulan 2), `search_rate_limit_per_min` (usulan 20), `search_retention_days` (7).
4. Fungsi private `rift_private.market_activity(p_now, p_window, …)` dengan `p_now` eksplisit agar tes deterministik; RPC publik memanggilnya dengan `rift_private.now_epoch()`.

## 3. RPC (semua `SECURITY DEFINER`, `set search_path=''`, wajib login)

| RPC | Fungsi |
|---|---|
| `rift_record_search(p_token_no)` | Catat 1 event pencarian (token harus valid; dedupe bucket; rate limit per akun; mengembalikan `{recorded:boolean}`) — tidak menyentuh saldo/ledger/posisi |
| `rift_market_activity(p_window, p_token_nos[])` | Metrik per token: `txs, volume_usdc, buy_usdc, sell_usdc, traders, searches` |
| `rift_market_trending(p_window, p_limit)` | Peringkat Trending |
| `rift_market_hot_searches(p_window, p_limit)` | Peringkat Hot Searches (distinct searcher) |

Semua RPC baca-saja kecuali `rift_record_search`, yang hanya menulis ke `rift_search_events` milik `auth.uid()`. Daftar di `tests/db/security.test.mjs` dan regex gateway `tests/support/gateway.mjs` ikut diperbarui.

## 4. Sumber tiap metrik

| Metrik | Definisi | Sumber |
|---|---|---|
| TXs | `count(*)` trade filled dalam jendela | `rift_trades` |
| Volume | `sum(gross_usdc)` trade filled dalam jendela (+ split buy/sell) | `rift_trades` |
| Traders | `count(distinct account_id)` | `rift_trades` |
| Hot Searches | `count(distinct account_id)` yang memilih token dari hasil pencarian dalam jendela (bukan ketukan keyboard) | `rift_search_events` |
| Trending | Peringkat volume per-akun-dibatasi (`least(sum per akun, cap)`), hanya token dengan traders ≥ `trend_min_traders`; tie-break `token_no` | `rift_trades` |

Catatan: `gross_usdc` pada buy = USDC dibayar; pada sell = nilai setelah pajak token sebelum fee (dari skema yang ada). Definisi ini dicantumkan di UI/doc agar konsisten.

## 5. Jendela waktu

Himpunan tertutup: `1m, 5m, 1h, 6h, 24h`, rolling `(now − w, now]` memakai waktu server (`now_epoch()`/`now()`), sama dengan opsi Age di prefs. Tidak ada metrik kumulatif seumur hidup yang dicampur; bila perlu "all-time" akan diberi label dan RPC tersendiri. Parameter window di luar daftar → error `invalid_window`.

## 6. Analisis anti-manipulasi

- Isolasi akun (req. 8): agregat tidak mengubah/membaca saldo, ledger, atau posisi akun lain; RPC pencarian hanya menulis baris milik `auth.uid()`; tidak ada `account_id` di output.
- Duplikat/repeat (req. 9): trade — idempotency key + rate limit yang sudah ada; pencarian — UNIQUE bucket + rate limit; refresh UI tidak mencatat event (hanya pemilihan eksplisit hasil).
- Wash trading: setiap trade memotong fee 1% + token tax + price impact (biaya nyata). Trending memakai cap per-akun dan minimum traders. **Risiko sisa:** banyak akun Sybil tetap bisa mendorong Trending; Volume/TXs mentah tetap ditampilkan jujur. Dapat diperketat nanti (misal minimum umur akun).
- Pencarian: satu akun maksimal 1 suara/token/10 menit.
- Privasi: tidak menyimpan teks pencarian; agregat tanpa identitas.
- Tidak ada `Math.random`; urutan deterministik dengan tie-break.

## 7. Event vs hitung langsung — performa

Opsi A (dipilih): hitung langsung dari `rift_trades` + index. Satu sumber kebenaran, tak ada risiko drift/double-count. Biaya: scan baris dalam jendela via index; wajar sampai kira-kira 1e5–1e6 trade per 24 jam per panggilan (puluhan ms). Klien polling ≥ 15 dtk + refresh setelah trade sendiri; dapat di-cache singkat per jendela.
Opsi B: tabel event/rollup per menit per token (`rift_trade_minute`). Bacaan O(token×menit) cepat, tetapi butuh trigger/job, rawan drift & idempotensi tambahan. Direkomendasikan hanya jika volume melewati ambang di atas; migrasi ke B nanti tidak mengubah kontrak RPC.
Pencarian: tabel event kecil (retensi 7 hari, dedupe), jadi pertumbuhan terbatas.

## 8. Dampak UI (1.4.4)

- Tab Hot: dari `rift_market_hot_searches`; Trending: dari `rift_market_trending`.
- Kolom/filter/sort Vol & TXs memakai `rift_market_activity` per jendela terpilih; `views` kosmetik dihapus dari jalur ini.
- Tanpa aktivitas → empty state ("Belum ada aktivitas dalam 1h"), bukan angka palsu.
- Pencarian dicatat saat pengguna membuka token dari hasil pencarian.
- Mode `local`/error: bila RPC belum ada (HTTP 404/PGRST202), tampilkan empty state/“tidak tersedia”, **tanpa** menghitung lokal palsu.

## 9. Pertanyaan keputusan untuk Anda

1. Jendela untuk kolom Vol/TXs: mengikuti chip Age di Discover; Trenches tetap 1h — setuju?
2. Nilai awal `trend_account_cap_usdc`=500 dan `trend_min_traders`=2 — setuju (konfigurable)?
3. Tampilkan volume mentah, sedangkan peringkat memakai volume ter-cap — setuju?
4. Definisi event pencarian = memilih token dari hasil pencarian, dedupe 10 menit, tanpa menyimpan teks — setuju?
5. Retensi event pencarian 7 hari — setuju?
6. Filter/sort `vol`/`txs` dari 1.3 dipindah ke data aktivitas (nilai 0 bila tidak ada aktivitas) — setuju?
7. Holders/Buys/Sells kosmetik tetap sampai Fase 2 (bukan bagian 1.4)?
