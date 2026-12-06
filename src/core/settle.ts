// Settlement rules (standard bookmaker practice, regular time only):
//  - Markets settle on the 90-minute score (+ stoppage time); extra time and penalties do not count.
//  - Cancelled, abandoned or awarded matches are void (stake returned for that leg).
//  - A match postponed / moved more than 48 hours after the original kick-off is void.
//  - If no result can be found 4 days after kick-off the leg is void ("result unavailable");
//    for goalscorer, corner and card selections the statistics are awaited for 8 days.
//  - Accumulators: void legs count as odds 1.00; half results use the half-win / half-loss factor.
//  - Bet Builder: every selection must win; the whole builder is void if the match is void.
//  - Goalscorer, corner and card markets settle on match stats (see props.ts). A player who does
//    not take part makes his selection void; in a Bet Builder that voids the whole builder.
//  - In-play predictions are void if a goal or red card came at or within a minute after the
//    minute they were placed in but was not yet in the live data then (inplay.ts).
import { INPLAY_SAFETY_MINUTES } from './inplay';
import { evaluate, factorOf, isScoreKey } from './markets';
import { evaluateProp } from './props';
import type { Bet, BetLeg, BetOutcome, Fixture, LegResult } from './types';

export const H = 3600_000;
export const POSTPONE_VOID_MS = 48 * H;
export const RESULT_TIMEOUT_MS = 96 * H;
/** Corner, card and goalscorer statistics can take a few days to arrive from the free sources. */
export const STATS_TIMEOUT_MS = 8 * 24 * H;
/** Time after kick-off when a match is expected to be over (used to decide when to look for results). */
export const MATCH_DURATION_MS = 115 * 60_000;

/** Without the minutes of goals and red cards, an in-play prediction waits this long (from kick-off)... */
export const INPLAY_TIMELINE_WAIT_MS = 6 * H;
/** ...and is void after this when goals came after it (they may have come right at the moment it was placed). */
export const INPLAY_TIMELINE_MAX_MS = 48 * H;

export const money = (x: number) => Math.round(x * 100) / 100;

export function resolveLeg(leg: BetLeg, fx: Fixture | undefined, now: number): { result: LegResult; factor: number } | null {
  if (leg.result) return null;
  const voidRes = { result: 'V' as const, factor: 1 };
  if (fx) {
    if (fx.status === 'finished' && fx.score) {
      const { home: h, away: a } = fx.score;
      if (leg.inplay) {
        // needs the minutes of the goals and red cards; a list that misses goals is not enough
        const tl = fx.timeline;
        if (tl && tl.filter((e) => e.k === 'g').length === h + a) {
          const upto = leg.inplay.minute + INPLAY_SAFETY_MINUTES + 1e-9;
          const goals = tl.filter((e) => e.k === 'g' && e.m <= upto).length,
            reds = tl.filter((e) => e.k === 'r' && e.m <= upto).length;
          if (goals > leg.inplay.goals || reds > leg.inplay.reds) return voidRes;
        } else if (h + a === leg.inplay.goals) {
          // no goal after the prediction; wait a while for the minutes of any red card
          if (now - leg.kickoff < INPLAY_TIMELINE_WAIT_MS) return null;
        } else return now - leg.kickoff > INPLAY_TIMELINE_MAX_MS ? voidRes : null;
      }
      const res = leg.sels.map((s) => (isScoreKey(s.key) ? evaluate(s.key, h, a) : evaluateProp(s.key, fx.stats)));
      if (leg.builder) {
        // a known loss settles at once; otherwise wait for every selection
        if (res.some((r) => r === 'L')) return { result: 'L', factor: 0 };
        if (res.some((r) => r === null)) return now - leg.kickoff > STATS_TIMEOUT_MS ? voidRes : null;
        if (res.some((r) => r === 'V')) return voidRes;
        return { result: 'W', factor: leg.odds };
      }
      const o = res[0];
      if (o === null) return now - leg.kickoff > STATS_TIMEOUT_MS ? voidRes : null;
      if (o === 'V') return voidRes;
      return { result: o, factor: factorOf(o, leg.odds) };
    }
    if (fx.status === 'cancelled' || fx.status === 'abandoned' || fx.status === 'awarded') return voidRes;
    if (fx.kickoff - leg.kickoff > POSTPONE_VOID_MS) return voidRes;
    if (fx.status === 'postponed' && now - leg.kickoff > POSTPONE_VOID_MS) return voidRes;
  }
  if (now - leg.kickoff > RESULT_TIMEOUT_MS) return voidRes;
  return null;
}

export function outcomeOf(stake: number, ret: number): BetOutcome {
  if (ret > stake + 0.004) return 'won';
  if (Math.abs(ret - stake) <= 0.004) return 'void';
  return 'lost';
}

/**
 * Apply fixture data to a bet. Returns the updated bet if anything changed, otherwise null.
 * A bet is settled as soon as one leg loses, or when every leg is resolved.
 */
export function settleBet(bet: Bet, getFixture: (id: string) => Fixture | undefined, now: number): Bet | null {
  let changed = false;
  const legs: BetLeg[] = bet.legs.map((leg) => {
    const fx = getFixture(leg.fixtureId);
    // remember the last odds seen before kick-off (closing line)
    let l = leg;
    if (!leg.builder && fx && now < fx.kickoff && fx.selections.length) {
      const cur = fx.selections.find((s) => s.key === leg.sels[0].key);
      if (cur && cur.odds !== leg.closeOdds) {
        l = { ...l, closeOdds: cur.odds };
        changed = true;
      }
    }
    const r = resolveLeg(l, fx, now);
    if (!r) return l;
    changed = true;
    return { ...l, result: r.result, factor: r.factor, score: fx?.score, settledAt: now };
  });
  if (!changed) return null;
  const next: Bet = { ...bet, legs };
  if (bet.status === 'open') {
    const lost = legs.some((l) => l.result && l.factor === 0);
    const done = legs.every((l) => l.result);
    if (lost || done) {
      const ret = lost ? 0 : money(bet.stake * legs.reduce((p, l) => p * (l.factor ?? 1), 1));
      next.status = 'settled';
      next.ret = ret;
      next.outcome = outcomeOf(bet.stake, ret);
      next.settledAt = now;
    }
  }
  return next;
}

export function legLabelResult(r?: LegResult): 'won' | 'lost' | 'void' | 'half-won' | 'half-lost' | 'pending' {
  switch (r) {
    case 'W':
      return 'won';
    case 'L':
      return 'lost';
    case 'HW':
      return 'half-won';
    case 'HL':
      return 'half-lost';
    case 'P':
    case 'V':
      return 'void';
    default:
      return 'pending';
  }
}
