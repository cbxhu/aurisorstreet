export interface Candle {
  open: number;
  high: number;
  low: number;
  close: number;
  timestamp: number;
}

export type SwingType = 'high' | 'low' | 'none';

export interface Swing {
  type: SwingType;
  /** Index of the swing candle in the input array (the middle candle of the 3-candle window). */
  candleIndex: number;
  /** The swing price: high price for 'high', low price for 'low'. */
  price: number;
  /** True only when the swing is confirmed by the next candle's close. */
  confirmed: boolean;
}

/**
 * Detect all swings in a closed-candle history using the 3-candle rule.
 *
 * A swing high at candle i:  candles[i].high > candles[i-1].high && candles[i].high > candles[i+1].high
 * A swing low  at candle i:  candles[i].low  < candles[i-1].low  && candles[i].low  < candles[i+1].low
 *
 * A candle can only be a swing when it has both a previous and a next candle.
 * The last candle in the array is never a swing — the next candle must close
 * before the swing can be confirmed. Therefore every returned swing is confirmed.
 *
 * @param candles - array of closed candles, oldest first
 * @returns array of confirmed swings, in chronological order
 */
export function detectSwings(candles: Candle[]): Swing[] {
  const swings: Swing[] = [];
  if (candles.length < 3) return swings;

  for (let i = 1; i < candles.length - 1; i++) {
    const prev = candles[i - 1];
    const curr = candles[i];
    const next = candles[i + 1];

    if (curr.high > prev.high && curr.high > next.high) {
      swings.push({ type: 'high', candleIndex: i, price: curr.high, confirmed: true });
    }
    if (curr.low < prev.low && curr.low < next.low) {
      swings.push({ type: 'low', candleIndex: i, price: curr.low, confirmed: true });
    }
  }

  return swings;
}

/**
 * Check whether the most recently closed candle confirms a swing on the previous candle.
 *
 * Usable only after candle 3 closes: requires at least 3 closed candles.
 * Examines candles[candles.length - 2] (the middle candle of the last 3).
 *
 * @param candles - array of closed candles, oldest first
 * @returns the confirmed swing on the second-to-last candle, or null if none
 */
export function detectLatestSwing(candles: Candle[]): Swing | null {
  if (candles.length < 3) return null;

  const n = candles.length;
  const prev = candles[n - 3];
  const curr = candles[n - 2];
  const next = candles[n - 1];

  if (curr.high > prev.high && curr.high > next.high) {
    return { type: 'high', candleIndex: n - 2, price: curr.high, confirmed: true };
  }
  if (curr.low < prev.low && curr.low < next.low) {
    return { type: 'low', candleIndex: n - 2, price: curr.low, confirmed: true };
  }

  return null;
}
