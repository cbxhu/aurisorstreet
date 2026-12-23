import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { runBacktest } from "./backtest";
import { parseXauM1CsvLine } from "./xauData";
import type { Candle } from "./swing";

async function loadM1AsM5(filePath: string): Promise<Candle[]> {
  const input = createInterface({ input: createReadStream(filePath), crlfDelay: Infinity });
  const output: Candle[] = [];
  let current: Candle | null = null;
  let bucket = -1;
  let previousTime = -Infinity;

  for await (const line of input) {
    const candle = parseXauM1CsvLine(line);
    if (!candle) continue;
    if (candle.time <= previousTime) {
      throw new Error("Input XAUUSD M1 CSV must be strictly chronological.");
    }
    previousTime = candle.time;
    const nextBucket = Math.floor(candle.time / 300) * 300;
    if (!current || nextBucket !== bucket) {
      if (current) output.push(current);
      bucket = nextBucket;
      current = { ...candle, time: bucket };
    } else {
      current.high = Math.max(current.high, candle.high);
      current.low = Math.min(current.low, candle.low);
      current.close = candle.close;
    }
  }
  if (current) output.push(current);
  return output;
}

function printResult(label: string, result: ReturnType<typeof runBacktest>): void {
  for (const [name, metrics] of [["TRAIN", result.train], ["HOLDOUT", result.test]] as const) {
    const grossProfit = metrics.trades
      .filter((trade) => trade.pnlPoints > 0)
      .reduce((sum, trade) => sum + trade.pnlPoints, 0);
    const grossLoss = Math.abs(metrics.trades
      .filter((trade) => trade.pnlPoints < 0)
      .reduce((sum, trade) => sum + trade.pnlPoints, 0));
    const profitFactor = grossLoss > 0 ? (grossProfit / grossLoss).toFixed(3) : "n/a";
    console.log(
      `${label} ${name}: trades=${metrics.trades.length}, winRate=${metrics.winRate.toFixed(2)}%, ` +
      `netPoints=${metrics.grossPoints.toFixed(2)}, PF=${profitFactor}, ` +
      `maxDD=${metrics.maxDrawdown.toFixed(2)}`
    );
  }
}

async function main(): Promise<void> {
  const filePath = process.argv[2];
  if (!filePath) {
    throw new Error("Usage: npm run backtest:xau -- /path/to/XAUUSD_M1.csv");
  }
  const candles = await loadM1AsM5(filePath);
  console.log(`Loaded ${candles.length.toLocaleString()} M5 bars from ${filePath}`);
  const common = { spread: 0.2, slippage: 0.1, minRR: 1.5 };
  printResult("V1 LIMIT", runBacktest(candles, { ...common, entryMode: "limit" }));
  printResult("V1 NEXT-OPEN", runBacktest(candles, { ...common, entryMode: "market_next_open" }));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
