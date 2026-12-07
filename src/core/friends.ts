// What friends see of each other: a small public card of one player's real-match game (the
// "live" profile): balance, profit/loss, record, profit per day for the last weeks and the latest
// predictions. Built from the local game and saved to the account; only friends may read it.
import { balanceOf } from './bankroll';
import { pl, summarize } from './stats';
import { dayKey } from './time';
import type { Bet, BetLeg, LedgerEntry } from './types';

export interface CardLeg {
  league: BetLeg['league'];
  home: string;
  away: string;
  kickoff: number;
  builder?: boolean;
  sels: { key: string; market: string; odds: number; name?: string }[];
  odds: number;
  result?: BetLeg['result'];
  score?: BetLeg['score'];
}
export interface CardBet {
  id: string;
  placedAt: number;
  stake: number;
  odds: number;
  status: Bet['status'];
  outcome?: Bet['outcome'];
  ret?: number;
  settledAt?: number;
  legs: CardLeg[];
}
export interface Card {
  name: string;
  photo?: string;
  balance: number;
  pl: number;
  staked: number;
  settled: number;
  won: number;
  lost: number;
  open: number;
  best: number;
  /** Day ("2026-12-07") → profit/loss of the predictions settled that day, the last 35 days. */
  days: Record<string, number>;
  recent: CardBet[];
  /** When the card was made (ms). */
  at: number;
}

const RECENT = 20;
const r2 = (x: number) => Math.round(x * 100) / 100;

export function makeCard(name: string, photo: string | undefined, bets: Bet[], ledger: LedgerEntry[], now: number): Card {
  const live = bets.filter((b) => b.profile === 'live');
  const s = summarize(live);
  const days: Record<string, number> = {};
  const from = now - 35 * 86_400_000;
  for (const b of live) if (b.status === 'settled' && (b.settledAt ?? 0) >= from) days[dayKey(b.settledAt!)] = r2((days[dayKey(b.settledAt!)] ?? 0) + pl(b));
  const recent = [...live]
    .sort((a, b) => b.placedAt - a.placedAt)
    .slice(0, RECENT)
    .map(
      (b): CardBet => ({
        id: b.id,
        placedAt: b.placedAt,
        stake: b.stake,
        odds: b.odds,
        status: b.status,
        ...(b.outcome ? { outcome: b.outcome } : {}),
        ...(b.ret !== undefined ? { ret: b.ret } : {}),
        ...(b.settledAt ? { settledAt: b.settledAt } : {}),
        legs: b.legs.map((l) => ({
          league: l.league,
          home: l.home,
          away: l.away,
          kickoff: l.kickoff,
          ...(l.builder ? { builder: true } : {}),
          sels: l.sels.map((x) => ({ key: x.key, market: x.market, odds: x.odds, ...(x.name ? { name: x.name } : {}) })),
          odds: l.odds,
          ...(l.result ? { result: l.result } : {}),
          ...(l.score ? { score: { home: l.score.home, away: l.score.away } } : {}),
        })),
      }),
    );
  return {
    name: name.slice(0, 24) || 'Player',
    ...(photo ? { photo } : {}),
    balance: balanceOf(ledger.filter((e) => e.profile === 'live')),
    pl: r2(s.pl),
    staked: r2(s.staked),
    settled: s.settled,
    won: s.won,
    lost: s.lost,
    open: live.filter((b) => b.status === 'open').length,
    best: r2(s.biggestWin),
    days,
    recent,
    at: now,
  };
}

/** A friend's prediction as a full Bet, to show with the same card as one's own. */
export function cardBet(b: CardBet): Bet {
  return {
    id: b.id,
    profile: 'live',
    placedAt: b.placedAt,
    stake: b.stake,
    odds: b.odds,
    fair: 0,
    expFactor: 1,
    status: b.status,
    outcome: b.outcome,
    ret: b.ret,
    settledAt: b.settledAt,
    legs: b.legs.map((l) => ({
      fixtureId: '',
      league: l.league,
      home: l.home,
      away: l.away,
      kickoff: l.kickoff,
      builder: !!l.builder,
      sels: l.sels.map((x) => ({ key: x.key, market: x.market as BetLeg['sels'][number]['market'], odds: x.odds, fair: 0, src: 'market' as const, name: x.name })),
      odds: l.odds,
      fair: 0,
      expFactor: 1,
      result: l.result,
      score: l.score,
    })),
  } as Bet;
}

export type Period = 'week' | 'month' | 'all';

/** Profit/loss in a period: the last 7 or 30 days (from the card's days), or all time. */
export function periodPl(c: Card, period: Period, now: number): number {
  if (period === 'all') return c.pl;
  const n = period === 'week' ? 7 : 30;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += c.days[dayKey(now - i * 86_400_000)] ?? 0;
  return r2(sum);
}

export const roiOf = (c: Card) => (c.staked > 0 ? c.pl / c.staked : 0);
export const winRateOf = (c: Card) => (c.won + c.lost > 0 ? c.won / (c.won + c.lost) : 0);

export interface Row {
  id: string;
  card: Card;
  value: number;
  rank: number;
}

/** The friends table: ranked by profit in the period (ties share a place), then by balance. */
export function ranking(cards: { id: string; card: Card }[], period: Period, now: number): Row[] {
  const rows = cards.map((x) => ({ ...x, value: periodPl(x.card, period, now), rank: 0 }));
  rows.sort((a, b) => b.value - a.value || b.card.balance - a.card.balance || a.card.name.localeCompare(b.card.name));
  rows.forEach((r, i) => (r.rank = i > 0 && r.value === rows[i - 1].value ? rows[i - 1].rank : i + 1));
  return rows;
}

/** The card without the time it was made, to tell whether it changed. */
export const cardKey = (c: Card) => JSON.stringify({ ...c, at: 0 });
