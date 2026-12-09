import { describe, expect, it } from 'vitest';
import { devig, HOUSE_EDGE } from '../core/markets';
import { nameSim, parseEvent } from './espn';
import { emptyState, runRobot, teamPlayers, type ApiGet, type EspnGet, type HistMatch, type RobotState } from './robot';

const H = 3600_000;
const D = 24 * H;
const NOW = Date.UTC(2026, 11, 6, 10, 0, 0);
const iso = (t: number) => new Date(t).toISOString();

const TEAMS: Record<string, string> = { '359': 'Arsenal', '363': 'Chelsea', '367': 'Tottenham Hotspur', '357': 'Leeds United' };
const team = (id: string) => ({ id, displayName: TEAMS[id] });

function event(id: string, t: number, h: string, a: string, score?: [number, number], scorers: [string, string, number][] = []) {
  const done = !!score;
  return {
    id,
    date: iso(t),
    status: { type: { name: done ? 'STATUS_FULL_TIME' : 'STATUS_SCHEDULED', state: done ? 'post' : 'pre', completed: done } },
    competitions: [
      {
        competitors: [
          { homeAway: 'home', team: team(h), score: done ? String(score![0]) : '0' },
          { homeAway: 'away', team: team(a), score: done ? String(score![1]) : '0' },
        ],
        details: scorers.map(([teamId, player, min]) => ({
          type: { text: 'Goal' },
          scoringPlay: true,
          ownGoal: false,
          team: { id: teamId },
          clock: { value: min * 60, displayValue: `${min}'` },
          athletesInvolved: [{ id: player, displayName: 'P' + player }],
        })),
      },
    ],
  };
}

/** A season of past matches between the four teams; the "9" of each team scores most goals. */
const ids = Object.keys(TEAMS);
const past: { id: string; t: number; h: string; a: string; s: [number, number] }[] = [];
for (let i = 0; i < 36; i++) {
  const h = ids[i % 4],
    a = ids[(i + 1 + Math.floor(i / 4)) % 4];
  if (h === a) continue;
  const strong = (x: string) => (x === '359' ? 2 : x === '363' ? 1.5 : 1);
  past.push({ id: `old${i}`, t: NOW - (200 - i * 5) * D, h, a, s: [Math.floor((1.6 * strong(h)) / strong(a) + (i % 3) * 0.4), Math.floor((1.1 * strong(a)) / strong(h) + (i % 2) * 0.5)] });
}
const yesterday = { id: 'e0', t: NOW - 20 * H, h: '367', a: '357', s: [2, 1] as [number, number] };

function summary(m: { h: string; a: string; s: [number, number] }) {
  const roster = (teamId: string, goals: number) => ({
    team: { id: teamId },
    roster: [
      { athlete: { id: `${teamId}-9`, displayName: `${TEAMS[teamId]} Striker` }, starter: true, stats: [{ name: 'totalGoals', value: Math.ceil(goals * 0.7) }] },
      { athlete: { id: `${teamId}-7`, displayName: `${TEAMS[teamId]} Winger` }, starter: true, stats: [{ name: 'totalGoals', value: goals - Math.ceil(goals * 0.7) }] },
      { athlete: { id: `${teamId}-4`, displayName: `${TEAMS[teamId]} Defender` }, starter: true, stats: [{ name: 'totalGoals', value: 0 }] },
      { athlete: { id: `${teamId}-12`, displayName: `${TEAMS[teamId]} Bench` }, starter: false, subbedIn: { didSub: false }, stats: [] },
    ],
  });
  const stats = (c: number, y: number) => [
    { name: 'wonCorners', displayValue: String(c) },
    { name: 'yellowCards', displayValue: String(y) },
    { name: 'redCards', displayValue: '0' },
  ];
  return {
    boxscore: { teams: [{ team: { id: m.h }, statistics: stats(6, 2) }, { team: { id: m.a }, statistics: stats(4, 3) }] },
    rosters: [roster(m.h, m.s[0]), roster(m.a, m.s[1])],
  };
}

