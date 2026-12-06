// Live scores for in-play predictions, read by this browser straight from BBC Sport's public
// scores feed (web pages may read it; no key, no daily limit). While a covered match is on, it is
// polled every 10 seconds and the in-play prices are worked out here from the pre-match model,
// the score, the minute and red cards (see core/inplay.ts). When the match ends, the final score
// and the goal / red-card timeline are stored so in-play predictions settle at once.
import { create } from 'zustand';
import { withLive } from '../core/inplay';
import type { Fixture, LeagueCode, LiveInfo } from '../core/types';
import { bbcDays, bbcUrls, findBbcEvent, parseBbc, type BbcEvent } from '../robot/bbc';
import { db } from './db';

const MIN = 60_000;
export const LIVE_POLL_MS = 10_000;
/** A match is polled from kick-off until this long after it (extra breaks, long stoppages). */
const LIVE_WINDOW_MS = 150 * MIN;
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

interface LiveStore {
  map: Record<string, LiveInfo>;
  set: (m: Record<string, LiveInfo>) => void;
}
export const useLive = create<LiveStore>((set) => ({ map: {}, set: (map) => set({ map }) }));

/** The fixture as it is right now, with in-play prices if the match is on. */
export function liveFixture(fx: Fixture, now = Date.now()): Fixture {
  return withLive(fx, useLive.getState().map[fx.id], now);
}

/** Fixtures worth polling: kicked off, not over, within the live window. */
export function liveCandidates(list: Fixture[], now: number): Fixture[] {
  return list.filter((f) => (f.status === 'scheduled' || f.status === 'live') && f.kickoff <= now + MIN && now - f.kickoff < LIVE_WINDOW_MS && f.model);
}

let running: Promise<number> | null = null;

/** Read the live state of these fixtures once (one request per league). Returns how many ended. */
export function pollLive(list: Fixture[], now = Date.now()): Promise<number> {
  if (running) return running;
  running = poll(list, now).finally(() => {
    running = null;
  });
  return running;
}

async function poll(list: Fixture[], now: number): Promise<number> {
  let ended = 0;
  const want = liveCandidates(list, now);
  const next: Record<string, LiveInfo> = {};
  const prev = useLive.getState().map;
  const byLeague = new Map<LeagueCode, Fixture[]>();
  for (const f of want) byLeague.set(f.league, [...(byLeague.get(f.league) ?? []), f]);
  await Promise.all(
    [...byLeague].map(async ([league, fxs]) => {
      // without an answer the last state is kept; it goes stale and the prices are suspended
      const keep = () => fxs.forEach((f) => prev[f.id] && (next[f.id] = prev[f.id]));
      const events = await fetchDays(league, bbcDays(fxs.map((f) => f.kickoff), day(now)), day(now), fxs.map((f) => f.home.name));
      if (!events) return keep(); // offline or refused
      const at = Date.now();
      for (const f of fxs) {
        const e = findBbcEvent(f, events);
        if (!e) continue;
        if (e.status === 'live' && e.live) next[f.id] = { ...e.live, at };
        else if (e.status === 'finished' && e.score && (await storeFinal(f.id, e, at))) ended++;
        else if (e.status === 'postponed') {
          const cur = await db.fixtures.get(f.id);
          if (cur && cur.status === 'scheduled') await db.fixtures.put({ ...cur, status: 'postponed', updatedAt: at, ref: { ...cur.ref, bbc: e.id } });
        }
      }
    }),
  );
  useLive.getState().set(next);
  return ended;
}

/** BBC events for one league on these days (one request a day; the feed refuses ranges). */
export async function fetchDays(league: LeagueCode, days: string[], today: string, teams: string[] = []): Promise<BbcEvent[] | null> {
  const lists = await Promise.all(
    days.flatMap((d) =>
      bbcUrls(league, d, today, teams).map(async (url) => {
        try {
          const res = await fetch(url);
          return res.ok ? parseBbc(await res.json()) : null;
        } catch {
          return null;
        }
      }),
    ),
  );
  if (lists.every((l) => l === null)) return null;
  return lists.flatMap((l) => l ?? []);
}

/** Store a final score (and the timeline in-play predictions are checked against). */
export async function storeFinal(id: string, e: BbcEvent, at: number) {
  const cur = await db.fixtures.get(id);
  if (!cur || cur.status === 'finished' || !e.score) return false;
  const goals = e.timeline.filter((x) => x.k === 'g').length;
  const timeline = goals === e.score.home + e.score.away ? e.timeline : cur.timeline;
  await db.fixtures.put({ ...cur, status: 'finished', score: e.score, ...(timeline ? { timeline } : {}), updatedAt: at, ref: { ...cur.ref, bbc: e.id } });
  return true;
}
