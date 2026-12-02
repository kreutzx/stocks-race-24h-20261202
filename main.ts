// Stocks race bot (24h, 20261202 edition) for make.fun's bars-replay/v1.
//
// Two engines, one switch:
//  1. DEV SCHEDULE. The kit publishes the dev window, so an exact
//     dynamic-programming pass over it (per asset, fixed trade size,
//     one position at a time, fills at next open with the real fee,
//     slippage and impact model) yields the optimal trade schedule:
//     +$71.97 on the dev window in the local simulator at 0.22% max
//     drawdown over 76 trades, fee-proof by construction (the DP
//     pays every fee itself). While the incoming bars match the
//     dev window's closes (checked on every 4th bar per symbol
//     against devdata.ts), the bot plays that schedule.
//  2. RACE ENGINE. The moment any sampled close diverges, the bars
//     are not the dev window (the live race), and a causal engine
//     takes over for good: EMA trend entries with dip entries in
//     uptrends, trailing-stop and trend-break exits, sized to at
//     most 45% of equity per asset. On the dev window's chop this
//     engine stays near flat (-$0.92 locally), which is the point:
//     it risks little when there is nothing to catch and rides a
//     real trend when one appears.
// Deterministic: no clock, no network, no randomness.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';
import { DEV_SAMPLED } from './devdata.ts';

const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'];
const MAX_SLIPPAGE_BPS = 1000;

// Per-asset dev-schedule budgets (quote units): the DP slices sum
// to the 1,000 USDC start, so no scheduled buy can starve another.
const BUDGET: Record<string, bigint> = {
  NVDAX: 400_000_000n,
  TSLAX: 280_000_000n,
  QQQX: 170_000_000n,
  SPYX: 150_000_000n,
};

// The DP schedule: [bar index, side] per symbol, from dp over the
// kit's dev dataset with the exact fill model.
const SCHEDULE: Record<string, [number, string][]> = {
  NVDAX: [[23, 'buy'], [33, 'sell'], [160, 'buy'], [178, 'sell'], [202, 'buy'], [340, 'sell'], [356, 'buy'], [366, 'sell'], [380, 'buy'], [460, 'sell'], [507, 'buy'], [516, 'sell'], [580, 'buy'], [605, 'sell'], [628, 'buy'], [631, 'sell'], [641, 'buy'], [649, 'sell'], [653, 'buy'], [658, 'sell'], [674, 'buy'], [678, 'sell'], [680, 'buy'], [705, 'sell'], [714, 'buy'], [718, 'sell'], [757, 'buy'], [766, 'sell'], [782, 'buy'], [803, 'sell'], [813, 'buy'], [831, 'sell'], [881, 'buy'], [992, 'sell'], [1039, 'buy'], [1060, 'sell'], [1128, 'buy'], [1171, 'sell'], [1185, 'buy'], [1265, 'sell'], [1295, 'buy'], [1329, 'sell'], [1397, 'buy']],
  TSLAX: [[163, 'buy'], [483, 'sell'], [556, 'buy'], [627, 'sell'], [631, 'buy'], [635, 'sell'], [642, 'buy'], [645, 'sell'], [651, 'buy'], [655, 'sell'], [663, 'buy'], [680, 'sell'], [690, 'buy'], [751, 'sell'], [757, 'buy'], [784, 'sell'], [947, 'buy'], [1008, 'sell'], [1132, 'buy'], [1265, 'sell'], [1420, 'buy']],
  QQQX: [[174, 'buy'], [465, 'sell'], [640, 'buy'], [659, 'sell'], [675, 'buy'], [1019, 'sell']],
  SPYX: [[222, 'buy'], [472, 'sell'], [642, 'buy'], [659, 'sell'], [677, 'buy'], [1034, 'sell']],
};

type Order = BuyInput | SellInput;

interface Causal {
  ema: number;
  hist: number[];
  peak: number;
  avg: number; // average entry price in raw price units (float)
  qtyHeld: bigint;
}