function fakeEspn(opts: { down?: boolean; daysOnly?: boolean } = {}) {
  const calls: string[] = [];
  const espn: EspnGet = async (path, params) => {
    calls.push(path);
    if (opts.down) throw new Error('HTTP 503');
    if (opts.daysOnly && path.endsWith('/scoreboard') && (String(params.dates).includes('-') || 'limit' in params)) throw new Error('HTTP 400');
    if (path === '/eng.1/scoreboard') {
      const [from] = String(params.dates).split('-');
      const fromT = Date.UTC(+from.slice(0, 4), +from.slice(4, 6) - 1, +from.slice(6, 8));
      if (fromT > NOW - 5 * D)
        return {
          events: [
            event('e1', NOW + 20 * H, '359', '363'),
            event(yesterday.id, yesterday.t, yesterday.h, yesterday.a, yesterday.s, [
              ['367', '367-9', 12],
              ['357', '357-9', 40],
              ['367', '367-7', 77],
            ]),
          ],
        };
      return { events: past.filter((m) => m.t >= fromT && m.t < fromT + 31 * D).map((m) => event(m.id, m.t, m.h, m.a, m.s)) };
    }
    if (path === '/eng.1/summary') {
      const id = String(params.event);
      const m = id === 'e0' ? yesterday : past.find((x) => x.id === id)!;
      return summary(m);
    }
    if (path.endsWith('/scoreboard')) return { events: [] };
    throw new Error('unexpected ' + path);
  };
  return { espn, calls };
}

const noOdds: ApiGet = async () => {
  throw new Error('should not be called');
};

async function runUntilCaughtUp(espn: EspnGet, get: ApiGet = noOdds, key?: string) {
  let prev = null,
    prevState = null;
  let out;
  // history is loaded in chunks over a few runs
  for (let i = 0; i < 4; i++) {
    out = await runRobot({ key, prev, prevState, now: NOW + i * 60_000, get, espn });
    prev = out.data as any;
    prevState = out.state as any;
  }
  return out!;
}

describe('ESPN parsing', () => {
  it('reads events, statuses and regular-time scores', () => {
    const ev = parseEvent(event('x', NOW, '359', '363', [2, 1], [['359', 'a', 10]]))!;
    expect(ev.status).toBe('finished');
    expect(ev.score).toEqual({ home: 2, away: 1 });
    const aet = event('y', NOW, '359', '363', [3, 2], [
      ['359', 'a', 10],
      ['363', 'b', 50],
      ['359', 'a', 100],
      ['363', 'c', 110],
      ['359', 'a', 115],
    ]);
    (aet.status.type as any).name = 'STATUS_FINAL_AET';
    expect(parseEvent(aet)!.score).toEqual({ home: 1, away: 1 });
    expect(parseEvent({ id: 'z' })).toBeNull();
  });

  it('matches team names from different sources', () => {
    expect(nameSim('Wolverhampton Wanderers', 'Wolves')).toBeGreaterThanOrEqual(0.5);
    expect(nameSim('Brighton & Hove Albion', 'Brighton and Hove Albion')).toBe(1);
    expect(nameSim('Bayern Munich', 'FC Bayern München')).toBeGreaterThanOrEqual(0.5);
    expect(nameSim('Arsenal', 'Chelsea')).toBe(0);
  });
});

