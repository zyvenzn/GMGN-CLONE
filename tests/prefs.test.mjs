import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sanitizeNs, nsOk, filterOk, DEFAULTS, emptyFilter, AGES, SORTS } from '../js/prefs-spec.js';

test('sanitizeNs: hanya field valid yang bertahan; data rusak/lama tidak merusak tampilan', () => {
  assert.deepEqual(sanitizeNs('discover', { age: '5m', sort: 'evil', dir: 'asc', zzz: 1, filter: { ranges: { mc: { min: 5, max: 1 } } } }), { age: '5m', dir: 'asc' });
  assert.deepEqual(sanitizeNs('discover', null), {}); assert.deepEqual(sanitizeNs('discover', [1]), {});
  assert.deepEqual(sanitizeNs('trenches', { filter: { flags: ['rug'] }, sort: 'vol' }), { filter: { flags: ['rug'] } });
  assert.deepEqual(sanitizeNs('lain', { a: 1 }), {});
});
test('validator: NaN/Infinity/negatif/min>max/tipe salah ditolak; batas persentase', () => {
  const r = (x) => filterOk({ ranges: x });
  assert.equal(r({ mc: { min: NaN } }), false); assert.equal(r({ mc: { max: Infinity } }), false); assert.equal(r({ mc: { min: -1 } }), false);
  assert.equal(r({ mc: { min: 5, max: 4 } }), false); assert.equal(r({ bundler: { max: 100.1 } }), false); assert.equal(r({ bundler: { max: 100 } }), true);
  assert.equal(r({ mc: { min: null, max: 5 } }), true); assert.equal(r({ unknown: {} }), false);
});
test('default valid dan lengkap', () => { const d = DEFAULTS(); assert.ok(nsOk('discover', d.discover)); assert.ok(nsOk('trenches', d.trenches)); assert.deepEqual(d.trenches.filter, emptyFilter()); assert.ok(AGES.includes(d.discover.age)); assert.ok(SORTS.some(([k]) => k === d.discover.sort)); });
test('sumber data urut/saring/umur: tanpa Math.random dan umur memakai jam server (nowSec), bukan Date.now langsung', () => {
  for (const f of ['prefs.js', 'prefs-spec.js', 'watchlist.js']) assert.ok(!/Math\.random/.test(readFileSync(new URL('../js/' + f, import.meta.url), 'utf8')), f);
  const core = readFileSync(new URL('../js/core.js', import.meta.url), 'utf8');
  assert.match(core, /export const ageSec = \(t\) => nowSec\(\) - t\.created \/ 1000;/);
  assert.match(core, /export const nowSec = \(\) => Date\.now\(\) \/ 1000 \+ M\.offset;/);
  const feed = readFileSync(new URL('../js/pages/feed.js', import.meta.url), 'utf8');
  const block = feed.slice(feed.indexOf('const SORT_VAL'), feed.indexOf('export function filterSheet'));
  assert.ok(!/Math\.random|Date\.now/.test(block), 'arrangeWatch tidak boleh memakai acak/jam lokal');
});
