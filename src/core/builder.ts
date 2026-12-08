// Bet Builder: several selections on the same match, priced from their joint probability
// (not by multiplying odds), so correlated picks such as "Home win + Over 2.5" are priced realistically.
import { MAX_GOALS, scoreMatrix, type ScoreMatrix } from './model';
import { CS_MARGIN, HOUSE_EDGE, canPush, evaluate, groupOf, isScoreKey, roundOddsDown } from './markets';
import { PROP_MARGIN, isPropKey, parsePropKey, playerProbGiven, propProbGiven } from './props';
import type { Fixture } from './types';

export const BUILDER_MAX_SELECTIONS = 6;
export const BUILDER_MAX_ODDS = 500;

export type BuilderError = 'unsupported' | 'impossible' | 'redundant' | 'too_many' | 'no_model' | 'same_market';

export type BuilderPrice =
  | { ok: true; prob: number; odds: number }
  | { ok: false; error: BuilderError; key?: string };

/**
 * Joint probability that every selection wins. Score markets are decided by the score; player,
 * corner and card selections contribute their probability given the score (see props.ts).
 */
export function jointProb(keys: string[], m: ScoreMatrix, fx?: Fixture): number {
  const score = keys.filter(isScoreKey);
  // one player's goals, assists and shots are priced together (they depend on each other)
  const byPlayer = new Map<string, string[]>();
  for (const k of keys)
    if (k.startsWith('SC:') || k.startsWith('PS:')) {
      const id = parsePropKey(k).player!;
      byPlayer.set(id, [...(byPlayer.get(id) ?? []), k]);
    }
  const props = keys.filter((k) => !isScoreKey(k) && !k.startsWith('SC:') && !k.startsWith('PS:'));
  let p = 0;
  for (let h = 0; h <= MAX_GOALS; h++)
    for (let a = 0; a <= MAX_GOALS; a++) {
      if (m[h][a] === 0) continue;
      let q = m[h][a];
      for (const k of score)
        if (evaluate(k, h, a) !== 'W') {
          q = 0;
          break;
        }
      for (const k of props) {
        if (q === 0) break;
        q *= fx ? (propProbGiven(k, fx, h, a) ?? 0) : 0;
      }
      for (const ks of byPlayer.values()) {
        if (q === 0) break;
        q *= fx ? (playerProbGiven(ks, fx, h, a) ?? 0) : 0;
      }
      p += q;
    }
  return p;
}

/** Margin per selection: props carry the bigger bookmaker margin of their market. */
function selMargin(key: string, base: number): number {
  if (key.startsWith('CS:')) return Math.max(base, CS_MARGIN);
  if (!isPropKey(key)) return base;
  return Math.max(base, PROP_MARGIN[key.split(':')[0] as keyof typeof PROP_MARGIN]);
}

/** Only lines that settle cleanly (no push / half results) can be combined. */
export function builderSupports(key: string): boolean {
  return !canPush(key);
}

export function priceBuilder(keys: string[], fx: Fixture): BuilderPrice {
  if (!fx.model) return { ok: false, error: 'no_model' };
  if (keys.length > BUILDER_MAX_SELECTIONS) return { ok: false, error: 'too_many' };
  for (const k of keys) if (!builderSupports(k)) return { ok: false, error: 'unsupported', key: k };
  const groups = new Set<string>();
  for (const k of keys) {
    const g = groupOf(k);
    if (groups.has(g)) return { ok: false, error: 'same_market', key: k };
    groups.add(g);
  }
  const m = scoreMatrix(fx.model);
  const prob = jointProb(keys, m, fx);
  if (prob < 1e-6) return { ok: false, error: 'impossible' };
  if (keys.length > 1) {
    for (const k of keys) {
      const without = jointProb(
        keys.filter((x) => x !== k),
        m,
        fx,
      );
      if (without - prob < 1e-9) return { ok: false, error: 'redundant', key: k };
    }
  }
  const margin = Math.max(HOUSE_EDGE, fx.margin ?? HOUSE_EDGE);
  const loading = keys.reduce((f, k) => f * (1 + selMargin(k, margin)), 1);
  const odds = Math.min(BUILDER_MAX_ODDS, roundOddsDown(1 / (prob * loading)));
  return { ok: true, prob, odds };
}
