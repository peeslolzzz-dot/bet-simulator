// Market definitions: selection keys, evaluation at a final score, and pricing from the model.
import { MAX_GOALS, outcomeProbs, scoreMatrix, type ScoreMatrix } from './model';
import type { MarketType, ModelParams, Outcome, Selection } from './types';

/*
 Selection keys
   1X2:H | 1X2:D | 1X2:A
   OU:<line>:O | OU:<line>:U          e.g. OU:2.5:O
   AH:H:<line> | AH:A:<line>          line is the handicap applied to that team, e.g. AH:H:-0.25, AH:A:+0.25
   BTTS:Y | BTTS:N
   DC:1X | DC:12 | DC:X2              double chance
   CS:<home>-<away>                   correct score, e.g. CS:2-1
   TT:H|A:<line>:O|U                  team total goals, e.g. TT:H:1.5:O
   DNB:H | DNB:A                      draw no bet (stake back on a draw)
   WM:H1|H2|H3|D|A1|A2|A3             winning margin (3 = three or more)
   WTN:H | WTN:A                      win to nil
   CLS:H | CLS:A                      team keeps a clean sheet
   OE:O | OE:E                        odd / even number of goals
   EG:0 … EG:6                        exact number of goals (6 = six or more)
   RB:H|D|A:Y|N                       result and both teams to score
   RT:H|D|A:O|U                       result and total goals over / under 2.5
   SC:…, COR:…, CRD:…                 goalscorer, corner and card markets (see props.ts)
*/

export function fmtLine(x: number): string {
  const r = Math.round(x * 4) / 4;
  if (r === 0) return '0';
  return (r > 0 ? '+' : '') + String(r);
}

export function marketOf(key: string): MarketType {
  return key.split(':')[0] as MarketType;
}

export interface ParsedKey {
  market: MarketType;
  side: string; // H/D/A, O/U, Y/N
  line?: number;
  /** Player id (goalscorer markets). */
  player?: string;
  /** Team of a team-total market. */
  team?: 'H' | 'A';
}

export function parseKey(key: string): ParsedKey {
  const p = key.split(':');
  switch (p[0]) {
    case '1X2':
      return { market: '1X2', side: p[1] };
    case 'OU':
      return { market: 'OU', side: p[2], line: Number(p[1]) };
    case 'AH':
      return { market: 'AH', side: p[1], line: Number(p[2]) };
    case 'BTTS':
      return { market: 'BTTS', side: p[1] };
    case 'DC':
      return { market: 'DC', side: p[1] };
    case 'CS':
      return { market: 'CS', side: p[1] };
    case 'TT':
      return { market: 'TT', team: p[1] as 'H' | 'A', side: p[3], line: Number(p[2]) };
    case 'DNB':
    case 'WM':
    case 'WTN':
    case 'CLS':
    case 'OE':
    case 'EG':
      return { market: p[0], side: p[1] };
    case 'RB':
    case 'RT':
      return { market: p[0], side: `${p[1]}:${p[2]}`, ...(p[0] === 'RT' ? { line: COMBO_LINE } : {}) };
    case 'SC':
    case 'PS':
      return { market: p[0], side: p[1], player: p.slice(2).join(':') };
    case 'PC':
      return { market: 'PC', side: 'Y', player: p.slice(1).join(':') };
    case 'COR':
    case 'CRD':
      return p[1] === 'MOST' ? { market: p[0], side: p[2] } : { market: p[0], side: p[2], line: Number(p[1]) };
  }
  throw new Error('Unknown selection key ' + key);
}

export const key1x2 = (s: 'H' | 'D' | 'A') => `1X2:${s}`;
export const keyOU = (line: number, s: 'O' | 'U') => `OU:${line}:${s}`;
export const keyAH = (s: 'H' | 'A', line: number) => `AH:${s}:${fmtLine(line)}`;
export const keyBTTS = (s: 'Y' | 'N') => `BTTS:${s}`;
export const keyDC = (s: '1X' | '12' | 'X2') => `DC:${s}`;
export const keyCS = (h: number, a: number) => `CS:${h}-${a}`;
export const keyTT = (team: 'H' | 'A', line: number, s: 'O' | 'U') => `TT:${team}:${line}:${s}`;

