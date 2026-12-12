import { describe, it, expect } from "vitest";
import { Candle, detectSwings, detectLatestSwing } from "./swing";

function candle(time: number, close: number, high: number, low: number): Candle {
  return { time, open: close, high, low, close };
}

describe("detectSwings (3-candle rule)", () => {
  it("returns nothing with fewer than 3 candles", () => {
    expect(detectSwings([])).toEqual([]);
    expect(detectSwings([candle(1, 100, 101, 99)])).toEqual([]);
    expect(
      detectSwings([
        candle(1, 100, 101, 99),
        candle(2, 105, 106, 104),
      ])
    ).toEqual([]);
  });

  it("detects a swing high at the middle candle of 3", () => {
    const candles = [
      candle(1, 100, 100, 99),
      candle(2, 105, 105, 104), // middle high exceeds both neighbours
      candle(3, 101, 102, 100),
    ];
    expect(detectSwings(candles)).toEqual([
      { type: "high", candleIndex: 1, price: 105, time: 2, confirmed: true },
    ]);
  });

  it("detects a swing low at the middle candle of 3", () => {
    const candles = [
      candle(1, 100, 101, 100),
      candle(2, 95, 96, 94), // middle low below both neighbours
      candle(3, 99, 100, 98),
    ];
    expect(detectSwings(candles)).toEqual([
      { type: "low", candleIndex: 1, price: 94, time: 2, confirmed: true },
    ]);
  });

  it("detects swing high then swing low in a longer history", () => {
    const candles = [
      candle(1, 100, 100, 99),
      candle(2, 105, 105, 104), // swing high
      candle(3, 101, 102, 100),
      candle(4, 96, 97, 94), // swing low
      candle(5, 100, 101, 99),
    ];
    expect(detectSwings(candles)).toEqual([
      { type: "high", candleIndex: 1, price: 105, time: 2, confirmed: true },
      { type: "low", candleIndex: 3, price: 94, time: 4, confirmed: true },
    ]);
  });

  it("uses strict inequalities: equal neighbour highs are not a swing", () => {
    const candles = [
      candle(1, 100, 105, 99), // equal high
      candle(2, 105, 105, 104),
      candle(3, 101, 105, 100), // equal high
    ];
    expect(detectSwings(candles)).toEqual([]);
  });

  it("uses strict inequalities: equal neighbour lows are not a swing", () => {
    const candles = [
      candle(1, 100, 101, 94), // equal low
      candle(2, 95, 96, 94),
      candle(3, 99, 100, 94), // equal low
    ];
    expect(detectSwings(candles)).toEqual([]);
  });

  it("never reports the last candle as a swing", () => {
    const candles = [
      candle(1, 100, 100, 99),
      candle(2, 105, 105, 104), // swing high
      candle(3, 101, 102, 100), // last candle: never a swing, no right neighbour
    ];
    expect(detectSwings(candles)).toEqual([
      { type: "high", candleIndex: 1, price: 105, time: 2, confirmed: true },
    ]);
  });

  it("every returned swing is confirmed", () => {
    const candles = [
      candle(1, 100, 100, 99),
      candle(2, 105, 105, 104),
      candle(3, 101, 102, 100),
    ];
    for (const swing of detectSwings(candles)) {
      expect(swing.confirmed).toBe(true);
    }
  });
});

describe("detectLatestSwing (usable only after candle 3 closes)", () => {
  it("returns null with 0, 1 or 2 candles", () => {
    expect(detectLatestSwing([])).toBeNull();
    expect(detectLatestSwing([candle(1, 100, 101, 99)])).toBeNull();
    expect(
      detectLatestSwing([
        candle(1, 100, 101, 99),
        candle(2, 105, 106, 104),
      ])
    ).toBeNull();
  });

  it("returns a swing once candle 3 closes (index 1 is the latest)", () => {
    const candles = [
      candle(1, 100, 100, 99),
      candle(2, 105, 105, 104),
      candle(3, 101, 102, 100),
    ];
    expect(detectLatestSwing(candles)).toEqual({
      type: "high",
      candleIndex: 1,
      price: 105,
      time: 2,
      confirmed: true,
    });
  });

  it("returns null for latest when the last two candles show no swing", () => {
    const candles = [
      candle(1, 100, 100, 99),
      candle(2, 101, 102, 100),
      candle(3, 102, 103, 101), // monotonic rise: no swing at index 2
    ];
    expect(detectLatestSwing(candles)).toBeNull();
  });
});
