# Aurisors Street — Progress

Current phase: Roadmap item 0 — decisions pending (see SPEC.md section 7):
- strategy source, target markets and countries, plans and prices, legal entity, lawyer engaged.

Completed this session:
- Read attached Aurisors-Street.md spec.
- Saved spec as SPEC.md at repo root.
- Initialized PROGRESS.md.
- Set up TypeScript project (tsconfig.json, vitest, tsx).
- Implemented swing detection in TypeScript (src/swing.ts):
  - 3-candle rule: swing high when middle candle's high exceeds both neighbors' highs; swing low when middle candle's low is below both neighbors' lows.
  - Usable only after candle 3 closes: detectLatestSwing returns null with fewer than 3 candles; the last candle is never a swing (needs the next candle to close).
  - detectSwings() returns all confirmed swings in a closed-candle history.
  - detectLatestSwing() checks the second-to-last candle after candle 3 closes.
- Added tests (src/swing.test.ts): 12 tests, all passing.
- Ran demo (src/demo.ts): real output showing swing high at candle index 1 (price 105) and swing low at candle index 3 (price 94).
- Created Node/TypeScript/Express API in /server:
  - package.json with "build": "tsc", "start": "node dist/index.js", "test": "vitest run" scripts.
  - tsconfig.json (CommonJS, ES2020, strict).
  - src/index.ts: express app with GET /health returning { status: "ok" }, listens on process.env.PORT (default 3000).
  - npm install (express + types + vitest) succeeded; `npm run build` exits 0, emits dist/.
  - Smoke test: GET http://localhost:3000/health -> {"status":"ok"}.
- Implemented swing detection in /server (src/swing.ts):
  - 3-candle rule: swing high when middle candle's high strictly exceeds both neighbours' highs; swing low when middle candle's low is strictly below both neighbours' lows.
  - Usable only after candle 3 closes: detectLatestSwing returns null with fewer than 3 candles; the last candle is never a swing (needs the next candle to close); every returned swing is confirmed: true.
  - detectSwings() returns all confirmed swings in a closed-candle history.
- Added tests (src/swing.test.ts): 11 tests, all passing.
- Real output (compiled dist/swing.js):
  - detectSwings: swing high at candle index 1 (price 105), swing low at candle index 3 (price 94).
  - detectLatestSwing with 5 candles: swing low at index 3 (price 94); with 2 candles: null.
- Implemented structure breaks in /server (src/structure.ts):
  - Close-only: a candle breaks structure only when its CLOSE is strictly beyond a confirmed swing (close > swing high → bullish; close < swing low → bearish); a wick piercing the level does not count.
  - No lookahead: candles are processed in close order; a break at candle i is judged only against swings confirmed before candle i closes, and candle i-1 is confirmed as a swing only after candle i closes. Truncating the history never changes an earlier break.
  - The last candle can break structure but can never itself be a confirmed swing.
- Added tests (src/structure.test.ts): 10 tests, all passing (21 total across swing + structure).
- Real output (compiled dist/structure.js): close 106 > confirmed swing high 105 → bullish break at candle index 3; close 99/93 < confirmed swing low 100/94 → bearish breaks; wick high 106 with close 101 → no break; 3 candles → no breaks.
- Implemented liquidity sweeps in /server (src/liquidity.ts):
  - Close only: a candle sweeps liquidity when its wick pierces a level (close > level for buy-side above highs, close < level for sell-side below lows) but closes back inside (close <= level / close >= level); a wick alone is not enough — a close that stays beyond is a structure break, not a sweep.
  - Levels: confirmed swing highs/lows (exact), plus equal highs/lows where a prior candle's high/low is within 0.1 x ATR of the current candle's high/low.
  - No lookahead: candles are processed in close order; candle i is tested only against swings confirmed before it closes (candles <= i-2); candle i-1 is confirmed as a swing only after candle i closes. Truncating the history never changes an earlier sweep. The last candle can sweep but can never itself be a confirmed swing.
  - ATR (default 14 lookback) computed causally from candles up to i.
- Added tests (src/liquidity.test.ts): 7 tests, all passing (28 total across swing + structure + liquidity).
- Real output (compiled dist/liquidity.js): buy-side sweep at candle 3 (wick 106 beyond swing high 105, close 104 back inside); sell-side sweep at candle 6 (wick 88 below swing low 90, close 91 back inside); close 106 beyond 105 with close 106 → no sweep; equal highs 100 swept by wick 100.05 within 0.1 x ATR → buy-side sweep; equal high 0.2 away (beyond 0.1 x ATR) → no sweep; fewer than 3 candles → no sweeps.
- Implemented FVG detection in /server (src/fvg.ts):
  - 3 candles (i-2, i-1, i); bullish FVG when candle 3 low > candle 1 high (gap [candle1.high, candle3.low]); bearish when candle 3 high < candle 1 low (gap [candle3.high, candle1.low]).
  - Candle 3 must CLOSE within candle 2's high-low range; otherwise it is a break away gap, flagged breakAway: true and excluded from entry zones (detectFvgEntries filters to breakAway === false).
  - No lookahead: all three candles are known when candle 3 closes, so truncating history never changes an earlier FVG; the last candle can complete an FVG.
  - detectFvgAt(candles, i) judges a single candle-3 index; detectFvg(candles) returns all FVGs.