/** The goal line of the result-and-total market. */
export const COMBO_LINE = 2.5;

/** Group id: selections in the same group are mutually exclusive outcomes of one market. */
/**
 * Selections in the same group cannot share a Bet Builder: one line per total (goals, team goals,
 * corners, cards), one handicap, one goalscorer pick per player, one pick per other market.
 * Lines of one total never add up to anything a single line could not say, and two of them
 * (Over 8.5 and Under 7.5 corners) can contradict each other.
 */
export function groupOf(key: string): string {
  const k = parseKey(key);
  if (k.market === 'TT') return `TT:${k.team}`;
  if (k.market === 'CLS') return `CLS:${k.side}`;
  if (k.market === 'SC') return `SC:${k.player}`;
  // player specials: one assist pick, one shots line and one shots-on-target line per player
  if (k.market === 'PS') return `${k.side.startsWith('SH') ? 'SH' : k.side.startsWith('ST') ? 'ST' : 'PA'}:${k.player}`;
  if (k.market === 'PC') return `PC:${k.player}`;
  if (k.market === 'COR' || k.market === 'CRD') return k.line === undefined ? `${k.market}:MOST` : `${k.market}:T`;
  return k.market;
}

/** The opposite side of a two-way market (for de-margining). */
export function counterpartOf(key: string): string | null {
  const k = parseKey(key);
  if (k.market === 'OU') return keyOU(k.line!, k.side === 'O' ? 'U' : 'O');
  if (k.market === 'AH') return keyAH(k.side === 'H' ? 'A' : 'H', -k.line!);
  if (k.market === 'BTTS') return keyBTTS(k.side === 'Y' ? 'N' : 'Y');
  if (k.market === 'OE') return `OE:${k.side === 'O' ? 'E' : 'O'}`;
  if (k.market === 'DNB') return `DNB:${k.side === 'H' ? 'A' : 'H'}`;
  if (k.market === 'TT') return keyTT(k.team!, k.line!, k.side === 'O' ? 'U' : 'O');
  if ((k.market === 'COR' || k.market === 'CRD') && k.line !== undefined) return `${k.market}:${k.line}:${k.side === 'O' ? 'U' : 'O'}`;
  return null;
}

/** True when the line can produce a push or half result (whole or quarter lines). */
export function canPush(key: string): boolean {
  const k = parseKey(key);
  if (k.market === 'DNB') return true; // stake back on a draw
  if (k.market === 'RT') return false;
  if (k.line === undefined) return false;
  // half lines (x.5) are the only ones that always produce a clean win or loss
  return Math.abs(Math.round(k.line * 4) % 4) !== 2;
}

// v4 = 4 * (value relative to the line). >0 win, 0 push, <0 loss.
function single(v4: number): 'W' | 'P' | 'L' {
  return v4 > 0 ? 'W' : v4 < 0 ? 'L' : 'P';
}

/**
 * Asian-style settlement. `base` is the integer margin (goal difference or total) and the
 * selection wins when base + line > 0. Quarter lines split the stake over line±0.25.
 */
function asian(base: number, line4: number): Outcome {
  if (Math.abs(line4 % 2) === 1) {
    const a = single(4 * base + line4 - 1);
    const b = single(4 * base + line4 + 1);
    if (a === b) return a;
    const pair = [a, b].sort().join('');
    if (pair === 'PW') return 'HW';
    if (pair === 'LP') return 'HL';
    return 'P'; // W+L cannot happen with adjacent lines
  }
  return single(4 * base + line4);
}

