import { Candle, detectSwings } from "./swing";
import { detectStructureBreaks } from "./structure";
import { detectLiquiditySweeps } from "./liquidity";
import { detectFvgEntries, FairValueGap } from "./fvg";
import { detectOrderBlocks, OrderBlock } from "./orderBlock";
export type { Candle };

export type StrategyV1Direction = "bullish" | "bearish";

export interface StrategyV1Options {
  /** ATR multiplier added beyond the zone for the stop loss (default 1). */
  atrBuffer?: number;
  /** ATR lookback in candles (default 14). */
  atrLookback?: number;
  /** Minimum reward-to-risk ratio for the target (default 1.5).
   *  Target must satisfy |target - entry| / |entry - stop| >= minRR. */
  minRR?: number;
}

export interface StrategyV1Signal {
  strategy: "v1";
  version: 1;
  /** Trade direction, inherited from the 4H structure bias. */
  direction: StrategyV1Direction;
  /** Always a limit order at the near edge of the entry zone. */
  type: "limit";
  /** Limit entry price: zone high for bullish, zone low for bearish. */
  entry: number;
  /** Stop loss: beyond the zone edge plus atrBuffer x ATR. */
  stop: number;
  /** Take profit: next opposite liquidity beyond the entry. */
  target: number;
  /** ATR at the shift candle, used for the stop buffer. */
  atr: number;
  /** Entry zone (FVG or order block) on the 5M timeframe. */
  zone: {
    low: number;
    high: number;
    /** "fvg" or "orderblock". */
    type: "fvg" | "orderblock";
    /** Index of the candle that formed the zone on 5M. */
    candleIndex: number;
  };
  /** 4H break of structure that established the bias. */
  bias: {
    candleIndex: number;
    time: number;
    price: number;
    type: StrategyV1Direction;
  };
  /** 5M break of structure (structure shift) in the bias direction. */
  shift: {
    candleIndex: number;
    time: number;
    price: number;
  };
  /** Time of the shift candle: the signal is evaluated on that close only. */
  expiry: number;
}

/**
 * Strategy v1 — no-lookahead, causal signal engine.
 *
 * Pipeline (every step is computed only from candles that have closed):
 *
 *   1. 4H structure bias (closed candles only).
 *      The direction of the most recent confirmed break of structure on 4H
 *      establishes the bias. No break → no signal.
 *   2. Liquidity sweep on 4H in the bias direction
 *      (buy-side sweep for a bullish bias, sell-side for bearish).
 *      No matching sweep → no signal.
 *   3. 5M structure shift in the bias direction.
 *      The most recent confirmed break of structure on 5M whose type matches
 *      the bias. No shift → no signal.
 *   4. Limit entry at the near edge of the most recent qualifying FVG entry
 *      or order block formed on 5M before the shift candle closes:
 *      bullish → zone high (buy limit); bearish → zone low (sell limit).
 *      No zone → no signal.
 *   5. Stop loss beyond the zone edge plus atrBuffer x ATR
 *      (ATR at the shift candle, default buffer 1, configurable).
 *   6. Target = next opposite liquidity beyond the entry: the nearest confirmed
 *      swing level beyond the entry in the trade direction that also satisfies
 *      minRR (reward / risk >= minRR, default 1.5); no valid target → skip.
 *
 * Nothing here depends on any candle to the right of the shift candle, so
 * truncating the 5M history at the shift candle never changes the signal.
 */
