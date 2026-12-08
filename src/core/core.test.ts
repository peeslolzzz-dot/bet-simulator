import { describe, expect, it } from 'vitest';
import { fitModel, outcomeProbs, overProb, scoreMatrix } from './model';
import {
  canPush,
  counterpartOf,
  devig,
  distribution,
  evaluate,
  factorOf,
  fairOddsFromDist,
  groupOf,
  keyAH,
  modelSelections,
  CS_MARGIN,
} from './markets';
import { priceBuilder } from './builder';
import { settleBet } from './settle';
import { bankrollSeries, calibration, summarize } from './stats';
import { allowanceEntries } from './bankroll';
import type { Bet, BetLeg, Fixture } from './types';

describe('Asian handicap & totals settlement', () => {
  it('handles half, whole and quarter lines', () => {
    expect(evaluate('AH:H:-0.5', 1, 0)).toBe('W');
    expect(evaluate('AH:H:-0.5', 1, 1)).toBe('L');
    expect(evaluate('AH:H:-1', 1, 0)).toBe('P');
    expect(evaluate('AH:H:-1', 2, 0)).toBe('W');
    expect(evaluate('AH:H:-0.25', 1, 1)).toBe('HL');
    expect(evaluate('AH:H:-0.75', 1, 0)).toBe('HW');
    expect(evaluate('AH:A:+0.25', 1, 1)).toBe('HW');
    expect(evaluate('AH:A:+0.75', 1, 0)).toBe('HL');
    expect(evaluate('AH:A:+1.5', 1, 0)).toBe('W');
    expect(evaluate('AH:H:0', 0, 0)).toBe('P');
    expect(evaluate('OU:2.5:O', 2, 1)).toBe('W');
    expect(evaluate('OU:2.5:U', 2, 1)).toBe('L');
    expect(evaluate('OU:2.25:O', 1, 1)).toBe('HL');
    expect(evaluate('OU:2.75:O', 2, 1)).toBe('HW');
    expect(evaluate('OU:2:U', 1, 1)).toBe('P');
    expect(evaluate('BTTS:Y', 1, 1)).toBe('W');
    expect(evaluate('BTTS:N', 1, 0)).toBe('W');
    expect(evaluate('1X2:D', 2, 2)).toBe('W');
  });
  it('computes settlement factors', () => {
    expect(factorOf('W', 2)).toBe(2);
    expect(factorOf('HW', 2)).toBe(1.5);
    expect(factorOf('HL', 2)).toBe(0.5);
    expect(factorOf('P', 2)).toBe(1);
  });
  it('identifies pushable lines and counterparts', () => {
    expect(canPush('OU:2.5:O')).toBe(false);
    expect(canPush('OU:2:O')).toBe(true);
    expect(canPush('AH:H:-0.25')).toBe(true);
    expect(canPush('AH:H:-1.5')).toBe(false);
    expect(canPush('1X2:H')).toBe(false);
    expect(counterpartOf('AH:H:-0.25')).toBe('AH:A:+0.25');
    expect(groupOf('AH:A:+0.25')).toBe(groupOf('AH:H:-0.25'));
  });
});

describe('model', () => {
  it('fits market probabilities', () => {
    const { probs } = devig([1.8, 3.8, 4.6]);
    const target = { H: probs[0], D: probs[1], A: probs[2], over: 0.55, ouLine: 2.5 };
    const p = fitModel(target);
    const m = scoreMatrix(p);
    const o = outcomeProbs(m);
    expect(Math.abs(o.H - target.H)).toBeLessThan(0.01);
    expect(Math.abs(o.D - target.D)).toBeLessThan(0.01);
    expect(Math.abs(overProb(m, 2.5) - 0.55)).toBeLessThan(0.015);
    expect(p.lh).toBeGreaterThan(p.la);
  });
  it('prices two-way AH lines that are close to fair', () => {
    const m = scoreMatrix({ lh: 1.6, la: 1.1, rho: -0.05 });
    const fh = fairOddsFromDist(distribution(keyAH('H', -0.25), m));
    const fa = fairOddsFromDist(distribution(keyAH('A', 0.25), m));
    expect(Math.abs(1 / fh + 1 / fa - 1)).toBeLessThan(0.01);
  });
  it('model selections include every market with a margin', () => {
    const sels = modelSelections({ lh: 1.5, la: 1.2, rho: -0.05 }, 0.05);
    const keys = sels.map((s) => s.key);
    expect(keys).toContain('1X2:H');
    expect(keys).toContain('OU:2.5:O');
    expect(keys).toContain('BTTS:Y');
    expect(keys.some((k) => k.startsWith('AH:'))).toBe(true);
    const h = sels.filter((s) => s.key.startsWith('1X2'));
    const over = h.reduce((s, x) => s + 1 / x.odds, 0) - 1;
    expect(over).toBeGreaterThan(0.02);
    expect(over).toBeLessThan(0.09);
  });
});