describe('data robot', () => {
  it('builds fixtures with model odds, goalscorers, corners and cards without any key', async () => {
    const { espn } = fakeEspn();
    const { data, state } = await runUntilCaughtUp(espn);
    expect(data.status.error).toBeUndefined();
    expect(Object.keys(state.matches).length).toBeGreaterThan(20);
    const up = data.fixtures.find((f) => f.id === 'es:e1')!;
    expect(up.status).toBe('scheduled');
    const odds = ['1X2:H', '1X2:D', '1X2:A'].map((k) => up.selections.find((s) => s.key === k)!.odds);
    expect(devig(odds).overround).toBeGreaterThanOrEqual(HOUSE_EDGE);
    // Arsenal are the stronger side in the fake season
    expect(odds[0]).toBeLessThan(odds[2]);
    expect(up.players!.map((p) => p.name)).toContain('Arsenal Striker');
    expect(up.players!.some((p) => p.name.includes('Defender'))).toBe(false); // never scores
    expect(up.selections.some((s) => s.key === `SC:3:359-9`)).toBe(true);
    expect(up.selections.some((s) => s.key.startsWith('COR:') )).toBe(true);
    expect(up.selections.some((s) => s.key.startsWith('CRD:'))).toBe(true);

    const done = data.fixtures.find((f) => f.id === 'es:e0')!;
    expect(done.status).toBe('finished');
    expect(done.score).toEqual({ home: 2, away: 1 });
    expect(done.stats?.first).toBe('367-9');
    expect(done.stats?.corners).toEqual({ home: 6, away: 4 });
    expect(done.stats?.cards).toEqual({ home: 2, away: 3 });
    expect(done.stats?.played).toContain('357-9');
    expect(done.stats?.played).not.toContain('357-12'); // unused substitute
  });

  it('falls back to one day per request when the feed refuses date ranges', async () => {
    const { espn, calls } = fakeEspn({ daysOnly: true });
    const { data, state } = await runRobot({ prev: null, prevState: null, now: NOW, get: noOdds, espn });
    expect(state.sbMode).toBe(3);
    expect(data.status.feedOk).toBe(true);
    expect(data.status.error).toBeUndefined();
    expect(data.fixtures.find((f) => f.id === 'es:e1')?.status).toBe('scheduled');
    expect(data.fixtures.find((f) => f.id === 'es:e0')?.score).toEqual({ home: 2, away: 1 });
    // remembered: the next run asks per day straight away
    const before = calls.length;
    await runRobot({ prev: data, prevState: state, now: NOW + 60_000, get: noOdds, espn });
    expect(calls.length - before).toBeLessThan(400);
  });

  // bookmaker prices are switched off (the app makes every price itself)
  it.skip('uses bookmaker prices when an odds key is set', async () => {
    const { espn } = fakeEspn();
    let remaining = 400;
    const get: ApiGet = async (path) => {
      if (path === '/sports') return { json: [{ key: 'soccer_epl', active: true }], remaining };
      if (path.endsWith('/odds'))
        return {
          json: [
            {
              id: 'oa1',
              commence_time: Math.floor((NOW + 20 * H) / 1000),
              home_team: 'Arsenal',
              away_team: 'Chelsea',
              bookmakers: [
                {
                  key: 'bm',
                  markets: [
                    { key: 'h2h', outcomes: [{ name: 'Arsenal', price: 1.6 }, { name: 'Chelsea', price: 5.5 }, { name: 'Draw', price: 4.0 }] },
                    { key: 'totals', outcomes: [{ name: 'Over', price: 1.8, point: 2.5 }, { name: 'Under', price: 2.0, point: 2.5 }] },
                  ],
                },
              ],
            },
          ],
          remaining: (remaining -= 2),
        };
      throw new Error(path);
    };
    const { data } = await runUntilCaughtUp(espn, get, 'k');
    const up = data.fixtures.find((f) => f.id === 'es:e1')!;
    const h = up.selections.find((s) => s.key === '1X2:H')!;
    expect(h.src).toBe('market');
    expect(h.odds).toBeLessThanOrEqual(1.6);
    expect(up.selections.some((s) => s.key.startsWith('SC:'))).toBe(true);
    expect(data.status.remaining).toBe(398);
  });

  it('keeps the last good data when the match feed is down', async () => {
    const ok = await runUntilCaughtUp(fakeEspn().espn);
    const bad = await runRobot({ prev: ok.data, prevState: ok.state, now: NOW + 3 * H, get: noOdds, espn: fakeEspn({ down: true }).espn });
    expect(bad.data.status.error).toBeTruthy();
    expect(bad.data.status.okAt).toBe(ok.data.status.okAt);
    expect(bad.data.fixtures.find((f) => f.id === 'es:e1')!.selections.length).toBeGreaterThan(0);
  });

  // bookmaker prices are switched off (the app makes every price itself)
  it.skip('falls back to The Odds API for fixtures, odds and results when the feed is blocked', async () => {
    const { espn } = fakeEspn({ down: true });
    let remaining = 400;
    const up = { id: 'u1', commence_time: Math.floor((NOW + 20 * H) / 1000), home_team: 'Arsenal', away_team: 'Chelsea' };
    const old = { id: 'o1', commence_time: Math.floor((NOW - 20 * H) / 1000), home_team: 'Spurs', away_team: 'Leeds' };
    const book = { key: 'bm', markets: [{ key: 'h2h', outcomes: [{ name: 'Arsenal', price: 1.9 }, { name: 'Chelsea', price: 4.2 }, { name: 'Draw', price: 3.6 }] }] };
    const get: ApiGet = async (path) => {
      if (path === '/sports') return { json: [{ key: 'soccer_epl', active: true }], remaining };
      if (path === '/sports/soccer_epl/events') return { json: [up], remaining };
      if (path.endsWith('/events')) return { json: [], remaining };
      if (path.endsWith('/odds')) return { json: [{ ...up, bookmakers: [book] }], remaining: (remaining -= 2) };
      if (path.endsWith('/scores')) return { json: [{ ...old, completed: true, scores: [{ name: 'Spurs', score: '1' }, { name: 'Leeds', score: '0' }] }], remaining: (remaining -= 2) };
      throw new Error(path);
    };
    const r1 = await runRobot({ key: 'k', prev: null, prevState: null, now: NOW, get, espn });
    expect(r1.data.status.error).toBeUndefined();
    expect(r1.data.status.feedOk).toBe(false);
    const fx = r1.data.fixtures.find((f) => f.id === 'oa:u1')!;
    expect(fx.selections.find((s) => s.key === '1X2:H')!.src).toBe('market');
    // a match from an earlier run gets its result
    const prev = { ...r1.data, fixtures: [...r1.data.fixtures, { id: 'oa:o1', source: 'oddsapi' as const, league: 'EPL' as const, kickoff: NOW - 20 * H, home: { id: 'Spurs', name: 'Spurs' }, away: { id: 'Leeds', name: 'Leeds' }, status: 'live' as const, selections: [], updatedAt: NOW - 20 * H }] };
    const r2 = await runRobot({ key: 'k', prev, prevState: r1.state, now: NOW + H, get, espn });
    expect(r2.data.fixtures.find((f) => f.id === 'oa:o1')!.score).toEqual({ home: 1, away: 0 });
    expect(r2.data.fixtures.find((f) => f.id === 'oa:u1')!.selections.length).toBeGreaterThan(0);
  });

  // bookmaker prices are switched off (the app makes every price itself)
  it.skip('merges bookmaker prices from the published file into feed fixtures (browser mode)', async () => {
    const { espn } = fakeEspn();
    const base = await runUntilCaughtUp(espn);
    const market = {
      id: 'oa:x', source: 'oddsapi' as const, league: 'EPL' as const, kickoff: NOW + 20 * H + 5 * 60_000,
      home: { id: 'Arsenal', name: 'Arsenal' }, away: { id: 'Chelsea', name: 'Chelsea FC' }, status: 'scheduled' as const, updatedAt: NOW,
      selections: [{ key: '1X2:H', odds: 1.55, fair: 0.62, src: 'market' as const }, { key: '1X2:D', odds: 4.2, fair: 0.23, src: 'market' as const }, { key: '1X2:A', odds: 6.0, fair: 0.15, src: 'market' as const }],
      model: { lh: 2.1, la: 0.8, rho: -0.05 }, margin: 0.05, oddsUpdatedAt: NOW, ref: { marketAt: NOW, fdH: 'Arsenal', fdA: 'Chelsea', fdDiv: 'E0' },
      h2h: [{ date: NOW - 100 * D, home: 'Chelsea', away: 'Arsenal', hg: 1, ag: 1 }],
    };
    const r = await runRobot({ prev: base.data, prevState: base.state, now: NOW + 2 * 60_000, get: noOdds, espn, marketFixtures: [market] });
    const f = r.data.fixtures.find((x) => x.id === 'es:e1')!;
    expect(f.selections.find((s) => s.key === '1X2:H')!.odds).toBe(1.55);
    expect(f.ref?.twin).toBe('oa:x');
    expect(f.selections.some((s) => s.key.startsWith('SC:'))).toBe(true);
    expect(f.h2h?.length).toBe(1);
    expect(f.ref?.fdH).toBe('Arsenal');
    // stale prices from the published copy: still priced from this browser's own ratings
    const stale = { ...market, oddsUpdatedAt: NOW - 5 * D, ref: { ...market.ref, marketAt: NOW - 5 * D } };
    const r2 = await runRobot({ prev: base.data, prevState: base.state, now: NOW + 3 * 60_000, get: noOdds, espn, marketFixtures: [stale] });
    const f2 = r2.data.fixtures.find((x) => x.id === 'es:e1')!;
    expect(f2.selections.find((s) => s.key === '1X2:H')?.src).toBe('model');
    expect(f2.h2h?.length).toBe(1);
  });
});

