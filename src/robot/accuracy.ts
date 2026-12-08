// How well the odds did: for each finished match, the chance our prices gave the favourite and
// whether it won. If the odds are right, favourites win about as often as their odds say.
import { outcomeProbs, scoreMatrix } from '../core/model';
import type { Fixture } from '../core/types';

/** Match id → [kick-off, favourite's chance, favourite won (1/0), draw chance, drawn (1/0)]. */
export type Track = Record<string, [number, number, number, number, number]>;

export interface Accuracy {
  /** Days covered. */
  days: number;
  n: number;
  /** Favourites that won, and how many our odds expected to win. */
  won: number;
  expected: number;
  draws: number;
  drawsExpected: number;
}

const D = 86_400_000;
export const ACCURACY_DAYS = 60;

/** Adds newly finished matches to the record and drops old ones. */
export function trackResults(track: Track, fixtures: Iterable<Fixture>, now: number): Track {
  const next: Track = {};
  for (const [id, r] of Object.entries(track)) if (now - r[0] < ACCURACY_DAYS * D) next[id] = r;
  for (const f of fixtures) {
    if (next[f.id] || f.status !== 'finished' || !f.score || !f.model || now - f.kickoff > ACCURACY_DAYS * D) continue;
    const p = outcomeProbs(scoreMatrix(f.model));
    const homeFav = p.H >= p.A;
    const won = homeFav ? f.score.home > f.score.away : f.score.away > f.score.home;
    const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
    next[f.id] = [f.kickoff, r4(homeFav ? p.H : p.A), won ? 1 : 0, r4(p.D), f.score.home === f.score.away ? 1 : 0];
  }
  return next;
}

export function accuracyOf(track: Track): Accuracy | undefined {
  const rows = Object.values(track);
  if (rows.length < 20) return undefined;
  const sum = (i: number) => rows.reduce((s, r) => s + r[i], 0);
  return { days: ACCURACY_DAYS, n: rows.length, won: sum(2), expected: Math.round(sum(1) * 10) / 10, draws: sum(4), drawsExpected: Math.round(sum(3) * 10) / 10 };
}
