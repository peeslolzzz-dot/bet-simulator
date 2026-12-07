// The daily challenge: the same five matches for everyone each day, a home win, draw or away win
// pick for each, and a score out of five to share. The robot chooses the matches once a day
// (published in live.json as `challenges`), so every player gets the same ones.
import { isBigMatch, PRIORITY } from './big';
import type { Fixture } from './types';

export type Pick = 'H' | 'D' | 'A';
/** Challenge day (UK date, "2026-12-08") → fixture ids in kick-off order. */
export type Challenges = Record<string, string[]>;

const H = 3600_000;
const TZ = 'Europe/London';
/** The first challenge; numbers count from here (#1). */
const FIRST_DAY = '2026-12-07';
export const CHALLENGE_SIZE = 5;

export const challengeDay = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
const ukHour = (t: number) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(t));
export const challengeNumber = (day: string) => Math.round((Date.parse(day) - Date.parse(FIRST_DAY)) / (24 * H)) + 1;

/**
 * Today's five, chosen from 05:00 UK time: the biggest priced matches still to kick off before
 * 05:00 the next morning (the next 36 hours on quiet days), in kick-off order.
 */
export function pickChallenge(list: Fixture[], now: number): string[] | null {
  if (ukHour(now) < 5) return null;
  const open = list.filter((f) => f.status === 'scheduled' && !f.ref?.hiddenBy && f.kickoff > now + 0.5 * H && f.selections.some((s) => s.key === '1X2:H'));
  const today = challengeDay(now);
  const tonight = open.filter((f) => challengeDay(f.kickoff - 5 * H) === today);
  const pool = tonight.length >= 3 ? tonight : open.filter((f) => f.kickoff < now + 36 * H);
  if (pool.length < 3) return null;
  const rank = (f: Fixture) => (isBigMatch(f) ? 0 : 100) + (PRIORITY.includes(f.league) ? PRIORITY.indexOf(f.league) : 50);
  return [...pool]
    .sort((a, b) => rank(a) - rank(b) || a.kickoff - b.kickoff)
    .slice(0, CHALLENGE_SIZE)
    .sort((a, b) => a.kickoff - b.kickoff)
    .map((f) => f.id);
}

export const resultOf = (f: Fixture): Pick | undefined =>
  f.status === 'finished' && f.score ? (f.score.home > f.score.away ? 'H' : f.score.home < f.score.away ? 'A' : 'D') : undefined;

export type Mark = 'win' | 'loss' | 'void' | 'open' | 'missed';

/** How each pick did: void for a match that was not played, missed for no pick before kick-off. */
export function marks(fixtures: (Fixture | undefined)[], picks: Record<string, Pick>, now: number): Mark[] {
  return fixtures.map((f) => {
    if (!f || f.status === 'postponed' || f.status === 'cancelled' || f.status === 'abandoned') return 'void';
    const p = picks[f.id];
    const r = resultOf(f);
    if (!p) return f.kickoff <= now ? 'missed' : 'open';
    if (!r) return 'open';
    return p === r ? 'win' : 'loss';
  });
}

/** "Pitchwise Daily #3 ⚽ 4/5" with one square per match, for the group chat. */
export function shareText(day: string, m: Mark[], site: string): string {
  const icon: Record<Mark, string> = { win: '🟩', loss: '🟥', void: '⬜', open: '⬛', missed: '⬛' };
  const counted = m.filter((x) => x !== 'void').length;
  return `Pitchwise Daily #${challengeNumber(day)} ⚽ ${m.filter((x) => x === 'win').length}/${counted}\n${m.map((x) => icon[x]).join('')}\n${site}`;
}

/** Days in a row (up to the latest) with at least one pick. */
export function streak(days: string[], played: (day: string) => boolean): number {
  let n = 0;
  for (const d of [...days].sort().reverse()) {
    if (!played(d)) break;
    n++;
  }
  return n;
}
