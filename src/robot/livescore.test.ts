import { describe, expect, it } from 'vitest';
import { evaluate } from '../core/markets';
import { evaluateProp } from '../core/props';
import { lsLeague, lsStatus, lsTime, parseLsDay, parseLsDetails, parseLsShots } from './livescore';
import { runRobot } from './robot';

const H = 3600_000;
const D = 24 * H;
const NOW = Date.UTC(2026, 11, 6, 12, 0);
const esd = (t: number) => new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 14);
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');

// ---------- a small LiveScore world ----------
type Team = { id: string; name: string; players: string[] };
const team = (id: string, name: string): Team => ({ id, name, players: Array.from({ length: 14 }, (_, i) => `${id}${String(i).padStart(2, '0')}`) });
const LAZ = team('31', 'Lazio'),
  ATA = team('32', 'Atalanta'),
  OTHERS = [team('41', 'Torino'), team('42', 'Genoa'), team('43', 'Parma'), team('44', 'Lecce')];

interface Match {
  id: string;
  t: number;
  h: Team;
  a: Team;
  eps: string;
  goals: { side: 1 | 2; player: string; min: number; own?: boolean }[];
  cards?: { side: 1 | 2; player?: string; min: number; it?: number }[];
  corners?: [number, number];
}

function lineups(m: Match) {
  const ps = (t: Team) => [
    ...t.players.slice(0, 11).map((p, i) => ({ Aid: p, Pid: p, Fn: 'First', Ln: `Player${p}`, Pos: 2, Fp: `${i}:1` })),
    ...t.players.slice(11).map((p) => ({ Aid: p, Pid: p, Fn: 'First', Ln: `Player${p}`, Pos: 5, PosS: 4 })),
    { Aid: `${t.id}99`, Pid: `${t.id}99`, Fn: 'Coach', Ln: t.name, Pon: 'COACH', Pos: 10 },
  ];
  return {
    Lu: [
      { Tnb: 1, Ps: ps(m.h) },
      { Tnb: 2, Ps: ps(m.a) },
    ],
    // the 12th player of each team comes on for the 10th
    Subs: { '2': [1, 2].flatMap((n) => { const t = n === 1 ? m.h : m.a; return [{ Min: 70, Nm: n, ID: t.players[11], Ln: `Player${t.players[11]}`, IT: 4 }, { Min: 70, Nm: n, ID: t.players[9], Ln: `Player${t.players[9]}`, IT: 5 }]; }) },
  };
}
function incidents(m: Match) {
  let h = 0,
    a = 0;
  const goals = [...m.goals]
    .sort((x, y) => x.min - y.min)
    .map((g) => {
      if (g.side === 1) h++;
      else a++;
      return { Min: g.min, Nm: g.side, ID: g.player, Ln: `Player${g.player}`, IT: g.own ? 39 : 36, Sc: [h, a] };
    });
  const cards = (m.cards ?? []).map((c) => ({ Min: c.min, Nm: c.side, ...(c.player ? { ID: c.player } : {}), IT: c.it ?? 43 }));
  const all = [...goals, ...cards];
  return { Incs: { '1': all.filter((x) => x.Min <= 45), '2': all.filter((x) => x.Min > 45) } };
}
const score = (m: Match) => ({ h: m.goals.filter((g) => g.side === 1).length, a: m.goals.filter((g) => g.side === 2).length });
const event = (m: Match) => ({ Eid: m.id, Esd: esd(m.t), Eps: m.eps, T1: [{ Nm: m.h.name, ID: m.h.id }], T2: [{ Nm: m.a.name, ID: m.a.id }], ...(m.eps === 'FT' ? { Tr1: String(score(m).h), Tr2: String(score(m).a) } : {}) });

function history(): Match[] {
  const out: Match[] = [];
  let n = 0;
  for (const [i, opp] of OTHERS.entries()) {
    const t = NOW - (1 + (i % 3)) * D - i * H;
    out.push({ id: `9${n++}`, t, h: LAZ, a: opp, eps: 'FT', goals: [{ side: 1, player: '3110', min: 20 }, { side: 2, player: `${opp.id}10`, min: 60 }], cards: [{ side: 1, player: '3105', min: 30 }], corners: [6, 3] });
    out.push({ id: `9${n++}`, t: t - 2 * H, h: opp, a: ATA, eps: 'FT', goals: [{ side: 2, player: '3209', min: 50 }], cards: [{ side: 2, player: '3204', min: 70 }], corners: [4, 5] });
  }
  return out;
}

