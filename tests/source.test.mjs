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
