import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Candle } from "./swing";
import {
  StrategyEngine,
  type FilterStats,
  type StrategyV1Signal,
  type StrategyV1Direction,
  type StrategyV1Options,
} from "./strategy";

const FOUR_HOUR_MS = 4 * 60 * 60 * 1000;
const FOUR_HOUR_SEC = FOUR_HOUR_MS / 1000;

/** Backtest execution parameters. All prices in the CSV's price units (XAUUSD). */
export interface BacktestOptions {
  /** Price units charged per round trip (default 0). */
  spread?: number;
  /** Price units applied against the trade on entry, stop and target (default 0). */
  slippage?: number;
  /** ATR multiplier added beyond the zone for the stop loss (default 1). */
  atrBuffer?: number;
  /** ATR lookback in candles (default 14). */
  atrLookback?: number;
  /** Pending limit order expires after this many 5M candles if not filled (default 24). */
  orderExpiryCandles?: number;
  /** Minimum reward-to-risk ratio for the target (default 1.5). */
  minRR?: number;
  /** Require price to tap an unbroken 1H FVG or OB in bias direction before entry. */
  ruleHtfZone?: boolean;
  /** Execution model used to compare strategies on the same entry mechanics. */
  entryMode?: "limit" | "market_next_open";
}

export interface Trade {
  direction: StrategyV1Direction;
  /** Limit entry price from the signal (zone near edge). */
  entry: number;
  /** Filled entry price including slippage; null while the order is open. */
  entryEff: number | null;
  stop: number;
  /** Effective stop including slippage (worse for us). */
  stopEff: number;
  target: number;
  /** Effective target including slippage (worse for us). */
  targetEff: number;
  /** 5M candle index where the signal fired (the shift candle). */
  shiftIndex: number;
  /** 5M candle index where the limit order filled. */
  fillIndex: number | null;
  /** 5M candle index where stop or target was hit. */
  exitIndex: number | null;
  exitPrice: number | null;
  result: "win" | "loss" | "open";
  pnlPoints: number;
  /** XAUUSD convention: 1.00 price point = $1 per oz = $100 per standard lot (100 oz). */
  pnlUsdPerLot: number;
  signal: StrategyV1Signal;
  /** R-multiple (pnl / risk where risk = |entryEff - stopEff|). */
  rMultiple: number | null;
}

export interface BacktestResult {
  symbol: string;
  sourceRows: number;
  trainRows: number;
  testRows: number;
  splitIndex: number;
  trainFrom: string;
  trainTo: string;
  testFrom: string;
  testTo: string;
  fourHrBars: number;
  options: Required<BacktestOptions>;
  train: BacktestMetrics;
  test: BacktestMetrics;
  trainFilterStats: FilterStats;
  testFilterStats: FilterStats;
  signals: StrategyV1Signal[];
  trades: Trade[];
  wins: number;
  losses: number;
  open: number;
  unfilled: number;
  winRate: number;
  grossPoints: number;
  grossUsdPerLot: number;
  avgWinPoints: number | null;
  avgLossPoints: number | null;
  avgR: number | null;
  maxDrawdown: number;
  maxDrawdownUsd: number;
  filterStats: FilterStats;
  breaks5m: number;
  breaks4h: number;
}

/** Parse one CSV line `YYYYMMDD HHMMSS;open;high;low;close;volume` (UTC). */
export function parseCsvLine(line: string): Candle | null {
  const parts = line.split(";");
  if (parts.length < 5) {
    return null;
  }
  const [dt, o, h, l, c] = parts;
  const date = dt.slice(0, 8);
  const timePart = dt.slice(9, 15);
  const time =
    Date.UTC(
      +date.slice(0, 4),
      +date.slice(4, 6) - 1,
      +date.slice(6, 8),
      +timePart.slice(0, 2),
      +timePart.slice(2, 4),
      +timePart.slice(4, 6)
    ) / 1000;
  return {
    time,
    open: Number(o),
    high: Number(h),
    low: Number(l),
    close: Number(c),
  };
}

