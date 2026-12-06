import { describe, expect, it } from 'vitest';
import { distribution } from './markets';
import { inplayMatrix, inplayOpen, inplaySelections, parseMinute, remainingShare, withLive } from './inplay';
import { resolveLeg } from './settle';
import { buildLeg } from './slipcalc';
import type { BetLeg, Fixture, LiveInfo } from './types';

const NOW = Date.UTC(2026, 11, 6, 15, 0);
const live = (p: Partial<LiveInfo> = {}): LiveInfo => ({ at: NOW, minute: 30, score: { home: 0, away: 0 }, reds: { home: 0, away: 0 }, ...p });
const fx: Fixture = {
  id: 'f1',
  league: 'EPL',
  kickoff: NOW - 35 * 60_000,
  home: { id: 'h', name: 'Home' },
  away: { id: 'a', name: 'Away' },
  status: 'scheduled',
  selections: [],
  model: { lh: 1.5, la: 1.1, rho: 0 },
  source: 'fd',
} as unknown as Fixture;

describe('in-play prices', () => {
  it('reads match minutes', () => {
    expect(parseMinute("41'")).toEqual({ minute: 41 });
    expect(parseMinute("45'+2")).toEqual({ minute: 45.02 });
    expect(parseMinute("90+3'")).toEqual({ minute: 90.03 });
    expect(parseMinute('HT')).toEqual({ minute: 45, halfTime: true });
    expect(parseMinute('In Play')).toBeUndefined();
    expect(parseMinute('')).toBeUndefined();
  });

  it('shares of the match left', () => {
    expect(remainingShare({ minute: 0 })).toBeCloseTo(1, 5);
    expect(remainingShare({ minute: 45, halfTime: true })).toBeCloseTo(0.55, 5);
    expect(remainingShare({ minute: 46 })).toBeCloseTo(0.539, 2);
    expect(remainingShare({ minute: 94 })).toBe(0);
    // falls steadily
    let last = 2;
    for (let m = 0; m <= 95; m += 5) {
      const s = remainingShare({ minute: m });
      expect(s).toBeLessThanOrEqual(last);
      last = s;
    }
  });

  it('builds the final score from the current one', () => {
    const m = inplayMatrix(fx.model!, live({ minute: 80, score: { home: 1, away: 0 } }));
    let total = 0;
    for (const row of m) for (const v of row) total += v;
    expect(total).toBeCloseTo(1, 9);
    expect(m[0][0]).toBe(0); // 1-0 already
    const home = distribution('1X2:H', m);
    expect(home.W).toBeGreaterThan(0.8);
    // a red card for the leader makes the comeback more likely
    const red = distribution('1X2:H', inplayMatrix(fx.model!, live({ minute: 80, score: { home: 1, away: 0 }, reds: { home: 1, away: 0 } })));
    expect(red.W).toBeLessThan(home.W);
  });

  it('only offers goal lines above the current total, with a margin', () => {
    const sels = inplaySelections(fx, live({ minute: 60, score: { home: 2, away: 1 } }), NOW);
    const lines = sels.filter((s) => s.key.startsWith('OU:') && s.key.endsWith(':O')).map((s) => Number(s.key.split(':')[1]));
    expect(lines.length).toBeGreaterThan(0);
    expect(Math.min(...lines)).toBeGreaterThan(3);
    const x = ['1X2:H', '1X2:D', '1X2:A'].map((k) => sels.find((s) => s.key === k)!);
    const book = x.reduce((s, y) => s + 1 / y.odds, 0);
    expect(book).toBeGreaterThan(1.04);
  });

  it('suspends prices on stale data, goal checks and late in the match', () => {
    expect(inplayOpen(live(), NOW + 10_000)).toBe(true);
    expect(inplayOpen(live(), NOW + 60_000)).toBe(false);
    expect(inplayOpen(live({ suspended: true }), NOW)).toBe(false);
    expect(inplayOpen(live({ minute: 86 }), NOW)).toBe(false);
    expect(inplayOpen(live({ minute: 45, halfTime: true }), NOW)).toBe(true);
    expect(withLive(fx, live({ suspended: true }), NOW).selections).toEqual([]);
    expect(withLive({ ...fx, status: 'finished' }, live(), NOW).live).toBeUndefined();
  });

  it('accepts single in-play picks and records the state', () => {
    const f = withLive(fx, live({ minute: 30, score: { home: 0, away: 1 } }), NOW);
    const c = buildLeg({ fixtureId: 'f1', builder: false, keys: ['1X2:H'], seen: {} }, f, NOW + 1000);
    expect(c.error).toBeUndefined();
    expect(c.leg!.inplay).toEqual({ minute: 30, goals: 1, reds: 0, score: { home: 0, away: 1 } });
    expect(buildLeg({ fixtureId: 'f1', builder: true, keys: ['1X2:H', 'BTTS:Y'], seen: {} }, f, NOW).error).toBe('inplayBuilder');
    expect(buildLeg({ fixtureId: 'f1', builder: false, keys: ['1X2:H'], seen: {} }, f, NOW + 120_000).error).toBe('suspended');
    // without live data a started match stays closed
    expect(buildLeg({ fixtureId: 'f1', builder: false, keys: ['1X2:H'], seen: {} }, fx, NOW).error).toBe('started');
  });
});

