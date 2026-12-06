import { describe, expect, it } from 'vitest';
import { devig, HOUSE_EDGE } from '../core/markets';
import { evaluateProp } from '../core/props';
import { fdPrices, fdTeam, parseCsv, parseFpl, seasonCode, ukTime } from './open';
import { runRobot } from './robot';

const H = 3600_000;
const D = 24 * H;
const NOW = Date.UTC(2026, 11, 6, 12, 0);
const dmy = (t: number) => {
  const d = new Date(t);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
};
const hm = (t: number) => new Date(t).toISOString().slice(11, 16); // winter: UK time = UTC

describe('open data parsing', () => {
  it('reads CSV and UK times', () => {
    const rows = parseCsv('﻿Div,Date,Time,HomeTeam\r\nE0,06/12/2026,15:00,"Nott\'m Forest"\r\n');
    expect(rows[0]).toEqual({ Div: 'E0', Date: '06/12/2026', Time: '15:00', HomeTeam: "Nott'm Forest" });
    expect(ukTime('06/12/2026', '15:00')).toBe(Date.UTC(2026, 11, 6, 15, 0)); // winter: GMT
    expect(ukTime('16/08/26', '15:00')).toBe(Date.UTC(2026, 7, 16, 14, 0)); // summer: BST
    expect(seasonCode(NOW)).toBe('2627');
    expect(seasonCode(Date.UTC(2027, 2, 1), 1)).toBe('2526');
  });

  it('matches team names to football-data names', () => {
    const e0 = ['Man City', 'Man United', "Nott'm Forest", 'Tottenham', 'Newcastle', 'Brighton', 'Sunderland'];
    expect(fdTeam('Manchester City', e0)).toBe('Man City');
    expect(fdTeam('Manchester United', e0)).toBe('Man United');
    expect(fdTeam('Spurs', e0)).toBe('Tottenham');
    expect(fdTeam('Nottingham Forest', e0)).toBe("Nott'm Forest");
    expect(fdTeam('Brighton & Hove Albion', e0)).toBe('Brighton');
    expect(fdTeam('Arsenal', e0)).toBeUndefined();
    expect(fdTeam('Borussia Mönchengladbach', ['Dortmund', "M'gladbach", 'Leverkusen'])).toBe("M'gladbach");
    expect(fdTeam('Atlético Madrid', ['Ath Madrid', 'Ath Bilbao', 'Real Madrid'])).toBe('Ath Madrid');
  });

  it('turns bookmaker prices into selections with at least the house edge', () => {
    const p = fdPrices({ B365H: '2.1', B365D: '3.4', B365A: '3.6', BWH: '2.05', BWD: '3.5', BWA: '3.5', 'B365>2.5': '1.9', 'B365<2.5': '1.9', AHh: '-0.25', B365AHH: '1.95', B365AHA: '1.9' });
    const x = ['1X2:H', '1X2:D', '1X2:A'].map((k) => p.selections.find((s) => s.key === k)!.odds);
    expect(devig(x).overround).toBeGreaterThanOrEqual(HOUSE_EDGE - 1e-9);
    expect(p.selections.some((s) => s.key === 'OU:2.5:O' && s.src === 'market')).toBe(true);
    expect(p.selections.some((s) => s.key === 'AH:H:-0.25' && s.src === 'market')).toBe(true);
    expect(p.model).toBeDefined();
  });
});

// ---------- a small fake world: a Premier League season on football-data and FPL ----------
const TEAMS = ['Arsenal', 'Chelsea', 'Man City', 'Liverpool', 'Tottenham', 'Everton'];
const FPL_NAMES = ['Arsenal', 'Chelsea', 'Man City', 'Liverpool', 'Spurs', 'Everton'];
const STR = [1.9, 1.5, 2.0, 1.8, 1.2, 0.9];

