import { Candle } from "./swing";
import { StructureTracker } from "./structure";
import { detectLiquiditySweeps } from "./liquidity";
import { detectFvgAt, FairValueGap } from "./fvg";
import { buildOrderBlock, lastOppositeColour } from "./orderBlock";
export type { Candle };

export type StrategyV1Direction = "bullish" | "bearish";

export interface StrategyV1Options {
  /** ATR multiplier added beyond the zone for the stop loss (default 1). */
  atrBuffer?: number;
  /** ATR lookback in candles (default 14). */
  atrLookback?: number;
  /** Minimum reward-to-risk ratio for the target (default 1.5). */
  minRR?: number;
  /** A 4H sweep stays valid for this many 4H candles (default 6, an assumption). */
  sweepExpiryBars?: number;
}

export interface StrategyV1Signal {
  strategy: "v1";
  version: 1;
  /** Trade direction, inherited from the 4H structure bias. */
  direction: StrategyV1Direction;
  /** Always a limit order at the near edge of the entry zone. */
  type: "limit";
  /** Limit entry price: zone high for bullish, zone low for bearish. */
  entry: number;
  /** Stop loss: beyond the zone edge plus atrBuffer x ATR. */
  stop: number;
  /** Take profit: next opposite liquidity beyond the entry. */
  target: number;
  /** ATR at the shift candle, used for the stop buffer. */
  atr: number;
  /** Entry zone (FVG or order block) on the 5M timeframe. */
  zone: {
    low: number;
    high: number;
    /** "fvg" or "orderblock". */
    type: "fvg" | "orderblock";
    /** Index of the candle that formed the zone on 5M. */
    candleIndex: number;
  };
  /** 4H break of structure that established the bias. */
  bias: {
    candleIndex: number;
    time: number;
    price: number;
    type: StrategyV1Direction;
  };
  /** 5M break of structure (structure shift) in the bias direction. */
  shift: {
    candleIndex: number;
    time: number;
    price: number;
  };
  /** Time of the shift candle: the signal is evaluated on that close only. */
  expiry: number;
}

export interface FilterStats {
  totalSignalsConsidered: number;
  noBias: number;
  noSweep: number;
  noShift: number;
  noZone: number;
  pastEntry: number;
  noTarget: number;
}

const FOUR_HOURS = 4 * 60 * 60;
/** 4H bars searched for sweep levels. */
const SWEEP_WINDOW = 200;

interface Zone {
  low: number;
  high: number;
  type: "fvg" | "orderblock";
  candleIndex: number;
}

/**
 * Strategy v1, one closed 5M candle at a time. The backtester and the live
 * server both use this, so they cannot drift apart. 4H bars are built here.
 */
export class StrategyEngine {
  readonly candles: Candle[] = [];
  readonly bars4h: Candle[] = [];
  readonly filterStats: FilterStats = {
    totalSignalsConsidered: 0, noBias: 0, noSweep: 0, noShift: 0,
    noZone: 0, pastEntry: 0, noTarget: 0,
  };
  breaks5m = 0;
  breaks4h = 0;

  private readonly m5 = new StructureTracker();
  private readonly h4 = new StructureTracker();
  private forming: Candle | null = null;
  private bias: StrategyV1Signal["bias"] | null = null;
  /** 4H bar index of the last sweep below a low / above a high. */
  private sweptLows = -Infinity;
  private sweptHighs = -Infinity;
  private readonly fvgs: FairValueGap[] = [];
  private readonly blocks: Record<StrategyV1Direction, Zone | null> = { bullish: null, bearish: null };
  private readonly seenBlocks = new Set<string>();
  private readonly usedZones = new Set<string>();

  constructor(private readonly options: StrategyV1Options = {}) {}

  /**
   * Feed the next closed 5M candle. Pass canTrade=false while an order or
   * position is open: state still updates but no signal is produced.
   */
  push(candle: Candle, canTrade = true): StrategyV1Signal | null {
    this.add4h(candle);
    const i = this.candles.push(candle) - 1;
    const fvg = detectFvgAt(this.candles, i);
    if (fvg) this.fvgs.push(fvg);

    const breaks = this.m5.update(this.candles, i);
    this.breaks5m += breaks.length;
    for (const { type } of breaks) this.addBlock(type, i);

    if (!canTrade || breaks.length === 0) return null;
    const stats = this.filterStats;
    stats.totalSignalsConsidered++;

    if (!this.bias) return this.reject("noBias");
    const direction = this.bias.type;
    const long = direction === "bullish";
    // Longs need liquidity taken below lows, shorts above highs.
    const swept = long ? this.sweptLows : this.sweptHighs;
    if (this.bars4h.length - 1 - swept >= (this.options.sweepExpiryBars ?? 6)) {
      return this.reject("noSweep");
    }
    // The shift must be a NEW break on this candle, in the bias direction.
    const shift = breaks.find((b) => b.type === direction);
    if (!shift) return this.reject("noShift");

    const zone = this.pickZone(direction, i);
    if (!zone || this.usedZones.has(`${zone.candleIndex}:${zone.type}`)) {
      return this.reject("noZone");
    }
    const entry = long ? zone.high : zone.low;
    if (long ? candle.close <= entry : candle.close >= entry) return this.reject("pastEntry");

    const atr = this.atr(i);
    const buffer = (this.options.atrBuffer ?? 1) * atr;
    const stop = long ? zone.low - buffer : zone.high + buffer;
    const target = this.target(direction, entry, stop, i);
    if (target === null) return this.reject("noTarget");

    this.usedZones.add(`${zone.candleIndex}:${zone.type}`);
    return {
      strategy: "v1",
      version: 1,
      direction,
      type: "limit",
      entry,
      stop,
      target,
      atr,
      zone,
      bias: this.bias,
      shift: { candleIndex: i, time: shift.time, price: shift.price },
      expiry: candle.time,
    };
  }