describe('goalscorer shares', () => {
  const now = Date.UTC(2026, 11, 8);
  const D = 86_400_000;
  // ten matches: the striker scores in most, the reserve keeper played once
  const matches: Record<string, HistMatch> = {};
  for (let i = 0; i < 10; i++)
    matches[`m${i}`] = {
      lg: 'x',
      t: now - (i + 1) * 4 * D,
      h: 'T',
      a: `O${i}`,
      hg: 2,
      ag: 0,
      st: { p: [['striker', 0, i < 8 ? 1 : 0], ['mid', 0, i === 0 ? 1 : 0], ...(i === 0 ? [['keeper2', 0, 0] as [string, 0, number]] : [])] },
    };
  const st = { ...emptyState(now), matches, names: { striker: 'Striker', mid: 'Mid', keeper2: 'Keeper' }, pos: { keeper2: 1 } } as RobotState;
  it('gives the scorer a big share, a one-goal player a small one, a one-game reserve none', () => {
    const list = teamPlayers(st, 'T', 'H', now);
    const share = (id: string) => list.find((p) => p.id === id)?.share ?? 0;
    expect(share('striker')).toBeGreaterThan(0.25);
    expect(share('mid')).toBeLessThan(0.1);
    expect(share('keeper2')).toBe(0);
  });
  it('gives assists and shot rates where the matches have them, none where they do not', () => {
    const ms: Record<string, HistMatch> = {};
    for (let i = 0; i < 8; i++)
      ms[`m${i}`] = {
        lg: 'x',
        t: now - (i + 1) * 4 * D,
        h: 'T',
        a: `O${i}`,
        hg: 2,
        ag: 0,
        // striker: a goal and 4 shots (2 on target) a match; the playmaker sets up a goal a match
        st: { a: 1, s: 1, p: [['striker', 0, 1, 0, 0, 4, 2], ['mid', 0, i < 2 ? 1 : 0, 0, 1, 1, 0], ['back', 0, 0, 0, 0, 0, 0]] },
      };
    const list = teamPlayers({ ...emptyState(now), matches: ms, names: { striker: 'S', mid: 'M', back: 'B' } } as RobotState, 'T', 'H', now);
    const pl = (id: string) => list.find((p) => p.id === id)!;
    // a playmaker's assists stand out, pulled towards the average while there are few matches
    expect(pl('mid').assist!).toBeGreaterThan(0.2);
    expect(pl('mid').assist!).toBeGreaterThan(3 * pl('striker').assist!);
    // 1 saved shot and 2 off target a match, pulled a little towards a quiet player's
    expect(pl('striker').saved!).toBeGreaterThan(0.7);
    expect(pl('striker').saved!).toBeLessThan(1);
    expect(pl('striker').missed!).toBeGreaterThan(1.5);
    // the old matches above have neither
    expect(teamPlayers(st, 'T', 'H', now).some((p) => p.assist !== undefined || p.saved !== undefined)).toBe(false);
  });
});
