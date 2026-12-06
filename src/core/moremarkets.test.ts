import { describe, expect, it } from 'vitest';
import { canPush, distribution, evaluate, groupOf, isScoreKey, modelSelections } from './markets';
import { scoreMatrix } from './model';

describe('more score markets', () => {
  it('settles on the final score', () => {
    expect(evaluate('DNB:H', 2, 1)).toBe('W');
    expect(evaluate('DNB:H', 1, 1)).toBe('P');
    expect(evaluate('DNB:A', 2, 1)).toBe('L');
    expect(evaluate('WM:H1', 2, 1)).toBe('W');
    expect(evaluate('WM:H3', 5, 1)).toBe('W');
    expect(evaluate('WM:A2', 0, 2)).toBe('W');
    expect(evaluate('WM:D', 0, 0)).toBe('W');
    expect(evaluate('WTN:H', 2, 0)).toBe('W');
    expect(evaluate('WTN:H', 0, 0)).toBe('L');
    expect(evaluate('CLS:A', 0, 0)).toBe('W');
    expect(evaluate('CLS:A', 1, 0)).toBe('L');
    expect(evaluate('OE:O', 2, 1)).toBe('W');
    expect(evaluate('OE:E', 0, 0)).toBe('W');
    expect(evaluate('EG:3', 2, 1)).toBe('W');
    expect(evaluate('EG:6', 4, 3)).toBe('W');
    expect(evaluate('RB:H:Y', 2, 1)).toBe('W');
    expect(evaluate('RB:H:N', 2, 1)).toBe('L');
    expect(evaluate('RT:D:U', 1, 1)).toBe('W');
    expect(evaluate('RT:A:O', 1, 2)).toBe('W');
    expect(isScoreKey('RB:H:Y')).toBe(true);
    expect(canPush('DNB:H')).toBe(true);
    expect(canPush('RT:H:O')).toBe(false);
    expect(groupOf('CLS:H')).not.toBe(groupOf('CLS:A'));
    expect(groupOf('WM:H1')).toBe(groupOf('WM:A2'));
  });

  it('prices every market with a margin, each exclusive group summing above 1', () => {
    const m = scoreMatrix({ lh: 1.6, la: 1.1, rho: -0.05 });
    const sels = modelSelections({ lh: 1.6, la: 1.1, rho: -0.05 }, 0.06);
    for (const pre of ['WM:', 'EG:', 'RB:', 'RT:', 'OE:']) {
      const g = sels.filter((s) => s.key.startsWith(pre));
      expect(g.length).toBeGreaterThan(1);
      expect(g.reduce((a, s) => a + 1 / s.odds, 0)).toBeGreaterThan(1.04);
    }
    // exclusive and complete: the probabilities add up to one
    const total = ['WM:H1', 'WM:H2', 'WM:H3', 'WM:D', 'WM:A1', 'WM:A2', 'WM:A3'].reduce((a, k) => a + distribution(k, m).W, 0);
    expect(total).toBeCloseTo(1, 6);
    const dnb = sels.find((s) => s.key === 'DNB:H')!;
    expect(dnb.odds).toBeLessThan(sels.find((s) => s.key === '1X2:H')!.odds);
  });
});
