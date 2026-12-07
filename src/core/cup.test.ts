import { describe, expect, it } from 'vitest';
import type { Fixture } from './types';
import { decodeCup, encodeCup, matchRef, mergeCup, mergeEntry, newCup, outcome, points, readShortLink, shortLink, standings, suggestMatches, type Cup } from './cup';

const H = 3600_000;
const NOW = Date.parse('2026-12-09T09:00:00Z');
const fx = (id: string, k: number, extra: Partial<Fixture> = {}): Fixture => ({
  id,
  source: 'ls',
  league: 'EPL',
  kickoff: NOW + k * H,
  home: { id: `${id}h`, name: `Home ${id}` },
  away: { id: `${id}a`, name: `Away ${id}` },
  status: 'scheduled',
  updatedAt: 0,
  selections: [
    { key: '1X2:H', odds: 2.1, fair: 0.45, src: 'model' },
    { key: '1X2:D', odds: 3.4, fair: 0.28, src: 'model' },
    { key: '1X2:A', odds: 3.6, fair: 0.27, src: 'model' },
  ],
  ...extra,
});

describe('friends cups', () => {
  it('suggests the coming priced matches in kick-off order', () => {
    const list = [fx('b', 30), fx('a', 5), fx('old', -2), fx('far', 200), fx('nop', 4, { selections: [] })];
    expect(suggestMatches(list, NOW).map((f) => f.id)).toEqual(['a', 'b']);
  });

  it('scores exact scores 3 and right results 1', () => {
    const cup = newCup('Test', 'score', [fx('a', 1)], NOW);
    const m = cup.matches[0];
    const r = { state: 'done' as const, h: 2, a: 1 };
    expect(points(cup, m, '2-1', r)).toBe(3);
    expect(points(cup, m, '1-0', r)).toBe(1);
    expect(points(cup, m, '1-1', r)).toBe(0);
    expect(points(cup, m, '1-1', { state: 'open' })).toBeUndefined();
    expect(points(cup, m, '1-1', { state: 'void' })).toBe(0);
  });

  it('pays the odds fixed at the start in an odds cup', () => {
    const cup = newCup('Test', 'odds', [fx('a', 1)], NOW);
    const m = cup.matches[0];
    expect(m.o).toEqual([2.1, 3.4, 3.6]);
    expect(points(cup, m, 'A', { state: 'done', h: 0, a: 1 })).toBe(3.6);
    expect(points(cup, m, 'H', { state: 'done', h: 0, a: 1 })).toBe(0);
  });

  it('never changes a pick once the match has started', () => {
    let cup: Cup = newCup('Test', 'score', [fx('a', 1), fx('b', 5)], NOW);
    cup = mergeEntry(cup, 'p1', { name: 'Ola', at: NOW, picks: { [cup.matches[0].id]: '1-0', [cup.matches[1].id]: '0-0' } }, NOW);
    // later copy after match a kicked off: a stays, b changes
    cup = mergeEntry(cup, 'p1', { name: 'Ola', at: NOW + 2 * H, picks: { a: '3-3', b: '2-2' } }, NOW + 2 * H);
    expect(cup.players.p1.picks).toEqual({ a: '1-0', b: '2-2' });
    // an older copy changes nothing
    cup = mergeEntry(cup, 'p1', { name: 'Old', at: NOW - H, picks: { b: '9-9' } }, NOW + 2 * H);
    expect(cup.players.p1).toMatchObject({ name: 'Ola', picks: { a: '1-0', b: '2-2' } });
    // a pick made after kick-off is not taken
    cup = mergeEntry(cup, 'p2', { name: 'Kari', at: NOW + 2 * H, picks: { a: '1-1', b: '1-1' } }, NOW + 2 * H);
    expect(cup.players.p2.picks).toEqual({ b: '1-1' });
  });

  it('ranks the table by points, then exact scores', () => {
    let cup = newCup('Test', 'score', [fx('a', 1), fx('b', 2)], NOW);
    cup = mergeEntry(cup, 'x', { name: 'X', at: NOW, picks: { a: '2-1', b: '0-0' } }, NOW);
    cup = mergeEntry(cup, 'y', { name: 'Y', at: NOW, picks: { a: '1-0', b: '1-0' } }, NOW);
    const res = { a: outcome(fx('a', 1, { status: 'finished', score: { home: 2, away: 1 } })), b: outcome(fx('b', 2, { status: 'finished', score: { home: 3, away: 0 } })) };
    expect(standings(cup, res).map((s) => [s.name, s.points, s.hits])).toEqual([
      ['X', 3, 1],
      ['Y', 2, 0],
    ]);
  });

  it('goes through a link and back', async () => {
    let cup = newCup('Weekend cup ⚽ Málaga', 'odds', [fx('a', 1), fx('b', 2)], NOW);
    cup = mergeEntry(cup, 'me', { name: 'Leo', at: NOW, picks: { a: 'H', b: 'D' } }, NOW);
    const s = await encodeCup(cup, 'me');
    expect(s).toMatch(/^[zj][A-Za-z0-9_-]+$/);
    const back = await decodeCup(s);
    expect(back?.playerId).toBe('me');
    expect(back?.cup.name).toBe(cup.name);
    expect(back?.cup.matches).toEqual(cup.matches);
    expect(back?.cup.players.me).toEqual({ name: 'Leo', at: NOW, picks: { a: 'H', b: 'D' } });
    expect(mergeCup(undefined, back!.cup, NOW).players.me.picks).toEqual({ a: 'H', b: 'D' });
    expect(await decodeCup('zgarbage')).toBeNull();
  });

  it('fits ten matches in a short link and reads it back', () => {
    const list = Array.from({ length: 10 }, (_, i) => fx(`oa:${'0123456789abcdef'.repeat(2)}${i}`, i + 1));
    const byRef = new Map(list.map((f) => [matchRef(f.id), f]));
    expect(byRef.size).toBe(10);
    for (const mode of ['score', 'odds'] as const) {
      let cup = newCup('Office cup', mode, list, NOW);
      const picks = Object.fromEntries(list.map((f, i) => [f.id, mode === 'odds' ? 'HDA'[i % 3] : `${i % 4}-${(i + 1) % 3}`]));
      picks[list[9].id] = undefined as never;
      delete picks[list[9].id];
      cup = mergeEntry(cup, 'abc123', { name: 'Øyvind', at: NOW, picks }, NOW);
      const q = shortLink(cup, 'abc123');
      const url = `https://playpitchwise.com/?${q}`;
      expect(url.length).toBeLessThan(mode === 'odds' ? 250 : 160);
      const back = readShortLink(new URLSearchParams(q), (r) => byRef.get(r), NOW);
      expect(back?.cup.id).toBe(cup.id);
      expect(back?.cup.matches.map((m) => [m.id, m.o])).toEqual(cup.matches.map((m) => [m.id, m.o]));
      expect(back?.cup.players.abc123).toEqual({ name: 'Øyvind', at: NOW, picks });
    }
    expect(readShortLink(new URLSearchParams('g=x&m=abc'), () => undefined, NOW)).toBeNull();
  });
});
