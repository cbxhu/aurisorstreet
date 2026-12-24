import type { Candle } from "./swing";

/** Parse the uploaded UTC CSV format: timestamp_utc,open,high,low,close,volume. */
export function parseXauM1CsvLine(line: string): Candle | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("timestamp_utc")) return null;
  const parts = trimmed.split(",");
  if (parts.length < 5) throw new Error("Malformed XAUUSD M1 CSV row.");
  const timestamp = Date.parse(`${parts[0].replace(" ", "T")}Z`);
  const [open, high, low, close] = parts.slice(1, 5).map(Number);
  if (
    !Number.isFinite(timestamp) ||
    ![open, high, low, close].every(Number.isFinite) ||
    high < Math.max(open, close, low) ||
    low > Math.min(open, close, high)
  ) {
    throw new Error("Invalid timestamp or OHLC values in XAUUSD M1 CSV row.");
  }
  return { time: timestamp / 1000, open, high, low, close };
}

/** Aggregate observed M1 bars into UTC-aligned M5 bars without inventing gaps. */
export function aggregate5m(candles: Candle[]): Candle[] {
  const out: Candle[] = [];
  let current: Candle | null = null;
  let currentBucket = -1;
  let previousTime = -Infinity;

  for (const candle of candles) {
    if (candle.time <= previousTime) {
      throw new Error("XAUUSD M1 candles must be strictly chronological.");
    }
    previousTime = candle.time;
    const bucket = Math.floor(candle.time / 300) * 300;
    if (!current || bucket !== currentBucket) {
      if (current) out.push(current);
      currentBucket = bucket;
      current = { ...candle, time: bucket };
    } else {
      current.high = Math.max(current.high, candle.high);
      current.low = Math.min(current.low, candle.low);
      current.close = candle.close;
    }
  }
  if (current) out.push(current);
  return out;
}
