// Performance analytics. Profit/loss only counts settled predictions; daily allowances are excluded.
import { START_BANKROLL } from './bankroll';
import { marketOf } from './markets';
import { dayKey, monthKey, weekKey } from './time';
import type { Bet, BetCategory, LeagueCode, LedgerEntry, MarketType } from './types';

export function betCategory(b: Bet): BetCategory {
  if (b.legs.length > 1) return 'acca';
  return b.legs[0].builder ? 'builder' : 'single';
}

/** Prediction type: the market for singles, otherwise 'builder' or 'acca'. */
export type PredType = MarketType | 'builder' | 'acca';
export function predType(b: Bet): PredType {
  const c = betCategory(b);
  if (c !== 'single') return c;
  return marketOf(b.legs[0].sels[0].key);
}

export function betLeague(b: Bet): LeagueCode | 'mixed' {
  const set = new Set(b.legs.map((l) => l.league));
  return set.size === 1 ? b.legs[0].league : 'mixed';
}

export const pl = (b: Bet) => (b.ret ?? 0) - b.stake;

export interface Filter {
  from?: number;
  to?: number;
  league?: LeagueCode | 'all';
  category?: BetCategory | 'all';
  market?: PredType | 'all';
}

export function applyFilter(bets: Bet[], f: Filter): Bet[] {
  return bets.filter((b) => {
    const t = b.settledAt ?? b.placedAt;
    if (f.from && t < f.from) return false;
    if (f.to && t > f.to) return false;
    if (f.league && f.league !== 'all' && !b.legs.some((l) => l.league === f.league)) return false;
    if (f.category && f.category !== 'all' && betCategory(b) !== f.category) return false;
    if (f.market && f.market !== 'all' && predType(b) !== f.market) return false;
    return true;
  });
}

export interface Summary {
  settled: number;
  won: number;
  lost: number;
  void: number;
  staked: number;
  returned: number;
  pl: number;
  roi: number; // pl / staked
  winRate: number; // won / (won + lost)
  lossRate: number;
  avgOdds: number;
  avgStake: number;
  biggestWin: number;
  biggestLoss: number;
  longestWin: number;
  longestLoss: number;
  maxDD: number;
  maxDDPct: number;
  expectedPl: number; // at fair (de-margined) market prices
  clv: number | null; // average closing-line value for singles
  clvN: number;
}

export function settledSorted(bets: Bet[]): Bet[] {
  return bets.filter((b) => b.status === 'settled').sort((a, b) => (a.settledAt ?? 0) - (b.settledAt ?? 0));
}

export function summarize(all: Bet[]): Summary {
  const bets = settledSorted(all);
  let won = 0,
    lost = 0,
    vd = 0,
    staked = 0,
    returned = 0,
    oddsSum = 0,
    biggestWin = 0,
    biggestLoss = 0,
    expectedPl = 0;
  let curW = 0,
    curL = 0,
    longestWin = 0,
    longestLoss = 0;
  let equity = START_BANKROLL,
    peak = START_BANKROLL,
    maxDD = 0,
    maxDDPct = 0;
  let clvSum = 0,
    clvN = 0;
  for (const b of bets) {
    const p = pl(b);
    staked += b.stake;
    returned += b.ret ?? 0;
    expectedPl += b.stake * (b.expFactor - 1);
    if (b.outcome === 'won') {
      won++;
      curW++;
      curL = 0;
    } else if (b.outcome === 'lost') {
      lost++;
      curL++;
      curW = 0;
    } else vd++;
    if (b.outcome !== 'void') oddsSum += b.odds;
    longestWin = Math.max(longestWin, curW);
    longestLoss = Math.max(longestLoss, curL);
    biggestWin = Math.max(biggestWin, p);
    biggestLoss = Math.min(biggestLoss, p);
    equity += p;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDD) {
      maxDD = dd;
      maxDDPct = peak > 0 ? dd / peak : 0;
    }
    const leg = b.legs[0];
    if (b.legs.length === 1 && !leg.builder && leg.closeOdds && b.outcome !== undefined) {
      clvSum += b.odds / leg.closeOdds - 1;
      clvN++;
    }
  }
  const decided = won + lost;
  const plTotal = returned - staked;
  return {
    settled: bets.length,
    won,
    lost,
    void: vd,
    staked,
    returned,
    pl: plTotal,
    roi: staked > 0 ? plTotal / staked : 0,
    winRate: decided ? won / decided : 0,
    lossRate: decided ? lost / decided : 0,
    avgOdds: won + lost ? oddsSum / (won + lost) : 0,
    avgStake: bets.length ? staked / bets.length : 0,
    biggestWin,
    biggestLoss,
    longestWin,
    longestLoss,
    maxDD,
    maxDDPct,
    expectedPl,
    clv: clvN ? clvSum / clvN : null,
    clvN,
  };
}

export interface GroupRow {
  key: string;
  count: number;
  won: number;
  lost: number;
  staked: number;
  pl: number;
  roi: number;
  winRate: number;
  avgOdds: number;
}

export function groupBy(all: Bet[], keyFn: (b: Bet) => string): GroupRow[] {
  const map = new Map<string, Bet[]>();
  for (const b of settledSorted(all)) {
    const k = keyFn(b);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(b);
  }
  return [...map.entries()]
    .map(([key, bs]) => {
      const s = summarize(bs);
      return {
        key,
        count: s.settled,
        won: s.won,
        lost: s.lost,
        staked: s.staked,
        pl: s.pl,
        roi: s.roi,
        winRate: s.winRate,
        avgOdds: s.avgOdds,
      };
    })
    .sort((a, b) => b.count - a.count);
}

