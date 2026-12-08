// Player and match-stat markets: goalscorers, corners and cards.
//
// Keys
//   SC:ANY:<player>  anytime goalscorer        SC:FIRST:<player>  first goalscorer
//   SC:2:<player>    2 or more goals           SC:3:<player>      hat-trick (3 or more)
//   COR:<line>:O|U   total corners             COR:MOST:H|D|A     most corners (D = equal)
//   CRD:<line>:O|U   total cards (yellow and red cards shown, each counts 1)
//   PC:<player>      player to be shown a card (yellow or red)
//   PS:AST:<player>  to assist                 PS:GA:<player>   to score and assist
//   PS:GOA:<player>  to score or assist        PS:SH<n>:<player> n or more shots
//   PS:ST<n>:<player> n or more shots on target
//
// A player's goals, assists and shots are priced together: each of his team's goals is his with
// probability `share`, and each one he does not score he sets up with probability
// assist / (1 - share); his shots are his goals plus saved shots and shots off target or blocked
// (Poisson). So a pick such as "to score + 2 shots on target" is priced from one model.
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
export const PROP_MARGIN = { SC: 0.07, PC: 0.07, PS: 0.07, COR: 0.05, CRD: 0.05 } as const;
/** Player specials: assists, goal and assist, shots, shots on target. */
export type PsKind = 'AST' | 'GA' | 'GOA' | 'SH1' | 'SH2' | 'SH3' | 'ST1' | 'ST2';
export const PS_ASSIST_KINDS: PsKind[] = ['AST', 'GA', 'GOA'];
export const PS_SHOT_KINDS: PsKind[] = ['SH1', 'SH2', 'SH3', 'ST1', 'ST2'];
export const keyPS = (kind: PsKind, player: string) => `PS:${kind}:${player}`;
export const CORNER_LINES = [6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 13.5];
export const CARD_LINES = [1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5];
/** Maximum odds offered on a goalscorer selection. */
export const SC_MAX_ODDS = 501;

export const keySC = (kind: ScKind, player: string) => `SC:${kind}:${player}`;
export const keyCOR = (line: number, side: 'O' | 'U') => `COR:${line}:${side}`;
export const keyCorMost = (side: 'H' | 'D' | 'A') => `COR:MOST:${side}`;
export const keyCRD = (line: number, side: 'O' | 'U') => `CRD:${line}:${side}`;
export const keyPC = (player: string) => `PC:${player}`;

export const isPropKey = (key: string) => /^(SC|PC|PS|COR|CRD):/.test(key);
/** Selection keys about one player (goalscorer, player specials, card). */
export const isPlayerKey = (key: string) => key.startsWith('SC:') || key.startsWith('PS:') || key.startsWith('PC:');
/** Keys priced from the player's goals model (goals, assists, shots), which depend on the score. */
const isGoalModelKey = (key: string) => key.startsWith('SC:') || key.startsWith('PS:');

export interface PropKey {
  market: 'SC' | 'PC' | 'PS' | 'COR' | 'CRD';
  side: string; // SC: kind; COR/CRD: O|U, or H|D|A for most corners
  line?: number;
  player?: string;
}

