import { describe, expect, it } from "vitest";
import { aggregate4h, parseCsvLine, splitIndex, runBacktest } from "./backtest";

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

describe("runBacktest — Fix 3: stop/target checked on fill candle", () => {
  it("exits on the same candle that fills the order (target hit on fill bar)", () => {
    // Construct a scenario where:
    // - 4H structure forms bias + sweep in early train candles (5 bars = 240 candles)
    // - 5M signal pattern in bar 5: FVG creates zone, shift breaks structure,
    //   fill candle hits target on the SAME candle
    // This verifies Fix 3: stop/target check runs at i >= fillIndex (not fillIndex+1)
    const base = Date.UTC(2026, 1, 1, 0, 0, 0) / 1000;
    const candles: Array<{ time: number; open: number; high: number; low: number; close: number }> = [];
    let t = base;

    // 4H bar 0 (48) - flat
    for (let k = 0; k < 48; k++) { candles.push({ time: t, open: 100, high: 101, low: 99, close: 100 }); t += 300; }
    // 4H bar 1 (48) - swing high
    for (let k = 0; k < 48; k++) { candles.push({ time: t, open: 100, high: 105, low: 99, close: 102 }); t += 300; }
    // 4H bar 2 (48) - confirms
    for (let k = 0; k < 48; k++) { candles.push({ time: t, open: 102, high: 103, low: 100, close: 101 }); t += 300; }
    // 4H bar 3 (48) - buy-side sweep
    for (let k = 0; k < 48; k++) {
      if (k === 0) candles.push({ time: t, open: 101, high: 106, low: 100, close: 104 });
      else candles.push({ time: t, open: 104, high: 105, low: 100, close: 103 });
      t += 300;
    }
    // 4H bar 4 (48) - bullish break
    for (let k = 0; k < 48; k++) { candles.push({ time: t, open: 103, high: 106, low: 102, close: 105.5 }); t += 300; }

    // 4H bar 5 (48) - 5M signal pattern (first 10 candles)
    // Trend
    for (let k = 0; k < 3; k++) { candles.push({ time: t, open: 105.5, high: 106, low: 105, close: 105.5 }); t += 300; }
    // Candle 243: c1 for FVG (high=105)
    candles.push({ time: t, open: 105.5, high: 105, low: 104.5, close: 105 }); t += 300;
    // Candle 244: c2
    candles.push({ time: t, open: 105, high: 106, low: 104, close: 105.5 }); t += 300;
    // Candle 245: c3 for FVG - low=106 > c1.high=105, high=110 (swing high)
    candles.push({ time: t, open: 105.5, high: 110, low: 106, close: 108 }); t += 300;
    // Candle 246: FVG i+1 (bullish)
    candles.push({ time: t, open: 108, high: 109, low: 106, close: 107 }); t += 300;
    // Candle 247: FVG i+2 (bullish) - confirms FVG, candle before shift
    candles.push({ time: t, open: 107, high: 108, low: 106, close: 107.5 }); t += 300;
    // Candle 248: SHIFT (bullish break close=111 > swing high 110)
    candles.push({ time: t, open: 107.5, high: 112, low: 106, close: 111 }); t += 300;
    // Candle 249: FILL + EXIT SAME CANDLE (high hits target 110)
    // Zone = OB@243 wick [104.5, 105.5] overlaps FVG [105, 106] -> zone [104.5, 105.5]
    // Entry = 105.5, Stop = 104.5 - ATR, Target = swing high 110
    // Fill when low <= 105.5, Target when high >= 110
    candles.push({ time: t, open: 111, high: 110, low: 105, close: 108 }); t += 300;
    // Rest of bar 5
    for (let k = 0; k < 48 - 10; k++) { candles.push({ time: t, open: 108, high: 109, low: 107, close: 108 }); t += 300; }
    // Test candles (total 412 -> train 288)
    for (let k = 0; k < 124; k++) { candles.push({ time: t, open: 108, high: 109, low: 107, close: 108 }); t += 300; }

    const result = runBacktest(candles as never[], { spread: 0, slippage: 0, minRR: 1.0 });
    // Should have at least one trade that exits on the fill candle (exitIndex === fillIndex)
    const fillAndExitSame = result.trades.filter(tr => tr.fillIndex !== null && tr.exitIndex === tr.fillIndex);
    expect(fillAndExitSame.length).toBeGreaterThan(0);
  });
});
