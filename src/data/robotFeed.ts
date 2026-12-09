// Reads data/live.json, which the GitHub data robot publishes next to the app, and stores its
// fixtures (with odds and results) locally. No API key is needed in the browser.
import type { Fixture } from '../core/types';
import { nameSim } from '../robot/espn';
import type { LiveData, RobotStatus } from '../robot/robot';
import { useCups } from '../state/cups';
import { useSlip } from '../state/slip';
import { db, kvGet, kvSet } from './db';
import { ApiError } from './http';

export interface FeedInfo {
  generatedAt: number;
  status: RobotStatus;
  fixtures: number;
  checkedAt: number;
}

export const FEED_URL = () => `${import.meta.env.BASE_URL}data/live.json`;

export async function refreshFromRobot(now: number): Promise<{ fixtures: number; withOdds: number; info: FeedInfo }> {
  let res: Response;
  try {
        // the minute in the address skips copies cached on the way (GitHub Pages caches for 10 minutes)
    res = await fetch(`${FEED_URL()}?m=${Math.floor(now / 60_000)}`, { cache: 'no-cache' });
  } catch {
    throw new ApiError('network', 'Could not load the match data. Check your internet connection.');
  }
  if (res.status === 404) throw new ApiError('other', 'No match data published yet. The data robot on GitHub publishes it within the hour.');
  if (!res.ok) throw new ApiError('other', `Could not load the match data (HTTP ${res.status}).`);
  let data: LiveData;
  try {
    data = await res.json();
  } catch {
    throw new ApiError('other', 'The match data file could not be read.');
  }
  if (!data || !Array.isArray(data.fixtures)) throw new ApiError('other', 'The match data file has an unexpected format.');

  const prev = await kvGet<FeedInfo>('robot:info');
  if (!prev || prev.generatedAt !== data.generatedAt) {
    await db.transaction('rw', db.fixtures, async () => {
      for (const f of data.fixtures) {
        const old = await db.fixtures.get(f.id);
        // never lose a known result or prices if a later file lacks them
        await db.fixtures.put(
          old
            ? {
                ...f,
                ...(old.status === 'finished' && f.status !== 'finished' ? { status: old.status, score: old.score } : {}),
                stats: f.stats ?? old.stats,
                timeline: f.timeline ?? old.timeline,
                selections: f.selections.length ? f.selections : old.selections,
                // keep the link set by the in-browser robot (same match from both sources)
                ...(old.ref?.hiddenBy ? { ref: { ...f.ref, hiddenBy: old.ref.hiddenBy } } : {}),
              }
            : f,
        );
      }
    });
  }
  await dropStale(data);
  if (data.tables) await kvSet('robot:tables', data.tables);
  if (data.challenges) await kvSet('robot:challenges', data.challenges);
  const info: FeedInfo = { generatedAt: data.generatedAt, status: data.status, fixtures: data.fixtures.length, checkedAt: now };
  await kvSet('robot:info', info);
  return { fixtures: data.fixtures.length, withOdds: data.fixtures.filter((f) => f.status === 'scheduled' && f.selections.length).length, info };
}

const DAY = 86_400_000;
const FINAL = new Set(['finished', 'cancelled', 'abandoned', 'awarded']);

/** The published copy of the same match: same league, close kick-off, same teams. */
export function findTwin(old: Fixture, list: Fixture[]): Fixture | undefined {
  const same = (a?: string | number, b?: string | number) => a !== undefined && a === b;
  return list.find(
    (f) =>
      f.id !== old.id &&
      f.league === old.league &&
      Math.abs(f.kickoff - old.kickoff) <= 3 * DAY &&
      ((same(f.ref?.ls, old.ref?.ls) ||
        (same(f.ref?.lsH, old.ref?.lsH) && same(f.ref?.lsA, old.ref?.lsA)) ||
        (same(f.ref?.fdH, old.ref?.fdH) && same(f.ref?.fdA, old.ref?.fdA))) ||
        (nameSim(f.home.name, old.home.name) >= 0.5 && nameSim(f.away.name, old.away.name) >= 0.5)),
  );
}

/**
 * The match list shows each match once, whatever its sources (the published robot file, this
 * browser's own ESPN copy, an old copy under another id): copies are the same league, the same
 * teams and kick-off within a day. The copy kept: one that has started or finished, then the
 * published one with players, then the one with the most markets, then the newest.
 */
