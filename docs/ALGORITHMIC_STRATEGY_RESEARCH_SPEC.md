# Aurisor Street — Algorithm Research & Strategy Framework Specification

**Status:** Research specification / proposed implementation plan  
**Project:** Aurisor Street (separate from Arcametra)  
**Target platform:** MetaTrader 5 Expert Advisor (MQL5) with Node/TypeScript API  
**Implementation status:** Not implemented by this document. No live-trading approval.

## 1. Executive decision

Aurisor Street should not market its first release as institutional HFT. The current product architecture is a retail MT5 EA polling an API every 30–60 seconds. That is not the infrastructure required for exchange-colocated, microsecond-level HFT, and retail OTC FX/CFD feeds do not provide a consolidated market-wide order book.

The practical target is a **short-horizon systematic trading engine** that can run on MT5, with strategies inspired by institutional research but validated against the actual broker feed, costs and execution model.

There is no credible public leaderboard of the most profitable HFT strategies. Proprietary firms do not publish comparable audited strategy-level returns. Academic results identify mechanisms and conditional effects, not a guaranteed profitable recipe. Aurisor Street must select strategies by reproducible, cost-adjusted out-of-sample evidence.

**Initial recommendation:** keep the existing Strategy V1 as a frozen benchmark, then evaluate independent candidate modules:
1. Regime classification.
2. Short-horizon momentum / breakout continuation.
3. Regime-filtered mean reversion.
4. Volatility expansion / compression breakout.
5. Optional order-flow imbalance or microprice features only where the broker feed supplies reliable event/depth data.

Do not combine every strategy into one opaque score initially. Test each candidate separately, then test a small ensemble only if it improves net out-of-sample performance and risk.

## 2. Scope and non-goals

### In scope
- Research and reproducible evaluation of algorithmic strategies suitable for MT5.
- Historical bar and, where available, tick/event-level datasets.
- Broker-aware execution simulation: spread, commission, swap, slippage, latency, rejected orders and partial fills where relevant.
- Strategy versioning, risk controls, signal generation and telemetry.
- Demo forward-testing before any live-account enablement.

### Out of scope for the first release
- Claims of true HFT, exchange colocation or guaranteed profitability.
- Market making that requires reliable queue position and direct exchange order-book access.
- Cross-venue latency arbitrage without synchronised feeds and execution access at both venues.
- Deep neural order-book models before sufficient high-quality event-level data exists.
- Automatic strategy promotion to live trading based solely on a backtest.

## 3. Strategy families to research

The table is a research priority guide, not a ranking by profitability.

| Strategy family | Core mechanism | Data requirement | MT5 suitability | Main risks |
|---|---|---|---|---|
| Short-horizon momentum / continuation | Price and order-flow pressure persist briefly after an information or liquidity event | OHLCV; tick data improves timing | High | Chasing exhausted moves, spread and slippage |
| Volatility breakout | Expansion after compression or range formation | OHLC, ATR/range, session context | High | False breaks, gaps, event volatility |
| Regime-filtered mean reversion | Reversion toward a local fair-value proxy in range-bound regimes | OHLC/ticks, volatility and trend filters | High | Trend-day losses, unstable regime labels |
| Statistical arbitrage / pairs | Relative-value spread deviates from a stable relationship | Synchronous multi-instrument history | Medium | Correlation breakdown, non-stationarity, execution mismatch |
| Order-flow imbalance (OFI) | Net aggressive/passive order-flow pressure predicts short-horizon price changes | Reliable trades/quotes or depth events | Low–medium | Broker-specific feed, noisy volume, missing events |
| Queue imbalance / microprice | Bid/ask queue asymmetry estimates near-term price pressure | Level-2 depth with stable update semantics | Low | Retail broker depth may be incomplete or synthetic |
| Inventory-aware market making | Quote both sides while managing inventory and adverse selection | Full order book, queue position, fast execution | Low | Inventory accumulation, toxic flow, queue disadvantage |
| Lead–lag / cross-venue | One instrument or venue incorporates information before another | Synchronized feeds and execution on both legs | Low | Latency, stale quotes, basis and legging risk |
| Hawkes/event-intensity models | Self-exciting order/trade events forecast activity or liquidity | Large event-level dataset | Research only | Estimation instability and overfitting |
| DeepLOB / ML book models | Neural models infer short-horizon book state and direction | Large, clean, venue-specific L2 data | Research only | Data hunger, regime drift, leakage, deployment complexity |
| Trend following / time-series momentum | Persistent directional movement over longer horizons | Multi-year bars across assets | High | Long drawdowns, whipsaw and parameter sensitivity |

