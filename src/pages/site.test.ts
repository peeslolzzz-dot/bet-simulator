import { describe, expect, it } from 'vitest';
import type { Fixture } from '../core/types';
import { indexPage, matchPage, pageFixtures, pageName, slugify } from './site';

const fx = (over: Partial<Fixture> = {}): Fixture => ({
  id: 'x:1',
  source: 'fd',
  league: 'EPL',
  kickoff: Date.UTC(2026, 11, 12, 15),
  home: { id: 'h', name: 'Brighton & Hove Albion' },
  away: { id: 'a', name: 'Atlético <Madrid>' },
  status: 'scheduled',
  updatedAt: 0,
  selections: [
    { key: '1X2:H', odds: 2.1, fair: 0.45, src: 'model' },
    { key: '1X2:D', odds: 3.4, fair: 0.28, src: 'model' },
    { key: '1X2:A', odds: 3.6, fair: 0.27, src: 'model' },
    { key: 'CS:1-1', odds: 6, fair: 0.12, src: 'model' },
    { key: 'CS:1-0', odds: 7, fair: 0.1, src: 'model' },
  ],
  ...over,
});

describe('prediction pages', () => {
  it('names pages after the teams and the UK date', () => {
    expect(slugify('Atlético Madrid')).toBe('atletico-madrid');
    expect(pageName(fx())).toBe('brighton-and-hove-albion-vs-atletico-madrid-2026-12-12');
  });

  it('shows the chances, the margin and escapes names', () => {
    const html = matchPage(fx(), { origin: 'https://example.com' }, {}, Date.UTC(2026, 11, 10));
    expect(html).toContain('45%');
    expect(html).toContain('add up to 105%');
    expect(html).toContain('Atlético &lt;Madrid&gt;');
    expect(html).not.toContain('<Madrid>');
    expect(html).toContain('href="../?match=x%3A1"');
  });

  it('tells how the favourite did once the match is over', () => {
    const html = matchPage(fx({ status: 'finished', score: { home: 0, away: 1 } }), { origin: 'https://example.com' }, {}, Date.UTC(2026, 11, 13));
    expect(html).toContain('<b>0–1</b>');
    expect(html).toContain('It did not');
  });

  it('leaves out matches without prices and lists the rest', () => {
    const list = pageFixtures([fx(), fx({ id: 'x:2', selections: [] })]);
    expect(list).toHaveLength(1);
    expect(indexPage(list, { origin: 'https://example.com' }, Date.UTC(2026, 11, 10))).toContain('brighton-and-hove-albion-vs-atletico-madrid-2026-12-12.html');
  });
});