export function evaluate(key: string, h: number, a: number): Outcome {
  const k = parseKey(key);
  switch (k.market) {
    case '1X2':
      if (k.side === 'H') return h > a ? 'W' : 'L';
      if (k.side === 'A') return a > h ? 'W' : 'L';
      return h === a ? 'W' : 'L';
    case 'BTTS': {
      const both = h > 0 && a > 0;
      return (k.side === 'Y') === both ? 'W' : 'L';
    }
    case 'OU': {
      const line4 = Math.round(k.line! * 4);
      const t = h + a;
      // over wins when t - line > 0  → base = t, line = -line ; under wins when line - t > 0 → base = -t, line = +line
      return k.side === 'O' ? asian(t, -line4) : asian(-t, line4);
    }
    case 'AH': {
      const line4 = Math.round(k.line! * 4);
      const diff = k.side === 'H' ? h - a : a - h;
      return asian(diff, line4);
    }
    case 'DC':
      if (k.side === '1X') return h >= a ? 'W' : 'L';
      if (k.side === 'X2') return a >= h ? 'W' : 'L';
      return h !== a ? 'W' : 'L';
    case 'CS':
      return k.side === `${h}-${a}` ? 'W' : 'L';
    case 'TT': {
      const line4 = Math.round(k.line! * 4);
      const g = k.team === 'H' ? h : a;
      return k.side === 'O' ? asian(g, -line4) : asian(-g, line4);
    }
    case 'DNB':
      if (h === a) return 'P';
      return (k.side === 'H') === h > a ? 'W' : 'L';
    case 'WM': {
      if (k.side === 'D') return h === a ? 'W' : 'L';
      const d = k.side[0] === 'H' ? h - a : a - h,
        n = Number(k.side.slice(1));
      return n === 3 ? (d >= 3 ? 'W' : 'L') : d === n ? 'W' : 'L';
    }
    case 'WTN':
      return k.side === 'H' ? (h > 0 && a === 0 ? 'W' : 'L') : a > 0 && h === 0 ? 'W' : 'L';
    case 'CLS':
      return (k.side === 'H' ? a : h) === 0 ? 'W' : 'L';
    case 'OE':
      return ((h + a) % 2 === 1) === (k.side === 'O') ? 'W' : 'L';
    case 'EG': {
      const n = Number(k.side);
      return n === 6 ? (h + a >= 6 ? 'W' : 'L') : h + a === n ? 'W' : 'L';
    }
    case 'RB':
    case 'RT': {
      const [r, x] = k.side.split(':');
      const res = h > a ? 'H' : h < a ? 'A' : 'D';
      const second = k.market === 'RB' ? (h > 0 && a > 0) === (x === 'Y') : (h + a > COMBO_LINE) === (x === 'O');
      return res === r && second ? 'W' : 'L';
    }
  }
  throw new Error(`${key} is not settled by the score alone`);
}

/** Markets settled by the final score alone (the others need match stats). */
export const isScoreKey = (key: string) => /^(1X2|OU|AH|BTTS|DC|CS|TT|DNB|WM|WTN|CLS|OE|EG|RB|RT):/.test(key);

/** Markets added from the goals model when a price source does not have them. */
export const MODEL_ONLY_MARKETS = ['DC', 'CS', 'TT', 'DNB', 'WM', 'WTN', 'CLS', 'OE', 'EG', 'RB', 'RT'];
/** Bookmakers take a bigger margin on correct score. */
export const CS_MARGIN = 0.1;
export const TT_LINES = [0.5, 1.5, 2.5];

/** Settlement factor: amount returned per unit staked. */
export function factorOf(o: Outcome | 'V', odds: number): number {
  switch (o) {
    case 'W':
      return odds;
    case 'HW':
      return (odds + 1) / 2;
    case 'P':
    case 'V':
      return 1;
    case 'HL':
      return 0.5;
    case 'L':
      return 0;
  }
}

export interface Dist {
  W: number;
  HW: number;
  P: number;
  HL: number;
  L: number;
}

export function distribution(key: string, m: ScoreMatrix): Dist {
  const d: Dist = { W: 0, HW: 0, P: 0, HL: 0, L: 0 };
  for (let h = 0; h <= MAX_GOALS; h++)
    for (let a = 0; a <= MAX_GOALS; a++) d[evaluate(key, h, a)] += m[h][a];
  return d;
}

/** Odds at which expected return equals the stake. */
export function fairOddsFromDist(d: Dist): number {
  const num = 1 - d.P - d.HW / 2 - d.HL / 2;
  const den = d.W + d.HW / 2;
  if (den <= 1e-9) return 1000;
  return num / den;
}

export function expectedFactor(d: Dist, odds: number): number {
  return d.W * odds + d.HW * ((odds + 1) / 2) + d.P + d.HL * 0.5;
}

export function roundOdds(o: number): number {
  if (!isFinite(o) || o > 1000) return 1000;
  if (o < 1.01) return 1.01;
  if (o < 2) return Math.round(o * 100) / 100;
  if (o < 5) return Math.round(o * 50) / 50;
  if (o < 10) return Math.round(o * 20) / 20;
  return Math.round(o * 4) / 4;
}