TWAP, VWAP, POV and Almgren–Chriss-style execution are **execution methods**, not standalone alpha strategies. They may be useful later if Aurisor Street controls order slicing and has an execution problem to solve.

## 4. Proposed research architecture

Use a modular pipeline with explicit interfaces:

1. **Data ingestion** — import broker/HistData CSV, MT5 exports and future tick/depth feeds. Preserve raw files and source metadata.
2. **Data validation** — check timestamp timezone, duplicates, missing intervals, invalid OHLC, symbol specification, trading sessions and feed changes.
3. **Feature generation** — compute causal features using only information available at decision time.
4. **Regime classifier** — label trend, range, high-volatility and low-volatility states using past data only.
5. **Candidate strategy modules** — each produces a candidate signal and rationale, without placing orders.
6. **Signal/risk gate** — reject signals failing spread, volatility, session, exposure, daily-loss, duplicate and reward/risk constraints.
7. **Execution simulator** — model order lifecycle and broker-specific costs.
8. **Portfolio/risk layer** — combine approved signals under account-level exposure and correlation limits.
9. **Evaluation/reporting** — chronological holdouts, walk-forward analysis, cost stress tests and trade-level diagnostics.
10. **MT5 adapter** — translate approved signal intents into broker-specific orders with server-side SL/TP and EA-side protections.

Candidate strategy output should be deterministic and versioned. Every signal must record the strategy version, data timestamp, feature snapshot or reproducible reference, direction, order type, entry, stop, target, expiry, risk estimate and rejection/acceptance reason.

## 5. Data and market microstructure requirements

### Minimum bar-data standard
- UTC-normalized timestamps, with original timezone and source documented.
- OHLC values validated for each bar.
- Symbol, broker, contract specification and price precision recorded.
- Spread history if available; otherwise use conservative spread assumptions and clearly mark them as estimates.
- Commission, swap, contract size, tick size, tick value, minimum lot, lot step and trading hours recorded.
- No forward filling across market closures as if trades were possible.

### Tick and depth data
Tick data is necessary to improve intrabar fill ordering and realistic stop/target simulation. Depth/event data is required before claiming OFI, queue imbalance, microprice, market making or event-intensity features are genuinely measured.

MT5 tick volume is not automatically equivalent to centralized traded volume. For OTC FX/CFDs, broker quotes and depth are venue/provider-specific. Do not treat them as a consolidated global market.

### Synchronization
For multi-symbol or lead–lag tests, align timestamps to a common clock and quantify feed delay. If timestamp quality or latency cannot be measured, do not claim a tradable lead–lag edge.

## 6. Evaluation protocol — mandatory gates

Every strategy candidate must pass all gates before it can be considered for demo forward-testing.

### Gate A — Data integrity
- Verify chronological ordering, duplicates, missing bars and timezone conversions.
- Confirm no feature uses future candles or future-confirmed pivots before they would have been observable.
- Confirm higher-timeframe candles are only used after they close.
- Keep a manifest of source files, hashes, symbols, date ranges and transformations.

### Gate B — Chronological validation
- Split data chronologically into train, validation and untouched final test periods.
- Do not tune on the final test set.
- Use rolling or expanding walk-forward windows.
- Keep an additional recent holdout when enough data exists.
- Report results by symbol, session, volatility regime and year/quarter.