export function parsePropKey(key: string): PropKey {
  const i = key.indexOf(':');
  const market = key.slice(0, i) as PropKey['market'];
  const rest = key.slice(i + 1);
  if (market === 'SC' || market === 'PS') {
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

function binomPmf(n: number, p: number): number[] {
  const out: number[] = [];
  let c = 1;
  for (let k = 0; k <= n; k++) {
    out.push(c * Math.pow(p, k) * Math.pow(1 - p, n - k));
    c = (c * (n - k)) / (k + 1);
  }
  return out;
}
const SHOTS_MAX = 14;
/**
 * A player's shot counts vary more from match to match than a Poisson count (a quiet game, then
 * six shots): negative binomial with this shape (variance = mean + mean² / shape), fitted on
 * LiveScore's history.
 */
export const SHOTS_SHAPE = 2;
function nbPmf(mean: number, n: number): number[] {
  const r = SHOTS_SHAPE,
    q = mean / (r + mean);
  const out: number[] = [];
  let p = Math.pow(r / (r + mean), r);
  for (let k = 0; k <= n; k++) {
    out.push(p);
    p = (p * (k + r) * q) / (k + 1);
  }
  return out;
}
function nbTail(mean: number, n: number): number {
  if (n <= 0) return 1;
  const pm = nbPmf(mean, n - 1);
  return Math.max(0, 1 - pm.reduce((a, b) => a + b, 0));
}

/**
 * Probability that every goal, assist and shot selection of ONE player wins, given the final score
 * (h, a). Null when the fixture lacks the player or the data a selection needs.
 */
export function playerProbGiven(keys: string[], fx: Fixture, h: number, a: number): number | null {
  const ks = keys.map(parsePropKey);
  const pl = playerOf(fx, ks[0]?.player);
  if (!pl) return null;
  const needAssist = ks.some((k) => k.market === 'PS' && PS_ASSIST_KINDS.includes(k.side as PsKind));
  const needShots = ks.some((k) => k.market === 'PS' && PS_SHOT_KINDS.includes(k.side as PsKind));
  if (needAssist && pl.assist === undefined) return null;
  if (needShots && (pl.saved === undefined || pl.missed === undefined)) return null;
  const g = pl.team === 'H' ? h : a;
  const s = Math.min(0.95, Math.max(0, pl.share));
  // each goal he does not score: set up by him with this probability
  const ap = needAssist ? Math.min(0.95, Math.max(0, pl.assist! / Math.max(0.05, 1 - s))) : 0;
  const total = h + a;
  const first = ks.some((k) => k.market === 'SC' && k.side === 'FIRST');
  // the least shots on target and shots the selections ask for
  let needOn = 0,
    needAll = 0;
  for (const k of ks)
    if (k.market === 'PS' && k.side.startsWith('ST')) needOn = Math.max(needOn, Number(k.side.slice(2)));
    else if (k.market === 'PS' && k.side.startsWith('SH')) needAll = Math.max(needAll, Number(k.side.slice(2)));
  const pk = binomPmf(g, s);
  let p = 0;
  for (let k = 0; k <= g; k++) {
    if (pk[k] === 0) continue;
    // goals
    let ok = true;
    for (const x of ks)
      if (x.market === 'SC' && x.side !== 'FIRST' && k < (x.side === 'ANY' ? 1 : Number(x.side))) ok = false;
    if (!ok) continue;
    let w = pk[k];
    if (first) w *= total > 0 ? k / total : 0;
    if (w === 0) continue;
    // assists: of the other g - k goals
    if (needAssist) {
      const pj = binomPmf(g - k, ap);
      let q = 0;
      for (let j = 0; j <= g - k; j++) {
        const fine = ks.every((x) => x.market !== 'PS' || (x.side === 'AST' ? j >= 1 : x.side === 'GA' ? k >= 1 && j >= 1 : x.side === 'GOA' ? k >= 1 || j >= 1 : true));
        if (fine) q += pj[j];
      }
      w *= q;
    }
    // shots: his goals, plus saved shots, plus shots off target or blocked
    if (needShots) {
      let q = 0;
      const px = nbPmf(pl.saved!, SHOTS_MAX);
      // the last bucket: SHOTS_MAX or more
      px[SHOTS_MAX] = Math.max(0, 1 - px.slice(0, SHOTS_MAX).reduce((a, b) => a + b, 0));
      for (let x = 0; x <= SHOTS_MAX; x++) if (k + x >= needOn) q += px[x] * nbTail(pl.missed!, needAll - k - x);
      w *= Math.min(1, q);
    }
    p += w;
  }
  return Math.max(0, Math.min(1, p));
}

/**
 * Probability of a prop selection given the final score (h, a). Corner and card markets do
 * not depend on the score in this model. Returns null if the fixture lacks the data.
 */
export function propProbGiven(key: string, fx: Fixture, h: number, a: number): number | null {
  const k = parsePropKey(key);
  if (k.market === 'SC' && k.side !== 'FIRST') {
    const pl = playerOf(fx, k.player);
    if (!pl) return null;
    return binomTail(pl.team === 'H' ? h : a, pl.share, k.side === 'ANY' ? 1 : Number(k.side));
  }
  if (k.market === 'SC' || k.market === 'PS') return playerProbGiven([key], fx, h, a);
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
  if (!isGoalModelKey(key)) return propProbGiven(key, fx, 0, 0);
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
    for (const pl of fx.players)
      for (const kind of [...(pl.assist !== undefined ? PS_ASSIST_KINDS : []), ...(pl.saved !== undefined && pl.missed !== undefined ? PS_SHOT_KINDS : [])]) {
        const key = keyPS(kind, pl.id);
        const p = propProb(key, fx);
        if (p !== null) add(key, p, PROP_MARGIN.PS, 151);
      }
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
  if (k.market === 'PS') {
    if (!st.played || !st.goals) return null;
    if (!st.played.includes(k.player!)) return 'V';
    const g = st.goals[k.player!] ?? 0;
    if (PS_ASSIST_KINDS.includes(k.side as PsKind)) {
      if (!st.assists) return null;
      const as = st.assists[k.player!] ?? 0;
      const won = k.side === 'AST' ? as >= 1 : k.side === 'GA' ? g >= 1 && as >= 1 : g >= 1 || as >= 1;
      return won ? 'W' : 'L';
    }
    if (!st.shots) return null;
    const [all, on] = st.shots[k.player!] ?? [0, 0];
    const n = Number(k.side.slice(2));
    return (k.side.startsWith('ST') ? on : all) >= n ? 'W' : 'L';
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
