// Helper tes database: membuat DB sementara, menerapkan shim + migrasi, dan memanggil RPC
// persis seperti PostgREST (role `authenticated` + klaim JWT di-set per transaksi).
//
// Jalankan dengan:  RIFT_TEST_PG_URL=postgres://postgres@127.0.0.1:54329/postgres npm run test:db
import pg from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
export const ADMIN_URL = process.env.RIFT_TEST_PG_URL || '';
export const hasPg = Boolean(ADMIN_URL);
export const SKIP = hasPg ? false : 'RIFT_TEST_PG_URL belum di-set (butuh PostgreSQL)';

// Terapkan migrasi berurutan; `after` (nama berkas) = hanya yang SETELAH berkas itu; `through` = hanya sampai & termasuk berkas itu.
export async function applyMigrations(pool, { after, through } = {}) {
  const dir = path.join(root, 'supabase/migrations');
  const files = readdirSync(dir).filter((x) => x.endsWith('.sql')).sort().filter((f) => (!after || f > after) && (!through || f <= through));
  for (const f of files) await pool.query(readFileSync(path.join(dir, f), 'utf8'));
  return files;
}

export async function createTestDb(name, opts = {}) {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  const db = `rift_t_${name}_${process.pid}`;
  await admin.query(`drop database if exists ${db} with (force)`);
  await admin.query(`create database ${db}`);
  await admin.end();
  const url = new URL(ADMIN_URL);
  url.pathname = '/' + db;
  const pool = new pg.Pool({ connectionString: url.toString(), max: 35 });
  pool.on('error', () => {}); // koneksi idle yang diputus saat DB di-drop bukan kegagalan tes
  await pool.query(readFileSync(path.join(root, 'tests/db/auth-shim.sql'), 'utf8'));
  await applyMigrations(pool, { through: opts.through });
  return {
    pool,
    async drop() {
      await pool.end();
      const a = new pg.Client({ connectionString: ADMIN_URL });
      await a.connect();
      await a.query(`drop database if exists ${db} with (force)`);
      await a.end();
    },
  };
}

// Pendaftaran pengguna baru (trigger menyiapkan akun + 1.000 USDC).
export async function signUp(pool, email) {
  const r = await pool.query('insert into auth.users (email) values ($1) returning id', [email || `u${Math.random().toString(36).slice(2)}@t.io`]);
  return r.rows[0].id;
}

// Satu "request" seperti PostgREST: transaksi, role authenticated, klaim sub di-set.
export async function asUser(pool, uid, fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('set local role authenticated');
    if (uid) await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    try { await c.query('rollback'); } catch { /* ignore */ }
    throw e;
  } finally {
    c.release();
  }
}

export const buy = (pool, uid, token, usdc, key, expMc = null, slip = 3000) =>
  asUser(pool, uid, async (c) => (await c.query('select public.rift_buy($1::bigint,$2::numeric,$3::text,$4::numeric,$5::integer) as r', [token, usdc, key, expMc, slip])).rows[0].r);

export const sell = (pool, uid, token, { qty = null, pct = null }, key, expMc = null, slip = 3000) =>
  asUser(pool, uid, async (c) => (await c.query('select public.rift_sell($1::bigint,$2::numeric,$3::numeric,$4::text,$5::numeric,$6::integer) as r', [token, qty, pct, key, expMc, slip])).rows[0].r);

export const state = (pool, uid) => asUser(pool, uid, async (c) => (await c.query('select public.rift_get_state() as r')).rows[0].r);
export const ensure = (pool, uid) => asUser(pool, uid, async (c) => (await c.query('select public.rift_ensure_account() as r')).rows[0].r);

export const q1 = async (pool, sql, params = []) => (await pool.query(sql, params)).rows[0];

// Token yang sudah lahir ~5 token lalu (harga stabil, tidak sedang rug).
export async function liveToken(pool, back = 5) {
  const r = await q1(pool, 'select rift_private.latest_token_no(rift_private.now_epoch()) - $1::int as n', [back]);
  return Number(r.n);
}

// Bekukan / lepaskan jam pasar (HANYA di DB tes; produksi memakai jam server).
export async function setClock(pool, epochOrNull) {
  const body = epochOrNull == null
    ? 'select extract(epoch from clock_timestamp())::double precision'
    : `select ${Number(epochOrNull)}::double precision`;
  await pool.query(`create or replace function rift_private.now_epoch() returns double precision language sql volatile as $$ ${body} $$`);
}

export async function expectError(promise, code) {
  let err = null;
  try { await promise; } catch (e) { err = e; }
  if (!err) throw new Error(`Seharusnya gagal dengan "${code}" tetapi berhasil`);
  if (!String(err.message).includes(code)) throw new Error(`Error "${err.message}" tidak mengandung "${code}"`);
  return err;
}

export const uuid = () => crypto.randomUUID();
