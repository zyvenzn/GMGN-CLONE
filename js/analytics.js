// analytics.js — statistik performa dari riwayat transaksi NYATA (rift_trades). Fungsi murni, tanpa data karangan.
// Input: trades [{side,tid,qty,usdc(gross),net,pnl,at(ms)}] (urutan bebas). Hasil "null" = data belum cukup (UI menampilkan "—").
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const quantile = (a, q) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), p = (s.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p); return s[lo] + (s[hi] - s[lo]) * (p - lo); };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
export const HOLD_BUCKETS = [['<1m', 60e3], ['1-10m', 600e3], ['10-60m', 3600e3], ['1-24h', 864e5], ['1-7d', 6048e5], ['>7d', Infinity]];
export const SIZE_BUCKETS = [['<1', 1], ['1-5', 5], ['5-25', 25], ['25-100', 100], ['100-250', 250], ['>250', Infinity]];
export const HIST_EDGES = [-90, -60, -30, -10, 0, 10, 30, 60, 100, 250, 1000]; // 12 bin: 5 merah (<0), 7 hijau
const REVENGE_MS = 10 * 60e3;

export function reconstruct(trades) {
  const T = [...trades].sort((a, b) => a.at - b.at || (a.side === 'buy' ? -1 : 1));
  const lots = {}, buys = [], sells = [];
  for (const x of T) {
    if (x.side === 'buy') {
      const b = { at: x.at, tid: x.tid, gross: x.usdc, qty: x.qty, remaining: x.qty, res: 0 }; buys.push(b); (lots[x.tid] = lots[x.tid] || []).push(b);
    } else if (x.pnl !== null && x.pnl !== undefined) {
      let need = x.qty, matched = 0, holdW = 0, sizeW = 0; const cost = x.net - x.pnl, touched = [];
      for (const l of lots[x.tid] || []) { if (need <= 1e-12) break; if (l.remaining <= 1e-12) continue; const m = Math.min(l.remaining, need); l.remaining -= m; need -= m; matched += m; holdW += (x.at - l.at) * m; sizeW += l.gross * m; touched.push([l, m]); }
      const full = x.qty > 0 && matched >= x.qty * 0.999;
      for (const [l, m] of touched) l.res += x.pnl * (m / x.qty);
      sells.push({ at: x.at, tid: x.tid, pnl: x.pnl, ret: cost > 0 ? (x.pnl / cost) * 100 : null, hold: full ? holdW / matched : null, size: full ? sizeW / matched : null });
    }
  }
  return { buys, sells };
}

const bucketRows = (rows, defs, keyOf) => defs.map(([label, hi], i) => {
  const lo = i ? defs[i - 1][1] : -Infinity, r = rows.filter((s) => { const k = keyOf(s); return k !== null && k >= lo && k < hi; });
  const rets = r.map((s) => s.ret).filter((v) => v !== null), wins = r.filter((s) => s.pnl > 0).length;
  return { label, trades: r.length, wr: r.length ? (wins / r.length) * 100 : null, med: median(rets), pnl: r.length ? r.reduce((a, s) => a + s.pnl, 0) : null };
});

