import { describe, expect, it } from 'vitest';
import { balanceOf } from './bankroll';
import { gameKey, mergeGame, type Game } from './merge';
import type { Bet, LedgerEntry } from './types';

const D = 86_400_000;
const T = Date.parse('2026-12-01T00:00:00Z');
const bet = (id: string, t: number, extra: Partial<Bet> = {}): Bet => ({ id, profile: 'live', placedAt: t, stake: 100, legs: [], odds: 2, fair: 0.5, expFactor: 1, status: 'open', ...extra });
const L = (type: LedgerEntry['type'], ts: number, amount: number, betId?: string): LedgerEntry => ({ profile: 'live', ts, type, amount, ...(betId ? { betId } : {}) });

const base = (): Game => ({
  bets: [bet('a', T + 1000)],
  ledger: [L('start', T, 10_000), L('allowance', T + D, 100), L('stake', T + 1000, -100, 'a')],
  allowance: { live: '2026-12-02' },
  resetAt: {},
});

describe('one game on two devices', () => {
  it('adds what each device did and never pays the same money twice', () => {
    const phone = base();
    const laptop = base();
    // the phone settles bet a, the laptop places bet b; both pay the next day's allowance
    phone.bets[0] = { ...phone.bets[0], status: 'settled', ret: 200, settledAt: T + 2 * D };
    phone.ledger.push(L('return', T + 2 * D, 200, 'a'), L('allowance', T + 2 * D, 100));
    laptop.bets.push(bet('b', T + 2 * D + 5));
    laptop.ledger.push(L('allowance', T + 2 * D, 100), L('stake', T + 2 * D + 5, -100, 'b'));
    laptop.allowance.live = '2026-12-03';

    const m = mergeGame(phone, laptop);
    expect(m.bets.map((b) => [b.id, b.status])).toEqual([
      ['a', 'settled'],
      ['b', 'open'],
    ]);
    // 10,000 + 2 allowances − 2 stakes + 1 return
    expect(balanceOf(m.ledger)).toBe(10_000 + 200 - 200 + 200);
    expect(m.allowance.live).toBe('2026-12-03');
    // merging again changes nothing, in either order
    expect(gameKey(mergeGame(m, phone))).toBe(gameKey(m));
    expect(gameKey(mergeGame(laptop, phone))).toBe(gameKey(m));
  });

  it('keeps one starting bankroll, the earliest', () => {
    const a = { ...base(), ledger: [L('start', T + 50, 10_000)], bets: [] };
    const b = { ...base(), ledger: [L('start', T, 10_000)], bets: [] };
    expect(mergeGame(a, b).ledger).toEqual([L('start', T, 10_000)]);
  });

  it('forgets history from before a reset on any device', () => {
    const old = base();
    const fresh: Game = { bets: [], ledger: [L('start', T + 3 * D, 10_000)], allowance: { live: '2026-12-04' }, resetAt: { live: T + 3 * D } };
    const m = mergeGame(old, fresh);
    expect(m.bets).toEqual([]);
    expect(m.ledger).toEqual([L('start', T + 3 * D, 10_000)]);
  });
});
