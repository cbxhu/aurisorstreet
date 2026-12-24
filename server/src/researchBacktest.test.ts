import { describe, expect, it } from "vitest";
import { resolveAdverseStopFill, runResearchBacktest } from "./researchBacktest";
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
    const free = runResearchBacktest(candles, {
      spread: 0,
      slippage: 0,
      minimumRewardRisk: 0,
    });
    const charged = runResearchBacktest(candles, {
      spread: 0.001,
      slippage: 0,
      minimumRewardRisk: 0,
    });
    expect(charged.trades.length).toBe(free.trades.length);
    for (let i = 0; i < free.trades.length; i++) {
      expect(charged.trades[i].pnlPoints).toBeCloseTo(free.trades[i].pnlPoints - 0.001, 8);
    }
  });

  it("rejects a next-bar gap that leaves insufficient net reward-to-risk", () => {
    const candles = trendingCandles(80);
    const initial = runResearchBacktest(candles);
    expect(initial.signals.length).toBeGreaterThan(0);
    const signal = initial.signals[0];
    const signalIndex = candles.findIndex((bar) => bar.time === signal.decisionTime);
    const entryBar = candles[signalIndex + 1];
    const nearTargetOpen = signal.direction === "bullish"
      ? signal.target - 0.01
      : signal.target + 0.01;
    entryBar.open = nearTargetOpen;
    entryBar.high = Math.max(entryBar.high, nearTargetOpen);
    entryBar.low = Math.min(entryBar.low, nearTargetOpen);

    const result = runResearchBacktest(candles, { spread: 0.05, slippage: 0.01 });
    expect(result.trades.some((trade) => trade.entryIndex === signalIndex + 1)).toBe(false);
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


describe("research backtest execution and segment boundaries", () => {
  it("fills stop-market orders beyond the stop when price gaps through it", () => {
    expect(resolveAdverseStopFill("bullish", 99.95, 100, 98.5, 0.05)).toBeCloseTo(98.45);
    expect(resolveAdverseStopFill("bearish", 100.05, 100, 101.5, 0.05)).toBeCloseTo(101.55);
    expect(resolveAdverseStopFill("bullish", 99.95, 100, 100.2, 0.05)).toBeCloseTo(99.95);
    expect(resolveAdverseStopFill("bearish", 100.05, 100, 99.8, 0.05)).toBeCloseTo(100.05);
  });

  it("keeps signals and trades inside the requested evaluation segment", () => {
    const candles = trendingCandles(100);
    const startIndex = 50;
    const endIndex = 85;
    const result = runResearchBacktest(candles, {
      startIndex,
      endIndex,
      strategy: "momentum",
    });
    expect(result.signals.every((signal) => signal.decisionTime >= candles[startIndex].time)).toBe(true);
    expect(result.trades.every((trade) =>
      trade.entryIndex >= startIndex && trade.entryIndex < endIndex &&
      (trade.exitIndex === null || trade.exitIndex < endIndex)
    )).toBe(true);
  });

  it("rejects invalid segment bounds", () => {
    expect(() => runResearchBacktest(trendingCandles(80), {
      startIndex: 70,
      endIndex: 90,
    })).toThrow(/segment/);
  });
});
