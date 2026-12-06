// BBC Sport's public scores feed: kick-off times, live status and final scores for every league
// the app covers. Web pages may read it (CORS), and it refreshes within seconds, so the app uses
// it to settle score-based selections right after the final whistle. It has no line-ups, so
// goalscorer, corner and card selections still wait for the robot's match details.
import { parseMinute } from '../core/inplay';
import type { Fixture, LeagueCode, LiveInfo, TimelineEvent } from '../core/types';
import { nameSim } from './espn';

export const BBC_SCORES = 'https://web-cdn.api.bbci.co.uk/wc-poll-data/container/sport-data-scores-fixtures';

/** BBC's competition names; several for national teams (friendlies and the European competitions). */
export const BBC_TOURNAMENT: Record<LeagueCode, string | string[]> = {
  EPL: 'premier-league',
  UCL: 'champions-league',
  UEL: 'europa-league',
  UECL: 'europa-conference-league',
  LALIGA: 'spanish-la-liga',
  SERIEA: 'italian-serie-a',
  BUNDES: 'german-bundesliga',
  LIGUE1: 'french-ligue-one',
  CHAMP: 'championship',
  INTL: ['international-friendlies', 'nations-league'],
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
  /** While the match is on: minute, score and red cards (without the time it was read). */
  live?: Omit<LiveInfo, 'at'>;
  /** Goals and red cards with their minutes. */
  timeline: TimelineEvent[];
}

/**
 * Request URL for one league on one day (yyyy-mm-dd). The feed refuses (HTTP 400) most ranges of
 * days that reach today and any "today" that is not today, so the app always asks one day at a time.
 */
export function bbcUrl(league: LeagueCode, date: string, today = new Date().toISOString().slice(0, 10)): string {
  return bbcUrls(league, date, today)[0];
}

/** BBC's name for a national team ("Republic of Ireland" → "republic-of-ireland"). */
export const bbcTeam = (name: string) =>
  name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * One request URL per BBC competition of the league. National teams can also be asked for one
 * team at a time (`teams`), which covers any competition (BBC's qualifier names change each time).
 */
export function bbcUrls(league: LeagueCode, date: string, today = new Date().toISOString().slice(0, 10), teams: string[] = []): string[] {
  const d = date > today ? today : date;
  const urns = [
    ...([] as string[]).concat(BBC_TOURNAMENT[league]).map((slug) => `tournament:${slug}`),
    ...(league === 'INTL' ? [...new Set(teams.map(bbcTeam))].map((t) => `team:${t}`) : []),
  ];
  return urns.map((urn) => {
    const q = new URLSearchParams({
      selectedEndDate: d,
      selectedStartDate: d,
      todayDate: today,
      urn: `urn:bbc:sportsdata:football:${urn}`,
      useSdApi: 'false',
    });
    return `${BBC_SCORES}?${q}`;
  });
}

/** The days to ask for matches kicking off at these times (UK days; a day either side near midnight). */
export function bbcDays(kickoffs: number[], today = new Date().toISOString().slice(0, 10)): string[] {
  const out = new Set<string>();
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  for (const k of kickoffs) for (const t of [k - 2 * 3600_000, k, k + 2 * 3600_000]) if (day(t) <= today) out.add(day(t));
  return [...out].sort();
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
        // goals and red cards by minute, from the players' actions listed under each team
        const timeline: TimelineEvent[] = [];
        let pending = false;
        const reds = { home: 0, away: 0 };
        for (const side of ['home', 'away'] as const)
          for (const a of e?.[side]?.actions ?? []) {
            if (a?.actionType === 'goal-unconfirmed') pending = true;
            for (const x of a?.actions ?? []) {
              const m = parseMinute(String(x?.timeLabel?.value ?? ''))?.minute;
              const type = String(x?.type ?? '');
              if (a?.actionType === 'goal' && m !== undefined) timeline.push({ m, k: 'g' });
              if (a?.actionType === 'card' && /red|two yellow/i.test(type)) {
                reds[side]++;
                if (m !== undefined) timeline.push({ m, k: 'r' });
              }
            }
          }
        timeline.sort((x, y) => x.m - y.m);
        const ev: BbcEvent = {
          timeline,
          id: String(e.id),
          kickoff,
          home,
          away,
          status: e.status === 'PreEvent' ? 'scheduled' : e.status === 'MidEvent' ? 'live' : e.status === 'Postponed' ? 'postponed' : e.status === 'PostEvent' ? 'finished' : 'other',
        };
        if (ev.status === 'live') {
          const h = int(e.home?.scoreUnconfirmed ?? e.home?.score),
            a = int(e.away?.scoreUnconfirmed ?? e.away?.score);
          const min = parseMinute(label);
          const unconfirmed = int(e.home?.score) !== undefined && (int(e.home?.score) !== h || int(e.away?.score) !== a);
          ev.live = {
            minute: min?.minute ?? 0,
            ...(min?.halfTime ? { halfTime: true } : {}),
            ...(!min || pending || unconfirmed || h === undefined || a === undefined ? { suspended: true } : {}),
            score: { home: h ?? 0, away: a ?? 0 },
            reds,
          };
        }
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
