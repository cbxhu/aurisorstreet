import { describe, expect, it } from "vitest";
import { aggregate4h, parseCsvLine, splitIndex } from "./backtest";

describe("parseCsvLine", () => {
  it("parses a stored UTC line (HistData fixed EST 18:00 was stored as 23:00 UTC)", () => {
    const c = parseCsvLine("20261101 230000;3869.055000;3896.584000;3869.055000;3894.745000;0");
    expect(c).not.toBeNull();
    expect(c!.time).toBe(Date.UTC(2026, 10, 1, 23, 0, 0) / 1000);
    expect(c!.open).toBe(3869.055);
    expect(c!.high).toBe(3896.584);
    expect(c!.low).toBe(3869.055);
    expect(c!.close).toBe(3894.745);
  });

  it("converts across midnight (23:55 EST -> 04:55 UTC next day)", () => {
    const c = parseCsvLine("20261103 045500;1;2;3;4;0");
    expect(c!.time).toBe(Date.UTC(2026, 10, 3, 4, 55, 0) / 1000);
  });

  it("rejects malformed lines", () => {
    expect(parseCsvLine("garbage")).toBeNull();
    expect(parseCsvLine("20261101 180000;1;2")).toBeNull();
  });
});

describe("splitIndex", () => {
  it("splits at 70%, leaving the last 30% untouched", () => {
    expect(splitIndex(2760)).toBe(1932);
    expect(splitIndex(100)).toBe(70);
    expect(splitIndex(3)).toBe(2);
  });
});

describe("aggregate4h", () => {
  it("keeps only complete 48-bar buckets", () => {
    const base = Date.UTC(2026, 10, 1, 0, 0, 0) / 1000;
    const candles: Array<{ time: number; open: number; high: number; low: number; close: number }> = [];
    for (let k = 0; k < 48; k++) {
      candles.push({
        time: base + k * 300,
        open: 100 + k * 0.1,
        high: 101 + k * 0.1,
        low: 99 + k * 0.1,
        close: 100 + k * 0.1,
      });
    }
    const bars = aggregate4h(candles as never[]);
    expect(bars).toHaveLength(1);
    expect(bars[0].time).toBe(base);
    expect(bars[0].open).toBe(100);
    expect(bars[0].high).toBe(101 + 47 * 0.1);
    expect(bars[0].low).toBe(99);
    expect(bars[0].close).toBe(100 + 47 * 0.1);
  });

  it("drops an incomplete trailing bucket", () => {
    const base = Date.UTC(2026, 10, 1, 0, 0, 0) / 1000;
    const candles: Array<{ time: number; open: number; high: number; low: number; close: number }> = [];
    for (let k = 0; k < 49; k++) {
      candles.push({
        time: base + k * 300,
        open: 100,
        high: 101,
        low: 99,
        close: 100,
      });
    }
    expect(aggregate4h(candles as never[])).toHaveLength(1);
  });
});
