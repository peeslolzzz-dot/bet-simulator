// The data robot. It runs on GitHub's servers every few hours (see .github/workflows/deploy.yml)
// and publishes data/live.json next to the app. The app reads that file, so nothing has to be
// set up in the browser.
//
// Sources
//  - ESPN's public match feed (no key): fixtures, results, goalscorers, corners, cards and who
//    played, for the six leagues, plus results from a few other leagues to rate Champions League
//    opponents.
//  - The Odds API (optional, free key as a GitHub secret): real bookmaker prices for match result
//    and total goals. Without it, those are priced from team ratings.
// Goalscorer, corner and card markets are always priced by the app's own models (props.ts).
import { LEAGUES, RATING_ONLY_ESPN } from '../core/leagues';
import { extraSelections, isScoreKey, modelSelections } from '../core/markets';
import { scoreMatrix } from '../core/model';
import { propSelections } from '../core/props';
import type { Fixture, LeagueCode, Player, Selection } from '../core/types';
import { applyOaScore, parseOaEvent } from '../data/oddsParse';
import { nameSim, parseEvent, parseSummary, type EspnEvent } from './espn';
import { divOf, displayName, fdMatchId, fdTeam, FD_DIVS, loadOpenData, type FdMatch, type HttpGet, type OpenData, type OpenState } from './open';
import { expectedGoals, fitRatings } from './ratings';

export const DATA_VERSION = 2;
const H = 3600_000;
const D = 24 * H;
/** Fixtures are kept this long after kick-off, so results reach the app even after a break. */
const KEEP_MS = 21 * D;
const HISTORY_MS = 330 * D;
/** Margin on match odds priced from ratings (no bookmaker prices). */
const MODEL_MARGIN = 0.06;
/** Bookmaker prices are used for this long after they were fetched. */
const MARKET_ODDS_MAX_AGE = 3 * D;
const SUMMARIES_PER_RUN = 120;
const HISTORY_CHUNKS_PER_RUN = 3;
const ODDS_COST = 2;
const RESERVE = 12;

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
    p: [string, 0 | 1, number][]; // players who played: id, 0 = home / 1 = away, goals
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
  /** Which way of asking the feed for a date range works (index into SB_MODES). */
  sbMode?: number;
  /** Data from the free open sources (football-data.co.uk). */
  open?: OpenState;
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

