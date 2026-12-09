// The data robot. It runs on GitHub's servers (see .github/workflows/deploy.yml) and publishes
// data/live.json next to the app. The app reads that file, so nothing has to be set up in the
// browser. The same code also runs inside the browser on ESPN's feed (src/data/browserFeed.ts).
//
// Sources
//  - ESPN's public match feed (no key): fixtures, results, goalscorers, corners, cards and who
//    played. It refuses GitHub's servers, so on GitHub the free open sources below are used.
//  - football-data.co.uk and Fantasy Premier League (open.ts): fixtures, bookmaker prices,
//    results, corners, cards, Premier League players.
//  - LiveScore (livescore.ts): results minutes after the final whistle, goalscorers, cards,
//    line-ups and corners for all six leagues, and the player history for goalscorer and card
//    prices outside the Premier League.
//  - The Odds API (optional, free key as a GitHub secret): Champions League bookmaker prices.
// Goalscorer, corner and card markets are always priced by the app's own models (props.ts).
import { LEAGUE, LEAGUES, RATING_ONLY_ESPN } from '../core/leagues';
import { extraSelections, isScoreKey, modelSelections } from '../core/markets';
import { scoreMatrix } from '../core/model';
import { propSelections } from '../core/props';
import type { Fixture, LeagueCode, Player, Selection } from '../core/types';
import { applyOaScore, parseOaEvent } from '../data/oddsParse';
import { nameSim, parseEvent, parseSummary, type EspnEvent } from './espn';
import { divOf, displayName, fdMatchId, fdTeam, FD_DIVS, loadOpenData, type FdMatch, type HttpGet, type OpenData, type OpenState } from './open';
import { findBbcEvent } from './bbc';
import { lsDay, lsDayUrl, lsUrl, parseLsDay, parseLsDetails, parseLsResults, parseLsScoreboard, type LsEvent, type LsResult } from './livescore';
import { accuracyOf, trackResults, type Accuracy, type Track } from './accuracy';
import { oddsProblems } from './sanity';
import { cupExpectedGoals, expectedGoals, fitRatings, latestLeague, matchStrength, shotValue } from './ratings';
import { challengeDay, pickChallenge, type Challenges } from '../core/challenge';
import { nationKey, nationRows, NATIONS_URL, parseNations, tameNations, type NationResult } from './nations';

export const DATA_VERSION = 2;
const H = 3600_000;
const D = 24 * H;
/** Fixtures are kept this long after kick-off, so results reach the app even after a break. */
const KEEP_MS = 21 * D;
const HISTORY_MS = 330 * D;
/** football-data.co.uk history behind the league ratings: two seasons and the current one. */
const FD_HISTORY_MS = 730 * D;
/** Dixon–Coles low-score correction (draws and 1–0 / 0–1 results), from tests on past seasons. */
const RHO = -0.08;
/** Most goals a match is ever expected to have. */
const MAX_GOALS_EXPECTED = 4.4;
/** Margin on match odds priced from ratings (no bookmaker prices). */
const MODEL_MARGIN = 0.03;
/**
 * Every price is made by the app itself, from its own team ratings. Bookmaker prices (The Odds
 * API, football-data.co.uk's odds columns) are no longer read, so nothing depends on a key, a
 * quota or another site's prices.
 */
const BOOKMAKER_PRICES = false;
/** Bookmaker prices are used for this long after they were fetched. */
const MARKET_ODDS_MAX_AGE = 3 * D;
const SUMMARIES_PER_RUN = 120;
const HISTORY_CHUNKS_PER_RUN = 3;
const ODDS_COST = 2;
const RESERVE = 12;

type PlayerRow = [string, 0 | 1, number, (0 | 1)?, number?, number?, number?];
/** A player's row in a stored match, with assists and shots when the details have them. */
export const playerRow = (p: string, side: 0 | 1, goals: number, booked: 0 | 1, assists?: number, shots?: [number, number]): PlayerRow =>
  shots ? [p, side, goals, booked, assists ?? 0, shots[0], shots[1]] : assists !== undefined ? [p, side, goals, booked, assists] : [p, side, goals, booked];

/** One finished match kept for ratings and statistics. */
export interface HistMatch {
  lg: string; // ESPN league slug
  t: number;
  h: string; // team ids
  a: string;
  hg: number;
  ag: number;
  st?: {
    c?: [number, number]; // corners home, away
    k?: [number, number]; // cards home, away
    // players who played: id, 0 = home / 1 = away, goals, booked (when known), assists (when `a`),
    // shots and shots on target (when `s`)
    p: PlayerRow[];
    a?: 1 | 2; // assists read (2: player positions too)
    s?: 1; // shots per player read
  };
}

export interface RobotState {
  day: string;
  dayStartRemaining?: number;
  oddsAt: Partial<Record<LeagueCode, number>>;
  scoresAt?: Partial<Record<LeagueCode, number>>;
  histCursor: Record<string, number>;
  matches: Record<string, HistMatch>;
  names: Record<string, string>;
  /** Player positions from LiveScore's line-ups: 1 goalkeeper, 2 defender, 3 midfielder, 4 forward. */
  pos?: Record<string, number>;
  /** Which way of asking the feed for a date range works (index into SB_MODES). */
  sbMode?: number;
  /** LiveScore: matches waiting for their details, and how far back the history goes. */
  ls?: LsState;
  /** Data from the free open sources (football-data.co.uk). */
  open?: OpenState;
  /** National-team results for the international ratings (src/robot/nations.ts). */
  nations?: { at: number; res: NationResult[] };
  /** The daily challenge's matches, chosen once a day. */
  challenges?: Challenges;
  /** Finished matches with the chances our odds gave (src/robot/accuracy.ts). */
  track?: Track;
}

export interface LsQueued {
  lg: LeagueCode;
  t: number;
  hid: string;
  aid: string;
  hg: number;
  ag: number;
  tries?: number;
}
export interface LsState {
  /** Day lists (yyyymmdd) and when they were last read. */
  days: Record<string, number>;
  /** The next past day to read for the player history (going back in time). */
  back?: number;
  queue: Record<string, LsQueued>;
  /** Results from the covered and the rating leagues (a year), for the team ratings. */
  res?: Record<string, LsResult>;
  /** The covered leagues when the day lists were read; a new league reads the coming days again. */
  leagues?: string;
  /** Results carry their competition (older states read the past days again, faster). */
  grouped?: boolean;
}

export interface RobotStatus {
  ranAt: number;
  okAt?: number;
  error?: string;
  /** Problems with the optional odds source. */
  oddsError?: string;
  /** Whether the free match feed (ESPN) worked in this run. */
  feedOk?: boolean;
  feedError?: string;
  hasOddsKey: boolean;
  /** Data sources that worked in this run. */
  sources?: string[];
  remaining?: number;
  used?: number;
  spent: number;
  activeLeagues: LeagueCode[];
  log: string[];
  /** How the odds did on recently finished matches. */
  accuracy?: Accuracy;
  /** Prices that look far from reality (src/robot/sanity.ts). */
  problems?: string[];
}

/** One row of a league table. */
export interface TableRow {
  rank: number;
  teamId: string;
  team: string;
  played: number;
  w: number;
  d: number;
  l: number;
  gf: number;
  ga: number;
  pts: number;
  form: string; // most recent last
}

export interface LiveData {
  version: number;
  generatedAt: number;
  fixtures: Fixture[];
  status: RobotStatus;
  /** Current league tables from the free results data. */
  tables?: Partial<Record<LeagueCode, TableRow[]>>;
  /** The daily challenge's matches of the last two weeks (src/core/challenge.ts). */
  challenges?: Challenges;
}

export interface ApiResponse {
  json: any;
  remaining?: number;
  used?: number;
}
/** The Odds API (path below /v4). Throws on HTTP errors. */
export type ApiGet = (path: string, params: Record<string, string | number>) => Promise<ApiResponse>;
/** ESPN feed (path below /apis/site/v2/sports/soccer). Throws on HTTP errors. */
export type EspnGet = (path: string, params: Record<string, string | number>) => Promise<any>;

const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');

/**
 * Ways to ask the feed for the matches between two dates, most efficient first. The feed has
 * answered "bad request" to some of them, so the robot falls back step by step and remembers
 * the first one that works. `span` is the most days one request may cover.
 */
const SB_MODES: { span: number; params: (from: number, to: number) => Record<string, string | number> }[] = [
  { span: 31, params: (a, b) => ({ dates: `${ymd(a)}-${ymd(b)}`, limit: 300 }) },
  { span: 31, params: (a, b) => ({ dates: `${ymd(a)}-${ymd(b)}` }) },
  { span: 7, params: (a, b) => ({ dates: `${ymd(a)}-${ymd(b)}` }) },
  { span: 1, params: (a) => ({ dates: ymd(a) }) },
];
const isBadRequest = (e: any) => /\b400\b/.test(String(e?.message ?? e));
const isoNoMs = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
const daysLeftInMonth = (t: number) => {
  const d = new Date(t);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  return last - d.getUTCDate() + 1;
};
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

export function emptyState(now: number): RobotState {
  return { day: utcDay(now), oddsAt: {}, histCursor: {}, matches: {}, names: {} };
}

