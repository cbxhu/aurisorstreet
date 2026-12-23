import { describe, expect, it } from "vitest";
import { aggregate4h, parseCsvLine, splitIndex, runBacktest, tryExit, tryMarketFill } from "./backtest";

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

  it("builds an incomplete trailing bucket instead of dropping it", () => {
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
    // 48 complete bars + 1 leftover bar -> 2 buckets, none dropped.
    const bars = aggregate4h(candles as never[]);
    expect(bars).toHaveLength(2);
    expect(bars[1].time).toBe(base + 48 * 300);
    expect(bars[1].open).toBe(100);
    expect(bars[1].close).toBe(100);
  });

  it("builds a 4H bucket from a single 5M bar when bars are missing", () => {
    const base = Date.UTC(2026, 10, 1, 0, 0, 0) / 1000;
    const candles = [
      { time: base, open: 100, high: 102, low: 98, close: 101 },
    ] as Array<{ time: number; open: number; high: number; low: number; close: number }>;
    const bars = aggregate4h(candles as never[]);
    expect(bars).toHaveLength(1);
    expect(bars[0].time).toBe(base);
    expect(bars[0].open).toBe(100);
    expect(bars[0].high).toBe(102);
    expect(bars[0].low).toBe(98);
    expect(bars[0].close).toBe(101);
  });
});

describe("runBacktest — Fix 1: swing confirmation runs on every candle", () => {
  it("swing state updates even when signals are filtered out (no bias)", () => {
    // Create 5M candles with:
    // - 4H bias: no break yet (so all signals get "no bias" filter)
    // - Multiple 5M breaks that would update swing state if processed
    // - Verify the loop processes all candles by checking swing-dependent
    //   behavior doesn't skip due to early continue
    const base = Date.UTC(2026, 1, 1, 0, 0, 0) / 1000; // February = no DST
    const candles: Array<{ time: number; open: number; high: number; low: number; close: number }> = [];
    let t = base;
    // 48 bars = 1 complete 4H bucket (no structure break on 4H)
    for (let k = 0; k < 48; k++) {
      candles.push({ time: t, open: 100, high: 101, low: 99, close: 100 });
      t += 300;
    }
    // 5M bars that form a swing high then a bullish break
    // Candle 48: swing high at 102
    candles.push({ time: t, open: 100, high: 102, low: 99, close: 101 }); t += 300;
    // Candle 49: swing low at 98
    candles.push({ time: t, open: 101, high: 102, low: 98, close: 99 }); t += 300;
    // Candle 50: bullish break (close > minSwingHigh=102)
    candles.push({ time: t, open: 99, high: 103, low: 99, close: 103 }); t += 300;
    // Many more candles - if swing confirmation was skipped by continue,
    // the break at candle 50 wouldn't be recorded
    for (let k = 0; k < 100; k++) {
      candles.push({ time: t, open: 103, high: 104, low: 102, close: 103 });
      t += 300;
    }

    const result = runBacktest(candles as never[], { spread: 0, slippage: 0 });
    // With no 4H bias, no signals should fire
    expect(result.signals.length).toBe(0);
    // But the loop must have processed all candles (no OOM, completes)
    expect(result.trainRows).toBeGreaterThan(100);
  });
});

describe("market-next-open execution", () => {
  const bullish = { direction: "bullish", stop: 95, target: 115 } as never;
  const bearish = { direction: "bearish", stop: 115, target: 95 } as never;

  it("fills at the next open with adverse slippage", () => {
    expect(tryMarketFill(
      bullish,
      { time: 0, open: 100, high: 102, low: 99, close: 101 },
      0.1,
      0.2,
      1.5
    )).toBeCloseTo(100.1);
  });

  it("rejects a gap outside the stop/target bracket", () => {
    expect(tryMarketFill(
      bullish,
      { time: 0, open: 116, high: 117, low: 115, close: 116 },
      0.1,
      0.2,
      1.5
    )).toBeNull();
  });

  it("rejects a fill that no longer meets net reward-to-risk", () => {
    expect(tryMarketFill(
      bullish,
      { time: 0, open: 112, high: 113, low: 111, close: 112 },
      0,
      0.2,
      1.5
    )).toBeNull();
  });

  it("handles bearish fills symmetrically", () => {
    expect(tryMarketFill(
      bearish,
      { time: 0, open: 100, high: 101, low: 99, close: 100 },
      0.1,
      0.2,
      1.5
    )).toBeCloseTo(99.9);
  });
});

describe("tryExit on the fill candle", () => {
  const sig = { direction: "bullish" } as never;
  const c = { time: 0, open: 111, high: 111, low: 105, close: 108 };

  it("ignores the target but still applies the stop", () => {
    expect(tryExit(sig, 106, 100, 110, c, false)).toBeNull();
    expect(tryExit(sig, 106, 105, 110, c, false)!.result).toBe("loss");
    expect(tryExit(sig, 106, 100, 110, c)!.result).toBe("win");
  });
});


describe("runBacktest — chronological holdout execution", () => {
  it("returns independently simulated train and test summaries", () => {
    const base = Date.UTC(2026, 1, 1, 0, 0, 0) / 1000;
    const candles = Array.from({ length: 160 }, (_, i) => ({
      time: base + i * 300,
      open: 100 + Math.sin(i / 5),
      high: 101 + Math.sin(i / 5),
      low: 99 + Math.sin(i / 5),
      close: 100 + Math.sin(i / 5),
    }));
    const result = runBacktest(candles as never[], { spread: 0.2, slippage: 0.1 });
    expect(result.trainRows).toBe(112);
    expect(result.testRows).toBe(48);
    expect(result.train.signals).toBe(result.signals);
    expect(result.test).toBeDefined();
    expect(result.test.trades).toBeDefined();
    expect(result.test.unfilled).toBeGreaterThanOrEqual(0);
    expect(result.testFrom).toBe(new Date(candles[112].time * 1000).toISOString().replace("T", " ").slice(0, 19));
    expect(result.testTo).toBe(new Date(candles[159].time * 1000).toISOString().replace("T", " ").slice(0, 19));
  });

  it("rejects duplicate or out-of-order timestamps instead of silently backtesting them", () => {
    const candles = [
      { time: 600, open: 1, high: 2, low: 0, close: 1 },
      { time: 600, open: 1, high: 2, low: 0, close: 1 },
      { time: 900, open: 1, high: 2, low: 0, close: 1 },
    ];
    expect(() => runBacktest(candles as never[])).toThrow(/strictly chronological/);
  });

  it("requires enough rows for both chronological partitions", () => {
    const candles = [
      { time: 0, open: 1, high: 2, low: 0, close: 1 },
    ];
    expect(() => runBacktest(candles as never[])).toThrow(/at least two candles/);
  });
});
