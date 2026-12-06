// Virtual bankroll rules: 10 000 kr at the start, plus 200 kr credited automatically for every
// new calendar day. There is no way to buy, claim or top up money, and the daily credit does not
// depend on wins or losses (no loss-chasing mechanics). Allowances are excluded from profit/loss stats.
import { daysBetween, parseDayKey } from './time';
import type { LedgerEntry, Profile } from './types';

export const START_BANKROLL = 10_000;
export const DAILY_ALLOWANCE = 200;

export function allowanceEntries(profile: Profile, lastKey: string, todayKey: string): LedgerEntry[] {
  return daysBetween(lastKey, todayKey).map((k) => ({
    profile,
    ts: parseDayKey(k),
    type: 'allowance' as const,
    amount: DAILY_ALLOWANCE,
  }));
}

export function balanceOf(entries: LedgerEntry[]): number {
  return Math.round(entries.reduce((s, e) => s + e.amount, 0) * 100) / 100;
}
