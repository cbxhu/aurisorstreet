import type { Candle } from "./swing";
import {
  generateResearchSignal,
  type ResearchSignal,
  type ResearchStrategyConfig,
  type ResearchStrategyName,
} from "./researchStrategies";

export interface ResearchBacktestOptions extends ResearchStrategyConfig {
  /** Round-trip spread cost in the instrument's price units. */
  spread?: number;
  /** Adverse price adjustment applied on entry and exit. */
  slippage?: number;
  /** Restrict evaluation to one candidate family without changing its signal logic. */
  strategy?: ResearchStrategyName;
  /** First decision-candle index to evaluate; earlier bars remain causal warm-up only. */
  startIndex?: number;
  /** Exclusive end index; positions are forcibly marked at this boundary. */
  endIndex?: number;
}

export interface ResearchTrade {
  signal: ResearchSignal;
  entryIndex: number;
  exitIndex: number | null;
  entryPrice: number;
  exitPrice: number;
  result: "win" | "loss" | "open";
  pnlPoints: number;
  rMultiple: number | null;
}

export interface ResearchBacktestResult {
  signals: ResearchSignal[];
  trades: ResearchTrade[];
  wins: number;
  losses: number;
  open: number;
  winRate: number;
  netPoints: number;
  profitFactor: number | null;
  averageR: number | null;
  maxDrawdown: number;
  options: Required<Pick<ResearchBacktestOptions, "spread" | "slippage">>;
}

/** Conservative stop-market fill: gaps through a stop execute at the worse open, not the requested stop. */
export function resolveAdverseStopFill(
  direction: "bullish" | "bearish",
  effectiveStop: number,
  requestedStop: number,
  barOpen: number,
  slippage: number
): number {
  if (direction === "bullish" && barOpen <= requestedStop) {
    return Math.min(effectiveStop, barOpen - slippage);
  }
  if (direction === "bearish" && barOpen >= requestedStop) {
    return Math.max(effectiveStop, barOpen + slippage);
  }
  return effectiveStop;
}

/**
 * Conservative bar-based candidate evaluation:
 * - signal is generated after candle i closes;
 * - market entry is next candle open;
 * - adverse slippage is charged on entry and exit;
 * - if stop and target are both touched in one OHLC bar, stop wins;
 * - one position at a time; no overlapping candidate trades.
 *
 * This is a screening harness, not a tick-accurate broker execution simulator.
 */
