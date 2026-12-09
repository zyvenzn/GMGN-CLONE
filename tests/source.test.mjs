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
