# Aurisors Street

Status: concept and build plan. Date: 2026-12-12.
This is a SEPARATE project from Arcametra. Separate repo, separate accounts, separate database, separate keys. Do not mix code, data or secrets between the two.

## 1. What it is

A subscription algo-trading bot for MetaTrader 5 (MT5).
- The user installs the bot (an Expert Advisor, "EA") on their OWN MT5 and logs into their own broker account themselves.
- The EA trades only that user's account.
- The EA gets its trade signals and settings from the Aurisors Street server, and only works while the user's subscription is active.

## 2. Non-negotiable principles

1. We never ask for, receive or store a user's MT5 login or password (trading or investor). Users log in on their own terminal.
2. No promises of profit or guaranteed returns anywhere (site, EA, marketing, support). Only honest, real results with the risks stated.
3. Every order the EA sends includes a stop loss and take profit on the broker's side, so trades stay protected if our server or the user's PC goes offline.
4. The user controls the risk: risk per trade, maximum open trades, maximum daily loss, and an on/off switch.
5. Privacy Policy, Terms and Risk Disclosure must be accepted BEFORE an account is created, and every acceptance is recorded.
6. Legal review by a qualified lawyer BEFORE charging anyone.
7. Free tiers first. A separate Render account and a separate Supabase project.

## 3. How it works (architecture)

```
User's MT5 (EA)  --HTTPS-->  Aurisors API (Render)  -->  Supabase (own project)
      |                           |
  broker account            signal engine (on candle close, cached in memory)
  (user logs in)            website: signup, terms, dashboard, billing, admin
```

Components
- EA (MQL5): polls the API about every 30 to 60 seconds, verifies the license, executes signals on the user's account with risk controls.
- API (Node, TypeScript, Express) on its own Render free web service. A cron job pings it so it stays awake. Stateless: it must survive restarts.
- Website: landing page, sign up (email and Google), terms acceptance, dashboard (license key, EA download, status, subscription, invoices), admin panel.
- Database (Supabase, separate project): users, subscriptions, licenses, terms_acceptances, signals, ea_events (aggregated, minimal), invoices, payments.
- Billing: crypto (USDT) with unique-amount invoices and an on-chain watcher, same approach as Arcametra but separate code and wallets configuration.

API (draft)
- GET /health
- POST /v1/license/verify (license key, MT5 account number, EA version)
- GET /v1/signal?symbol=...&tf=... (license-gated, ETag, cached in memory)
- POST /v1/ea/heartbeat (light, optional)
- Website and admin routes under /api/...

Signal format (draft): signalId, symbol, direction, order type (market or limit), entry, stop loss, take profit(s), expiry time, strategy version, signature.

## 4. EA requirements (MQL5)

