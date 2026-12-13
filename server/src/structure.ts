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
 * Incremental structure state, shared by every consumer. Only the MOST RECENT
 * confirmed swing high and swing low can be broken, each one only once, and
 * only by a close. No lookahead.
 */
export class StructureTracker {
  /** Every confirmed swing so far, in candle order. */
  readonly swings: Swing[] = [];
  private high: Swing | null = null;
  private low: Swing | null = null;

  /** Call once for each candle index, in order, when that candle closes. */
  update(candles: Candle[], i: number): StructureBreak[] {
    const { close, time } = candles[i];
    const out: StructureBreak[] = [];
    if (this.high && close > this.high.price) {
      out.push({ type: "bullish", candleIndex: i, time, price: close, swing: this.high });
      this.high = null;
    }
    if (this.low && close < this.low.price) {
      out.push({ type: "bearish", candleIndex: i, time, price: close, swing: this.low });
      this.low = null;
    }
    // Candle i-1 can be judged now that candle i has closed.
    const swing = i >= 2 ? detectSwingAt(candles, i - 1) : null;
    if (swing) {
      this.swings.push(swing);
      if (swing.type === "high") this.high = swing;
      else this.low = swing;
    }
    return out;
  }
}

export function detectStructureBreaks(candles: Candle[]): StructureBreak[] {
  const tracker = new StructureTracker();
  return candles.flatMap((_, i) => tracker.update(candles, i));
}
