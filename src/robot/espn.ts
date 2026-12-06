// Parsing of ESPN's public soccer feed (site.api.espn.com, no key). The feed is unofficial, so
// every field is read defensively: anything unexpected is skipped rather than trusted.
import type { FixtureStatus } from '../core/types';

export const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';

export interface EspnTeam {
  id: string;
  name: string;
}

export interface EspnGoal {
  team: string; // team id
  player?: string; // athlete id
  own: boolean;
  minute: number; // base minute (90 for 90'+3')
  order: number; // clock in seconds when available, for ordering
}

export interface EspnEvent {
  id: string;
  kickoff: number;
  home: EspnTeam;
  away: EspnTeam;
  status: FixtureStatus;
  /** Regular-time score once finished. */
  score?: { home: number; away: number };
  /** Goals from the event details (may be empty if the feed has none). */
  goals: EspnGoal[];
  hasDetails: boolean;
}

const str = (x: unknown) => (x === undefined || x === null ? '' : String(x));
const num = (x: unknown) => {
  const n = Number(x);
  return isFinite(n) ? n : undefined;
};

export function mapStatus(type: any): FixtureStatus {
  const name = str(type?.name).toUpperCase();
  const state = str(type?.state).toLowerCase();
  if (name.includes('POSTPONED') || name.includes('DELAYED')) return 'postponed';
  if (name.includes('CANCEL')) return 'cancelled';
  if (name.includes('ABANDON') || name.includes('SUSPENDED')) return 'abandoned';
  if (name.includes('FORFEIT') || name.includes('AWARDED')) return 'awarded';
  if (type?.completed === true || state === 'post') return 'finished';
  if (state === 'in') return 'live';
  return 'scheduled';
}

const extraTime = (type: any) => /AET|PEN|EXTRA|SHOOTOUT/i.test(str(type?.name)) || /AET|pen/i.test(str(type?.detail) + str(type?.shortDetail));

function baseMinute(clock: any): number {
  const m = /^(\d+)/.exec(str(clock?.displayValue));
  if (m) return Number(m[1]);
  const v = num(clock?.value);
  return v !== undefined ? Math.ceil(v / 60) : 0;
}

export function parseGoals(details: any[]): EspnGoal[] {
  const out: EspnGoal[] = [];
  for (const d of Array.isArray(details) ? details : []) {
    const text = str(d?.type?.text).toLowerCase();
    const scoring = d?.scoringPlay === true || /goal|penalty - scored/.test(text);
    if (!scoring || /missed|saved|disallowed|shootout/.test(text) || d?.shootout === true) continue;
    out.push({
      team: str(d?.team?.id),
      player: d?.athletesInvolved?.[0]?.id !== undefined ? str(d.athletesInvolved[0].id) : undefined,
      own: d?.ownGoal === true || text.includes('own goal'),
      minute: baseMinute(d?.clock),
      order: num(d?.clock?.value) ?? baseMinute(d?.clock) * 60,
    });
  }
  return out.sort((a, b) => a.order - b.order);
}

export function parseEvent(e: any): EspnEvent | null {
  const comp = e?.competitions?.[0];
  const cs: any[] = comp?.competitors ?? [];
  const h = cs.find((c) => c?.homeAway === 'home') ?? cs[0];
  const a = cs.find((c) => c?.homeAway === 'away') ?? cs[1];
  const kickoff = Date.parse(str(e?.date || comp?.date));
  if (!e?.id || !h?.team?.id || !a?.team?.id || !isFinite(kickoff)) return null;
  const type = e?.status?.type ?? comp?.status?.type;
  const status = mapStatus(type);
  const home: EspnTeam = { id: str(h.team.id), name: str(h.team.displayName || h.team.name || h.team.shortDisplayName) };
  const away: EspnTeam = { id: str(a.team.id), name: str(a.team.displayName || a.team.name || a.team.shortDisplayName) };
  const details = comp?.details;
  const goals = parseGoals(details);
  const ev: EspnEvent = { id: str(e.id), kickoff, home, away, status, goals, hasDetails: Array.isArray(details) };
  if (status === 'finished') {
    let hs = num(h.score?.value ?? h.score),
      as = num(a.score?.value ?? a.score);
    if (hs === undefined || as === undefined) return { ...ev, status: 'live' };
    if (extraTime(type)) {
      // markets settle on regular time: count only goals up to the 90th minute (+ stoppage)
      if (!goals.length && hs + as > 0) return { ...ev, status: 'live' }; // can't tell: wait
      hs = goals.filter((g) => g.minute <= 90 && g.team === home.id).length;
      as = goals.filter((g) => g.minute <= 90 && g.team === away.id).length;
    }
    ev.score = { home: hs, away: as };
  }
  return ev;
}

export interface PlayerLine {
  id: string;
  name: string;
  team: string; // team id
  goals: number;
  played: boolean;
}

export interface SummaryStats {
  corners?: Record<string, number>; // team id → corners
  cards?: Record<string, number>; // team id → yellow + red cards
  players: PlayerLine[];
}

const statVal = (stats: any[], name: string) => {
  const s = (Array.isArray(stats) ? stats : []).find((x) => x?.name === name);
  return s ? num(s.value ?? s.displayValue) : undefined;
};

/** Team stats (corners, cards) and who played / scored, from a match summary. */
export function parseSummary(j: any): SummaryStats {
  const out: SummaryStats = { players: [] };
  for (const t of j?.boxscore?.teams ?? []) {
    const id = str(t?.team?.id);
    if (!id) continue;
    const c = statVal(t?.statistics, 'wonCorners');
    const y = statVal(t?.statistics, 'yellowCards');
    const r = statVal(t?.statistics, 'redCards');
    if (c !== undefined) (out.corners ??= {})[id] = c;
    if (y !== undefined || r !== undefined) (out.cards ??= {})[id] = (y ?? 0) + (r ?? 0);
  }
  for (const ro of j?.rosters ?? []) {
    const team = str(ro?.team?.id);
    for (const p of ro?.roster ?? []) {
      const id = str(p?.athlete?.id);
      if (!id || !team) continue;
      const sub = p?.subbedIn;
      const played = p?.starter === true || sub === true || sub?.didSub === true;
      out.players.push({ id, name: str(p?.athlete?.displayName || p?.athlete?.fullName), team, goals: statVal(p?.stats, 'totalGoals') ?? 0, played });
    }
  }
  return out;
}

// ---------- matching names from other sources (The Odds API) ----------
const STOP = new Set(['fc', 'afc', 'cf', 'sc', 'ac', 'ssc', 'club', 'de', 'the', 'and', 'calcio', 'football', 'futbol', 'cd', 'ud', 'rc', 'sv', 'vfl', 'vfb', 'tsg', 'fk', 'if', 'bk', 'sk', 'il', '1', '04', '05', '1899', '1846', '1907', '1909']);

export function nameTokens(s: string): string[] {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/å/g, 'a')
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP.has(w));
}

/** 0..1 similarity of two team names (shared words, allowing prefixes such as Wolves/Wolverhampton). */
export function nameSim(a: string, b: string): number {
  const A = nameTokens(a),
    B = nameTokens(b);
  if (!A.length || !B.length) return 0;
  let hit = 0;
  for (const x of A) if (B.some((y) => x === y || (x.length >= 4 && y.length >= 4 && (x.startsWith(y.slice(0, 4)) || y.startsWith(x.slice(0, 4)))))) hit++;
  return hit / Math.min(A.length, B.length);
}