/** League table from results (3 points a win; points, goal difference, goals scored). */
export function leagueTable(games: { h: string; a: string; hg: number; ag: number }[]): TableRow[] {
  const rows = new Map<string, TableRow>();
  const row = (t: string) => {
    if (!rows.has(t)) rows.set(t, { rank: 0, teamId: `fd:${t}`, team: displayName(t), played: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: '' });
    return rows.get(t)!;
  };
  for (const g of games) {
    const h = row(g.h),
      a = row(g.a);
    h.played++;
    a.played++;
    h.gf += g.hg;
    h.ga += g.ag;
    a.gf += g.ag;
    a.ga += g.hg;
    const r = g.hg > g.ag ? 'H' : g.hg < g.ag ? 'A' : 'D';
    if (r === 'H') {
      h.w++;
      h.pts += 3;
      a.l++;
    } else if (r === 'A') {
      a.w++;
      a.pts += 3;
      h.l++;
    } else {
      h.d++;
      a.d++;
      h.pts++;
      a.pts++;
    }
    h.form = (h.form + (r === 'H' ? 'W' : r === 'D' ? 'D' : 'L')).slice(-5);
    a.form = (a.form + (r === 'A' ? 'W' : r === 'D' ? 'D' : 'L')).slice(-5);
  }
  const out = [...rows.values()].sort((x, y) => y.pts - x.pts || y.gf - y.ga - (x.gf - x.ga) || y.gf - x.gf || x.team.localeCompare(y.team));
  out.forEach((r, i) => (r.rank = i + 1));
  return out;
}

// ---------- statistics from history ----------
function teamMatches(st: RobotState, team: string, now: number): HistMatch[] {
  return Object.values(st.matches)
    .filter((m) => (m.h === team || m.a === team) && now - m.t < 300 * D)
    .sort((x, y) => y.t - x.t);
}

/** Averages per position (0 = unknown, 1 goalkeeper … 4 forward) over every stored player match. */
export interface PositionRates {
  goal: number[]; // share of the team's goals scored, when playing
  assist: number[]; // share of the team's goals set up, when playing
  saved: number[]; // saved shots per appearance (not goals)
  missed: number[]; // shots off target or blocked per appearance
}
const positionCache = new WeakMap<RobotState, PositionRates>();
export function positionRates(st: RobotState): PositionRates {
  const hit = positionCache.get(st);
  if (hit) return hit;
  const z = () => [0, 0, 0, 0, 0];
  const gs = z(),
    gg = z(),
    as = z(),
    ag = z(),
    so = z(),
    sh = z(),
    sn = z();
  for (const m of Object.values(st.matches)) {
    if (!m.st?.p.length) continue;
    for (const [id, side, g, , a, shots, on] of m.st.p) {
      const k = st.pos?.[id] ?? 0;
      for (const i of k ? [k, 0] : [0]) {
        gs[i] += g;
        gg[i] += side === 0 ? m.hg : m.ag;
        if (m.st.a && a !== undefined) {
          as[i] += a;
          ag[i] += side === 0 ? m.hg : m.ag;
        }
        if (m.st.s && shots !== undefined && on !== undefined) {
          so[i] += Math.min(on - Math.min(g, on), 4);
          sh[i] += Math.min(shots - on, 5);
          sn[i]++;
        }
      }
    }
  }
  // a position with little data takes the average player's (and that, typical values)
  const rate = (x: number[], n: number[], min: number, fallback: number) => {
    const all = n[0] >= min ? x[0] / n[0] : fallback;
    return x.map((v, i) => (n[i] >= min ? v / n[i] : all));
  };
  const out = { goal: rate(gs, gg, 60, 0.05), assist: rate(as, ag, 60, 0.05), saved: rate(so, sn, 150, 0.2), missed: rate(sh, sn, 150, 0.6) };
  positionCache.set(st, out);
  return out;
}

/**
 * Players likely to play, with their expected share of the team's goals. A player's share per
 * appearance starts near 1 % and needs real goals to grow (a defender's one lucky goal, or a
 * reserve goalkeeper's single game, does not make him a likely scorer). It is scaled by how likely
 * he is to play (every one of the last three matches: surely), and the shares of the players
 * likely to play are then brought to 90 % of the team's goals, so the goals of a missing striker
 * go to the ones who play.
 */
export function teamPlayers(st: RobotState, team: string, side: 'H' | 'A', now: number, minMatches = 1): Player[] {
  const ms = teamMatches(st, team, now).filter((m) => m.st?.p.length);
  if (ms.length < minMatches) return [];
  const last = ms.slice(0, 6);
  const recent = new Set<string>();
  const inLast3 = new Map<string, number>();
  // the squad: everyone who played in the last five matches
  ms.slice(0, 5).forEach((m, i) => {
    for (const [id, s] of m.st!.p)
      if ((s === 0 ? m.h : m.a) === team) {
        recent.add(id);
        if (i < 3) inLast3.set(id, (inLast3.get(id) ?? 0) + 1);
      }
  });
  type Agg = { g: number; G: number; n: number; b: number; bn: number; lately: number; as: number; AG: number; an: number; sh: number; so: number; sn: number };
  const agg = new Map<string, Agg>();
  // the team's assists per goal (about 7 in 10 goals have one), from the matches with assists read
  let teamAssists = 0,
    teamGoalsA = 0,
    withAssists = 0,
    withShots = 0;
  for (const m of ms) {
    const teamGoals = m.h === team ? m.hg : m.ag;
    const isLast = last.includes(m);
    if (m.st!.a) {
      withAssists++;
      teamGoalsA += teamGoals;
    }
    if (m.st!.s) withShots++;
    for (const [id, s, g, b, as, sh, so] of m.st!.p) {
      if ((s === 0 ? m.h : m.a) !== team) continue;
      const a = agg.get(id) ?? { g: 0, G: 0, n: 0, b: 0, bn: 0, lately: 0, as: 0, AG: 0, an: 0, sh: 0, so: 0, sn: 0 };
      a.g += g;
      a.G += teamGoals;
      a.n++;
      if (isLast) a.lately++;
      if (b !== undefined) {
        a.b += b;
        a.bn++;
      }
      if (m.st!.a) {
        a.as += as ?? 0;
        a.AG += teamGoals;
        a.an++;
        teamAssists += as ?? 0;
      }
      if (m.st!.s && sh !== undefined && so !== undefined) {
        // one wild match (six headers from corners) counts as at most 4 saved and 5 other shots
        a.so += Math.min(so - Math.min(g, so), 4);
        a.sh += Math.min(sh - so, 5);
        a.sn++;
      }
      agg.set(id, a);
    }
  }
  const PRIOR_GOALS = 6,
    PRIOR_SHARE = 0.01,
    GOAL_PRIOR = 20; // team goals' worth of the position's average (fitted on LiveScore's history)
  // assists and shots need a few matches of the team, and of the player, with them read
  const assistsKnown = withAssists >= 6 && teamGoalsA >= 5;
  const pr = positionRates(st);
  const shotsKnown = withShots >= 5;
  let list = [...agg.entries()]
    .filter(([id]) => recent.has(id) && st.names[id])
    .map(([id, a]) => {
      // missed the last three: likely injured or dropped, listed but hardly counted on
      const plays = inLast3.has(id) ? Math.max(a.lately / last.length, inLast3.get(id)! / Math.min(3, ms.length)) : (0.25 * a.lately) / last.length;
      const pos = st.pos?.[id] ?? 0;
      return {
        id,
        name: st.names[id],
        team: side,
        // pulled towards his position's average share (a defender's one goal does not make him a
        // likely scorer; a forward's quiet spell does not make him an unlikely one); without a
        // known position towards 1 %. Given he plays: a bet on a player who does not is void
        share: st.pos?.[id] ? (a.g + pr.goal[pos] * GOAL_PRIOR) / (a.G + GOAL_PRIOR) : (a.g + PRIOR_SHARE * PRIOR_GOALS) / (a.G + PRIOR_GOALS),
        pos,
        // cards per appearance, pulled towards a typical 0.15 while there are few matches
        ...(a.bn >= 3 ? { card: r4((a.b + 0.15 * 4) / (a.bn + 4)) } : {}),
        plays,
        // share of the team's goals he sets up when he plays (a bet on a player who does not play
        // is void), pulled towards his position's average as if over 30 more goals (fitted)
        ...(assistsKnown && a.an >= 3 ? { assist: (a.as + pr.assist[pos] * 30) / (a.AG + 30) } : {}),
        // shots per appearance that are not goals (`so`: saved, `sh`: off target or blocked),
        // pulled towards his position's average as if over 5 more matches; × 1.1, which matched
        // the shots that followed best (the capped one-off matches undercount the big shooters)
        ...(shotsKnown && a.sn >= 3 ? { saved: r4((1.1 * (a.so + pr.saved[pos] * 5)) / (a.sn + 5)), missed: r4((1.1 * (a.sh + pr.missed[pos] * 5)) / (a.sn + 5)) } : {}),
      };
    });
  // the players likely to play (weighted by how likely) score 97 % of the team's goals (own goals
  // the rest): a missing striker's goals go to the others; never more than doubled
  const total = list.reduce((x, p) => x + p.share * p.plays, 0);
  if (total > 0) {
    const k = Math.min(Math.max(SHARE_SUM / total, 0.9), 2);
    list = list.map((p) => ({ ...p, share: p.share * k }));
  }
  // the same for assists: the players likely to play (weighted by how likely) set up 95 % of the
  // team's assists per goal (about 6 in 10 goals have one), never scaled more than twice
  const assistTotal = list.reduce((x, p) => x + (p.assist ?? 0) * p.plays, 0);
  if (assistsKnown && assistTotal > 0) {
    const perGoal = Math.min(0.85, (teamAssists + 0.6 * 10) / (teamGoalsA + 10));
    const k = Math.max(0.5, Math.min((perGoal * 0.95) / assistTotal, 2));
    list = list.map((p) => (p.assist === undefined ? p : { ...p, assist: r4(p.assist * k) }));
  }
  // the squad, goalkeepers only for their cards; likeliest scorers first
  const kept: Player[] = list
    .filter((p) => (p.pos !== 1 && p.share >= 0.012) || (p.card ?? 0) >= 0.12)
    .sort((x, y) => y.share - x.share)
    .slice(0, 22)
    .map(({ pos: _, ...p }) => ({ ...p, share: r4(p.share), plays: r4(p.plays) }));
  const likely = (f: (p: Player) => number) => kept.reduce((x, p) => x + f(p) * (p.plays ?? 1), 0);
  // too little player data to tell who scores: no goalscorer prices rather than misleading ones
  if (likely((p) => p.share) < 0.35) return [];
  // the same for assists: the listed players set up most of the goals, or no assist prices
  const setUp = likely((p) => p.assist ?? 0);
  if (setUp > 0 && (setUp < 0.35 || setUp > 0.85)) return kept.map(({ assist: _, ...p }) => p);
  return kept;
}

