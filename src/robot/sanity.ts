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
      const sum = ps.reduce((a, p) => a + p.share * (p.plays ?? 1), 0);
      if (sum < 0.6 || sum > 1.1) out.push(`${name}: ${side === 'H' ? f.home.name : f.away.name} players share ${(sum * 100).toFixed(0)} % of the goals`);
      // a team expected to score twice has a scorer at short odds, not only long shots (teams that
      // share their goals around, like a best scorer with 12 % of them, are near 4.2)
      const lam = side === 'H' ? f.model.lh : f.model.la;
      const best = Math.min(...ps.map((p) => f.selections.find((s) => s.key === `SC:ANY:${p.id}`)?.odds ?? Infinity));
      if (lam >= 2 && isFinite(best) && best > 5) out.push(`${name}: best ${side === 'H' ? f.home.name : f.away.name} goalscorer at ${best}`);
      // assists: about 6 in 10 goals have one (shares given they play, weighted by how likely)
      const withAssist = ps.filter((p) => p.assist !== undefined);
      const assists = withAssist.reduce((a, p) => a + p.assist! * (p.plays ?? 1), 0);
      if (withAssist.length >= 5 && (assists < 0.35 || assists > 0.85)) out.push(`${name}: ${side === 'H' ? f.home.name : f.away.name} players set up ${(assists * 100).toFixed(0)} % of the goals`);
      // a team has about 8 to 20 shots a match; one player rarely averages more than 6. Shot rates
      // are per appearance, so count the 13 biggest shooters (about who plays)
      const shots = ps
        .map((p) => (p.saved ?? 0) + (p.missed ?? 0) + p.share * lam)
        .sort((a, b) => b - a)
        .slice(0, 13)
        .reduce((a, x) => a + x, 0);
      const most = Math.max(0, ...ps.map((p) => (p.saved ?? 0) + (p.missed ?? 0)));
      if (ps.some((p) => p.saved !== undefined) && (shots > 24 || most > 6)) out.push(`${name}: ${side === 'H' ? f.home.name : f.away.name} players shoot ${shots.toFixed(1)} times, the most ${most.toFixed(1)}`);
    }
  }
  return out;
}
