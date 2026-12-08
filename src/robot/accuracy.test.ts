import { describe, expect, it } from 'vitest';
import type { Fixture } from '../core/types';
import { accuracyOf, trackResults } from './accuracy';

const D = 86_400_000;
const now = Date.UTC(2026, 11, 8);
const fx = (id: string, days: number, lh: number, la: number, home: number, away: number): Fixture => ({
  id,
  source: 'ls',
  league: 'EPL',
  kickoff: now - days * D,
  home: { id: 'h', name: 'H' },
  away: { id: 'a', name: 'A' },
  status: 'finished',
  score: { home, away },
  selections: [],
  updatedAt: now,
  model: { lh, la, rho: -0.08 },
});

describe('odds accuracy', () => {
  it('records the favourite and whether it won', () => {
    const t = trackResults({}, [fx('a', 1, 2, 0.8, 2, 0), fx('b', 2, 0.8, 2, 1, 1), fx('c', 3, 1, 1, 0, 0)], now);
    expect(t.a[2]).toBe(1);
    expect(t.b[2]).toBe(0);
    expect(t.b[4]).toBe(1);
    expect(t.a[1]).toBeGreaterThan(0.6);
  });
  it('forgets old matches and keeps known ones', () => {
    const t = trackResults({ old: [now - 90 * D, 0.5, 1, 0.3, 0], kept: [now - 5 * D, 0.5, 1, 0.3, 0] }, [], now);
    expect(Object.keys(t)).toEqual(['kept']);
  });
  it('needs enough matches for a figure', () => {
    const many = Array.from({ length: 25 }, (_, i) => fx(`m${i}`, 1, 1.8, 1, i % 2 ? 1 : 0, 0));
    const a = accuracyOf(trackResults({}, many, now))!;
    expect(a.n).toBe(25);
    expect(a.won).toBe(12);
    expect(a.expected).toBeGreaterThan(10);
    expect(accuracyOf(trackResults({}, many.slice(0, 5), now))).toBeUndefined();
  });
});