export function runResearchBacktest(
  candles: Candle[],
  options: ResearchBacktestOptions = {}
): ResearchBacktestResult {
  if (candles.length < 2) throw new Error("Research backtest requires at least two candles.");
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].time <= candles[i - 1].time) {
      throw new Error("Research backtest candles must be strictly chronological.");
    }
  }

  const spread = options.spread ?? 0;
  const slippage = options.slippage ?? 0;
  const startIndex = options.startIndex ?? 0;
  const endIndex = options.endIndex ?? candles.length;
  if (!Number.isInteger(startIndex) || !Number.isInteger(endIndex) || startIndex < 0 || endIndex > candles.length || endIndex - startIndex < 2) {
    throw new Error("Research backtest segment must contain at least two in-range candles.");
  }
  if (spread < 0 || slippage < 0) {
    throw new Error("Spread and slippage must be non-negative.");
  }

  const signals: ResearchSignal[] = [];
  const trades: ResearchTrade[] = [];
  let i = startIndex;
  while (i < endIndex - 1) {
    const signal = generateResearchSignal(candles, i, options);
    if (!signal || (options.strategy && signal.strategy !== options.strategy)) {
      i++;
      continue;
    }
    signals.push(signal);

    const entryIndex = i + 1;
    const entryBar = candles[entryIndex];
    const entryPrice = signal.direction === "bullish"
      ? entryBar.open + slippage
      : entryBar.open - slippage;
    const stopPrice = signal.direction === "bullish"
      ? signal.stop - slippage
      : signal.stop + slippage;
    const targetPrice = signal.direction === "bullish"
      ? signal.target - slippage
      : signal.target + slippage;
    const risk = signal.direction === "bullish"
      ? entryPrice - stopPrice
      : stopPrice - entryPrice;
    const entryWithinBracket = signal.direction === "bullish"
      ? entryPrice > stopPrice && entryPrice < targetPrice
      : entryPrice < stopPrice && entryPrice > targetPrice;
    const rewardAtFill = signal.direction === "bullish"
      ? targetPrice - entryPrice
      : entryPrice - targetPrice;
    const rewardRiskAtFill = risk > 0
      ? (rewardAtFill - spread) / risk
      : 0;
    const minimumRewardRisk = options.minimumRewardRisk ?? 1.25;

    // A gap can leave the entry inside the bracket but too close to the target.
    // Reject it unless the actual fill still meets the configured net R:R floor.
    if (
      risk <= 0 ||
      !entryWithinBracket ||
      rewardRiskAtFill < minimumRewardRisk
    ) {
      i = entryIndex;
      continue;
    }

    let exitIndex: number | null = null;
    let exitPrice = signal.direction === "bullish"
      ? candles[endIndex - 1].close - slippage
      : candles[endIndex - 1].close + slippage;
    let result: ResearchTrade["result"] = "open";

    for (let j = entryIndex; j < endIndex; j++) {
      const bar = candles[j];
      if (signal.direction === "bullish") {
        if (bar.low <= stopPrice) {
          exitIndex = j;
          // A stop-market order cannot assume a fill at the stop after a gap.
          exitPrice = resolveAdverseStopFill("bullish", stopPrice, signal.stop, bar.open, slippage);
          result = "loss";
          break;
        }
        if (bar.high >= targetPrice) {
          exitIndex = j;
          exitPrice = targetPrice;
          result = "win";
          break;
        }
      } else {
        if (bar.high >= stopPrice) {
          exitIndex = j;
          // A stop-market order cannot assume a fill at the stop after a gap.
          exitPrice = resolveAdverseStopFill("bearish", stopPrice, signal.stop, bar.open, slippage);
          result = "loss";
          break;
        }
        if (bar.low <= targetPrice) {
          exitIndex = j;
          exitPrice = targetPrice;
          result = "win";
          break;
        }
      }
    }

    const rawPnl = signal.direction === "bullish"
      ? exitPrice - entryPrice
      : entryPrice - exitPrice;
    const pnlPoints = rawPnl - spread;
    trades.push({
      signal,
      entryIndex,
      exitIndex,
      entryPrice,
      exitPrice,
      result,
      pnlPoints,
      rMultiple: pnlPoints / risk,
    });
    i = (exitIndex ?? endIndex - 1) + 1;
  }

  const wins = trades.filter((trade) => trade.result === "win").length;
  const losses = trades.filter((trade) => trade.result === "loss").length;
  const open = trades.filter((trade) => trade.result === "open").length;
  const netPoints = trades.reduce((sum, trade) => sum + trade.pnlPoints, 0);
  const grossWins = trades.filter((trade) => trade.pnlPoints > 0)
    .reduce((sum, trade) => sum + trade.pnlPoints, 0);
  const grossLosses = Math.abs(trades.filter((trade) => trade.pnlPoints < 0)
    .reduce((sum, trade) => sum + trade.pnlPoints, 0));
  const rValues = trades
    .map((trade) => trade.rMultiple)
    .filter((value): value is number => value !== null);
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const trade of trades) {
    equity += trade.pnlPoints;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }

  return {
    signals,
    trades,
    wins,
    losses,
    open,
    winRate: trades.length ? (wins / trades.length) * 100 : 0,
    netPoints,
    profitFactor: grossLosses > 0 ? grossWins / grossLosses : grossWins > 0 ? Infinity : null,
    averageR: rValues.length ? rValues.reduce((sum, value) => sum + value, 0) / rValues.length : null,
    maxDrawdown,
    options: { spread, slippage },
  };
}
