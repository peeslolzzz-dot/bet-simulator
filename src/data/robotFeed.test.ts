import { describe, expect, it } from 'vitest';
import type { Fixture } from '../core/types';
import { findTwin, followMove } from './robotFeed';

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