/** Players likely to play, with their share of the team's goals when they play. */
export function teamPlayers(st: RobotState, team: string, side: 'H' | 'A', now: number): Player[] {
  const ms = teamMatches(st, team, now).filter((m) => m.st?.p.length);
  if (!ms.length) return [];
  const recent = new Set<string>();
  for (const m of ms.slice(0, 3)) for (const [id, s] of m.st!.p) if ((s === 0 ? m.h : m.a) === team) recent.add(id);
  const agg = new Map<string, { g: number; G: number }>();
  for (const m of ms) {
    const teamGoals = m.h === team ? m.hg : m.ag;
    for (const [id, s, g] of m.st!.p) {
      if ((s === 0 ? m.h : m.a) !== team) continue;
      const a = agg.get(id) ?? { g: 0, G: 0 };
      a.g += g;
      a.G += teamGoals;
      agg.set(id, a);
    }
  }
  return [...agg.entries()]
    .filter(([id]) => recent.has(id) && st.names[id])
    .map(([id, a]) => ({ id, name: st.names[id], team: side, share: r4((a.g + 0.2) / (a.G + 4)) }))
    .filter((p) => p.share >= 0.03)
    .sort((x, y) => y.share - x.share)
    .slice(0, 10);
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
  if (key) {
    try {
      await oddsApi();
    } catch (e: any) {
      status.oddsError = e?.message ?? String(e);
      log(`Odds: ${status.oddsError}`);
    }
  } else log('No ODDS_API_KEY: match odds are calculated from team ratings.');

  // fixtures published by another robot run (used when this runs in the browser): link the same
  // match from both sources, and use its bookmaker prices when they are newer
  for (const m of opts.marketFixtures ?? []) {
    if (m.status !== 'scheduled') continue;
    const target = matchFixture(m.league, m.kickoff, m.home.name, m.away.name);
    if (!target) continue;
    const at = Number(m.ref?.marketAt ?? m.oddsUpdatedAt ?? 0);
    const usable = m.selections.some((x) => x.src === 'market') && !!m.model && now - at <= MARKET_ODDS_MAX_AGE && Number(target.ref?.marketAt ?? 0) < at;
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
      if (f.status !== 'scheduled' || !u.priced.selections.length || !u.priced.model) continue;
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

  // 5. Price upcoming matches
  const ratings = fitRatings(
    Object.values(st.matches).map((m) => ({ h: m.h, a: m.a, hg: m.hg, ag: m.ag, t: m.t })),
    now,
  );
  // the same from football-data.co.uk (goals blended with expected goals), for fixtures linked to it
  const fdHist = Object.values(st.open?.fd ?? {}).filter((m) => now - m.t < HISTORY_MS);
  const fdRatings = fitRatings(
    fdHist.map((m) => ({
      h: `fd:${m.h}`,
      a: `fd:${m.a}`,
      hg: m.hx !== undefined ? 0.5 * m.hg + 0.5 * m.hx : m.hg,
      ag: m.ax !== undefined ? 0.5 * m.ag + 0.5 * m.ax : m.ag,
      t: m.t,
    })),
    now,
  );
  const fdStats = {
    matches: Object.fromEntries(fdHist.map((m, i) => [String(i), { lg: m.dv, t: m.t, h: `fd:${m.h}`, a: `fd:${m.a}`, hg: m.hg, ag: m.ag, st: { c: m.c, k: m.k, p: [] } } as HistMatch])),
  } as unknown as RobotState;
  let priced = 0,
    withPlayers = 0;
  for (const f of fixtures.values()) {
    if (f.status !== 'scheduled' || f.kickoff <= now || f.kickoff > now + 8 * D) continue;
    const marketAt = Number(f.ref?.marketAt ?? 0);
    let main: Selection[];
    let model = f.model;
    if (marketAt && now - marketAt < MARKET_ODDS_MAX_AGE && model) {
      main = f.selections.filter((s) => isScoreKey(s.key));
      // prices kept from an earlier run may predate some markets: add them from the model
      if (!main.some((s) => s.key.startsWith('DC:'))) main = [...main, ...extraSelections(scoreMatrix(model), Math.max(f.margin ?? MODEL_MARGIN, MODEL_MARGIN))];
    } else {
      const fdH = f.ref?.fdH,
        fdA = f.ref?.fdA;
      const xg = (fdH && fdA && f.ref?.fdDiv ? expectedGoals(fdRatings, `fd:${fdH}`, `fd:${fdA}`) : null) ?? expectedGoals(ratings, f.home.id, f.away.id);
      if (!xg) {
        // no ratings (e.g. fixtures from The Odds API): keep any bookmaker prices it has
        if (!marketAt) fixtures.set(f.id, { ...f, selections: [] });
        continue;
      }
      model = { lh: r4(xg.lh), la: r4(xg.la), rho: -0.05 };
      main = modelSelections(model, MODEL_MARGIN);
    }
    const fdH = f.ref?.fdH ? String(f.ref.fdH) : undefined,
      fdA = f.ref?.fdA ? String(f.ref.fdA) : undefined;
    const fplTeams = f.league === 'EPL' && fdH && fdA ? open?.fpl?.teams : undefined;
    const fromFpl = !!fplTeams?.get(fdH!)?.length && !!fplTeams?.get(fdA!)?.length;
    const players: Player[] = fromFpl
      ? [...fplTeams!.get(fdH!)!.map((p) => ({ ...p, team: 'H' as const })), ...fplTeams!.get(fdA!)!.map((p) => ({ ...p, team: 'A' as const }))]
      : [...teamPlayers(st, f.home.id, 'H', now), ...teamPlayers(st, f.away.id, 'A', now)];
    let props = propModel(st, f.home.id, f.away.id, now);
    // from the free results data only where it can also settle them (not the Champions League)
    if (!props?.corners && !props?.cards && fdH && fdA && f.ref?.fdDiv) props = propModel(fdStats, `fd:${fdH}`, `fd:${fdA}`, now);
    const next: Fixture = { ...f, model, margin: f.margin ?? MODEL_MARGIN, players, props };
    // the free player data has no goal times, so no first-goalscorer market for those players
    const propSels = propSelections(next).filter((s) => !(fromFpl && s.key.startsWith('SC:FIRST:')));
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
  };
  return { data, state: st };
}