export function detectStrategyV1(
  candles4h: Candle[],
  candles5m: Candle[],
  options: StrategyV1Options = {}
): StrategyV1Signal | null {
  const atrBuffer = options.atrBuffer ?? 1;
  const atrLookback = options.atrLookback ?? 14;
  const minRR = options.minRR ?? 1.5;

  // --- 1. 4H structure bias (closed candles only) -----------------------
  const breaks4h = detectStructureBreaks(candles4h);
  if (breaks4h.length === 0) {
    return null;
  }
  const biasBreak = breaks4h[breaks4h.length - 1];
  const direction: StrategyV1Direction = biasBreak.type;

  // --- 2. Liquidity sweep on 4H in the bias direction -------------------
  const sweeps4h = detectLiquiditySweeps(candles4h);
  const sweep = sweeps4h
    .slice()
    .reverse()
    .find(
      (s) =>
        (direction === "bullish" && s.side === "buy-side") ||
        (direction === "bearish" && s.side === "sell-side")
    );
  if (!sweep) {
    return null;
  }

  // --- 3. 5M structure shift in the bias direction ----------------------
  const breaks5m = detectStructureBreaks(candles5m);
  const shift = breaks5m
    .slice()
    .reverse()
    .find((b) => b.type === direction);
  if (!shift) {
    return null;
  }
  const shiftIndex = shift.candleIndex;

  // --- 4. Entry zone: FVG entry or order block before the shift ---------
  const history = candles5m.slice(0, shiftIndex + 1); // causal: nothing to the right of the shift
  const fvgEntries = detectFvgEntries(history).filter(
    (fvg) => fvg.candleIndex < shiftIndex && fvg.type === direction
  );
  const obs = detectOrderBlocks(history).filter(
    (ob) =>
      ob.candleIndex < shiftIndex &&
      ob.type === direction &&
      !ob.invalid
  );

  const zone = pickEntryZone(fvgEntries, obs, shiftIndex);
  if (!zone) {
    return null;
  }

  // --- 5. Stop loss: beyond zone edge + atrBuffer x ATR -----------------
  const atr = atrAt(history, shiftIndex, atrLookback);
  let entry: number;
  let stop: number;
  if (direction === "bullish") {
    entry = zone.high;
    stop = zone.low - atrBuffer * atr;
  } else {
    entry = zone.low;
    stop = zone.high + atrBuffer * atr;
  }

  // --- 6. Target: next opposite liquidity beyond the entry --------------
  const target = nextOppositeLiquidity(history, direction, entry, stop, shiftIndex, minRR);
  if (target === null) {
    return null; // skip: no valid target meeting minRR
  }

  return {
    strategy: "v1",
    version: 1,
    direction,
    type: "limit",
    entry,
    stop,
    target,
    atr,
    zone: {
      low: zone.low,
      high: zone.high,
      type: zone.type,
      candleIndex: zone.candleIndex,
    },
    bias: {
      candleIndex: biasBreak.candleIndex,
      time: biasBreak.time,
      price: biasBreak.price,
      type: direction,
    },
    shift: {
      candleIndex: shift.candleIndex,
      time: shift.time,
      price: shift.price,
    },
    expiry: candles5m[shiftIndex].time,
  };
}

/** Most recent qualifying zone (largest candleIndex below the shift). */
function pickEntryZone(
  fvgEntries: FairValueGap[],
  obs: OrderBlock[],
  shiftIndex: number
): {
  low: number;
  high: number;
  type: "fvg" | "orderblock";
  candleIndex: number;
} | null {
  const cands: {
    low: number;
    high: number;
    type: "fvg" | "orderblock";
    candleIndex: number;
  }[] = [];

  for (const fvg of fvgEntries) {
    cands.push({
      low: fvg.gapLow,
      high: fvg.gapHigh,
      type: "fvg",
      candleIndex: fvg.candleIndex,
    });
  }
  for (const ob of obs) {
    cands.push({
      low: ob.zoneLow,
      high: ob.zoneHigh,
      type: "orderblock",
      candleIndex: ob.candleIndex,
    });
  }

  if (cands.length === 0) {
    return null;
  }
  cands.sort((a, b) => b.candleIndex - a.candleIndex);
  return cands[0];
}

/**
 * Next opposite liquidity beyond the entry in the trade direction, with a
 * minimum reward-to-risk ratio.
 *
 * Bullish: nearest confirmed swing high above the entry that is at least
 *          minRR × risk away (risk = |entry - stop|).
 * Bearish: nearest confirmed swing low below the entry that is at least
 *          minRR × risk away.
 * Only swings confirmed before the shift candle closes are considered.
 * Returns null if no swing satisfies both the direction and minRR.
 */
function nextOppositeLiquidity(
  candles: Candle[],
  direction: StrategyV1Direction,
  entry: number,
  stop: number,
  shiftIndex: number,
  minRR: number
): number | null {
  const swings = detectSwings(candles.slice(0, shiftIndex + 1));
  const risk = Math.abs(entry - stop);
  const minReward = minRR * risk;
  let target: number | null = null;
  for (const swing of swings) {
    if (direction === "bullish" && swing.price > entry) {
      const reward = swing.price - entry;
      if (reward >= minReward) {
        if (target === null || swing.price < target) {
          target = swing.price;
        }
      }
    } else if (direction === "bearish" && swing.price < entry) {
      const reward = entry - swing.price;
      if (reward >= minReward) {
        if (target === null || swing.price > target) {
          target = swing.price;
        }
      }
    }
  }
  return target;
}

/** Average true range over the last `lookback` candles up to and including i. */
function atrAt(candles: Candle[], i: number, lookback: number): number {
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
