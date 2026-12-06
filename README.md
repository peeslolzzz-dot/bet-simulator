# Pitchwise – football prediction simulator

A risk-free alternative to sports betting. You predict real football matches with **virtual money only**. There are no deposits, withdrawals, purchases or prizes, and no links to bookmakers. The fun is in the analysis and the statistics.

**Live site:** `https://peeslolzzz-dot.github.io/bet-simulator/` (after GitHub Pages is enabled, see below)

## Features

- **Leagues:** Premier League, Champions League, La Liga, Serie A, Bundesliga and Eliteserien (shown only when in season).
- **Markets:** match result (1X2), total goals (over/under), Asian handicap (including quarter lines with half-win/half-loss) and both teams to score.
- **Prediction slip:**
  - **Singles.**
  - **Accumulators:** one pick per match.
  - **Bet Builder:** several picks from the same match. Its odds come from the joint probability of the final score, so correlated picks (e.g. "Home win + Over 2.5") are priced realistically rather than multiplied. Impossible or redundant combinations are blocked.
- **Automatic settlement** on the regular-time result:
  - Postponed, cancelled or abandoned matches are void.
  - Void legs in accumulators count as odds 1.00.
- **Virtual bankroll:**
  - You start with 10 000 kr.
  - **200 kr is credited automatically every day**, including days you don't open the app.
  - There are no top-ups or claim buttons, and the daily amount never depends on results.
- **Statistics dashboard:**
  - net P/L, ROI, win/loss %, average odds and max drawdown
  - bankroll history
  - daily, weekly and monthly performance
  - results by league, prediction type and odds range
  - hit rate per market
  - **predicted probability vs. actual outcome** (calibration chart and Brier score, for both the market and your own optional estimates)
  - expected vs. actual P/L and closing-line value
  - all filterable by period, league and type
- **Responsible design:**
  - No notifications and no casino games.
  - Optional daily limits (predictions, stake, stake per prediction, minutes). Lowering a limit is instant; raising one takes 24 h.
  - Starting over in live mode takes 72 h.
- **English and Norwegian**, switchable in Settings.
- **Dark, responsive layout:** desktop with the slip in a side column, phone with bottom tabs.
- **All data stays in your browser** (IndexedDB), with backup export/import.

## Demo mode vs live data

Demo mode works immediately with no key. It shows **fictional fixtures** with realistic calendars, odds from a goals model and simulated results. It has its own bankroll, separate from live mode, plus a "skip ahead 1 day" button so you can see predictions settle.

For **real matches**, open **Settings → Data source → Live data** and pick a provider.

### Option A: API-Football (recommended)

It provides fixtures, odds for every market (including BTTS and Asian handicap), results, league tables and head-to-head.

1. Create a free account at <https://dashboard.api-football.com/register>. No credit card is needed.
2. Copy your API key from the dashboard.
3. Paste it into **Settings → API key** and press **Test connection**.

The free plan allows 100 requests per day. One refresh of all six leagues uses roughly 20–35 requests, and the app refreshes every 6 hours by default (you can change this).

> **If you see an error like "Free plans do not have access to this season":** the free plan may only cover past seasons. You can upgrade on API-Football, or use Option B, which is free for the current season.

### Option B: The Odds API

It provides fixtures, odds (match result and totals) and results. BTTS and handicap are derived from the goals model and marked with a small blue dot.

1. Get a free key at <https://the-odds-api.com/#get-access> (500 credits per month).
2. Choose **The Odds API** in Settings and paste the key.

Each league refresh costs 2 credits, or 3 with handicap prices enabled. With six leagues, set the refresh interval to 12–24 hours to stay within the free plan. Results are only available for 3 days, so open the app at least every few days. Predictions without a result after 4 days are made void and the stake is returned.

Your key is stored only in your browser and is only sent to the provider you chose.

### If the browser can't reach API-Football (CORS)

If testing the connection shows a network error, deploy `proxy/worker.js` as a free Cloudflare Worker. Then enter its URL under **Settings → Data source → Advanced → API base URL**.

### How odds are shown

Live odds are the **median across many bookmakers**, so they are realistic. No bookmaker names or links are ever shown.

## Run locally

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

## Deploy to GitHub Pages

The workflow in `.github/workflows/deploy.yml` runs the tests, builds the app and publishes it to the `gh-pages` branch on every push to `main`. GitHub Pages serves that branch.

If the site does not appear, check **Settings → Pages**: the source should be **Deploy from a branch**, branch `gh-pages`, folder `/ (root)`.

## Project structure

```
src/core/      odds model (Dixon–Coles), markets, Bet Builder pricing, settlement, bankroll, stats (unit-tested)
src/data/      demo generator, API-Football and The Odds API clients, storage, background services
src/state/     settings and slip stores
src/ui/        views: matches, slip, active, history, stats, settings
src/i18n/      English and Norwegian
```

## Help

If gambling causes problems for you or someone close to you, free and anonymous help is available from Hjelpelinjen: <https://hjelpelinjen.no>.
