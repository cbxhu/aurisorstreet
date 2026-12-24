import { describe, expect, it } from "vitest";
import { aggregate5m, parseXauM1CsvLine } from "./xauData";

describe("XAUUSD M1 CSV parsing", () => {
  it("parses the uploaded UTC CSV format", () => {
    expect(parseXauM1CsvLine("2026-01-01 00:01:00,4323.1,4324.2,4322.9,4324.0,0")).toEqual({
      time: Date.UTC(2026, 0, 1, 0, 1) / 1000,
      open: 4323.1,
      high: 4324.2,
      low: 4322.9,
      close: 4324.0,
    });
  });

  it("skips the header and blank lines", () => {
    expect(parseXauM1CsvLine("timestamp_utc,open,high,low,close,volume")).toBeNull();
    expect(parseXauM1CsvLine("  ")).toBeNull();
  });

  it("rejects invalid OHLC and timestamps", () => {
    expect(() => parseXauM1CsvLine("bad,1,2,0,1,0")).toThrow(/Invalid timestamp/);
    expect(() => parseXauM1CsvLine("2026-01-01 00:00:00,1,0,2,1,0")).toThrow(/Invalid timestamp/);
  });
});

describe("M1 to M5 aggregation", () => {
  it("aggregates observed candles into UTC-aligned buckets", () => {
    const base = Date.UTC(2026, 0, 1, 0, 0) / 1000;
    const bars = aggregate5m([
      { time: base + 60, open: 10, high: 12, low: 9, close: 11 },
      { time: base + 120, open: 11, high: 13, low: 10, close: 12 },
      { time: base + 360, open: 12, high: 14, low: 11, close: 13 },
    ]);
    expect(bars).toEqual([
      { time: base, open: 10, high: 13, low: 9, close: 12 },
      { time: base + 300, open: 12, high: 14, low: 11, close: 13 },
    ]);
  });

  it("does not synthesize missing minutes and rejects duplicate timestamps", () => {
    const base = Date.UTC(2026, 0, 1) / 1000;
    expect(() => aggregate5m([
      { time: base, open: 1, high: 2, low: 0, close: 1 },
      { time: base, open: 1, high: 2, low: 0, close: 1 },
    ])).toThrow(/strictly chronological/);
  });
});
