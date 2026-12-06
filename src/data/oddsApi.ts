// The Odds API client (the-odds-api.com): upcoming fixtures with odds + recent scores.
// Credits: each odds request costs (number of markets × number of regions); scores with
// daysFrom cost 2. BTTS (and handicap, unless enabled) are derived from the goals model.
import { LEAGUES, LEAGUE } from '../core/leagues';
import type { Fixture, LeagueCode } from '../core/types';
import { db } from './db';
import { ApiError, fetchJson, recordUsage } from './http';
import { applyOaScore, parseOaEvent } from './oddsParse';

export { parseOaEvent };

export const OA_BASE = 'https://api.the-odds-api.com/v4';

export interface OaConfig {
  key: string;
  regions: string; // e.g. 'eu'
  spreads: boolean;
}

async function oaGet(cfg: OaConfig, path: string, params: Record<string, string | number>): Promise<any> {
  if (!cfg.key) throw new ApiError('auth', 'No Odds API key set. Add it in Settings → Data source.');
  const url = new URL(OA_BASE + path);
  url.searchParams.set('apiKey', cfg.key);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const { json, res } = await fetchJson(url.toString());
  const rem = res.headers.get('x-requests-remaining');
  const used = res.headers.get('x-requests-used');
  await recordUsage('oa', rem != null ? Number(rem) : undefined, rem != null && used != null ? Number(rem) + Number(used) : undefined);
  return json;
}

export async function refreshOddsApi(cfg: OaConfig, leagues: LeagueCode[], now: number): Promise<{ fixtures: number; withOdds: number }> {
  let fixtures = 0,
    withOdds = 0;
  const markets = ['h2h', 'totals', ...(cfg.spreads ? ['spreads'] : [])].join(',');
  for (const lg of leagues) {
    const json = await oaGet(cfg, `/sports/${LEAGUE[lg].oddsApiKey}/odds`, {
      regions: cfg.regions || 'eu',
      markets,
      oddsFormat: 'decimal',
      dateFormat: 'unix',
    });
    const list = ((Array.isArray(json) ? json : []) as any[]).map((ev) => parseOaEvent(ev, lg, now)).filter((f) => f.kickoff < now + 8 * 86_400_000);
    fixtures += list.length;
    withOdds += list.filter((f) => f.selections.length).length;
    await db.transaction('rw', db.fixtures, async () => {
      for (const f of list) {
        const old = await db.fixtures.get(f.id);
        await db.fixtures.put(old ? { ...old, ...f, selections: f.selections.length ? f.selections : old.selections, model: f.model ?? old.model } : f);
      }
    });
  }
  return { fixtures, withOdds };
}

/** Scores for the last 3 days (the provider does not keep older results). */
export async function fetchOaScores(cfg: OaConfig, leagues: LeagueCode[], now: number): Promise<number> {
  let n = 0;
  for (const lg of leagues) {
    const json = await oaGet(cfg, `/sports/${LEAGUE[lg].oddsApiKey}/scores`, { daysFrom: 3, dateFormat: 'unix' });
    for (const ev of (Array.isArray(json) ? json : []) as any[]) {
      const id = `oa:${ev.id}`;
      const old = await db.fixtures.get(id);
      const kickoff = typeof ev.commence_time === 'number' ? ev.commence_time * 1000 : Date.parse(ev.commence_time);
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
      const next = applyOaScore({ ...base, kickoff, updatedAt: now }, ev, now);
      await db.fixtures.put(next);
      n++;
    }
  }
  return n;
}

export const ODDS_API_LEAGUES = LEAGUES.map((l) => l.code);
