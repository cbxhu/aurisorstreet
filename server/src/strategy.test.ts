import { describe, it, expect } from "vitest";
import { Candle, detectStrategyV1 } from "./strategy";

type Row = [number, number, number, number]; // open, high, low, close
const H4 = 4 * 60 * 60;
const bar = (time: number, [open, high, low, close]: Row): Candle => ({ time, open, high, low, close });

/** One candle per 4H bucket: bullish break at bar 4, sweep of the 96 low at bar 5. */
const setup: Row[] = [
  [100, 101, 99, 100], [100, 105, 100, 104], [104, 104, 96, 100],
  [100, 103, 99, 102], [102, 130, 101, 107], [107, 107, 95, 100],
];
/** 5M: swing high 103, then a close above it (the shift). */
const entry: Row[] = [[101, 102, 100, 101], [101, 103, 101, 102], [102, 102, 100, 101], [101, 106, 101, 105]];

function series(h4: Row[], m5: Row[] = entry): Candle[] {
  return [...h4.map((r, k) => bar(k * H4, r)), ...m5.map((r, k) => bar(h4.length * H4 + k * 300, r))];
}

describe("strategy v1 engine", () => {
  it("gives a long after a sweep of lows and a new 5M break", () => {
    const sig = detectStrategyV1(series(setup))!;
    expect(sig).not.toBeNull();
    expect(sig.direction).toBe("bullish");
    expect(sig.shift.price).toBe(105);
    expect(sig.entry).toBeLessThan(105);
    expect(sig.stop).toBeLessThan(sig.entry);
    expect(sig.target).toBe(130);
  });

  it("gives nothing without a sweep of lows", () => {
    const noSweep: Row[] = [...setup.slice(0, 5), [107, 107, 100, 106]];
    expect(detectStrategyV1(series(noSweep))).toBeNull();
  });

  it("expires a sweep after 6 4H candles", () => {
    const flat: Row = [100, 101, 100, 100];
    expect(detectStrategyV1(series([...setup, ...Array(6).fill(flat)]))).toBeNull();
  });

  it("does not reuse an earlier 5M break", () => {
    expect(detectStrategyV1(series(setup, [...entry, [105, 105.5, 104, 105]]))).toBeNull();
  });
});
