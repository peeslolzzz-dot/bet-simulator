// Runs the data robot inside this browser, reading ESPN's public match feed directly. That
// gives goalscorer, corner and card markets on real matches even when the feed refuses GitHub's
// servers. It only works if the feed lets web pages read it (CORS); the result of that check is
// remembered and shown in Settings. Bookmaker prices from the published robot file are merged in.
import { LEAGUES } from '../core/leagues';
import type { Fixture } from '../core/types';
import { ESPN_BASE } from '../robot/espn';
import { runRobot, type LiveData, type RobotState } from '../robot/robot';
import { db, kvGet, kvSet } from './db';

export interface BrowserFeedStatus {
  state: 'ok' | 'blocked';
  at: number;
  message?: string;
  /** Last completed run of the in-browser robot. */
  ranAt?: number;
  matches?: number;
  players?: number;
  catchingUp?: boolean;
}

const RETRY_BLOCKED_MS = 24 * 3600_000;
const EVERY_MS = 15 * 60_000;
const EVERY_CATCHING_UP_MS = 90_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function espnGet(path: string, params: Record<string, string | number>): Promise<any> {
  const url = new URL(ESPN_BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  let res: Response;
  try {
    res = await fetch(url.toString()); // a simple GET: no custom headers, so no CORS preflight
  } catch {
    throw new Error('blocked by the browser or unreachable');
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function getFeedStatus(): Promise<BrowserFeedStatus | undefined> {
  return kvGet<BrowserFeedStatus>('feed:browser');
}

/** Check once whether this browser can read the match feed. */
export async function testBrowserFeed(now: number): Promise<BrowserFeedStatus> {
  const prev = await getFeedStatus();
  let st: BrowserFeedStatus;
  try {
    const j = await espnGet(`/${LEAGUES[0].espn}/scoreboard`, {});
    if (!Array.isArray(j?.events)) throw new Error('unexpected answer');
    st = { ...prev, state: 'ok', at: now, message: undefined };
  } catch (e: any) {
    st = { ...prev, state: 'blocked', at: now, message: e?.message ?? String(e) };
  }
  await kvSet('feed:browser', st);
  return st;
}

let running = false;

/**
 * Run the in-browser robot if it is due. Never throws; does nothing while another run is
 * going on. Returns true when fixtures were updated.
 */
export async function maybeRunBrowserRobot(now: number, force = false): Promise<boolean> {
  if (running) return false;
  running = true;
  try {
    let st = await getFeedStatus();
    if (!st || (st.state === 'blocked' && (force || now - st.at > RETRY_BLOCKED_MS))) st = await testBrowserFeed(now);
    if (st.state !== 'ok') return false;
    const due = (st.ranAt ?? 0) + (st.catchingUp ? EVERY_CATCHING_UP_MS : EVERY_MS);
    if (!force && now < due) return false;

    const prev = (await kvGet<LiveData>('browser:live')) ?? null;
    const prevState = (await kvGet<RobotState>('browser:state')) ?? null;
    const market = await db.fixtures.where('source').equals('oddsapi').filter((f) => f.status === 'scheduled' && f.kickoff > now).toArray();
    let calls = 0;
    const { data, state } = await runRobot({
      prev,
      prevState,
      now,
      get: async () => {
        throw new Error('not used in the browser');
      },
      espn: async (path, params) => {
        if (calls++) await sleep(120);
        return espnGet(path, params);
      },
      marketFixtures: market,
      limits: { summaries: 150, historyChunks: 8 },
    });

    if (!data.status.feedOk) {
      await kvSet('browser:state', state); // keep what was learnt about the feed (how to ask it)
      await kvSet('feed:browser', { ...st, state: 'blocked', at: now, message: data.status.log.find((l) => l.includes('could not load')) ?? 'the feed stopped answering' });
      return false;
    }
    await kvSet('browser:live', data);
    await kvSet('browser:state', state);
    await storeFixtures(data.fixtures);
    const catchingUp = Object.values(state.histCursor).some((c) => c < now - 11 * 86_400_000) || Object.values(state.matches).some((m) => !m.st && now - m.t < 240 * 86_400_000 && LEAGUES.some((l) => l.espn === m.lg));
    await kvSet('feed:browser', {
      state: 'ok',
      at: now,
      ranAt: now,
      matches: Object.keys(state.matches).length,
      players: Object.keys(state.names).length,
      catchingUp,
    } satisfies BrowserFeedStatus);
    return true;
  } catch (e) {
    console.error('in-browser robot', e);
    return false;
  } finally {
    running = false;
  }
}

async function storeFixtures(list: Fixture[]) {
  await db.transaction('rw', db.fixtures, async () => {
    for (const f of list) {
      const old = await db.fixtures.get(f.id);
      await db.fixtures.put(
        old && old.status === 'finished' && f.status !== 'finished'
          ? { ...f, status: old.status, score: old.score, stats: f.stats ?? old.stats }
          : { ...f, selections: f.selections.length || f.status !== 'scheduled' ? f.selections : (old?.selections ?? []) },
      );
      // hide the same match from the published file, so it is listed once
      const twin = f.ref?.twin;
      if (typeof twin === 'string') {
        const t = await db.fixtures.get(twin);
        if (t && t.ref?.hiddenBy !== f.id) await db.fixtures.put({ ...t, ref: { ...t.ref, hiddenBy: f.id } });
      }
    }
  });
}