function seasonRows(until: number) {
  const rows: string[] = [];
  let k = 0;
  for (let d = 120; d >= 3; d -= 7)
    for (let i = 0; i < 3; i++) {
      const h = (k + i) % 6,
        a = (k + i + 1 + (d % 4)) % 6;
      if (h === a) continue;
      const t = until - d * D + i * 3 * H;
      const hg = Math.round(1.4 * (STR[h] / STR[a])),
        ag = Math.round(1.0 * (STR[a] / STR[h]));
      rows.push(`E0,${dmy(t)},${hm(t)},${TEAMS[h]},${TEAMS[a]},${hg},${ag},${hg > ag ? 'H' : hg < ag ? 'A' : 'D'},${(hg * 0.9).toFixed(2)},${(ag * 1.1).toFixed(2)},${5 + (k % 4)},${3 + (k % 3)},${1 + (k % 2)},${2},0,0`);
      k++;
    }
  return rows;
}

function world(opts: { finished?: boolean } = {}) {
  const kick = NOW + 5 * H; // Arsenal v Chelsea, 17:00
  const head = 'Div,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,FTR,HxG,AxG,HC,AC,HY,AY,HR,AR';
  const results = [head, ...seasonRows(NOW)];
  if (opts.finished) results.push(`E0,${dmy(kick)},${hm(kick)},Arsenal,Chelsea,2,1,H,1.80,0.90,7,4,2,3,0,0`);
  const fixtures = [
    'Div,Date,Time,HomeTeam,AwayTeam,B365H,B365D,B365A,BWH,BWD,BWA,AvgH,AvgD,AvgA,B365>2.5,B365<2.5,AHh,B365AHH,B365AHA',
    `E0,${dmy(kick)},${hm(kick)},Arsenal,Chelsea,1.95,3.6,3.9,1.9,3.7,4.0,1.93,3.6,3.95,1.8,2.0,-0.5,1.95,1.9`,
  ].join('\n');
  const boot = {
    teams: FPL_NAMES.map((name, i) => ({ id: i + 1, name, short_name: name.slice(0, 3).toUpperCase() })),
    events: [
      { id: 13, deadline_time: new Date(NOW - 8 * D).toISOString() },
      { id: 14, deadline_time: new Date(NOW - D).toISOString() },
      { id: 15, deadline_time: new Date(NOW + 6 * D).toISOString() },
    ],
    elements: [
      { id: 1, team: 1, element_type: 4, web_name: 'Striker', status: 'a', chance_of_playing_next_round: null, minutes: 1200, goals_scored: 9, expected_goals: '8.5' },
      { id: 2, team: 1, element_type: 3, web_name: 'Winger', status: 'a', chance_of_playing_next_round: 100, minutes: 1100, goals_scored: 4, expected_goals: '3.9' },
      { id: 3, team: 1, element_type: 4, web_name: 'Injured', status: 'i', chance_of_playing_next_round: 0, minutes: 900, goals_scored: 6, expected_goals: '5' },
      { id: 4, team: 1, element_type: 1, web_name: 'Keeper', status: 'a', minutes: 1260, goals_scored: 0, expected_goals: '0' },
      { id: 11, team: 2, element_type: 4, web_name: 'Blues Nine', status: 'a', minutes: 1150, goals_scored: 7, expected_goals: '6.8' },
      { id: 12, team: 2, element_type: 2, web_name: 'Back', status: 'a', minutes: 1260, goals_scored: 1, expected_goals: '0.9' },
    ],
  };
  const done = (id: number, h: number, a: number, t: number, hs: number, as: number, goals: [string, number][]) => ({
    id,
    event: 14,
    kickoff_time: new Date(t).toISOString(),
    team_h: h,
    team_a: a,
    started: true,
    finished: true,
    team_h_score: hs,
    team_a_score: as,
    stats: [
      { identifier: 'goals_scored', h: goals.filter(([s]) => s === 'h').map(([, e]) => ({ element: e, value: 1 })), a: goals.filter(([s]) => s === 'a').map(([, e]) => ({ element: e, value: 1 })) },
      { identifier: 'yellow_cards', h: [{ element: 2, value: 1 }], a: [{ element: 12, value: 1 }] },
      { identifier: 'red_cards', h: [], a: [] },
    ],
  });
  const fplFixtures = [
    done(100, 1, 2, NOW - 2 * D, 1, 0, [['h', 1]]),
    opts.finished
      ? done(101, 1, 2, kick, 2, 1, [['h', 1], ['h', 1], ['a', 11]])
      : { id: 101, event: 15, kickoff_time: new Date(kick).toISOString(), team_h: 1, team_a: 2, started: false, finished: false, stats: [] },
    { id: 102, event: 15, kickoff_time: new Date(NOW + 6 * D).toISOString(), team_h: 5, team_a: 3, started: false, finished: false, stats: [] },
  ];
  const live = (fixture: number) => ({
    elements: [1, 2, 4, 11, 12].map((id) => ({ id, explain: [{ fixture, stats: [{ identifier: 'minutes', value: id === 2 ? 70 : 90 }] }] })),
  });
  const files: Record<string, string> = {
    '/mmz4281/2627/E0.csv': results.join('\n'),
    '/fixtures.csv': fixtures,
    '/new_league_fixtures.csv': 'Country,League,Date,Time,Home,Away\n',
    '/api/bootstrap-static/': JSON.stringify(boot),
    '/api/fixtures/': JSON.stringify(fplFixtures),
    '/api/event/13/live/': JSON.stringify(live(100)),
    '/api/event/14/live/': JSON.stringify(opts.finished ? { elements: [...live(100).elements, ...live(101).elements.map((e) => ({ ...e }))] } : live(100)),
  };
  // fixture 101 minutes appear in week 14's live file once played
  if (opts.finished) {
    const l = { elements: [1, 2, 4, 11, 12].map((id) => ({ id, explain: [{ fixture: 100, stats: [{ identifier: 'minutes', value: 90 }] }, { fixture: 101, stats: [{ identifier: 'minutes', value: id === 12 ? 0 : 90 }] }] })) };
    files['/api/event/14/live/'] = JSON.stringify(l);
  }
  const calls: string[] = [];
  const http = async (url: string) => {
    calls.push(url);
    const path = new URL(url).pathname;
    const f = files[path];
    if (f === undefined) throw new Error('HTTP 404');
    return f;
  };
  return { http, calls, kick };
}

