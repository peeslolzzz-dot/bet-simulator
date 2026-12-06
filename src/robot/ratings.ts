// Team ratings from past results (attack × defence Poisson model with home advantage), used to
// price matches when no bookmaker odds are available. Recent matches count more (half-life
// about four months) and every team is pulled towards average until it has enough games, so a
// newly promoted team or a rare Champions League opponent is not over-rated.
export interface ResultRow {
  h: string;
  a: string;
  hg: number;
  ag: number;
  t: number;
  /** Played at a neutral ground: no home advantage. */
  n?: boolean;
}

export interface Ratings {
  att: Map<string, number>;
  def: Map<string, number>;
  mu: number;
  home: number;
  n: Map<string, number>;
}

const HALF_LIFE_DAYS = 120;
const PRIOR = 4; // pseudo-matches of an average team

/**
 * National teams play about ten matches a year, so their ratings use a longer memory
 * (`halfLifeDays`) and a lighter pull towards average (`prior`).
 */
export function fitRatings(rows: ResultRow[], now: number, opt: { halfLifeDays?: number; prior?: number } = {}): Ratings {
  const HALF_LIFE = opt.halfLifeDays ?? HALF_LIFE_DAYS;
  const PRIOR_N = opt.prior ?? PRIOR;
  const teams = new Set<string>();
  for (const r of rows) teams.add(r.h).add(r.a);
  const att = new Map<string, number>(),
    def = new Map<string, number>(),
    n = new Map<string, number>();
  for (const t of teams) {
    att.set(t, 1);
    def.set(t, 1);
    n.set(t, 0);
  }
  const w = rows.map((r) => Math.pow(0.5, Math.max(0, now - r.t) / (HALF_LIFE * 86_400_000)));
  rows.forEach((r, i) => {
    n.set(r.h, n.get(r.h)! + w[i]);
    n.set(r.a, n.get(r.a)! + w[i]);
  });
  let mu = 1.35,
    home = 1.2;
  for (let it = 0; it < 40; it++) {
    const gf = new Map<string, number>(),
      ga = new Map<string, number>(),
      ef = new Map<string, number>(),
      ea = new Map<string, number>();
    for (const t of teams) {
      gf.set(t, 0);
      ga.set(t, 0);
      ef.set(t, 0);
      ea.set(t, 0);
    }
    let hgS = 0,
      agS = 0,
      hE = 0,
      aE = 0,
      allG = 0,
      allE = 0;
    rows.forEach((r, i) => {
      const wi = w[i];
      const hf = r.n ? 1 : home;
      const eh = mu * hf * def.get(r.a)!; // expected home goals per unit of home attack
      const ea_ = mu * def.get(r.h)!;
      gf.set(r.h, gf.get(r.h)! + wi * r.hg);
      ef.set(r.h, ef.get(r.h)! + wi * eh);
      gf.set(r.a, gf.get(r.a)! + wi * r.ag);
      ef.set(r.a, ef.get(r.a)! + wi * ea_);
      ga.set(r.h, ga.get(r.h)! + wi * r.ag);
      ea.set(r.h, ea.get(r.h)! + wi * mu * att.get(r.a)!);
      ga.set(r.a, ga.get(r.a)! + wi * r.hg);
      ea.set(r.a, ea.get(r.a)! + wi * mu * hf * att.get(r.h)!);
      const eH = mu * att.get(r.h)! * def.get(r.a)!; // without home advantage
      const eA = mu * att.get(r.a)! * def.get(r.h)!;
      allG += wi * (r.hg + r.ag);
      allE += wi * (hf * eH + eA);
      if (r.n) return;
      hgS += wi * r.hg;
      agS += wi * r.ag;
      hE += wi * eH;
      aE += wi * eA;
    });
    for (const t of teams) {
      att.set(t, (gf.get(t)! + PRIOR_N * mu) / (ef.get(t)! + PRIOR_N * mu));
      def.set(t, (ga.get(t)! + PRIOR_N * mu) / (ea.get(t)! + PRIOR_N * mu));
    }
    // only att × def is identified: keep both averaging 1 and let mu carry the scoring level
    for (const m of [att, def]) {
      let lsum = 0;
      for (const v of m.values()) lsum += Math.log(v);
      const g = Math.exp(lsum / Math.max(1, m.size));
      for (const [t, v] of m) m.set(t, v / g);
    }
    // home advantage: how much better home sides do than away sides, relative to ratings
    if (hE > 0 && aE > 0 && agS > 0) home = Math.max(1, Math.min(1.5, hgS / hE / (agS / aE)));
    if (allE > 0) mu = Math.max(0.8, Math.min(2.2, (mu * allG) / allE));
  }
  return { att, def, mu, home, n };
}

/** Expected goals for a match, or null if either team has too little history. */
export function expectedGoals(r: Ratings, home: string, away: string, minGames = 3): { lh: number; la: number } | null {
  if ((r.n.get(home) ?? 0) < minGames * 0.5 || (r.n.get(away) ?? 0) < minGames * 0.5) return null;
  const lh = r.mu * r.home * (r.att.get(home) ?? 1) * (r.def.get(away) ?? 1);
  const la = r.mu * (r.att.get(away) ?? 1) * (r.def.get(home) ?? 1);
  return { lh: Math.min(5, Math.max(0.15, lh)), la: Math.min(5, Math.max(0.15, la)) };
}