const fx = (over: Partial<Fixture> = {}): Fixture => ({
  id: 'f1',
  source: 'demo',
  league: 'EPL',
  kickoff: 1_000_000,
  home: { id: 'h', name: 'Home' },
  away: { id: 'a', name: 'Away' },
  status: 'scheduled',
  selections: [],
  model: { lh: 1.6, la: 1.0, rho: -0.05 },
  margin: 0.05,
  updatedAt: 0,
  ...over,
});

describe('bet builder', () => {
  it('prices correlated selections from the joint probability', () => {
    const f = fx();
    const r = priceBuilder(['1X2:H', 'OU:2.5:O'], f);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const m = scoreMatrix(f.model!);
      const pH = outcomeProbs(m).H;
      const pO = overProb(m, 2.5);
      // positively correlated → joint probability above the naive product
      expect(r.prob).toBeGreaterThan(pH * pO);
    }
  });
  it('rejects impossible, redundant and pushable combinations', () => {
    const f = fx();
    expect(priceBuilder(['1X2:H', 'OU:1.5:U', 'BTTS:Y'], f)).toMatchObject({ ok: false, error: 'impossible' });
    expect(priceBuilder(['OU:2.5:O', 'OU:1.5:O'], f)).toMatchObject({ ok: false, error: 'same_market' });
    expect(priceBuilder(['OU:2.5:O', 'OU:3.5:U'], f)).toMatchObject({ ok: false, error: 'same_market' });
    expect(priceBuilder(['COR:8.5:O', 'COR:7.5:U'], f)).toMatchObject({ ok: false, error: 'same_market' });
    expect(priceBuilder(['CRD:2.5:O', 'CRD:4.5:U'], f)).toMatchObject({ ok: false, error: 'same_market' });
    expect(priceBuilder(['1X2:H', 'AH:H:-0.5'], f)).toMatchObject({ ok: false });
    expect(priceBuilder(['1X2:H', 'AH:H:-0.25'], f)).toMatchObject({ ok: false, error: 'unsupported' });
  });
});

const leg = (over: Partial<BetLeg>): BetLeg => ({
  fixtureId: 'f1',
  league: 'EPL',
  home: 'Home',
  away: 'Away',
  kickoff: 1_000_000,
  builder: false,
  sels: [{ key: '1X2:H', market: '1X2', odds: 2, fair: 0.48, src: 'market' }],
  odds: 2,
  fair: 0.48,
  expFactor: 0.96,
  ...over,
});

const bet = (legs: BetLeg[], stake = 100): Bet => ({
  id: 'b',
  profile: 'demo',
  placedAt: 0,
  stake,
  legs,
  odds: legs.reduce((p, l) => p * l.odds, 1),
  fair: legs.reduce((p, l) => p * l.fair, 1),
  expFactor: legs.reduce((p, l) => p * l.expFactor, 1),
  status: 'open',
});

describe('settlement', () => {
  it('settles an accumulator with a half-won AH leg', () => {
    const b = bet([
      leg({ fixtureId: 'f1' }),
      leg({ fixtureId: 'f2', sels: [{ key: 'AH:H:-0.75', market: 'AH', odds: 2, fair: 0.5, src: 'market' }] }),
    ]);
    const fixtures: Record<string, Fixture> = {
      f1: fx({ id: 'f1', status: 'finished', score: { home: 2, away: 0 } }),
      f2: fx({ id: 'f2', status: 'finished', score: { home: 1, away: 0 } }),
    };
    const r = settleBet(b, (id) => fixtures[id], 2_000_000_000)!;
    expect(r.status).toBe('settled');
    expect(r.ret).toBe(300); // 100 * 2 * 1.5
    expect(r.outcome).toBe('won');
  });
  it('loses an accumulator early and voids cancelled legs', () => {
    const b = bet([leg({ fixtureId: 'f1' }), leg({ fixtureId: 'f2' })]);
    const r = settleBet(b, (id) => (id === 'f1' ? fx({ status: 'finished', score: { home: 0, away: 1 } }) : undefined), 1_100_000)!;
    expect(r.status).toBe('settled');
    expect(r.outcome).toBe('lost');
    const v = settleBet(bet([leg({})]), () => fx({ status: 'cancelled' }), 1_100_000)!;
    expect(v.outcome).toBe('void');
    expect(v.ret).toBe(100);
  });
  it('settles a bet builder only when every selection wins', () => {
    const b = bet([
      leg({
        builder: true,
        odds: 3.4,
        sels: [
          { key: '1X2:H', market: '1X2', odds: 1.9, fair: 0.5, src: 'market' },
          { key: 'OU:2.5:O', market: 'OU', odds: 1.9, fair: 0.5, src: 'market' },
        ],
      }),
    ]);
    const won = settleBet(b, () => fx({ status: 'finished', score: { home: 2, away: 1 } }), 2e9)!;
    expect(won.ret).toBe(340);
    const lost = settleBet(b, () => fx({ status: 'finished', score: { home: 1, away: 0 } }), 2e9)!;
    expect(lost.outcome).toBe('lost');
  });
});

