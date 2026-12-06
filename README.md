# Pitchwise – football prediction simulator

A risk-free alternative to sports betting. You predict real football matches with **virtual money only**. There are no deposits, withdrawals, purchases or prizes, and no links to bookmakers. The fun is in the analysis and the statistics.

**Live site:** <https://peeslolzzz-dot.github.io/bet-simulator/>

## Features

- **Leagues:** Premier League, Champions League, La Liga, Serie A, Bundesliga and Eliteserien (shown only when in season).
- **Markets:**
  - match result (1X2), total goals (over/under), Asian handicap (including quarter lines with half-win/half-loss) and both teams to score
  - **goalscorers:** anytime, first goalscorer, 2+ goals and hat-trick
  - **corners:** total corners and most corners
  - **cards:** total cards (each yellow and red card shown counts 1)
- **Prediction slip:**
  - **Singles.**
  - **Accumulators:** one pick per match.
  - **Bet Builder:** several picks from the same match. Its odds come from the joint probability of the final score, so correlated picks (e.g. "Home win + Over 2.5") are priced realistically rather than multiplied. Impossible or redundant combinations are blocked.
- **House edge:** like a real bookmaker, every price carries a margin: at least 5 % on match markets, 8 % on corners and cards, and 12 % on goalscorers. If bookmaker prices are thinner, they are shaded down, and odds are always rounded down. Over time you lose money unless you beat the market.
- **Automatic settlement** on the regular-time result:
  - Postponed, cancelled or abandoned matches are void.
  - Goalscorer markets: own goals don't count. If the player doesn't take part, the selection is void (a Bet Builder containing it is void too).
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

For **real matches**, use **Settings → Data source → Live data**. The default provider is **Automatic**.

### Automatic: the GitHub data robot (recommended, nothing to set up)

A small robot runs on GitHub's servers every 3 hours (`scripts/robot.ts`, run by `.github/workflows/deploy.yml`) and publishes `data/live.json` next to the app. The app simply reads that file.

- **Matches, results, goalscorers, corners, cards and who played** come from ESPN's public match feed. It needs no key and no account. It is an unofficial feed, so if ESPN changes it the robot may stop updating until the code is adapted; the app then keeps showing the last data and Settings shows the problem.
- **Odds** are calculated by the app:
  - match result, total goals, handicap and BTTS from team ratings fitted to recent results (Champions League opponents are rated with results from other European leagues);
  - goalscorers from each player's share of his team's goals when he plays;
  - corners and cards from each team's recent averages.
- **If the feed refuses GitHub's servers** (it currently answers HTTP 403 there), two things keep the app working:
  - the robot falls back to The Odds API for fixtures, odds and results (needs the free `ODDS_API_KEY` secret below);
  - the app reads the same feed **directly from your browser** while it is open (Settings → *Goalscorer, corner and card markets* → **Test match feed**). If the feed allows that, goalscorer, corner and card markets appear on real matches, with the robot's bookmaker prices merged in. If it refuses there too, those markets are simply not offered for live matches.
- The robot keeps its memory (past results, player statistics) in `data/robot-state.json`. Building that history the first time takes a few runs (about half a day); until then some matches may show fewer markets.

#### Optional: real bookmaker prices for the main markets

With a free key from The Odds API, match result and total goals use real bookmaker prices (median across bookmakers, with the house edge added) instead of ratings.

1. Create a free account at <https://the-odds-api.com/#get-access> (the free Starter plan). The key arrives by email.
2. On GitHub, open this repository → **Settings → Secrets and variables → Actions → New repository secret**.
3. Name: `ODDS_API_KEY`. Secret: paste the key. Click **Add secret**.
4. Open the **Actions** tab → **Deploy to GitHub Pages** → **Run workflow**.

The robot spends the free 500 credits per month carefully: 2 credits per league per odds refresh, more often close to kick-off, within an even daily share of what is left this month.

> GitHub pauses scheduled workflows in repositories with no activity for 60 days. If that happens, GitHub emails you; open the Actions tab and re-enable the workflow.

### Advanced: fetch directly from the browser

You can instead choose **API-Football** or **The Odds API** as the provider and paste a key into Settings. The app then calls the provider directly from your browser.

**API-Football** provides fixtures, odds for every market (including BTTS and Asian handicap), results, league tables and head-to-head.

- The free plan allows 100 requests per day. One refresh of all six leagues uses roughly 20–35 requests.
- It may only cover past seasons ("Free plans do not have access to this season").
- If the browser can't reach it (a network/CORS error), deploy `proxy/worker.js` as a free Cloudflare Worker. Then enter its URL under **Settings → Data source → Advanced → API base URL**.

**The Odds API** in the browser gives match result and totals only (no goalscorers, corners or cards), and each browser spends its own credits. Its results are only available for 3 days. Predictions without a result after 4 days are made void and the stake is returned.

A key you paste is stored only in your browser and only sent to the provider you chose.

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

The workflow in `.github/workflows/deploy.yml` runs the tests, builds the app, runs the data robot and publishes everything to the `gh-pages` branch. It runs on every push to `main`, every 3 hours, and on demand. GitHub Pages serves that branch.

If the site does not appear, check **Settings → Pages**: the source should be **Deploy from a branch**, branch `gh-pages`, folder `/ (root)`.

## Project structure

```
src/core/      odds model (Dixon–Coles), markets, Bet Builder pricing, settlement, bankroll, stats (unit-tested)
src/data/      demo generator, robot feed, API-Football and The Odds API clients, storage, background services
src/robot/     the GitHub data robot: ESPN feed parsing, team ratings, player and corner/card stats, optional bookmaker odds (unit-tested)
src/core/props.ts  goalscorer, corner and card markets: pricing and settlement
scripts/       robot entry point for GitHub Actions
src/state/     settings and slip stores
src/ui/        views: matches, slip, active, history, stats, settings
src/i18n/      English and Norwegian
```

## Help

If gambling causes problems for you or someone close to you, free and anonymous help is available from Hjelpelinjen: <https://hjelpelinjen.no>.
