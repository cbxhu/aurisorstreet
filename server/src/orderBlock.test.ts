import { describe, expect, it } from "vitest";
import { Candle, detectOrderBlocks, OrderBlock } from "./orderBlock";

function c(time: number, open: number, high: number, low: number, close: number): Candle {
  return { time, open, high, low, close };
}

function expectBlock(
  block: OrderBlock | null,
  type: OrderBlock["type"],
  candleIndex: number,
  zoneLow: number,
  zoneHigh: number,
  zoneType: OrderBlock["zoneType"],
  invalid: boolean,
  invalidatedBy: number | null,
  breakCandleIndex: number,
  breakPrice: number,
) {
  expect(block).not.toBeNull();
  expect(block!.type).toBe(type);
  expect(block!.candleIndex).toBe(candleIndex);
  expect(block!.time).toBe(candleIndex + 1);
  expect(block!.zoneLow).toBe(zoneLow);
  expect(block!.zoneHigh).toBe(zoneHigh);
  expect(block!.zoneType).toBe(zoneType);
  expect(block!.invalid).toBe(invalid);
  expect(block!.invalidatedBy).toBe(invalidatedBy);
  expect(block!.breakCandleIndex).toBe(breakCandleIndex);
  expect(block!.breakPrice).toBe(breakPrice);
  expect(block!.confirmed).toBe(true);
}