export function oneCopyEach(list: Fixture[]): Fixture[] {
  const rank = (f: Fixture) => [f.status === 'scheduled' ? 0 : 1, f.source !== 'espn' && f.players?.length ? 1 : 0, f.selections.length, f.updatedAt ?? 0];
  const better = (a: Fixture, b: Fixture) => {
    const x = rank(a),
      y = rank(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i];
    return false;
  };
  const kept: Fixture[] = [];
  for (const f of list) {
    const i = kept.findIndex(
      (k) =>
        k.league === f.league &&
        Math.abs(k.kickoff - f.kickoff) <= DAY &&
        (k.home.id === f.home.id || nameSim(k.home.name, f.home.name) >= 0.5) &&
        (k.away.id === f.away.id || nameSim(k.away.name, f.away.name) >= 0.5),
    );
    if (i < 0) kept.push(f);
    else if (better(f, kept[i])) kept[i] = f;
  }
  return kept;
}

/**
 * The robot sometimes lists a match under a new id (when it moves to another source). The file
 * holds every match of the last three weeks, so a match from that time that is missing from it
 * is an old copy: removed, or kept hidden and pointing at the new copy while a prediction is on it.
 */
async function dropStale(data: LiveData) {
  const fresh = new Set(data.fixtures.map((f) => f.id));
  const browser = new Set(((await kvGet<LiveData>('browser:live'))?.fixtures ?? []).map((f) => f.id));
  const stored = await db.fixtures.where('kickoff').above(data.generatedAt - 20 * DAY).toArray();
  const stale = stored.filter((f) => !fresh.has(f.id) && !browser.has(f.id) && f.source !== 'espn' && f.source !== 'demo' && !FINAL.has(f.status));
  if (!stale.length) return;
  const ids = new Set(stale.map((f) => f.id));
  const used = new Set<string>();
  await db.bets.each((b) => b.legs.forEach((l) => ids.has(l.fixtureId) && !l.result && used.add(l.fixtureId)));
  // friends cups point at matches by id too
  for (const c of Object.values(useCups.getState().cups)) for (const m of c.matches) if (ids.has(m.id)) used.add(m.id);
  const moved = new Map<string, string>();
  await db.transaction('rw', db.fixtures, async () => {
    for (const f of stale) {
      const twin = findTwin(f, data.fixtures);
      if (twin) moved.set(f.id, twin.id);
      if (!used.has(f.id)) await db.fixtures.delete(f.id);
      else if (f.ref?.movedTo !== twin?.id || !f.ref?.hiddenBy)
        await db.fixtures.put({ ...f, ref: { ...f.ref, hiddenBy: twin?.id ?? 'gone', ...(twin ? { movedTo: twin.id } : {}) } });
    }
  });
  // picks in the slip move to the new copy
  const items = useSlip.getState().items;
  if (items.some((it) => moved.has(it.fixtureId))) {
    const next = items
      .map((it) => (moved.has(it.fixtureId) ? { ...it, fixtureId: moved.get(it.fixtureId)! } : it))
      .filter((it, i, all) => all.findIndex((x) => x.fixtureId === it.fixtureId) === i);
    useSlip.setState({ items: next });
  }
}

/** An old copy with a prediction on it takes its result and live state from the new copy. */
export function followMove(f: Fixture, next: Fixture | undefined): Fixture {
  if (!next) return f;
  return { ...f, status: next.status, score: next.score, stats: next.stats ?? f.stats, timeline: next.timeline ?? f.timeline, kickoff: next.kickoff, updatedAt: next.updatedAt };
}

/**
 * The matches of a friends cup as they stand now: an old copy leads to the match's new copy, and
 * a match this device never had under that id is found by its teams and kick-off.
 */
export async function cupFixtures(list: { id: string; h: string; a: string; k: number }[]): Promise<(Fixture | undefined)[]> {
  const rows = await db.fixtures.bulkGet(list.map((m) => m.id));
  return Promise.all(
    list.map(async (m, i) => {
      let f = rows[i];
      if (typeof f?.ref?.movedTo === 'string') f = (await db.fixtures.get(f.ref.movedTo)) ?? f;
      if (f) return f;
      const near = await db.fixtures.where('kickoff').between(m.k - 2 * DAY, m.k + 2 * DAY, true, true).toArray();
      return near.find((x) => !x.ref?.hiddenBy && nameSim(x.home.name, m.h) >= 0.5 && nameSim(x.away.name, m.a) >= 0.5);
    }),
  );
}