function world(state: 'before' | 'after') {
  const kick = NOW + 5 * H;
  const final: Match = {
    id: '5000',
    t: kick,
    h: LAZ,
    a: ATA,
    eps: state === 'after' ? 'FT' : 'NS',
    goals: [
      { side: 1, player: '3110', min: 12 },
      { side: 2, player: '3105', min: 40, own: true }, // Lazio defender's own goal: counts for Atalanta
      { side: 1, player: '3110', min: 77 },
    ],
    cards: [
      { side: 1, player: '3105', min: 41 },
      { side: 2, min: 80 }, // a card without a player name still counts for the team
      { side: 2, player: '3299', min: 85 }, // Atalanta's coach
    ],
    corners: [7, 2],
  };
  const matches = [...history(), final];
  const files = new Map<string, string>();
  const fixturesCsv = [
    'Div,Date,Time,HomeTeam,AwayTeam,B365H,B365D,B365A,BWH,BWD,BWA,AvgH,AvgD,AvgA,B365>2.5,B365<2.5,AHh,B365AHH,B365AHA',
    `I1,06/12/2026,17:00,Lazio,Atalanta,2.0,3.5,3.7,1.95,3.6,3.8,1.98,3.5,3.75,1.85,1.95,-0.25,1.9,1.95`,
  ].join('\n');
  files.set('www.football-data.co.uk/fixtures.csv', fixturesCsv);
  files.set('www.football-data.co.uk/new_league_fixtures.csv', 'Country,League,Date,Time,Home,Away\n');
  const days = new Map<string, Match[]>();
  for (const m of matches) days.set(ymd(m.t), [...(days.get(ymd(m.t)) ?? []), m]);
  const calls: string[] = [];
  const http = async (url: string) => {
    calls.push(url);
    const u = new URL(url);
    const key = u.host + u.pathname;
    if (files.has(key)) return files.get(key)!;
    let m = u.pathname.match(/\/date\/soccer\/(\d{8})\//);
    if (m) return JSON.stringify({ Stages: [{ Ccd: 'italy', Scd: 'serie-a', Events: (days.get(m[1]) ?? []).map(event) }, { Ccd: 'italy', Scd: 'serie-b', Events: [] }] });
    m = u.pathname.match(/\/(scoreboard|incidents|lineups|statistics)\/soccer\/(\d+)$/);
    const x = m && matches.find((y) => y.id === m![2]);
    if (m && x) {
      if (m[1] === 'scoreboard') return JSON.stringify(event(x));
      if (m[1] === 'incidents') return JSON.stringify(incidents(x));
      if (m[1] === 'lineups') return JSON.stringify(lineups(x));
      return JSON.stringify({ Stat: [{ Tnb: 1, Cos: x.corners?.[0] }, { Tnb: 2, Cos: x.corners?.[1] }] });
    }
    throw new Error('HTTP 404');
  };
  return { http, calls, kick };
}
const espnDown = async () => {
  throw new Error('HTTP 403');
};
const noKey = async () => {
  throw new Error('no key');
};

describe('LiveScore parsing', () => {
  it('maps stages, statuses and times', () => {
    expect(lsLeague('italy', 'serie-a')).toBe('SERIEA');
    expect(lsLeague('champions-league', 'league-stage')).toBe('UCL');
    expect(lsLeague('italy', 'serie-b')).toBeUndefined();
    expect(lsStatus('FT')).toEqual({ status: 'finished' });
    expect(lsStatus('AET')).toEqual({ status: 'finished', extra: true });
    expect(lsStatus("67'").status).toBe('live');
    expect(lsStatus('Postp.').status).toBe('postponed');
    expect(lsTime('20261206113000')).toBe(Date.UTC(2026, 11, 6, 11, 30));
    const evs = parseLsDay({ Stages: [{ Ccd: 'italy', Scd: 'serie-a', Events: [{ Eid: '1', Esd: '20261206113000', Eps: 'FT', Tr1: '2', Tr2: '2', T1: [{ Nm: 'Genoa', ID: '7' }], T2: [{ Nm: 'Torino', ID: '8' }] }] }] });
    expect(evs).toEqual([{ id: '1', league: 'SERIEA', kickoff: Date.UTC(2026, 11, 6, 11, 30), home: 'Genoa', away: 'Torino', hid: '7', aid: '8', status: 'finished', score: { home: 2, away: 2 } }]);
  });

  it('reads goals, own goals, cards, line-ups and corners', () => {
    const lu = {
      Lu: [
        { Tnb: 1, Ps: [...Array.from({ length: 10 }, (_, i) => ({ Aid: `1${i}`, Fn: 'A', Ln: `H${i}`, Fp: '1:1' })), { Pid: '777777', Fn: 'Jano', Ln: 'ter Horst', Fp: '2:1' }, { Aid: '188', Fn: 'Bench', Ln: 'Unused' }] },
        { Tnb: 2, Ps: Array.from({ length: 11 }, (_, i) => ({ Aid: `2${i}`, Fn: 'B', Ln: `A${i}`, Fp: '1:1' })) },
      ],
      Subs: { '2': [{ Nm: 2, ID: '29', Ln: 'Sub', IT: 4, Min: 60 }, { Nm: 2, ID: '20', Ln: 'A0', IT: 5, Min: 60 }] },
    };
    const inc = {
      Incs: {
        '1': [
          { Incs: [{ Min: 10, Nm: 1, ID: '71333', Fn: 'Jano', Ln: 'Ter-Horst', IT: 36, Sc: [1, 0] }, { Min: 10, Nm: 1, ID: '12', IT: 63, Sc: [1, 0] }] },
          { Min: 30, Nm: 1, ID: '25', IT: 39, Sc: [2, 0] }, // own goal by an away player, for the home team
          { Min: 31, Nm: 1, ID: '13', IT: 36, Sc: [2, 0] }, // does not change the score: a corrected entry
          { Min: 40, Nm: 2, ID: '21', IT: 43 },
          { Min: 45, MinEx: 2, Nm: 1, ID: '199', IT: 43 }, // coach
        ],
        '2': [{ Min: 70, Nm: 2, ID: '29', IT: 37, Sc: [2, 1] }, { Min: 88, Nm: 2, ID: '21', IT: 44 }, { Min: 89, Nm: 1, ID: '188', IT: 43 }],
        '3': [{ Min: 100, Nm: 1, ID: '13', IT: 36, Sc: [3, 1] }], // extra time: not counted
      },
    };
    const d = parseLsDetails(inc, lu, { Stat: [{ Tnb: 1, Cos: 6 }, { Tnb: 2, Cos: 3 }] })!;
    expect(d.score).toEqual({ home: 2, away: 1 });
    expect(d.goals).toEqual({ 'ls:71333': 1, 'ls:29': 1 });
    expect(d.first).toBe('ls:71333');
    expect(d.corners).toEqual({ home: 6, away: 3 });
    expect(d.cards).toEqual({ home: 2, away: 2 }); // coach and bench player included, like football-data.co.uk
    expect(d.played).toContain('ls:71333'); // line-up entry with another id, matched by name
    expect(d.played).toContain('ls:29'); // came on
    expect(d.played).toContain('ls:25');
    expect(d.side['ls:25']).toBe(1);
    expect(d.played).not.toContain('ls:188'); // booked on the bench, never came on
    expect(d.played).not.toContain('ls:199');
    expect(d.booked).toEqual(expect.arrayContaining(['ls:21', 'ls:188']));
    expect(d.timeline).toEqual([{ m: 10, k: 'g' }, { m: 30, k: 'g' }, { m: 70, k: 'g' }, { m: 88, k: 'r' }]);
    // without a line-up there is nothing to settle player selections with
    expect(parseLsDetails(inc, {}, {})).toBeNull();
  });
});

describe('LiveScore assists and shots', () => {
  it('reads assists listed with their goal, and shots per player from the shot map', () => {
    const ps = (n: number) => Array.from({ length: 11 }, (_, i) => ({ Aid: `${n}${i}`, Pid: `${n}${i}`, Ln: `P${n}${i}`, Fp: `${i}:1`, Pon: i === 0 ? 'Goalkeeper' : i < 5 ? 'Defender' : i < 9 ? 'Midfielder' : 'Forward' }));
    const lu = { Lu: [{ Tnb: 1, Ps: ps(1) }, { Tnb: 2, Ps: ps(2) }] };
    const inc = {
      Incs: {
        '1': [
          { Min: 27, Nm: 2, Sc: [0, 1], Incs: [{ Min: 27, Nm: 2, ID: '24', Ln: 'P24', IT: 36, Sc: [0, 1] }, { Min: 27, Nm: 2, ID: '27', Ln: 'P27', IT: 63, Sc: [0, 1] }] },
          // the same goal listed again: neither the goal nor its assist counts twice
          { Min: 28, Nm: 2, Sc: [0, 1], Incs: [{ Min: 28, Nm: 2, ID: '24', Ln: 'P24', IT: 36, Sc: [0, 1] }, { Min: 28, Nm: 2, ID: '27', Ln: 'P27', IT: 63, Sc: [0, 1] }] },
        ],
        '2': [{ Min: 60, Nm: 1, Sc: [1, 1], Incs: [{ Min: 60, Nm: 1, ID: '19', Ln: 'P19', IT: 37, Sc: [1, 1] }] }],
      },
    };
    const sta = {
      Stat: [{ Tnb: 1, Cos: 4 }, { Tnb: 2, Cos: 5 }],
      shotsMap: {
        '1': [{ Tnb: '2', shots: [{ ST: 3, Aid: '24' }, { ST: 2, Aid: '24' }, { ST: 1, Aid: '27' }] }],
        '2': [{ Tnb: '1', shots: [{ ST: 3, Aid: '19' }, { ST: 2, Aid: '18' }] }, { Tnb: '2', shots: [{ ST: 1, Aid: '24' }] }],
      },
    };
    const d = parseLsDetails(inc, lu, sta)!;
    expect(d.score).toEqual({ home: 1, away: 1 });
    expect(d.assists).toEqual({ 'ls:27': 1 }); // a penalty has no assist
    expect([d.pos['ls:10'], d.pos['ls:13'], d.pos['ls:27'], d.pos['ls:19']]).toEqual([1, 2, 3, 4]);
    expect(d.shots).toEqual({ 'ls:24': [3, 2], 'ls:27': [1, 1], 'ls:19': [1, 1], 'ls:18': [1, 0] });
    expect(evaluateProp('PS:ST2:ls:24', d)).toBe('W');
    expect(evaluateProp('PS:GA:ls:24', d)).toBe('L');
    expect(evaluateProp('PS:AST:ls:27', d)).toBe('W');
    // no shot map: no shot data, so shot picks wait (and are void after the time limit)
    expect(parseLsShots({ Stat: [] })).toBeUndefined();
    expect(parseLsDetails(inc, lu, { Stat: [] })!.shots).toBeUndefined();
  });
});

describe('robot with LiveScore', () => {
  it('prices goalscorers, cards and corners outside the Premier League and settles them after the match', async () => {
    const w = world('before');
    const first = await runRobot({ prev: null, prevState: null, now: NOW, get: noKey, espn: espnDown, http: w.http });
    expect(first.data.status.sources).toContain('LiveScore');
    const fx = first.data.fixtures.find((f) => f.home.name === 'Lazio' && f.status === 'scheduled')!;
    expect(fx.ref?.ls).toBe('5000');
    const sel = (k: string) => fx.selections.find((s) => s.key === k);
    expect(sel('1X2:H')!.src).toBe('model');
    expect(sel('SC:ANY:ls:3110')).toBeDefined(); // Lazio's scorer
    expect(sel('SC:ANY:ls:3209')).toBeDefined(); // Atalanta's
    expect(sel('SC:FIRST:ls:3110')).toBeDefined(); // goal times known
    expect(sel('SC:ANY:ls:3110')!.odds).toBeLessThan(sel('SC:ANY:ls:3101')?.odds ?? 99);
    expect(sel('PC:ls:3105')).toBeDefined(); // booked every match
    expect(fx.selections.some((s) => s.key.startsWith('COR:'))).toBe(true);
    expect(fx.selections.some((s) => s.key.startsWith('CRD:'))).toBe(true);
    expect(Object.keys(first.state.ls!.queue)).toHaveLength(0);

    // 20 minutes after the final whistle
    const later = w.kick + 115 * 60_000;
    const w2 = world('after');
    const { data } = await runRobot({ prev: first.data, prevState: first.state, now: later, get: noKey, espn: espnDown, http: w2.http });
    const done = data.fixtures.find((f) => f.id === fx.id)!;
    expect(done.status).toBe('finished');
    expect(done.score).toEqual({ home: 2, away: 1 });
    expect(evaluate('1X2:H', done.score!.home, done.score!.away)).toBe('W');
    expect(done.stats?.corners).toEqual({ home: 7, away: 2 });
    expect(done.stats?.cards).toEqual({ home: 1, away: 2 });
    expect(evaluateProp('SC:2:ls:3110', done.stats)).toBe('W');
    expect(evaluateProp('SC:FIRST:ls:3110', done.stats)).toBe('W');
    expect(evaluateProp('SC:ANY:ls:3209', done.stats)).toBe('L');
    expect(evaluateProp('SC:ANY:ls:3105', done.stats)).toBe('L'); // own goals do not count
    expect(evaluateProp('SC:ANY:ls:3212', done.stats)).toBe('V'); // on the bench, did not come on
    expect(evaluateProp('PC:ls:3105', done.stats)).toBe('W');
    expect(evaluateProp('COR:8.5:O', done.stats)).toBe('W');
    // the result came from today's list (read every hour) or the match's scoreboard
    expect(w2.calls.some((u) => u.includes('/scoreboard/soccer/5000') || u.includes('/date/soccer/'))).toBe(true);
  });
});

describe('LiveScore fixtures and ratings', () => {
  it('creates Champions League fixtures and prices them from results across leagues', async () => {
    const T = Date.UTC(2026, 11, 6, 12);
    const day = (t: number) => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');
    const ev = (id: string, t: number, h: [string, string], a: [string, string], hg?: number, ag?: number) => ({
      Eid: id,
      Esd: new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 14),
      Eps: hg === undefined ? 'NS' : 'FT',
      T1: [{ Nm: h[0], ID: h[1] }],
      T2: [{ Nm: a[0], ID: a[1] }],
      ...(hg === undefined ? {} : { Tr1: String(hg), Tr2: String(ag) }),
    });
    const strong: [string, string] = ['Strong FC', '1'],
      weak: [string, string] = ['Weak FC', '2'];
    const lists = new Map<string, any[]>();
    const add = (t: number, stage: [string, string], e: any) => {
      const k = day(t) + stage.join('/');
      lists.set(k, [...(lists.get(k) ?? []), e]);
    };
    // Strong FC wins in Portugal and in Europe; Weak FC loses in Belgium
    for (let i = 1; i <= 12; i++) {
      add(T - i * 4 * D, ['portugal', 'primeira-liga'], ev(`p${i}`, T - i * 4 * D, strong, [`P${i}`, `p${i}`], i % 3 ? 2 : 1, 1));
      add(T - i * 4 * D, ['belgium', 'belgian-pro-league-2025'], ev(`b${i}`, T - i * 4 * D, [`B${i}`, `b${i}`], weak, i % 3 ? 1 : 0, i % 4 ? 0 : 1));
    }
    add(T - 20 * D, ['europa-league', 'league-stage'], ev('e1', T - 20 * D, strong, ['B1', 'b1'], 2, 0));
    add(T - 21 * D, ['europa-league', 'league-stage'], ev('e2', T - 21 * D, ['P1', 'p1'], weak, 1, 0));
    add(T + 2 * D, ['champions-league', 'league-stage'], ev('ucl1', T + 2 * D, strong, weak));
    const http = async (url: string) => {
      const m = url.match(/\/date\/soccer\/(\d{8})\//);
      if (!m) throw new Error('HTTP 404');
      const Stages = [...lists.entries()].filter(([k]) => k.startsWith(m[1])).map(([k, Events]) => ({ Ccd: k.slice(8).split('/')[0], Scd: k.slice(8).split('/')[1], Events }));
      return JSON.stringify({ Stages });
    };
    let prev: any = null,
      state: any = null;
    // a few runs to read the past days
    for (let r = 0; r < 6; r++) {
      const out = await runRobot({ prev, prevState: state, now: T + r * 60_000, get: noKey, espn: espnDown, http });
      prev = out.data;
      state = out.state;
    }
    const fx = (prev.fixtures as any[]).find((f) => f.id === "ls:ucl1");
    expect(fx).toBeDefined();
    expect(fx.league).toBe('UCL');
    const home = fx.selections.find((s: any) => s.key === '1X2:H');
    expect(home.src).toBe('model');
    const away = fx.selections.find((s: any) => s.key === '1X2:A');
    expect(home.odds).toBeLessThan(2);
    expect(away.odds).toBeGreaterThan(home.odds * 2);
  });
});
