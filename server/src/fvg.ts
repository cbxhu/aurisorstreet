import { Candle } from "./swing";
export type { Candle };

export type FvgType = "bullish" | "bearish";

export interface FairValueGap {
  type: FvgType;
  /** Index of candle 3, whose close completes the pattern. */
  candleIndex: number;
  time: number;
  /** Candle 1 high / low and candle 3 high / low that define the gap. */
  candle1High: number;
  candle1Low: number;
  candle3High: number;
  candle3Low: number;
  /** Gap zone: bullish = [candle1.high, candle3.low], bearish = [candle3.high, candle1.low]. */
  gapHigh: number;
  gapLow: number;
  /** Candle 3 close, tested against candle 2's high-low range. */
  close: number;
  /** True when candle 3 closed outside candle 2's range: a break away gap, not an entry zone. */
  breakAway: boolean;
  confirmed: boolean;
}

/**
 * Fair Value Gap (FVG) detection for a single candle-3 index, with no lookahead.
 *
 * Three consecutive closed candles (i-2, i-1, i) are needed; all are known
 * when candle i closes, so the result is fully causal.
 *
 *   - Bullish FVG: candle 3 low > candle 1 high. Gap zone = [candle1.high, candle3.low].
 *   - Bearish FVG: candle 3 high < candle 1 low. Gap zone = [candle3.high, candle1.low].
 *
 * Candle 3 must CLOSE within candle 2's high-low range
 * (candle2.low <= close <= candle2.high). Otherwise it is a break away gap
 * and not an entry zone — reported with breakAway: true.
 *
 * The first two candles can never be candle 3, and the last candle in the
 * history can complete an FVG (no further candle is needed).
 */
export function detectFvgAt(candles: Candle[], i: number): FairValueGap | null {
  if (i < 2 || i >= candles.length) {
    return null;
  }
  const c1 = candles[i - 2];
  const c2 = candles[i - 1];
  const c3 = candles[i];

  const closeInRange = c3.close >= c2.low && c3.close <= c2.high;
  const breakAway = !closeInRange;

  if (c3.low > c1.high) {
    return {
      type: "bullish",
      candleIndex: i,
      time: c3.time,
      candle1High: c1.high,
      candle1Low: c1.low,
      candle3High: c3.high,
      candle3Low: c3.low,
      gapHigh: c3.low,
      gapLow: c1.high,
      close: c3.close,
      breakAway,
      confirmed: true,
    };
  }
  if (c3.high < c1.low) {
    return {
      type: "bearish",
      candleIndex: i,
      time: c3.time,
      candle1High: c1.high,
      candle1Low: c1.low,
      candle3High: c3.high,
      candle3Low: c3.low,
      gapHigh: c1.low,
      gapLow: c3.high,
      close: c3.close,
      breakAway,
      confirmed: true,
    };
  }
  return null;
}

/**
 * All FVGs in a closed-candle history (entry zones and break away gaps),
 * indexed by candle 3. No lookahead: truncating the history never changes
 * an earlier FVG.
 */
export function detectFvg(candles: Candle[]): FairValueGap[] {
  const fvgs: FairValueGap[] = [];
  for (let i = 2; i < candles.length; i++) {
    const fvg = detectFvgAt(candles, i);
    if (fvg) {
      fvgs.push(fvg);
    }
  }
  return fvgs;
}

/** Only FVGs that are valid entry zones — candle 3 closed inside candle 2's range. */
export function detectFvgEntries(candles: Candle[]): FairValueGap[] {
  return detectFvg(candles).filter((fvg) => !fvg.breakAway);
}
