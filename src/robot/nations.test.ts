import { describe, expect, it } from 'vitest';
import { nationKey, parseNations, tameNations } from './nations';

describe('national teams', () => {
  it('spells teams one way', () => {
    expect(nationKey('Türkiye')).toBe('turkey');
    expect(nationKey('Republic of Ireland')).toBe('ireland');
    expect(nationKey('Bosnia & Herzegovina')).toBe('bosnia-and-herzegovina');
    expect(nationKey('Czechia')).toBe(nationKey('Czech Republic'));
  });

  it('reads recent results with the neutral flag', () => {
    const csv = 'date,home_team,away_team,home_score,away_score,tournament,city,country,neutral\n' +
      '1999-01-01,Norway,Sweden,1,0,Friendly,Oslo,Norway,FALSE\n' +
      '2026-06-20,England,Croatia,2,1,FIFA World Cup,"Dallas, TX",United States,TRUE\n' +
      '2026-11-14,Norway,Italy,NA,NA,UEFA Nations League,Oslo,Norway,FALSE\n';
    const r = parseNations(csv, Date.parse('2026-12-01'));
    expect(r).toHaveLength(1);
    expect(r[0].slice(1)).toEqual(['england', 'croatia', 2, 1, 1]);
  });

  it('keeps the goals but softens the gap', () => {
    const x = tameNations({ lh: 3, la: 0.5 }, 1.25);
    expect(x.lh + x.la).toBeCloseTo(3.5);
    expect(x.lh / x.la).toBeLessThan(6);
    expect(x.lh).toBeGreaterThan(x.la);
  });
});
