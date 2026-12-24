# XAUUSD historical screening — research candidates

## Status

This is a first-pass historical screen of the research candidate module. It is **not** a profitability claim, a broker-execution simulation, or approval for live trading. The existing V1 strategy has not yet been benchmarked in this report.

## Data audit

Primary source: `XAUUSD_M1_2015_2026.csv`

- 4,153,636 M1 rows.
- Coverage: 2015-01-01 23:01 through 2026-11-13 21:58 (source timestamps).
- No missing OHLC fields, duplicate timestamps, or invalid OHLC ranges.
- 7,398 gaps greater than one minute; longest gap 4,576 minutes.
- Volume is zero throughout, so it is not usable as a volume/order-flow input.
- No historical spread or commission fields are supplied.

Secondary source: `DAT_MT_XAUUSD_M1_2026_YTD (1).csv`

- 309,251 rows, with two duplicate timestamps.
- Its timestamps are five hours ahead of the primary file. After shifting the secondary timestamps back five hours and removing duplicate timestamps, all 309,249 overlapping OHLC rows match the primary file exactly.
- Treat this as a timezone-shifted integrity copy, not an independent price feed.

No synthetic candles were inserted. Higher timeframes were aggregated from observed M1 OHLC bars into UTC-aligned 5M, 15M and 1H buckets.

## Method

- Candidate defaults from `researchStrategies.ts`: ATR 14, volatility baseline 50, efficiency period 20, breakout lookback 20, mean period 20, high-volatility ratio 1.35, mean-deviation Z 1.5, stop 1.5 ATR, minimum reward/risk 1.25.
- Signals are generated after a candle closes and entered at the next candle open.
- One position at a time; no overlapping candidate trades.
- Stop is evaluated before target when both are touched in one OHLC bar.
- Entry is rejected if a gap leaves the actual fill below the minimum net reward/risk after the round-trip spread assumption.
- Chronological 70/30 split. First 70% is development/train; final 30% is holdout. No parameter optimization was performed on the holdout.
- Screening costs: 0.20 XAUUSD price units round-trip spread plus 0.10 adverse slippage on entry and 0.10 on exit. These are **assumptions**, not measured broker costs. Commission is not represented because none was provided.

## Results

All figures below are the combined candidate selector (momentum, volatility breakout, mean reversion), with the screening costs above. PnL and drawdown are XAUUSD price points, not account-currency returns.

| Timeframe | Train trades | Train net points | Train PF | Holdout trades | Holdout net points | Holdout PF | Holdout win rate | Holdout max DD |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| M1 | 3,664 | -859.80 | 0.77 | 7,921 | -2,771.55 | 0.84 | 38.24% | 2,799.02 |
| M5 | 1,802 | -337.68 | 0.87 | 2,098 | -612.83 | 0.92 | 39.47% | 657.26 |
| M15 | 1,018 | -252.23 | 0.87 | 862 | -816.47 | 0.84 | 39.44% | 1,194.41 |
| H1 | 502 | -52.40 | 0.97 | 271 | -705.55 | 0.77 | 34.69% | 821.77 |

## Interpretation

- The current default combined candidate model fails this first screen: every timeframe is net-negative in both train and holdout under the stated costs.
- The mean-reversion branch accounts for most holdout losses across the tested timeframes. It should not be promoted into the live selector in its current form.
- The volatility-breakout branch has a small positive M1 holdout result in this screen, but its sample is too small to establish an edge; it is not approved.
- The momentum branch is also negative in this screen.
- This is not a reason to tune directly against the holdout. Doing so would contaminate the holdout and invite overfitting.

## Next validation work

1. Benchmark the existing V1 engine on the same M1-derived 5M data and identical chronological split/cost assumptions.
2. Add broker-specific spread, commission, symbol contract and execution assumptions before drawing economic conclusions.
3. Investigate and redesign the mean-reversion logic; separately test breakout variants on development data only.
4. Use rolling walk-forward folds on the development period, then reserve a new untouched period for final confirmation.
5. Do not connect these candidates to live execution until they beat V1 after realistic costs and pass forward demo testing.

## Reproducibility note

The candidate rules are the defaults in `server/src/researchStrategies.ts`. The fill-time reward/risk guard is implemented in `server/src/researchBacktest.ts`. The uploaded CSVs are not committed to this repository; this report records the dataset audit and the screening assumptions/results.


## Existing V1 benchmark — preliminary independent replay

The existing V1 strategy rules were independently replayed from the current repository source against the same M1 dataset aggregated into 5M candles. Costs were set to 0.20 price units round-trip spread and 0.10 adverse slippage on entry and exit. The 70/30 chronological split was applied to the aggregated 5M series, with causal engine state carried across the boundary and pending orders/positions reset at the boundary.

| Metric | V1 train | V1 holdout |
|---|---:|---:|
| Closed/marked trades | 10,533 | 4,315 |
| Net points | -3,059.44 | -1,609.69 |
| Profit factor | 0.77 | 0.89 |
| Win rate | 42.04% | 40.81% |
| Max drawdown | 3,082.78 | 1,851.00 |

**Verification caveat:** this is an independent Python replay of the repository's TypeScript V1 rules, not yet a run of the official TypeScript backtest runner. It should be treated as a preliminary baseline until the figures are cross-checked with the repository runner on the same source data.

The M5 research candidate screen above reported -612.83 holdout points and PF 0.92, versus V1's preliminary -1,609.69 and PF 0.89. This is an encouraging relative result, but not a validated improvement: the candidate uses next-bar market entries while V1 uses resting limit orders, so the entry models are not yet execution-equivalent. Both are net-negative and neither is approved for live trading.


## Execution-normalized comparison tooling

The V1 backtester now supports an optional `market_next_open` execution mode in addition to its native resting-limit mode. This lets the V1 signal logic and research candidates be evaluated with a shared next-bar-open entry convention, including adverse slippage, bracket-gap rejection and a minimum net reward/risk check at the actual fill.

A streaming CSV runner was added:

```bash
cd server
npm run backtest:xau -- /path/to/XAUUSD_M1_2015_2026.csv
```

It aggregates observed M1 rows into UTC-aligned M5 bars without synthesizing missing candles, then reports V1 native-limit and next-open train/holdout metrics plus momentum, volatility-breakout, mean-reversion and combined research results under the same next-open spread/slippage assumptions. Each research family is also reported independently. The holdout uses pre-holdout bars only for causal indicator warm-up; signals and trades are restricted to the holdout segment, and positions are marked at the segment boundary. The runner is now implemented, but its official TypeScript execution against the uploaded file is still pending CI and a runtime capable of accessing the uploaded CSV.