const espnDown = async () => {
  throw new Error('HTTP 403');
};
const noKey = async () => {
  throw new Error('no key');
};

describe('robot with only the free sources', () => {
  it('publishes fixtures with bookmaker prices, corners, cards and Premier League scorers', async () => {
    const w = world();
    const { data, state } = await runRobot({ prev: null, prevState: null, now: NOW, get: noKey, espn: espnDown, http: w.http });
    expect(data.status.error).toBeUndefined();
    expect(data.status.sources).toEqual(['football-data.co.uk', 'Fantasy Premier League']);
    const fx = data.fixtures.find((f) => f.home.name === 'Arsenal' && f.away.name === 'Chelsea' && f.status === 'scheduled')!;
    expect(fx).toBeDefined();
    expect(fx.source).toBe('fd');
    const sel = (k: string) => fx.selections.find((s) => s.key === k);
    expect(sel('1X2:H')!.src).toBe('market');
    expect(fx.selections.some((s) => s.key.startsWith('COR:'))).toBe(true);
    expect(fx.selections.some((s) => s.key.startsWith('CRD:'))).toBe(true);
    expect(sel('SC:ANY:fpl:1')).toBeDefined();
    expect(sel('SC:ANY:fpl:3')).toBeUndefined(); // injured
    expect(sel('SC:ANY:fpl:4')).toBeUndefined(); // goalkeeper
    expect(fx.selections.some((s) => s.key.startsWith('SC:FIRST:'))).toBe(false); // no goal times
    expect(sel('SC:ANY:fpl:1')!.odds).toBeLessThan(sel('SC:ANY:fpl:2')!.odds);
    // player cards for regulars, never the injured; a keeper without cards is too unlikely to offer
    expect(sel('PC:fpl:12')).toBeDefined();
    expect(sel('PC:fpl:1')).toBeDefined();
    expect(sel('PC:fpl:3')).toBeUndefined();
    expect(sel('PC:fpl:4')).toBeUndefined();
    // a later fixture only FPL knows about, priced from ratings
    const later = data.fixtures.find((f) => f.home.name === 'Tottenham Hotspur' && f.away.name === 'Manchester City')!;
    expect(later.selections.find((s) => s.key === '1X2:H')?.src).toBe('model');
    // league table and head-to-head from the season's results
    const table = data.tables?.EPL ?? [];
    expect(table.length).toBe(6);
    expect(table[0].rank).toBe(1);
    expect(table[0].pts).toBeGreaterThanOrEqual(table[5].pts);
    expect(table.reduce((s, r) => s + r.w, 0)).toBe(table.reduce((s, r) => s + r.l, 0));
    expect(fx.h2h?.length).toBeGreaterThan(0);
    expect(state.open!.seasons).toEqual([]); // last season's file is missing here; tried again next time
    expect(w.calls.some((u) => u.includes('/2526/E0.csv'))).toBe(true);
  });

  it('settles from the free sources: score, scorers and who played from FPL, corners from football-data', async () => {
    const first = await runRobot({ prev: null, prevState: null, now: NOW, get: noKey, espn: espnDown, http: world().http });
    const w = world({ finished: true });
    const later = w.kick + 3 * H;
    const { data } = await runRobot({ prev: first.data, prevState: first.state, now: later, get: noKey, espn: espnDown, http: w.http });
    const fx = data.fixtures.find((f) => f.home.name === 'Arsenal' && f.away.name === 'Chelsea' && Math.abs(f.kickoff - w.kick) < H)!;
    expect(fx.status).toBe('finished');
    expect(fx.score).toEqual({ home: 2, away: 1 });
    expect(fx.stats?.corners).toEqual({ home: 7, away: 4 });
    expect(fx.stats?.cards).toEqual({ home: 1, away: 1 }); // FPL cards come first
    expect(evaluateProp('SC:2:fpl:1', fx.stats)).toBe('W');
    expect(evaluateProp('SC:ANY:fpl:2', fx.stats)).toBe('L');
    expect(evaluateProp('SC:ANY:fpl:12', fx.stats)).toBe('V'); // did not play
    expect(evaluateProp('COR:10.5:O', fx.stats)).toBe('W');
    expect(evaluateProp('PC:fpl:2', fx.stats)).toBe('W');
    expect(evaluateProp('PC:fpl:1', fx.stats)).toBe('L');
    expect(evaluateProp('PC:fpl:12', fx.stats)).toBe('V'); // booked list says so, but he did not play
  });
});

