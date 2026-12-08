// In-play prices: the final score is the current score plus the goals still to come. The goals
// to come are Poisson with the pre-match expectation (the fitted bookmaker model) scaled by the
// share of the match that is left, and by red cards. Every score market then comes from that
// final-score matrix, so in-play selections settle on the final score like any other.
//
// Guards (the same ideas bookmakers use):
//  - prices are suspended while a goal is under review, when the minute is unknown, when the live
//    data is more than 45 seconds old, and from the 85th minute (half-time stays open);
//  - a prediction is accepted only after a short delay in which the live state did not change;
//  - a prediction placed at or after a goal or red card that the live data had not shown yet is
//    made void (see settle.ts), so a faster TV picture gives no edge.
import { matrixSelections, OU_LINES } from './markets';
import { MAX_GOALS, poissonPmf, type ScoreMatrix } from './model';
import type { Fixture, LiveInfo, ModelParams, Selection } from './types';

export const INPLAY_MARGIN = 0.04;
/** No more in-play predictions from this minute. */
export const INPLAY_CLOSE_MINUTE = 85;
/** Live data older than this suspends the prices. */
export const LIVE_MAX_AGE_MS = 45_000;
/** Delay before an in-play prediction is accepted (the live state is read again after it). */
export const INPLAY_ACCEPT_DELAY_MS = 10_000;
/** A goal or red card up to this many minutes after the prediction's minute voids it. */
export const INPLAY_SAFETY_MINUTES = 2;
/** Effect of one red card on the team's own goals to come, and on the opponent's. */
const RED_OWN = 0.7,
  RED_OPP = 1.25;

/** Share of a match's goals still to come at a minute (a bit more of them in the second half). */
export function remainingShare(live: Pick<LiveInfo, 'minute' | 'halfTime'>): number {
  if (live.halfTime) return 0.55;
  const t = live.minute;
  // first half (45 minutes and about 2 added), then the second (45 and about 4 added)
  if (t < 46) return 0.55 + (0.45 * Math.max(0, 47 - Math.min(t, 47))) / 47;
  return 0.55 * Math.max(0, 94 - Math.min(t, 94)) / 49;
}

/** "41'", "45'+2", "90+3'", "HT" → minute (45.02 = 45+2), or undefined. */
export function parseMinute(label: string): { minute: number; halfTime?: boolean } | undefined {
  const s = label.trim();
  if (/^(HT|half[\s-]?time)$/i.test(s)) return { minute: 45, halfTime: true };
  const m = s.match(/^(\d{1,3})'?\s*(?:\+\s*(\d{1,2})'?)?$/);
  if (!m) return undefined;
  const base = Number(m[1]),
    extra = m[2] ? Number(m[2]) : 0;
  if (base > 130) return undefined;
  return { minute: base + Math.min(extra, 30) / 100 };
}

/** Final-score matrix given the live state. */
export function inplayMatrix(model: ModelParams, live: LiveInfo): ScoreMatrix {
  const share = remainingShare(live);
  const rh = live.reds.home,
    ra = live.reds.away;
  const lh = model.lh * share * RED_OWN ** rh * RED_OPP ** ra;
  const la = model.la * share * RED_OWN ** ra * RED_OPP ** rh;
  const n = MAX_GOALS;
  const ph = poissonPmf(lh, n),
    pa = poissonPmf(la, n);
  const m: ScoreMatrix = Array.from({ length: n + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= n; j++) {
      const h = Math.min(n, live.score.home + i),
        a = Math.min(n, live.score.away + j);
      m[h][a] += ph[i] * pa[j];
    }
  let total = 0;
  for (const row of m) for (const v of row) total += v;
  for (const row of m) for (let j = 0; j <= n; j++) row[j] /= total;
  return m;
}

/** Whether in-play predictions are open on this live state. */
export function inplayOpen(live: LiveInfo | undefined, now: number): live is LiveInfo {
  return !!live && !live.suspended && now - live.at <= LIVE_MAX_AGE_MS && live.minute < INPLAY_CLOSE_MINUTE;
}

/** In-play selections for a match on (score markets only; none while suspended). */
export function inplaySelections(fx: Pick<Fixture, 'model'>, live: LiveInfo, now: number): Selection[] {
  if (!fx.model || !inplayOpen(live, now)) return [];
  const total = live.score.home + live.score.away;
  const lines = [...new Set([...OU_LINES, total + 0.5, total + 1.5, total + 2.5, total + 3.5])].filter((l) => l > total).sort((a, b) => a - b).slice(0, 5);
  return matrixSelections(inplayMatrix(fx.model, live), INPLAY_MARGIN, lines).filter((s) => !s.key.startsWith('TT:') || s.fair < 0.97);
}

/** The fixture as the app shows it while the match is on: in-play prices, no player markets. */
export function withLive(fx: Fixture, live: LiveInfo | undefined, now: number): Fixture {
  if (!live || fx.status === 'finished' || fx.status === 'postponed' || fx.status === 'cancelled' || fx.status === 'abandoned') return fx;
  return { ...fx, live, selections: inplaySelections(fx, live, now), players: [], props: undefined };
}
