import type { Candle } from "./swing";

export type MarketRegime = "trending" | "ranging" | "high_volatility" | "neutral";
export type ResearchStrategyName = "momentum" | "volatility_breakout" | "mean_reversion";
export type ResearchDirection = "bullish" | "bearish";

export interface ResearchStrategyConfig {
  atrPeriod?: number;
  volatilityBaselinePeriod?: number;
  efficiencyPeriod?: number;
  breakoutLookback?: number;
  meanPeriod?: number;
  trendEfficiencyMin?: number;
  rangeEfficiencyMax?: number;
  highVolatilityRatio?: number;
  meanDeviationZ?: number;
  stopAtrMultiple?: number;
  minimumRewardRisk?: number;
}

export interface RegimeSnapshot {
  regime: MarketRegime;
  efficiencyRatio: number;
  atr: number;
  volatilityRatio: number;
  mean: number;
  standardDeviation: number;
}

export interface ResearchSignal {
  strategy: ResearchStrategyName;
  version: 1;
  regime: MarketRegime;
  direction: ResearchDirection;
  /** Signal is known only after decisionTime candle closes. */
  decisionTime: number;
  /** Reference close; execution must be simulated from the next available quote/bar. */
  referenceEntry: number;
  stop: number;
  target: number;
  riskDistance: number;
  rewardRisk: number;
  score: number;
  rationale: string;
}

const DEFAULTS: Required<ResearchStrategyConfig> = {
  atrPeriod: 14,
  volatilityBaselinePeriod: 50,
  efficiencyPeriod: 20,
  breakoutLookback: 20,
  meanPeriod: 20,
  trendEfficiencyMin: 0.38,
  rangeEfficiencyMax: 0.22,
  highVolatilityRatio: 1.35,
  meanDeviationZ: 1.5,
  stopAtrMultiple: 1.5,
  minimumRewardRisk: 1.25,
};

