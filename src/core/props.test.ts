import { describe, expect, it } from 'vitest';
import { priceBuilder } from './builder';
import { HOUSE_EDGE, devig } from './markets';
import { mostProbs, overProbPois, propProb, propSelections, evaluateProp, keySC } from './props';
import { settleBet } from './settle';
import { buildLeg } from './slipcalc';
import type { Bet, Fixture } from './types';

const H = 3600_000;
const NOW = Date.UTC(2026, 11, 6, 12);

function fx(over: Partial<Fixture> = {}): Fixture {
  return {
    id: 'x:1',
    source: 'espn',
    league: 'EPL',
    kickoff: NOW + 5 * H,
    home: { id: 'h', name: 'Home FC' },
    away: { id: 'a', name: 'Away FC' },
    status: 'scheduled',
    selections: [],
    model: { lh: 1.7, la: 1.0, rho: -0.05 },
    margin: 0.05,
    players: [
      { id: '9', name: 'Striker', team: 'H', share: 0.35 },
      { id: '10', name: 'Winger', team: 'H', share: 0.15 },
      { id: '20', name: 'Away Nine', team: 'A', share: 0.3 },
    ],
    props: { corners: { h: 5.6, a: 4.2 }, cards: { h: 1.9, a: 2.2 } },
    updatedAt: NOW,
    ...over,
  };
}

describe('player and stat markets', () => {
  it('prices goalscorers consistently', () => {
    const f = fx();
    const any = propProb(keySC('ANY', '9'), f)!;
    const two = propProb(keySC('2', '9'), f)!;
    const hat = propProb(keySC('3', '9'), f)!;
    const first = propProb(keySC('FIRST', '9'), f)!;
    expect(any).toBeGreaterThan(0.35);
    expect(any).toBeLessThan(0.6);
    expect(two).toBeLessThan(any);
    expect(hat).toBeLessThan(two);
    expect(hat).toBeGreaterThan(0.005);
    expect(first).toBeLessThan(any);
    // first-goalscorer probabilities of everyone can never exceed the chance of a goal
    const allFirst = f.players!.reduce((s, p) => s + propProb(keySC('FIRST', p.id), f)!, 0);
    expect(allFirst).toBeLessThan(1);
  });

  it('adds a bigger margin on props and only offers sensible lines', () => {
    const sels = propSelections(fx());
    const over = sels.filter((s) => s.key.startsWith('COR:') && !s.key.includes('MOST'));
    expect(over.length).toBeGreaterThan(4);
    const pair = ['COR:9.5:O', 'COR:9.5:U'].map((k) => sels.find((s) => s.key === k)!.odds);
    expect(devig(pair).overround).toBeGreaterThan(HOUSE_EDGE + 0.01);
    const most = ['COR:MOST:H', 'COR:MOST:D', 'COR:MOST:A'].map((k) => sels.find((s) => s.key === k)!.odds);
    expect(devig(most).overround).toBeGreaterThan(HOUSE_EDGE + 0.01);
    for (const s of sels) expect(s.odds).toBeLessThan(1 / s.fair);
    expect(sels.some((s) => s.key === 'CRD:3.5:O')).toBe(true);
  });

  it('poisson helpers are sane', () => {
    const m = mostProbs(5, 5);
    expect(m.H).toBeCloseTo(m.A, 6);
    expect(m.H + m.D + m.A).toBeCloseTo(1, 6);
    expect(overProbPois(5, 5, 9.5)).toBeCloseTo(1 - 0.4579297, 4);
  });

  it('settles from match stats', () => {
    const st = { corners: { home: 6, away: 4 }, cards: { home: 2, away: 1 }, goals: { '9': 3 }, first: '9', played: ['9', '10', '20'] };
    expect(evaluateProp('SC:ANY:9', st)).toBe('W');
    expect(evaluateProp('SC:3:9', st)).toBe('W');
    expect(evaluateProp('SC:FIRST:9', st)).toBe('W');
    expect(evaluateProp('SC:ANY:10', st)).toBe('L');
    expect(evaluateProp('SC:ANY:77', st)).toBe('V'); // did not play
    expect(evaluateProp('COR:9.5:O', st)).toBe('W');
    expect(evaluateProp('COR:MOST:H', st)).toBe('W');
    expect(evaluateProp('CRD:3.5:U', st)).toBe('W');
    expect(evaluateProp('COR:9.5:O', { goals: {}, played: [] })).toBe(null); // stats missing → wait
  });

  it('Bet Builder combines props with the result and blocks impossible picks', () => {
    const f = fx();
    const a = priceBuilder(['1X2:H', 'SC:ANY:9'], f);
    const b = priceBuilder(['1X2:A', 'SC:ANY:9'], f);
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(a.prob / propProb('SC:ANY:9', f)!).toBeGreaterThan(b.prob / propProb('SC:ANY:9', f)!);
    const imp = priceBuilder(['SC:3:9', 'OU:1.5:U'], f);
    expect(imp.ok).toBe(false);
    const same = priceBuilder(['SC:ANY:9', 'SC:2:9'], f);
    expect(same).toEqual({ ok: false, error: 'same_market', key: 'SC:2:9' });
  });

  it('settles a bet end to end, voiding a player who did not play', () => {
    const f = fx({ selections: propSelections(fx()) });
    const single = buildLeg({ fixtureId: f.id, builder: false, keys: ['SC:ANY:10'], seen: {} }, f, NOW).leg!;
    expect(single.sels[0].name).toBe('Winger');
    const mk = (leg: typeof single): Bet => ({ id: 'b', profile: 'live', placedAt: NOW, stake: 100, legs: [leg], odds: leg.odds, fair: leg.fair, expFactor: leg.expFactor, status: 'open' });
    const done: Fixture = { ...f, status: 'finished', score: { home: 2, away: 0 }, stats: { goals: { '9': 2 }, first: '9', played: ['9', '20'], corners: { home: 7, away: 2 }, cards: { home: 1, away: 3 } } };
    const later = NOW + 8 * H;
    const r = settleBet(mk(single), () => done, later)!;
    expect(r.outcome).toBe('void');
    expect(r.ret).toBe(100);
    // stats arrive later than the score: the bet waits
    const noStats = settleBet(mk(single), () => ({ ...done, stats: undefined }), later);
    expect(noStats?.status ?? 'open').toBe('open');
    const corner = buildLeg({ fixtureId: f.id, builder: false, keys: ['COR:MOST:H'], seen: {} }, f, NOW).leg!;
    expect(settleBet(mk(corner), () => done, later)!.outcome).toBe('won');
  });
});