- User must allow the API URL in MT5 (Tools, Options, Expert Advisors, Allow WebRequest for listed URL).
- Symbol mapping for broker names and suffixes (for example XAUUSD versus GOLD.i#). The user sets the mapping once.
- Position sizing by risk percent of equity from the stop distance. Lot limits.
- Controls: maximum open trades, maximum daily loss (stop trading for the day), maximum spread, maximum slippage, trading-hours filter, optional pause around high-impact news, manual kill switch.
- Duplicate protection: remember the last processed signalId, use a magic number, never open the same signal twice.
- Works on demo and live. Account type matters (hedging versus netting), so detect and handle both or state clearly which is supported.
- License bound to MT5 account number(s) (for example 1 or 2 per license). No credentials ever sent.
- Signal responses are signed (HMAC with a per-license secret) so a fake server cannot push trades. Note: secrets inside an EA can be extracted, so keep server-side checks too.
- On subscription expiry: no new trades. Decide what happens to open trades (they keep their stop and target; the EA does not open more). Document this clearly to users.
- The compiled .ex5 is distributed from the dashboard (not through MQL5 Market unless we choose to follow its rules and fees).

## 5. Plans and billing (to decide)

- Prices, trial and refund policy: NOT decided yet. Do not invent them in code.
- Proposed safety feature: a demo-only trial period where the EA runs only on demo accounts, so users see behaviour before risking money. This is a business decision.
- Billing reuses the Arcametra pattern: unique USDT amount, 30-minute invoice, tx hash stored once, review queue for odd payments, receipt/invoice page for each paid invoice.

## 6. Legal and compliance checklist (not legal advice; a lawyer must review)

- Decide which countries are allowed. Block or warn others. Rules differ: for example in India, investment advice and algo-trading rules (SEBI) and limits on retail forex through overseas brokers (FEMA/RBI) may apply; other regions have their own regulators.
- Check whether selling this as a signal or managed-trading service needs a license in the target countries.
- Documents to have drafted by a lawyer: Terms of Service, Privacy Policy, Risk Disclosure, Refund Policy, Acceptable Use. Do not copy-paste someone else's.
- Acceptance flow: a required checkbox before the account is created, versioned documents, timestamp and IP stored. Re-accept when documents change. Re-accept the Risk Disclosure before the first EA activation.
- Risk alert content (outline, final wording from the lawyer): leveraged trading carries a high risk of loss and you can lose all your capital; no guarantee of profit; past or tested performance does not indicate future results; the EA runs on your account at your own risk and you are responsible for your settings and broker; technical or connection failures can cause losses; this is not personal financial advice; broker prices and execution differ; we do not hold your funds or credentials. Keep a short version visible in the dashboard and the EA.
- Be aware: terms and disclaimers do not protect an activity that itself needs a license, and they do not cover misleading marketing.
- Marketing rules: no guaranteed returns, no fake or cherry-picked results, no fake testimonials, clear disclosure of risks. Show real, verified track records only.
- Adults only (18+). Data protection for the data collected (email, MT5 account number, IP, license usage): purpose, retention, deletion. Check India DPDP Act and GDPR if EU users.
- Tax treatment of subscription income: ask an accountant.

## 7. Roadmap

0. Decisions: strategy source, target markets and countries, plans and prices, legal entity, lawyer engaged.
1. Server and website skeleton: auth, terms acceptance records, licenses, dashboard.
2. EA v0 on DEMO accounts only: polling, license check, execution, risk controls, logging.
3. Forward-test on demo for several weeks, keeping honest logs of every signal and result.
4. Billing and receipts, admin panel, monitoring.
5. Closed beta with a few users, demo first.
6. Legal sign-off, then public launch.

## 8. Infrastructure notes (free tier)

- Render: separate account, free web service, sleeps after 15 minutes without traffic, so the cron ping every 10 minutes or less keeps it awake. It can still restart at any time and has an ephemeral filesystem and limited CPU and RAM, so keep all state in Supabase and keep requests light.
- EA polling load: users x polls per hour. Cache the current signal and license checks in memory, send small JSON with ETag/304, and avoid a database call per poll.
- Supabase free limits (database size and egress) apply per project: keep ea_events minimal and prune old rows.
- Keep all keys in environment variables. Never commit secrets.

## 9. Open questions

- Where does the strategy come from (own new rules, or the Arcametra engine later)? Decide separately and do not couple the codebases.
- Which markets and timeframes in v1?
- Pricing, free demo trial, refunds?
- Which countries will we serve, and which legal entity sells it?
- Hedging only or also netting MT5 accounts?
- What happens to open trades when a subscription ends?

## 10. Rules for AI coding assistants building this

- Use a NEW repo (suggested name `aurisors-street`). Never reuse Arcametra's database, keys or deployments.
- Start with SPEC.md and PROGRESS.md in the repo. One task per session. Small commits.
- Never request or store MT5 credentials. Test the EA on demo accounts only.
- Show real build output (and EA compile output) before claiming something works.
- Do not invent prices, legal text or performance numbers. Leave placeholders and flag them.
- Free tiers only. Ask before anything that costs money.