### Gate C — Realistic execution
Model at least:
- Bid/ask spread at entry and exit.
- Commission and swap/financing.
- Adverse slippage and variable spread during volatility.
- Signal-to-order latency and quote movement.
- Requotes, rejections and missed fills where the broker supports them.
- Limit-order non-fill and expiry.
- Intrabar stop/target ordering. OHLC-only bars cannot establish which level was hit first when both lie inside one candle; use tick replay or a conservative assumption.

### Gate D — Robustness
- Stress costs above the observed baseline.
- Test parameter neighborhoods, not only one optimized setting.
- Check performance stability across market regimes and time windows.
- Measure sensitivity to small timestamp, spread and execution perturbations.
- Compare with simple baselines and the frozen Strategy V1 benchmark.
- Use multiple-testing/selection-bias controls when many candidates or parameter sets are tried.

### Gate E — Risk and reporting
Report, at minimum:
- Net return and net expectancy after all modeled costs.
- Profit factor, win rate and average win/loss.
- Maximum drawdown, drawdown duration and recovery.
- Sharpe/Sortino with stated sampling assumptions.
- Trade count, exposure, turnover and average holding time.
- Tail loss, worst day/week and consecutive-loss distribution.
- Results by symbol, session and regime.
- Confidence intervals or resampling analysis where practical.

A high win rate alone is not proof of profitability. A candidate with attractive aggregate returns but unstable regime or holdout performance must fail.

### Gate F — Demo forward test
- Run on demo accounts for multiple market conditions and several weeks at minimum; extend if trade count is insufficient.
- Log every signal, quote, order request, fill, modification, rejection and exit.
- Compare simulated versus realized spread, slippage, fill rate and latency.
- Do not enable live trading until the strategy, execution and legal/compliance gates are separately approved.

## 7. Known baseline findings from the current repository

The current codebase already contains a Strategy V1 implementation and a backtest harness. The visible implementation is **not HFT**:
- It consumes closed 5-minute candles.
- It builds 1-hour and 4-hour candles internally.
- Directional bias is derived from 4-hour market structure.
- Liquidity sweep, 5-minute structure shift and 5-minute FVG/order-block zones contribute to entry selection.
- A 1-hour zone condition is optional.
- Signals are limit orders with a stop and a target based on opposite liquidity.

The current backtest implementation splits candles into 70% train and 30% test, but the shown simulation loop processes only the training slice. The reported test partition is therefore not yet an actual untouched out-of-sample evaluation. This must be fixed before any performance claim is made.

Other baseline limitations to audit before trusting results:
- OHLC-only simulation cannot reliably resolve intrabar event ordering.
- Default spread and slippage are zero unless supplied, which is not a realistic profitability baseline.
- The data loader expects a specific semicolon-delimited UTC format; source conversion and timezone assumptions need explicit tests.
- Strategy assumptions such as sweep expiry and higher-timeframe zone confirmation need sensitivity analysis.
- The repository's current minimal API is only a health endpoint; this research specification does not add a live signal service.

Preserve V1 unchanged as a benchmark while building research candidates. Any fix to the baseline should be isolated, tested and documented rather than silently changing the benchmark.

## 8. Recommended phased roadmap

### Phase 0 — Establish a trustworthy benchmark
1. Freeze and tag current Strategy V1.
2. Repair the backtest so train, validation and untouched test periods are genuinely simulated.
3. Add realistic cost configuration and conservative intrabar handling.
4. Add reproducible dataset manifests and summary reports.
5. Establish baseline metrics per symbol and period.

### Phase 1 — Simple, interpretable candidate strategies
1. Implement regime labels using causal features.
2. Implement momentum/continuation as an independent module.
3. Implement volatility breakout as an independent module.
4. Implement mean reversion with a strict range-regime gate.
5. Compare each module with V1 and simple buy/hold or random-entry controls where appropriate.

