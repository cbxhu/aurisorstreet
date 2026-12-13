import { Candle, detectSwingAt } from "./swing";
import { detectFvg, FairValueGap } from "./fvg";
export type { Candle };

export type ObType = "bullish" | "bearish";
export type ObZoneType = "body" | "wick";

export interface OrderBlock {
  /** Direction of the break of structure that created this block. */
  type: ObType;
  /** Index of the last opposite-colour candle before the break (the OB candle). */
  candleIndex: number;
  time: number;
  /** Order block zone low. */
  zoneLow: number;
  /** Order block zone high. */
  zoneHigh: number;
  /** "body" = candle body; "wick" = full wick range because the wick overlaps an FVG. */
  zoneType: ObZoneType;
  /** True when a later candle closed beyond 50% of the body: the block is invalidated. */
  invalid: boolean;
  /** Index of the candle that invalidated the block, or null. */
  invalidatedBy: number | null;
  /** Index of the candle whose close confirmed the break of structure. */
  breakCandleIndex: number;
  /** Close price of the break candle. */
  breakPrice: number;
  /** True once the break candle has closed (blocks are only usable after confirmation). */
  confirmed: boolean;
}

/**
 * Order blocks, computed with no lookahead.
 *
 * An order block is the last opposite-colour candle before a move that
 * breaks structure:
 *   - Bullish break of structure (close above a confirmed swing high)  →
 *     the last bearish candle (close < open) before the break candle.
 *   - Bearish break of structure (close below a confirmed swing low)   →
 *     the last bullish candle (close > open) before the break candle.
 *
 * Zone:
 *   - Default: the OB candle's body [min(open, close), max(open, close)].
 *   - If the OB candle's wick [low, high] overlaps any FVG gap zone known
 *     when the break closes, the zone is the full wick range [low, high].
 *
 * Invalidation:
 *   - The block is invalidated if any candle from the OB candle up to the
 *     break candle closes beyond 50% of the body (bullish: close below the
 *     body midpoint; bearish: close above it).
 *
 * Candles are processed in close order. A break at candle i is judged only
 * against swings confirmed *before* candle i closes, and the OB candle is
 * chosen from candles strictly before i, so results are causal: truncating
 * the history never changes an earlier block. Blocks are only usable once
 * the break candle has closed — the break candle itself is never an OB
 * candle, and no block exists for a break that has not yet been confirmed.
 */
export function detectOrderBlocks(candles: Candle[]): OrderBlock[] {
  const blocks: OrderBlock[] = [];
  // All FVGs once (ordered by candle 3), instead of re-detecting on a copy per block.
  const fvgs = detectFvg(candles);
  // Easiest levels to break: lowest confirmed swing high, highest swing low.
  let minHigh = Infinity;
  let maxLow = -Infinity;
  // One block per (OB candle, direction): the first break that creates it.
  const seen = new Set<string>();

  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i];

    // 1. Break tests against swings confirmed before this candle closes.
    const types: ObType[] = [];
    if (candle.close > minHigh) types.push("bullish");
    if (candle.close < maxLow) types.push("bearish");
    for (const breakType of types) {
      const obIndex = lastOppositeColour(candles, i, breakType);
      if (obIndex === null || seen.has(`${obIndex}:${breakType}`)) {
        continue;
      }
      seen.add(`${obIndex}:${breakType}`);
      blocks.push(buildOrderBlock(candles, obIndex, i, candle, breakType, fvgs));
    }

    // 2. Confirm candle i-1 as a swing now that candle i has closed.
    if (i >= 2) {
      const swing = detectSwingAt(candles, i - 1);
      if (swing) {
        if (swing.type === "high") minHigh = Math.min(minHigh, swing.price);
        else maxLow = Math.max(maxLow, swing.price);
      }
    }
  }

  return blocks;
}

/** Last candle before index `i` whose colour is opposite to `breakType`. */
function lastOppositeColour(
  candles: Candle[],
  i: number,
  breakType: ObType,
): number | null {
  for (let j = i - 1; j >= 0; j--) {
    const c = candles[j];
    const bullish = c.close > c.open;
    const bearish = c.close < c.open;
    if (breakType === "bullish" && bearish) {
      return j;
    }
    if (breakType === "bearish" && bullish) {
      return j;
    }
    // Dojis (close === open) are neither colour and are skipped.
  }
  return null;
}

function buildOrderBlock(
  candles: Candle[],
  obIndex: number,
  breakIndex: number,
  breakCandle: Candle,
  breakType: ObType,
  fvgs: FairValueGap[],
): OrderBlock {
  const ob = candles[obIndex];
  const bodyLow = Math.min(ob.open, ob.close);
  const bodyHigh = Math.max(ob.open, ob.close);
  const mid = (bodyLow + bodyHigh) / 2;

  let zoneLow = bodyLow;
  let zoneHigh = bodyHigh;
  let zoneType: ObZoneType = "body";

  // Wick zone: if the OB candle's wick overlaps any known FVG gap zone.
  for (const fvg of fvgs) {
    if (fvg.candleIndex > breakIndex) break; // not known yet (no lookahead)
    if (fvg.gapLow < ob.high && ob.low < fvg.gapHigh) {
      zoneLow = ob.low;
      zoneHigh = ob.high;
      zoneType = "wick";
      break;
    }
  }

  // Invalidation: a candle closes beyond 50% of the body.
  let invalid = false;
  let invalidatedBy: number | null = null;
  for (let j = obIndex + 1; j <= breakIndex; j++) {
    const close = candles[j].close;
    if (breakType === "bullish" && close < mid) {
      invalid = true;
      invalidatedBy = j;
      break;
    }
    if (breakType === "bearish" && close > mid) {
      invalid = true;
      invalidatedBy = j;
      break;
    }
  }

  return {
    type: breakType,
    candleIndex: obIndex,
    time: ob.time,
    zoneLow,
    zoneHigh,
    zoneType,
    invalid,
    invalidatedBy,
    breakCandleIndex: breakIndex,
    breakPrice: breakCandle.close,
    confirmed: true,
  };
}
