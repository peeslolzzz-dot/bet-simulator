// Free, open data sources the GitHub robot can read without any key:
//
//  - football-data.co.uk: upcoming fixtures with prices from several bookmakers (match result,
//    over/under 2.5, Asian handicap) and every finished match with goals, expected goals,
//    corners and cards, for the big European leagues (and Norway: results and prices only).
//  - Fantasy Premier League (the Premier League's own game): every Premier League player with
//    goals, expected goals, minutes and injury news, plus per-match scorers, cards and minutes.
//
// These give real bookmaker prices, corner and card markets for the big leagues and goalscorer
// markets for the Premier League to every user, without any set-up. This file only downloads
// and parses; robot.ts decides how the data is used.
import type { LeagueCode } from '../core/types';
import { addRaw, buildSelections, type Priced, type RawOdds } from '../data/consensus';
import { key1x2, keyAH, keyOU } from '../core/markets';
import { nameSim } from './espn';

/** GET a URL and return its text. Throws on HTTP errors. */
export type HttpGet = (url: string) => Promise<string>;

const H = 3600_000;
const D = 24 * H;
const FD = 'https://www.football-data.co.uk';
const FPL = 'https://fantasy.premierleague.com/api';

/** football-data.co.uk divisions: offered leagues, and others used for corner/card rates. */
export const FD_DIVS: { dv: string; league?: LeagueCode }[] = [
  { dv: 'E0', league: 'EPL' },
  { dv: 'E1', league: 'CHAMP' },
  { dv: 'SP1', league: 'LALIGA' },
  { dv: 'I1', league: 'SERIEA' },
  { dv: 'D1', league: 'BUNDES' },
  { dv: 'F1', league: 'LIGUE1' },
  { dv: 'N1' },
  { dv: 'P1' },
  { dv: 'B1' },
  { dv: 'SC0' },
  { dv: 'T1' },
];
/** Norway is in football-data's "new leagues" files (one file, all seasons; no corners/cards). */
export const FD_NOR = { dv: 'NOR', league: 'ELITE' as LeagueCode };
export const divOf = (league: LeagueCode) => (league === 'ELITE' ? 'NOR' : FD_DIVS.find((d) => d.league === league)?.dv);

/** One finished match from football-data.co.uk. Team names as football-data writes them. */
export interface FdMatch {
  dv: string;
  t: number;
  h: string;
  a: string;
  hg: number;
  ag: number;
  hx?: number; // expected goals
  ax?: number;
  c?: [number, number]; // corners
  k?: [number, number]; // cards (yellow + red)
  s?: [number, number]; // shots on target
}

export interface FdUpcoming {
  dv: string;
  t: number;
  h: string;
  a: string;
  priced: Priced;
}

/** Days of results kept: two past seasons and the current one, for the team ratings. */
const KEEP_DAYS = 760;

export interface OpenState {
  fd: Record<string, FdMatch>;
  /** Season files already loaded once ("E0:2526"); past seasons are not downloaded again. */
  seasons: string[];
  /** Set once past seasons were loaded with shots on target (older states are loaded again). */
  shots?: boolean;
  norAt?: number;
  /** Last download of the current season's result files. */
  resultsAt?: number;
}

