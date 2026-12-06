import { describe, expect, it } from 'vitest';
import { demoFixtureById, demoFixtures } from './generator';

describe('practice mode matches as they happen', () => {
  it('shows a live score that grows to the final score, and a timeline that matches it', () => {
    const now = Date.UTC(2026, 11, 6, 12);
    const list = demoFixtures(now, ['EPL', 'LALIGA', 'SERIEA', 'BUNDES'], 8).slice(0, 25);
    expect(list.length).toBeGreaterThan(5);
    for (const f0 of list) {
      let last = { home: 0, away: 0 };
      for (let min = 0; min < 115; min += 3) {
        const f = demoFixtureById(f0.id, f0.kickoff + min * 60_000)!;
        if (f.status !== 'live') continue;
        expect(f.live).toBeDefined();
        expect(f.live!.score.home).toBeGreaterThanOrEqual(last.home);
        expect(f.live!.score.away).toBeGreaterThanOrEqual(last.away);
        last = f.live!.score;
      }
      const end = demoFixtureById(f0.id, f0.kickoff + 3 * 3600_000)!;
      if (end.status !== 'finished') continue;
      expect(last.home).toBeLessThanOrEqual(end.score!.home);
      expect(end.timeline!.filter((x) => x.k === 'g').length).toBe(end.score!.home + end.score!.away);
      const fin = demoFixtureById(f0.id, f0.kickoff + 112 * 60_000)!;
      if (fin.status === 'live') expect(fin.live!.score).toEqual(end.score);
    }
  });
});
