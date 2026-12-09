import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, asUser, q1, expectError, state, buy, liveToken } from './helpers.mjs';
import { checkInvariants, assertInvariants } from './invariants.mjs';

let db, pool, N;
before(async () => { if (!SKIP) { db = await createTestDb('watch'); pool = db.pool; N = await liveToken(pool, 5); } });
after(async () => { if (db) { assertInvariants(assert, await checkInvariants(pool)); await db.drop(); } });

const call = (uid, sql, params = []) => asUser(pool, uid, async (c) => (await c.query(sql, params)).rows[0].r);
const get = (u) => call(u, 'select public.rift_watch_get() r');
const mk = (u, name) => call(u, 'select public.rift_watch_create_group($1) r', [name]);
const setItem = (u, tok, gids, remark = '') => call(u, 'select public.rift_watch_set_item($1::bigint,$2::uuid[],$3) r', [tok, gids, remark]);
const imp = (u, data) => call(u, 'select public.rift_watch_import($1::jsonb) r', [JSON.stringify(data)]);
const def = (s) => s.groups.find((g) => g.is_default);
const byName = (s, n) => s.groups.find((g) => g.name === n);

test('baca pertama membuat tepat satu grup Default; berulang tidak menggandakan', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  const s = await get(u); await get(u);
  assert.equal(s.groups.length, 1); assert.equal(s.groups[0].name, 'Default'); assert.equal(s.groups[0].is_default, true);
  assert.equal((await get(u)).groups.length, 1); assert.deepEqual(s.items, []);
});

test('tambah ke grup, remark tersimpan dan persisten (sesi baru membaca hal yang sama)', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  const g = byName(await mk(u, 'Favorit'), 'Favorit'); const d = def(await get(u));
  const s = await setItem(u, N, [d.id, g.id], 'tunggu koreksi');
  assert.equal(s.items.length, 2);
  assert.ok(s.items.every((i) => i.remark === 'tunggu koreksi' && Number(i.token_no) === N));
  assert.deepEqual((await get(u)).items.map((i) => i.group_id).sort(), [d.id, g.id].sort());
});

test('set_item menetapkan keanggotaan persis: grup yang tidak dipilih dihapus; kosong = hapus semua', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  const g = byName(await mk(u, 'A'), 'A'); const d = def(await get(u));
  await setItem(u, N, [d.id, g.id]);
  assert.equal((await setItem(u, N, [g.id])).items.length, 1);
  assert.equal((await setItem(u, N, [])).items.length, 0);
});

test('nama grup: duplikat (tanpa peduli huruf), kosong, panjang, kontrol, batas jumlah', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await mk(u, 'Alpha');
  await expectError(mk(u, 'alpha'), 'group_exists');
  await expectError(mk(u, 'DEFAULT'), 'group_exists');
  await expectError(mk(u, '   '), 'invalid_group_name');
  await expectError(mk(u, 'x'.repeat(31)), 'invalid_group_name');
  await expectError(mk(u, 'a\nb'), 'invalid_group_name');
  for (let i = 0; i < 18; i++) await mk(u, 'g' + i); // 1 default + Alpha + 18 = 20
  await expectError(mk(u, 'overflow'), 'group_limit');
});

test('rename & delete: Default tidak boleh diubah/dihapus; hapus grup menghapus itemnya saja', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  const g = byName(await mk(u, 'Tmp'), 'Tmp'); const d = def(await get(u));
  await setItem(u, N, [d.id, g.id]);
  await expectError(call(u, 'select public.rift_watch_rename_group($1, $2) r', [d.id, 'X']), 'default_group');
  await expectError(call(u, 'select public.rift_watch_delete_group($1) r', [d.id]), 'default_group');
  const r = await call(u, 'select public.rift_watch_rename_group($1, $2) r', [g.id, 'Baru']);
  assert.ok(byName(r, 'Baru'));
  const s = await call(u, 'select public.rift_watch_delete_group($1) r', [g.id]);
  assert.equal(s.groups.length, 1); assert.deepEqual(s.items.map((i) => i.group_id), [d.id]);
});

test('kepemilikan: tidak bisa memakai/mengubah/menghapus grup akun lain; data terisolasi', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool);
  const ga = byName(await mk(a, 'Rahasia'), 'Rahasia');
  await setItem(a, N, [ga.id], 'milik A');
  await get(b);
  await expectError(setItem(b, N, [ga.id]), 'invalid_group');
  await expectError(call(b, 'select public.rift_watch_rename_group($1,$2) r', [ga.id, 'Hack']), 'group_not_found');
  await expectError(call(b, 'select public.rift_watch_delete_group($1) r', [ga.id]), 'group_not_found');
  const sb = await get(b);
  assert.equal(sb.groups.length, 1); assert.equal(sb.items.length, 0);
  const sa = await get(a); assert.equal(byName(sa, 'Rahasia').id, ga.id); assert.equal(sa.items[0].remark, 'milik A');
});

test('RLS & grants: select hanya milik sendiri; tulis langsung ditolak; anon tidak bisa memanggil RPC', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool);
  await mk(a, 'X'); await get(b);
  const n = await asUser(pool, b, async (c) => (await c.query('select count(*)::int n from public.rift_watch_groups')).rows[0].n);
  assert.equal(n, 1);
  await assert.rejects(asUser(pool, b, (c) => c.query(`insert into public.rift_watch_groups(account_id,name) select id,'z' from public.rift_accounts`)));
  await assert.rejects(asUser(pool, b, (c) => c.query(`update public.rift_watch_items set remark='x'`)));
  await assert.rejects(asUser(pool, b, (c) => c.query(`delete from public.rift_watch_groups`)));
  await assert.rejects(pool.query('begin; set local role anon; select public.rift_watch_get()').finally(() => pool.query('rollback')));
  await assert.rejects(asUser(pool, null, (c) => c.query('select public.rift_watch_get()')), /not_authenticated/);
});