// ---------- CSV and time ----------
export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const split = (l: string) => {
    const out: string[] = [];
    let cur = '',
      q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (q) {
        if (ch === '"' && l[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') q = false;
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') {
        out.push(cur);
        cur = '';
      } else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const head = split(lines[0]).map((h) => h.trim());
  return lines.slice(1).map((l) => {
    const v = split(l);
    const row: Record<string, string> = {};
    head.forEach((h, i) => {
      if (h) row[h] = (v[i] ?? '').trim();
    });
    return row;
  });
}

function lastSundayUtc(year: number, month: number): number {
  const last = new Date(Date.UTC(year, month + 1, 0));
  return Date.UTC(year, month, last.getUTCDate() - last.getUTCDay(), 1);
}

/** football-data.co.uk dates (dd/mm/yy[yy]) and times are UK local time. */
export function ukTime(date: string, time: string): number {
  const [dd, mm, yy] = date.split('/').map(Number);
  if (!dd || !mm || !yy) return NaN;
  const year = yy < 100 ? 2000 + yy : yy;
  const [hh, mi] = (time || '15:00').split(':').map(Number);
  const naive = Date.UTC(year, mm - 1, dd, hh || 0, mi || 0);
  const bst = naive >= lastSundayUtc(year, 2) && naive < lastSundayUtc(year, 9);
  return naive - (bst ? H : 0);
}

/** Season file code for a date: "2627" for 2026/27 (seasons start in July). */
export function seasonCode(t: number, back = 0): string {
  const d = new Date(t);
  const y = (d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1) - back;
  const two = (x: number) => String(x % 100).padStart(2, '0');
  return two(y) + two(y + 1);
}

const num = (s: string | undefined) => {
  if (s === undefined || s === '') return undefined;
  const x = Number(s);
  return isFinite(x) ? x : undefined;
};

// ---------- team names ----------
/** Other names for teams, mapped to the name football-data.co.uk uses. */
const ALIAS: Record<string, string> = {
  'manchester city': 'Man City',
  'manchester united': 'Man United',
  'man utd': 'Man United',
  'nottingham forest': "Nott'm Forest",
  'tottenham hotspur': 'Tottenham',
  spurs: 'Tottenham',
  'wolverhampton wanderers': 'Wolves',
  'wolverhampton': 'Wolves',
  'newcastle united': 'Newcastle',
  'west ham united': 'West Ham',
  'brighton and hove albion': 'Brighton',
  'brighton & hove albion': 'Brighton',
  'leeds united': 'Leeds',
  'afc bournemouth': 'Bournemouth',
  'ipswich town': 'Ipswich',
  'leicester city': 'Leicester',
  'coventry city': 'Coventry',
  'hull city': 'Hull',
  'luton town': 'Luton',
  'sheffield utd': 'Sheffield United',
  'atletico madrid': 'Ath Madrid',
  'atlético madrid': 'Ath Madrid',
  'atletico de madrid': 'Ath Madrid',
  'athletic bilbao': 'Ath Bilbao',
  'athletic club': 'Ath Bilbao',
  'real betis': 'Betis',
  'real sociedad': 'Sociedad',
  'celta vigo': 'Celta',
  'rc celta': 'Celta',
  'rayo vallecano': 'Vallecano',
  espanyol: 'Espanol',
  'rcd espanyol': 'Espanol',
  'deportivo alaves': 'Alaves',
  'deportivo alavés': 'Alaves',
  'real oviedo': 'Oviedo',
  'inter milan': 'Inter',
  internazionale: 'Inter',
  'ac milan': 'Milan',
  'hellas verona': 'Verona',
  'bayern münchen': 'Bayern Munich',
  'fc bayern münchen': 'Bayern Munich',
  'borussia dortmund': 'Dortmund',
  'bayer leverkusen': 'Leverkusen',
  'bayer 04 leverkusen': 'Leverkusen',
  'borussia monchengladbach': "M'gladbach",
  'borussia mönchengladbach': "M'gladbach",
  "borussia m'gladbach": "M'gladbach",
  'eintracht frankfurt': 'Ein Frankfurt',
  '1. fc köln': 'FC Koln',
  'fc köln': 'FC Koln',
  'fc cologne': 'FC Koln',
  'köln': 'FC Koln',
  '1. fsv mainz 05': 'Mainz',
  'fsv mainz 05': 'Mainz',
  'mainz 05': 'Mainz',
  '1. fc union berlin': 'Union Berlin',
  'fc st. pauli': 'St Pauli',
  'st. pauli': 'St Pauli',
  'hamburger sv': 'Hamburg',
  '1. fc heidenheim': 'Heidenheim',
  '1. fc heidenheim 1846': 'Heidenheim',
  'sc paderborn 07': 'Paderborn',
  'fc schalke 04': 'Schalke 04',
  'paris saint-germain': 'Paris SG',
  'paris saint germain': 'Paris SG',
  psg: 'Paris SG',
  'olympique marseille': 'Marseille',
  'olympique de marseille': 'Marseille',
  'olympique lyonnais': 'Lyon',
  'as monaco': 'Monaco',
  'sporting cp': 'Sp Lisbon',
  'sporting lisbon': 'Sp Lisbon',
  'sporting clube de portugal': 'Sp Lisbon',
  'fc porto': 'Porto',
  'sl benfica': 'Benfica',
  'psv eindhoven': 'PSV Eindhoven',
  psv: 'PSV Eindhoven',
  'az alkmaar': 'AZ Alkmaar',
  'sporting braga': 'Braga',
  'sc braga': 'Braga',
  'bodø/glimt': 'Bodo/Glimt',
  'bodo/glimt': 'Bodo/Glimt',
  'fk bodø/glimt': 'Bodo/Glimt',
  'rosenborg bk': 'Rosenborg',
  'molde fk': 'Molde',
  'sk brann': 'Brann',
  'viking fk': 'Viking',
  'lillestrøm': 'Lillestrom',
  'lillestrøm sk': 'Lillestrom',
  'tromsø': 'Tromso',
  'tromsø il': 'Tromso',
  'strømsgodset': 'Stromsgodset',
  'sarpsborg 08': 'Sarpsborg 08',
  'sarpsborg fk': 'Sarpsborg 08',
  'ham-kam': 'HamKam',
  hamarkameratene: 'HamKam',
};

/** Full names for football-data.co.uk's short forms, for showing in the app. */
const DISPLAY: Record<string, string> = {
  'Man City': 'Manchester City',
  'Man United': 'Manchester United',
  "Nott'm Forest": 'Nottingham Forest',
  Tottenham: 'Tottenham Hotspur',
  Newcastle: 'Newcastle United',
  'West Ham': 'West Ham United',
  Brighton: 'Brighton & Hove Albion',
  Leeds: 'Leeds United',
  Wolves: 'Wolverhampton',
  'Ath Madrid': 'Atlético Madrid',
  'Ath Bilbao': 'Athletic Club',
  Betis: 'Real Betis',
  Sociedad: 'Real Sociedad',
  Celta: 'Celta Vigo',
  Vallecano: 'Rayo Vallecano',
  Espanol: 'Espanyol',
  Alaves: 'Alavés',
  Oviedo: 'Real Oviedo',
  Inter: 'Inter Milan',
  Milan: 'AC Milan',
  Verona: 'Hellas Verona',
  Dortmund: 'Borussia Dortmund',
  Leverkusen: 'Bayer Leverkusen',
  "M'gladbach": "Borussia M'gladbach",
  'Ein Frankfurt': 'Eintracht Frankfurt',
  'FC Koln': '1. FC Köln',
  Mainz: 'Mainz 05',
  Hamburg: 'Hamburger SV',
  'Paris SG': 'Paris Saint-Germain',
  'Sp Lisbon': 'Sporting CP',
  'Bodo/Glimt': 'Bodø/Glimt',
  Lillestrom: 'Lillestrøm',
  Tromso: 'Tromsø',
  Stromsgodset: 'Strømsgodset',
  Valerenga: 'Vålerenga',
  Fredrikstad: 'Fredrikstad',
};
export const displayName = (fd: string) => DISPLAY[fd] ?? fd;

/**
 * The football-data.co.uk name of a team, chosen among `candidates` (the teams of the right
 * division). Returns undefined when no candidate is a convincing match.
 */
export function fdTeam(name: string, candidates: Iterable<string>): string | undefined {
  const list = [...candidates];
  const lower = name.trim().toLowerCase();
  const alias = ALIAS[lower];
  if (alias && list.includes(alias)) return alias;
  const exact = list.find((c) => c.toLowerCase() === lower);
  if (exact) return exact;
  let best: string | undefined,
    bestScore = 0,
    second = 0;
  for (const c of list) {
    const s = Math.max(nameSim(name, c), alias ? nameSim(alias, c) : 0);
    if (s > bestScore) {
      second = bestScore;
      bestScore = s;
      best = c;
    } else if (s > second) second = s;
  }
  return bestScore >= 0.5 && bestScore > second ? best : undefined;
}

// ---------- football-data.co.uk ----------
const BOOKS_1X2 = ['B365', 'BFD', 'BV', 'BW', 'PP', 'SKB', 'PS'];

/** Bookmaker prices of one fixtures.csv row as the app's selections (via the consensus code). */
export function fdPrices(r: Record<string, string>): Priced {
  const raw: RawOdds = new Map();
  let books = 0;
  for (const b of BOOKS_1X2) {
    const h = num(r[`${b}H`]),
      d = num(r[`${b}D`]),
      a = num(r[`${b}A`]);
    if (!h || !d || !a) continue;
    books++;
    addRaw(raw, key1x2('H'), h);
    addRaw(raw, key1x2('D'), d);
    addRaw(raw, key1x2('A'), a);
  }
  if (!books) {
    const h = num(r.AvgH),
      d = num(r.AvgD),
      a = num(r.AvgA);
    if (h && d && a) {
      addRaw(raw, key1x2('H'), h);
      addRaw(raw, key1x2('D'), d);
      addRaw(raw, key1x2('A'), a);
    }
  }
  for (const b of ['B365', 'Avg', 'P']) {
    const o = num(r[`${b}>2.5`]),
      u = num(r[`${b}<2.5`]);
    if (o && u) {
      addRaw(raw, keyOU(2.5, 'O'), o);
      addRaw(raw, keyOU(2.5, 'U'), u);
    }
  }
  const line = num(r.AHh);
  if (line !== undefined && Math.abs(line * 4 - Math.round(line * 4)) < 1e-9)
    for (const b of ['B365', 'Avg', 'P']) {
      const h = num(r[`${b}AHH`]),
        a = num(r[`${b}AHA`]);
      if (h && a) {
        addRaw(raw, keyAH('H', line), h);
        addRaw(raw, keyAH('A', -line), a);
      }
    }
  return buildSelections(raw);
}

/** Finished matches from a season file (main leagues format). */
export function parseFdResults(text: string, dv: string): FdMatch[] {
  const out: FdMatch[] = [];
  for (const r of parseCsv(text)) {
    const hg = num(r.FTHG ?? r.HG),
      ag = num(r.FTAG ?? r.AG);
    const h = r.HomeTeam ?? r.Home,
      a = r.AwayTeam ?? r.Away;
    if (hg === undefined || ag === undefined || !h || !a || !r.Date) continue;
    const t = ukTime(r.Date, r.Time);
    if (!isFinite(t)) continue;
    const m: FdMatch = { dv, t, h, a, hg, ag };
    const hx = num(r.HxG),
      ax = num(r.AxG);
    if (hx !== undefined && ax !== undefined) {
      m.hx = hx;
      m.ax = ax;
    }
    const hc = num(r.HC),
      ac = num(r.AC);
    if (hc !== undefined && ac !== undefined) m.c = [hc, ac];
    const hy = num(r.HY),
      ay = num(r.AY);
    if (hy !== undefined && ay !== undefined) m.k = [hy + (num(r.HR) ?? 0), ay + (num(r.AR) ?? 0)];
    const hst = num(r.HST),
      ast = num(r.AST);
    if (hst !== undefined && ast !== undefined) m.s = [hst, ast];
    out.push(m);
  }
  return out;
}

export const fdMatchId = (m: { dv: string; t: number; h: string; a: string }) => `${m.dv}:${new Date(m.t).toISOString().slice(0, 10)}:${m.h}:${m.a}`;

/** Upcoming fixtures with prices (fixtures.csv, or new_league_fixtures.csv for Norway). */
export function parseFdFixtures(text: string, now: number): FdUpcoming[] {
  const out: FdUpcoming[] = [];
  for (const r of parseCsv(text)) {
    const dv = r.Div ?? (r.Country === 'Norway' && r.League === 'Eliteserien' ? 'NOR' : undefined);
    if (!dv) continue;
    const h = r.HomeTeam ?? r.Home,
      a = r.AwayTeam ?? r.Away;
    const t = ukTime(r.Date ?? '', r.Time);
    if (!h || !a || !isFinite(t) || t <= now) continue;
    out.push({ dv, t, h, a, priced: fdPrices(r) });
  }
  return out;
}

// ---------- Fantasy Premier League ----------
export interface FplPlayer {
  id: string; // "fpl:<element id>"
  name: string;
  share: number;
  /** Expected cards per appearance. */
  card: number;
}

export interface FplFixture {
  id: number;
  kickoff: number;
  h: string; // football-data team names
  a: string;
  started: boolean;
  finished: boolean;
  /** No date any more (postponed). */
  postponed?: boolean;
  score?: { home: number; away: number };
  goals?: Record<string, number>;
  played?: string[];
  booked?: string[];
  cards?: { home: number; away: number };
}

export interface FplData {
  /** Likely players per team (football-data team name), with their share of the team's goals. */
  teams: Map<string, FplPlayer[]>;
  fixtures: FplFixture[];
}

const POS_PRIOR: Record<number, number> = { 1: 0, 2: 0.045, 3: 0.13, 4: 0.33 }; // goals per 90
const CARD_PRIOR: Record<number, number> = { 1: 0.04, 2: 0.17, 3: 0.19, 4: 0.12 }; // cards per 90
const PRIOR_GAMES = 6;

/**
 * Parse the FPL data: `boot` = /bootstrap-static/, `fixtures` = /fixtures/, `lives` = /event/N/live/
 * of the last few game weeks (minutes per match, for who played and who is a regular).
 */
export function parseFpl(boot: any, fixtures: any[], lives: any[], fdNames: Iterable<string>, now: number): FplData {
  const names = [...fdNames];
  const teamName = new Map<number, string>();
  for (const t of boot?.teams ?? []) {
    const n = fdTeam(String(t.name), names) ?? fdTeam(String(t.short_name ?? ''), names) ?? String(t.name);
    teamName.set(Number(t.id), n);
  }
  // minutes per (fixture, element) from the live files
  const mins = new Map<number, Map<number, number>>();
  for (const live of lives)
    for (const el of live?.elements ?? [])
      for (const ex of el.explain ?? []) {
        const m = (ex.stats ?? []).find((s: any) => s.identifier === 'minutes');
        if (!m) continue;
        if (!mins.has(ex.fixture)) mins.set(ex.fixture, new Map());
        mins.get(ex.fixture)!.set(Number(el.id), Number(m.value) || 0);
      }

  const elTeam = new Map<number, number>();
  for (const e of boot?.elements ?? []) elTeam.set(Number(e.id), Number(e.team));

  // team goals per game this season
  const tg = new Map<number, { g: number; n: number }>();
  const fx: FplFixture[] = [];
  for (const f of fixtures ?? []) {
    const kickoff = Date.parse(f.kickoff_time);
    if (!isFinite(kickoff)) {
      fx.push({ id: Number(f.id), kickoff: NaN, h: teamName.get(f.team_h) ?? '', a: teamName.get(f.team_a) ?? '', started: false, finished: false, postponed: true });
      continue;
    }
    const done = !!(f.finished || f.finished_provisional);
    const out: FplFixture = { id: Number(f.id), kickoff, h: teamName.get(f.team_h) ?? '', a: teamName.get(f.team_a) ?? '', started: !!f.started, finished: done };
    if (done && f.team_h_score != null && f.team_a_score != null) {
      out.score = { home: Number(f.team_h_score), away: Number(f.team_a_score) };
      for (const [team, g] of [
        [f.team_h, out.score.home],
        [f.team_a, out.score.away],
      ] as [number, number][]) {
        const x = tg.get(team) ?? { g: 0, n: 0 };
        x.g += g;
        x.n++;
        tg.set(team, x);
      }
      const stat = (id: string) => (f.stats ?? []).find((s: any) => s.identifier === id);
      const goals: Record<string, number> = {};
      for (const side of ['h', 'a'])
        for (const x of stat('goals_scored')?.[side] ?? []) goals[`fpl:${x.element}`] = (goals[`fpl:${x.element}`] ?? 0) + (Number(x.value) || 0);
      out.goals = goals;
      const count = (id: string, side: string) => (stat(id)?.[side] ?? []).reduce((s: number, x: any) => s + (Number(x.value) || 0), 0);
      out.cards = { home: count('yellow_cards', 'h') + count('red_cards', 'h'), away: count('yellow_cards', 'a') + count('red_cards', 'a') };
      out.booked = [...new Set(['yellow_cards', 'red_cards'].flatMap((id) => ['h', 'a'].flatMap((side) => (stat(id)?.[side] ?? []).map((x: any) => `fpl:${x.element}`))))];
      const m = mins.get(out.id);
      if (m) out.played = [...m.entries()].filter(([el, v]) => v > 0 && (elTeam.get(el) === f.team_h || elTeam.get(el) === f.team_a)).map(([el]) => `fpl:${el}`);
    }
    fx.push(out);
  }

  // recent appearances and minutes per player (last few game weeks)
  const recent = new Map<number, { apps: number; min: number }>();
  for (const m of mins.values())
    for (const [el, v] of m) {
      if (v <= 0) continue;
      const r = recent.get(el) ?? { apps: 0, min: 0 };
      r.apps++;
      r.min += v;
      recent.set(el, r);
    }

  const teams = new Map<string, FplPlayer[]>();
  for (const e of boot?.elements ?? []) {
    const pos = Number(e.element_type);
    if (!(pos in POS_PRIOR)) continue;
    if (['i', 's', 'u', 'n'].includes(e.status)) continue;
    if (e.chance_of_playing_next_round != null && Number(e.chance_of_playing_next_round) < 75) continue;
    const r = recent.get(Number(e.id));
    if (!r) continue; // not playing lately
    const minutes = Number(e.minutes) || 0;
    const xg = Number(e.expected_goals) || 0;
    const goals = Number(e.goals_scored) || 0;
    const per90 = (0.6 * xg + 0.4 * goals + POS_PRIOR[pos] * PRIOR_GAMES) / (minutes / 90 + PRIOR_GAMES);
    const perApp = per90 * (Math.min(90, r.min / r.apps) / 90);
    const team = tg.get(Number(e.team));
    const teamPerGame = ((team?.g ?? 0) + 1.35 * 3) / ((team?.n ?? 0) + 3);
    const share = Math.min(0.6, perApp / teamPerGame);
    const avgMin = Math.min(90, r.min / r.apps);
    if (avgMin < 15) continue; // rarely more than a few minutes
    const cards = (Number(e.yellow_cards) || 0) + (Number(e.red_cards) || 0);
    const card = ((cards + CARD_PRIOR[pos] * PRIOR_GAMES) / (minutes / 90 + PRIOR_GAMES)) * (avgMin / 90);
    const name = teamName.get(Number(e.team));
    if (!name) continue;
    const list = teams.get(name) ?? [];
    list.push({ id: `fpl:${e.id}`, name: String(e.web_name || `${e.first_name} ${e.second_name}`), share: Math.round(share * 1e4) / 1e4, card: Math.round(card * 1e4) / 1e4 });
    teams.set(name, list);
  }
  for (const [k, list] of teams) teams.set(k, list.sort((x, y) => y.share - x.share).slice(0, 20));
  void now;
  return { teams, fixtures: fx };
}

// ---------- download ----------
export interface OpenData {
  upcoming: FdUpcoming[];
  /** Team names per division (from the results). */
  teams: Map<string, Set<string>>;
  fpl?: FplData;
  log: string[];
}

/**
 * Download what is due. `resultsDue`: matches are waiting for results, so the season files are
 * read every 2 hours instead of every 6.
 */
export async function loadOpenData(http: HttpGet, state: OpenState, now: number, resultsDue = true): Promise<OpenData> {
  const lines: string[] = [];
  const log = (m: string) => lines.push(m);
  const add = (m: FdMatch) => {
    state.fd[fdMatchId(m)] = m;
  };
  const cur = seasonCode(now);
  // past seasons stored before shots on target were read: load them once more
  if (!state.shots) {
    state.seasons = [];
    state.shots = true;
  }
  let resultsOk = 0;
  const readCurrent = now - (state.resultsAt ?? 0) > (resultsDue ? 2 : 6) * H - 10 * 60_000;
  for (const { dv } of FD_DIVS) {
    for (const s of [seasonCode(now, 2), seasonCode(now, 1), cur]) {
      const tag = `${dv}:${s}`;
      if (s !== cur && state.seasons.includes(tag)) continue;
      if (s === cur && !readCurrent) continue;
      try {
        const rows = parseFdResults(await http(`${FD}/mmz4281/${s}/${dv}.csv`), dv);
        rows.forEach(add);
        if (s !== cur) state.seasons.push(tag);
        resultsOk++;
      } catch (e: any) {
        log(`football-data ${tag}: ${e?.message ?? e}`);
      }
    }
  }
  if (readCurrent && resultsOk) state.resultsAt = now;
  // Norway: one big file with every season; twice a day is plenty
  if (now - (state.norAt ?? 0) > (resultsDue ? 6 : 11) * H) {
    try {
      const rows = parseFdResults(await http(`${FD}/new/NOR.csv`), 'NOR').filter((m) => now - m.t < KEEP_DAYS * D);
      rows.forEach(add);
      state.norAt = now;
    } catch (e: any) {
      log(`football-data NOR: ${e?.message ?? e}`);
    }
  }
  for (const [id, m] of Object.entries(state.fd)) if (now - m.t > KEEP_DAYS * D) delete state.fd[id];

  const teams = new Map<string, Set<string>>();
  for (const m of Object.values(state.fd)) {
    if (now - m.t > 400 * D) continue;
    if (!teams.has(m.dv)) teams.set(m.dv, new Set());
    teams.get(m.dv)!.add(m.h).add(m.a);
  }

  const upcoming: FdUpcoming[] = [];
  for (const file of ['fixtures.csv', 'new_league_fixtures.csv']) {
    try {
      const list = parseFdFixtures(await http(`${FD}/${file}`), now).filter((u) => u.dv === 'NOR' || FD_DIVS.some((d) => d.dv === u.dv));
      for (const u of list) {
        if (!teams.has(u.dv)) teams.set(u.dv, new Set());
        teams.get(u.dv)!.add(u.h).add(u.a);
      }
      upcoming.push(...list);
    } catch (e: any) {
      log(`football-data ${file}: ${e?.message ?? e}`);
    }
  }
  log(`football-data.co.uk: ${Object.keys(state.fd).length} past matches (${resultsOk} files), ${upcoming.length} upcoming with prices`);

  let fpl: FplData | undefined;
  try {
    const boot = JSON.parse(await http(`${FPL}/bootstrap-static/`));
    const fixtures = JSON.parse(await http(`${FPL}/fixtures/`));
    // the current game week (if started) and the three before it
    const started = ((boot?.events ?? []) as any[]).filter((e) => Date.parse(e.deadline_time) < now).map((e) => Number(e.id));
    const lives: any[] = [];
    for (const id of started.slice(-4)) {
      try {
        lives.push(JSON.parse(await http(`${FPL}/event/${id}/live/`)));
      } catch (e: any) {
        log(`Fantasy Premier League week ${id}: ${e?.message ?? e}`);
      }
    }
    fpl = parseFpl(boot, fixtures, lives, teams.get('E0') ?? [], now);
    log(`Fantasy Premier League: ${[...fpl.teams.values()].reduce((s, l) => s + l.length, 0)} likely scorers in ${fpl.teams.size} teams`);
  } catch (e: any) {
    log(`Fantasy Premier League: ${e?.message ?? e}`);
  }
  return { upcoming, teams, fpl, log: lines };
}
