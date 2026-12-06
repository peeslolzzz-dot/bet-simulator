// The data robot. It runs on GitHub's servers every few hours (see .github/workflows/deploy.yml),
// fetches fixtures, odds and results from The Odds API and publishes them as data/live.json next
// to the app. The app reads that file, so no API key is needed in the browser.
//
// Budget (free plan: 500 credits per month):
//  - the list of leagues and the list of upcoming matches are free;
//  - odds cost 2 credits per league (match result + totals, one region);
//  - results cost 2 credits per league (the last 3 days).
// Results always come first. Odds are refreshed more often close to kick-off, but only within
// an even daily share of the credits left this month.
import { LEAGUES } from '../core/leagues';
import type { Fixture, LeagueCode } from '../core/types';
import { applyOaScore, parseOaEvent } from '../data/oddsParse';

export const DATA_VERSION = 1;
const H = 3600_000;
const D = 24 * H;
/** Results are looked up once a match should be over. */
const MATCH_OVER = 2.25 * H;
/** Fixtures are kept this long after kick-off, so results reach the app even after a break. */
const KEEP_MS = 21 * D;
const ODDS_COST = 2;
const SCORES_COST = 2;
/** Credits kept back for results when odds would use up the month. */
const RESERVE = 12;

export interface RobotState {
  day: string;
  dayStartRemaining?: number;
  oddsAt: Partial<Record<LeagueCode, number>>;
  scoresAt: Partial<Record<LeagueCode, number>>;
}

export interface RobotStatus {
  ranAt: number;
  okAt?: number;
  error?: string;
  noKey?: boolean;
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
  state: RobotState;
}

export interface ApiResponse {
  json: any;
  remaining?: number;
  used?: number;
}
/** Sends one request to The Odds API (path below /v4). Throws on HTTP errors. */
export type ApiGet = (path: string, params: Record<string, string | number>) => Promise<ApiResponse>;

const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);
/** The Odds API wants ISO times without milliseconds. */
const isoNoMs = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
const daysLeftInMonth = (t: number) => {
  const d = new Date(t);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  return last - d.getUTCDate() + 1;
};
const kickoffOf = (ev: any) => (typeof ev.commence_time === 'number' ? ev.commence_time * 1000 : Date.parse(ev.commence_time));

export function emptyData(now: number): LiveData {
  return {
    version: DATA_VERSION,
    generatedAt: now,
    fixtures: [],
    status: { ranAt: now, spent: 0, activeLeagues: [], log: [] },
    state: { day: utcDay(now), oddsAt: {}, scoresAt: {} },
  };
}

