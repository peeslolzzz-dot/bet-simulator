// Turns raw prices from many bookmakers into one neutral "market" price per selection
// (median across sources; no bookmaker names are kept), de-margins them, fits the goals model
// and fills markets the source does not provide (e.g. BTTS) from the model.
import { fitModel, scoreMatrix } from '../core/model';
import {
  HOUSE_EDGE,
  OU_LINES,
  counterpartOf,
  devig,
  distribution,
  fairOddsFromDist,
  houseOdds,
  key1x2,
  keyAH,
  keyOU,
  modelSelections,
  parseKey,
} from '../core/markets';
import type { ModelParams, Selection } from '../core/types';

export type RawOdds = Map<string, number[]>;

export function addRaw(raw: RawOdds, key: string, odds: number) {
  if (!isFinite(odds) || odds <= 1) return;
  if (!raw.has(key)) raw.set(key, []);
  raw.get(key)!.push(odds);
}

function median(xs: number[]): number {
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Shade a market whose combined margin is thinner than the house edge. */
function withEdge(odds: number[], probs: number[], overround: number): number[] {
  return overround >= HOUSE_EDGE ? odds : probs.map((p, i) => Math.min(odds[i], houseOdds(p, HOUSE_EDGE)));
}

/**
 * Pair Asian-handicap prices from one bookmaker. Providers differ in how they sign the away
 * line, so the away price is matched to the home line by checking which pairing forms a
 * proper two-way market (overround between -2 % and 15 %).
 */
export function pairAsian(home: { line: number; odds: number }[], away: { line: number; odds: number }[]): [string, number][] {
  const out: [string, number][] = [];
  for (const h of home) {
    const cands = away.filter((a) => Math.abs(Math.abs(a.line) - Math.abs(h.line)) < 1e-9);
    let best: { odds: number } | null = null,
      bestScore = Infinity;
    for (const c of cands) {
      const over = 1 / h.odds + 1 / c.odds - 1;
      if (over < -0.02 || over > 0.15) continue;
      const score = Math.abs(over - 0.05);
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (best) {
      out.push([keyAH('H', h.line), h.odds]);
      out.push([keyAH('A', -h.line), best.odds]);
    }
  }
  return out;
}

export interface Priced {
  selections: Selection[];
  model?: ModelParams;
  margin?: number;
}

export function buildSelections(raw: RawOdds): Priced {
  const med = new Map<string, number>();
  for (const [k, xs] of raw) if (xs.length) med.set(k, r2(median(xs)));
  const sels: Selection[] = [];
  const h = med.get(key1x2('H')),
    d = med.get(key1x2('D')),
    a = med.get(key1x2('A'));
  if (!h || !d || !a) return { selections: [] };
  const x = devig([h, d, a]);
  if (x.overround < -0.03 || x.overround > 0.25) return { selections: [] };
  const margin = Math.max(HOUSE_EDGE, x.overround);
  const [oh, od, oa] = withEdge([h, d, a], x.probs, x.overround);
  sels.push({ key: key1x2('H'), odds: oh, fair: x.probs[0], src: 'market' });
  sels.push({ key: key1x2('D'), odds: od, fair: x.probs[1], src: 'market' });
  sels.push({ key: key1x2('A'), odds: oa, fair: x.probs[2], src: 'market' });

  // two-way markets
  const done = new Set<string>();
  for (const [k, o] of med) {
    if (k.startsWith('1X2') || done.has(k)) continue;
    const c = counterpartOf(k);
    if (!c || !med.has(c)) continue;
    const y = devig([o, med.get(c)!]);
    if (y.overround < -0.02 || y.overround > 0.2) continue;
    const [ok, oc] = withEdge([o, med.get(c)!], y.probs, y.overround);
    sels.push({ key: k, odds: ok, fair: y.probs[0], src: 'market' });
    sels.push({ key: c, odds: oc, fair: y.probs[1], src: 'market' });
    done.add(k);
    done.add(c);
  }

  // fit the goals model to 1X2 + the over/under line closest to 2.5
  const ouLines = [...new Set(sels.filter((s) => s.key.startsWith('OU:')).map((s) => parseKey(s.key).line!))];
  ouLines.sort((p, q) => Math.abs(p - 2.5) - Math.abs(q - 2.5));
  const ouLine = ouLines[0];
  const over = ouLine !== undefined ? sels.find((s) => s.key === keyOU(ouLine, 'O'))?.fair : undefined;
  const model = fitModel({ H: x.probs[0], D: x.probs[1], A: x.probs[2], over, ouLine: over !== undefined ? ouLine : undefined });
  const m = scoreMatrix(model);

  // drop lines that disagree wildly with the rest of the market (bad data)
  const clean = sels.filter((s) => {
    if (s.key.startsWith('1X2')) return true;
    const modelFair = 1 / fairOddsFromDist(distribution(s.key, m));
    return Math.abs(modelFair - s.fair) < 0.15;
  });

  // fill missing markets from the model
  const have = new Set(clean.map((s) => s.key));
  const hasAH = clean.some((s) => s.key.startsWith('AH:'));
  const hasBTTS = clean.some((s) => s.key.startsWith('BTTS:'));
  for (const s of modelSelections(model, margin)) {
    const mk = s.key.split(':')[0];
    if (have.has(s.key)) continue;
    if (mk === '1X2') continue;
    if (mk === 'AH' && hasAH) continue;
    if (mk === 'BTTS' && hasBTTS) continue;
    if (mk === 'OU') {
      const line = parseKey(s.key).line!;
      if (!OU_LINES.includes(line) || have.has(keyOU(line, 'O')) || have.has(keyOU(line, 'U'))) continue;
    }
    clean.push(s);
  }
  return { selections: clean, model, margin };
}
