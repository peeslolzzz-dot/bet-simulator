// Dixon–Coles adjusted Poisson score model.
// Every soccer market we offer (1X2, over/under, Asian handicap, BTTS) is a function of the
// final score, so one score matrix lets us price single markets and correlated Bet Builders.
import type { ModelParams } from './types';

export const MAX_GOALS = 10;
export type ScoreMatrix = number[][]; // m[h][a]

export function poissonPmf(lambda: number, max: number): number[] {
  const out: number[] = new Array(max + 1);
  let p = Math.exp(-lambda);
  out[0] = p;
  for (let k = 1; k <= max; k++) {
    p = (p * lambda) / k;
    out[k] = p;
  }
  return out;
}

export function rhoBounds(lh: number, la: number): [number, number] {
  // tau must stay non-negative: 1 - lh*la*rho >= 0, 1 + lh*rho >= 0, 1 + la*rho >= 0, 1 - rho >= 0
  const lo = Math.max(-1 / lh, -1 / la, -0.3);
  const hi = Math.min(1 / (lh * la), 0.3);
  return [lo, hi];
}

export function scoreMatrix({ lh, la, rho }: ModelParams): ScoreMatrix {
  const ph = poissonPmf(lh, MAX_GOALS);
  const pa = poissonPmf(la, MAX_GOALS);
  const [lo, hi] = rhoBounds(lh, la);
  const r = Math.min(hi, Math.max(lo, rho));
  const m: ScoreMatrix = [];
  let total = 0;
  for (let h = 0; h <= MAX_GOALS; h++) {
    const row: number[] = [];
    for (let a = 0; a <= MAX_GOALS; a++) {
      let tau = 1;
      if (h === 0 && a === 0) tau = 1 - lh * la * r;
      else if (h === 0 && a === 1) tau = 1 + lh * r;
      else if (h === 1 && a === 0) tau = 1 + la * r;
      else if (h === 1 && a === 1) tau = 1 - r;
      const v = ph[h] * pa[a] * tau;
      row.push(v);
      total += v;
    }
    m.push(row);
  }
  for (let h = 0; h <= MAX_GOALS; h++) for (let a = 0; a <= MAX_GOALS; a++) m[h][a] /= total;
  return m;
}

export function outcomeProbs(m: ScoreMatrix) {
  let H = 0,
    D = 0,
    A = 0;
  for (let h = 0; h <= MAX_GOALS; h++)
    for (let a = 0; a <= MAX_GOALS; a++) {
      if (h > a) H += m[h][a];
      else if (h === a) D += m[h][a];
      else A += m[h][a];
    }
  return { H, D, A };
}

export function overProb(m: ScoreMatrix, line: number): number {
  let p = 0;
  for (let h = 0; h <= MAX_GOALS; h++)
    for (let a = 0; a <= MAX_GOALS; a++) if (h + a > line) p += m[h][a];
  return p;
}

export function bttsProb(m: ScoreMatrix): number {
  let p = 0;
  for (let h = 1; h <= MAX_GOALS; h++) for (let a = 1; a <= MAX_GOALS; a++) p += m[h][a];
  return p;
}

export function topScores(m: ScoreMatrix, n = 5) {
  const all: { h: number; a: number; p: number }[] = [];
  for (let h = 0; h <= 6; h++) for (let a = 0; a <= 6; a++) all.push({ h, a, p: m[h][a] });
  return all.sort((x, y) => y.p - x.p).slice(0, n);
}

// ---------- Fitting the model to market probabilities ----------

export interface FitTarget {
  H: number;
  D: number;
  A: number;
  /** probability of over at `ouLine` (optional) */
  over?: number;
  ouLine?: number;
}

function nelderMead(f: (x: number[]) => number, x0: number[], iters = 300, step = 0.25): number[] {
  const n = x0.length;
  let simplex: number[][] = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const x = x0.slice();
    x[i] += step;
    simplex.push(x);
  }
  let values = simplex.map(f);
  for (let k = 0; k < iters; k++) {
    const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
    simplex = order.map(([, i]) => simplex[i]);
    values = order.map(([v]) => v);
    if (Math.abs(values[n] - values[0]) < 1e-12) break;
    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) centroid[j] += simplex[i][j] / n;
    const worst = simplex[n];
    const refl = centroid.map((c, j) => c + (c - worst[j]));
    const fr = f(refl);
    if (fr < values[0]) {
      const exp = centroid.map((c, j) => c + 2 * (c - worst[j]));
      const fe = f(exp);
      if (fe < fr) {
        simplex[n] = exp;
        values[n] = fe;
      } else {
        simplex[n] = refl;
        values[n] = fr;
      }
    } else if (fr < values[n - 1]) {
      simplex[n] = refl;
      values[n] = fr;
    } else {
      const contr = centroid.map((c, j) => c + 0.5 * (worst[j] - c));
      const fc = f(contr);
      if (fc < values[n]) {
        simplex[n] = contr;
        values[n] = fc;
      } else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[i].map((v, j) => simplex[0][j] + 0.5 * (v - simplex[0][j]));
          values[i] = f(simplex[i]);
        }
      }
    }
  }
  let best = 0;
  for (let i = 1; i <= n; i++) if (values[i] < values[best]) best = i;
  return simplex[best];
}

/** Fit expected goals (and Dixon–Coles rho) so the model reproduces the market's fair probabilities. */
export function fitModel(t: FitTarget): ModelParams {
  const hasOu = t.over !== undefined && t.ouLine !== undefined;
  const toParams = (x: number[]): ModelParams => {
    const lh = Math.min(6, Math.max(0.05, Math.exp(x[0])));
    const la = Math.min(6, Math.max(0.05, Math.exp(x[1])));
    const [lo, hi] = rhoBounds(lh, la);
    const rho = Math.min(hi, Math.max(lo, 0.15 * Math.tanh(x[2])));
    return { lh, la, rho };
  };
  const f = (x: number[]) => {
    const p = toParams(x);
    const m = scoreMatrix(p);
    const o = outcomeProbs(m);
    let e = (o.H - t.H) ** 2 + (o.D - t.D) ** 2 + (o.A - t.A) ** 2;
    if (hasOu) e += 1.5 * (overProb(m, t.ouLine!) - t.over!) ** 2;
    else e += 0.002 * (p.lh + p.la - 2.7) ** 2; // weak prior on total goals
    e += 0.0005 * x[2] ** 2; // keep rho modest
    return e;
  };
  // Start from a sensible guess based on the 1X2 split.
  const total = 2.7;
  const share = 0.5 + (t.H - t.A) * 0.45;
  const x0 = [Math.log(total * share), Math.log(total * (1 - share)), -0.4];
  const x = nelderMead(f, x0, 400, 0.3);
  return toParams(x);
}
