import { describe, expect, it } from "vitest";
import { Candle, detectFvg, detectFvgAt, detectFvgEntries, FairValueGap } from "./fvg";

function c(time: number, open: number, high: number, low: number, close: number): Candle {
  return { time, open, high, low, close };
}

function expectEntry(fvg: FairValueGap | null, type: FairValueGap["type"], index: number, gapLow: number, gapHigh: number) {
  expect(fvg).not.toBeNull();
  expect(fvg!.type).toBe(type);
  expect(fvg!.candleIndex).toBe(index);
  expect(fvg!.gapLow).toBe(gapLow);
  expect(fvg!.gapHigh).toBe(gapHigh);
  expect(fvg!.breakAway).toBe(false);
  expect(fvg!.confirmed).toBe(true);
}

describe("detectFvg", () => {
  it("detects a bullish FVG: candle 3 low > candle 1 high, close inside candle 2's range", () => {
    const candles: Candle[] = [
      c(1, 100, 100, 99, 100), // candle 1: high 100
      c(2, 100, 105, 95, 104), // candle 2: range [95, 105]
      c(3, 102, 103, 101, 100), // candle 3: low 101 > 100, close 100 within [95, 105]
    ];

    expectEntry(detectFvgAt(candles, 2), "bullish", 2, 100, 101);
    expect(detectFvg(candles)).toEqual([
      {
        type: "bullish",
        candleIndex: 2,
        time: 3,
        candle1High: 100,
        candle1Low: 99,
        candle3High: 103,
        candle3Low: 101,
        gapHigh: 101,
        gapLow: 100,
        close: 100,
        breakAway: false,
        confirmed: true,
      },
    ]);
  });

  it("detects a bearish FVG: candle 3 high < candle 1 low, close inside candle 2's range", () => {
    const candles: Candle[] = [
      c(1, 100, 101, 100, 100), // candle 1: low 100
      c(2, 100, 105, 95, 96),   // candle 2: range [95, 105]
      c(3, 98, 99, 97, 99),     // candle 3: high 99 < 100, close 99 within [95, 105]
    ];

    expectEntry(detectFvgAt(candles, 2), "bearish", 2, 99, 100);
    expect(detectFvgEntries(candles)).toHaveLength(1);
  });

  it("returns no FVG when the candles overlap (no gap)", () => {
    const candles: Candle[] = [
      c(1, 100, 105, 99, 104),
      c(2, 104, 106, 100, 101),
      c(3, 101, 103, 100, 102), // low 100 not > 105; high 103 not < 99
    ];

    expect(detectFvg(candles)).toEqual([]);
  });

  it("bullish break away gap: close outside candle 2's range is not an entry zone", () => {
    const candles: Candle[] = [
      c(1, 100, 100, 99, 100), // candle 1: high 100
      c(2, 100, 105, 95, 104), // candle 2: range [95, 105]
      c(3, 102, 107, 101, 106), // candle 3: low 101 > 100, close 106 > 105 -> break away
    ];

    const fvgs = detectFvg(candles);
    expect(fvgs).toHaveLength(1);
    expect(fvgs[0].type).toBe("bullish");
    expect(fvgs[0].breakAway).toBe(true);
    expect(detectFvgEntries(candles)).toEqual([]);
  });

  it("bearish break away gap: close below candle 2's low is not an entry zone", () => {
    const candles: Candle[] = [
      c(1, 100, 101, 100, 100), // candle 1: low 100
      c(2, 100, 105, 95, 96),   // candle 2: range [95, 105]
      c(3, 98, 99, 94, 94),     // candle 3: high 99 < 100, close 94 < 95 -> break away
    ];

    const fvgs = detectFvg(candles);
    expect(fvgs).toHaveLength(1);
    expect(fvgs[0].type).toBe("bearish");
    expect(fvgs[0].breakAway).toBe(true);
    expect(detectFvgEntries(candles)).toEqual([]);
  });

  it("close exactly on candle 2's boundary is within the range", () => {
    const candles: Candle[] = [
      c(1, 100, 100, 99, 100), // candle 1: high 100
      c(2, 100, 105, 95, 104), // candle 2: range [95, 105]
      c(3, 102, 106, 101, 105), // candle 3: low 101 > 100, close 105 == candle 2 high
    ];

    expectEntry(detectFvgAt(candles, 2), "bullish", 2, 100, 101);
  });

  it("returns nothing with fewer than 3 candles", () => {
    const candles: Candle[] = [
      c(1, 100, 105, 99, 104),
      c(2, 104, 106, 100, 101),
    ];

    expect(detectFvgAt(candles, 0)).toBeNull();
    expect(detectFvgAt(candles, 1)).toBeNull();
    expect(detectFvg(candles)).toEqual([]);
  });

  it("detects multiple FVGs in one history", () => {
    const candles: Candle[] = [
      c(1, 100, 100, 99, 100), // idx 0
      c(2, 100, 105, 95, 104), // idx 1
      c(3, 102, 103, 101, 100), // idx 2: bullish FVG gap [100, 101]
      c(4, 101, 101, 100, 100), // idx 3
      c(5, 100, 102, 98, 100), // idx 4
      c(6, 100, 99, 97, 99),   // idx 5: bearish FVG? c1=idx3 high 101, c3 high 99 < c1.low 100 -> bearish gap [99, 100], close 99 within c2(idx4) range [98,102]
    ];

    const fvgs = detectFvg(candles);
    expect(fvgs.map((f) => ({ type: f.type, candleIndex: f.candleIndex }))).toEqual([
      { type: "bullish", candleIndex: 2 },
      { type: "bearish", candleIndex: 5 },
    ]);
    expect(detectFvgEntries(candles)).toHaveLength(2);
  });

  it("no lookahead: truncating the history never changes an earlier FVG", () => {
    const full: Candle[] = [
      c(1, 100, 100, 99, 100),
      c(2, 100, 105, 95, 104),
      c(3, 102, 103, 101, 100), // bullish FVG at idx 2 once candle 3 closes
      c(4, 101, 101, 100, 100),
      c(5, 100, 102, 98, 100),
      c(6, 100, 99, 97, 99), // bearish FVG at idx 5
    ];

    expect(detectFvg(full.slice(0, 3))).toEqual([
      { type: "bullish", candleIndex: 2, gapLow: 100, gapHigh: 101, breakAway: false, confirmed: true, time: 3, candle1High: 100, candle1Low: 99, candle3High: 103, candle3Low: 101, close: 100 },
    ]);
    // The first FVG is identical when computed from the full history.
    expect(detectFvg(full)[0]).toEqual(detectFvg(full.slice(0, 3))[0]);
  });
});
