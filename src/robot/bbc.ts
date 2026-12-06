// BBC Sport's public scores feed: kick-off times, live status and final scores for every league
// the app covers. Web pages may read it (CORS), and it refreshes within seconds, so the app uses
// it to settle score-based selections right after the final whistle. It has no line-ups, so
// goalscorer, corner and card selections still wait for the robot's match details.
import type { Fixture, LeagueCode } from '../core/types';
import { nameSim } from './espn';

export const BBC_SCORES = 'https://web-cdn.api.bbci.co.uk/wc-poll-data/container/sport-data-scores-fixtures';

export const BBC_TOURNAMENT: Record<LeagueCode, string> = {
  EPL: 'premier-league',
  UCL: 'champions-league',
  LALIGA: 'spanish-la-liga',
  SERIEA: 'italian-serie-a',
  BUNDES: 'german-bundesliga',
  ELITE: 'norwegian-tippeligaen',
};

export interface BbcEvent {
  id: string;
  kickoff: number;
  home: string;
  away: string;
  status: 'scheduled' | 'live' | 'finished' | 'postponed' | 'other';
  /** Regular-time score; only for matches that ended after 90 minutes (not extra time or penalties). */
  score?: { home: number; away: number };
}

/** Request URL for one league between two UTC days (yyyy-mm-dd, inclusive). */
export function bbcUrl(league: LeagueCode, from: string, to: string): string {
  const q = new URLSearchParams({
    selectedEndDate: to,
    selectedStartDate: from,
    todayDate: to,
    urn: `urn:bbc:sportsdata:football:tournament:${BBC_TOURNAMENT[league]}`,
    useSdApi: 'false',
  });
  return `${BBC_SCORES}?${q}`;
}

const int = (x: unknown) => (typeof x === 'string' && /^\d+$/.test(x) ? Number(x) : typeof x === 'number' && Number.isInteger(x) ? x : undefined);

export function parseBbc(json: any): BbcEvent[] {
  const out: BbcEvent[] = [];
  for (const g of json?.eventGroups ?? [])
    for (const sg of g?.secondaryGroups ?? [])
      for (const e of sg?.events ?? []) {
        const kickoff = Date.parse(e?.startDateTime ?? e?.date?.iso ?? '');
        const home = e?.home?.fullName,
          away = e?.away?.fullName;
        if (!e?.id || !Number.isFinite(kickoff) || !home || !away) continue;
        const label = String(e?.periodLabel?.value ?? '');
        const ev: BbcEvent = {
          id: String(e.id),
          kickoff,
          home,
          away,
          status: e.status === 'PreEvent' ? 'scheduled' : e.status === 'MidEvent' ? 'live' : e.status === 'Postponed' ? 'postponed' : e.status === 'PostEvent' ? 'finished' : 'other',
        };
        if (ev.status === 'finished') {
          // only a plain full-time result: no extra time or penalties, and a confirmed score
          const h = int(e.home?.runningScores?.fulltime),
            a = int(e.away?.runningScores?.fulltime);
          const confirmed = int(e.home?.score) === h && int(e.away?.score) === a;
          const extra = e.home?.runningScores?.extratime !== undefined || e.home?.runningScores?.penaltyShootout !== undefined;
          if (label === 'FT' && h !== undefined && a !== undefined && confirmed && !extra) ev.score = { home: h, away: a };
          else ev.status = 'other';
        }
        out.push(ev);
      }
  return out;
}

/**
 * The event that is this fixture: both team names must match and the kick-off be within 6 hours.
 * Returns undefined when nothing matches or two events match equally well.
 */
export function findBbcEvent<E extends { id: string; kickoff: number; home: string; away: string }>(f: Pick<Fixture, 'kickoff' | 'home' | 'away'>, events: E[]): E | undefined {
  let best: E | undefined,
    bestScore = 0,
    tie = false;
  for (const e of events) {
    if (Math.abs(e.kickoff - f.kickoff) > 6 * 3600_000) continue;
    const h = nameSim(f.home.name, e.home),
      a = nameSim(f.away.name, e.away);
    if (h < 0.5 || a < 0.5) continue;
    const s = h + a - Math.abs(e.kickoff - f.kickoff) / (24 * 3600_000);
    if (s > bestScore + 1e-9) {
      best = e;
      bestScore = s;
      tie = false;
    } else if (Math.abs(s - bestScore) <= 1e-9 && e.id !== best?.id) tie = true;
  }
  return tie ? undefined : best;
}
