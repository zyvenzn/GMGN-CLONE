// Gateway TES: meniru kontrak HTTP Supabase (GoTrue + PostgREST) di atas PostgreSQL lokal agar frontend
// bisa diuji end-to-end tanpa proyek Supabase. BUKAN untuk produksi. Token = penanda opaque in-memory.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asUser } from '../db/helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const TRADE_COLS = new Set(['id', 'token_no', 'side', 'qty', 'exec_price', 'mc_at_exec', 'gross_usdc', 'fee_usdc', 'net_usdc', 'realized_pnl', 'created_at']);

export function startGateway(pool) {
  const access = new Map(), refresh = new Map(); // token -> {uid, email}
  const mint = (uid, email) => {
    const a = 'acc_' + crypto.randomUUID(), r = 'ref_' + crypto.randomUUID();
    access.set(a, { uid, email }); refresh.set(r, { uid, email });
    return { access_token: a, refresh_token: r, expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, email } };
  };
  const stats = { rpc: {}, expireNext: false, hideRpc: new Set(), failRpc: new Set() }; // hideRpc: seperti PostgREST saat fungsi belum ada (PGRST202); failRpc: 503 sementara
  const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const body = (req) => new Promise((ok) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { try { ok(d ? JSON.parse(d) : {}); } catch { ok({}); } }); });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (url.pathname === '/auth/v1/signup') {
        const b = await body(req);
        if (!b.email || String(b.password || '').length < 8) return json(res, 422, { msg: 'invalid signup' });
        const r = await pool.query('insert into auth.users (email) values ($1) returning id', [b.email]).catch(() => null);
        if (!r) return json(res, 422, { msg: 'User already registered' });
        (stats.pw ||= new Map()).set(b.email, b.password);
        return json(res, 200, mint(r.rows[0].id, b.email));
      }
      if (url.pathname === '/auth/v1/token') {
        const b = await body(req); const g = url.searchParams.get('grant_type');
        if (g === 'password') {
          const u = await pool.query('select id from auth.users where email=$1', [b.email]);
          if (!u.rows[0] || stats.pw?.get(b.email) !== b.password) return json(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
          return json(res, 200, mint(u.rows[0].id, b.email));
        }
        const r = refresh.get(b.refresh_token);
        if (!r) return json(res, 400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
        return json(res, 200, mint(r.uid, r.email));
      }
      if (url.pathname === '/auth/v1/logout') { access.delete((req.headers.authorization || '').slice(7)); return json(res, 204, {}); }
      if (url.pathname.startsWith('/rest/v1/')) {
        if (!req.headers.apikey) return json(res, 401, { message: 'No API key' });
        const tok = (req.headers.authorization || '').slice(7), who = access.get(tok);
        if (!who || stats.expireNext) { stats.expireNext = false; if (who) access.delete(tok); return json(res, 401, { message: 'JWT expired' }); }
        if (url.pathname.startsWith('/rest/v1/rpc/')) {
          const fn = url.pathname.split('/').pop();
          if (!/^rift_(buy|sell|get_state|ensure_account|server_time|get_preferences|set_preferences|watch_(get|create_group|rename_group|delete_group|set_item|import)|record_search|token_(holders|traders|trades|candles)|market_(activity|trending|hot_searches))$/.test(fn) || stats.hideRpc.has(fn)) {
            return json(res, 404, { code: 'PGRST202', message: `Could not find the function public.${fn} in the schema cache` });
          }
          if (stats.failRpc.has(fn)) return json(res, 503, { message: 'service unavailable' });
          const b = await body(req); const keys = Object.keys(b);
          if (!keys.every((k) => /^p_[a-z_]+$/.test(k))) return json(res, 400, { message: 'bad args' });
          stats.rpc[fn] = (stats.rpc[fn] || 0) + 1;
          const call = `select public.${fn}(${keys.map((k, i) => `${k} := $${i + 1}`).join(', ')}) as r`;
          try {
            const out = await asUser(pool, who.uid, async (c) => (await c.query(call, keys.map((k) => b[k]))).rows[0].r);
            return json(res, 200, out);
          } catch (e) { return json(res, 400, { message: e.message }); }
        }
        if (url.pathname === '/rest/v1/rift_trades') {
          const cols = (url.searchParams.get('select') || '*').split(',').filter((c) => TRADE_COLS.has(c));
          const lim = Math.min(200, Number(url.searchParams.get('limit')) || 100);
          const rows = await asUser(pool, who.uid, async (c) => (await c.query(`select ${cols.join(',')} from rift_trades order by created_at desc limit ${lim}`)).rows);
          return json(res, 200, rows);
        }
        return json(res, 404, { message: 'not found' });
      }
      // statis
      let p = url.pathname === '/' ? '/index.html' : url.pathname;
      const f = path.join(root, path.normalize(p));
      if (!f.startsWith(root) || f.includes(`${path.sep}node_modules${path.sep}`) || f.includes(`${path.sep}supabase${path.sep}`)) { res.writeHead(404); return res.end(); }
      const data = await readFile(f);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(data);
    } catch (e) { if (e.code === 'ENOENT') { res.writeHead(404); res.end(); } else json(res, 500, { message: String(e.message) }); }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, stats, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) })));
}
