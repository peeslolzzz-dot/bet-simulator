import { describe, expect, it } from 'vitest';
import { modelSelections } from '../core/markets';
import { propSelections } from '../core/props';
import type { Fixture, Player } from '../core/types';
import { balanceShares, emptyState, teamPlayers, type HistMatch, type RobotState } from './robot';
import { oddsProblems } from './sanity';

const D = 86_400_000;
const now = Date.UTC(2026, 12 - 1, 8);

/** A season-like history: a star striker who is now injured (missed the last three games). */
function history(): RobotState {
  const matches: Record<string, HistMatch> = {};
  const squad = ['gk', 'd1', 'd2', 'd3', 'd4', 'm1', 'm2', 'm3', 'w1', 'w2', 'star'];
  for (let i = 0; i < 12; i++) {
    const p: [string, 0 | 1, number][] = squad.filter((x) => !(x === 'star' && i < 3)).map((x) => [x, 0, 0]);
    const score = (id: string) => p.find((x) => x[0] === id)![2]++;
    if (i >= 3) score('star');
    if (i % 2) score('w1');
    if (i % 3 === 0) score('w2');
    if (i === 5) score('d1');
    matches[`m${i}`] = { lg: 'x', t: now - (i + 1) * 4 * D, h: 'T', a: `O${i}`, hg: p.reduce((a, x) => a + x[2], 0), ag: 1, st: { p } };
  }
  return { ...emptyState(now), matches, names: Object.fromEntries(squad.map((x) => [x, x.toUpperCase()])) } as RobotState;
}

describe('odds checks', () => {
  it('shares a missing striker’s goals among the players who play', () => {
    const ps = teamPlayers(history(), 'T', 'H', now);
    // the injured star is listed (a bet on him is void if he does not play) but hardly counted on
    expect(ps.find((p) => p.id === 'star')?.plays ?? 0).toBeLessThan(0.15);
    const sum = ps.reduce((a, p) => a + p.share * (p.plays ?? 1), 0);
    expect(sum).toBeGreaterThan(0.8);
    expect(sum).toBeLessThanOrEqual(1.1);
    const share = (id: string) => ps.find((p) => p.id === id)?.share ?? 0;
    expect(share('w1')).toBeGreaterThan(share('d1'));
    expect(share('gk')).toBeLessThan(0.03);
  });

  it('prices a strong team’s main scorer near even money, not as a long shot', () => {
    const players: Player[] = teamPlayers(history(), 'T', 'H', now);
    const model = { lh: 2.4, la: 1, rho: -0.08 };
    const fx: Fixture = {
      id: 'x',
      source: 'ls',
      league: 'UCL',
      kickoff: now + D,
      home: { id: 'T', name: 'Team' },
      away: { id: 'O', name: 'Other' },
      status: 'scheduled',
      selections: modelSelections(model, 0.03),
      updatedAt: now,
      model,
      players,
    };
    fx.selections = [...fx.selections, ...propSelections(fx)];
    const best = Math.min(...players.map((p) => fx.selections.find((s) => s.key === `SC:ANY:${p.id}`)?.odds ?? Infinity));
    expect(best).toBeLessThan(3);
    expect(oddsProblems([fx], now)).toEqual([]);
  });

  it('flags unrealistic prices', () => {
    const model = { lh: 3.2, la: 1.6, rho: -0.08 };
    const fx = { id: 'y', source: 'ls', league: 'UCL', kickoff: now + D, home: { id: 'a', name: 'A' }, away: { id: 'b', name: 'B' }, status: 'scheduled', selections: modelSelections(model, 0.03), updatedAt: now, model } as Fixture;
    expect(oddsProblems([fx], now)[0]).toMatch(/goals expected/);
  });
});

describe('balanced goalscorer shares', () => {
  it('brings each team to 97 % of its goals, whatever the source', () => {
    const ps: Player[] = [
      { id: 'a', name: 'A', team: 'H', share: 0.6 },
      { id: 'b', name: 'B', team: 'H', share: 0.6 },
      { id: 'c', name: 'C', team: 'A', share: 0.3 },
      { id: 'd', name: 'D', team: 'A', share: 0.15 },
    ];
    const out = balanceShares(ps);
    const sum = (s: 'H' | 'A') => out.filter((p) => p.team === s).reduce((x, p) => x + p.share, 0);
    expect(sum('H')).toBeCloseTo(0.97, 3);
    expect(sum('A')).toBeCloseTo(0.97, 3);
    expect(out.find((p) => p.id === 'c')!.share).toBeCloseTo(0.6467, 3);
    // with how likely each one is to play: hardly scaled down (the shares are given he plays)
    const sure = balanceShares(ps.map((p) => ({ ...p, plays: 1 })));
    expect(sure.find((p) => p.id === 'a')!.share).toBeCloseTo(0.54, 3);
  });
});