  private reject(reason: Exclude<keyof FilterStats, "totalSignalsConsidered">): null {
    this.filterStats[reason]++;
    return null;
  }

  /** A 4H bar is final once a candle from a later 4H bucket arrives. */
  private add4h(c: Candle): void {
    const time = Math.floor(c.time / FOUR_HOURS) * FOUR_HOURS;
    const bar = this.forming;
    if (bar && bar.time === time) {
      bar.high = Math.max(bar.high, c.high);
      bar.low = Math.min(bar.low, c.low);
      bar.close = c.close;
      return;
    }
    if (bar) this.close4h(bar);
    this.forming = { time, open: c.open, high: c.high, low: c.low, close: c.close };
  }

  private close4h(bar: Candle): void {
    const i = this.bars4h.push(bar) - 1;
    for (const b of this.h4.update(this.bars4h, i)) {
      this.breaks4h++;
      this.bias = { candleIndex: i, time: b.time, price: b.price, type: b.type };
    }
    const recent = this.bars4h.slice(-SWEEP_WINDOW);
    for (const sweep of detectLiquiditySweeps(recent)) {
      if (sweep.candleIndex !== recent.length - 1) continue;
      // liquidity.ts: "sell-side" = wick below a low, "buy-side" = above a high.
      if (sweep.side === "sell-side") this.sweptLows = i;
      else this.sweptHighs = i;
    }
  }

  private addBlock(type: StrategyV1Direction, i: number): void {
    const obIndex = lastOppositeColour(this.candles, i, type);
    if (obIndex === null || this.seenBlocks.has(`${obIndex}:${type}`)) return;
    this.seenBlocks.add(`${obIndex}:${type}`);
    const ob = buildOrderBlock(this.candles, obIndex, i, this.candles[i], type, this.fvgs);
    const current = this.blocks[type];
    if (!ob.invalid && (!current || obIndex > current.candleIndex)) {
      this.blocks[type] = { low: ob.zoneLow, high: ob.zoneHigh, type: "orderblock", candleIndex: obIndex };
    }
  }

  /** Most recent FVG entry or order block formed before candle i. */
  private pickZone(direction: StrategyV1Direction, i: number): Zone | null {
    const ob = this.blocks[direction];
    for (let k = this.fvgs.length - 1; k >= 0; k--) {
      const f = this.fvgs[k];
      if (ob && f.candleIndex < ob.candleIndex) break;
      if (f.candleIndex < i && f.type === direction && !f.breakAway) {
        return { low: f.gapLow, high: f.gapHigh, type: "fvg", candleIndex: f.candleIndex };
      }
    }
    return ob;
  }

  /** Nearest confirmed opposite swing beyond the entry that meets minRR. */
  private target(direction: StrategyV1Direction, entry: number, stop: number, i: number): number | null {
    const minReward = (this.options.minRR ?? 1.5) * Math.abs(entry - stop);
    const sign = direction === "bullish" ? 1 : -1;
    const wanted = direction === "bullish" ? "high" : "low";
    let best: number | null = null;
    for (const s of this.m5.swings) {
      if (s.candleIndex >= i || s.type !== wanted) continue;
      const reward = (s.price - entry) * sign;
      if (reward >= minReward && (best === null || (s.price - best) * sign < 0)) best = s.price;
    }
    return best;
  }

  private atr(i: number): number {
    const start = Math.max(0, i - (this.options.atrLookback ?? 14) + 1);
    let sum = 0;
    for (let j = start; j <= i; j++) {
      const c = this.candles[j];
      const prev = j === 0 ? c.close : this.candles[j - 1].close;
      sum += Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev));
    }
    return sum / (i - start + 1);
  }
}

/** Signal on the last candle of a 5M history, or null. */
export function detectStrategyV1(
  candles: Candle[],
  options: StrategyV1Options = {}
): StrategyV1Signal | null {
  const engine = new StrategyEngine(options);
  let signal: StrategyV1Signal | null = null;
  for (const c of candles) signal = engine.push(c);
  return signal;
}
