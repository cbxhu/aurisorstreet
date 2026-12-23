import { describe, expect, it } from "vitest";
import { runResearchBacktest } from "./researchBacktest";
import type { Candle } from "./swing";

function trendingCandles(count: number): Candle[] {
  const candles: Candle[] = [];
  let previous = 100;
  for (let i = 0; i < count; i++) {
    const close = 100 + i * 0.2;
    candles.push({
      time: i * 300,
      open: previous,
      high: Math.max(previous, close) + 0.15,
      low: Math.min(previous, close) - 0.15,
      close,
    });
    previous = close;
  }
  return candles;
}

describe("research candidate backtester", () => {
  it("enters no earlier than the candle after a signal closes", () => {
    const candles = trendingCandles(80);
    const result = runResearchBacktest(candles);
    expect(result.signals.length).toBeGreaterThan(0);
    expect(result.trades.length).toBeGreaterThan(0);
    for (const trade of result.trades) {
      expect(trade.entryIndex).toBeGreaterThan(
        candles.findIndex((bar) => bar.time === trade.signal.decisionTime)
      );
    }
  });

  it("charges spread against net PnL", () => {
    const candles = trendingCandles(80);
    const free = runResearchBacktest(candles, { spread: 0, slippage: 0 });
    const charged = runResearchBacktest(candles, { spread: 0.25, slippage: 0 });
    expect(charged.trades.length).toBe(free.trades.length);
    for (let i = 0; i < free.trades.length; i++) {
      expect(charged.trades[i].pnlPoints).toBeCloseTo(free.trades[i].pnlPoints - 0.25, 8);
    }
  });

  it("rejects non-chronological candles", () => {
    const candles = trendingCandles(5);
    candles[4].time = candles[3].time;
    expect(() => runResearchBacktest(candles)).toThrow(/strictly chronological/);
  });

  it("rejects negative execution costs", () => {
    expect(() => runResearchBacktest(trendingCandles(80), { spread: -0.1 })).toThrow(
      /non-negative/
    );
  });
});
