import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, createTestDb, signUp, ensure, state, buy, q1, liveToken, asUser, expectError, uuid } from './helpers.mjs';
import { checkInvariants, assertInvariants } from './invariants.mjs';

let db, pool;
before(async () => { if (!SKIP) { db = await createTestDb('accounts'); pool = db.pool; } });
after(async () => { if (db) { assertInvariants(assert, await checkInvariants(pool)); await db.drop(); } });

const welcomeRows = (uid) => q1(pool, `select count(*)::int n, coalesce(sum(l.amount),0) total
  from rift_ledger_entries l join rift_accounts a on a.id = l.account_id
  where a.user_id = $1 and l.entry_type = 'welcome_bonus'`, [uid]);

test('pengguna baru otomatis menerima tepat 1.000 USDC (tersimpan di DB + ledger)', { skip: SKIP }, async () => {
  const uid = await signUp(pool);
  const s = await state(pool, uid);
  assert.equal(Number(s.balance.available), 1000);
  assert.equal(s.balance.asset, 'USDC');
  assert.ok(s.account.initialized_at);
  const w = await welcomeRows(uid);
  assert.equal(w.n, 1);
  assert.equal(Number(w.total), 1000);
  const row = await q1(pool, 'select available from rift_balances b join rift_accounts a on a.id=b.account_id where a.user_id=$1', [uid]);
  assert.equal(Number(row.available), 1000);
});

test('inisialisasi berulang (ensure_account) tidak menambah dana', { skip: SKIP }, async () => {
  const uid = await signUp(pool);
  for (let i = 0; i < 5; i++) await ensure(pool, uid);
  assert.equal(Number((await state(pool, uid)).balance.available), 1000);
  assert.equal((await welcomeRows(uid)).n, 1);
});

test('refresh / login ulang / perangkat lain membaca saldo yang sama, tanpa tambahan', { skip: SKIP }, async () => {
  const uid = await signUp(pool);
  const reads = await Promise.all(Array.from({ length: 8 }, () => state(pool, uid)));
  for (const s of reads) assert.equal(Number(s.balance.available), 1000);
  assert.equal((await welcomeRows(uid)).n, 1);
});

test('inisialisasi bersamaan (30 paralel) hanya memberi satu saldo awal', { skip: SKIP }, async () => {
  // Pengguna dibuat TANPA trigger (seperti pengguna lama sebelum RIFT) agar akun belum ada.
  const c = await pool.connect();
  await c.query('set session_replication_role = replica');
  const { rows } = await c.query("insert into auth.users (email) values ('conc@t.io') returning id");
  await c.query('set session_replication_role = origin');
  c.release();
  const uid = rows[0].id;
  assert.equal((await q1(pool, 'select count(*)::int n from rift_accounts where user_id=$1', [uid])).n, 0);

  const results = await Promise.allSettled(Array.from({ length: 30 }, () => pool.query('select rift_private.init_account($1)', [uid])));
  assert.equal(results.filter((r) => r.status === 'rejected').length, 0, 'tidak boleh ada error');
  assert.equal((await q1(pool, 'select count(*)::int n from rift_accounts where user_id=$1', [uid])).n, 1);
  const w = await welcomeRows(uid);
  assert.equal(w.n, 1);
  assert.equal(Number(w.total), 1000);
  assert.equal(Number((await state(pool, uid)).balance.available), 1000);
});

test('ensure_account untuk pengguna lama (tanpa akun) memberi 1.000 sekali saja, bersamaan pun', { skip: SKIP }, async () => {
  const c = await pool.connect();
  await c.query('set session_replication_role = replica');
  const { rows } = await c.query("insert into auth.users (email) values ('legacy@t.io') returning id");
  await c.query('set session_replication_role = origin');
  c.release();
  const uid = rows[0].id;
  const rs = await Promise.all(Array.from({ length: 15 }, () => ensure(pool, uid)));
  for (const s of rs) assert.equal(Number(s.balance.available), 1000);
  assert.equal((await welcomeRows(uid)).n, 1);
});

test('akun yang sudah ada tidak di-reset dan tidak diberi bonus lagi', { skip: SKIP }, async () => {
  const uid = await signUp(pool);
  const n = await liveToken(pool);
  await buy(pool, uid, n, 400, 'acct-reset-buy-1');
  const before = await state(pool, uid);
  assert.equal(Number(before.balance.available), 600);
  await ensure(pool, uid);
  await ensure(pool, uid);
  const afterState = await state(pool, uid);
  assert.equal(Number(afterState.balance.available), 600);
  assert.equal(afterState.positions.length, 1);
  assert.equal((await welcomeRows(uid)).n, 1);
});

test('bonus kedua ditolak oleh constraint database, bahkan dengan idempotency key lain', { skip: SKIP }, async () => {
  const uid = await signUp(pool);
  const acct = (await q1(pool, 'select id from rift_accounts where user_id=$1', [uid])).id;
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('update rift_balances set available = available + 1000 where account_id=$1', [acct]);
    await assert.rejects(
      c.query("insert into rift_ledger_entries (account_id,asset,entry_type,amount,balance_after,idempotency_key) values ($1,'USDC','welcome_bonus',1000,2000,'another-key-xyz')", [acct]),
      /rift_ledger_one_welcome_idx|duplicate key/);
  } finally { await c.query('rollback'); c.release(); }
  assert.equal(Number((await state(pool, uid)).balance.available), 1000);
});

test('inisialisasi yang gagal di tengah tidak meninggalkan akun/saldo/ledger parsial', { skip: SKIP }, async () => {
  const before = await q1(pool, `select (select count(*)::int from rift_accounts) a, (select count(*)::int from rift_balances) b,
                                         (select count(*)::int from rift_ledger_entries) l, (select count(*)::int from auth.users) u`);
  await pool.query("update rift_config set value = 0 where key = 'starting_balance_usdc'"); // memicu CHECK amount <> 0
  try {
    await assert.rejects(pool.query("insert into auth.users (email) values ('fail@t.io')"), /amount|check/i);
  } finally {
    await pool.query("update rift_config set value = 1000 where key = 'starting_balance_usdc'");
  }
  const afterRow = await q1(pool, `select (select count(*)::int from rift_accounts) a, (select count(*)::int from rift_balances) b,
                                          (select count(*)::int from rift_ledger_entries) l, (select count(*)::int from auth.users) u`);
  assert.deepEqual(afterRow, before);
});

test('tanpa autentikasi: ensure_account / get_state ditolak', { skip: SKIP }, async () => {
  await expectError(asUser(pool, null, (c) => c.query('select public.rift_ensure_account()')), 'not_authenticated');
  await expectError(asUser(pool, null, (c) => c.query('select public.rift_get_state()')), 'not_authenticated');
});

test('state untuk pengguna tak dikenal -> account_not_found, tidak membuat akun', { skip: SKIP }, async () => {
  const ghost = uuid();
  await expectError(state(pool, ghost), 'account_not_found');
  assert.equal((await q1(pool, 'select count(*)::int n from rift_accounts where user_id=$1', [ghost])).n, 0);
});

test('menghapus pengguna menghapus akun + saldo + ledger (cascade) tanpa melanggar invarian', { skip: SKIP }, async () => {
  const uid = await signUp(pool);
  const n = await liveToken(pool);
  await buy(pool, uid, n, 50, 'cascade-buy-001');
  await pool.query('delete from auth.users where id=$1', [uid]);
  assert.equal((await q1(pool, 'select count(*)::int n from rift_accounts where user_id=$1', [uid])).n, 0);
});
