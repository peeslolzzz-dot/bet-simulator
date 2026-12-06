import { isPlayerKey, parsePropKey } from './props';
// Turns slip items into priced bet legs, and checks them against the rules and daily limits.
import { priceBuilder, type BuilderError } from './builder';
import { inplayMatrix, inplayOpen } from './inplay';
import { canPush, distribution, marketOf } from './markets';
import { scoreMatrix } from './model';
import type { BetLeg, BetSel, Fixture } from './types';

export const MIN_STAKE = 1;
export const MAX_ACCA_LEGS = 12;
export const MAX_ACCA_ODDS = 10_000;
/** Bets close one minute before kick-off. */
export const CLOSE_BEFORE_MS = 60_000;

export interface SlipItemLike {
  fixtureId: string;
  builder: boolean;
  keys: string[];
  seen: Record<string, number>;
}

export type LegError = 'unavailable' | 'started' | 'suspended' | 'inplayBuilder' | BuilderError;

export interface LegCalc {
  leg?: BetLeg;
  error?: LegError;
  /** current odds keyed like `seen` – differs from `seen` when the price moved */
  current: Record<string, number>;
  changed: boolean;
}

function expFactorFor(key: string, odds: number, fair: number, fx: Fixture): number {
  if (canPush(key) && fx.model) {
    // E(odds) = A·odds + B, where B is the money returned by pushes / half results.
    // A is scaled so that E(fair odds) = 1, keeping the expectation anchored to the market.
    const d = distribution(key, fx.live ? inplayMatrix(fx.model, fx.live) : scoreMatrix(fx.model));
    const B = d.P + d.HW / 2 + d.HL / 2;
    return (1 - B) * fair * odds + B;
  }
  return fair * odds;
}

export function buildLeg(item: SlipItemLike, fx: Fixture | undefined, now: number): LegCalc {
  const current: Record<string, number> = {};
  if (!fx) return { error: 'unavailable', current, changed: false };
  const live = fx.live;
  if (live) {
    // in play: open while the live prices are
    if (!inplayOpen(live, now)) return { error: 'suspended', current, changed: false };
    if (item.keys.length > 1) return { error: 'inplayBuilder', current, changed: false };
  } else if (fx.status !== 'scheduled' || fx.kickoff - CLOSE_BEFORE_MS <= now) return { error: 'started', current, changed: false };
  const sels: BetSel[] = [];
  for (const key of item.keys) {
    const s = fx.selections.find((x) => x.key === key);
    if (!s) return { error: 'unavailable', current, changed: false };
    current[key] = s.odds;
    const name = isPlayerKey(key) ? fx.players?.find((p) => p.id === parsePropKey(key).player)?.name : undefined;
    sels.push({ key, market: marketOf(key), odds: s.odds, fair: s.fair, src: s.src, ...(name ? { name } : {}) });
  }
  const base = {
    fixtureId: fx.id,
    league: fx.league,
    home: fx.home.name,
    away: fx.away.name,
    kickoff: fx.kickoff,
    ...(live ? { inplay: { minute: live.minute, goals: live.score.home + live.score.away, reds: live.reds.home + live.reds.away, score: { ...live.score } } } : {}),
  };
  if (item.keys.length > 1) {
    const p = priceBuilder(item.keys, fx);
    if (!p.ok) return { error: p.error, current, changed: false };
    current.builder = p.odds;
    const changed = item.seen.builder !== undefined && item.seen.builder !== p.odds;
    return {
      current,
      changed,
      leg: { ...base, builder: true, sels, odds: p.odds, fair: p.prob, expFactor: p.prob * p.odds },
    };
  }
  const s = sels[0];
  const changed = item.seen[s.key] !== undefined && item.seen[s.key] !== s.odds;
  return {
    current,
    changed,
    leg: { ...base, builder: false, sels, odds: s.odds, fair: s.fair, expFactor: expFactorFor(s.key, s.odds, s.fair, fx) },
  };
}

export const round2 = (x: number) => Math.round(x * 100) / 100;

export function combine(legs: BetLeg[]) {
  const odds = round2(legs.reduce((p, l) => p * l.odds, 1));
  const fair = legs.reduce((p, l) => p * l.fair, 1);
  const expFactor = legs.reduce((p, l) => p * l.expFactor, 1);
  return { odds, fair, expFactor };
}

export function parseStake(v: string | undefined): number {
  if (!v) return 0;
  const n = Number(String(v).replace(',', '.').replace(/\s/g, ''));
  return isFinite(n) && n > 0 ? round2(n) : 0;
}

export function parseProb(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const n = Number(String(v).replace(',', '.').replace('%', '').trim());
  if (!isFinite(n) || n <= 0 || n >= 100) return undefined;
  return n / 100;
}
