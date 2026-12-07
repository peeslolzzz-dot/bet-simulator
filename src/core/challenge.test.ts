import { describe, expect, it } from 'vitest';
import type { Fixture } from './types';
import { challengeDay, challengeNumber, marks, pickChallenge, shareText, streak } from './challenge';

const H = 3600_000;
const NOW = Date.parse('2026-12-09T09:00:00Z');
const fx = (id: string, league: Fixture['league'], k: number, extra: Partial<Fixture> = {}): Fixture => ({
  id, source: 'ls', league, kickoff: NOW + k * H, home: { id: `${id}h`, name: `Home ${id}` }, away: { id: `${id}a`, name: `Away ${id}` },
  status: 'scheduled', updatedAt: 0, selections: [{ key: '1X2:H', odds: 2, fair: 0.5, src: 'model' }], ...extra,
});

describe('daily challenge', () => {
  it('numbers the days from the first one', () => {
    expect(challengeDay(NOW)).toBe('2026-12-09');
    expect(challengeNumber('2026-12-07')).toBe(1);
    expect(challengeNumber('2026-12-09')).toBe(3);
  });

  it('takes the big matches of tonight first, in kick-off order', () => {
    const list = [
      fx('a', 'CHAMP', 2), fx('b', 'UCL', 11), fx('c', 'EPL', 10), fx('d', 'ELITE', 3), fx('e', 'UCL', 8),
      fx('f', 'LALIGA', 9), fx('g', 'SERIEA', 7), fx('late', 'UCL', 30), fx('nop', 'UCL', 6, { selections: [] }),
    ];
    expect(pickChallenge(list, NOW)).toEqual(['g', 'e', 'f', 'c', 'b']);
    expect(pickChallenge(list, Date.parse('2026-12-09T03:00:00Z'))).toBeNull(); // before 05:00 UK
  });

  it('scores picks and makes the share text', () => {
    const fin = (id: string, h: number, a: number) => fx(id, 'EPL', -3, { status: 'finished', score: { home: h, away: a } });
    const list = [fin('a', 2, 0), fin('b', 1, 1), fin('c', 0, 1), fx('d', 'EPL', -3, { status: 'postponed' }), fin('e', 3, 3)];
    const m = marks(list, { a: 'H', b: 'D', c: 'H', e: 'A' }, NOW);
    expect(m).toEqual(['win', 'win', 'loss', 'void', 'loss']);
    expect(shareText('2026-12-09', m, 'example.com')).toBe('Pitchwise Daily #3 ⚽ 2/4\n🟩🟩🟥⬜🟥\nexample.com');
    expect(marks([fx('x', 'EPL', 1), fx('y', 'EPL', -1)], {}, NOW)).toEqual(['open', 'missed']);
  });

  it('counts the streak back from the latest day', () => {
    const played = new Set(['2026-12-07', '2026-12-08', '2026-12-09']);
    expect(streak(['2026-12-05', '2026-12-07', '2026-12-08', '2026-12-09'], (d) => played.has(d))).toBe(3);
  });
});
