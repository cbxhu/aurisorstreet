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
 * 3-candle swing detection.
 *
 * A swing high forms when the middle candle's high is strictly higher than
 * both neighbours' highs. A swing low forms when the middle candle's low is
 * strictly lower than both neighbours' lows.
 *
 * A swing is usable only after candle 3 closes: a candle can only be judged a
 * swing once its right neighbour has closed, so the last candle in a stream is
 * never a swing, and fewer than 3 candles yields nothing. Every swing returned
 * here is confirmed (both neighbours exist and are closed).
 */
export function detectSwings(candles: Candle[]): Swing[] {
  const swings: Swing[] = [];
  for (let i = 1; i < candles.length - 1; i++) {
    const prev = candles[i - 1];
    const mid = candles[i];
    const next = candles[i + 1];

    if (mid.high > prev.high && mid.high > next.high) {
      swings.push({
        type: "high",
        candleIndex: i,
        price: mid.high,
        time: mid.time,
        confirmed: true,
      });
    } else if (mid.low < prev.low && mid.low < next.low) {
      swings.push({
        type: "low",
        candleIndex: i,
        price: mid.low,
        time: mid.time,
        confirmed: true,
      });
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
