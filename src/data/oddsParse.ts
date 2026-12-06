// Parsing of The Odds API responses into app fixtures. Pure (no storage), so both the
// browser app and the GitHub data robot use it.
import { keyAH, keyOU } from '../core/markets';
import type { Fixture, LeagueCode } from '../core/types';
import { addRaw, buildSelections, type RawOdds } from './consensus';

export const isExchange = (key: string) => /_ex(_|$)|exchange|matchbook|smarkets|betfair_ex/i.test(key);

export function parseOaEvent(ev: any, league: LeagueCode, now: number): Fixture {
  const raw: RawOdds = new Map();
  for (const bm of ev.bookmakers ?? []) {
    if (isExchange(String(bm.key ?? ''))) continue;
    for (const mk of bm.markets ?? []) {
      if (mk.key === 'h2h') {
        for (const o of mk.outcomes ?? []) {
          const k = o.name === ev.home_team ? '1X2:H' : o.name === ev.away_team ? '1X2:A' : /^draw$/i.test(o.name) ? '1X2:D' : null;
          if (k) addRaw(raw, k, Number(o.price));
        }
      } else if (mk.key === 'totals') {
        for (const o of mk.outcomes ?? []) {
          const line = Number(o.point);
          if (!isFinite(line)) continue;
          if (/^over$/i.test(o.name)) addRaw(raw, keyOU(line, 'O'), Number(o.price));
          else if (/^under$/i.test(o.name)) addRaw(raw, keyOU(line, 'U'), Number(o.price));
        }
      } else if (mk.key === 'spreads') {
        for (const o of mk.outcomes ?? []) {
          const line = Number(o.point);
          if (!isFinite(line) || Math.abs(line * 4 - Math.round(line * 4)) > 1e-9) continue;
          if (o.name === ev.home_team) addRaw(raw, keyAH('H', line), Number(o.price));
          else if (o.name === ev.away_team) addRaw(raw, keyAH('A', line), Number(o.price));
        }
      } else if (mk.key === 'btts') {
        for (const o of mk.outcomes ?? []) {
          if (/^yes$/i.test(o.name)) addRaw(raw, 'BTTS:Y', Number(o.price));
          else if (/^no$/i.test(o.name)) addRaw(raw, 'BTTS:N', Number(o.price));
        }
      }
    }
  }
  const kickoff = typeof ev.commence_time === 'number' ? ev.commence_time * 1000 : Date.parse(ev.commence_time);
  const p = buildSelections(raw);
  return {
    id: `oa:${ev.id}`,
    source: 'oddsapi',
    league,
    kickoff,
    home: { id: ev.home_team, name: ev.home_team },
    away: { id: ev.away_team, name: ev.away_team },
    status: kickoff > now ? 'scheduled' : 'live',
    selections: p.selections,
    model: p.model,
    margin: p.margin,
    oddsUpdatedAt: now,
    updatedAt: now,
  };
}


/** Apply a /scores entry to a fixture: final score once completed, otherwise live after kick-off. */
export function applyOaScore(fx: Fixture, ev: any, now: number): Fixture {
  if (ev.completed && Array.isArray(ev.scores)) {
    const hs = ev.scores.find((s: any) => s.name === ev.home_team)?.score;
    const as = ev.scores.find((s: any) => s.name === ev.away_team)?.score;
    if (hs != null && as != null && isFinite(Number(hs)) && isFinite(Number(as)))
      return { ...fx, status: 'finished', score: { home: Number(hs), away: Number(as) }, updatedAt: now };
  }
  if (fx.status === 'scheduled' && fx.kickoff <= now) return { ...fx, status: 'live', updatedAt: now };
  return fx;
}
