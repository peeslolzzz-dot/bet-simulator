// Checks on the published odds, run after every robot run (problems are written to the log and
// shown on GitHub) and in the tests, so prices far from reality are noticed.
import { devig } from '../core/markets';
import type { Fixture } from '../core/types';

export function oddsProblems(list: Iterable<Fixture>, now: number): string[] {
  const out: string[] = [];
  for (const f of list) {
    if (f.status !== 'scheduled' || f.kickoff < now || !f.model) continue;
    const name = `${f.home.name} - ${f.away.name}`;
    const total = f.model.lh + f.model.la;
    if (total > 4.6 || total < 1.3) out.push(`${name}: ${total.toFixed(1)} goals expected`);
    const x = ['H', 'D', 'A'].map((k) => f.selections.find((s) => s.key === `1X2:${k}`)?.odds);
    if (x.every(Boolean)) {
      const over = devig(x as number[]).overround;
      if (over < 0.015 || over > 0.1) out.push(`${name}: 1X2 margin ${(over * 100).toFixed(1)} %`);
    }
    for (const side of ['H', 'A'] as const) {
      const ps = (f.players ?? []).filter((p) => p.team === side);
      if (ps.length < 5) continue;
      const sum = ps.reduce((a, p) => a + p.share, 0);
      if (sum < 0.6 || sum > 0.95) out.push(`${name}: ${side === 'H' ? f.home.name : f.away.name} players share ${(sum * 100).toFixed(0)} % of the goals`);
      // a team expected to score twice has a scorer near even money, not only long shots
      const lam = side === 'H' ? f.model.lh : f.model.la;
      const best = Math.min(...ps.map((p) => f.selections.find((s) => s.key === `SC:ANY:${p.id}`)?.odds ?? Infinity));
      if (lam >= 2 && isFinite(best) && best > 4) out.push(`${name}: best ${side === 'H' ? f.home.name : f.away.name} goalscorer at ${best}`);
    }
  }
  return out;
}