describe('in-play settlement', () => {
  const leg = (minute: number, goals: number): BetLeg =>
    ({
      fixtureId: 'f1',
      league: 'EPL',
      home: 'Home',
      away: 'Away',
      kickoff: fx.kickoff,
      builder: false,
      sels: [{ key: '1X2:H', market: '1X2', odds: 3, fair: 0.3 }],
      odds: 3,
      fair: 0.3,
      expFactor: 0.9,
      inplay: { minute, goals, reds: 0, score: { home: 0, away: goals } },
    }) as BetLeg;
  const done = (score: { home: number; away: number }, timeline?: Fixture['timeline']): Fixture => ({ ...fx, status: 'finished', score, timeline });
  const later = fx.kickoff + 3 * 3600_000;

  it('settles on the final score when nothing happened around the pick', () => {
    const r = resolveLeg(leg(30, 1), done({ home: 2, away: 1 }, [{ m: 12, k: 'g' }, { m: 50, k: 'g' }, { m: 77, k: 'g' }]), later);
    expect(r).toEqual({ result: 'W', factor: 3 });
  });

  it('voids a pick placed at or just before a goal the app had not shown', () => {
    expect(resolveLeg(leg(30, 1), done({ home: 2, away: 1 }, [{ m: 12, k: 'g' }, { m: 31, k: 'g' }, { m: 77, k: 'g' }]), later)).toEqual({ result: 'V', factor: 1 });
    expect(resolveLeg(leg(30, 1), done({ home: 2, away: 1 }, [{ m: 12, k: 'g' }, { m: 29, k: 'g' }, { m: 77, k: 'g' }]), later)).toEqual({ result: 'V', factor: 1 });
    expect(resolveLeg(leg(30, 0), done({ home: 1, away: 0 }, [{ m: 30.5, k: 'r' }, { m: 70, k: 'g' }]), later)).toEqual({ result: 'V', factor: 1 });
    // live scores can trail the TV picture: a goal up to 2 minutes after the pick still voids it
    expect(resolveLeg(leg(30, 1), done({ home: 2, away: 1 }, [{ m: 12, k: 'g' }, { m: 32, k: 'g' }, { m: 77, k: 'g' }]), later)).toEqual({ result: 'V', factor: 1 });
    expect(resolveLeg(leg(30, 1), done({ home: 2, away: 1 }, [{ m: 12, k: 'g' }, { m: 33, k: 'g' }, { m: 77, k: 'g' }]), later)).toEqual({ result: 'W', factor: 3 });
  });

  it('waits for the goal minutes, settles without them when no goal came after the pick', () => {
    expect(resolveLeg(leg(30, 1), done({ home: 2, away: 1 }), later)).toBeNull();
    expect(resolveLeg(leg(30, 1), done({ home: 2, away: 1 }), fx.kickoff + 49 * 3600_000)).toEqual({ result: 'V', factor: 1 });
    expect(resolveLeg(leg(30, 1), done({ home: 0, away: 1 }), later)).toBeNull();
    expect(resolveLeg(leg(30, 1), done({ home: 0, away: 1 }), fx.kickoff + 7 * 3600_000)).toEqual({ result: 'L', factor: 0 });
  });
});
