// Reads data/live.json, which the GitHub data robot publishes next to the app, and stores its
// fixtures (with odds and results) locally. No API key is needed in the browser.
import type { LiveData, RobotStatus } from '../robot/robot';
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
  if (data.tables) await kvSet('robot:tables', data.tables);
  if (data.challenges) await kvSet('robot:challenges', data.challenges);
  const info: FeedInfo = { generatedAt: data.generatedAt, status: data.status, fixtures: data.fixtures.length, checkedAt: now };
  await kvSet('robot:info', info);
  return { fixtures: data.fixtures.length, withOdds: data.fixtures.filter((f) => f.status === 'scheduled' && f.selections.length).length, info };
}