- Added tests (src/fvg.test.ts): 9 tests, all passing (37 total across swing + structure + liquidity + FVG).
- Real output (compiled dist/fvg.js): bullish FVG at candle 2 gap [100, 101] close 100 breakAway=false; bearish FVG at candle 2 gap [99, 100] close 99 breakAway=false; bullish break away gap at candle 2 gap [100, 101] close 106 breakAway=true (entry zones: 0); no FVG for overlapping candles or fewer than 3 candles.
- Implemented order block detection in /server (src/orderBlock.ts):
  - An order block is the last opposite-colour candle before a move that breaks structure: bullish break (close above a confirmed swing high) → last bearish candle; bearish break (close below a confirmed swing low) → last bullish candle. Dojis are skipped.
  - Zone = candle body; if the OB candle's wick overlaps a known FVG gap zone, the zone is the full wick range [low, high].
  - Invalid if a candle from the OB candle to the break candle closes beyond 50% of the body (bullish: close below midpoint; bearish: close above midpoint).
  - Usable only after the break is confirmed: blocks are emitted only when the break candle closes, judged only against swings confirmed before it; no lookahead, so truncating history never changes an earlier block.
- Added tests (src/orderBlock.test.ts): 8 tests, all passing (45 total across swing + structure + liquidity + FVG + order blocks).
- Real output (compiled dist/orderBlock.js): bullish break at candle 3 → OB candle index 2, zone [99, 101] body, confirmed; before the break closes → []; FVG wick overlap → zone [99, 103] type "wick"; close beyond 50% of body → invalid: true, invalidatedBy candle index 3.
- Implemented strategy v1 in /server (src/strategy.ts), composing the existing modules with no lookahead:
  - 4H structure bias (closed candles only): direction of the most recent confirmed break of structure; no break → no signal.
  - Liquidity sweep on 4H in the bias direction (buy-side for bullish, sell-side for bearish); no matching sweep → no signal.
  - 5M structure shift in the bias direction; no shift → no signal.
  - Limit entry at the near edge of the most recent qualifying FVG entry or order block formed on 5M before the shift candle closes (zone high for bullish, zone low for bearish); FVG wick overlap widens an OB zone to its wick; invalidated OBs are excluded.
  - Stop loss beyond the zone edge plus atrBuffer x ATR (ATR at the shift candle; buffer default 1, configurable).
  - Target = next opposite liquidity: nearest confirmed swing level beyond the entry in the trade direction; no valid target → signal skipped.
  - Everything is causal: truncating the 5M history at the shift candle never changes the signal.
- Added tests (src/strategy.test.ts): 8 new tests; full suite 53/53 passing (11 swing + 10 structure + 7 liquidity + 9 FVG + 8 order blocks + 8 strategy v1).
- tsc build exits 0, emitting dist/strategy.js + dist/strategy.d.ts (dist/ remains gitignored).
- Real output (compiled dist/strategy.js):
  - bullish: limit entry 105 at zone [101,105] (OB @5 wick widened by FVG overlap), stop 95.714 (zone low - 1 x ATR 5.286), target 110; bias bullish break @6 (price 105), shift @6 (close 111).
  - bearish mirror: entry 91 at zone [91,92] (OB @5), stop 96.429 (zone high + ATR 4.429), target 90; bias bearish break @4 (price 94), shift @6 (close 86).
  - No bias / no sweep / no shift / no valid target all return null; configurable atrBuffer moves the stop.

- Implemented backtester in /server (src/backtest.ts), composing strategy v1 causally (no lookahead):
  - Data: server/data/XAUUSD_M5_202611.csv — the converted 5M CSV, HistData fixed EST (UTC-5, no DST) converted to UTC (+5 hours), 2760 rows 2026-11-01 23:00 .. 2026-11-13 21:55 UTC.
  - 4H bars aggregated from complete 48-bar 5M buckets only (epoch-aligned UTC 4H buckets; partial session buckets dropped).
  - 70/30 split: first 1932 rows (70%, 2026-11-01 23:00 .. 2026-11-10 21:55 UTC) backtested; last 828 rows (30%) kept untouched.
  - Signal engine evaluated at each 5M break candle; limit order rests from the next candle (buy limit filled on low <= entry, sell limit on high >= entry); stop/target checked on subsequent candle wicks (stop first on a touch-through candle); spread charged per round trip, slippage applied against the trade on entry/stop/target.
  - Run with spread=0.2, slippage=0 (configurable via BacktestOptions).
- Ran the backtest on the first 70% with spread=0.2 slippage=0 (real output, exit 0):
  - signals fired: 6; trades: 5 (4 filled, 1 unfilled order at end of train)
  - wins: 2, losses: 3, open at end of train: 0, win rate 40.0%
  - gross PnL: -18.24 points (-1823.89 USD per standard lot; XAUUSD convention 1.00 point = $100/lot)
  - avg win 0.05 pts, avg loss -6.11 pts
  - Trade log: 5 bullish limit entries at shift candles c384/c387/c392/c397/c401 (entries 3913.106/3913.106/3910.426/3899.194/3900.285), exits at c386 (3907.208 loss)/c391 (3906.929 loss)/c394 (3904.770 loss)/c400 (3899.444 win)/c434 (3900.528 win).
- Added tests (src/backtest.test.ts): 6 tests (CSV parse/UTC conversion, 70/30 split, complete-bucket 4H aggregation); full suite 59/59 passing.
- tsc build exits 0 (dist/ remains gitignored).
- server/data/XAUUSD_M5_202611.csv added to .gitignore (server/data/*.csv); data is not committed.

Next: make decisions listed in roadmap item 0, then start server/website skeleton (roadmap item 1): auth, terms acceptance records, licenses, dashboard.

Rules (SPEC.md section 10):
- New repo `aurisors-street`; never reuse Arcametra's database, keys or deployments.
- One task per session; small commits.
- Never request or store MT5 credentials. Test EA on demo accounts only.
- Show real build output (and EA compile output) before claiming something works.
- Do not invent prices, legal text or performance numbers. Leave placeholders and flag them.
- Free tiers only. Ask before anything that costs money.