export function oddsBand(o: number): string {
  if (o < 1.5) return '1.01–1.49';
  if (o < 2) return '1.50–1.99';
  if (o < 3) return '2.00–2.99';
  if (o < 5) return '3.00–4.99';
  if (o < 10) return '5.00–9.99';
  return '10.00+';
}
export const ODDS_BANDS = ['1.01–1.49', '1.50–1.99', '2.00–2.99', '3.00–4.99', '5.00–9.99', '10.00+'];

export type PeriodUnit = 'day' | 'week' | 'month';
export interface PeriodRow {
  key: string;
  count: number;
  staked: number;
  pl: number;
  roi: number;
}

export function periodSeries(all: Bet[], unit: PeriodUnit): PeriodRow[] {
  const fn = unit === 'day' ? dayKey : unit === 'week' ? weekKey : monthKey;
  const map = new Map<string, PeriodRow>();
  for (const b of settledSorted(all)) {
    const k = fn(b.settledAt!);
    const r = map.get(k) ?? { key: k, count: 0, staked: 0, pl: 0, roi: 0 };
    r.count++;
    r.staked += b.stake;
    r.pl += pl(b);
    map.set(k, r);
  }
  return [...map.values()]
    .map((r) => ({ ...r, roi: r.staked ? r.pl / r.staked : 0 }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

export interface BankrollPoint {
  ts: number;
  balance: number;
  pl: number; // cumulative betting profit/loss (settled only)
}

/** Balance after every ledger movement, together with cumulative settled profit/loss. */
export function bankrollSeries(ledger: LedgerEntry[], bets: Bet[]): BankrollPoint[] {
  type Ev = { ts: number; dBal: number; dPl: number };
  // the starting bankroll always comes first, even if a clock skew stamped another entry earlier;
  // a correction (adjust) belongs with it: it repairs the starting money, it is not new money now
  const firstTs = Math.min(...ledger.map((e) => e.ts));
  const evs: Ev[] = ledger.map((e) => ({ ts: e.type === 'start' || e.type === 'adjust' ? Math.min(e.ts, firstTs) : e.ts, dBal: e.amount, dPl: 0 }));
  for (const b of bets) if (b.status === 'settled' && b.settledAt) evs.push({ ts: b.settledAt, dBal: 0, dPl: pl(b) });
  evs.sort((a, b) => a.ts - b.ts || b.dBal - a.dBal);
  const out: BankrollPoint[] = [];
  let bal = 0,
    cum = 0;
  for (const e of evs) {
    bal += e.dBal;
    cum += e.dPl;
    const point = { ts: e.ts, balance: Math.round(bal * 100) / 100, pl: Math.round(cum * 100) / 100 };
    if (out.length && out[out.length - 1].ts === e.ts) out[out.length - 1] = point;
    else out.push(point);
  }
  return out;
}

export interface CalBucket {
  lo: number;
  hi: number;
  n: number;
  predicted: number;
  actual: number;
}

/** Predicted probability vs. actual hit rate, in 10 % buckets. */
export function calibration(all: Bet[], source: 'market' | 'user'): { buckets: CalBucket[]; brier: number | null; n: number } {
  const rows = settledSorted(all)
    .filter((b) => b.outcome !== 'void')
    .map((b) => ({ p: source === 'market' ? b.fair : b.userProb, y: b.outcome === 'won' ? 1 : 0 }))
    .filter((r): r is { p: number; y: number } => typeof r.p === 'number');
  const buckets: CalBucket[] = [];
  for (let i = 0; i < 10; i++) buckets.push({ lo: i / 10, hi: (i + 1) / 10, n: 0, predicted: 0, actual: 0 });
  let brier = 0;
  for (const r of rows) {
    const i = Math.min(9, Math.floor(r.p * 10));
    const bk = buckets[i];
    bk.n++;
    bk.predicted += r.p;
    bk.actual += r.y;
    brier += (r.p - r.y) ** 2;
  }
  for (const bk of buckets)
    if (bk.n) {
      bk.predicted /= bk.n;
      bk.actual /= bk.n;
    }
  return { buckets, brier: rows.length ? brier / rows.length : null, n: rows.length };
}

/** Leg-level hit rate by market across all bets (including accumulator legs). */
export function legHitRates(all: Bet[]): { key: string; n: number; hits: number; rate: number; avgOdds: number }[] {
  const map = new Map<string, { n: number; hits: number; odds: number }>();
  for (const b of all)
    for (const l of b.legs) {
      if (!l.result || l.result === 'V' || l.result === 'P') continue;
      const k = l.builder ? 'builder' : marketOf(l.sels[0].key);
      const r = map.get(k) ?? { n: 0, hits: 0, odds: 0 };
      r.n++;
      r.odds += l.odds;
      if (l.result === 'W') r.hits++;
      else if (l.result === 'HW') r.hits += 0.5;
      else if (l.result === 'HL') r.hits += 0;
      map.set(k, r);
    }
  return [...map.entries()].map(([key, r]) => ({ key, n: r.n, hits: r.hits, rate: r.n ? r.hits / r.n : 0, avgOdds: r.n ? r.odds / r.n : 0 }));
}
