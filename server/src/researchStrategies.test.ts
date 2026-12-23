import { describe, expect, it } from "vitest";
import { classifyMarketRegime, generateResearchSignal } from "./researchStrategies";
import type { Candle } from "./swing";

function barsFromCloses(closes: number[], halfRange = 0.15): Candle[] {
  return closes.map((close, index) => ({
    time: index * 300,
    open: index === 0 ? close : closes[index - 1],
    high: Math.max(index === 0 ? close : closes[index - 1], close) + halfRange,
    low: Math.min(index === 0 ? close : closes[index - 1], close) - halfRange,
    close,
  }));
}

describe("regime-aware research strategies", () => {
  it("classifies a persistent directional sequence as trending", () => {
    const closes = Array.from({ length: 70 }, (_, i) => 100 + i * 0.2);
    const candles = barsFromCloses(closes);
    const snapshot = classifyMarketRegime(candles);
    expect(snapshot?.regime).toBe("trending");
    expect(snapshot?.efficiencyRatio).toBeGreaterThan(0.9);
  });

  it("generates a momentum candidate only after a closed-range breakout in a trend", () => {
    const closes = Array.from({ length: 69 }, (_, i) => 100 + i * 0.2);
    closes.push(closes[68] + 0.8);
    const candles = barsFromCloses(closes);
    const signal = generateResearchSignal(candles);
    expect(signal?.strategy).toBe("momentum");
    expect(signal?.direction).toBe("bullish");
    expect(signal?.decisionTime).toBe(candles[candles.length - 1].time);
    expect(signal?.rewardRisk).toBeGreaterThanOrEqual(1.25);
  });

  it("detects volatility expansion and emits a breakout candidate", () => {
    const closes = Array.from({ length: 69 }, () => 100);
    closes.push(103);
    const candles = barsFromCloses(closes, 0.1);
    candles[candles.length - 1].high = 103.2;
    candles[candles.length - 1].low = 99.8;
    const snapshot = classifyMarketRegime(candles);
    expect(snapshot?.regime).toBe("high_volatility");
    expect(generateResearchSignal(candles)?.strategy).toBe("volatility_breakout");
  });

  it("uses mean reversion only in a range regime and requires the minimum reward/risk", () => {
    const closes = Array.from({ length: 69 }, (_, i) => 100 + (i % 2 === 0 ? 0.1 : -0.1));
    closes.push(101.5);
    const candles = barsFromCloses(closes, 0.15);
    const config = {
      highVolatilityRatio: 10,
      trendEfficiencyMin: 0.9,
      rangeEfficiencyMax: 0.6,
      minimumRewardRisk: 1.25,
    };
    expect(classifyMarketRegime(candles, candles.length - 1, config)?.regime).toBe("ranging");
    const signal = generateResearchSignal(candles, candles.length - 1, config);
    expect(signal?.strategy).toBe("mean_reversion");
    expect(signal?.direction).toBe("bearish");
    expect(signal?.rewardRisk).toBeGreaterThanOrEqual(1.25);
  });

  it("does not use future candles when generating a signal", () => {
    const closes = Array.from({ length: 69 }, (_, i) => 100 + i * 0.2);
    closes.push(closes[68] + 0.8);
    const candles = barsFromCloses(closes);
    const full = generateResearchSignal(candles, candles.length - 1);
    const truncated = generateResearchSignal(candles.slice(0, candles.length), candles.length - 1);
    expect(truncated).toEqual(full);
  });

  it("waits for sufficient history", () => {
    const candles = barsFromCloses([100, 101, 102, 103, 104]);
    expect(classifyMarketRegime(candles)).toBeNull();
    expect(generateResearchSignal(candles)).toBeNull();
  });
});
