// Player and match-stat markets: goalscorers, corners and cards.
//
// Keys
//   SC:ANY:<player>  anytime goalscorer        SC:FIRST:<player>  first goalscorer
//   SC:2:<player>    2 or more goals           SC:3:<player>      hat-trick (3 or more)
//   COR:<line>:O|U   total corners             COR:MOST:H|D|A     most corners (D = equal)
//   CRD:<line>:O|U   total cards (yellow and red cards shown, each counts 1)
//   PC:<player>      player to be shown a card (yellow or red)
//
// Pricing: a player's goals are modelled as each of his team's goals being scored by him with
// probability `share` (the team's goals come from the score model), so singles and Bet Builder
// combinations with the match result are consistent. Corners and cards per team are Poisson.
// Bookmakers take a bigger margin on these markets than on the match result, and so does the app.
//
// Settlement: own goals do not count for any goalscorer market. A player who does not take part
// makes the selection void. Corners and cards count regular time only, like the score.
import { MAX_GOALS, scoreMatrix } from './model';
import { HOUSE_EDGE, houseOdds } from './markets';
import type { Fixture, MatchStats, Outcome, Player, Selection } from './types';

export type ScKind = 'ANY' | 'FIRST' | '2' | '3';
export const SC_KINDS: ScKind[] = ['ANY', 'FIRST', '2', '3'];

/** Margin per market family (at least the house edge). */
export const PROP_MARGIN = { SC: 0.12, PC: 0.12, COR: 0.08, CRD: 0.08 } as const;
export const CORNER_LINES = [6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 13.5];
export const CARD_LINES = [1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5];
/** Maximum odds offered on a goalscorer selection. */
export const SC_MAX_ODDS = 501;

export const keySC = (kind: ScKind, player: string) => `SC:${kind}:${player}`;
export const keyCOR = (line: number, side: 'O' | 'U') => `COR:${line}:${side}`;
export const keyCorMost = (side: 'H' | 'D' | 'A') => `COR:MOST:${side}`;
export const keyCRD = (line: number, side: 'O' | 'U') => `CRD:${line}:${side}`;
export const keyPC = (player: string) => `PC:${player}`;

export const isPropKey = (key: string) => /^(SC|PC|COR|CRD):/.test(key);
/** Selection keys about one player (goalscorer, card). */
export const isPlayerKey = (key: string) => key.startsWith('SC:') || key.startsWith('PC:');

export interface PropKey {
  market: 'SC' | 'PC' | 'COR' | 'CRD';
  side: string; // SC: kind; COR/CRD: O|U, or H|D|A for most corners
  line?: number;
  player?: string;
}

export function parsePropKey(key: string): PropKey {
  const i = key.indexOf(':');
  const market = key.slice(0, i) as PropKey['market'];
  const rest = key.slice(i + 1);
  if (market === 'SC') {
    const j = rest.indexOf(':');
    return { market, side: rest.slice(0, j), player: rest.slice(j + 1) };
  }
  if (market === 'PC') return { market, side: 'Y', player: rest };
  const [a, b] = rest.split(':');
  if (market === 'COR' && a === 'MOST') return { market, side: b };
  return { market, side: b, line: Number(a) };
}

// ---------- probability ----------
function binomTail(n: number, p: number, atLeast: number): number {
  if (atLeast <= 0) return 1;
  if (n < atLeast) return 0;
  let below = 0;
  let c = 1; // C(n, k)
  for (let k = 0; k < atLeast; k++) {
    below += c * Math.pow(p, k) * Math.pow(1 - p, n - k);
    c = (c * (n - k)) / (k + 1);
  }
  return Math.max(0, 1 - below);
}

function poisson(l: number, max = 40): number[] {
  const out: number[] = [];
  let p = Math.exp(-l);
  for (let k = 0; k <= max; k++) {
    out.push(p);
    p = (p * l) / (k + 1);
  }
  return out;
}

/** P(total > line) for the sum of two Poisson counts. */
export function overProbPois(lh: number, la: number, line: number): number {
  const pm = poisson(lh + la);
  let under = 0;
  for (let k = 0; k <= line; k++) under += pm[k] ?? 0;
  return Math.max(0, Math.min(1, 1 - under));
}

/** Probabilities that home has more, equal or fewer (corners). */
export function mostProbs(lh: number, la: number): { H: number; D: number; A: number } {
  const ph = poisson(lh),
    pa = poisson(la);
  let H = 0,
    D = 0,
    A = 0;
  for (let i = 0; i < ph.length; i++)
    for (let j = 0; j < pa.length; j++) {
      const p = ph[i] * pa[j];
      if (i > j) H += p;
      else if (i === j) D += p;
      else A += p;
    }
  const s = H + D + A;
  return { H: H / s, D: D / s, A: A / s };
}

const playerOf = (fx: Fixture, id?: string): Player | undefined => fx.players?.find((p) => p.id === id);

