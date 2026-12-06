# Pitchwise – football prediction simulator

A risk-free alternative to sports betting. You predict real football matches with **virtual money only**. There are no deposits, withdrawals, purchases or prizes, and no links to bookmakers. The fun is in the analysis and the statistics.

**Live site:** <https://peeslolzzz-dot.github.io/bet-simulator/>

## Features

- **Leagues:** Premier League, Champions League, La Liga, Serie A, Bundesliga and Eliteserien (shown only when in season).
- **Markets:**
  - match result (1X2), double chance, total goals (over/under), team goals, Asian handicap (including quarter lines with half-win/half-loss), both teams to score and correct score
  - **goalscorers:** anytime, first goalscorer, 2+ goals and hat-trick
  - **player cards:** player to be booked (yellow or red)
  - **corners:** total corners and most corners
  - **cards:** total cards (each yellow and red card shown counts 1)
- **Match analysis:** market probabilities, expected goals, most likely scores, league table with form, and head-to-head.
- **Prediction slip:**
  - **Singles.**
  - **Accumulators:** one pick per match.
  - **Bet Builder:** several picks from the same match. Its odds come from the joint probability of the final score, so correlated picks (e.g. "Home win + Over 2.5") are priced realistically rather than multiplied. Impossible or redundant combinations are blocked.
- **House edge:** like a real bookmaker, every price carries a margin: at least 5 % on match markets, 8 % on corners and cards, 12 % on goalscorers and player cards, and 18 % on correct score. If bookmaker prices are thinner, they are shaded down, and odds are always rounded down. Over time you lose money unless you beat the market.
- **Automatic settlement** on the regular-time result:
  - Postponed, cancelled or abandoned matches are void.
  - Goalscorer markets: own goals don't count. Player markets: if the player doesn't take part, the selection is void (a Bet Builder containing it is void too).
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

A small robot runs on GitHub's servers every hour (`scripts/robot.ts`, run by `.github/workflows/deploy.yml`) and publishes `data/live.json` next to the app. The app simply reads that file. While matches are on or just over, the hourly run keeps the robot going every few minutes for about 50 minutes and publishes whenever results change.

All sources below are free and need no key or account:

| Source | What it gives |
|---|---|
| [football-data.co.uk](https://www.football-data.co.uk/) | This week's fixtures with prices from several bookmakers (match result, over/under 2.5, Asian handicap), and every finished match with goals, expected goals, corners and cards. Premier League, La Liga, Serie A, Bundesliga, Eliteserien (no corners/cards), plus six other leagues for the recent form of Champions League teams. |
| [LiveScore](https://www.livescore.com/) (the public data behind its site) | Status and score of every match in all six leagues minutes after the final whistle, every goal and card with the player, line-ups with substitutions, and corners. The robot also keeps 75 days of this as the player history for goalscorer and card prices outside the Premier League. It refuses other web pages, so only the robot reads it. |
| [BBC Sport](https://www.bbc.com/sport/football/scores-fixtures) scores | Final scores for all six leagues within seconds. Web pages may read it, so **the app itself** asks for the final score of any match you have a prediction on as soon as it should be over. |
| [Fantasy Premier League](https://fantasy.premierleague.com/) | Every Premier League player with goals, expected goals, minutes and injury news; per match: scorers, cards and who played; all Premier League fixtures and fast results. |
| ESPN's public match feed | Fixtures, results, goalscorers with goal times, corners, cards and line-ups for all six leagues. It refuses GitHub's servers (HTTP 403), so the app reads it **from your browser** while the site is open, if your browser is allowed to (Settings → *Extra: match feed in this browser*). |

What that means for the markets:

- **Match result, total goals, handicap, BTTS:** real bookmaker prices (median across bookmakers, with the house edge added) for this week's matches; later matches are priced from team ratings fitted to recent results and expected goals.
- **Corners and cards:** calculated from each team's recent averages (football-data.co.uk, or LiveScore's history for the Champions League and Eliteserien).
- **Goalscorers** (anytime, 2+, hat-trick): calculated from each player's share of his team's goals. Premier League: expected goals and goals per 90 minutes, recent minutes and injury news (Fantasy Premier League). Other leagues: goals and appearances in the last 75 days (LiveScore), including *first goalscorer*.
- **Player cards:** from each player's cards per appearance (Premier League per 90 minutes, with injury news).
- **Double chance, team goals, correct score:** from the goals model fitted to the bookmaker prices.
- **League tables, form and head-to-head:** from the same results data.
- **Settlement right after the match:** match result, goals, handicap, both-teams-to-score and correct-score selections settle as soon as the app sees the final score (BBC Sport, asked by your browser every minute while you wait, also when you come back to the app). Goalscorer, card and corner selections settle when the robot has the match details (LiveScore, usually 5–15 minutes after the whistle). football-data.co.uk and Fantasy Premier League are the backups; goalscorer, corner and card selections wait up to 8 days for their statistics before they are made void.
- The robot keeps its memory (past results, statistics) in `data/robot-state.json` on the `gh-pages` branch.
- If a source stops answering, the app keeps the last data and Settings shows the problem. These are public files and pages, not official APIs, so a format change can need a code update.

#### Optional: Champions League prices and faster results

A free key from The Odds API adds Champions League fixtures and bookmaker prices, fixtures beyond this week with prices, and faster results outside the Premier League. Leagues that already have free bookmaker prices do not spend credits on prices.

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

The workflow in `.github/workflows/deploy.yml` runs the tests, builds the app, runs the data robot and publishes everything to the `gh-pages` branch. It runs on every push to `main`, every hour (repeating every few minutes while matches are on), and on demand. GitHub Pages serves that branch.

If the site does not appear, check **Settings → Pages**: the source should be **Deploy from a branch**, branch `gh-pages`, folder `/ (root)`.

## Project structure

```
src/core/      odds model (Dixon–Coles), markets, Bet Builder pricing, settlement, bankroll, stats (unit-tested)
src/data/      demo generator, robot feed, API-Football and The Odds API clients, storage, background services
src/robot/     the data robot: free sources (football-data.co.uk, Fantasy Premier League, LiveScore, BBC Sport scores, ESPN), team ratings, player and corner/card stats, optional bookmaker odds (unit-tested)
src/core/props.ts  goalscorer, corner and card markets: pricing and settlement
scripts/       robot entry point for GitHub Actions
src/state/     settings and slip stores
src/ui/        views: matches, slip, active, history, stats, settings
src/i18n/      English and Norwegian
```

## Help

If gambling causes problems for you or someone close to you, free and anonymous help is available from Hjelpelinjen: <https://hjelpelinjen.no>.
