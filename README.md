# Pitchwise – football prediction simulator

A risk-free alternative to sports betting. You predict real football matches with **virtual money only**. There are no deposits, withdrawals, purchases or prizes, and no links to bookmakers. The fun is in the analysis and the statistics.

**Live site:** <https://peeslolzzz-dot.github.io/bet-simulator/>

## Features

- **An app on every device:** installable from the browser on computers, Android phones and iPhones (Settings → *Install app*), full screen, and it works offline. Ready to be packaged for Google Play and the App Store (see *App stores* below).
- **Leagues:** Premier League, Champions League, La Liga, Serie A, Bundesliga and Eliteserien (shown only when in season).
- **Every price is made by the app itself.** No bookmaker prices, no API keys, no paid services: odds come from the app's own team ratings (see *How the odds are made*).
- **Live (in-play) predictions:** while a match is on, the app shows the minute and the score and prices the match live from the score, the time left and red cards. Prices update every 15 seconds.
- **Markets**, before and during the match:
  - match result, double chance, draw no bet, total goals, team goals, exact goals, odd/even goals, Asian handicap, winning margin, both teams to score, win to nil, clean sheet, correct score, result & both teams to score, result & total goals
  - **goalscorers:** anytime, first goalscorer, 2+ goals and hat-trick (before kick-off)
  - **player cards:** player to be booked (before kick-off)
  - **corners and cards:** totals and most corners (before kick-off)
- **Match analysis:** probabilities, expected goals, most likely scores, league table with form, and head-to-head.
- **Prediction slip:** singles, accumulators (one pick per match) and **Bet Builder** (several picks from the same match, priced from the joint probability of the final score, so correlated picks are not simply multiplied).
- **House edge:** like a real bookmaker, every price carries a margin: at least 5 % on match markets (7 % in play), more on multi-way markets, 8 % on corners and cards, 12 % on goalscorers and player cards, and 18 % on correct score. Odds are always rounded down.
- **Settlement in seconds** after the final whistle (see below), on the regular-time result. Postponed, cancelled or abandoned matches are void; a player who doesn't take part makes his selection void; void legs in accumulators count as odds 1.00.
- **Virtual bankroll in dollars:** you start with $10,000 and get **$200 automatically every day**, including days you don't open the app. No top-ups, purchases or prizes.
- **Statistics:** net P/L, ROI, hit rates, bankroll history, results by league, type and odds range, calibration (predicted probability vs. outcome, Brier score), expected vs. actual P/L and closing-line value.
- **Responsible design:** no notifications and no casino games; optional daily limits (lowering is instant, raising takes 24 h); starting over takes 72 h.
- **English and Norwegian.**
- **All data stays on the device** (IndexedDB), with backup export/import.

## Real matches and practice mode

**Real matches** is the default: real fixtures, live in-play prices and results, with nothing to set up. **Practice** mode (Settings) shows fictional matches with simulated results and its own separate balance, plus a "skip ahead 1 day" button.

### Where the data comes from (all free, no key, no account)

A small robot runs on GitHub's servers every hour (`scripts/robot.ts`, run by `.github/workflows/deploy.yml`) and publishes `data/live.json` next to the app. While matches are on or just over it keeps going every few minutes. The app reads that file, and reads live scores itself.

| Source | What it gives |
|---|---|
| [football-data.co.uk](https://www.football-data.co.uk/) | This week's fixtures, and every finished match with goals, expected goals, corners and cards (results only; its bookmaker odds are not used). |
| [LiveScore](https://www.livescore.com/) (the public data behind its site) | Fixtures of all six leagues (the Champions League included), a year of results from these and other top European leagues and the European cups (for the team ratings), and per match: score minutes after the whistle, every goal and card with the player, line-ups and corners (75 days of player history). Only the robot reads it. |
| [BBC Sport](https://www.bbc.com/sport/football/scores-fixtures) scores | The live minute, score and red cards for in-play prices, read **by the app itself** every 15 seconds while a match is on, and the final score with the minute of every goal the moment the match ends. |
| [Fantasy Premier League](https://fantasy.premierleague.com/) | Premier League players with goals, expected goals, minutes and injury news; scorers, cards and who played per match. |
| ESPN's public match feed | Extra fixtures and match details, read from the browser where it is allowed to. |

### How the odds are made

- **Match markets** (result, goals, handicap, both teams to score and everything built on the final score): a goals model. Each team gets an attack and a defence rating fitted to its results over the last year (recent matches count more; expected goals are blended in where available) plus home advantage. The European cups link the leagues, so a Champions League match between two countries is priced on one scale. Every market comes from the resulting probability of each final score, with the house margin added.
- **In play:** the same model for the goals still to come (scaled to the time left and adjusted for red cards), added to the current score. Prices are suspended while a goal is being checked, if the live data is more than 45 seconds old, and from the 85th minute. A prediction is accepted after a 6-second check, and a prediction placed at or just before a goal or red card that the app had not shown yet is void, so a faster TV picture gives no edge.
- **Corners and cards:** each team's recent averages. **Goalscorers:** each player's share of his team's goals (expected goals, minutes and injury news in the Premier League). **Player cards:** cards per appearance.

### Settlement

- Match result, goals, handicap, correct score and the other score markets settle **as soon as the app sees the final score** (BBC Sport, checked by the app itself). In-play predictions also check the goal and red-card minutes.
- Goalscorer, card and corner selections settle when the robot has the match details (LiveScore, usually 5–15 minutes after the whistle); they wait up to 8 days for their statistics before they are made void.
- The robot keeps its memory (results, statistics) in `data/robot-state.json` on the `gh-pages` branch. These are public files and pages, not official APIs, so a format change can need a code update.

> GitHub pauses scheduled workflows in repositories with no activity for 60 days. If that happens, GitHub emails you; open the Actions tab and re-enable the workflow.

## App stores

The app is a complete installable web app (manifest, icons, offline service worker), which is what the store packaging tools need:

- **Google Play:** [PWABuilder](https://www.pwabuilder.com/) packages the site as an Android app (a Trusted Web Activity). Paste the site address, choose *Package for stores → Android*, then upload the result in the [Google Play Console](https://play.google.com/console/) (one-time $25 developer fee). Put the `assetlinks.json` file PWABuilder gives you in `public/.well-known/` so the app opens without a browser bar.
- **App Store:** PWABuilder's *iOS* package builds an Xcode project; it needs a Mac with Xcode and an [Apple Developer Program](https://developer.apple.com/programs/) membership ($99/year).
- **Microsoft Store:** PWABuilder's *Windows* package, uploaded in [Partner Center](https://partner.microsoft.com/dashboard).

Store rules for simulated gambling: it must be clear that no real money is involved (it is), and both stores require a mature age rating for simulated gambling (answer the content-rating questionnaire accordingly, typically 17+/18+). If you add ads, block gambling and betting ad categories in the ad network.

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
src/data/      practice-mode generator, robot feed, live scores (BBC), storage, background services
src/robot/     the data robot: free sources (football-data.co.uk, Fantasy Premier League, LiveScore, BBC Sport scores, ESPN), team ratings, player and corner/card stats (unit-tested)
src/core/props.ts  goalscorer, corner and card markets: pricing and settlement
scripts/       robot entry point for GitHub Actions
src/state/     settings and slip stores
src/ui/        views: matches, slip, active, history, stats, settings
src/i18n/      English and Norwegian
```

## Help

If gambling causes problems for you or someone close to you, free and anonymous help is available from Hjelpelinjen: <https://hjelpelinjen.no>.