describe('FPL player shares', () => {
  it('gives regular forwards a bigger share than defenders and skips the unavailable', () => {
    const w = world();
    void w;
    const boot = {
      teams: [{ id: 1, name: 'Spurs' }],
      elements: [
        { id: 1, team: 1, element_type: 4, web_name: 'Nine', status: 'a', minutes: 1200, goals_scored: 8, expected_goals: '7' },
        { id: 2, team: 1, element_type: 2, web_name: 'Back', status: 'a', minutes: 1200, goals_scored: 1, expected_goals: '0.8' },
        { id: 3, team: 1, element_type: 4, web_name: 'Doubt', status: 'd', chance_of_playing_next_round: 25, minutes: 1200, goals_scored: 8, expected_goals: '7' },
        { id: 4, team: 1, element_type: 4, web_name: 'Benched', status: 'a', minutes: 300, goals_scored: 1, expected_goals: '1' },
      ],
    };
    const lives = [{ elements: [1, 2, 3].map((id) => ({ id, explain: [{ fixture: 9, stats: [{ identifier: 'minutes', value: 90 }] }] })) }];
    const d = parseFpl(boot, [], lives, ['Tottenham'], NOW);
    const list = d.teams.get('Tottenham')!;
    expect(list.map((p) => p.name)).toEqual(['Nine', 'Back']);
    expect(list[0].share).toBeGreaterThan(0.2);
    expect(list[1].share).toBeLessThan(0.08);
  });
});
