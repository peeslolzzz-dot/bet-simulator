import { describe, expect, it } from 'vitest';
import { cardBet, makeCard, periodPl, ranking, type Card } from './friends';
import type { Bet, LedgerEntry } from './types';

const D = 86_400_000;
const NOW = new Date(2026, 11, 7, 12).getTime();
const leg = { fixtureId: 'f', league: 'EPL', home: 'Arsenal', away: 'Chelsea', kickoff: NOW - 2 * D, builder: false, sels: [{ key: '1X2:H', market: '1X2', odds: 2, fair: 0.5, src: 'market' }], odds: 2, fair: 0.5, expFactor: 1 } as any;
const bet = (id: string, extra: Partial<Bet>): Bet => ({ id, profile: 'live', placedAt: NOW - 3 * D, stake: 100, legs: [leg], odds: 2, fair: 0.5, expFactor: 1, status: 'open', ...extra });

describe('friend cards', () => {
  const bets = [
    bet('a', { status: 'settled', outcome: 'won', ret: 200, settledAt: NOW - D }),
    bet('b', { status: 'settled', outcome: 'lost', ret: 0, settledAt: NOW - 20 * D }),
    bet('c', {}),
    bet('d', { profile: 'demo', status: 'settled', outcome: 'won', ret: 900, settledAt: NOW - D }),
  ];
  const ledger: LedgerEntry[] = [
    { profile: 'live', ts: 0, type: 'start', amount: 10_000 },
    { profile: 'live', ts: 1, type: 'stake', amount: -300 },
    { profile: 'live', ts: 2, type: 'return', amount: 200 },
    { profile: 'demo', ts: 0, type: 'start', amount: 10_000 },
  ];
  const c = makeCard('Leo', undefined, bets, ledger, NOW);

  it('counts only real matches', () => {
    expect(c).toMatchObject({ balance: 9_900, pl: 0, staked: 200, settled: 2, won: 1, lost: 1, open: 1, best: 100 });
    expect(c.recent.map((b) => b.id).sort()).toEqual(['a', 'b', 'c']);
    expect(JSON.stringify(c)).not.toContain('fixtureId');
  });

  it('sums profit by period', () => {
    expect(periodPl(c, 'week', NOW)).toBe(100);
    expect(periodPl(c, 'month', NOW)).toBe(0);
    expect(periodPl(c, 'all', NOW)).toBe(0);
  });

  it('turns a card bet back into a bet', () => {
    const b = cardBet(c.recent.find((x) => x.id === 'a')!);
    expect(b.legs[0].sels[0].key).toBe('1X2:H');
    expect(b.ret).toBe(200);
  });

  it('ranks by profit, ties share a place', () => {
    const card = (name: string, pl: number, balance = 10_000): Card => ({ ...c, name, pl, balance });
    const rows = ranking([{ id: 'x', card: card('X', 50) }, { id: 'y', card: card('Y', 300) }, { id: 'z', card: card('Z', 50) }], 'all', NOW);
    expect(rows.map((r) => [r.id, r.rank])).toEqual([['y', 1], ['x', 2], ['z', 2]]);
  });

  it('a correction counts in the balance, not in the profit', () => {
    const fixed = makeCard('Leo', undefined, bets, [...ledger, { profile: 'live', ts: 9, type: 'adjust', amount: 10_000 }], NOW);
    expect(fixed.balance).toBe(c.balance + 10_000);
    expect(fixed.pl).toBe(c.pl);
  });
});