/**
 * Every source the same way: each team's listed players share 90 % of its goals (own goals and
 * unlisted players the rest). Fantasy Premier League's figures, for example, can add up to more
 * than the team scores.
 */
/**
 * The players who play score about 97 % of a team's goals (own goals the rest; measured on the
 * stored matches, where the shares of who played add up to 0.99 on average). Lists are scaled
 * towards it: up when a scorer is missing, but hardly down, as how likely each one is to play is
 * only a rough guess and the shares themselves are right given he plays.
 */
export const SHARE_SUM = 0.97;

export function balanceShares(players: Player[]): Player[] {
  const out: Player[] = [];
  for (const side of ['H', 'A'] as const) {
    const list = players.filter((p) => p.team === side);
    // shares are given the player plays: weighted by how likely he is to
    const sum = list.reduce((x, p) => x + p.share * (p.plays ?? 1), 0);
    // without how likely each one is to play (Fantasy Premier League's lists), all the way
    const lo = list.some((p) => p.plays !== undefined) ? 0.9 : 0;
    const k = sum > 0 ? Math.min(2.5, Math.max(lo, SHARE_SUM / sum)) : 1;
    out.push(...list.map((p) => ({ ...p, share: r4(p.share * k) })));
  }
  return out;
}

function teamRates(st: RobotState, team: string, now: number) {
  const ms = teamMatches(st, team, now)
    .filter((m) => m.st?.c || m.st?.k)
    .slice(0, 15);
  let cF = 0,
    cA = 0,
    cn = 0,
    k = 0,
    kn = 0;
  for (const m of ms) {
    const i = m.h === team ? 0 : 1;
    if (m.st!.c) {
      cF += m.st!.c[i];
      cA += m.st!.c[1 - i];
      cn++;
    }
    if (m.st!.k) {
      k += m.st!.k[i];
      kn++;
    }
  }
  return { cF, cA, cn, k, kn };
}

const shrink = (sum: number, n: number, prior: number, k = 3) => (sum + prior * k) / (n + k);

function propModel(st: RobotState, home: string, away: string, now: number): Fixture['props'] {
  const h = teamRates(st, home, now),
    a = teamRates(st, away, now);
  const out: Fixture['props'] = {};
  if (h.cn + a.cn >= 3) {
    const hf = shrink(h.cF, h.cn, 5.2),
      ha = shrink(h.cA, h.cn, 4.6),
      af = shrink(a.cF, a.cn, 4.6),
      aa = shrink(a.cA, a.cn, 5.2);
    out.corners = { h: r4(((hf + aa) / 2) * 1.04), a: r4(((af + ha) / 2) * 0.96) };
  }
  if (h.kn + a.kn >= 3) out.cards = { h: r4(shrink(h.k, h.kn, 2.0)), a: r4(shrink(a.k, a.kn, 2.2)) };
  return out;
}

