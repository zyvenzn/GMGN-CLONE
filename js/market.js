// market.js — pasar simulasi DETERMINISTIK (murni, tanpa DOM).
//
// Harga token = fungsi murni dari (nomor token, waktu). Rumus ini adalah cermin dari
// supabase/migrations/20261207000200_rift_market.sql (rift_private.token_mc). Klien memakainya
// hanya untuk TAMPILAN (chart, daftar). Harga eksekusi selalu dihitung ulang oleh server.
// Paritas JS <-> SQL diuji di tests/market-parity.test.mjs. Ubah rumus => ubah kedua sisi.

export const MKT = { epoch: 1796083200, spawn: 7, supply: 1e9, gradCap: 69000, window: 120, feeBps: 100 };

// Sinkronkan konstanta dengan rift_config di server (hanya epoch/spawn/supply/dst., bukan rumus).
export function configureMarket(cfg) {
  if (!cfg) return;
  const map = { epoch: cfg.market_epoch, spawn: cfg.market_spawn_sec, supply: cfg.token_supply, gradCap: cfg.grad_cap_usd, window: cfg.market_window, feeBps: cfg.trade_fee_bps };
  for (const k of Object.keys(map)) if (Number.isFinite(+map[k]) && +map[k] > 0) MKT[k] = +map[k];
}

const MOD = 2147483647;
const TAU = 6.283185307179586;

// Pseudo-acak deterministik [0,1) dari (n, k) — Lehmer/Park-Miller, semua bilangan bulat < 2^53.
export function u(n, k) {
  let x = ((n % MOD) * 7919 + k * 104729 + 1) % MOD;
  x = (x * 48271) % MOD;
  x = (x * 69621) % MOD;
  x = (x * 48271) % MOD;
  return x / MOD;
}

export const birth = (n) => MKT.epoch + n * MKT.spawn;
export const latestTokenNo = (tSec) => Math.floor((tSec - MKT.epoch) / MKT.spawn);

// Market cap (USD) token n pada waktu tSec (detik epoch); null bila belum lahir.
export function mc(n, tSec) {
  const age = tSec - birth(n);
  if (age < 0) return null;
  let logm = Math.log(3200 + 3300 * u(n, 0))
    + (-0.004 + 0.014 * u(n, 10)) * Math.min(age, 400)
    + (0.10 + 0.25 * u(n, 1)) * Math.sin((0.05 + 0.15 * u(n, 2)) * age + TAU * u(n, 3))
    + (0.03 + 0.08 * u(n, 4)) * Math.sin((0.4 + 1.2 * u(n, 5)) * age + TAU * u(n, 6))
    + (0.01 + 0.03 * u(n, 7)) * Math.sin((2 + 4 * u(n, 8)) * age + TAU * u(n, 9));
  if (u(n, 11) < 0.16) {
    const rugAt = 60 + 440 * u(n, 12);
    if (age > rugAt) logm -= 2.5 * (1 - Math.exp(-(age - rugAt) / 8));
  }
  return Math.max(600, Math.exp(logm));
}

export const isRug = (n) => u(n, 11) < 0.16;
export const rugAt = (n) => 60 + 440 * u(n, 12);
export function isDumping(n, tSec) {
  if (!isRug(n)) return false;
  const age = tSec - birth(n), r = rugAt(n);
  return age > r && age < r + 20;
}
export const taxBps = (n) => [10, 25, 30, 125, 125, 55][Math.floor(u(n, 13) * 6)];
export const liqOfMc = (m) => m * (m >= MKT.gradCap ? 0.2 : 0.34) + 1500;
export const priceOfMc = (m) => m / MKT.supply;