/** Load all candles from the UTC CSV. */
export function loadCandles(filePath: string): Candle[] {
  return readFileSync(filePath, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map(parseCsvLine)
    .filter((c): c is Candle => c !== null);
}

/** Index splitting the data at 70% (first 70% = train, last 30% untouched). */
export function splitIndex(n: number): number {
  // Integer math: 70% exactly, avoiding floating-point floor edge cases.
  return Math.floor((n * 7) / 10);
}

/** Aggregate 5M candles into 4H buckets (epoch-aligned UTC 00/04/08/…).
 *  Every bucket is built from the bars it holds, even when some 5M bars are
 *  missing (session break, weekend gap, truncated source). No bucket is
 *  dropped for being incomplete. */
export function aggregate4h(candles: Candle[]): Candle[] {
  const buckets = new Map<number, Candle[]>();
  for (const c of candles) {
    const key = Math.floor(c.time / FOUR_HOUR_SEC);
    const group = buckets.get(key);
    if (group) {
      group.push(c);
    } else {
      buckets.set(key, [c]);
    }
  }
  const out: Candle[] = [];
  for (const [key, group] of buckets) {
    out.push({
      time: key * FOUR_HOUR_SEC,
      open: group[0].open,
      high: Math.max(...group.map((g) => g.high)),
      low: Math.min(...group.map((g) => g.low)),
      close: group[group.length - 1].close,
    });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

function utcString(time: number): string {
  return new Date(time * 1000).toISOString().replace("T", " ").slice(0, 19);
}

function utcStringShort(time: number): string {
  return new Date(time * 1000).toISOString().slice(0, 16).replace("T", " ");
}

interface Active {
  sig: StrategyV1Signal;
  /** Candle index from which the limit order rests. */
  placedAt: number;
  filled: boolean;
  fillIndex: number | null;
  entryEff: number | null;
}

/** Market entry at the next candle open, rejected if the fill gaps outside
 * the protective bracket or no longer satisfies the configured net reward/risk. */
export function tryMarketFill(
  sig: StrategyV1Signal,
  c: Candle,
  slippage: number,
  spread: number,
  minRR: number
): number | null {
  const bullish = sig.direction === "bullish";
  const entry = bullish ? c.open + slippage : c.open - slippage;
  const stop = bullish ? sig.stop - slippage : sig.stop + slippage;
  const target = bullish ? sig.target - slippage : sig.target + slippage;
  const inside = bullish
    ? entry > stop && entry < target
    : entry < stop && entry > target;
  const risk = Math.abs(entry - stop);
  const netReward = Math.abs(target - entry) - spread;
  if (!inside || risk <= 0 || netReward / risk < minRR) return null;
  return entry;
}

/** Try to fill the resting limit order on candle `c`. */
function tryFill(sig: StrategyV1Signal, c: Candle, slippage: number): number | null {
  const entry = sig.entry;
  if (sig.direction === "bullish") {
    // buy limit: filled when price reaches the entry from above
    if (c.low <= entry) {
      return entry + slippage;
    }
  } else {
    // sell limit: filled when price reaches the entry from below
    if (c.high >= entry) {
      return entry - slippage;
    }
  }
  return null;
}

/** Check stop/target on candle `c`. Stop is checked first. On the fill candle
 *  pass allowTarget=false: the target may have traded before the fill. */
export function tryExit(
  sig: StrategyV1Signal,
  entryEff: number,
  stopEff: number,
  targetEff: number,
  c: Candle,
  allowTarget = true
): { result: "win" | "loss"; exitPrice: number } | null {
  if (sig.direction === "bullish") {
    if (c.low <= stopEff) {
      return { result: "loss", exitPrice: stopEff };
    }
    if (allowTarget && c.high >= targetEff) {
      return { result: "win", exitPrice: targetEff };
    }
  } else {
    if (c.high >= stopEff) {
      return { result: "loss", exitPrice: stopEff };
    }
    if (allowTarget && c.low <= targetEff) {
      return { result: "win", exitPrice: targetEff };
    }
  }
  return null;
}

export interface BacktestMetrics {
  signals: StrategyV1Signal[];
  trades: Trade[];
  wins: number;
  losses: number;
  open: number;
  unfilled: number;
  winRate: number;
  grossPoints: number;
  grossUsdPerLot: number;
  avgWinPoints: number | null;
  avgLossPoints: number | null;
  avgR: number | null;
  maxDrawdown: number;
  maxDrawdownUsd: number;
}

interface SegmentSimulation {
  signals: StrategyV1Signal[];
  trades: Trade[];
  unfilled: number;
}

function simulateSegment(
  candles: Candle[],
  start: number,
  end: number,
  engine: StrategyEngine,
  options: Required<BacktestOptions>
): SegmentSimulation {
  const { spread, slippage, orderExpiryCandles } = options;
  const signals: StrategyV1Signal[] = [];
  const trades: Trade[] = [];
  let active: Active | null = null;
  let unfilled = 0;

  for (let i = start; i < end; i++) {
    const sig = engine.push(candles[i], !active);
    if (sig !== null) {
      signals.push(sig);
      active = { sig, placedAt: i + 1, filled: false, fillIndex: null, entryEff: null };
    }

    if (!active) continue;
    if (!active.filled && i - active.placedAt >= orderExpiryCandles) {
      unfilled++;
      active = null;
      continue;
    }
    if (!active.filled && active.placedAt <= i) {
      if (options.entryMode === "market_next_open") {
        const fill = tryMarketFill(
          active.sig,
          candles[i],
          slippage,
          spread,
          options.minRR ?? 1.5
        );
        if (fill === null) {
          unfilled++;
          active = null;
          continue;
        }
        active.filled = true;
        active.fillIndex = i;
        active.entryEff = fill;
      } else {
        const fill = tryFill(active.sig, candles[i], slippage);
        if (fill !== null) {
          active.filled = true;
          active.fillIndex = i;
          active.entryEff = fill;
        }
      }
    }
    if (!active?.filled || active.fillIndex === null) continue;

    const entryEff = active.entryEff as number;
    const stopEff = active.sig.direction === "bullish"
      ? active.sig.stop - slippage
      : active.sig.stop + slippage;
    const targetEff = active.sig.direction === "bullish"
      ? active.sig.target - slippage
      : active.sig.target + slippage;
    const allowTargetOnFillCandle =
      options.entryMode === "market_next_open" || i > active.fillIndex;
    const exit = tryExit(
      active.sig,
      entryEff,
      stopEff,
      targetEff,
      candles[i],
      allowTargetOnFillCandle
    );
    if (!exit) continue;

    const rawPnl = active.sig.direction === "bullish"
      ? exit.exitPrice - entryEff
      : entryEff - exit.exitPrice;
    const pnlPoints = rawPnl - spread;
    const risk = Math.abs(entryEff - stopEff);
    trades.push({
      direction: active.sig.direction,
      entry: active.sig.entry,
      entryEff,
      stop: active.sig.stop,
      stopEff,
      target: active.sig.target,
      targetEff,
      shiftIndex: active.sig.shift.candleIndex,
      fillIndex: active.fillIndex,
      exitIndex: i,
      exitPrice: exit.exitPrice,
      result: exit.result,
      pnlPoints,
      pnlUsdPerLot: pnlPoints * 100,
      signal: active.sig,
      rMultiple: risk > 0 ? pnlPoints / risk : null,
    });
    active = null;
  }

  // Segment boundaries are hard boundaries: no training trade or pending order
  // is allowed to leak into the holdout period, and vice versa.
  if (active?.filled && active.fillIndex !== null) {
    const last = candles[end - 1];
    const entryEff = active.entryEff as number;
    const stopEff = active.sig.direction === "bullish"
      ? active.sig.stop - slippage
      : active.sig.stop + slippage;
    const targetEff = active.sig.direction === "bullish"
      ? active.sig.target - slippage
      : active.sig.target + slippage;
    const rawPnl = active.sig.direction === "bullish"
      ? last.close - entryEff
      : entryEff - last.close;
    const pnlPoints = rawPnl - spread;
    const risk = Math.abs(entryEff - stopEff);
    trades.push({
      direction: active.sig.direction,
      entry: active.sig.entry,
      entryEff,
      stop: active.sig.stop,
      stopEff,
      target: active.sig.target,
      targetEff,
      shiftIndex: active.sig.shift.candleIndex,
      fillIndex: active.fillIndex,
      exitIndex: null,
      exitPrice: last.close,
      result: "open",
      pnlPoints,
      pnlUsdPerLot: pnlPoints * 100,
      signal: active.sig,
      rMultiple: risk > 0 ? pnlPoints / risk : null,
    });
  } else if (active) {
    unfilled++;
  }

  return { signals, trades, unfilled };
}

function summarizeSegment(segment: SegmentSimulation): BacktestMetrics {
  const { signals, trades, unfilled } = segment;
  const wins = trades.filter((t) => t.result === "win").length;
  const losses = trades.filter((t) => t.result === "loss").length;
  const open = trades.filter((t) => t.result === "open").length;
  const grossPoints = trades.reduce((sum, t) => sum + t.pnlPoints, 0);
  const winsList = trades.filter((t) => t.result === "win").map((t) => t.pnlPoints);
  const lossesList = trades.filter((t) => t.result === "loss").map((t) => t.pnlPoints);
  const rMultiples = trades.flatMap((t) => t.rMultiple === null ? [] : [t.rMultiple]);
  let peak = 0;
  let running = 0;
  let maxDrawdown = 0;
  for (const trade of trades) {
    running += trade.pnlPoints;
    peak = Math.max(peak, running);
    maxDrawdown = Math.max(maxDrawdown, peak - running);
  }
  return {
    signals,
    trades,
    wins,
    losses,
    open,
    unfilled,
    winRate: trades.length ? (wins / trades.length) * 100 : 0,
    grossPoints,
    grossUsdPerLot: grossPoints * 100,
    avgWinPoints: winsList.length ? winsList.reduce((a, b) => a + b, 0) / winsList.length : null,
    avgLossPoints: lossesList.length ? lossesList.reduce((a, b) => a + b, 0) / lossesList.length : null,
    avgR: rMultiples.length ? rMultiples.reduce((a, b) => a + b, 0) / rMultiples.length : null,
    maxDrawdown,
    maxDrawdownUsd: maxDrawdown * 100,
  };
}

export function runBacktest(
  candles: Candle[],
  options: BacktestOptions = {}
): BacktestResult {
  if (candles.length < 2) {
    throw new Error("Backtest requires at least two candles.");
  }
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].time <= candles[i - 1].time) {
      throw new Error("Backtest candles must be strictly chronological with no duplicate timestamps.");
    }
  }

  const resolved: Required<BacktestOptions> = {
    spread: options.spread ?? 0,
    slippage: options.slippage ?? 0,
    atrBuffer: options.atrBuffer ?? 1,
    atrLookback: options.atrLookback ?? 14,
    orderExpiryCandles: options.orderExpiryCandles ?? 24,
    minRR: options.minRR ?? 1.5,
    ruleHtfZone: options.ruleHtfZone ?? false,
    entryMode: options.entryMode ?? "limit",
  };
  const split = splitIndex(candles.length);
  if (split < 1 || split >= candles.length) {
    throw new Error("Backtest requires at least one candle in both train and test partitions.");
  }

  const engine = new StrategyEngine({
    atrBuffer: resolved.atrBuffer,
    atrLookback: resolved.atrLookback,
    minRR: resolved.minRR,
    ruleHtfZone: resolved.ruleHtfZone,
  });

  // One continuous engine preserves causal indicator/structure warm-up. The
  // simulator resets open orders at the split so no position crosses partitions.
  const trainSegment = simulateSegment(candles, 0, split, engine, resolved);
  const trainFilterStats: FilterStats = { ...engine.filterStats };
  const testSegment = simulateSegment(candles, split, candles.length, engine, resolved);
  const testFilterStats: FilterStats = {
    totalSignalsConsidered: engine.filterStats.totalSignalsConsidered - trainFilterStats.totalSignalsConsidered,
    noBias: engine.filterStats.noBias - trainFilterStats.noBias,
    noSweep: engine.filterStats.noSweep - trainFilterStats.noSweep,
    noShift: engine.filterStats.noShift - trainFilterStats.noShift,
    noZone: engine.filterStats.noZone - trainFilterStats.noZone,
    pastEntry: engine.filterStats.pastEntry - trainFilterStats.pastEntry,
    noTarget: engine.filterStats.noTarget - trainFilterStats.noTarget,
    noHtfZone: engine.filterStats.noHtfZone - trainFilterStats.noHtfZone,
  };
  const train = summarizeSegment(trainSegment);
  const test = summarizeSegment(testSegment);

  return {
    symbol: "XAUUSD",
    sourceRows: candles.length,
    trainRows: split,
    testRows: candles.length - split,
    splitIndex: split,
    trainFrom: utcString(candles[0].time),
    trainTo: utcString(candles[split - 1].time),
    testFrom: utcString(candles[split].time),
    testTo: utcString(candles[candles.length - 1].time),
    fourHrBars: engine.bars4h.length,
    options: resolved,
    train,
    test,
    trainFilterStats,
    testFilterStats,
    // Backward-compatible top-level metrics continue to represent training only.
    signals: train.signals,
    trades: train.trades,
    wins: train.wins,
    losses: train.losses,
    open: train.open,
    unfilled: train.unfilled,
    winRate: train.winRate,
    grossPoints: train.grossPoints,
    grossUsdPerLot: train.grossUsdPerLot,
    avgWinPoints: train.avgWinPoints,
    avgLossPoints: train.avgLossPoints,
    avgR: train.avgR,
    maxDrawdown: train.maxDrawdown,
    maxDrawdownUsd: train.maxDrawdownUsd,
    filterStats: trainFilterStats,
    breaks5m: engine.breaks5m,
    breaks4h: engine.breaks4h,
  };
}

