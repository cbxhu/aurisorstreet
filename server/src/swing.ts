export type SwingType = "high" | "low";

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface Swing {
  type: SwingType;
  candleIndex: number;
  price: number;
  time: number;
  confirmed: boolean;
}

/**
 * 3-candle swing judgment for a single candle index.
 *
 * A swing high forms when the middle candle's high is strictly higher than
 * both neighbours' highs. A swing low forms when the middle candle's low is
 * strictly lower than both neighbours' lows.
 *
 * Candle i can only be judged once its right neighbour (candle i+1) has
 * closed, so the first and last candles are never swings. Every swing
 * returned here is confirmed (both neighbours exist and are closed).
 * No lookahead beyond the immediate right neighbour.
 */
export function detectSwingAt(candles: Candle[], i: number): Swing | null {
  if (i < 1 || i >= candles.length - 1) {
    return null;
  }
  const prev = candles[i - 1];
  const mid = candles[i];
  const next = candles[i + 1];

  if (mid.high > prev.high && mid.high > next.high) {
    return {
      type: "high",
      candleIndex: i,
      price: mid.high,
      time: mid.time,
      confirmed: true,
    };
  }
  if (mid.low < prev.low && mid.low < next.low) {
    return {
      type: "low",
      candleIndex: i,
      price: mid.low,
      time: mid.time,
      confirmed: true,
    };
  }
  return null;
}

/**
 * 3-candle swing detection over a closed-candle history.
 *
 * Returns every confirmed swing. Usable only after candle 3 closes: fewer
 * than 3 candles yields nothing, and the last candle is never a swing.
 */
export function detectSwings(candles: Candle[]): Swing[] {
  const swings: Swing[] = [];
  for (let i = 1; i < candles.length - 1; i++) {
    const swing = detectSwingAt(candles, i);
    if (swing) {
      swings.push(swing);
    }
  }
  return swings;
}

/**
 * Latest confirmed swing, usable only after candle 3 closes.
 *
 * Returns null while fewer than 3 candles have closed. Otherwise evaluates the
 * second-to-last candle against its neighbours (the last candle is the right
 * neighbour that must close first, so it is never itself a swing).
 */
export function detectLatestSwing(candles: Candle[]): Swing | null {
  if (candles.length < 3) {
    return null;
  }
  return detectSwings(candles).pop() ?? null;
}