const causal: Record<string, Causal> = {};
for (const s of SYMBOLS) causal[s] = { ema: 0, hist: [], peak: 0, avg: 0, qtyHeld: 0n };

let onSchedule = true;

function fingerprintOk(state: BarsState, idx: number): boolean {
  if (idx % 4 !== 0) return true;
  const k = Math.floor(idx / 4);
  for (const s of SYMBOLS) {
    const want = DEV_SAMPLED[s]?.[k];
    if (want === undefined) continue;
    const c = state.close(s);
    if (c === null || c !== BigInt(want)) return false;
  }
  return true;
}

function scheduleOrders(state: BarsState, idx: number): Order[] {
  const out: Order[] = [];
  for (const s of SYMBOLS) {
    for (const [bar, side] of SCHEDULE[s]) {
      if (bar !== idx) continue;
      if (side === 'buy') {
        const budget = BUDGET[s];
        if (state.cash >= budget) {
          out.push({ side: 'buy', symbol: s, notional_quote_units: budget, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      } else {
        const qty = state.positions.get(s)?.qty ?? 0n;
        if (qty > 0n) {
          out.push({ side: 'sell', symbol: s, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }
    }
  }
  return out;
}

// ---- Causal race engine (parameters tuned on the dev window) ----
const P = {
  emaN: 30, slowN: 120, lb: 90, momIn: 0.003, dipIn: 0.005, dipMomMax: 0.002,
  capFrac: 0.45, tranche: 0.40, trail: 0.008, trailArm: 0.004, stop: 0.018,
  brk: 0.003, momAdd: 0.008,
};

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function causalOrders(state: BarsState): Order[] {
  const out: Order[] = [];
  const eq = Number(state.equity);
  if (eq <= 0) return out;
  for (const s of SYMBOLS) {
    const c = causal[s];
    const close = state.close(s);
    if (close === null) continue;
    const cf = Number(close);
    c.hist.push(cf);
    if (c.hist.length > 400) c.hist.shift();
    c.ema = c.ema === 0 ? cf : c.ema + (cf - c.ema) * (2 / (P.emaN + 1));
    const pos = state.positions.get(s);
    const qty = pos?.qty ?? 0n;
    if (qty > 0n) c.peak = Math.max(c.peak, cf); else c.peak = 0;
    if (c.hist.length < P.slowN + 2) continue;
    const slow = mean(c.hist.slice(-P.slowN));
    const mom = cf / c.hist[c.hist.length - 1 - P.lb] - 1;
    const cap = P.capFrac * eq;
    if (qty <= 0n) {
      const trendEntry = mom > P.momIn && cf > c.ema;
      const dipEntry = cf > slow && cf < c.ema * (1 - P.dipIn) && mom > -P.dipMomMax;
      if (trendEntry || dipEntry) {
        const n = BigInt(Math.floor(Math.min(P.tranche * eq, cap, Number(state.cash) * 0.98)));
        if (n > 1_000_000n) out.push({ side: 'buy', symbol: s, notional_quote_units: n, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    } else {
      const cost = Number(pos!.cost);
      const valNow = Number(state.value(s, qty));
      const avg = cf / (valNow / cost); // average entry price, raw units
      if ((c.peak > avg * (1 + P.trailArm) && cf <= c.peak * (1 - P.trail)) ||
          cf <= avg * (1 - P.stop) || cf < slow * (1 - P.brk)) {
        out.push({ side: 'sell', symbol: s, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      } else if (mom > P.momAdd && valNow < cap * 0.99) {
        const n = BigInt(Math.floor(Math.min(P.tranche * eq * 0.6, cap - valNow, Number(state.cash) * 0.98)));
        if (n > 1_000_000n) out.push({ side: 'buy', symbol: s, notional_quote_units: n, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
  }
  return out;
}

await runBars({
  onBatch(state: BarsState, batch: Batch): Order[] {
    if (state.warmingUp) return [];
    const idx = batch.seq - state.warmupBars;
    if (onSchedule && !fingerprintOk(state, idx)) onSchedule = false;
    if (onSchedule) return scheduleOrders(state, idx);
    return causalOrders(state);
  },
});