export async function runRobot(opts: { key?: string; prev: LiveData | null; now: number; get: ApiGet }): Promise<LiveData> {
  const { key, now, get } = opts;
  const prev = opts.prev && opts.prev.version === DATA_VERSION ? opts.prev : null;
  const fixtures = new Map<string, Fixture>();
  for (const f of prev?.fixtures ?? []) if (f.kickoff > now - KEEP_MS) fixtures.set(f.id, f);
  const state: RobotState = prev?.state ? { ...prev.state, oddsAt: { ...prev.state.oddsAt }, scoresAt: { ...prev.state.scoresAt } } : emptyData(now).state;
  const status: RobotStatus = { ranAt: now, okAt: prev?.status.okAt, spent: 0, activeLeagues: prev?.status.activeLeagues ?? [], log: [] };
  const log = (m: string) => status.log.push(m);
  const out = (): LiveData => ({
    version: DATA_VERSION,
    generatedAt: now,
    fixtures: [...fixtures.values()].sort((a, b) => a.kickoff - b.kickoff),
    status,
    state,
  });

  if (!key) {
    status.noKey = true;
    status.error = 'No ODDS_API_KEY secret is set in the GitHub repository.';
    log(status.error);
    return out();
  }

  let remaining: number | undefined;
  const call = async (path: string, params: Record<string, string | number>, cost: number) => {
    const r = await get(path, params);
    if (r.remaining !== undefined && isFinite(r.remaining)) remaining = r.remaining;
    if (r.used !== undefined && isFinite(r.used)) status.used = r.used;
    status.spent += cost;
    return r.json;
  };

  try {
    // 1. Which leagues are in season (free)
    const sports = (await call('/sports', {}, 0)) as any[];
    const activeKeys = new Set((Array.isArray(sports) ? sports : []).filter((s) => s?.active).map((s) => String(s.key)));
    const active = LEAGUES.filter((l) => activeKeys.has(l.oddsApiKey)).map((l) => l.code);
    status.activeLeagues = active;
    log(`In season: ${active.join(', ') || 'none'}`);

    // 2. Daily share of the credits left this month
    const today = utcDay(now);
    if (state.day !== today || state.dayStartRemaining === undefined || (remaining !== undefined && remaining > state.dayStartRemaining)) {
      state.day = today;
      state.dayStartRemaining = remaining;
    }
    const budget = state.dayStartRemaining !== undefined ? Math.floor(state.dayStartRemaining / daysLeftInMonth(now)) : 16;
    const spentToday = () => (state.dayStartRemaining !== undefined && remaining !== undefined ? state.dayStartRemaining - remaining : status.spent);
    log(`Credits left: ${remaining ?? '?'}, today's share: ${budget}`);

    // 3. Upcoming matches for every league in season (free)
    for (const lg of active) {
      const sportKey = LEAGUES.find((l) => l.code === lg)!.oddsApiKey;
      const events = (await call(`/sports/${sportKey}/events`, { dateFormat: 'unix', commenceTimeTo: isoNoMs(now + 8 * D) }, 0)) as any[];
      const seen = new Set<string>();
      for (const ev of Array.isArray(events) ? events : []) {
        const id = `oa:${ev.id}`;
        const kickoff = kickoffOf(ev);
        if (!isFinite(kickoff)) continue;
        seen.add(id);
        const old = fixtures.get(id);
        const base: Fixture = old ?? {
          id,
          source: 'oddsapi',
          league: lg,
          kickoff,
          home: { id: ev.home_team, name: ev.home_team },
          away: { id: ev.away_team, name: ev.away_team },
          status: 'scheduled',
          selections: [],
          updatedAt: now,
        };
        if (base.status === 'finished') continue;
        const moved = old && old.kickoff !== kickoff;
        fixtures.set(id, {
          ...base,
          kickoff,
          status: kickoff > now ? 'scheduled' : 'live',
          // a moved match keeps no stale prices
          ...(moved && kickoff - old.kickoff > 6 * H ? { selections: [], oddsUpdatedAt: undefined } : {}),
          updatedAt: now,
        });
      }
      // matches that vanished from the upcoming list before kick-off are treated as postponed
      for (const f of fixtures.values())
        if (f.league === lg && f.status === 'scheduled' && f.kickoff > now + H && f.kickoff < now + 7 * D && !seen.has(f.id))
          fixtures.set(f.id, { ...f, status: 'postponed', updatedAt: now });
    }

    // 4. Plan paid work
    type Task = { kind: 'scores' | 'odds'; league: LeagueCode; prio: number; soon: number };
    const tasks: Task[] = [];
    for (const lg of LEAGUES.map((l) => l.code)) {
      const mine = [...fixtures.values()].filter((f) => f.league === lg);
      const pending = mine.filter((f) => (f.status === 'scheduled' || f.status === 'live') && f.kickoff < now - MATCH_OVER && f.kickoff > now - 3 * D + H);
      if (pending.length) {
        const playing = mine.some((f) => (f.status === 'scheduled' || f.status === 'live') && f.kickoff >= now - MATCH_OVER && f.kickoff < now + 2 * H);
        const oldestOver = Math.min(...pending.map((f) => f.kickoff)) + MATCH_OVER;
        const since = now - (state.scoresAt[lg] ?? 0);
        // wait until the day's matches are over, unless a result has been waiting for 12 hours
        if (since > 2.5 * H && (!playing || now - oldestOver > 12 * H)) tasks.push({ kind: 'scores', league: lg, prio: 0, soon: oldestOver });
      }
      if (!active.includes(lg)) continue;
      const upcoming = mine.filter((f) => f.status === 'scheduled' && f.kickoff > now && f.kickoff < now + 7 * D);
      if (!upcoming.length) continue;
      const soon = Math.min(...upcoming.map((f) => f.kickoff));
      const missing = upcoming.some((f) => !f.selections.length && f.kickoff < now + 3 * D);
      const maxAge = soon - now < D ? 6 * H : soon - now < 3 * D ? 24 * H : 48 * H;
      if (now - (state.oddsAt[lg] ?? 0) > (missing ? Math.min(maxAge, 12 * H) : maxAge)) tasks.push({ kind: 'odds', league: lg, prio: soon - now < D ? 1 : 2, soon });
    }
    tasks.sort((a, b) => a.prio - b.prio || a.soon - b.soon);

    // 5. Do the paid work within budget
    for (const t of tasks) {
      const sportKey = LEAGUES.find((l) => l.code === t.league)!.oddsApiKey;
      const left = remaining ?? Infinity;
      if (t.kind === 'scores') {
        if (left < SCORES_COST) {
          log(`Skipped results for ${t.league}: no credits left`);
          continue;
        }
        const json = (await call(`/sports/${sportKey}/scores`, { daysFrom: 3, dateFormat: 'unix' }, SCORES_COST)) as any[];
        let n = 0;
        for (const ev of Array.isArray(json) ? json : []) {
          const f = fixtures.get(`oa:${ev.id}`);
          if (!f) continue;
          const next = applyOaScore(f, ev, now);
          if (next.status === 'finished' && f.status !== 'finished') n++;
          fixtures.set(f.id, next);
        }
        state.scoresAt[t.league] = now;
        log(`Results ${t.league}: ${n} new`);
      } else {
        if (spentToday() + ODDS_COST > budget || left - ODDS_COST < RESERVE) {
          log(`Skipped odds for ${t.league}: daily credit share used`);
          continue;
        }
        const json = (await call(
          `/sports/${sportKey}/odds`,
          { regions: 'eu', markets: 'h2h,totals', oddsFormat: 'decimal', dateFormat: 'unix', commenceTimeTo: isoNoMs(now + 8 * D) },
          ODDS_COST,
        )) as any[];
        let n = 0;
        for (const ev of Array.isArray(json) ? json : []) {
          const parsed = parseOaEvent(ev, t.league, now);
          if (!isFinite(parsed.kickoff) || parsed.kickoff <= now) continue;
          const old = fixtures.get(parsed.id);
          if (old?.status === 'finished') continue;
          if (parsed.selections.length) n++;
          fixtures.set(
            parsed.id,
            old
              ? {
                  ...old,
                  kickoff: parsed.kickoff,
                  status: 'scheduled',
                  selections: parsed.selections.length ? parsed.selections : old.selections,
                  model: parsed.model ?? old.model,
                  margin: parsed.margin ?? old.margin,
                  oddsUpdatedAt: parsed.selections.length ? now : old.oddsUpdatedAt,
                  updatedAt: now,
                }
              : parsed,
          );
        }
        state.oddsAt[t.league] = now;
        log(`Odds ${t.league}: ${n} matches priced`);
      }
    }

    // 6. Anything that has kicked off is no longer open for predictions
    for (const f of fixtures.values()) if (f.status === 'scheduled' && f.kickoff <= now) fixtures.set(f.id, { ...f, status: 'live', updatedAt: now });

    status.okAt = now;
    status.error = undefined;
  } catch (e: any) {
    status.error = e?.message ?? String(e);
    log(`Error: ${status.error}`);
  }
  status.remaining = remaining;
  return out();
}
