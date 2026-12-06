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
import { modelSelections } from '../core/markets';
import { propSelections } from '../core/props';
import type { Fixture, LeagueCode, Player, Selection } from '../core/types';
import { applyOaScore, parseOaEvent } from '../data/oddsParse';
import { nameSim, parseEvent, parseSummary, type EspnEvent } from './espn';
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
  remaining?: number;
  used?: number;
  spent: number;
  activeLeagues: LeagueCode[];
  log: string[];
}

export interface LiveData {
  version: number;
  generatedAt: number;
  fixtures: Fixture[];
  status: RobotStatus;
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

  // 4. Bookmaker prices (optional key). If the match feed is unavailable, The Odds API also
  //    supplies the fixtures and results ("standalone"), so live mode keeps working.
  const standalone = espnOk === 0;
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
    if (!usable) {
      fixtures.set(target.id, { ...target, ref: { ...target.ref, twin: m.id } });
      continue;
    }
    const main = m.selections.filter((x) => /^(1X2|OU|AH|BTTS):/.test(x.key));
    fixtures.set(target.id, { ...target, selections: main, model: m.model, margin: m.margin, oddsUpdatedAt: at, ref: { ...target.ref, marketAt: at, twin: m.id } });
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
        const pending = mine.filter((f) => f.id.startsWith('oa:') && (f.status === 'scheduled' || f.status === 'live') && f.kickoff < now - 2.25 * H && f.kickoff > now - 3 * D + H);
        if (pending.length) {
          const playing = mine.some((f) => (f.status === 'scheduled' || f.status === 'live') && f.kickoff >= now - 2.25 * H && f.kickoff < now + 2 * H);
          const oldestOver = Math.min(...pending.map((f) => f.kickoff)) + 2.25 * H;
          const since = now - (st.scoresAt?.[lg.code] ?? 0);
          if (since > 2.5 * H && (!playing || now - oldestOver > 12 * H)) tasks.push({ kind: 'scores', lg, prio: 0, soon: oldestOver });
        }
      }
      if (!activeKeys.has(lg.oddsApiKey)) continue;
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
          const f = fixtures.get(`oa:${ev.id}`);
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
        const target = standalone ? fixtures.get(p.id) : matchFixture(t.lg.code, p.kickoff, p.home.name, p.away.name);
        if (!target || target.status === 'finished') continue;
        matched++;
        fixtures.set(target.id, { ...target, selections: p.selections, model: p.model, margin: p.margin, oddsUpdatedAt: now, ref: { ...target.ref, marketAt: now } });
      }
      st.oddsAt[t.lg.code] = now;
      log(`Odds ${t.lg.name}: ${matched} matches with bookmaker prices`);
    }
    status.remaining = remaining;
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
  let priced = 0,
    withPlayers = 0;
  for (const f of fixtures.values()) {
    if (f.status !== 'scheduled' || f.kickoff <= now || f.kickoff > now + 8 * D) continue;
    const marketAt = Number(f.ref?.marketAt ?? 0);
    let main: Selection[];
    let model = f.model;
    if (marketAt && now - marketAt < MARKET_ODDS_MAX_AGE && model) {
      main = f.selections.filter((s) => /^(1X2|OU|AH|BTTS):/.test(s.key));
    } else {
      const xg = expectedGoals(ratings, f.home.id, f.away.id);
      if (!xg) {
        // no ratings (e.g. fixtures from The Odds API): keep any bookmaker prices it has
        if (!marketAt) fixtures.set(f.id, { ...f, selections: [] });
        continue;
      }
      model = { lh: r4(xg.lh), la: r4(xg.la), rho: -0.05 };
      main = modelSelections(model, MODEL_MARGIN);
    }
    const players = [...teamPlayers(st, f.home.id, 'H', now), ...teamPlayers(st, f.away.id, 'A', now)];
    const next: Fixture = { ...f, model, margin: f.margin ?? MODEL_MARGIN, players, props: propModel(st, f.home.id, f.away.id, now) };
    next.selections = [...main, ...propSelections(next)].map((s) => ({ ...s, fair: r4(s.fair) }));
    next.oddsUpdatedAt = marketAt && now - marketAt < MARKET_ODDS_MAX_AGE ? f.oddsUpdatedAt : now;
    fixtures.set(f.id, next);
    priced++;
    if (players.length) withPlayers++;
  }
  log(`Priced ${priced} upcoming matches (${withPlayers} with goalscorer markets)`);

  // 6. Anything that has kicked off is closed for predictions
  for (const f of fixtures.values()) if (f.status === 'scheduled' && f.kickoff <= now) fixtures.set(f.id, { ...f, status: 'live', updatedAt: now });

  status.feedOk = espnOk > 0;
  if (espnOk === 0 && espnFail > 0) {
    status.feedError = 'The match feed refused or could not be reached, so goalscorer, corner and card markets are not available.';
    if (!key || status.oddsError) status.error = key ? `No match source worked. ${status.oddsError}` : 'The match feed could not be reached, and no ODDS_API_KEY is set as a fallback.';
  }
  if (!status.error) status.okAt = now;
  const data: LiveData = {
    version: DATA_VERSION,
    generatedAt: now,
    fixtures: [...fixtures.values()].sort((a, b) => a.kickoff - b.kickoff),
    status,
  };
  return { data, state: st };
}