export function analyze(trades) {
  const { buys, sells } = reconstruct(trades);
  const n = sells.length, wins = sells.filter((s) => s.pnl > 0), losses = sells.filter((s) => s.pnl <= 0);
  const rets = sells.map((s) => s.ret).filter((v) => v !== null);
  const gw = wins.reduce((a, s) => a + s.pnl, 0), gl = Math.abs(losses.reduce((a, s) => a + s.pnl, 0));
  const mw = median(wins.map((s) => s.ret).filter((v) => v !== null)), ml = median(losses.map((s) => s.ret).filter((v) => v !== null));
  let cum = 0, peak = 0, mdd = 0; for (const s of sells) { cum += s.pnl; peak = Math.max(peak, cum); mdd = Math.max(mdd, peak - cum); }
  const var95 = rets.length >= 10 ? quantile(rets, 0.05) : null;
  const cvar95 = var95 === null ? null : mean(rets.filter((v) => v <= var95));
  const edge = {
    n, winRate: n ? (wins.length / n) * 100 : null,
    profitFactor: n ? (gl > 0 ? gw / gl : gw > 0 ? Infinity : null) : null,
    payoff: mw !== null && ml !== null && ml !== 0 ? mw / Math.abs(ml) : null,
    var95, cvar95, maxDrawdown: n ? mdd : null,
  };
  const bins = new Array(HIST_EDGES.length + 1).fill(0);
  for (const v of rets) { let i = HIST_EDGES.findIndex((e) => v < e); if (i < 0) i = HIST_EDGES.length; bins[i]++; }
  // disiplin ukuran
  const sized = sells.filter((s) => s.size !== null), amounts = buys.map((b) => b.gross);
  const am = mean(amounts), cv = amounts.length >= 3 && am > 0 ? Math.sqrt(mean(amounts.map((v) => (v - am) ** 2))) / am : null;
  const perTok = {}; for (const b of buys) perTok[b.tid] = (perTok[b.tid] || 0) + 1;
  const single = Object.values(perTok).filter((c) => c === 1).length, dca = Object.values(perTok).filter((c) => c >= 2).length;
  // tilt & revenge
  const lossAts = sells.filter((s) => s.pnl < 0).map((s) => s.at);
  const afterLoss = (b) => lossAts.some((t) => t <= b.at && b.at - t <= REVENGE_MS);
  const rev = buys.filter(afterLoss), base = buys.filter((b) => !afterLoss(b));
  const closedWR = (arr) => { const c = arr.filter((b) => b.remaining <= 1e-9 && b.qty > 0); return c.length ? (c.filter((b) => b.res > 0).length / c.length) * 100 : null; };
  let bestW = 0, bestL = 0, cw = 0, cl = 0; for (const s of sells) { if (s.pnl > 0) { cw++; cl = 0; } else { cl++; cw = 0; } bestW = Math.max(bestW, cw); bestL = Math.max(bestL, cl); }
  let z = null; if (n >= 10) { const n1 = wins.length, n2 = n - n1; if (n1 && n2) { let R = 1; for (let i = 1; i < n; i++) if ((sells[i].pnl > 0) !== (sells[i - 1].pnl > 0)) R++; const mu = (2 * n1 * n2) / n + 1, v = (2 * n1 * n2 * (2 * n1 * n2 - n)) / (n * n * (n - 1)); z = v > 0 ? (R - mu) / Math.sqrt(v) : null; } }
  const sizeAfter = mean(rev.map((b) => b.gross)), sizeBase = mean(base.map((b) => b.gross));
  let mg = null; { const pairs = buys.map((b, i) => [b, buys[i - 1]]).filter(([b, p]) => p && afterLoss(b)); if (pairs.length) mg = (pairs.filter(([b, p]) => b.gross > p.gross).length / pairs.length) * 100; }
  return {
    edge, bins,
    hold: bucketRows(sells, HOLD_BUCKETS, (s) => s.hold),
    size: bucketRows(sized, SIZE_BUCKETS, (s) => s.size),
    sizing: { single, dca, cv },
    tilt: { revenge: rev.length, revengeWR: closedWR(rev), baseWR: closedWR(base), bestWin: bestW, bestLoss: bestL, z, tiltRatio: sizeAfter !== null && sizeBase ? sizeAfter / sizeBase : null, martingale: mg },
  };
}

// Saldo USDC setelah tiap transaksi (eksak: saldo awal dihitung mundur dari saldo sekarang; ledger = jumlah net trade).
export function balanceSeries(trades, current) {
  const T = [...trades].sort((a, b) => a.at - b.at); let bal = current - T.reduce((a, x) => a + x.net, 0); const pts = [{ at: T.length ? T[0].at - 1 : null, v: bal }];
  for (const x of T) { bal += x.net; pts.push({ at: x.at, v: bal }); }
  return pts;
}