test('FK komposit: item tidak bisa menunjuk grup akun lain walau lewat SQL langsung (superuser)', { skip: SKIP }, async () => {
  const a = await signUp(pool), b = await signUp(pool);
  const ga = def(await get(a)); await get(b);
  const accB = (await q1(pool, 'select a.id from public.rift_accounts a where a.user_id=$1', [b])).id;
  await assert.rejects(pool.query('insert into public.rift_watch_items(group_id,account_id,token_no) values ($1,$2,1)', [ga.id, accB]), /foreign key/);
});

test('validasi: token belum lahir/negatif, remark terlalu panjang/kontrol, grup tidak dikenal, batas item', { skip: SKIP }, async () => {
  const u = await signUp(pool); const d = def(await get(u));
  await expectError(setItem(u, 99999999, [d.id]), 'invalid_token');
  await expectError(setItem(u, -1, [d.id]), 'invalid_token');
  await expectError(setItem(u, N, [d.id], 'x'.repeat(101)), 'invalid_remark');
  await expectError(setItem(u, N, [d.id], 'a\tb'), 'invalid_remark');
  await expectError(setItem(u, N, ['00000000-0000-0000-0000-000000000000']), 'invalid_group');
  await expectError(call(u, 'select public.rift_watch_set_item($1::bigint, null, $2) r', [N, '']), 'invalid_group');
  assert.equal((await get(u)).items.length, 0);
  await pool.query(`update public.rift_config set value=3 where key='watch_max_items'`);
  try {
    for (let i = 0; i < 3; i++) await setItem(u, N - i, [d.id]);
    await expectError(setItem(u, N - 3, [d.id]), 'watch_limit');
    assert.equal((await setItem(u, N, [d.id], 'ubah remark')).items.length, 3); // update tidak menambah jumlah
  } finally { await pool.query(`update public.rift_config set value=500 where key='watch_max_items'`); }
});

test('konkurensi: banyak set_item paralel pada akun yang sama konsisten (tanpa duplikat/kehilangan)', { skip: SKIP }, async () => {
  const u = await signUp(pool); const d = def(await get(u));
  await Promise.all(Array.from({ length: 12 }, (_, i) => setItem(u, N - (i % 6), [d.id], 'r' + i)));
  const s = await get(u);
  assert.equal(s.items.length, 6);
  assert.equal(new Set(s.items.map((i) => i.token_no)).size, 6);
});

test('import eksplisit: hanya menambah, tidak menimpa remark server yang terisi, tidak menghapus apa pun', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  const d = def(await get(u)); const g = byName(await mk(u, 'Server'), 'Server');
  await setItem(u, N, [d.id, g.id], 'remark server');
  await setItem(u, N - 1, [g.id], '');
  const before = await get(u);
  const r = await imp(u, { groups: [
    { name: 'default', items: [{ token_no: N, remark: 'remark lokal' }, { token_no: N - 2, remark: 'lokal baru' }] },
    { name: 'server', items: [{ token_no: N - 1, remark: 'isi dari lokal' }] },
    { name: 'Hanya Lokal', items: [{ token_no: N - 3 }, { token_no: 99999999 }, { token_no: -5 }] },
  ] });
  const s = r.state;
  const it = (gid, tok) => s.items.find((i) => i.group_id === gid && Number(i.token_no) === tok);
  assert.equal(it(d.id, N).remark, 'remark server');          // tidak ditimpa
  assert.equal(it(d.id, N - 2).remark, 'lokal baru');          // ditambah
  assert.equal(it(g.id, N - 1).remark, 'isi dari lokal');      // remark kosong boleh diisi
  assert.ok(byName(s, 'Hanya Lokal'));
  for (const i of before.items) assert.ok(it(i.group_id, Number(i.token_no)), 'item server hilang');
  assert.equal(r.skipped >= 2, true);
  // idempoten: impor ulang tidak mengubah apa pun
  const again = await imp(u, { groups: [{ name: 'Default', items: [{ token_no: N - 2, remark: 'lain' }] }] });
  assert.equal(again.state.items.length, s.items.length);
  assert.equal(again.state.items.find((i) => Number(i.token_no) === N - 2 && i.group_id === d.id).remark, 'lokal baru');
});

test('import: payload tidak valid ditolak', { skip: SKIP }, async () => {
  const u = await signUp(pool);
  await expectError(call(u, `select public.rift_watch_import('[]'::jsonb) r`), 'invalid_import');
  await expectError(call(u, `select public.rift_watch_import('{"groups":5}'::jsonb) r`), 'invalid_import');
  await expectError(imp(u, { groups: Array.from({ length: 21 }, (_, i) => ({ name: 'g' + i, items: [] })) }), 'invalid_import');
});

test('watchlist tidak memengaruhi saldo/ledger/trading', { skip: SKIP }, async () => {
  const u = await signUp(pool); const d = def(await get(u));
  await setItem(u, N, [d.id], 'x');
  assert.equal(Number((await state(pool, u)).balance.available), 1000);
  await buy(pool, u, N, 100, 'watch-buy-0000001');
  const before = Number((await state(pool, u)).balance.available);
  await setItem(u, N, []);
  assert.equal(Number((await state(pool, u)).balance.available), before);
});
