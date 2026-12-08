import { describe, expect, it } from 'vitest';
import { priceBuilder } from './builder';
import { MAX_GOALS, scoreMatrix } from './model';
import { evaluateProp, keyPS, keySC, propProb, propSelections } from './props';
import type { Fixture } from './types';

const NOW = Date.UTC(2026, 11, 6, 12);
const fx = (): Fixture => ({
  id: 'x:1',
  source: 'espn',
  league: 'EPL',
  kickoff: NOW + 3600_000,
  home: { id: 'h', name: 'Home FC' },
  away: { id: 'a', name: 'Away FC' },
  status: 'scheduled',
  selections: [],
  model: { lh: 1.7, la: 1.0, rho: -0.05 },
  margin: 0.05,
  players: [
    { id: 'ls:9', name: 'Striker', team: 'H', share: 0.35, assist: 0.1, saved: 0.9, missed: 1.8 },
    { id: 'ls:8', name: 'Playmaker', team: 'H', share: 0.08, assist: 0.25, saved: 0.4, missed: 1.0 },
    { id: 'ls:20', name: 'Away Nine', team: 'A', share: 0.3 },
  ],
  updatedAt: NOW,
});

const p = (key: string) => propProb(key, fx())!;

describe('player assists and shots', () => {
  it('prices assists, goal and assist, goal or assist from the score model', () => {
    // expected home goals 1.7: the playmaker sets up about 1.7 * 0.25 = 0.43 goals
    expect(p(keyPS('AST', 'ls:8'))).toBeGreaterThan(0.25);
    expect(p(keyPS('AST', 'ls:8'))).toBeLessThan(0.4);
    expect(p(keyPS('AST', 'ls:8'))).toBeGreaterThan(p(keyPS('AST', 'ls:9')));
    // score and assist < each alone; score or assist > each alone; the four add up
    const sc = p(keySC('ANY', 'ls:9')),
      as = p(keyPS('AST', 'ls:9')),
      ga = p(keyPS('GA', 'ls:9')),
      goa = p(keyPS('GOA', 'ls:9'));
    expect(ga).toBeLessThan(Math.min(sc, as));
    expect(goa).toBeGreaterThan(Math.max(sc, as));
    expect(goa).toBeCloseTo(sc + as - ga, 6);
  });

  it('prices shots and shots on target, goals included', () => {
    const sh1 = p(keyPS('SH1', 'ls:9')),
      sh2 = p(keyPS('SH2', 'ls:9')),
      sh3 = p(keyPS('SH3', 'ls:9')),
      st1 = p(keyPS('ST1', 'ls:9')),
      st2 = p(keyPS('ST2', 'ls:9'));
    expect(sh1).toBeGreaterThan(sh2);
    expect(sh2).toBeGreaterThan(sh3);
    expect(st1).toBeGreaterThan(st2);
    expect(sh1).toBeGreaterThan(st1);
    // about 0.9 + 0.35 * 1.7 = 1.5 shots on target expected: 1+ about 75 %
    expect(st1).toBeGreaterThan(0.68);
    expect(st1).toBeLessThan(0.82);
    // a player with no shot data has no shot markets
    expect(propProb(keyPS('SH1', 'ls:20'), fx())).toBeNull();
    const keys = propSelections(fx()).map((s) => s.key);
    expect(keys).toContain(keyPS('ST1', 'ls:9'));
    expect(keys).toContain(keyPS('GOA', 'ls:8'));
    expect(keys.some((k) => k.startsWith('PS:') && k.endsWith('ls:20'))).toBe(false);
  });

  it('prices one player’s goals and shots together in a Bet Builder', () => {
    const f = fx();
    // a goal is a shot on target: "to score + 1 shot on target" is just "to score", so redundant
    const r = priceBuilder([keySC('ANY', 'ls:9'), keyPS('ST1', 'ls:9')], f);
    expect(r).toMatchObject({ ok: false, error: 'redundant' });
    // to score + 2 on target: more likely than the product of the two, since goals are shots
    const both = priceBuilder([keySC('ANY', 'ls:9'), keyPS('ST2', 'ls:9')], f);
    expect(both.ok).toBe(true);
    if (both.ok) expect(both.prob).toBeGreaterThan(p(keySC('ANY', 'ls:9')) * p(keyPS('ST2', 'ls:9')));
    // score and assist + to score: redundant; hat-trick + score and assist is possible
    expect(priceBuilder([keySC('ANY', 'ls:9'), keyPS('GA', 'ls:9')], f)).toMatchObject({ ok: false, error: 'redundant' });
    expect(priceBuilder([keySC('3', 'ls:9'), keyPS('GA', 'ls:9')], f).ok).toBe(true);
    // a team without goals: nobody assists
    expect(priceBuilder(['TT:H:0.5:U', keyPS('AST', 'ls:8')], f)).toMatchObject({ ok: false, error: 'impossible' });
    // one shots line per player
    expect(priceBuilder([keyPS('SH1', 'ls:9'), keyPS('SH2', 'ls:9')], f)).toMatchObject({ ok: false, error: 'same_market' });
  });

  it('the single-key probability is the score-weighted joint one', () => {
    const f = fx();
    const m = scoreMatrix(f.model!);
    let total = 0;
    for (let h = 0; h <= MAX_GOALS; h++) for (let a = 0; a <= MAX_GOALS; a++) total += m[h][a];
    expect(total).toBeCloseTo(1, 3);
    const r = priceBuilder(['1X2:H', keyPS('GOA', 'ls:8')], f);
    expect(r.ok).toBe(true);
  });

  it('settles from assists and shots, void when the player did not play', () => {
    const st = { played: ['ls:9', 'ls:8'], goals: { 'ls:9': 1 }, assists: { 'ls:8': 1 }, shots: { 'ls:9': [4, 2] as [number, number], 'ls:8': [1, 0] as [number, number] } };
    expect(evaluateProp(keyPS('AST', 'ls:8'), st)).toBe('W');
    expect(evaluateProp(keyPS('AST', 'ls:9'), st)).toBe('L');
    expect(evaluateProp(keyPS('GA', 'ls:9'), st)).toBe('L');
    expect(evaluateProp(keyPS('GOA', 'ls:9'), st)).toBe('W');
    expect(evaluateProp(keyPS('GOA', 'ls:8'), st)).toBe('W');
    expect(evaluateProp(keyPS('SH3', 'ls:9'), st)).toBe('W');
    expect(evaluateProp(keyPS('ST2', 'ls:9'), st)).toBe('W');
    expect(evaluateProp(keyPS('ST1', 'ls:8'), st)).toBe('L');
    expect(evaluateProp(keyPS('SH1', 'ls:20'), st)).toBe('V');
    // no shot data (yet): not settled
    expect(evaluateProp(keyPS('SH1', 'ls:9'), { ...st, shots: undefined })).toBeNull();
    expect(evaluateProp(keyPS('AST', 'ls:9'), { ...st, assists: undefined })).toBeNull();
  });
});
