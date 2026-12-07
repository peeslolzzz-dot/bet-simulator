import { describe, expect, it } from 'vitest';
import type { Fixture } from '../core/types';
import { caption, favouritesProfit, predictionsPlan, resultsPlan } from './plan';
import { predictionsVideo, resultsVideo } from './scenes';

const NOW = Date.UTC(2026, 11, 6, 9);
const H = 3600_000;
const fx = (id: string, league: Fixture['league'], kickoff: number, odds: [number, number, number], extra: Partial<Fixture> = {}): Fixture =>
  ({
    id,
    league,
    kickoff,
    home: { id: `${id}h`, name: `Home ${id}` },
    away: { id: `${id}a`, name: `Away ${id}` },
    status: 'scheduled',
    source: 'fd',
    selections: [
      ...(['H', 'D', 'A'] as const).map((s, i) => ({ key: `1X2:${s}`, market: '1X2', odds: odds[i], fair: 1 / odds[i] / 1.05 })),
      { key: 'CS:1-0', market: 'CS', odds: 7 },
      { key: 'CS:1-1', market: 'CS', odds: 6.5 },
    ],
    ...extra,
  }) as unknown as Fixture;

describe('video plans', () => {
  it('picks upcoming matches across leagues, in kick-off order', () => {
    const list = [
      fx('a', 'EPL', NOW + 3 * H, [2, 3.5, 4]),
      fx('b', 'EPL', NOW + 4 * H, [2, 3.5, 4]),
      fx('c', 'EPL', NOW + 5 * H, [2, 3.5, 4]),
      fx('d', 'SERIEA', NOW + 6 * H, [2, 3.5, 4], { away: { id: 'in', name: 'Inter' } } as Partial<Fixture>),
      fx('e', 'EPL', NOW + 40 * H, [2, 3.5, 4]), // too far ahead
      fx('f', 'EPL', NOW + 10 * 60_000, [2, 3.5, 4]), // about to start
      fx('g', 'ELITE', NOW + 3 * H, [2, 3.5, 4]), // not a league for the videos
      fx('h', 'LALIGA', NOW + 3 * H, [2, 3.5, 4]), // no big club
    ];
    const p = predictionsPlan(list, NOW, 3);
    expect(p.map((c) => c.id)).toEqual(['a', 'b', 'd']);
    expect(p[0].p.H + p[0].p.D + p[0].p.A).toBeCloseTo(1, 9);
    expect(p[0].score).toBe('1-1');
    expect(caption('predictions', p, 'example.com')).toContain('free football prediction game');
    expect(caption('predictions', p, 'example.com')).not.toMatch(/bet|odds|money|\$/i);
    const v = predictionsVideo(p, 'example.com', NOW);
    expect(v.duration).toBeGreaterThan(10);
    expect(v.html).toContain('Home a');
  });

  it('scores the favourites of finished matches and the money on them', () => {
    const done = (id: string, score: { home: number; away: number }, odds: [number, number, number]) =>
      fx(id, 'LALIGA', NOW - 30 * H, odds, { status: 'finished', score, home: { id: 'rm', name: 'Real Madrid' } } as Partial<Fixture>);
    const r = resultsPlan([done('x', { home: 2, away: 0 }, [1.5, 4, 6]), done('y', { home: 0, away: 1 }, [1.8, 3.6, 4.5]), fx('z', 'EPL', NOW + H, [2, 3, 4])], NOW);
    expect(r.map((c) => [c.id, c.pick, c.hit])).toEqual([
      ['x', 'H', true],
      ['y', 'H', false],
    ]);
    expect(favouritesProfit(r)).toBeCloseTo(50 - 100, 9);
    expect(resultsVideo(r, 'example.com').html).toContain('favourites won');
  });
});
