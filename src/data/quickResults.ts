// Settles predictions right after the final whistle. When a match with an open prediction should
// be over, this browser asks BBC Sport's public scores feed (which web pages may read) for the
// final score and stores it. Match result, goals, handicap, both-teams-to-score and correct-score
// selections then settle at once; goalscorer, corner and card selections wait for the robot's
// match details (line-ups, corners, cards).
import type { Fixture, LeagueCode } from '../core/types';
import { bbcUrl, findBbcEvent, parseBbc, type BbcEvent } from '../robot/bbc';
import { db } from './db';

const MIN = 60_000;
const D = 24 * 60 * MIN;
/** A match is worth asking about this long after kick-off (45 + 45 minutes, half-time, stoppage). */
export const QUICK_AFTER_MS = 100 * MIN;
const EVERY_MS = MIN;
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

let lastAt = 0;
let running = false;

/** Ask for final scores of matches with open predictions. Returns how many matches got a result. */
export async function quickResults(now: number, force = false): Promise<number> {
  if (running || (!force && now - lastAt < EVERY_MS)) return 0;
  running = true;
  lastAt = now;
  try {
    const open = await db.bets.where('status').equals('open').filter((b) => b.profile === 'live').toArray();
    const ids = new Set<string>();
    for (const b of open) for (const l of b.legs) if (!l.result && now > l.kickoff + QUICK_AFTER_MS && now - l.kickoff < 4 * D) ids.add(l.fixtureId);
    if (!ids.size) return 0;
    const waiting = (await db.fixtures.bulkGet([...ids])).filter(
      (f): f is Fixture => !!f && (f.status === 'scheduled' || f.status === 'live' || f.status === 'postponed') && now > f.kickoff + QUICK_AFTER_MS,
    );
    if (!waiting.length) return 0;
    const byLeague = new Map<LeagueCode, Fixture[]>();
    for (const f of waiting) byLeague.set(f.league, [...(byLeague.get(f.league) ?? []), f]);
    let found = 0;
    for (const [league, list] of byLeague) {
      const from = day(Math.min(...list.map((f) => f.kickoff)) - D),
        to = day(Math.max(...list.map((f) => f.kickoff)) + D);
      let events: BbcEvent[];
      try {
        const res = await fetch(bbcUrl(league, from, to));
        if (!res.ok) continue;
        events = parseBbc(await res.json());
      } catch {
        continue; // offline or the feed changed: the robot's file still brings results later
      }
      for (const f of list) {
        const e = findBbcEvent(f, events);
        if (!e) continue;
        const cur = await db.fixtures.get(f.id);
        if (!cur || cur.status === 'finished') continue;
        if (e.status === 'finished' && e.score) {
          await db.fixtures.put({ ...cur, status: 'finished', score: e.score, updatedAt: now, ref: { ...cur.ref, bbc: e.id } });
          found++;
        } else if (e.status === 'postponed' && cur.status !== 'postponed') {
          await db.fixtures.put({ ...cur, status: 'postponed', updatedAt: now, ref: { ...cur.ref, bbc: e.id } });
        }
      }
    }
    return found;
  } finally {
    running = false;
  }
}
