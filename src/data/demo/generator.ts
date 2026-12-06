// Deterministic demo world: realistic league calendars, odds from a goals model and simulated
// results. The same date always produces the same fixtures and scores, so nothing needs storing.
import { LEAGUE, seasonYear } from '../../core/leagues';
import { MAX_GOALS, scoreMatrix } from '../../core/model';
import { modelSelections } from '../../core/markets';
import { propSelections } from '../../core/props';
import { MATCH_DURATION_MS } from '../../core/settle';
import type { Fixture, LeagueCode, MatchStats, ModelParams, Player, PropModel } from '../../core/types';
import { DEMO_TEAMS } from './teams';

// ---------- seeded randomness ----------
function hash(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function rng(seed: string) {
  let a = hash(seed);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(r: () => number): number {
  const u = Math.max(1e-9, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

export const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ø/g, 'o')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

// ---------- calendars ----------
type Slot = [number, number, number]; // day offset from anchor, hour, minute (local time)
const SLOTS: Partial<Record<LeagueCode, Slot[]>> = {
  EPL: [[0, 21, 0], [1, 13, 30], [1, 16, 0], [1, 16, 0], [1, 16, 0], [1, 18, 30], [2, 15, 0], [2, 15, 0], [2, 17, 30], [3, 21, 0]],
  LALIGA: [[0, 21, 0], [1, 14, 0], [1, 16, 15], [1, 18, 30], [1, 21, 0], [2, 14, 0], [2, 16, 15], [2, 18, 30], [2, 21, 0], [3, 21, 0]],
  SERIEA: [[0, 20, 45], [1, 15, 0], [1, 18, 0], [1, 20, 45], [2, 12, 30], [2, 15, 0], [2, 15, 0], [2, 18, 0], [2, 20, 45], [3, 20, 45]],
  BUNDES: [[0, 20, 30], [1, 15, 30], [1, 15, 30], [1, 15, 30], [1, 15, 30], [1, 15, 30], [1, 18, 30], [2, 15, 30], [2, 17, 30]],
  ELITE: [[1, 18, 0], [2, 17, 0], [2, 17, 0], [2, 17, 0], [2, 17, 0], [2, 19, 15], [2, 19, 15], [3, 19, 0]],
  UCL: [[0, 18, 45], [0, 18, 45], [0, 21, 0], [0, 21, 0], [0, 21, 0], [0, 21, 0], [1, 18, 45], [1, 18, 45], [1, 21, 0], [1, 21, 0], [1, 21, 0], [1, 21, 0]],
};

function firstWeekdayOnOrAfter(y: number, m: number, d: number, weekday: number): Date {
  const dt = new Date(y, m, d);
  while (dt.getDay() !== weekday) dt.setDate(dt.getDate() + 1);
  return dt;
}

function inRange(dt: Date, ranges: [number, number, number, number][]): boolean {
  // [startMonth, startDay, endMonth, endDay] (inclusive, may wrap the year)
  const v = dt.getMonth() * 100 + dt.getDate();
  return ranges.some(([sm, sd, em, ed]) => {
    const s = sm * 100 + sd,
      e = em * 100 + ed;
    return s <= e ? v >= s && v <= e : v >= s || v <= e;
  });
}

function roundAnchors(league: LeagueCode, year: number, rounds: number): Date[] {
  if (league === 'UCL') {
    const first = firstWeekdayOnOrAfter(year, 8, 15, 2); // Tuesday on/after 15 Sep
    return [0, 2, 5, 7, 10, 12, 18, 19].slice(0, rounds).map((w) => {
      const d = new Date(first);
      d.setDate(d.getDate() + w * 7);
      return d;
    });
  }
  const calendar = LEAGUE[league].season === 'calendar';
  const start = calendar
    ? firstWeekdayOnOrAfter(year, 2, 27, 5)
    : firstWeekdayOnOrAfter(year, 7, league === 'BUNDES' ? 21 : 14, 5);
  const skip: [number, number, number, number][] = [
    [9, 9, 9, 15], // October international break
    [10, 13, 10, 19], // November international break
  ];
  if (league === 'BUNDES') skip.push([11, 19, 0, 8]); // winter break
  if (calendar) skip.push([5, 5, 5, 25]); // early summer break
  const out: Date[] = [];
  const d = new Date(start);
  let guard = 0;
  while (out.length < rounds && guard++ < 120) {
    if (!inRange(d, skip)) out.push(new Date(d));
    d.setDate(d.getDate() + 7);
  }
  return out;
}

interface RawFixture {
  id: string;
  league: LeagueCode;
  year: number;
  round: number;
  kickoff: number;
  home: string;
  away: string;
}

function roundRobin(teams: string[]): [string, string][][] {
  const list = teams.slice();
  if (list.length % 2) list.push('BYE');
  const n = list.length;
  const rounds: [string, string][][] = [];
  for (let r = 0; r < n - 1; r++) {
    const pairs: [string, string][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = list[i],
        b = list[n - 1 - i];
      if (a === 'BYE' || b === 'BYE') continue;
      pairs.push((r + i) % 2 === 0 ? [a, b] : [b, a]);
    }
    rounds.push(pairs);
    list.splice(1, 0, list.pop()!);
  }
  return rounds;
}

const scheduleCache = new Map<string, RawFixture[]>();

export function seasonSchedule(league: LeagueCode, year: number): RawFixture[] {
  const ck = `${league}:${year}`;
  const hit = scheduleCache.get(ck);
  if (hit) return hit;
  const r = rng(`order:${ck}`);
  const teams = (DEMO_TEAMS[league] ?? []).map(([n]) => n).sort(() => r() - 0.5);
  const firstHalf = roundRobin(teams);
  const rounds = league === 'UCL' ? firstHalf.slice(0, 8) : [...firstHalf, ...firstHalf.map((rd) => rd.map(([h, a]) => [a, h] as [string, string]))];
  const anchors = roundAnchors(league, year, rounds.length);
  const slots = SLOTS[league];
  const out: RawFixture[] = [];
  rounds.forEach((pairs, ri) => {
    const anchor = anchors[ri];
    if (!anchor) return;
    const order = rng(`slots:${ck}:${ri}`);
    const shuffled = pairs.slice().sort(() => order() - 0.5);
    shuffled.forEach(([h, a], i) => {
      const [dd, hh, mm] = slots![i % slots!.length];
      const k = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + dd, hh, mm);
      out.push({
        id: `demo:${league}:${year}:${ri + 1}:${slug(h)}:${slug(a)}`,
        league,
        year,
        round: ri + 1,
        kickoff: k.getTime(),
        home: h,
        away: a,
      });
    });
  });
  out.sort((a, b) => a.kickoff - b.kickoff);
  scheduleCache.set(ck, out);
  return out;
}

// ---------- strengths, odds and results ----------
function strength(league: LeagueCode, team: string, year: number): number {
  const base = (DEMO_TEAMS[league] ?? []).find(([n]) => n === team)?.[1] ?? 1;
  const r = rng(`form:${team}:${year}`);
  return base * Math.exp(0.07 * gauss(r));
}

function marketParams(raw: RawFixture): ModelParams {
  const sh = strength(raw.league, raw.home, raw.year);
  const sa = strength(raw.league, raw.away, raw.year);
  const ratio = sh / sa;
  return { lh: 1.42 * Math.pow(ratio, 0.62), la: 1.12 * Math.pow(1 / ratio, 0.62), rho: -0.06 };
}

function trueParams(raw: RawFixture, p: ModelParams): ModelParams {
  const r = rng(`truth:${raw.id}`);
  return { lh: p.lh * Math.exp(0.12 * gauss(r)), la: p.la * Math.exp(0.12 * gauss(r)), rho: p.rho };
}

const resultCache = new Map<string, { home: number; away: number } | 'postponed'>();

function simulate(raw: RawFixture): { home: number; away: number } | 'postponed' {
  const hit = resultCache.get(raw.id);
  if (hit) return hit;
  const r = rng(`result:${raw.id}`);
  let res: { home: number; away: number } | 'postponed';
  if (r() < 0.008) res = 'postponed';
  else {
    const m = scoreMatrix(trueParams(raw, marketParams(raw)));
    let u = r(),
      found = { home: 0, away: 0 };
    outer: for (let h = 0; h <= MAX_GOALS; h++)
      for (let a = 0; a <= MAX_GOALS; a++) {
        u -= m[h][a];
        if (u <= 0) {
          found = { home: h, away: a };
          break outer;
        }
      }
    res = found;
  }
  resultCache.set(raw.id, res);
  return res;
}

// ---------- players, corners and cards (fictional) ----------
const FIRST = 'ABDEFHJKLMNOPRSTV';
const LAST = ['Berg', 'Halvorsen', 'Moreno', 'Ricci', 'Keller', 'Okafor', 'Lindqvist', 'Duarte', 'Novak', 'Brandt', 'Ferreira', 'Kowalski', 'Mensah', 'Santos', 'Vidal', 'Larsen', 'Rossi', 'Weber', 'Costa', 'Jensen', 'Marin', 'Ndiaye', 'Petrov', 'Haugen', 'Silva', 'Fischer', 'Romero', 'Dahl', 'Conti', 'Ortega'];
const SHARES = [0.3, 0.16, 0.12, 0.09, 0.07, 0.05, 0.04];

function demoPlayers(team: string, side: 'H' | 'A', season: number): Player[] {
  const r = rng(`players:${team}:${season}`);
  const used = new Set<string>();
  return SHARES.map((share, i) => {
    let name = '';
    do name = `${FIRST[Math.floor(r() * FIRST.length)]}. ${LAST[Math.floor(r() * LAST.length)]}`;
    while (used.has(name));
    used.add(name);
    return { id: `${slug(team)}-${season}-${i}`, name, team: side, share: Math.round(share * (0.85 + r() * 0.3) * 1000) / 1000, card: Math.round((0.08 + r() * 0.2) * 1000) / 1000 };
  });
}

function poisSample(l: number, u: number): number {
  let k = 0,
    p = Math.exp(-l),
    c = p;
  while (u > c && k < 40) {
    k++;
    p = (p * l) / k;
    c += p;
  }
  return k;
}

function simulateStats(raw: RawFixture, score: { home: number; away: number }, players: Player[], props: PropModel): MatchStats {
  const r = rng(`stats:${raw.id}`);
  const played = players.filter(() => r() > 0.08).map((p) => p.id);
  const goals: Record<string, number> = {};
  const order: (string | null)[] = [];
  const scorer = (side: 'H' | 'A') => {
    let u = r();
    for (const p of players.filter((x) => x.team === side)) {
      u -= p.share;
      if (u < 0) return played.includes(p.id) ? p.id : null;
    }
    return null; // a player not offered, or an own goal
  };
  const seq = [...Array(score.home).fill('H'), ...Array(score.away).fill('A')].sort(() => r() - 0.5) as ('H' | 'A')[];
  for (const side of seq) {
    const id = scorer(side);
    order.push(id);
    if (id) goals[id] = (goals[id] ?? 0) + 1;
  }
  const booked = players.filter((p) => played.includes(p.id) && r() < 1 - Math.exp(-(p.card ?? 0))).map((p) => p.id);
  return {
    goals,
    played,
    booked,
    first: order.find((x) => x !== null) ?? null,
    corners: { home: poisSample(props.corners!.h, r()), away: poisSample(props.corners!.a, r()) },
    cards: { home: poisSample(props.cards!.h, r()), away: poisSample(props.cards!.a, r()) },
  };
}

// ---------- the match as it happens (for in-play predictions in practice mode) ----------
interface Moment {
  m: number;
  k: 'g' | 'r';
  side: 'H' | 'A';
}
/** Goal and red-card minutes of a simulated match (45.02 = 45+2), fixed by the match id. */
function demoMoments(raw: RawFixture, score: { home: number; away: number }): Moment[] {
  const r = rng(`moments:${raw.id}`);
  const minute = () => {
    // a little more in the second half, and some stoppage time
    const half = r() < 0.45 ? 1 : 2;
    const base = 1 + Math.floor(r() * 45);
    const extra = base === 45 ? Math.floor(r() * (half === 1 ? 3 : 5)) : 0;
    return (half === 1 ? base : base + 45) + extra / 100;
  };
  const out: Moment[] = [];
  for (let i = 0; i < score.home; i++) out.push({ m: minute(), k: 'g', side: 'H' });
  for (let i = 0; i < score.away; i++) out.push({ m: minute(), k: 'g', side: 'A' });
  for (const side of ['H', 'A'] as const) if (r() < 0.1) out.push({ m: 10 + Math.floor(r() * 80), k: 'r', side });
  return out.sort((a, b) => a.m - b.m);
}
/** Match minute from the time since kick-off: 45+2 first half, 15 minutes' break, 45+4 second half. */
function demoClock(elapsedMin: number): { minute: number; halfTime?: boolean } {
  if (elapsedMin < 45) return { minute: Math.min(45, Math.max(0, Math.floor(elapsedMin)) + 1) };
  if (elapsedMin < 47) return { minute: 45 + Math.floor(elapsedMin - 45 + 1) / 100 };
  if (elapsedMin < 62) return { minute: 45, halfTime: true };
  const second = elapsedMin - 62;
  if (second < 45) return { minute: 46 + Math.floor(second) };
  return { minute: 90 + Math.min(9, Math.floor(second - 45) + 1) / 100 };
}

function toFixture(raw: RawFixture, now: number, withOdds: boolean): Fixture {
  const sim = simulate(raw);
  const postponed = sim === 'postponed';
  let status: Fixture['status'] = 'scheduled';
  if (postponed && now > raw.kickoff - 2 * 86_400_000) status = 'postponed';
  else if (!postponed && now >= raw.kickoff + MATCH_DURATION_MS) status = 'finished';
  else if (!postponed && now >= raw.kickoff) status = 'live';
  const model = marketParams(raw);
  const margin = 0.045 + rng(`margin:${raw.id}`)() * 0.02;
  const fx: Fixture = {
    id: raw.id,
    source: 'demo',
    league: raw.league,
    kickoff: raw.kickoff,
    home: { id: slug(raw.home), name: raw.home },
    away: { id: slug(raw.away), name: raw.away },
    status,
    selections: [],
    model,
    margin,
    updatedAt: now,
    round: String(raw.round),
  };
  const season = Number(raw.id.split(':')[2]) || 0;
  fx.players = [...demoPlayers(raw.home, 'H', season), ...demoPlayers(raw.away, 'A', season)];
  fx.props = {
    corners: { h: 4.1 + 0.9 * model.lh, a: 3.7 + 0.9 * model.la },
    cards: { h: Math.max(1, 2.1 - 0.25 * (model.lh - model.la)), a: Math.max(1, 2.3 + 0.25 * (model.lh - model.la)) },
  };
  if (status === 'finished' && sim !== 'postponed') {
    fx.score = sim;
    fx.stats = simulateStats(raw, sim, fx.players, fx.props);
    fx.timeline = demoMoments(raw, sim).map(({ m, k }) => ({ m, k }));
  }
  if (status === 'live' && sim !== 'postponed') {
    const clock = demoClock((now - raw.kickoff) / 60_000);
    const upto = clock.halfTime ? 45.99 : clock.minute + 1e-9;
    const done = demoMoments(raw, sim).filter((x) => x.m <= upto);
    const count = (k: 'g' | 'r', side: 'H' | 'A') => done.filter((x) => x.k === k && x.side === side).length;
    fx.live = {
      at: now,
      ...clock,
      score: { home: count('g', 'H'), away: count('g', 'A') },
      reds: { home: count('r', 'H'), away: count('r', 'A') },
    };
  }
  if (withOdds && status === 'scheduled') {
    fx.selections = [...modelSelections(model, margin).map((s) => ({ ...s, src: 'market' as const })), ...propSelections(fx)];
    fx.oddsUpdatedAt = now;
  }
  return fx;
}

function yearsAround(league: LeagueCode, now: number): number[] {
  const y = seasonYear(league, now);
  return [y - 1, y];
}

/** Fixtures from a little before now up to `days` ahead. */
export function demoFixtures(now: number, leagues: LeagueCode[], days = 8): Fixture[] {
  const out: Fixture[] = [];
  for (const lg of leagues)
    for (const y of yearsAround(lg, now))
      for (const raw of seasonSchedule(lg, y))
        if (raw.kickoff > now - 6 * 3600_000 && raw.kickoff < now + days * 86_400_000) out.push(toFixture(raw, now, true));
  return out.sort((a, b) => a.kickoff - b.kickoff);
}

export function demoFixtureById(id: string, now: number): Fixture | undefined {
  const [, lg, year] = id.split(':');
  const raw = seasonSchedule(lg as LeagueCode, Number(year)).find((r) => r.id === id);
  return raw ? toFixture(raw, now, true) : undefined;
}

// ---------- analysis data (standings, form, head-to-head) ----------
export interface StandingRow {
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
  form: string; // most recent last, e.g. "WWDLW"
}

export function demoStandings(league: LeagueCode, now: number): StandingRow[] {
  const year = seasonYear(league, now);
  const table = new Map<string, StandingRow & { results: string[] }>();
  for (const [name] of DEMO_TEAMS[league] ?? [])
    table.set(name, { rank: 0, teamId: slug(name), team: name, played: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: '', results: [] });
  for (const raw of seasonSchedule(league, year)) {
    if (raw.kickoff + MATCH_DURATION_MS > now) continue;
    const res = simulate(raw);
    if (res === 'postponed') continue;
    const h = table.get(raw.home)!,
      a = table.get(raw.away)!;
    h.played++;
    a.played++;
    h.gf += res.home;
    h.ga += res.away;
    a.gf += res.away;
    a.ga += res.home;
    if (res.home > res.away) {
      h.w++;
      a.l++;
      h.pts += 3;
      h.results.push('W');
      a.results.push('L');
    } else if (res.home < res.away) {
      a.w++;
      h.l++;
      a.pts += 3;
      h.results.push('L');
      a.results.push('W');
    } else {
      h.d++;
      a.d++;
      h.pts++;
      a.pts++;
      h.results.push('D');
      a.results.push('D');
    }
  }
  const rows = [...table.values()].sort((x, y) => y.pts - x.pts || y.gf - y.ga - (x.gf - x.ga) || y.gf - x.gf || x.team.localeCompare(y.team));
  return rows.map((r, i) => ({ ...r, rank: i + 1, form: r.results.slice(-5).join('') }));
}

export interface H2HRow {
  date: number;
  home: string;
  away: string;
  hg: number;
  ag: number;
}

export function demoH2H(league: LeagueCode, homeId: string, awayId: string, now: number): H2HRow[] {
  const out: H2HRow[] = [];
  const y = seasonYear(league, now);
  for (let yr = y; yr >= y - 3; yr--)
    for (const raw of seasonSchedule(league, yr)) {
      if (raw.kickoff + MATCH_DURATION_MS > now) continue;
      const ids = [slug(raw.home), slug(raw.away)];
      if (!(ids.includes(homeId) && ids.includes(awayId))) continue;
      const res = simulate(raw);
      if (res === 'postponed') continue;
      out.push({ date: raw.kickoff, home: raw.home, away: raw.away, hg: res.home, ag: res.away });
    }
  return out.sort((a, b) => b.date - a.date).slice(0, 6);
}
