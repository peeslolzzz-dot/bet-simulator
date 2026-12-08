import { describe, expect, it } from 'vitest';
import { cupExpectedGoals, expectedGoals, fitRatings, latestLeague, matchStrength, shotValue, type ResultRow } from './ratings';

const D = 86_400_000;

describe('match strength', () => {
  const shots = new Map([['E0', 0.3]]);
  it('blends goals with shots on target at the league rate', () => {
    const s = matchStrength({ dv: 'E0', hg: 3, ag: 0, s: [4, 6] }, shots);
    expect(s.hg).toBeCloseTo(0.5 * 3 + 0.5 * 1.2);
    expect(s.ag).toBeCloseTo(0.5 * 0 + 0.5 * 1.8);
  });
  it('uses expected goals too when known', () => {
    const s = matchStrength({ dv: 'E0', hg: 2, ag: 1, s: [5, 5], hx: 1, ax: 1 }, shots);
    expect(s.hg).toBeCloseTo(0.4 * 2 + 0.3 * 1.5 + 0.3 * 1);
  });
  it('falls back to goals alone', () => {
    expect(matchStrength({ dv: 'XX', hg: 2, ag: 1, s: [5, 5] }, shots)).toEqual({ hg: 2, ag: 1 });
  });
  it('measures goals per shot on target per league', () => {
    const list = Array.from({ length: 30 }, () => ({ dv: 'E0', hg: 1, ag: 2, s: [4, 6] as [number, number] }));
    expect(shotValue(list).get('E0')).toBeCloseTo(0.3);
  });
});

describe('league level for teams with few games', () => {
  // two leagues linked by cup games, where the top league's teams are much stronger
  const now = Date.UTC(2026, 11, 1);
  const rows: ResultRow[] = [];
  const top = ['A', 'B', 'C', 'D'],
    low = ['W', 'X', 'Y', 'Z'];
  for (let k = 0; k < 6; k++)
    for (const h of top) for (const a of top) if (h !== a) rows.push({ h, a, hg: 2, ag: 1, t: now - (k * 20 + 5) * D, g: 'TOP' });
  for (let k = 0; k < 6; k++) for (const h of low) for (const a of low) if (h !== a) rows.push({ h, a, hg: 1, ag: 1, t: now - (k * 20 + 5) * D, g: 'LOW' });
  for (const t of top) for (const l of low) rows.push({ h: t, a: l, hg: 3, ag: 0, t: now - 30 * D, g: 'CUP' });
  // a promoted team with one game in the top league
  rows.push({ h: 'NEW', a: 'A', hg: 1, ag: 1, t: now - 2 * D, g: 'TOP' });
  it('starts a new team from its league level, not the overall average', () => {
    const flat = fitRatings(rows, now);
    const byLeague = fitRatings(rows, now, { leaguePrior: true });
    const avg = (r: typeof flat, ts: string[]) => ts.reduce((s, t) => s + Math.log(r.att.get(t)!), 0) / ts.length;
    expect(avg(byLeague, top)).toBeGreaterThan(avg(byLeague, low));
    expect(byLeague.att.get('NEW')!).toBeGreaterThan(flat.att.get('NEW')!);
    expect(expectedGoals(byLeague, 'NEW', 'B', 0)).not.toBeNull();
  });
});

describe('cup matches between leagues', () => {
  const now = Date.UTC(2026, 11, 1);
  // league A is stronger: its teams win the cup games against league B
  const rows: ResultRow[] = [];
  const A = ['a1', 'a2', 'a3', 'a4'],
    B = ['b1', 'b2', 'b3', 'b4'];
  for (let k = 0; k < 6; k++)
    for (const [L, g] of [[A, 'A'], [B, 'B']] as const)
      for (const h of L) for (const a of L) if (h !== a) rows.push({ h, a, hg: h.endsWith('1') ? 3 : 1, ag: 1, t: now - (k * 20 + 5) * D, g });
  for (const h of A) for (const a of B) rows.push({ h, a, hg: 2, ag: 0, t: now - 10 * D });
  const cross = fitRatings(rows, now, { leaguePrior: true });
  const leagues = latestLeague(rows);
  it('prices a match without league ratings from the cross-league ones, gap narrowed', () => {
    const plain = expectedGoals(cross, 'a1', 'b4', 0)!;
    const cup = cupExpectedGoals(cross, leagues, undefined, new Map(), { ls: 'a1' }, { ls: 'b4' })!;
    expect(cup.lh).toBeLessThan(plain.lh);
    expect(cup.la).toBeGreaterThan(plain.la);
    expect(cup.lh).toBeGreaterThan(cup.la);
  });
  it('refuses teams without enough games', () => {
    expect(cupExpectedGoals(cross, leagues, undefined, new Map(), { ls: 'a1' }, { ls: 'nobody' })).toBeNull();
  });
});
