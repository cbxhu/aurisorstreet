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

Next: make decisions listed in roadmap item 0, then start server/website skeleton (roadmap item 1): auth, terms acceptance records, licenses, dashboard.

Rules (SPEC.md section 10):
- New repo `aurisors-street`; never reuse Arcametra's database, keys or deployments.
- One task per session; small commits.
- Never request or store MT5 credentials. Test EA on demo accounts only.
- Show real build output (and EA compile output) before claiming something works.
- Do not invent prices, legal text or performance numbers. Leave placeholders and flag them.
- Free tiers only. Ask before anything that costs money.