/** Minimum bookmaker margin (overround) on every market: the house edge. With 3 % the
 *  expected return is about $97 per $100 staked, like a sharp bookmaker. */
export const HOUSE_EDGE = 0.03;

/** Odds rounded *down* to the usual price grid, so rounding never favours the player. */
export function roundOddsDown(o: number): number {
  if (!isFinite(o) || o > 1000) return 1000;
  const step = o < 2 ? 0.01 : o < 5 ? 0.02 : o < 10 ? 0.05 : 0.25;
  return Math.max(1.01, Math.round(Math.floor(o / step + 1e-9) * step * 100) / 100);
}

/** Price for a fair probability with the given margin (at least the house edge). */
export function houseOdds(fair: number, margin: number): number {
  return roundOddsDown(1 / (fair * (1 + Math.max(HOUSE_EDGE, margin))));
}

/** Proportional de-margining of a set of mutually exclusive odds. Returns probabilities and the overround. */
export function devig(odds: number[]): { probs: number[]; overround: number } {
  const inv = odds.map((o) => 1 / o);
  const s = inv.reduce((a, b) => a + b, 0);
  return { probs: inv.map((x) => x / s), overround: s - 1 };
}

export const OU_LINES = [0.5, 1.5, 2.5, 3.5, 4.5];

/** Price every market from the model with a given margin (used by demo mode and to fill gaps). */
export function modelSelections(p: ModelParams, margin: number): Selection[] {
  return matrixSelections(scoreMatrix(p), margin);
}

/** Every score market from a final-score matrix (also used for in-play prices). */
export function matrixSelections(m: ScoreMatrix, margin: number, ouLines: number[] = OU_LINES): Selection[] {
  const out: Selection[] = [];
  const o = outcomeProbs(m);
  const push = (key: string, fair: number, mult = 1) => {
    if (fair <= 0.004 || fair >= 0.995) return;
    const odds = houseOdds(fair, margin * mult);
    if (odds < 1.02 || odds > 101) return;
    out.push({ key, odds, fair, src: 'model' });
  };
  push(key1x2('H'), o.H);
  push(key1x2('D'), o.D);
  push(key1x2('A'), o.A);
  for (const line of ouLines) {
    const ov = distribution(keyOU(line, 'O'), m).W;
    push(keyOU(line, 'O'), ov, 1.1);
    push(keyOU(line, 'U'), 1 - ov, 1.1);
  }
  // BTTS
  const yes = distribution(keyBTTS('Y'), m).W;
  push(keyBTTS('Y'), yes, 1.2);
  push(keyBTTS('N'), 1 - yes, 1.2);
  // Asian handicap: find the balanced line, then offer neighbouring lines.
  for (const s of ahSelections(m, margin)) out.push(s);
  for (const s of extraSelections(m, margin)) out.push(s);
  return out;
}