### Phase 2 — Combination and portfolio controls
1. Combine only candidates with demonstrably complementary returns.
2. Add correlation-aware exposure limits and account-level risk budgeting.
3. Test portfolio drawdown and simultaneous signal behavior.
4. Keep a complete audit trail of strategy selection and version changes.

### Phase 3 — Microstructure research, conditional on data
1. Audit actual broker tick/depth feed semantics.
2. If reliable, add OFI and microprice as features.
3. Only research lead–lag with synchronized executable venues.
4. Treat Hawkes and DeepLOB as experimental projects requiring substantially more event-level data.

### Phase 4 — MT5 demo validation
1. Implement the selected candidate in the shared strategy interface.
2. Verify signal parity between research engine and EA/API.
3. Run demo forward tests and reconcile every execution.
4. Review operational, security and compliance controls before any live rollout.

## 9. Architecture and engineering constraints

- Keep Aurisor Street completely separate from Arcametra: repositories, Supabase, Render, Vercel, credentials, wallets and user data.
- Do not add paid market-data dependencies unless the user explicitly approves the cost.
- Do not assume a VPS, RDP or colocated server is available.
- Keep strategy modules independent and small; avoid premature distributed/replay architecture.
- The MT5 EA must never request or store broker login credentials.
- Every order must have broker-side stop loss and take profit where supported.
- Preserve user risk controls, kill switch, duplicate-signal protection and subscription/license gates.
- Never silently enable live trading or change risk defaults.
- No production deployment or merge to main without explicit approval.
- Do not store secrets in source control.

## 10. Decision register

| Decision | Current position |
|---|---|
| Product description | Retail MT5 systematic EA; do not claim institutional HFT |
| Baseline | Existing Strategy V1, frozen for comparison |
| Initial candidates | Momentum, volatility breakout, regime-filtered mean reversion |
| Microstructure models | Conditional on reliable tick/depth data |
| Data-feed spend | $0 assumption unless user approves otherwise |
| Validation | Chronological holdout + walk-forward + realistic costs + demo forward test |
| Live trading | Not approved by this specification |
| Subscription pricing | Solo $12.99/month; Team $21.99/month; Institutional $51.99/month |
| Production changes | Require explicit approval |

## 11. Research references

These sources motivate the research families; they do not establish guaranteed profitability.

1. U.S. Securities and Exchange Commission, *Staff Report on Algorithmic Trading in U.S. Capital Markets* (2020): https://www.sec.gov/files/Algo_Trading_Report_2020.pdf
2. Bank for International Settlements, *High-frequency trading in the foreign exchange market* (2011): https://www.bis.org/publ/mktc05.htm
3. Bank for International Settlements, *The foreign exchange market: execution landscape* (2025): https://www.bis.org/publ/qtrpdf/r_qt2503x.htm
4. Marco Avellaneda and Sasha Stoikov, *High-frequency trading in a limit order book*: https://doi.org/10.1080/14697680701381228
5. Rama Cont, Arseniy Kukanov and Sasha Stoikov, *The Price Impact of Order Book Events*: https://doi.org/10.1093/jjfinec/nbt003
6. Carol Osler, *Currency Orders and Exchange Rate Dynamics*: https://www.newyorkfed.org/research/staff_reports/sr125.html
7. Tobias Moskowitz, Yao Hua Ooi and Lasse Heje Pedersen, *Time Series Momentum*: https://doi.org/10.3982/ECTA9962
8. Robert Almgren and Neil Chriss, *Optimal Execution of Portfolio Transactions*: https://doi.org/10.2139/ssrn.53501
9. Zihao Zhang et al., *DeepLOB: Deep Convolutional Neural Networks for Limit Order Books*: https://arxiv.org/abs/1808.03668
10. Bacry, Mastromatteo and Muzy, *Hawkes Processes in Finance*: https://doi.org/10.1146/annurev-statistics-040120-021521

---
**Research integrity note:** This document is a technical research and validation plan, not investment advice, a promise of returns, or authorization to deploy a strategy to live accounts.
