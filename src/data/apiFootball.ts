// API-Football (api-sports.io) client: fixtures, pre-match odds, results, standings, head-to-head.
// Docs: https://www.api-football.com/documentation-v3
import { LEAGUES, LEAGUE, seasonYear } from '../core/leagues';
import { keyOU } from '../core/markets';
import { addDays, dayKey } from '../core/time';
import type { Fixture, FixtureStatus, LeagueCode } from '../core/types';
import { addRaw, buildSelections, pairAsian, type RawOdds } from './consensus';
import { db, kvGet, kvSet } from './db';
import { ApiError, fetchJson, recordUsage } from './http';

export const AF_DEFAULT_BASE = 'https://v3.football.api-sports.io';

export interface AfConfig {
  key: string;
  base: string;
}

async function afGet(cfg: AfConfig, path: string, params: Record<string, string | number>): Promise<any> {
  if (!cfg.key) throw new ApiError('auth', 'No API-Football key set. Add it in Settings → Data source.');
  const url = new URL((cfg.base || AF_DEFAULT_BASE).replace(/\/$/, '') + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const { json, res } = await fetchJson(url.toString(), { headers: { 'x-apisports-key': cfg.key } });
  const rem = Number(res.headers.get('x-ratelimit-requests-remaining'));
  const lim = Number(res.headers.get('x-ratelimit-requests-limit'));
  await recordUsage('af', isFinite(rem) && res.headers.has('x-ratelimit-requests-remaining') ? rem : undefined, isFinite(lim) && lim > 0 ? lim : undefined);
  const errs = json?.errors;
  const errList: string[] = Array.isArray(errs) ? errs.map(String) : errs && typeof errs === 'object' ? Object.values(errs).map(String) : [];
  if (errList.length) {
    const msg = errList.join(' ');
    const lower = msg.toLowerCase();
    const kind = lower.includes('plan') || lower.includes('season') ? 'plan' : lower.includes('token') || lower.includes('key') ? 'auth' : lower.includes('limit') || lower.includes('request') ? 'quota' : 'other';
    throw new ApiError(kind, msg);
  }
  return json;
}

const STATUS: Record<string, FixtureStatus> = {
  TBD: 'scheduled', NS: 'scheduled',
  '1H': 'live', HT: 'live', '2H': 'live', ET: 'live', BT: 'live', P: 'live', SUSP: 'live', INT: 'live', LIVE: 'live',
  FT: 'finished', AET: 'finished', PEN: 'finished',
  PST: 'postponed', CANC: 'cancelled', ABD: 'abandoned', AWD: 'awarded', WO: 'awarded',
};

const byAfId = new Map(LEAGUES.map((l) => [l.apiFootballId, l.code]));

export function parseAfFixture(item: any, now: number): Fixture | null {
  const code = byAfId.get(item?.league?.id);
  if (!code || !item?.fixture?.id) return null;
  const status = STATUS[item.fixture.status?.short] ?? 'scheduled';
  const ft = item.score?.fulltime;
  const goals = item.goals;
  let score: Fixture['score'];
  if (status === 'finished') {
    // `score.fulltime` is the regular-time score; `goals` can include extra time.
    if (ft && ft.home != null && ft.away != null) score = { home: ft.home, away: ft.away };
    else if (goals && goals.home != null && goals.away != null) score = { home: goals.home, away: goals.away };
  }
  return {
    id: `af:${item.fixture.id}`,
    source: 'apifootball',
    league: code,
    kickoff: (item.fixture.timestamp ?? Date.parse(item.fixture.date) / 1000) * 1000,
    home: { id: String(item.teams?.home?.id ?? ''), name: item.teams?.home?.name ?? 'Home' },
    away: { id: String(item.teams?.away?.id ?? ''), name: item.teams?.away?.name ?? 'Away' },
    status: status === 'finished' && !score ? 'live' : status,
    score,
    selections: [],
    updatedAt: now,
    round: item.league?.round,
    ref: { afId: item.fixture.id, season: item.league?.season },
  };
}

/** Parse one bookmaker's bets into raw selection prices. */
export function parseAfBets(bets: any[], raw: RawOdds) {
  for (const bet of bets ?? []) {
    const name = String(bet?.name ?? '').trim().toLowerCase();
    const values: any[] = bet?.values ?? [];
    if (name === 'match winner' || (bet?.id === 1 && !name)) {
      for (const v of values) {
        const k = v.value === 'Home' ? '1X2:H' : v.value === 'Draw' ? '1X2:D' : v.value === 'Away' ? '1X2:A' : null;
        if (k) addRaw(raw, k, Number(v.odd));
      }
    } else if (name === 'goals over/under' || (bet?.id === 5 && !name)) {
      for (const v of values) {
        const m = /^(over|under)\s+([0-9.]+)$/i.exec(String(v.value).trim());
        if (m) addRaw(raw, keyOU(Number(m[2]), m[1].toLowerCase() === 'over' ? 'O' : 'U'), Number(v.odd));
      }
    } else if (name === 'both teams score' || name === 'both teams to score' || (bet?.id === 8 && !name)) {
      for (const v of values) {
        const k = /^yes$/i.test(v.value) ? 'BTTS:Y' : /^no$/i.test(v.value) ? 'BTTS:N' : null;
        if (k) addRaw(raw, k, Number(v.odd));
      }
    } else if (name === 'asian handicap' || (bet?.id === 4 && !name)) {
      const home: { line: number; odds: number }[] = [];
      const away: { line: number; odds: number }[] = [];
      for (const v of values) {
        const m = /^(home|away)\s*([+-]?\s*[0-9.]+)$/i.exec(String(v.value).trim());
        if (!m) continue;
        const line = Number(m[2].replace(/\s/g, ''));
        if (!isFinite(line) || Math.abs(line * 4 - Math.round(line * 4)) > 1e-9) continue;
        (m[1].toLowerCase() === 'home' ? home : away).push({ line, odds: Number(v.odd) });
      }
      for (const [k, o] of pairAsian(home, away)) addRaw(raw, k, o);
    }
  }
}

async function currentSeason(cfg: AfConfig, league: LeagueCode, now: number): Promise<number> {
  const ck = `af:season:${league}`;
  const cached = await kvGet<{ year: number; at: number }>(ck);
  if (cached && now - cached.at < 5 * 86_400_000) return cached.year;
  const json = await afGet(cfg, '/leagues', { id: LEAGUE[league].apiFootballId, current: 'true' });
  const seasons: any[] = json?.response?.[0]?.seasons ?? [];
  const cur = seasons.find((s) => s.current) ?? seasons[seasons.length - 1];
  const year = Number(cur?.year) || seasonYear(league, now);
  await kvSet(ck, { year, at: now });
  return year;
}

async function upsertFixtures(list: Fixture[]) {
  await db.transaction('rw', db.fixtures, async () => {
    for (const f of list) {
      const old = await db.fixtures.get(f.id);
      if (old) {
        await db.fixtures.put({
          ...old,
          ...f,
          selections: f.selections.length ? f.selections : old.selections,
          model: f.model ?? old.model,
          margin: f.margin ?? old.margin,
          oddsUpdatedAt: f.oddsUpdatedAt ?? old.oddsUpdatedAt,
        });
      } else await db.fixtures.put(f);
    }
  });
}

/** Refresh fixtures (yesterday → +7 days), odds and standings for the chosen leagues. */
export async function refreshApiFootball(cfg: AfConfig, leagues: LeagueCode[], now: number): Promise<{ fixtures: number; withOdds: number }> {
  let fixtures = 0,
    withOdds = 0;
  for (const lg of leagues) {
    const season = await currentSeason(cfg, lg, now);
    const fx = await afGet(cfg, '/fixtures', {
      league: LEAGUE[lg].apiFootballId,
      season,
      from: dayKey(addDays(now, -1)),
      to: dayKey(addDays(now, 7)),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Oslo',
    });
    const parsed = ((fx?.response ?? []) as any[]).map((i) => parseAfFixture(i, now)).filter(Boolean) as Fixture[];
    fixtures += parsed.length;
    const upcoming = new Set(parsed.filter((p) => p.status === 'scheduled').map((p) => p.id));

    // Pre-match odds, paginated. Only pages until every upcoming fixture is covered (max 5 pages).
    const priced = new Map<string, Partial<Fixture>>();
    if (upcoming.size) {
      let page = 1,
        total = 1;
      do {
        const od = await afGet(cfg, '/odds', { league: LEAGUE[lg].apiFootballId, season, page });
        total = Number(od?.paging?.total) || 1;
        for (const item of od?.response ?? []) {
          const id = `af:${item?.fixture?.id}`;
          const raw: RawOdds = new Map();
          for (const bm of item?.bookmakers ?? []) parseAfBets(bm?.bets, raw);
          const p = buildSelections(raw);
          if (p.selections.length) priced.set(id, { selections: p.selections, model: p.model, margin: p.margin, oddsUpdatedAt: now });
        }
        page++;
      } while (page <= total && page <= 5 && [...upcoming].some((id) => !priced.has(id)));
    }
    for (const p of parsed) {
      const o = priced.get(p.id);
      if (o) {
        Object.assign(p, o);
        withOdds++;
      }
    }
    await upsertFixtures(parsed);
    await refreshStandings(cfg, lg, season, now).catch(() => undefined);
  }
  return { fixtures, withOdds };
}

/** Fetch results for specific fixtures (up to 20 per request). */
export async function fetchAfResults(cfg: AfConfig, ids: number[], now: number): Promise<number> {
  let n = 0;
  for (let i = 0; i < ids.length; i += 20) {
    const chunk = ids.slice(i, i + 20);
    const json = await afGet(cfg, '/fixtures', { ids: chunk.join('-') });
    const parsed = ((json?.response ?? []) as any[]).map((it) => parseAfFixture(it, now)).filter(Boolean) as Fixture[];
    await upsertFixtures(parsed);
    n += parsed.length;
  }
  return n;
}

export interface AfStanding {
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
  form: string;
}

async function refreshStandings(cfg: AfConfig, lg: LeagueCode, season: number, now: number) {
  const ck = `af:standings:${lg}`;
  const cached = await kvGet<{ at: number }>(ck);
  if (cached && now - cached.at < 12 * 3600_000) return;
  const json = await afGet(cfg, '/standings', { league: LEAGUE[lg].apiFootballId, season });
  const groups: any[][] = json?.response?.[0]?.league?.standings ?? [];
  const rows: AfStanding[] = groups.flat().map((r: any) => ({
    rank: r.rank,
    teamId: String(r.team?.id),
    team: r.team?.name,
    played: r.all?.played ?? 0,
    w: r.all?.win ?? 0,
    d: r.all?.draw ?? 0,
    l: r.all?.lose ?? 0,
    gf: r.all?.goals?.for ?? 0,
    ga: r.all?.goals?.against ?? 0,
    pts: r.points ?? 0,
    form: String(r.form ?? '').slice(-5),
  }));
  await kvSet(ck, { at: now, rows });
}

export async function afH2H(cfg: AfConfig, a: string, b: string, now: number) {
  const ck = `af:h2h:${[a, b].sort().join('-')}`;
  const cached = await kvGet<{ at: number; rows: any[] }>(ck);
  if (cached && now - cached.at < 3 * 86_400_000) return cached.rows;
  const json = await afGet(cfg, '/fixtures/headtohead', { h2h: `${a}-${b}`, last: 6 });
  const rows = ((json?.response ?? []) as any[])
    .filter((it) => it?.goals?.home != null)
    .map((it) => ({
      date: (it.fixture?.timestamp ?? 0) * 1000,
      home: it.teams?.home?.name,
      away: it.teams?.away?.name,
      hg: it.score?.fulltime?.home ?? it.goals.home,
      ag: it.score?.fulltime?.away ?? it.goals.away,
    }))
    .sort((x, y) => y.date - x.date);
  await kvSet(ck, { at: now, rows });
  return rows;
}

export async function afTestConnection(cfg: AfConfig): Promise<string> {
  const json = await afGet(cfg, '/status', {});
  const r = json?.response ?? {};
  const plan = r?.subscription?.plan ?? 'unknown plan';
  const cur = r?.requests?.current;
  const lim = r?.requests?.limit_day;
  return `${plan}${cur != null ? ` · ${cur}/${lim} requests today` : ''}`;
}