describe('stats and bankroll', () => {
  it('credits 200 kr for every new day', () => {
    const e = allowanceEntries('demo', '2026-12-01', '2026-12-04');
    expect(e).toHaveLength(3);
    expect(e.every((x) => x.amount === 200)).toBe(true);
  });
  it('computes ROI, drawdown and calibration', () => {
    const mk = (id: string, ret: number, t: number, fair: number): Bet => ({
      ...bet([leg({})]),
      id,
      status: 'settled',
      ret,
      outcome: ret > 100 ? 'won' : ret === 100 ? 'void' : 'lost',
      settledAt: t,
      fair,
    });
    const bets = [mk('1', 200, 1, 0.5), mk('2', 0, 2, 0.5), mk('3', 0, 3, 0.4), mk('4', 250, 4, 0.4)];
    const s = summarize(bets);
    expect(s.pl).toBe(50);
    expect(s.roi).toBeCloseTo(0.125);
    expect(s.winRate).toBe(0.5);
    expect(s.maxDD).toBe(200);
    const c = calibration(bets, 'market');
    expect(c.n).toBe(4);
    expect(c.brier).toBeCloseTo((0.25 + 0.25 + 0.16 + 0.36) / 4);
    const series = bankrollSeries([{ profile: 'demo', ts: 0, type: 'start', amount: 10000 }], bets);
    expect(series[series.length - 1].pl).toBe(50);
  });
});

describe('double chance, correct score and team goals', () => {
  it('settles on the final score', async () => {
    const { evaluate } = await import('./markets');
    expect(evaluate('DC:1X', 1, 1)).toBe('W');
    expect(evaluate('DC:1X', 0, 1)).toBe('L');
    expect(evaluate('DC:12', 2, 2)).toBe('L');
    expect(evaluate('DC:X2', 0, 3)).toBe('W');
    expect(evaluate('CS:2-1', 2, 1)).toBe('W');
    expect(evaluate('CS:2-1', 1, 2)).toBe('L');
    expect(evaluate('TT:H:1.5:O', 2, 0)).toBe('W');
    expect(evaluate('TT:A:0.5:U', 3, 0)).toBe('W');
    expect(evaluate('TT:A:0.5:O', 3, 0)).toBe('L');
  });

  it('prices them from the model with the house edge, and they combine in a Bet Builder', async () => {
    const { modelSelections, devig, HOUSE_EDGE, groupOf, counterpartOf } = await import('./markets');
    const { priceBuilder } = await import('./builder');
    const model = { lh: 1.6, la: 1.1, rho: -0.05 };
    const sels = modelSelections(model, 0.06);
    const get = (k: string) => sels.find((s) => s.key === k)!;
    expect(get('DC:1X').odds).toBeLessThan(get('1X2:H').odds);
    // correct scores carry a bigger margin
    const cs = sels.filter((s) => s.key.startsWith('CS:'));
    expect(cs.length).toBeGreaterThan(15);
    for (const s of cs) expect(s.odds * s.fair).toBeLessThanOrEqual(1 / (1 + CS_MARGIN) + 1e-9);
    const tt = devig([get('TT:H:1.5:O').odds, get('TT:H:1.5:U').odds]);
    expect(tt.overround).toBeGreaterThanOrEqual(HOUSE_EDGE);
    expect(groupOf('TT:H:1.5:O')).toBe(groupOf('TT:H:1.5:U'));
    expect(counterpartOf('TT:A:0.5:O')).toBe('TT:A:0.5:U');
    const fx = { id: 'x', model, margin: 0.06, selections: sels } as any;
    const b = priceBuilder(['DC:1X', 'TT:A:0.5:O', 'OU:2.5:O'], fx);
    expect(b.ok).toBe(true);
    expect(priceBuilder(['CS:2-1', '1X2:A'], fx)).toMatchObject({ ok: false, error: 'impossible' });
  });
});