/** Run standalone: `npx tsx server/src/backtest.ts` from the repo root. */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const requireMain = typeof require !== "undefined" ? require : undefined;
if (requireMain && requireMain.main === module) {
  const filePath = join(__dirname, "..", "data", "XAUUSD_M5_2025.csv");
  const candles = loadCandles(filePath);
  const result = runBacktest(candles, { spread: 0.2, slippage: 0.1, minRR: 1.5 });

  console.log("=== XAUUSD 5m backtest — strategy v1 ===");
  console.log(
    `source: ${result.sourceRows} rows, HistData fixed EST converted to UTC ` +
      `${utcString(candles[0].time)} .. ${utcString(candles[candles.length - 1].time)}`
  );
  console.log(
    `train: ${result.trainRows} rows (70%) ${result.trainFrom} .. ${result.trainTo} | ` +
      `test: ${result.testRows} rows (30%) ${result.testFrom} .. ${result.testTo} (untouched)`
  );
  console.log(`4H bars: ${result.fourHrBars} | structure breaks: 4H ${result.breaks4h}, 5M ${result.breaks5m} of ${result.sourceRows} candles`);
  console.log("\n--- Untouched 30% Holdout Results ---");
  console.log(
    `signals: ${result.test.signals.length} | trades: ${result.test.trades.length} | ` +
      `wins: ${result.test.wins} | losses: ${result.test.losses} | open: ${result.test.open} | unfilled: ${result.test.unfilled}`
  );
  console.log(
    `win rate: ${result.test.winRate.toFixed(1)}% | net PnL: ${result.test.grossPoints.toFixed(2)} points ` +
      `(${result.test.grossUsdPerLot.toFixed(2)} USD per standard lot) | avg R: ${result.test.avgR?.toFixed(2) ?? "n/a"}`
  );
  console.log(
    `max drawdown: ${result.test.maxDrawdown.toFixed(2)} points ` +
      `(${result.test.maxDrawdownUsd.toFixed(2)} USD per standard lot)`
  );
  console.log(
    `options: spread=${result.options.spread} slippage=${result.options.slippage} ` +
      `atrBuffer=${result.options.atrBuffer} atrLookback=${result.options.atrLookback} ` +
      `orderExpiryCandles=${result.options.orderExpiryCandles} minRR=${result.options.minRR} ` +
      `ruleHtfZone=${result.options.ruleHtfZone}`
  );

  console.log(`\n--- Signal Details ---`);
  console.log(`signals fired: ${result.signals.length}`);
  const filledCount = result.signals.length - result.unfilled;
  console.log(
    `trades: ${result.trades.length} (filled ${filledCount}, unfilled ${result.unfilled})`
  );
  console.log(
    `wins: ${result.wins} losses: ${result.losses} open at end of train: ${result.open} ` +
      `win rate: ${result.winRate.toFixed(1)}%`
  );
  console.log(
    `gross PnL: ${result.grossPoints.toFixed(2)} points ` +
      `(${result.grossUsdPerLot.toFixed(2)} USD per standard lot)`
  );
  if (result.avgWinPoints !== null) {
    console.log(`avg win: ${result.avgWinPoints.toFixed(2)} points`);
  }
  if (result.avgLossPoints !== null) {
    console.log(`avg loss: ${result.avgLossPoints.toFixed(2)} points`);
  }
  if (result.avgR !== null) {
    console.log(`avg R: ${result.avgR.toFixed(2)}`);
  }
  console.log(
    `max drawdown: ${result.maxDrawdown.toFixed(2)} points ` +
      `(${result.maxDrawdownUsd.toFixed(2)} USD per standard lot)`
  );

  console.log("\n--- Filter Rejection Stats ---");
  console.log(`break candles evaluated: ${result.filterStats.totalSignalsConsidered}`);
  console.log(`  rejected - no 4H bias: ${result.filterStats.noBias}`);
  console.log(`  rejected - no 4H liquidity sweep: ${result.filterStats.noSweep}`);
  console.log(`  rejected - no 5M structure shift: ${result.filterStats.noShift}`);
  console.log(`  rejected - no entry zone (FVG/OB): ${result.filterStats.noZone}`);
  console.log(`  rejected - price already past entry: ${result.filterStats.pastEntry}`);
  console.log(`  rejected - no valid target: ${result.filterStats.noTarget}`);
  console.log(`  signals generated: ${result.signals.length}`);

  console.log("\n--- Trade Log ---");
  for (const t of result.trades) {
    const filled = t.fillIndex === null ? "never" : `c${t.fillIndex}@${utcStringShort(candles[t.fillIndex].time)}`;
    const exited =
      t.exitIndex === null
        ? "never"
        : `c${t.exitIndex}@${t.exitPrice!.toFixed(3)} (${utcStringShort(candles[t.exitIndex].time)})`;
    const r = t.rMultiple !== null ? ` R=${t.rMultiple.toFixed(2)}` : "";
    const zone = t.signal.zone;
    const zoneStr = `[${zone.low.toFixed(3)},${zone.high.toFixed(3)}] ${zone.type}`;
    console.log(
      `  ${t.direction.padEnd(9)} shift c${t.shiftIndex} entry ${t.entry.toFixed(3)} stop ${t.stop.toFixed(3)} target ${t.target.toFixed(3)} zone ${zoneStr} ` +
        `filled@${filled} exit ${exited} -> ${t.result.toUpperCase().padEnd(5)} pnl ${t.pnlPoints.toFixed(3)} pts${r}`
    );
  }

  // Validation checks
  console.log("\n--- Validation Checks ---");
  let validationErrors = 0;
  for (const t of result.trades) {
    const dir = t.direction;
    const entry = t.entry;
    const target = t.target;
    const stop = t.stop;
    const shiftIdx = t.shiftIndex;
    const fillIdx = t.fillIndex;
    const exitIdx = t.exitIndex;

    // Check TP beyond entry
    if (dir === "bullish" && target <= entry) {
      console.log(`  ERROR: Signal c${shiftIdx} bullish but target ${target} <= entry ${entry}`);
      validationErrors++;
    }
    if (dir === "bearish" && target >= entry) {
      console.log(`  ERROR: Signal c${shiftIdx} bearish but target ${target} >= entry ${entry}`);
      validationErrors++;
    }

    // Check fill after shift
    if (fillIdx !== null && fillIdx <= shiftIdx) {
      console.log(`  ERROR: Signal c${shiftIdx} filled at c${fillIdx} (not after shift)`);
      validationErrors++;
    }

    // Check exit after fill (exit on the fill candle itself is allowed).
    if (exitIdx !== null && fillIdx !== null && exitIdx < fillIdx) {
      console.log(`  ERROR: Signal c${shiftIdx} exited at c${exitIdx} (not after fill c${fillIdx})`);
      validationErrors++;
    }
  }
  if (validationErrors === 0) {
    console.log("  All checks passed: TP beyond entry, fills after signal, exits after fills.");
  }
}
