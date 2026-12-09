import { describe, expect, it } from 'vitest';
import type { Fixture } from '../core/types';
import { findTwin, followMove, oneCopyEach } from './robotFeed';

const fx = (id: string, home: string, away: string, kickoff: number, ref: Fixture['ref'] = {}): Fixture => ({
  id,
  source: id.startsWith('ls:') ? 'ls' : 'fd',
  league: 'CHAMP',
  kickoff,
  home: { id: `t:${home}`, name: home },
  away: { id: `t:${away}`, name: away },
  status: 'scheduled',
  selections: [],
  updatedAt: 0,
  ref,
});

describe('old copies of a match', () => {
  const T = Date.UTC(2026, 11, 8, 20);
  const list = [fx('ls:1', 'Birmingham City', 'Watford', T, { ls: 1 }), fx('ls:2', 'West Ham United', 'Middlesbrough', T, { ls: 2 })];
  it('finds the new copy by team names', () => {
    expect(findTwin(fx('fd:a', 'Birmingham', 'Watford', T), list)?.id).toBe('ls:1');
    expect(findTwin(fx('fd:b', 'West Ham', 'Middlesbrough', T + 3600_000), list)?.id).toBe('ls:2');
  });
  it('finds it by the LiveScore link even when the names differ', () => {
    expect(findTwin(fx('fd:c', 'Brum', 'Hornets', T, { ls: 1 }), list)?.id).toBe('ls:1');
  });
  it('does not match other games', () => {
    expect(findTwin(fx('fd:d', 'Birmingham City', 'Watford', T + 10 * 86_400_000), list)).toBeUndefined();
    expect(findTwin(fx('fd:e', 'QPR', 'Watford', T), list)).toBeUndefined();
  });
  it('takes the result from the new copy', () => {
    const done = { ...list[0], status: 'finished' as const, score: { home: 2, away: 1 } };
    const f = followMove(fx('fd:a', 'Birmingham', 'Watford', T), done);
    expect(f.id).toBe('fd:a');
    expect(f.status).toBe('finished');
    expect(f.score).toEqual({ home: 2, away: 1 });
  });
});

describe('one copy of each match in the list', () => {
  const T = Date.UTC(2026, 11, 9, 19, 45);
  const sel = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `X:${i}`, odds: 2, fair: 0.5, src: 'model' as const }));
  it('keeps the published copy with players over this browser’s ESPN copy', () => {
    const espn = { ...fx('es:9', 'Derby County', 'Bristol City', T), source: 'espn' as const, selections: sel(174) };
    const pub = { ...fx('ls:9', 'Derby County', 'Bristol City', T, { ls: 9 }), selections: sel(447), players: [{ id: 'p', name: 'P', team: 'H' as const, share: 0.2 }] };
    const other = fx('ls:8', 'Lincoln City', 'Stoke City', T);
    expect(oneCopyEach([espn, other, pub]).map((f) => f.id)).toEqual(['ls:9', 'ls:8']);
    expect(oneCopyEach([pub, espn, other]).map((f) => f.id)).toEqual(['ls:9', 'ls:8']);
  });
  it('keeps a copy that has started, and does not merge different matches', () => {
    const live = { ...fx('es:1', 'Rayo Vallecano', 'Athletic Club', T), source: 'espn' as const, status: 'live' as const };
    const pub = { ...fx('ls:1', 'Rayo Vallecano', 'Athletic Club', T), selections: sel(400) };
    expect(oneCopyEach([pub, live]).map((f) => f.id)).toEqual(['es:1']);
    // the same teams again weeks later, and a home team's other match the same day
    const later = fx('ls:2', 'Rayo Vallecano', 'Athletic Club', T + 30 * 86_400_000);
    const otherGame = fx('ls:3', 'Rayo Vallecano', 'Real Madrid', T + 86_400_000);
    expect(oneCopyEach([pub, later, otherGame])).toHaveLength(3);
  });
});
