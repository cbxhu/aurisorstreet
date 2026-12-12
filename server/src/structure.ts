import { Candle, Swing, detectSwingAt } from "./swing";
export type { Candle };

export type BreakType = "bullish" | "bearish";

export interface StructureBreak {
  type: BreakType;
  /** Index of the candle whose close broke structure. */
  candleIndex: number;
  time: number;
  /** The breaking candle's close price. */
  price: number;
  /** The confirmed swing that was broken. */
  swing: Swing;
}

/**
 * Structure breaks, computed with no lookahead.
 *
 * Candles are processed in the order they close. When candle i closes:
 *   1. It is tested for a break against every swing confirmed *before* it
 *      closes (swings at candles <= i-2, confirmed no later than the previous
 *      candle). A bullish break occurs when the close is strictly above a
 *      confirmed swing high; a bearish break when the close is strictly below
 *      a confirmed swing low.
 *   2. Only the close counts — a wick piercing the level does not break
 *      structure.
 *   3. Candle i-1 is then confirmed (or not) as a swing now that its right
 *      neighbour (candle i) has closed.
 *
 * The last candle can break structure but can never itself be a confirmed
 * swing (it has no right neighbour yet). Every break reported at candle i
 * depends only on candles up to i, so results are causal: truncating the
 * history never changes an earlier break.
 */
export function detectStructureBreaks(candles: Candle[]): StructureBreak[] {
  const breaks: StructureBreak[] = [];
  const confirmed: Swing[] = [];

  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i];

    // 1. Break test against swings confirmed before this candle closes.
    for (const swing of confirmed) {
      if (swing.type === "high" && candle.close > swing.price) {
        breaks.push({
          type: "bullish",
          candleIndex: i,
          time: candle.time,
          price: candle.close,
          swing,
        });
      } else if (swing.type === "low" && candle.close < swing.price) {
        breaks.push({
          type: "bearish",
          candleIndex: i,
          time: candle.time,
          price: candle.close,
          swing,
        });
      }
    }

    // 2. Confirm candle i-1 as a swing now that candle i has closed.
    if (i >= 2) {
      const swing = detectSwingAt(candles, i - 1);
      if (swing) {
        confirmed.push(swing);
      }
    }
  }

  return breaks;
}