/** Double chance, team goals and correct score from the score matrix. */
export function extraSelections(m: ScoreMatrix, margin: number): Selection[] {
  const out: Selection[] = [];
  const push = (key: string, fair: number, mg: number) => {
    if (fair <= 0.004 || fair >= 0.97) return;
    const odds = houseOdds(fair, mg);
    if (odds < 1.02 || odds > 151) return;
    out.push({ key, odds, fair, src: 'model' });
  };
  const o = outcomeProbs(m);
  push(keyDC('1X'), o.H + o.D, margin);
  push(keyDC('12'), o.H + o.A, margin);
  push(keyDC('X2'), o.D + o.A, margin);
  for (const team of ['H', 'A'] as const)
    for (const line of TT_LINES) {
      const ov = distribution(keyTT(team, line, 'O'), m).W;
      if (ov < 0.06 || ov > 0.94) continue;
      push(keyTT(team, line, 'O'), ov, margin * 1.1);
      push(keyTT(team, line, 'U'), 1 - ov, margin * 1.1);
    }
  for (let h = 0; h <= 4; h++) for (let a = 0; a <= 4; a++) push(keyCS(h, a), m[h][a], Math.max(margin, CS_MARGIN));
  // the rest straight from the score matrix; multi-way markets carry a bigger margin
  const p = (key: string) => distribution(key, m).W;
  {
    // draw no bet: the stake comes back on a draw, so price on the decisive results only
    const dec = o.H + o.A;
    if (dec > 0.05) {
      push('DNB:H', o.H / dec, margin);
      push('DNB:A', o.A / dec, margin);
    }
  }
  for (const s of ['H1', 'H2', 'H3', 'D', 'A1', 'A2', 'A3']) push(`WM:${s}`, p(`WM:${s}`), margin * 2);
  for (const s of ['H', 'A']) push(`WTN:${s}`, p(`WTN:${s}`), margin * 1.5);
  for (const s of ['H', 'A']) push(`CLS:${s}`, p(`CLS:${s}`), margin * 1.3);
  for (const s of ['O', 'E']) push(`OE:${s}`, p(`OE:${s}`), margin);
  for (let n = 0; n <= 6; n++) push(`EG:${n}`, p(`EG:${n}`), margin * 2);
  for (const r of ['H', 'D', 'A']) for (const x of ['Y', 'N']) push(`RB:${r}:${x}`, p(`RB:${r}:${x}`), margin * 2);
  for (const r of ['H', 'D', 'A']) for (const x of ['O', 'U']) push(`RT:${r}:${x}`, p(`RT:${r}:${x}`), margin * 2);
  return out;
}

export function ahFair(key: string, m: ScoreMatrix): number {
  return 1 / fairOddsFromDist(distribution(key, m));
}

export function balancedAhLine(m: ScoreMatrix): number {
  let best = 0,
    bestGap = Infinity;
  for (let q = -14; q <= 14; q++) {
    const line = q / 4;
    const fh = fairOddsFromDist(distribution(keyAH('H', line), m));
    const fa = fairOddsFromDist(distribution(keyAH('A', -line), m));
    const gap = Math.abs(fh - fa);
    if (gap < bestGap) {
      bestGap = gap;
      best = line;
    }
  }
  return best;
}

function ahSelections(m: ScoreMatrix, margin: number): Selection[] {
  const main = balancedAhLine(m);
  const lines = [-1, -0.5, -0.25, 0, 0.25, 0.5, 1].map((d) => main + d);
  const out: Selection[] = [];
  for (const line of lines) {
    const kh = keyAH('H', line);
    const ka = keyAH('A', -line);
    const fh = ahFair(kh, m);
    const fa = ahFair(ka, m);
    // effective probabilities of a two-way market sum to ~1; normalise then add margin
    const s = fh + fa;
    const ph = fh / s,
      pa = fa / s;
    const oh = houseOdds(ph, margin);
    const oa = houseOdds(pa, margin);
    if (oh < 1.04 || oa < 1.04 || oh > 15 || oa > 15) continue;
    out.push({ key: kh, odds: oh, fair: ph, src: 'model' });
    out.push({ key: ka, odds: oa, fair: pa, src: 'model' });
  }
  return out;
}

/** Sort order for displaying a market's selections. */
export function sortKeyValue(key: string): number {
  const k = parseKey(key);
  if (k.market === 'DC') return ['1X', '12', 'X2'].indexOf(k.side);
  if (k.market === 'CS') {
    const [h, a] = k.side.split('-').map(Number);
    return h * 10 + a;
  }
  if (k.market === 'TT') return (k.team === 'H' ? 0 : 100) + k.line! * 10 + (k.side === 'O' ? 0 : 1);
  if (k.market === 'WM') return ['H1', 'H2', 'H3', 'D', 'A1', 'A2', 'A3'].indexOf(k.side);
  if (k.market === 'EG') return Number(k.side);
  if (k.market === 'RB' || k.market === 'RT') return ['H', 'D', 'A'].indexOf(k.side[0]) * 2 + (/[YO]$/.test(k.side) ? 0 : 1);
  const sideOrder: Record<string, number> = { H: 0, D: 1, A: 2, O: 0, U: 1, Y: 0, N: 1 };
  if (k.market === 'AH') {
    const homeLine = k.side === 'H' ? k.line! : -k.line!;
    return homeLine * 10 + sideOrder[k.side];
  }
  return (k.line ?? 0) * 10 + sideOrder[k.side];
}