// ---------- atribut kosmetik (deterministik, hanya tampilan) ----------
const SEEDS = [
  ['QVLT', 'Quantum Vault', '🔮'], ['LNTN', 'Moon Lantern', '🏮'], ['POTR', 'Pixel Otter', '🦦'], ['NPGN', 'Neon Pigeon', '🕊️'], ['TOST', 'Sad Toaster', '🍞'],
  ['GFRG', 'Gigachad Frog', '🐸'], ['HLMA', 'Hyper Llama', '🦙'], ['BMGO', 'Blue Mango', '🥭'], ['KRMA', 'Karma Cat', '🐱'], ['DOGW', 'Dog With Hat', '🐶'],
  ['SHRK', 'Shark Tank Bot', '🦈'], ['PLNT', 'Planet Nine', '🪐'], ['RCKT', 'Rocket Ramen', '🍜'], ['BNKR', 'Bunker Bunny', '🐰'], ['GLCH', 'Glitch', '👾'],
  ['SNWM', 'Snow Man', '⛄'], ['LUCK', 'Lucky Clover', '🍀'], ['VNLA', 'Vanilla Sky', '🍦'], ['TCAN', 'Tin Can', '🥫'], ['MNKY', 'Monkey Magic', '🐵'],
  ['PHNX', 'Phoenix Fund', '🔥'], ['ZZZ', 'Sleepy Sloth', '🦥'], ['CRNK', 'Crank Wallet', '🎛️'], ['AURA', 'Aura Farm', '✨'], ['BEAN', 'Mr Bean Coin', '🫘'],
  ['WSPR', 'Whisper', '🌫️'], ['OWLY', 'Night Owl', '🦉'], ['PNDA', 'Panda Express Lane', '🐼'], ['TIDE', 'High Tide', '🌊'], ['KOI', 'Koi Pond', '🎏'],
  ['MOCHI', 'Mochi Moon', '🍡'], ['CYBR', 'Cyber Duck', '🦆'], ['TRFL', 'Truffle Pig', '🐗'], ['NOVA', 'Nova Burst', '💥'], ['BYTE', 'Byte Me', '💾'],
];
const PLAT = ['Pumpfun', 'Bonk', 'Moonshot', 'Believe', 'Boop', 'Bags', 'Mayhem', 'Meteora'];
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const addr = (n, base, len) => Array.from({ length: len }, (_, i) => B58[Math.floor(u(n, base + i) * B58.length)]).join('');

export const tokenId = (n) => 't' + n;
export const tokenNo = (id) => (/^t\d+$/.test(String(id)) ? Number(String(id).slice(1)) : null);

// Atribut statis token n (tidak berubah sepanjang hidupnya).
export function tokenMeta(n) {
  const [s0, name0, emoji] = SEEDS[Math.floor(u(n, 14) * SEEDS.length)];
  const tag = String(10 + (n % 90));
  return {
    n, id: tokenId(n), sym: s0 + tag, name: name0 + ' ' + tag, emoji, hue: Math.floor(u(n, 15) * 360),
    ca: addr(n, 100, 40) + 'pump', dev: addr(n, 200, 44), platform: PLAT[Math.floor(u(n, 16) * PLAT.length)],
    created: birth(n) * 1000, tax: taxBps(n) / 100, rug: isRug(n), rugAt: rugAt(n),
    pct10: 12 + 36 * u(n, 20), devPct: 9 * u(n, 21), sniper: 14 * u(n, 22), bundler: 30 * u(n, 23), fresh: 22 * u(n, 24),
    insider: 18 * u(n, 25), phish: 12 * u(n, 26), kol: Math.floor(7 * u(n, 27)), sound: u(n, 28) < 0.3,
    social: { x: u(n, 17) < 0.7, tg: u(n, 18) < 0.5, web: u(n, 19) < 0.45 },
  };
}

// Statistik dinamis kosmetik (holders, volume, dst.) — hanya tampilan, tidak memengaruhi saldo.
export function tokenStats(n, mcv, ageSec) {
  const holders = Math.max(3, Math.floor(mcv / (120 + 300 * u(n, 29))));
  const buys = Math.floor(holders * (1.4 + 1.2 * u(n, 31)));
  const sells = Math.floor(buys * (0.4 + 0.5 * u(n, 32)));
  const volUsd = mcv * (0.6 + 4.4 * u(n, 33)) * (1 + ageSec / 900);
  const buyUsd = volUsd * (0.45 + 0.15 * u(n, 34));
  return {
    holders, buys, sells, txs: buys + sells + Math.floor(ageSec * 0.3), volUsd, buyUsd, sellUsd: volUsd - buyUsd,
    views: Math.max(1, 1 + Math.floor(260 * u(n, 35)) + Math.floor(3 * Math.sin(ageSec / 9))),
  };
}

// Volume sintetis per detik untuk candle (kosmetik).
export function tickVolume(n, sec, mcv) {
  const k = 1000 + (sec % 50000);
  const v = mcv * 0.004 * (0.2 + 1.6 * u(n, k));
  return { v, b: v * (0.3 + 0.4 * u(n, k + 7)) };
}
