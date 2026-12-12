import { describe, it, expect } from "vitest";
import { Candle, detectStrategyV1, StrategyV1Signal } from "./strategy";

function candle(
  time: number,
  open: number,
  high: number,
  low: number,
  close: number
): Candle {
  return { time, open, high, low, close };
}

/** 4H: bullish bias (break above swing high 105 at candle 6) + buy-side sweep at candle 6. */
const bullish4h: Candle[] = [
  candle(0, 100, 101, 99, 100),
  candle(1, 100, 102, 100, 101),
  candle(2, 101, 101, 100, 100),
  candle(3, 100, 105, 99, 104),
  candle(4, 104, 103, 103, 103),
  candle(5, 103, 107, 102, 106),
  candle(6, 106, 109, 104, 105),
];

/** 4H: same as bullish4h but without the sweep candle → no buy-side sweep. */
const bullish4hNoSweep: Candle[] = bullish4h.slice(0, 6);

/** 4H: bearish bias (break below swing low 98 at candle 4) + sell-side sweep at candle 5. */
const bearish4h: Candle[] = [
  candle(0, 100, 101, 100, 100),
  candle(1, 101, 101, 98, 99),
  candle(2, 99, 100, 99, 100),
  candle(3, 100, 101, 95, 96),
  candle(4, 96, 97, 95, 94),
  candle(5, 94, 95, 90, 98),
  candle(6, 98, 99, 97, 98),
];

/** 5M bullish: swing high 110 @4, FVG @4 gap [101,102], OB @5 body [102,103], shift @6 close 111. */
const bullish5m: Candle[] = [
  candle(0, 100, 101, 99, 100),
  candle(1, 100, 102, 100, 101),
  candle(2, 101, 101, 100, 100),
  candle(3, 100, 108, 99, 104),
  candle(4, 104, 110, 102, 103),
  candle(5, 103, 105, 101, 102),
  candle(6, 102, 112, 101, 111),
];

/** 5M bearish mirror: swing low 90 @4, FVG @4 gap [96,99], OB @5 body [91,92], shift @6 close 86. */
const bearish5m: Candle[] = [
  candle(0, 100, 101, 100, 100),
  candle(1, 100, 100, 98, 99),
  candle(2, 99, 100, 99, 100),
  candle(3, 100, 100, 91, 95),
  candle(4, 95, 96, 90, 91),
  candle(5, 91, 95, 95, 92),
  candle(6, 92, 93, 85, 86),
];

/** 5M with no valid target: OB zone [104,105] entry 105, swings before shift top out at 104. */
const noTarget5m: Candle[] = [
  candle(0, 100, 101, 99, 100),
  candle(1, 100, 102, 100, 101),
  candle(2, 101, 101, 100, 100),
  candle(3, 100, 103, 100, 102),
  candle(4, 102, 104, 102, 103),
  candle(5, 105, 106, 103, 104),
  candle(6, 104, 108, 103, 107),
];

describe("strategy v1", () => {
  it("bullish signal: limit entry at near edge of OB zone, stop beyond zone + ATR, target next swing high", () => {
    const sig = detectStrategyV1(bullish4h, bullish5m);
    expect(sig).not.toBeNull();
    expect(sig!.strategy).toBe("v1");
    expect(sig!.version).toBe(1);
    expect(sig!.direction).toBe("bullish");
    expect(sig!.type).toBe("limit");
    // zone: most recent qualifying zone before the shift = order block @5;
    // its wick [101,105] overlaps FVG @4 gap [101,102] -> zone = wick [101,105]
    expect(sig!.zone).toEqual({ low: 101, high: 105, type: "orderblock", candleIndex: 5 });
    // near edge of a bullish zone = zone high
    expect(sig!.entry).toBe(105);
    // stop = zone low - 1 x ATR; ATR @6 = 37/7
    expect(sig!.atr).toBeCloseTo(37 / 7, 7);
    expect(sig!.stop).toBeCloseTo(101 - 37 / 7, 7);
    // target = next confirmed swing high above entry: swing @4 price 110
    expect(sig!.target).toBe(110);
    expect(sig!.bias).toEqual({ candleIndex: 6, time: 6, price: 105, type: "bullish" });
    expect(sig!.shift).toEqual({ candleIndex: 6, time: 6, price: 111 });
    expect(sig!.expiry).toBe(6);
  });

  it("bearish signal: mirror image", () => {
    const sig = detectStrategyV1(bearish4h, bearish5m);
    expect(sig).not.toBeNull();
    expect(sig!.direction).toBe("bearish");
    expect(sig!.type).toBe("limit");
    expect(sig!.zone).toEqual({ low: 91, high: 92, type: "orderblock", candleIndex: 5 });
    // near edge of a bearish zone = zone low
    expect(sig!.entry).toBe(91);
    expect(sig!.atr).toBeCloseTo(31 / 7, 7);
    expect(sig!.stop).toBeCloseTo(92 + 31 / 7, 7);
    // target = next confirmed swing low below entry: swing @4 price 90
    expect(sig!.target).toBe(90);
    expect(sig!.bias).toEqual({ candleIndex: 4, time: 4, price: 94, type: "bearish" });
    expect(sig!.shift).toEqual({ candleIndex: 6, time: 6, price: 86 });
    expect(sig!.expiry).toBe(6);
  });

  it("returns null when 4H has no structure break (no bias)", () => {
    const sig = detectStrategyV1([candle(0, 100, 101, 99, 100), candle(1, 100, 102, 100, 101)], bullish5m);
    expect(sig).toBeNull();
  });

  it("returns null when 4H bias has no matching liquidity sweep", () => {
    const sig = detectStrategyV1(bullish4hNoSweep, bullish5m);
    expect(sig).toBeNull();
  });

  it("returns null when 5M has no structure shift in the bias direction", () => {
    const sig = detectStrategyV1(bullish4h, [candle(0, 100, 101, 99, 100), candle(1, 100, 102, 100, 101)]);
    expect(sig).toBeNull();
  });

  it("skips when no valid target beyond the entry", () => {
    const sig = detectStrategyV1(bullish4h, noTarget5m);
    expect(sig).toBeNull();
  });

  it("configurable atrBuffer moves the stop", () => {
    const base = detectStrategyV1(bullish4h, bullish5m)!;
    const wide = detectStrategyV1(bullish4h, bullish5m, { atrBuffer: 2 })!;
    expect(wide.entry).toBe(base.entry);
    expect(wide.stop).toBeCloseTo(base.zone.low - 2 * base.atr, 7);
    expect(wide.stop).toBeLessThan(base.stop);
  });

  it("no lookahead: truncating 5M history at the shift candle gives the same signal", () => {
    const full = detectStrategyV1(bullish4h, bullish5m);
    const truncated = detectStrategyV1(bullish4h, bullish5m.slice(0, 7));
    expect(full).toEqual(truncated);

    // a later candle whose close stays within all confirmed levels must not change the signal
    const extended = [...bullish5m, candle(7, 100, 101, 99, 100)];
    expect(detectStrategyV1(bullish4h, extended)).toEqual(full);
  });
});