function trueRange(current: Candle, previousClose: number): number {
  return Math.max(
    current.high - current.low,
    Math.abs(current.high - previousClose),
    Math.abs(current.low - previousClose)
  );
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function standardDeviation(values: number[], mean: number): number {
  return Math.sqrt(average(values.map((value) => (value - mean) ** 2)));
}

function resolveConfig(config: ResearchStrategyConfig): Required<ResearchStrategyConfig> {
  return { ...DEFAULTS, ...config };
}

/**
 * Causal regime classification. The current candle is included because this
 * function is called after its close; prior breakout bounds exclude it.
 */
export function classifyMarketRegime(
  candles: Candle[],
  index = candles.length - 1,
  config: ResearchStrategyConfig = {}
): RegimeSnapshot | null {
  const c = resolveConfig(config);
  const required = Math.max(
    c.atrPeriod + 1,
    c.volatilityBaselinePeriod + 1,
    c.efficiencyPeriod + 1,
    c.meanPeriod
  );
  if (index < required - 1 || index >= candles.length) return null;

  const window = candles.slice(index - required + 1, index + 1);
  const ranges: number[] = [];
  for (let i = 1; i < window.length; i++) {
    ranges.push(trueRange(window[i], window[i - 1].close));
  }
  const atr = average(ranges.slice(-c.atrPeriod));
  const baseline = average(ranges.slice(-c.volatilityBaselinePeriod));
  const volatilityRatio = baseline > 0 ? atr / baseline : 1;

  const efficiencyWindow = candles.slice(index - c.efficiencyPeriod, index + 1);
  const netMove = Math.abs(
    efficiencyWindow[efficiencyWindow.length - 1].close - efficiencyWindow[0].close
  );
  let pathLength = 0;
  for (let i = 1; i < efficiencyWindow.length; i++) {
    pathLength += Math.abs(efficiencyWindow[i].close - efficiencyWindow[i - 1].close);
  }
  const efficiencyRatio = pathLength > 0 ? netMove / pathLength : 0;

  const meanValues = candles.slice(index - c.meanPeriod + 1, index + 1).map((bar) => bar.close);
  const mean = average(meanValues);
  const deviation = standardDeviation(meanValues, mean);

  let regime: MarketRegime = "neutral";
  if (volatilityRatio >= c.highVolatilityRatio) {
    regime = "high_volatility";
  } else if (efficiencyRatio >= c.trendEfficiencyMin) {
    regime = "trending";
  } else if (efficiencyRatio <= c.rangeEfficiencyMax) {
    regime = "ranging";
  }

  return { regime, efficiencyRatio, atr, volatilityRatio, mean, standardDeviation: deviation };
}

/**
 * Produces at most one candidate per closed candle. This is a research module,
 * not an execution adapter: callers must model next-bar fills and all costs.
 */
export function generateResearchSignal(
  candles: Candle[],
  index = candles.length - 1,
  config: ResearchStrategyConfig = {}
): ResearchSignal | null {
  const c = resolveConfig(config);
  const snapshot = classifyMarketRegime(candles, index, c);
  if (!snapshot) return null;

  const current = candles[index];
  const prior = candles.slice(index - c.breakoutLookback, index);
  if (prior.length < c.breakoutLookback) return null;
  const priorHigh = Math.max(...prior.map((bar) => bar.high));
  const priorLow = Math.min(...prior.map((bar) => bar.low));

  let strategy: ResearchStrategyName;
  let direction: ResearchDirection;
  let target: number | undefined;
  let rationale: string;
  let score: number;

  if (snapshot.regime === "high_volatility") {
    if (current.close > priorHigh) {
      strategy = "volatility_breakout";
      direction = "bullish";
      rationale = "Close broke above the prior range during volatility expansion.";
      score = Math.min(0.99, 0.65 + (snapshot.volatilityRatio - c.highVolatilityRatio) * 0.1);
    } else if (current.close < priorLow) {
      strategy = "volatility_breakout";
      direction = "bearish";
      rationale = "Close broke below the prior range during volatility expansion.";
      score = Math.min(0.99, 0.65 + (snapshot.volatilityRatio - c.highVolatilityRatio) * 0.1);
    } else {
      return null;
    }
  } else if (snapshot.regime === "trending") {
    if (current.close > priorHigh) {
      strategy = "momentum";
      direction = "bullish";
      rationale = "Directional efficiency is elevated and price closed above the prior range.";
      score = Math.min(0.95, 0.55 + snapshot.efficiencyRatio * 0.4);
    } else if (current.close < priorLow) {
      strategy = "momentum";
      direction = "bearish";
      rationale = "Directional efficiency is elevated and price closed below the prior range.";
      score = Math.min(0.95, 0.55 + snapshot.efficiencyRatio * 0.4);
    } else {
      return null;
    }
  } else if (snapshot.regime === "ranging" && snapshot.standardDeviation > 0) {
    const zScore = (current.close - snapshot.mean) / snapshot.standardDeviation;
    if (zScore >= c.meanDeviationZ) {
      strategy = "mean_reversion";
      direction = "bearish";
      target = snapshot.mean;
      rationale = "Price is statistically stretched above its rolling mean in a range regime.";
      score = Math.min(0.9, 0.55 + Math.abs(zScore) * 0.1);
    } else if (zScore <= -c.meanDeviationZ) {
      strategy = "mean_reversion";
      direction = "bullish";
      target = snapshot.mean;
      rationale = "Price is statistically stretched below its rolling mean in a range regime.";
      score = Math.min(0.9, 0.55 + Math.abs(zScore) * 0.1);
    } else {
      return null;
    }
  } else {
    return null;
  }

  const riskDistance = snapshot.atr * c.stopAtrMultiple;
  if (!Number.isFinite(riskDistance) || riskDistance <= 0) return null;
  const stop = direction === "bullish"
    ? current.close - riskDistance
    : current.close + riskDistance;

  if (strategy !== "mean_reversion") {
    target = direction === "bullish"
      ? current.close + riskDistance * c.minimumRewardRisk
      : current.close - riskDistance * c.minimumRewardRisk;
  }
  if (target === undefined) return null;

  const rewardDistance = direction === "bullish"
    ? target - current.close
    : current.close - target;
  const rewardRisk = rewardDistance / riskDistance;
  if (!Number.isFinite(rewardRisk) || rewardRisk < c.minimumRewardRisk) return null;

  return {
    strategy,
    version: 1,
    regime: snapshot.regime,
    direction,
    decisionTime: current.time,
    referenceEntry: current.close,
    stop,
    target,
    riskDistance,
    rewardRisk,
    score,
    rationale,
  };
}
