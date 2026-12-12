// Regresi statis: nama lama bernuansa SOL tidak boleh kembali ke kode frontend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', 'js');
const files = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
const src = files(root).map((f) => [path.relative(root, f), readFileSync(f, 'utf8')]);

test('tidak ada S.sol / sol() / M.solUsd / *Sol di frontend', () => {
  const bad = /\bS\.sol\b|\bsol\(|\bM\.solUsd\b|\b(equity|pnl|totalPnl|posValue)Sol\b|\.sol\b/;
  for (const [f, s] of src) assert.ok(!bad.test(s), `referensi lama di ${f}: ${(s.match(bad) || [])[0]}`);
});

test('satu-satunya penyebutan "sol" sebagai kunci adalah daftar VOLATILE (pembersih data lama)', () => {
  for (const [f, s] of src) {
    for (const line of s.split('\n')) if (/['"]sol['"]/.test(line)) assert.ok(f === 'core.js' && /VOLATILE/.test(line), `${f}: ${line.slice(0, 80)}`);
  }
});

test('metrik aktivitas tidak kosmetik: tanpa tokenStats/volUsd/views dan tanpa Math.random di activity.js', () => {
  for (const [f, s] of src) {
    assert.ok(!/tokenStats|\bvolUsd\b|\.views\b|\bbuyUsd\b.*\bt\./.test(s), `${f}: metrik kosmetik masih dipakai`);
    if (f === 'activity.js') assert.ok(!/Math\.random/.test(s), 'activity.js memakai Math.random');
  }
  const feed = src.find(([f]) => f === 'pages/feed.js')[1];
  assert.ok(/rift_market_/.test(readFileSync(path.join(root, 'activity.js'), 'utf8')));
  assert.ok(/recordSearch/.test(feed) && !/addEventListener\('input'[^]{0,400}recordSearch/.test(feed), 'pencarian tidak boleh dicatat saat input berubah');
});

test('halaman token & feed tidak memakai data aktivitas/pemegang/trader sintetis', () => {
  const tk = src.find(([f]) => f === 'pages/token.js')[1];
  assert.ok(!/fakeHolders|fakeTrades|fakeTraders|Math\.random/.test(tk), 'token.js memakai data sintetis');
  assert.ok(!/\bt\.(pct10|devPct|sniper|bundler|phish|kol|dev|insider|fresh)\b/.test(tk), 'token.js menampilkan atribut sintetis');
  assert.ok(!/\bt\.(platform|social)\b/.test(tk), 'token.js menampilkan platform/sosial sintetis');
  const fd = src.find(([f]) => f === 'pages/feed.js')[1];
  assert.ok(!/\bt\.(platform|social)\b/.test(fd), 'feed.js memakai platform/sosial sintetis untuk tampilan/filter');
  const ac = src.find(([f]) => f === 'activity.js')[1];
  for (const fn of ['rift_token_holders', 'rift_token_traders', 'rift_token_trades']) assert.ok(ac.includes(fn), fn + ' dipakai sebagai sumber tab token');
  const feed = src.find(([f]) => f === 'pages/feed.js')[1];
  assert.ok(!/t\.(pct10|devPct|sniper|bundler|kol)\b/.test(feed.replace(/const valOf[^\n]*\n/, '')), 'feed.js menampilkan atribut sintetis');
});