describe("detectOrderBlocks", () => {
  it("bullish order block: last bearish candle before a bullish break, zone = body", () => {
    const candles: Candle[] = [
      c(1, 100, 101, 99, 100),
      c(2, 100, 105, 99, 104), // swing high at index 1 (price 105)
      c(3, 103, 104, 100, 100), // bearish: OB candle, body [100, 103]
      c(4, 100, 107, 99, 106), // close 106 > 105: bullish break at index 3
    ];

    expect(detectOrderBlocks(candles.slice(0, 3))).toEqual([]); // break not yet confirmed
    const blocks = detectOrderBlocks(candles);
    expect(blocks).toHaveLength(1);
    expectBlock(blocks[0], "bullish", 2, 100, 103, "body", false, null, 3, 106);
  });

  it("bearish order block: last bullish candle before a bearish break, zone = body", () => {
    const candles: Candle[] = [
      c(1, 100, 101, 99, 100),
      c(2, 100, 101, 95, 96), // swing low at index 1 (price 95)
      c(3, 96, 97, 96, 96.5), // bullish: OB candle, body [96, 96.5]
      c(4, 96, 97, 93, 94), // close 94 < 95: bearish break at index 3
    ];

    const blocks = detectOrderBlocks(candles);
    expect(blocks).toHaveLength(1);
    expectBlock(blocks[0], "bearish", 2, 96, 96.5, "body", false, null, 3, 94);
  });

  it("wick zone: wick overlaps an FVG gap, so zone = full wick range", () => {
    const candles: Candle[] = [
      c(1, 100, 101, 99, 100),
      c(2, 100, 105, 99, 104), // swing high at index 1 (price 105)
      c(3, 103, 104, 100, 100), // bearish
      c(4, 100, 102, 99, 101),
      c(5, 101, 103, 99, 100), // bearish: OB candle, body [100, 101], wick [99, 103]
      c(6, 103, 107, 102.5, 106), // close 106 > 105: bullish break at index 5;
                                 // FVG gap [102, 102.5] overlaps wick [99, 103]
    ];

    const blocks = detectOrderBlocks(candles);
    expect(blocks).toHaveLength(1);
    expectBlock(blocks[0], "bullish", 4, 99, 103, "wick", false, null, 5, 106);
  });

  it("invalid: a candle closes beyond 50% of the body", () => {
    const candles: Candle[] = [
      c(1, 100, 101, 99, 100),
      c(2, 100, 105, 99, 104), // swing high at index 1 (price 105)
      c(3, 103, 104, 100, 100), // bearish: OB candle, body [100, 103], midpoint 101.5
      c(4, 100, 104, 99, 101), // close 101 < 101.5: invalidates
      c(5, 101, 107, 99, 106), // close 106 > 105: bullish break at index 4
    ];

    const blocks = detectOrderBlocks(candles);
    expect(blocks).toHaveLength(1);
    expectBlock(blocks[0], "bullish", 2, 100, 103, "body", true, 3, 4, 106);
  });

  it("invalid: bearish block invalidated by a close above the body midpoint", () => {
    const candles: Candle[] = [
      c(1, 100, 101, 99, 100),
      c(2, 100, 101, 95, 96), // swing low at index 1 (price 95)
      c(3, 96, 97, 96, 96.5), // bullish: OB candle, body [96, 96.5], midpoint 96.25
      c(4, 96.6, 96.6, 93, 96.3), // close 96.3 > 96.25: invalidates
      c(5, 96.3, 97, 93, 94), // close 94 < 95: bearish break at index 4
    ];

    const blocks = detectOrderBlocks(candles);
    expect(blocks).toHaveLength(1);
    expectBlock(blocks[0], "bearish", 2, 96, 96.5, "body", true, 3, 4, 94);
  });

  it("no block when there is no opposite-colour candle before the break", () => {
    const candles: Candle[] = [
      c(1, 100, 101, 99, 100), // doji
      c(2, 100, 105, 99, 104), // bullish, swing high at index 1 (price 105)
      c(3, 103, 104, 103, 103.5), // bullish
      c(4, 103.5, 107, 103, 106), // close 106 > 105: bullish break at index 3
    ];

    expect(detectOrderBlocks(candles)).toEqual([]);
  });

  it("doji candles are skipped: the earlier opposite-colour candle is the block", () => {
    const candles: Candle[] = [
      c(1, 100, 101, 99, 100),
      c(2, 100, 105, 99, 104), // swing high at index 1 (price 105)
      c(3, 103, 104, 100, 100), // bearish: OB candle, body [100, 103], midpoint 101.5
      c(4, 102, 102, 99, 102), // doji, close 102 > 101.5: does not invalidate
      c(5, 100, 107, 99, 106), // close 106 > 105: bullish break at index 4
    ];

    const blocks = detectOrderBlocks(candles);
    expect(blocks).toHaveLength(1);
    expectBlock(blocks[0], "bullish", 2, 100, 103, "body", false, null, 4, 106);
  });

  it("multiple breaks produce multiple blocks, and earlier blocks never change (no lookahead)", () => {
    const candles: Candle[] = [
      c(1, 100, 101, 99, 100),
      c(2, 105, 105, 100, 101), // swing high at index 1 (price 105)
      c(3, 101, 104, 98, 99), // bearish: OB candle, body [99, 101]
      c(4, 99, 107, 98, 106), // close 106 > 105: bullish break at index 3
      c(5, 107, 108, 104, 104.5), // close 104.5 < 105: no break; high 108 sets up swing high at index 4
      c(6, 107, 107, 94, 95), // low 94
      c(7, 95, 97, 95, 96), // bullish: OB candle, body [95, 96]; swing low at index 5 (price 94) confirmed here
      c(8, 96, 97, 93, 93.5), // close 93.5 < 94: bearish break at index 7
    ];

    const prefix = detectOrderBlocks(candles.slice(0, 4));
    expect(prefix).toHaveLength(1);
    expectBlock(prefix[0], "bullish", 2, 99, 101, "body", false, null, 3, 106);

    const blocks = detectOrderBlocks(candles);
    expect(blocks).toHaveLength(2);
    // The first block is identical with or without later candles: causal, no lookahead.
    expect(blocks[0]).toEqual(prefix[0]);
    expectBlock(blocks[1], "bearish", 6, 95, 96, "body", false, null, 7, 93.5);
  });
});