/**
 * Probability of a prop selection given the final score (h, a). Corner and card markets do
 * not depend on the score in this model. Returns null if the fixture lacks the data.
 */
export function propProbGiven(key: string, fx: Fixture, h: number, a: number): number | null {
  const k = parsePropKey(key);
  if (k.market === 'SC') {
    const pl = playerOf(fx, k.player);
    if (!pl) return null;
    const g = pl.team === 'H' ? h : a;
    if (k.side === 'FIRST') return h + a > 0 ? (g / (h + a)) * pl.share : 0;
    return binomTail(g, pl.share, k.side === 'ANY' ? 1 : Number(k.side));
  }
  if (k.market === 'PC') {
    const pl = playerOf(fx, k.player);
    return pl?.card ? 1 - Math.exp(-pl.card) : null;
  }
  const m = k.market === 'COR' ? fx.props?.corners : fx.props?.cards;
  if (!m) return null;
  if (k.line === undefined) return mostProbs(m.h, m.a)[k.side as 'H' | 'D' | 'A'];
  const over = overProbPois(m.h, m.a, k.line);
  return k.side === 'O' ? over : 1 - over;
}

/** Marginal probability of a prop selection. */
export function propProb(key: string, fx: Fixture): number | null {
  if (!key.startsWith('SC:')) return propProbGiven(key, fx, 0, 0);
  if (!fx.model) return null;
  const m = scoreMatrix(fx.model);
  let p = 0;
  for (let h = 0; h <= MAX_GOALS; h++)
    for (let a = 0; a <= MAX_GOALS; a++) {
      const q = propProbGiven(key, fx, h, a);
      if (q === null) return null;
      p += m[h][a] * q;
    }
  return p;
}

/** Price every prop market the fixture has data for. */
export function propSelections(fx: Fixture): Selection[] {
  const out: Selection[] = [];
  const add = (key: string, fair: number, margin: number, maxOdds = 101) => {
    if (!(fair > 0.0015 && fair < 0.97)) return;
    const odds = houseOdds(fair, Math.max(HOUSE_EDGE, margin));
    if (odds < 1.02 || odds > maxOdds) return;
    out.push({ key, odds, fair, src: 'model' });
  };
  if (fx.model && fx.players?.length) {
    for (const pl of fx.players)
      for (const kind of SC_KINDS) {
        const key = keySC(kind, pl.id);
        const p = propProb(key, fx);
        if (p !== null) add(key, p, PROP_MARGIN.SC, SC_MAX_ODDS);
      }
    for (const pl of fx.players) if (pl.card) add(keyPC(pl.id), 1 - Math.exp(-pl.card), PROP_MARGIN.PC, 26);
  }
  for (const [market, lines, margin] of [
    ['COR', CORNER_LINES, PROP_MARGIN.COR],
    ['CRD', CARD_LINES, PROP_MARGIN.CRD],
  ] as const) {
    const m = market === 'COR' ? fx.props?.corners : fx.props?.cards;
    if (!m) continue;
    for (const line of lines) {
      const over = overProbPois(m.h, m.a, line);
      if (over < 0.15 || over > 0.85) continue;
      add(`${market}:${line}:O`, over, margin);
      add(`${market}:${line}:U`, 1 - over, margin);
    }
    if (market === 'COR') {
      const mp = mostProbs(m.h, m.a);
      add(keyCorMost('H'), mp.H, margin);
      add(keyCorMost('D'), mp.D, margin);
      add(keyCorMost('A'), mp.A, margin);
    }
  }
  return out;
}

// ---------- settlement ----------
/** Result of a prop selection from match stats: an outcome, 'V' (void) or null (data not available yet). */
export function evaluateProp(key: string, st: MatchStats | undefined): Outcome | 'V' | null {
  if (!st) return null;
  const k = parsePropKey(key);
  if (k.market === 'SC') {
    if (!st.played || !st.goals) return null;
    if (!st.played.includes(k.player!)) return 'V';
    const g = st.goals[k.player!] ?? 0;
    if (k.side === 'FIRST') {
      if (st.first === undefined) return null;
      return st.first === k.player ? 'W' : 'L';
    }
    return g >= (k.side === 'ANY' ? 1 : Number(k.side)) ? 'W' : 'L';
  }
  if (k.market === 'PC') {
    if (!st.played || !st.booked) return null;
    if (!st.played.includes(k.player!)) return 'V';
    return st.booked.includes(k.player!) ? 'W' : 'L';
  }
  const c = k.market === 'COR' ? st.corners : st.cards;
  if (!c) return null;
  if (k.line === undefined) {
    const side = c.home > c.away ? 'H' : c.home < c.away ? 'A' : 'D';
    return side === k.side ? 'W' : 'L';
  }
  const t = c.home + c.away;
  if (t === k.line) return 'P';
  return (t > k.line) === (k.side === 'O') ? 'W' : 'L';
}