// ---------- the run ----------
export async function runRobot(opts: {
  key?: string;
  prev: LiveData | null;
  prevState: RobotState | null;
  now: number;
  get: ApiGet;
  espn: EspnGet;
  /** Fixtures with bookmaker prices from elsewhere (the published robot file), merged by team names. */
  marketFixtures?: Fixture[];
  /** Work limits per run (the browser can do more, more often). */
  limits?: { summaries?: number; historyChunks?: number };
  /** Called with each log line and progress note while the run goes on. */
  onProgress?: (msg: string) => void;
  /** Plain downloads for the free open sources (football-data.co.uk, Fantasy Premier League). */
  http?: HttpGet;
}): Promise<{ data: LiveData; state: RobotState }> {
  const { key, now, get, espn } = opts;
  const prev = opts.prev && opts.prev.version === DATA_VERSION ? opts.prev : null;
  const st: RobotState = { ...emptyState(now), ...(opts.prevState ?? {}) };
  st.oddsAt = { ...st.oddsAt };
  const fixtures = new Map<string, Fixture>();
  for (const f of prev?.fixtures ?? []) if (f.kickoff > now - KEEP_MS) fixtures.set(f.id, f);
  const status: RobotStatus = {
    ranAt: now,
    okAt: prev?.status.okAt,
    spent: 0,
    hasOddsKey: !!key,
    activeLeagues: [],
    log: [],
  };
  const log = (m: string) => {
    status.log.push(m);
    opts.onProgress?.(m);
  };
  const firstScorer = new Map<string, string | null | undefined>();
  let espnOk = 0,
    espnFail = 0;

  /** Events between two times (whole days), splitting the request as the feed requires. */
  async function scoreboard(slug: string, from: number, to: number): Promise<any[]> {
    for (;;) {
      const mode = Math.min(st.sbMode ?? 0, SB_MODES.length - 1);
      const { span, params } = SB_MODES[mode];
      try {
        const out: any[] = [];
        for (let a = from; ymd(a) <= ymd(to); a += span * D) {
          const b = Math.min(a + (span - 1) * D, to);
          const json = await espn(`/${slug}/scoreboard`, params(a, b));
          out.push(...((json?.events ?? []) as any[]));
        }
        const seen = new Set<string>();
        return out.filter((e) => e?.id && !seen.has(String(e.id)) && seen.add(String(e.id)));
      } catch (e) {
        if (!isBadRequest(e) || mode >= SB_MODES.length - 1) throw e;
        st.sbMode = mode + 1;
        log(`The feed refused a date query; trying the next way (${mode + 2} of ${SB_MODES.length})`);
      }
    }
  }

  // 1. Fixtures and results for the next week and the last few days
  for (const lg of LEAGUES) {
    try {
      const evs = (await scoreboard(lg.espn, now - 3 * D, now + 8 * D)).map(parseEvent).filter((e): e is EspnEvent => !!e);
      for (const ev of evs) upsertFixture(lg.code, lg.espn, ev);
      if (evs.some((e) => e.status === 'scheduled' && e.kickoff > now && e.kickoff < now + 8 * D)) status.activeLeagues.push(lg.code);
      espnOk++;
      log(`${lg.name}: ${evs.length} matches`);
    } catch (e: any) {
      espnFail++;
      log(`${lg.name}: could not load matches (${e?.message ?? e})`);
    }
  }

  function upsertFixture(code: LeagueCode, slug: string, ev: EspnEvent) {
    const id = `es:${ev.id}`;
    const old = fixtures.get(id);
    const f: Fixture = {
      ...(old ?? { selections: [] }),
      id,
      source: 'espn',
      league: code,
      kickoff: ev.kickoff,
      home: { id: ev.home.id, name: ev.home.name },
      away: { id: ev.away.id, name: ev.away.name },
      status: ev.status,
      updatedAt: now,
      ref: { ...(old?.ref ?? {}), slug },
    };
    if (ev.score) f.score = ev.score;
    // a match moved by more than 6 hours keeps no stale prices
    if (old && Math.abs(old.kickoff - ev.kickoff) > 6 * H) f.selections = [];
    fixtures.set(id, f);
    if (ev.status === 'finished' && ev.score) {
      const total = ev.score.home + ev.score.away;
      const firstReal = ev.goals.find((g) => !g.own && g.player);
      firstScorer.set(id, total === 0 ? null : firstReal ? firstReal.player : ev.hasDetails && ev.goals.length && !ev.goals.some((g) => !g.own) ? null : undefined);
      recordResult(slug, ev);
    }
  }

  function recordResult(slug: string, ev: EspnEvent) {
    if (!ev.score) return;
    const old = st.matches[ev.id];
    st.matches[ev.id] = { lg: slug, t: ev.kickoff, h: ev.home.id, a: ev.away.id, hg: ev.score.home, ag: ev.score.away, ...(old?.st ? { st: old.st } : {}) };
  }

  // 2. Past results for ratings (fetched in monthly chunks until caught up)
  // skip the rest of the feed if it refused every request above
  for (const slug of espnOk ? [...LEAGUES.map((l) => l.espn), ...RATING_ONLY_ESPN] : []) {
    let cursor = st.histCursor[slug] ?? now - 300 * D;
    opts.onProgress?.(`Past matches: ${slug}`);
    try {
      // a chunk is one request's worth of days (a month, or less if the feed needs smaller requests)
      for (let i = 0; i < (opts.limits?.historyChunks ?? HISTORY_CHUNKS_PER_RUN) && cursor < now; i++) {
        const span = SB_MODES[Math.min(st.sbMode ?? 0, SB_MODES.length - 1)].span;
        const end = Math.min(cursor + (span - 1) * D, now);
        for (const raw of await scoreboard(slug, cursor, end)) {
          const ev = parseEvent(raw);
          if (ev?.status === 'finished') recordResult(slug, ev);
        }
        cursor = end + D;
      }
      st.histCursor[slug] = cursor >= now ? now - 10 * D : cursor;
    } catch (e: any) {
      log(`History ${slug}: ${e?.message ?? e}`);
    }
  }
  log(`Past matches known: ${Object.keys(st.matches).length}`);
  for (const [id, m] of Object.entries(st.matches)) if (now - m.t > HISTORY_MS) delete st.matches[id];
  for (const f of fixtures.values()) if (f.status === 'finished' && f.score && f.id.startsWith('es:') && !st.matches[f.id.slice(3)]) {
    st.matches[f.id.slice(3)] = { lg: String(f.ref?.slug ?? ''), t: f.kickoff, h: f.home.id, a: f.away.id, hg: f.score.home, ag: f.score.away };
  }

  // 3. Match details (who played and scored, corners, cards): newly finished matches first
  const offered = new Set(LEAGUES.map((l) => l.espn));
  const wanted: string[] = [];
  for (const f of fixtures.values()) if (f.status === 'finished' && f.id.startsWith('es:') && !f.stats?.played) wanted.push(f.id.slice(3));
  const backfill = Object.entries(st.matches)
    .filter(([id, m]) => !m.st && offered.has(m.lg) && now - m.t < 240 * D && !wanted.includes(id))
    .sort((x, y) => y[1].t - x[1].t)
    .map(([id]) => id);
  let summaries = 0,
    withRoster = 0,
    withCorners = 0,
    detailErrors = 0;
  const todo = espnOk ? [...wanted, ...backfill].slice(0, opts.limits?.summaries ?? SUMMARIES_PER_RUN) : [];
  for (const id of todo) {
    if (summaries % 10 === 0) opts.onProgress?.(`Match details ${summaries + detailErrors + 1}/${todo.length}`);
    const m = st.matches[id];
    const fx = fixtures.get(`es:${id}`);
    const slug = m?.lg || String(fx?.ref?.slug ?? '');
    if (!slug) continue;
    try {
      const sum = parseSummary(await espn(`/${slug}/summary`, { event: id }));
      summaries++;
      const home = m?.h ?? fx?.home.id,
        away = m?.a ?? fx?.away.id;
      if (!home || !away) continue;
      const played = sum.players.filter((p) => p.played && (p.team === home || p.team === away));
      for (const p of played) if (p.name) st.names[p.id] = p.name;
      const c = sum.corners && sum.corners[home] !== undefined && sum.corners[away] !== undefined ? ([sum.corners[home], sum.corners[away]] as [number, number]) : undefined;
      const k = sum.cards && sum.cards[home] !== undefined && sum.cards[away] !== undefined ? ([sum.cards[home], sum.cards[away]] as [number, number]) : undefined;
      if (played.length) withRoster++;
      if (c) withCorners++;
      if (m) m.st = { ...(c ? { c } : {}), ...(k ? { k } : {}), p: played.map((p) => [p.id, p.team === home ? 0 : 1, p.goals]) };
      if (fx) {
        const goals: Record<string, number> = {};
        for (const p of played) if (p.goals > 0) goals[p.id] = p.goals;
        const first = firstScorer.has(fx.id) ? firstScorer.get(fx.id) : fx.stats?.first;
        fixtures.set(fx.id, {
          ...fx,
          stats: {
            ...(c ? { corners: { home: c[0], away: c[1] } } : {}),
            ...(k ? { cards: { home: k[0], away: k[1] } } : {}),
            ...(played.length ? { goals, played: played.map((p) => p.id) } : {}),
            ...(first !== undefined ? { first } : {}),
          },
        });
      }
    } catch (e: any) {
      if (detailErrors++ < 5) log(`Details for match ${id}: ${e?.message ?? e}`);
    }
  }
  log(`Match details loaded: ${summaries} (${withRoster} with line-ups, ${withCorners} with corners)${detailErrors ? `, ${detailErrors} failed` : ''}`);

  // 3b. Free open sources, when the match feed is not available (e.g. on GitHub's servers)
  const standalone = espnOk === 0;
  let open: OpenData | undefined;
  const freeOdds = new Set<LeagueCode>();
  if (standalone && opts.http) {
    st.open = { ...st.open, fd: { ...(st.open?.fd ?? {}) }, seasons: [...(st.open?.seasons ?? [])] };
    try {
      const resultsDue = [...fixtures.values()].some((f) => f.ref?.fdDiv && f.status !== 'finished' && f.kickoff < now - 2 * H && f.kickoff > now - 8 * D);
      open = await loadOpenData(opts.http, st.open, now, resultsDue);
      open.log.forEach(log);
      for (const u of open.upcoming) {
        const lg = u.dv === 'NOR' ? 'ELITE' : FD_DIVS.find((d) => d.dv === u.dv)?.league;
        if (lg && u.priced.selections.length) freeOdds.add(lg);
      }
    } catch (e: any) {
      log(`Open data: ${e?.message ?? e}`);
    }
  }
  const sources = new Set<string>();
  if (espnOk) sources.add('ESPN');
  if (open && Object.keys(st.open?.fd ?? {}).length) sources.add('football-data.co.uk');
  if (open?.fpl) sources.add('Fantasy Premier League');

  // 4. Bookmaker prices (optional key). If the match feed is unavailable, The Odds API also
  //    supplies the fixtures and results ("standalone"), so live mode keeps working. Leagues
  //    with free bookmaker prices (football-data.co.uk) do not use credits for prices.
  if (key && BOOKMAKER_PRICES) {
    try {
      await oddsApi();
    } catch (e: any) {
      status.oddsError = e?.message ?? String(e);
      log(`Odds: ${status.oddsError}`);
    }
  } else log('Match odds are calculated by the app from its own team ratings.');

  // fixtures published by another robot run (used when this runs in the browser): link the same
  // match from both sources, and use its bookmaker prices when they are newer
  for (const m of opts.marketFixtures ?? []) {
    if (m.status !== 'scheduled') continue;
    const target = matchFixture(m.league, m.kickoff, m.home.name, m.away.name);
    if (!target) continue;
    const at = Number(m.ref?.marketAt ?? m.oddsUpdatedAt ?? 0);
    const usable = BOOKMAKER_PRICES && m.selections.some((x) => x.src === 'market') && !!m.model && now - at <= MARKET_ODDS_MAX_AGE && Number(target.ref?.marketAt ?? 0) < at;
    // keep the published copy's links to the results data (table, head-to-head)
    const links = { ...(m.ref?.fdH ? { fdH: m.ref.fdH, fdA: m.ref.fdA! } : {}), ...(m.ref?.fdDiv ? { fdDiv: m.ref.fdDiv } : {}) };
    if (!usable) {
      fixtures.set(target.id, { ...target, ...(m.h2h ? { h2h: m.h2h } : {}), ref: { ...target.ref, ...links, twin: m.id } });
      continue;
    }
    const main = m.selections.filter((x) => isScoreKey(x.key));
    fixtures.set(target.id, { ...target, selections: main, model: m.model, margin: m.margin, oddsUpdatedAt: at, ...(m.h2h ? { h2h: m.h2h } : {}), ref: { ...target.ref, ...links, marketAt: at, twin: m.id } });
  }

  if (open) mergeOpen(open);
  // national-team results (twice a day; the list changes after each international window)
  if (opts.http && now - (st.nations?.at ?? 0) > 12 * H) {
    try {
      const res = parseNations(await opts.http(NATIONS_URL), now);
      if (res.length > 1000) st.nations = { at: now, res };
      log(`National teams: ${res.length} results`);
    } catch (e: any) {
      log(`National teams: ${e?.message ?? e}`);
    }
  }
  if (standalone && opts.http) {
    try {
      await liveScore(opts.http);
      sources.add('LiveScore');
    } catch (e: any) {
      log(`LiveScore: ${e?.message ?? e}`);
    }
  }

  /**
   * LiveScore: link fixtures to its matches, mark results minutes after the final whistle, load
   * goalscorers, cards, line-ups and corners of finished matches (for settlement and for the
   * player history behind goalscorer and card prices).
   */
  async function liveScore(http: HttpGet) {
    const ls: LsState = { days: { ...(st.ls?.days ?? {}) }, back: st.ls?.back, queue: { ...(st.ls?.queue ?? {}) }, res: { ...(st.ls?.res ?? {}) }, leagues: st.ls?.leagues };
    st.ls = ls;
    const covered = LEAGUES.map((l) => l.code).join(',');
    if (ls.leagues !== covered) {
      const from = lsDay(now - D);
      for (const k of Object.keys(ls.days)) if (k >= from) delete ls.days[k];
      ls.leagues = covered;
    }
    const res = ls.res!;
    const json = async (url: string) => JSON.parse(await http(url));
    /** Match details (players, corners, cards) are loaded for this many days back... */
    const HIST_DAYS = 75;
    /** ...and results for the team ratings for this many. */
    const RATING_DAYS = 365;
    let created = 0;
    let lists = 0,
      boards = 0,
      details = 0,
      results = 0,
      linked = 0;

    const open = (f: Fixture) => f.status === 'scheduled' || f.status === 'live' || f.status === 'postponed';
    const finish = (f: Fixture, score: { home: number; away: number }) => {
      if (f.status === 'finished') return;
      fixtures.set(f.id, { ...f, status: 'finished', score, updatedAt: now });
      results++;
    };
    const queue = (e: LsEvent) => {
      if (!e.score || st.matches[`ls:${e.id}`]?.st || now - e.kickoff > HIST_DAYS * D) return;
      ls.queue[e.id] ??= { lg: e.league, t: e.kickoff, hid: e.hid, aid: e.aid, hg: e.score.home, ag: e.score.away };
    };
    const apply = (e: LsEvent) => {
      const f = [...fixtures.values()].find((x) => x.ref?.ls === e.id);
      if (!f) return;
      if (e.status === 'finished' && e.score && open(f)) finish(f, e.score);
      else if ((e.status === 'postponed' || e.status === 'cancelled' || e.status === 'abandoned') && (f.status === 'scheduled' || f.status === 'live'))
        fixtures.set(f.id, { ...f, status: e.status, selections: [], updatedAt: now });
    };
    // a covered match no other source listed (the Champions League, or when the others are down)
    const createFrom = (e: LsEvent) => {
      if (e.kickoff <= now || e.kickoff > now + 8 * D || !e.hid || !e.aid) return;
      if ([...fixtures.values()].some((x) => x.ref?.ls === e.id)) return;
      const f: Fixture = {
        id: `ls:${e.id}`,
        source: 'ls',
        league: e.league,
        kickoff: e.kickoff,
        home: { id: `lst:${e.hid}`, name: e.home },
        away: { id: `lst:${e.aid}`, name: e.away },
        status: 'scheduled',
        selections: [],
        updatedAt: now,
        ref: { ls: e.id, lsH: e.hid, lsA: e.aid },
      };
      fixtures.set(f.id, f);
      if (!status.activeLeagues.includes(e.league)) status.activeLeagues.push(e.league);
      created++;
    };
    const link = (events: LsEvent[]) => {
      for (const f of fixtures.values()) {
        if (f.ref?.ls || Math.abs(f.kickoff - now) > 9 * D) continue;
        const e = findBbcEvent(f, events.filter((x) => x.league === f.league));
        if (!e) continue;
        fixtures.set(f.id, { ...f, ref: { ...f.ref, ls: e.id, lsH: e.hid, lsA: e.aid } });
        linked++;
      }
    };

    // 1. Day lists: the coming week (fixtures; every 6 hours, today every hour), days with
    //    fixtures not yet linked, and the past days for the results and player history (a few per
    //    run until a year is covered)
    const days = new Set<number>();
    {
      const t0 = Date.parse(new Date(now).toISOString().slice(0, 10));
      for (let i = 0; i <= 7; i++) {
        const d0 = t0 + i * D;
        if (now - (ls.days[lsDay(d0)] ?? 0) > (i === 0 ? H : 6 * H)) days.add(d0);
      }
    }
    for (const f of fixtures.values()) {
      if (f.ref?.ls || f.kickoff < now - 2 * D || f.kickoff > now + 8 * D) continue;
      const d0 = Date.parse(new Date(f.kickoff).toISOString().slice(0, 10));
      const every = Math.abs(f.kickoff - now) < D ? H : 6 * H;
      if (now - (ls.days[lsDay(d0)] ?? 0) > every) days.add(d0);
    }
    const today = Date.parse(new Date(now).toISOString().slice(0, 10));
    if (now - (ls.days[lsDay(today - D)] ?? 0) > 3 * H) days.add(today - D); // late results of yesterday
    // results stored before their competition was kept: read the past year again
    if (!ls.grouped) {
      for (const k of Object.keys(ls.days)) if (k < lsDay(today - D)) delete ls.days[k];
      ls.back = undefined;
      ls.grouped = true;
    }
    let back = ls.back ?? today - D;
    const catchUp = back > today - (RATING_DAYS - 2) * D; // the past year is still being read
    for (let i = 0; i < (catchUp ? 50 : 20) && back > today - RATING_DAYS * D; i++, back -= D) if (!ls.days[lsDay(back)]) days.add(back);
    ls.back = back;
    for (const d0 of [...days].sort((a, b) => b - a).slice(0, catchUp ? 64 : 32)) {
      const j = await json(lsDayUrl(d0));
      const events = parseLsDay(j);
      Object.assign(res, parseLsResults(j));
      ls.days[lsDay(d0)] = now;
      lists++;
      link(events);
      for (const e of events) {
        apply(e);
        if (e.status === 'finished') queue(e);
        else if (e.status === 'scheduled') createFrom(e);
      }
    }
    for (const k of Object.keys(ls.days)) if (Date.parse(`${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6)}`) < today - (RATING_DAYS + 5) * D) delete ls.days[k];
    for (const [id, r] of Object.entries(res)) if (r[0] < now - (RATING_DAYS + 5) * D) delete res[id];

    // 2. Matches that should be over: ask their scoreboards (small) until the result is in
    const over = [...fixtures.values()].filter((f) => f.ref?.ls && open(f) && now > f.kickoff + 100 * 60_000 && now < f.kickoff + 4 * D);
    for (const f of over.slice(0, 40)) {
      const e = parseLsScoreboard(await json(lsUrl('scoreboard', String(f.ref!.ls))), f.league);
      boards++;
      if (!e) continue;
      apply(e);
      if (e.status === 'finished') queue(e);
    }
    // finished matches whose statistics are still missing
    for (const f of fixtures.values())
      if (f.ref?.ls && f.status === 'finished' && f.score && !f.stats?.played?.some((p) => p.startsWith('ls:')) && now - f.kickoff < 8 * D && !st.matches[`ls:${f.ref.ls}`]?.st)
        ls.queue[String(f.ref.ls)] ??= { lg: f.league, t: f.kickoff, hid: String(f.ref.lsH ?? ''), aid: String(f.ref.lsA ?? ''), hg: f.score.home, ag: f.score.away };

    // 3. Details of finished matches, newest first
    const todo = Object.entries(ls.queue).sort((a, b) => b[1].t - a[1].t);
    for (const [id, q] of todo.slice(0, 45)) {
      const [inc, lu, sta] = [await json(lsUrl('incidents', id)), await json(lsUrl('lineups', id)), await json(lsUrl('statistics', id))];
      details++;
      const det = parseLsDetails(inc, lu, sta);
      if (!det) {
        q.tries = (q.tries ?? 0) + 1;
        if (q.tries >= 6) delete ls.queue[id];
        continue;
      }
      // player goals only when the goal list adds up to the score
      const ok = det.score.home === q.hg && det.score.away === q.ag;
      if (!ok) log(`LiveScore ${id}: goal list ${det.score.home}-${det.score.away} differs from the result ${q.hg}-${q.ag}`);
      for (const [pid, name] of Object.entries(det.names)) if (name) st.names[pid] = name;
      Object.assign((st.pos ??= {}), det.pos);
      st.matches[`ls:${id}`] = {
        lg: 'ls',
        t: q.t,
        h: `lst:${q.hid}`,
        a: `lst:${q.aid}`,
        hg: q.hg,
        ag: q.ag,
        st: {
          ...(det.corners ? { c: [det.corners.home, det.corners.away] as [number, number] } : {}),
          k: [det.cards.home, det.cards.away],
          p: ok ? det.played.map((p) => playerRow(p, det.side[p] ?? 0, det.goals[p] ?? 0, det.booked.includes(p) ? 1 : 0, det.assists[p] ?? 0, det.shots ? (det.shots[p] ?? [0, 0]) : undefined)) : [],
          ...(ok ? { a: 2 as const } : {}),
          ...(ok && det.shots ? { s: 1 as const } : {}),
        },
      };
      delete ls.queue[id];
      const f = [...fixtures.values()].find((x) => x.ref?.ls === id);
      if (!f) continue;
      if (open(f)) finish(f, { home: q.hg, away: q.ag });
      const cur = fixtures.get(f.id)!;
      const s0 = cur.stats ?? {};
      const tlGoals = det.timeline.filter((x) => x.k === 'g').length;
      fixtures.set(f.id, {
        ...cur,
        // goals and red cards by minute: in-play predictions are checked against them
        ...(!cur.timeline && tlGoals === q.hg + q.ag ? { timeline: det.timeline } : {}),
        stats: {
          ...s0,
          ...(det.corners ? { corners: det.corners } : {}),
          cards: det.cards,
          ...(ok
            ? {
                goals: { ...(s0.goals ?? {}), ...det.goals },
                played: [...new Set([...(s0.played ?? []), ...det.played])],
                booked: [...new Set([...(s0.booked ?? []), ...det.booked])],
                assists: { ...(s0.assists ?? {}), ...det.assists },
                ...(det.shots ? { shots: { ...(s0.shots ?? {}), ...det.shots } } : {}),
                ...(det.first !== undefined ? { first: det.first } : {}),
              }
            : {}),
        },
      });
    }
    // 4. Player history: stored matches read before assists, shots and positions were kept are
    // read again, then up to a season of matches of every team with a match coming up (from the
    // results kept for the ratings), newest first, with a budget of match details per run
    const stored = Object.entries(st.matches)
      .filter(([k, m]) => k.startsWith('ls:') && m.st?.p.length && (m.st.a ?? 0) < 2 && now - m.t < 300 * D)
      .sort((a, b) => b[1].t - a[1].t)
      .map(([k, m]) => ({ id: k.slice(3), t: m.t, hid: m.h.slice(4), aid: m.a.slice(4), hg: m.hg, ag: m.ag }));
    const PLAYER_SEASON = 34;
    const coming = new Set<string>();
    for (const f of fixtures.values())
      if (f.status === 'scheduled' && f.kickoff > now && f.kickoff < now + 10 * D && f.ref?.lsH && f.ref?.lsA) {
        coming.add(String(f.ref.lsH));
        coming.add(String(f.ref.lsA));
      }
    const have = new Map<string, number>();
    for (const [k, m] of Object.entries(st.matches))
      if (k.startsWith('ls:') && m.st?.a && now - m.t < 300 * D) for (const t of [m.h, m.a]) have.set(t, (have.get(t) ?? 0) + 1);
    const deeper: typeof stored = [];
    const picked = new Set<string>();
    for (const team of coming) {
      let room = PLAYER_SEASON - (have.get(`lst:${team}`) ?? 0);
      if (room <= 0) continue;
      const past = Object.entries(res)
        .filter(([id, r]) => (r[1] === team || r[2] === team) && !st.matches[`ls:${id}`] && !picked.has(id) && now - r[0] < 300 * D && now - r[0] > 3 * 3600_000)
        .sort((x, y) => y[1][0] - x[1][0]);
      for (const [id, r] of past) {
        if (room-- <= 0) break;
        picked.add(id);
        deeper.push({ id, t: r[0], hid: r[1], aid: r[2], hg: r[3], ag: r[4] });
      }
    }
    deeper.sort((a, b) => b.t - a.t);
    const work = [...stored, ...deeper].slice(0, Math.max(30, 130 - details));
    let reread = 0,
      added = 0;
    for (const q of work) {
      const det = parseLsDetails(await json(lsUrl('incidents', q.id)), await json(lsUrl('lineups', q.id)), await json(lsUrl('statistics', q.id)));
      const key = `ls:${q.id}`;
      const old = st.matches[key];
      if (old) reread++;
      else added++;
      const ok = !!det && det.score.home === q.hg && det.score.away === q.ag;
      if (det) {
        for (const [pid, name] of Object.entries(det.names)) if (name) st.names[pid] ??= name;
        Object.assign((st.pos ??= {}), det.pos);
      }
      // nothing better to read (no line-up, or a goal list that does not add up): keep what there is
      st.matches[key] = {
        lg: 'ls',
        t: q.t,
        h: `lst:${q.hid}`,
        a: `lst:${q.aid}`,
        hg: q.hg,
        ag: q.ag,
        st: {
          ...(old?.st ?? { p: [] }),
          ...(det?.corners ? { c: [det.corners.home, det.corners.away] as [number, number] } : {}),
          ...(det ? { k: [det.cards.home, det.cards.away] as [number, number] } : {}),
          ...(ok ? { p: det!.played.map((p) => playerRow(p, det!.side[p] ?? 0, det!.goals[p] ?? 0, det!.booked.includes(p) ? 1 : 0, det!.assists[p] ?? 0, det!.shots ? (det!.shots[p] ?? [0, 0]) : undefined)) } : {}),
          ...(ok && det!.shots ? { s: 1 as const } : {}),
          a: 2,
        },
      };
    }
    if (reread + added) log(`LiveScore player history: ${reread} stored matches read again, ${added} older ones added; ${Math.max(0, stored.length + deeper.length - work.length)} to go`);
    log(`LiveScore: ${created} new fixtures, ${Object.keys(res).length} results for the ratings`);
    log(`LiveScore: ${lists} day lists, ${linked} fixtures linked, ${boards} scoreboards, ${details} match details, ${results} new results; ${Object.keys(ls.queue).length} matches waiting`);
  }

  /** Fixtures, prices, results, stats and players from the free open sources. */
  function mergeOpen(o: OpenData) {
    const teamsOf = (dv: string) => o.teams.get(dv) ?? new Set<string>();
    // football-data names of a fixture's teams (for UCL: any division)
    const resolve = (f: Fixture): Fixture => {
      if (f.id.startsWith('es:')) return f;
      const dv = divOf(f.league);
      const pick = (name: string) => {
        if (dv) return fdTeam(name, teamsOf(dv));
        for (const d of FD_DIVS) {
          const x = fdTeam(name, teamsOf(d.dv));
          if (x) return x;
        }
        return undefined;
      };
      const fdH = pick(f.home.name),
        fdA = pick(f.away.name);
      if (!fdH || !fdA || (f.ref?.fdH === fdH && f.ref?.fdA === fdA)) return f;
      const next = { ...f, ref: { ...f.ref, fdH, fdA, ...(dv ? { fdDiv: dv } : {}) } };
      fixtures.set(f.id, next);
      return next;
    };
    for (const f of [...fixtures.values()]) if (now - f.kickoff < 10 * D) resolve(f);

    const findFd = (league: LeagueCode, t: number, h: string, a: string, window = 3 * H) =>
      [...fixtures.values()].find((f) => f.league === league && f.ref?.fdH === h && f.ref?.fdA === a && Math.abs(f.kickoff - t) <= window);
    const create = (league: LeagueCode, dv: string, t: number, h: string, a: string): Fixture => {
      const f: Fixture = {
        id: `fd:${fdMatchId({ dv, t, h, a })}`,
        source: 'fd',
        league,
        kickoff: t,
        home: { id: `fd:${h}`, name: displayName(h) },
        away: { id: `fd:${a}`, name: displayName(a) },
        status: t > now ? 'scheduled' : 'live',
        selections: [],
        updatedAt: now,
        ref: { fdH: h, fdA: a, fdDiv: dv },
      };
      fixtures.set(f.id, f);
      if (!status.activeLeagues.includes(league)) status.activeLeagues.push(league);
      return f;
    };

    // upcoming fixtures with bookmaker prices
    let created = 0,
      withPrices = 0;
    for (const u of o.upcoming) {
      const league = u.dv === 'NOR' ? 'ELITE' : FD_DIVS.find((d) => d.dv === u.dv)?.league;
      if (!league) continue;
      let f = findFd(league, u.t, u.h, u.a);
      if (!f) {
        f = create(league, u.dv, u.t, u.h, u.a);
        created++;
      }
      if (!BOOKMAKER_PRICES || f.status !== 'scheduled' || !u.priced.selections.length || !u.priced.model) continue;
      const fresherOa = f.ref?.marketSrc === 'oa' && now - Number(f.ref?.marketAt ?? 0) < 12 * H;
      if (fresherOa) continue;
      const main = u.priced.selections.filter((x) => isScoreKey(x.key));
      fixtures.set(f.id, { ...f, kickoff: f.source === 'fd' ? u.t : f.kickoff, selections: main, model: u.priced.model, margin: u.priced.margin, oddsUpdatedAt: now, ref: { ...f.ref, marketAt: now, marketSrc: 'fd' } });
      withPrices++;
    }

    // Premier League fixtures, results, scorers and cards from Fantasy Premier League
    let fplResults = 0;
    for (const x of o.fpl?.fixtures ?? []) {
      if (x.postponed) {
        // taken off the calendar: close the match so predictions on it are made void
        for (const f of fixtures.values())
          if (f.ref?.fpl === x.id && (f.status === 'scheduled' || f.status === 'live')) fixtures.set(f.id, { ...f, status: 'postponed', selections: [], updatedAt: now });
        continue;
      }
      if (!x.h || !x.a || x.kickoff < now - KEEP_MS || x.kickoff > now + 8 * D) continue;
      let f = findFd('EPL', x.kickoff, x.h, x.a, 30 * H);
      if (!f) {
        if (x.finished || x.kickoff < now) continue; // only create upcoming ones
        f = create('EPL', 'E0', x.kickoff, x.h, x.a);
        created++;
      }
      let next: Fixture = { ...f, ref: { ...f.ref, fpl: x.id } };
      if (f.source === 'fd' && f.status === 'scheduled' && Math.abs(f.kickoff - x.kickoff) > 60_000) next.kickoff = x.kickoff;
      if (x.finished && x.score) {
        if (f.status !== 'finished') {
          next = { ...next, status: 'finished', score: x.score, updatedAt: now };
          fplResults++;
        }
        next.stats = {
          ...next.stats,
          ...(x.cards ? { cards: x.cards } : {}),
          ...(x.played?.length ? { goals: x.goals ?? {}, played: x.played, booked: x.booked ?? [] } : {}),
        };
      } else if (x.started && f.status === 'scheduled') next = { ...next, status: 'live', updatedAt: now };
      fixtures.set(f.id, next);
    }

    // results, corners and cards from football-data.co.uk
    const byTeams = new Map<string, FdMatch[]>();
    for (const m of Object.values(st.open?.fd ?? {})) {
      if (now - m.t > KEEP_MS + 2 * D) continue;
      const k = `${m.h}|${m.a}`;
      if (!byTeams.has(k)) byTeams.set(k, []);
      byTeams.get(k)!.push(m);
    }
    let fdResults = 0;
    for (const f of [...fixtures.values()]) {
      const { fdH, fdA } = f.ref ?? {};
      if (!fdH || !fdA || !f.ref?.fdDiv || f.kickoff > now - 100 * 60_000) continue;
      const m = byTeams.get(`${fdH}|${fdA}`)?.find((x) => Math.abs(x.t - f.kickoff) < 36 * H);
      if (!m) continue;
      let next: Fixture = f;
      if (f.status !== 'finished') {
        next = { ...next, status: 'finished', score: { home: m.hg, away: m.ag }, updatedAt: now };
        fdResults++;
      }
      if ((m.c && !next.stats?.corners) || (m.k && !next.stats?.cards)) {
        next = {
          ...next,
          stats: {
            ...next.stats,
            ...(m.c && !next.stats?.corners ? { corners: { home: m.c[0], away: m.c[1] } } : {}),
            ...(m.k && !next.stats?.cards ? { cards: { home: m.k[0], away: m.k[1] } } : {}),
          },
        };
      }
      if (next !== f) fixtures.set(f.id, next);
    }
    log(`Free sources: ${created} new fixtures, ${withPrices} with bookmaker prices, ${fplResults + fdResults} new results`);
  }

  async function oddsApi() {
    let remaining: number | undefined;
    const call = async (path: string, params: Record<string, string | number>, cost: number) => {
      const r = await get(path, params);
      if (r.remaining !== undefined && isFinite(r.remaining)) remaining = r.remaining;
      if (r.used !== undefined && isFinite(r.used)) status.used = r.used;
      status.spent += cost;
      return r.json;
    };
    const sports = (await call('/sports', {}, 0)) as any[];
    const activeKeys = new Set((Array.isArray(sports) ? sports : []).filter((s) => s?.active).map((s) => String(s.key)));
    const today = utcDay(now);
    if (st.day !== today || st.dayStartRemaining === undefined || (remaining !== undefined && remaining > st.dayStartRemaining)) {
      st.day = today;
      st.dayStartRemaining = remaining;
    }
    const budget = st.dayStartRemaining !== undefined ? Math.floor(st.dayStartRemaining / daysLeftInMonth(now)) : 16;
    const spentToday = () => (st.dayStartRemaining !== undefined && remaining !== undefined ? st.dayStartRemaining - remaining : status.spent);

    // standalone: fixtures from the free events list
    if (standalone) {
      for (const lg of LEAGUES) {
        if (!activeKeys.has(lg.oddsApiKey)) continue;
        const events = (await call(`/sports/${lg.oddsApiKey}/events`, { dateFormat: 'unix', commenceTimeTo: isoNoMs(now + 8 * D) }, 0)) as any[];
        const seen = new Set<string>();
        for (const ev of Array.isArray(events) ? events : []) {
          const kickoff = typeof ev.commence_time === 'number' ? ev.commence_time * 1000 : Date.parse(ev.commence_time);
          if (!isFinite(kickoff)) continue;
          const id = `oa:${ev.id}`;
          seen.add(id);
          const other = !fixtures.has(id) ? matchFixture(lg.code, kickoff, String(ev.home_team), String(ev.away_team)) : undefined;
          if (other && !other.id.startsWith('oa:')) {
            fixtures.set(other.id, { ...other, ref: { ...other.ref, oa: String(ev.id) } });
            continue;
          }
          const old = fixtures.get(id);
          if (old?.status === 'finished') continue;
          const moved = old && Math.abs(old.kickoff - kickoff) > 6 * H;
          fixtures.set(id, {
            ...(old ?? { selections: [] }),
            id,
            source: 'oddsapi',
            league: lg.code,
            kickoff,
            home: { id: ev.home_team, name: ev.home_team },
            away: { id: ev.away_team, name: ev.away_team },
            status: kickoff > now ? 'scheduled' : 'live',
            ...(moved ? { selections: [], ref: {} } : {}),
            updatedAt: now,
          });
        }
        for (const f of fixtures.values())
          if (f.league === lg.code && f.id.startsWith('oa:') && f.status === 'scheduled' && f.kickoff > now + H && f.kickoff < now + 7 * D && !seen.has(f.id))
            fixtures.set(f.id, { ...f, status: 'postponed', updatedAt: now });
        if (seen.size && !status.activeLeagues.includes(lg.code)) status.activeLeagues.push(lg.code);
      }
    }

    type Task = { kind: 'scores' | 'odds'; lg: (typeof LEAGUES)[number]; prio: number; soon: number };
    const tasks: Task[] = [];
    for (const lg of LEAGUES) {
      const mine = [...fixtures.values()].filter((f) => f.league === lg.code);
      if (standalone) {
        const pending = mine.filter((f) => (f.id.startsWith('oa:') || f.ref?.oa) && !(lg.code === 'EPL' && open?.fpl && f.ref?.fdH) && (f.status === 'scheduled' || f.status === 'live') && f.kickoff < now - 2.25 * H && f.kickoff > now - 3 * D + H);
        if (pending.length) {
          const playing = mine.some((f) => (f.status === 'scheduled' || f.status === 'live') && f.kickoff >= now - 2.25 * H && f.kickoff < now + 2 * H);
          const oldestOver = Math.min(...pending.map((f) => f.kickoff)) + 2.25 * H;
          const since = now - (st.scoresAt?.[lg.code] ?? 0);
          if (since > 2.5 * H && (!playing || now - oldestOver > 12 * H)) tasks.push({ kind: 'scores', lg, prio: 0, soon: oldestOver });
        }
      }
      if (!activeKeys.has(lg.oddsApiKey) || freeOdds.has(lg.code)) continue;
      const up = mine.filter((f) => f.status === 'scheduled' && f.kickoff > now && f.kickoff < now + 7 * D);
      if (!up.length) continue;
      const soon = Math.min(...up.map((f) => f.kickoff));
      const missing = up.some((f) => !f.selections.length && f.kickoff < now + 3 * D);
      const maxAge = soon - now < D ? 6 * H : soon - now < 3 * D ? 24 * H : 48 * H;
      if (now - (st.oddsAt[lg.code] ?? 0) > (missing ? Math.min(maxAge, 12 * H) : maxAge)) tasks.push({ kind: 'odds', lg, prio: soon - now < D ? 1 : 2, soon });
    }
    tasks.sort((a, b) => a.prio - b.prio || a.soon - b.soon);

    for (const t of tasks) {
      const left = remaining ?? Infinity;
      if (t.kind === 'scores') {
        if (left < 2) continue;
        const json = (await call(`/sports/${t.lg.oddsApiKey}/scores`, { daysFrom: 3, dateFormat: 'unix' }, 2)) as any[];
        let n = 0;
        for (const ev of Array.isArray(json) ? json : []) {
          const f = fixtures.get(`oa:${ev.id}`) ?? [...fixtures.values()].find((x) => x.ref?.oa === String(ev.id));
          if (!f) continue;
          const next = applyOaScore(f, ev, now);
          if (next.status === 'finished' && f.status !== 'finished') n++;
          fixtures.set(f.id, next);
        }
        (st.scoresAt ??= {})[t.lg.code] = now;
        log(`Results ${t.lg.name}: ${n} new`);
        continue;
      }
      if (spentToday() + ODDS_COST > budget || left - ODDS_COST < RESERVE) {
        log(`Odds ${t.lg.name}: skipped (daily credit share used)`);
        continue;
      }
      const json = (await call(
        `/sports/${t.lg.oddsApiKey}/odds`,
        { regions: 'eu', markets: 'h2h,totals', oddsFormat: 'decimal', dateFormat: 'unix', commenceTimeTo: isoNoMs(now + 8 * D) },
        ODDS_COST,
      )) as any[];
      let matched = 0;
      for (const ev of Array.isArray(json) ? json : []) {
        const p = parseOaEvent(ev, t.lg.code, now);
        if (!p.selections.length || !p.model || p.kickoff <= now) continue;
        const target = (standalone ? fixtures.get(p.id) : undefined) ?? matchFixture(t.lg.code, p.kickoff, p.home.name, p.away.name);
        if (!target || target.status === 'finished') continue;
        matched++;
        fixtures.set(target.id, { ...target, selections: p.selections, model: p.model, margin: p.margin, oddsUpdatedAt: now, ref: { ...target.ref, marketAt: now, marketSrc: 'oa' } });
      }
      st.oddsAt[t.lg.code] = now;
      log(`Odds ${t.lg.name}: ${matched} matches with bookmaker prices`);
    }
    status.remaining = remaining;
    sources.add('The Odds API');
  }

  function matchFixture(code: LeagueCode, kickoff: number, home: string, away: string): Fixture | undefined {
    let best: Fixture | undefined,
      bestScore = 0;
    for (const f of fixtures.values()) {
      if (f.league !== code || f.status !== 'scheduled' || Math.abs(f.kickoff - kickoff) > 3 * H) continue;
      const sh = nameSim(f.home.name, home),
        sa = nameSim(f.away.name, away);
      if (sh < 0.5 || sa < 0.5) continue;
      if (sh + sa > bestScore) {
        bestScore = sh + sa;
        best = f;
      }
    }
    return best;
  }

  // One match listed twice (two sources naming a team differently, e.g. "1. FC Köln" and "FC
  // Cologne"): both copies point at the same football-data teams. Keep one, with both links.
  {
    const seen = new Map<string, Fixture>();
    let merged = 0;
    for (const f of [...fixtures.values()].sort((a, b) => (a.source === 'ls' ? 1 : 0) - (b.source === 'ls' ? 1 : 0))) {
      if (f.status !== 'scheduled' || !f.ref?.fdH || !f.ref?.fdA) continue;
      const k = `${f.league}|${f.ref.fdH}|${f.ref.fdA}`;
      const keep = seen.get(k);
      if (!keep || Math.abs(keep.kickoff - f.kickoff) > 3 * H) {
        seen.set(k, f);
        continue;
      }
      const ref = { ...f.ref, ...keep.ref };
      const next = { ...keep, ref };
      fixtures.set(keep.id, next);
      seen.set(k, next);
      fixtures.delete(f.id);
      merged++;
    }
    if (merged) log(`${merged} matches listed twice, merged`);
  }

  // 5. Price upcoming matches
  const ratings = fitRatings(
    Object.values(st.matches).map((m) => ({ h: m.h, a: m.a, hg: m.hg, ag: m.ag, t: m.t })),
    now,
  );
  // the same from football-data.co.uk, for fixtures linked to it: goals blended with shots on
  // target (turned into goals at each league's rate) and expected goals where the files have them.
  // Tested on three past seasons, this predicts results clearly better than goals alone.
  const fdHist = Object.values(st.open?.fd ?? {}).filter((m) => now - m.t < FD_HISTORY_MS);
  const perShot = shotValue(fdHist);
  const fdRatings = fitRatings(
    fdHist.map((m) => ({ h: `fd:${m.h}`, a: `fd:${m.a}`, ...matchStrength(m, perShot), t: m.t, g: m.dv })),
    now,
    { halfLifeDays: 240, prior: 3, leaguePrior: true },
  );
  const fdStats = {
    matches: Object.fromEntries(fdHist.map((m, i) => [String(i), { lg: m.dv, t: m.t, h: `fd:${m.h}`, a: `fd:${m.a}`, hg: m.hg, ag: m.ag, st: { c: m.c, k: m.k, p: [] } } as HistMatch])),
  } as unknown as RobotState;
  // the same from LiveScore's year of results: covered leagues, other top divisions and the
  // European cups, which put teams from different countries on one scale (Champions League)
  const lsRows = Object.values(st.ls?.res ?? {})
    .filter((r) => now - r[0] < 365 * D)
    .map((r) => ({ h: `lst:${r[1]}`, a: `lst:${r[2]}`, hg: r[3], ag: r[4], t: r[0], g: r[5] && r[5] !== 'cup' ? r[5] : undefined }));
  const lsRatings = fitRatings(lsRows, now, { halfLifeDays: 240, prior: 5, leaguePrior: true });
  const lsLeague = latestLeague(lsRows);
  // each football-data team's current division (for cup matches)
  const fdDiv = latestLeague(fdHist.filter((m) => now - m.t < 400 * D).map((m) => ({ h: `fd:${m.h}`, a: `fd:${m.a}`, t: m.t, g: m.dv })));
  // national teams: the public list plus the newest results seen here (by day and teams)
  const natList = [...(st.nations?.res ?? [])];
  const natSeen = new Set(natList.map((r) => `${utcDay(r[0])}|${r[1]}|${r[2]}`));
  for (const f of fixtures.values()) {
    if (f.league !== 'INTL' || f.status !== 'finished' || !f.score) continue;
    const r: NationResult = [f.kickoff, nationKey(f.home.name), nationKey(f.away.name), f.score.home, f.score.away, 0];
    if (!natSeen.has(`${utcDay(r[0])}|${r[1]}|${r[2]}`)) natList.push(r);
  }
  const natRatings = fitRatings(nationRows(natList), now, { halfLifeDays: 900, prior: 4 });
  let priced = 0,
    withPlayers = 0;
  for (const f of fixtures.values()) {
    if (f.status !== 'scheduled' || f.kickoff <= now || f.kickoff > now + 8 * D) continue;
    const marketAt = BOOKMAKER_PRICES ? Number(f.ref?.marketAt ?? 0) : 0;
    let main: Selection[];
    let model = f.model;
    if (marketAt && now - marketAt < MARKET_ODDS_MAX_AGE && model) {
      main = f.selections.filter((s) => isScoreKey(s.key));
      // prices kept from an earlier run may predate some markets: add them from the model
      if (!main.some((s) => s.key.startsWith('DC:'))) main = [...main, ...extraSelections(scoreMatrix(model), Math.max(f.margin ?? MODEL_MARGIN, MODEL_MARGIN))];
    } else {
      const fdH = f.ref?.fdH,
        fdA = f.ref?.fdA;
      const lsXg = f.ref?.lsH && f.ref?.lsA ? expectedGoals(lsRatings, `lst:${f.ref.lsH}`, `lst:${f.ref.lsA}`, 5) : null;
      const fdXg = fdH && fdA && f.ref?.fdDiv ? expectedGoals(fdRatings, `fd:${fdH}`, `fd:${fdA}`) : null;
      // a league match: football-data.co.uk's ratings (goals and expected goals) and LiveScore's
      // when both exist; a cup match between leagues: LiveScore's (one scale for all leagues)
      const kind = LEAGUE[f.league].kind;
      const xg =
        kind === 'intl'
          ? ((x) => x && tameNations(x, natRatings.home))(expectedGoals(natRatings, `nat:${nationKey(f.home.name)}`, `nat:${nationKey(f.away.name)}`, 4))
          : kind === 'cup'
          ? ((f.ref?.lsH && f.ref?.lsA
              ? cupExpectedGoals(lsRatings, lsLeague, fdRatings, fdDiv, { ls: `lst:${f.ref.lsH}`, fd: fdH ? `fd:${fdH}` : undefined }, { ls: `lst:${f.ref.lsA}`, fd: fdA ? `fd:${fdA}` : undefined })
              : null) ?? expectedGoals(ratings, f.home.id, f.away.id))
          : fdXg && lsXg
            ? { lh: Math.sqrt(fdXg.lh * lsXg.lh), la: Math.sqrt(fdXg.la * lsXg.la) }
            : (fdXg ?? lsXg ?? expectedGoals(ratings, f.home.id, f.away.id));
      if (!xg) {
        // no ratings (e.g. fixtures from The Odds API): keep any bookmaker prices it has
        if (!marketAt) fixtures.set(f.id, { ...f, selections: [] });
        continue;
      }
      // never more goals than real matches have (a rating far off for one side, e.g. a mismatch)
      const cap = Math.min(1, MAX_GOALS_EXPECTED / (xg.lh + xg.la));
      model = { lh: r4(xg.lh * cap), la: r4(xg.la * cap), rho: RHO };
      main = modelSelections(model, MODEL_MARGIN);
    }
    const fdH = f.ref?.fdH ? String(f.ref.fdH) : undefined,
      fdA = f.ref?.fdA ? String(f.ref.fdA) : undefined;
    const fplTeams = f.league === 'EPL' && fdH && fdA ? open?.fpl?.teams : undefined;
    const fromFpl = !!fplTeams?.get(fdH!)?.length && !!fplTeams?.get(fdA!)?.length;
    // LiveScore team ids (its match history: players, corners, cards)
    const lsH = f.ref?.lsH ? `lst:${f.ref.lsH}` : undefined,
      lsA = f.ref?.lsA ? `lst:${f.ref.lsA}` : undefined;
    let players: Player[] = [];
    // LiveScore's players where they have assists for both teams (shots too, and goal times), else
    // Fantasy Premier League's
    const lsPlayers = lsH && lsA ? [teamPlayers(st, lsH, 'H', now, 4), teamPlayers(st, lsA, 'A', now, 4)] : [[], []];
    const lsFull = lsPlayers.every((l) => l.some((p) => p.assist !== undefined));
    if (fromFpl && !lsFull) players = [...fplTeams!.get(fdH!)!.map((p) => ({ ...p, team: 'H' as const })), ...fplTeams!.get(fdA!)!.map((p) => ({ ...p, team: 'A' as const }))];
    else {
      const own = [teamPlayers(st, f.home.id, 'H', now), teamPlayers(st, f.away.id, 'A', now)];
      const fromLs = lsPlayers;
      // both teams from one source, or none
      players = own[0].length && own[1].length ? [...own[0], ...own[1]] : fromLs[0].length && fromLs[1].length ? [...fromLs[0], ...fromLs[1]] : [];
    }
    players = balanceShares(players);
    let props = propModel(st, f.home.id, f.away.id, now);
    // corners and cards: football-data.co.uk's longer history where it also settles them, else
    // LiveScore's (which settles them for every league, the Champions League included)
    if (!props?.corners && !props?.cards && fdH && fdA && f.ref?.fdDiv) props = propModel(fdStats, `fd:${fdH}`, `fd:${fdA}`, now);
    if (!props?.corners && !props?.cards && lsH && lsA) props = propModel(st, lsH, lsA, now);
    const next: Fixture = { ...f, model, margin: f.margin ?? MODEL_MARGIN, players, props };
    // the free player data has no goal times, so no first-goalscorer market for those players
    const propSels = propSelections(next).filter((s) => !(fromFpl && !lsFull && s.key.startsWith('SC:FIRST:')));
    next.selections = [...main, ...propSels].map((s) => ({ ...s, fair: r4(s.fair) }));
    next.oddsUpdatedAt = marketAt && now - marketAt < MARKET_ODDS_MAX_AGE ? f.oddsUpdatedAt : now;
    fixtures.set(f.id, next);
    priced++;
    if (players.length) withPlayers++;
  }
  log(`Priced ${priced} upcoming matches (${withPlayers} with goalscorer markets)`);

  // 5b. League tables and head-to-head from the free results data
  const tables: Partial<Record<LeagueCode, TableRow[]>> = {};
  if (st.open) {
    for (const lg of LEAGUES) {
      const dv = divOf(lg.code);
      if (!dv) continue;
      const y = new Date(now).getUTCFullYear();
      const start = lg.season === 'calendar' ? Date.UTC(y, 0, 1) : Date.UTC(new Date(now).getUTCMonth() >= 6 ? y : y - 1, 6, 1);
      const games = fdHist.filter((m) => m.dv === dv && m.t >= start && m.t <= now).sort((a, b) => a.t - b.t);
      if (games.length < 10) continue;
      tables[lg.code] = leagueTable(games);
    }
    const meetings = new Map<string, FdMatch[]>();
    for (const m of fdHist) {
      const k = [m.h, m.a].sort().join('|');
      if (!meetings.has(k)) meetings.set(k, []);
      meetings.get(k)!.push(m);
    }
    for (const f of fixtures.values()) {
      if (f.status !== 'scheduled' || !f.ref?.fdH || !f.ref?.fdA) continue;
      const list = (meetings.get([String(f.ref.fdH), String(f.ref.fdA)].sort().join('|')) ?? []).sort((a, b) => b.t - a.t).slice(0, 6);
      if (list.length) fixtures.set(f.id, { ...f, h2h: list.map((m) => ({ date: m.t, home: displayName(m.h), away: displayName(m.a), hg: m.hg, ag: m.ag })) });
    }
  }

  // 6. Anything that has kicked off is closed for predictions
  for (const f of fixtures.values()) if (f.status === 'scheduled' && f.kickoff <= now) fixtures.set(f.id, { ...f, status: 'live', updatedAt: now });

  // 7. The daily challenge: chosen once a day, then fixed so everyone gets the same five
  st.challenges = { ...(st.challenges ?? {}) };
  const cday = challengeDay(now);
  if (!st.challenges[cday]) {
    const ids = pickChallenge([...fixtures.values()], now);
    if (ids) {
      st.challenges[cday] = ids;
      log(`Daily challenge ${cday}: ${ids.map((id) => fixtures.get(id)!.home.name).join(', ')}`);
    }
  }
  const challenges: Challenges = {};
  for (const [d, ids] of Object.entries(st.challenges)) {
    if (Date.parse(d) < now - 30 * D) delete st.challenges[d];
    else if (Date.parse(d) > now - 14 * D) challenges[d] = ids;
  }

  // 8. Checks on the prices (src/robot/sanity.ts)
  status.problems = oddsProblems(fixtures.values(), now).slice(0, 30);
  if (status.problems.length) log(`Odds check: ${status.problems.length} problems, e.g. ${status.problems.slice(0, 3).join('; ')}`);

  // 9. How the odds did
  st.track = trackResults(st.track ?? {}, fixtures.values(), now);
  status.accuracy = accuracyOf(st.track);

  status.feedOk = espnOk > 0;
  status.sources = [...sources];
  if (espnOk === 0 && espnFail > 0) {
    status.feedError = 'The match feed refused or could not be reached.';
    const openOk = sources.has('football-data.co.uk') || sources.has('Fantasy Premier League');
    if (!openOk && (!key || status.oddsError)) status.error = key ? `No match source worked. ${status.oddsError}` : 'No match source could be reached.';
  }
  if (!status.error) status.okAt = now;
  const data: LiveData = {
    version: DATA_VERSION,
    generatedAt: now,
    fixtures: [...fixtures.values()].sort((a, b) => a.kickoff - b.kickoff),
    status,
    ...(Object.keys(tables).length ? { tables } : {}),
    ...(Object.keys(challenges).length ? { challenges } : {}),
  };
  return { data, state: st };
}
