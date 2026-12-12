import { describe, expect, it } from "vitest";
import { Candle, detectLiquiditySweeps, LiquiditySweep } from "./liquidity";

function c(time: number, open: number, high: number, low: number, close: number): Candle {
  return { time, open, high, low, close };
}

describe("detectLiquiditySweeps", () => {
  it("detects a buy-side sweep: wick above confirmed swing high, close back inside", () => {
    const candles: Candle[] = [
      c(1, 100, 100, 99, 100),
      c(2, 100, 105, 100, 104), // swing high at idx 1 (price 105) confirmed after candle 3
      c(3, 103, 103, 102, 102),
      c(4, 104, 106, 101, 104), // wick 106 > 105, close 104 <= 105 -> buy-side sweep at idx 3
    ];

    const sweeps = detectLiquiditySweeps(candles);
    expect(sweeps).toEqual([
      {
        side: "buy-side",
        candleIndex: 3,
        time: 4,
        wickPrice: 106,
        level: 105,
        close: 104,
        atr: expect.any(Number),
      },
    ]);
  });

  it("detects a sell-side sweep: wick below confirmed swing low, close back inside", () => {
    const candles: Candle[] = [
      c(1, 100, 100, 99, 100),
      c(2, 100, 105, 100, 104),
      c(3, 103, 103, 102, 102), // confirms swing high at 1
      c(4, 104, 106, 101, 104),
      c(5, 104, 104, 90, 93),
      c(6, 93, 95, 91, 91), // confirms swing low at 4 (price 90) after this candle closes
      c(7, 92, 94, 88, 91), // wick 88 < 90, close 91 >= 90 -> sell-side sweep at idx 6
    ];

    const sweeps = detectLiquiditySweeps(candles);
    expect(sweeps.map((s) => ({ side: s.side, candleIndex: s.candleIndex, level: s.level }))).toEqual([
      { side: "buy-side", candleIndex: 3, level: 105 },
      { side: "sell-side", candleIndex: 6, level: 90 },
    ]);
  });

  it("does not sweep when the close stays beyond the level (structure break instead)", () => {
    const candles: Candle[] = [
      c(1, 100, 100, 99, 100),
      c(2, 100, 105, 100, 104),
      c(3, 103, 103, 102, 102), // confirms swing high at 1 (price 105)
      c(4, 104, 107, 103, 106), // close 106 > 105: break, not a sweep
    ];

    expect(detectLiquiditySweeps(candles)).toEqual([]);
  });

  it("detects a buy-side sweep of equal highs within 0.1 x ATR (no swings)", () => {
    const candles: Candle[] = [
      c(1, 100, 100, 99.5, 100),
      c(2, 100, 100, 99.5, 100), // equal high with candle 1
      c(3, 100, 100.05, 99, 99.9), // tiny wick above the equal high, close back inside
    ];

    const sweeps = detectLiquiditySweeps(candles);
    expect(sweeps).toEqual([
      {
        side: "buy-side",
        candleIndex: 2,
        time: 3,
        wickPrice: 100.05,
        level: 100,
        close: 99.9,
        atr: expect.any(Number),
      },
    ]);
  });

  it("does not sweep when the equal high is beyond 0.1 x ATR", () => {
    const candles: Candle[] = [
      c(1, 100, 100, 99.5, 100),
      c(2, 100, 100, 99.5, 100),
      c(3, 100, 100.2, 99, 99.9), // 0.2 away, wider than 0.1 x ATR
    ];

    expect(detectLiquiditySweeps(candles)).toEqual([]);
  });

  it("returns nothing with fewer than 3 candles (no confirmed swings)", () => {
    const candles: Candle[] = [
      c(1, 100, 105, 99, 104), // wick above... nothing confirmed yet
      c(2, 104, 106, 100, 101),
    ];

    expect(detectLiquiditySweeps(candles)).toEqual([]);
  });

  it("sweep of a sell-side equal low within 0.1 x ATR", () => {
    const candles: Candle[] = [
      c(1, 100, 100.5, 99, 100),
      c(2, 100, 100.5, 99, 100), // equal low with candle 1
      c(3, 100, 101, 98.95, 100.1), // tiny wick below equal low, close back inside
    ];

    const sweeps = detectLiquiditySweeps(candles);
    expect(sweeps).toEqual([
      {
        side: "sell-side",
        candleIndex: 2,
        time: 3,
        wickPrice: 98.95,
        level: 99,
        close: 100.1,
        atr: expect.any(Number),
      },
    ]);
  });
});
