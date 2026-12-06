import { describe, expect, it } from 'vitest';
import { demoFixtures, demoStandings, demoFixtureById, seasonSchedule, demoH2H } from './generator';

const NOW = new Date(2026, 11, 6, 12, 0).getTime();

describe('demo generator', () => {
  it('builds full season calendars', () => {
    expect(seasonSchedule('EPL', 2026)).toHaveLength(380);
    expect(seasonSchedule('BUNDES', 2026)).toHaveLength(306);
    expect(seasonSchedule('ELITE', 2026)).toHaveLength(240);
    expect(seasonSchedule('UCL', 2026)).toHaveLength(96);
  });
  it('produces upcoming fixtures with odds and finished ones with scores', () => {
    const fx = demoFixtures(NOW, ['EPL', 'UCL', 'LALIGA', 'SERIEA', 'BUNDES', 'ELITE']);
    const upcoming = fx.filter((f) => f.status === 'scheduled');
    expect(upcoming.length).toBeGreaterThan(20);
    expect(upcoming.every((f) => f.selections.length > 10)).toBe(true);
    expect(fx.some((f) => f.league === 'ELITE')).toBe(false); // off-season in December
    const byLeague = new Map<string, number>();
    for (const f of upcoming) byLeague.set(f.league, (byLeague.get(f.league) ?? 0) + 1);
    console.log(Object.fromEntries(byLeague));
    const sample = upcoming[0];
    console.log(sample.home.name, 'v', sample.away.name, new Date(sample.kickoff).toString(), sample.selections.filter(s=>s.key.startsWith('1X2')).map(s=>s.odds));
    const again = demoFixtureById(sample.id, NOW + 3 * 86400000)!;
    expect(again.status === 'finished' || again.status === 'postponed').toBe(true);
    if (again.status === 'finished') expect(again.score).toBeDefined();
  });
  it('computes standings and h2h', () => {
    const t = demoStandings('EPL', NOW);
    expect(t).toHaveLength(20);
    expect(t[0].played).toBeGreaterThan(10);
    console.log(t.slice(0, 4).map((r) => `${r.rank}. ${r.team} ${r.pts}p ${r.form}`).join(' | '));
    const h = demoH2H('EPL', t[0].teamId, t[1].teamId, NOW);
    expect(h.length).toBeGreaterThan(0);
  });
});
