import { Candle, detectSwingAt } from "./swing";
export type { Candle };

export type SweepSide = "buy-side" | "sell-side";

export interface LiquiditySweep {
  side: SweepSide;
  /** Index of the candle whose wick swept the level and closed back inside. */
  candleIndex: number;
  time: number;
  /** Price the wick reached beyond the level. */
  wickPrice: number;
  /** The swept level (confirmed swing price or equal high/low). */
  level: number;
  /** Close price, back inside the level. */
  close: number;
  atr: number;
}

export interface LiquiditySweepOptions {
  atrLookback?: number; // default 14
}

/**
 * Liquidity sweeps (stop hunts), computed with no lookahead.
 *
 * A candle sweeps liquidity when its wick pierces a level but the candle
 * closes back inside it:
 *   - Above a high  → buy-side  sweep (sell-side stops above highs taken out)
 *   - Below a low   → sell-side sweep (buy-side stops below lows taken out)
 *
 * Levels are:
 *   1. Confirmed swings (swing highs / swing lows), exact levels.
 *   2. Equal highs / lows: a prior candle's high / low within 0.1 x ATR of
 *      the current candle's high / low.
 *
 * Candles are processed in the order they close. When candle i closes it is
 * tested only against swings confirmed *before* it closes (candles <= i-2),
 * so results are causal: truncating the history never changes an earlier
 * sweep. Candle i-1 is confirmed as a swing only after candle i closes.
 *
 * A wick alone is not enough — the close must return inside the level
 * (close <= level for buy-side, close >= level for sell-side). A close that
 * stays beyond the level is a structure break, not a sweep.
 */
export function detectLiquiditySweeps(
  candles: Candle[],
  options: LiquiditySweepOptions = {}
): LiquiditySweep[] {
  const lookback = options.atrLookback ?? 14;
  const sweeps: LiquiditySweep[] = [];
  const confirmedSwingHighs: number[] = [];
  const confirmedSwingLows: number[] = [];

  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i];
    const a = atr(candles, i, lookback);
    const tol = 0.1 * a;

    // --- Buy-side: wick above a high, close back inside -------------------
    const buyLevels: number[] = [];
    for (const p of confirmedSwingHighs) {
      if (!buyLevels.includes(p)) buyLevels.push(p);
    }
    for (let j = 0; j < i; j++) {
      const h = candles[j].high;
      if (Math.abs(h - candle.high) <= tol && !buyLevels.includes(h)) {
        buyLevels.push(h);
      }
    }
    for (const level of buyLevels) {
      if (candle.high > level && candle.close <= level) {
        sweeps.push({
          side: "buy-side",
          candleIndex: i,
          time: candle.time,
          wickPrice: candle.high,
          level,
          close: candle.close,
          atr: a,
        });
      }
    }

    // --- Sell-side: wick below a low, close back inside -------------------
    const sellLevels: number[] = [];
    for (const p of confirmedSwingLows) {
      if (!sellLevels.includes(p)) sellLevels.push(p);
    }
    for (let j = 0; j < i; j++) {
      const l = candles[j].low;
      if (Math.abs(l - candle.low) <= tol && !sellLevels.includes(l)) {
        sellLevels.push(l);
      }
    }
    for (const level of sellLevels) {
      if (candle.low < level && candle.close >= level) {
        sweeps.push({
          side: "sell-side",
          candleIndex: i,
          time: candle.time,
          wickPrice: candle.low,
          level,
          close: candle.close,
          atr: a,
        });
      }
    }

    // Confirm candle i-1 as a swing now that candle i has closed (no lookahead).
    if (i >= 2) {
      const swing = detectSwingAt(candles, i - 1);
      if (swing) {
        if (swing.type === "high") confirmedSwingHighs.push(swing.price);
        else confirmedSwingLows.push(swing.price);
      }
    }
  }

  return sweeps;
}

/** Average true range over the last `lookback` candles up to and including i. */
function atr(candles: Candle[], i: number, lookback: number): number {
  const start = Math.max(0, i - lookback + 1);
  let sum = 0;
  for (let j = start; j <= i; j++) {
    sum += trueRange(candles, j);
  }
  return sum / (i - start + 1);
}

function trueRange(candles: Candle[], i: number): number {
  const c = candles[i];
  const prevClose = i === 0 ? c.close : candles[i - 1].close;
  return Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
}
