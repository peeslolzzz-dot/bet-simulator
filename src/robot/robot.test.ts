import { describe, expect, it } from 'vitest';
import { HOUSE_EDGE, devig } from '../core/markets';
import { runRobot, type ApiGet } from './robot';

const H = 3600_000;
const NOW = Date.UTC(2026, 11, 6, 10, 0, 0);
const sec = (t: number) => Math.floor(t / 1000);

function book(home: string, away: string, h: number, d: number, a: number, over = 1.9, under = 1.95) {
  return {
    key: 'bm',
    markets: [
      { key: 'h2h', outcomes: [{ name: home, price: h }, { name: away, price: a }, { name: 'Draw', price: d }] },
      { key: 'totals', outcomes: [{ name: 'Over', price: over, point: 2.5 }, { name: 'Under', price: under, point: 2.5 }] },
    ],
  };
}

/** A fake Odds API with one EPL match tomorrow and one finished yesterday. */
function fakeApi(opts: { remaining?: number; failOdds?: boolean } = {}) {
  let remaining = opts.remaining ?? 400;
  const calls: string[] = [];
  const upcoming = { id: 'up1', commence_time: sec(NOW + 20 * H), home_team: 'Arsenal', away_team: 'Chelsea' };
  const past = { id: 'old1', commence_time: sec(NOW - 20 * H), home_team: 'Spurs', away_team: 'Leeds' };
  const get: ApiGet = async (path) => {
    calls.push(path);
    if (path === '/sports') return { json: [{ key: 'soccer_epl', active: true }, { key: 'soccer_norway_eliteserien', active: false }], remaining };
    if (path.endsWith('/events')) return { json: path.includes('soccer_epl') ? [upcoming] : [], remaining };
    if (path.endsWith('/odds')) {
      if (opts.failOdds) throw new Error('boom');
      remaining -= 2;
      // a very thin market (about 1.5 % margin): the house edge must be added on top
      return { json: [{ ...upcoming, bookmakers: [book('Arsenal', 'Chelsea', 2.1, 3.6, 3.75, 1.98, 1.98)] }], remaining };
    }
    if (path.endsWith('/scores')) {
      remaining -= 2;
      return {
        json: [{ ...past, completed: true, scores: [{ name: 'Spurs', score: '2' }, { name: 'Leeds', score: '1' }] }],
        remaining,
      };
    }
    throw new Error('unexpected ' + path);
  };
  return { get, calls, past };
}

describe('data robot', () => {
  it('without a key keeps old data and reports it', async () => {
    const { get, calls } = fakeApi();
    const d = await runRobot({ key: '', prev: null, now: NOW, get });
    expect(d.status.noKey).toBe(true);
    expect(calls).toEqual([]);
  });

  it('fetches fixtures and odds with the house edge, then results', async () => {
    const api = fakeApi();
    const d1 = await runRobot({ key: 'k', prev: null, now: NOW, get: api.get });
    expect(d1.status.error).toBeUndefined();
    expect(d1.status.activeLeagues).toEqual(['EPL']);
    const fx = d1.fixtures.find((f) => f.id === 'oa:up1')!;
    expect(fx.status).toBe('scheduled');
    const odds = ['1X2:H', '1X2:D', '1X2:A'].map((k) => fx.selections.find((s) => s.key === k)!.odds);
    expect(devig(odds).overround).toBeGreaterThanOrEqual(HOUSE_EDGE - 0.002);
    const ou = ['OU:2.5:O', 'OU:2.5:U'].map((k) => fx.selections.find((s) => s.key === k)!.odds);
    expect(devig(ou).overround).toBeGreaterThanOrEqual(HOUSE_EDGE - 0.002);
    expect(fx.selections.some((s) => s.key.startsWith('BTTS'))).toBe(true);

    // the finished match from an earlier run gets its result
    const prev = {
      ...d1,
      fixtures: [
        ...d1.fixtures,
        { id: 'oa:old1', source: 'oddsapi' as const, league: 'EPL' as const, kickoff: NOW - 20 * H, home: { id: 'Spurs', name: 'Spurs' }, away: { id: 'Leeds', name: 'Leeds' }, status: 'live' as const, selections: [], updatedAt: NOW - 20 * H },
      ],
    };
    const d2 = await runRobot({ key: 'k', prev, now: NOW + 30 * 60_000, get: api.get });
    const old = d2.fixtures.find((f) => f.id === 'oa:old1')!;
    expect(old.status).toBe('finished');
    expect(old.score).toEqual({ home: 2, away: 1 });
    // odds were fetched 30 minutes ago, so they are not fetched again
    expect(api.calls.filter((c) => c.endsWith('/odds')).length).toBe(1);
  });

  it('stays within the daily share of credits', async () => {
    const api = fakeApi({ remaining: 20 }); // 20 credits for 26 days → no odds today
    const d = await runRobot({ key: 'k', prev: null, now: NOW, get: api.get });
    expect(api.calls.some((c) => c.endsWith('/odds'))).toBe(false);
    expect(d.fixtures.find((f) => f.id === 'oa:up1')!.selections).toEqual([]);
    expect(d.status.log.join('\n')).toMatch(/daily credit share/);
  });

  it('keeps what it has when the API fails', async () => {
    const ok = await runRobot({ key: 'k', prev: null, now: NOW, get: fakeApi().get });
    const bad = await runRobot({ key: 'k', prev: ok, now: NOW + 7 * H, get: fakeApi({ failOdds: true }).get });
    expect(bad.status.error).toBe('boom');
    expect(bad.status.okAt).toBe(NOW);
    expect(bad.fixtures.find((f) => f.id === 'oa:up1')!.selections.length).toBeGreaterThan(0);
  });
});
