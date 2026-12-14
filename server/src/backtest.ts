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

export function runBacktest(
  candles: Candle[],
  options: BacktestOptions = {}
): BacktestResult {
  const spread = options.spread ?? 0;
  const slippage = options.slippage ?? 0;
  const atrBuffer = options.atrBuffer ?? 1;
  const atrLookback = options.atrLookback ?? 14;
  const orderExpiryCandles = options.orderExpiryCandles ?? 24;
  const minRR = options.minRR ?? 1.5;
  const ruleHtfZone = options.ruleHtfZone ?? false;

  const sourceRows = candles.length;
  const split = splitIndex(sourceRows);
  const train = candles.slice(0, split);
  const test = candles.slice(split);

  const engineOptions: StrategyV1Options = { atrBuffer, atrLookback, minRR, ruleHtfZone };
  const engine = new StrategyEngine(engineOptions);
  const trades: Trade[] = [];
  const signals: StrategyV1Signal[] = [];
  let active: Active | null = null;
  let unfilled = 0;

  for (let i = 0; i < train.length; i++) {
    const sig = engine.push(train[i], !active);
    if (sig !== null) {
      signals.push(sig);
      active = { sig, placedAt: i + 1, filled: false, fillIndex: null, entryEff: null };
    }

    if (active) {
      // Pending order expiry: cancel if not filled within orderExpiryCandles candles.
      if (!active.filled && i - active.placedAt >= orderExpiryCandles) {
        unfilled++;
        active = null;
      }
      if (active && !active.filled && active.placedAt <= i) {
        const fill = tryFill(active.sig, train[i], slippage);
        if (fill !== null) {
          active.filled = true;
          active.fillIndex = i;
          active.entryEff = fill;
        }
      }
      // Check stop/target starting on the fill candle itself (not only after it).
      if (active && active.filled && active.fillIndex !== null && i >= active.fillIndex) {
        const entryEff = active.entryEff as number;
        const stopEff =
          active.sig.direction === "bullish"
            ? active.sig.stop - slippage
            : active.sig.stop + slippage;
        const targetEff =
          active.sig.direction === "bullish"
            ? active.sig.target - slippage
            : active.sig.target + slippage;
        const res = tryExit(active.sig, entryEff, stopEff, targetEff, train[i], i > active.fillIndex);
        if (res) {
          const pnlPoints =
            active.sig.direction === "bullish"
              ? res.exitPrice - entryEff
              : entryEff - res.exitPrice;
          const risk = Math.abs(entryEff - stopEff);
          const rMultiple = risk > 0 ? (pnlPoints - spread) / risk : null;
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
            exitPrice: res.exitPrice,
            result: res.result,
            pnlPoints: pnlPoints - spread,
            pnlUsdPerLot: (pnlPoints - spread) * 100,
            signal: active.sig,
            rMultiple,
          });
          active = null;
        }
      }
    }

  }

  if (active) {
    if (active.filled) {
      const last = train[train.length - 1];
      const entryEff = active.entryEff as number;
      const pnlPoints =
        active.sig.direction === "bullish"
          ? last.close - entryEff
          : entryEff - last.close;
      const risk = Math.abs(entryEff - (active.sig.direction === "bullish" ? active.sig.stop - slippage : active.sig.stop + slippage));
      const rMultiple = risk > 0 ? pnlPoints / risk : null;
      trades.push({
        direction: active.sig.direction,
        entry: active.sig.entry,
        entryEff,
        stop: active.sig.stop,
        stopEff:
          active.sig.direction === "bullish"
            ? active.sig.stop - slippage
            : active.sig.stop + slippage,
        target: active.sig.target,
        targetEff:
          active.sig.direction === "bullish"
            ? active.sig.target - slippage
            : active.sig.target + slippage,
        shiftIndex: active.sig.shift.candleIndex,
        fillIndex: active.fillIndex,
        exitIndex: null,
        exitPrice: last.close,
        result: "open",
        pnlPoints,
        pnlUsdPerLot: pnlPoints * 100,
        signal: active.sig,
        rMultiple,
      });
    } else {
      unfilled++;
    }
  }

  const wins = trades.filter((t) => t.result === "win").length;
  const losses = trades.filter((t) => t.result === "loss").length;
  const open = trades.filter((t) => t.result === "open").length;
  const grossPoints = trades.reduce((sum, t) => sum + t.pnlPoints, 0);
  const grossUsdPerLot = trades.reduce((sum, t) => sum + t.pnlUsdPerLot, 0);
  const winsList = trades.filter((t) => t.result === "win").map((t) => t.pnlPoints);
  const lossesList = trades.filter((t) => t.result === "loss").map((t) => t.pnlPoints);
  const avgWinPoints =
    winsList.length > 0 ? winsList.reduce((sum, p) => sum + p, 0) / winsList.length : null;
  const avgLossPoints =
    lossesList.length > 0 ? lossesList.reduce((sum, p) => sum + p, 0) / lossesList.length : null;

  // Average R
  const rMultiples = trades.filter((t) => t.rMultiple !== null).map((t) => t.rMultiple!);
  const avgR = rMultiples.length > 0 ? rMultiples.reduce((sum, r) => sum + r, 0) / rMultiples.length : null;

  // Max drawdown
  let peak = 0;
  let maxDD = 0;
  let running = 0;
  for (const t of trades) {
    running += t.pnlPoints;
    if (running > peak) peak = running;
    const dd = peak - running;
    if (dd > maxDD) maxDD = dd;
  }
  const maxDrawdown = maxDD;
  const maxDrawdownUsd = maxDD * 100;

  return {
    symbol: "XAUUSD",
    sourceRows,
    trainRows: train.length,
    testRows: test.length,
    splitIndex: split,
    trainFrom: utcString(train[0].time),
    trainTo: utcString(train[train.length - 1].time),
    testFrom: test.length > 0 ? utcString(test[0].time) : "",
    testTo: test.length > 0 ? utcString(test[test.length - 1].time) : "",
    fourHrBars: engine.bars4h.length,
    options: { spread, slippage, atrBuffer, atrLookback, orderExpiryCandles, minRR, ruleHtfZone },
    signals,
    trades,
    wins,
    losses,
    open,
    unfilled,
    winRate: trades.length > 0 ? (wins / trades.length) * 100 : 0,
    grossPoints,
    grossUsdPerLot,
    avgWinPoints,
    avgLossPoints,
    avgR,
    maxDrawdown,
    maxDrawdownUsd,
    filterStats: engine.filterStats,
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
  console.log(`4H bars: ${result.fourHrBars} | structure breaks: 4H ${result.breaks4h}, 5M ${result.breaks5m} of ${result.trainRows} candles`);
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
