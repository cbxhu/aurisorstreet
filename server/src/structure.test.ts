import { describe, it, expect } from "vitest";
import { Candle, detectStructureBreaks } from "./structure";
import { detectSwings } from "./swing";

function candle(time: number, close: number, high: number, low: number): Candle {
  return { time, open: close, high, low, close };
}

function swing(
  type: "high" | "low",
  candleIndex: number,
  price: number,
  time: number
): ReturnType<typeof detectSwings>[number] {
  return { type, candleIndex, price, time, confirmed: true };
}

describe("detectStructureBreaks (close only, no lookahead)", () => {
  it("returns no breaks with fewer than 4 candles", () => {
    expect(detectStructureBreaks([])).toEqual([]);
    expect(
      detectStructureBreaks([
        candle(1, 100, 101, 99),
        candle(2, 105, 106, 104),
        candle(3, 101, 102, 100),
      ])
    ).toEqual([]); // swing at 1 confirmed only after candle 2 closes; no close after it yet
  });

  it("detects bullish breaks when close exceeds a confirmed swing high", () => {
    const candles = [
      candle(1, 100, 100, 99), // 0
      candle(2, 105, 105, 104), // 1: swing high at 105
      candle(3, 101, 102, 100), // 2: confirms swing at 1
      candle(4, 106, 106, 101), // 3: close 106 > 105 → bullish break
      candle(5, 107, 107, 106), // 4: close 107 > 105 → bullish break
    ];
    expect(detectStructureBreaks(candles)).toEqual([
      {
        type: "bullish",
        candleIndex: 3,
        time: 4,
        price: 106,
        swing: swing("high", 1, 105, 2),
      },
      {
        type: "bullish",
        candleIndex: 4,
        time: 5,
        price: 107,
        swing: swing("high", 1, 105, 2),
      },
    ]);
  });

  it("detects a bearish break when close falls below a confirmed swing low", () => {
    const candles = [
      candle(1, 100, 101, 100), // 0
      candle(2, 95, 96, 94), // 1: swing low at 94
      candle(3, 99, 100, 98), // 2: confirms swing at 1
      candle(4, 93, 95, 92), // 3: close 93 < 94 → bearish break
    ];
    expect(detectStructureBreaks(candles)).toEqual([
      {
        type: "bearish",
        candleIndex: 3,
        time: 4,
        price: 93,
        swing: swing("low", 1, 94, 2),
      },
    ]);
  });

  it("wick alone does not break structure — only the close counts", () => {
    const candles = [
      candle(1, 100, 100, 99), // 0
      candle(2, 105, 105, 104), // 1: swing high at 105
      candle(3, 101, 102, 100), // 2: confirms swing at 1
      candle(4, 101, 106, 100), // 3: high 106 pierces level, close 101 does not
      candle(5, 107, 107, 106), // 4: close breaks
    ];
    expect(detectStructureBreaks(candles)).toEqual([
      {
        type: "bullish",
        candleIndex: 4,
        time: 5,
        price: 107,
        swing: swing("high", 1, 105, 2),
      },
    ]);
  });

  it("a close exactly at the swing level is not a break (strictly beyond)", () => {
    const candles = [
      candle(1, 100, 100, 99), // 0
      candle(2, 105, 105, 104), // 1: swing high at 105
      candle(3, 101, 102, 100), // 2: confirms swing at 1
      candle(4, 105, 106, 101), // 3: close 105 == 105 → not beyond
    ];
    expect(detectStructureBreaks(candles)).toEqual([]);
  });

  it("a close that pierces the level invalidates the candidate swing instead of breaking it", () => {
    const candles = [
      candle(1, 100, 100, 99), // 0
      candle(2, 105, 105, 100), // 1: candidate swing high at 105
      candle(3, 107, 107, 100), // 2: close 107 > 105, but high 107 > 105 invalidates swing at 1
      candle(4, 108, 108, 106), // 3: nothing confirmed → no break
    ];
    expect(detectSwings(candles)).toEqual([]);
    expect(detectStructureBreaks(candles)).toEqual([]);
  });

  it("a close above a confirmed swing low is not a bearish break", () => {
    const candles = [
      candle(1, 100, 101, 100), // 0
      candle(2, 95, 96, 94), // 1: swing low at 94
      candle(3, 99, 100, 98), // 2: confirms swing at 1
      candle(4, 105, 106, 99), // 3: close above swing low → no break
    ];
    expect(detectStructureBreaks(candles)).toEqual([]);
  });

  it("breaks multiple swings in order as candles close", () => {
    const candles = [
      candle(1, 100, 100, 99), // 0
      candle(2, 105, 105, 104), // 1: swing high 105
      candle(3, 101, 102, 100), // 2: confirms swing high at 1
      candle(4, 96, 97, 94), // 3: swing low 94 candidate
      candle(5, 99, 100, 98), // 4: confirms swing low at 3
      candle(6, 107, 107, 106), // 5: close 107 > 105 → bullish break vs swing high
      candle(7, 93, 95, 92), // 6: close 93 < 94 → bearish break vs swing low
    ];
    const breaks = detectStructureBreaks(candles);
    expect(breaks.map((b) => ({ type: b.type, candleIndex: b.candleIndex, price: b.price }))).toEqual([
      { type: "bullish", candleIndex: 5, price: 107 },
      { type: "bearish", candleIndex: 6, price: 93 },
    ]);
    expect(breaks[0].swing).toEqual(swing("high", 1, 105, 2));
    expect(breaks[1].swing).toEqual(swing("low", 3, 94, 4));
  });

  it("results are causal: a prefix history reports exactly its own breaks", () => {
    const full = [
      candle(1, 100, 100, 99), // 0
      candle(2, 105, 105, 104), // 1: swing high 105
      candle(3, 101, 102, 100), // 2: confirms swing high at 1
      candle(4, 106, 106, 101), // 3: break at 3
      candle(5, 107, 107, 106), // 4: break at 4
    ];
    const allBreaks = detectStructureBreaks(full);
    expect(allBreaks.map((b) => b.candleIndex)).toEqual([3, 4]);

    for (let n = 1; n <= full.length; n++) {
      const prefixBreaks = detectStructureBreaks(full.slice(0, n));
      expect(prefixBreaks).toEqual(allBreaks.filter((b) => b.candleIndex < n));
    }
  });

  it("every break references a swing returned by detectSwings", () => {
    const candles = [
      candle(1, 100, 100, 99),
      candle(2, 105, 105, 100),
      candle(3, 101, 102, 98),
      candle(4, 107, 107, 97),
    ];
    const breaks = detectStructureBreaks(candles);
    const swings = detectSwings(candles);
    expect(swings).toEqual([swing("high", 1, 105, 2)]);
    expect(breaks).toHaveLength(1);
    expect(breaks[0].swing).toEqual(swings[0]);
    expect(breaks[0]).toEqual({
      type: "bullish",
      candleIndex: 3,
      time: 4,
      price: 107,
      swing: swings[0],
    });
  });
});
