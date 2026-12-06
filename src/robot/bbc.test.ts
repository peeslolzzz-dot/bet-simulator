import { describe, expect, it } from 'vitest';
import { bbcDays, bbcUrl, findBbcEvent, parseBbc } from './bbc';

const ev = (id: string, start: string, home: string, away: string, status: string, label: string, hs?: string, as?: string, extra: Record<string, string> = {}) => ({
  id,
  startDateTime: start,
  status,
  periodLabel: { value: label },
  home: { fullName: home, ...(hs !== undefined ? { score: hs, runningScores: { halftime: '0', fulltime: hs, ...extra } } : {}) },
  away: { fullName: away, ...(as !== undefined ? { score: as, runningScores: { halftime: '0', fulltime: as } } : {}) },
});
const feed = {
  eventGroups: [
    {
      secondaryGroups: [
        {
          events: [
            ev('a', '2026-11-28T15:00:00Z', 'Manchester United', 'Brentford', 'PostEvent', 'FT', '0', '4'),
            ev('b', '2026-11-28T15:00:00Z', 'Leeds United', 'Coventry City', 'MidEvent', "80'", '3', '0'),
            ev('c', '2026-11-29T12:00:00Z', 'Everton', 'Liverpool', 'PostEvent', 'PENS', '1', '1', { penaltyShootout: '4' }),
            ev('d', '2026-11-29T14:00:00Z', 'Fulham', 'Bournemouth', 'Postponed', 'Match Postponed'),
            ev('e', '2026-11-30T16:30:00Z', 'Manchester City', 'Arsenal', 'PreEvent', 'Scheduled'),
          ],
        },
      ],
    },
  ],
};

describe('BBC scores feed', () => {
  const events = parseBbc(feed);
  const fx = (home: string, away: string, iso: string) => ({ kickoff: Date.parse(iso), home: { id: '', name: home }, away: { id: '', name: away } });

  it('reads full-time scores only', () => {
    expect(events.find((e) => e.id === 'a')).toMatchObject({ status: 'finished', score: { home: 0, away: 4 } });
    expect(events.find((e) => e.id === 'b')).toMatchObject({ status: 'live' });
    expect(events.find((e) => e.id === 'b')!.score).toBeUndefined();
    // penalties: the regular-time score is not certain from this feed, so it is not used
    expect(events.find((e) => e.id === 'c')).toMatchObject({ status: 'other' });
    expect(events.find((e) => e.id === 'd')).toMatchObject({ status: 'postponed' });
  });

  it('finds the same match by names and kick-off', () => {
    expect(findBbcEvent(fx('Man United', 'Brentford', '2026-11-28T15:00:00Z'), events)?.id).toBe('a');
    expect(findBbcEvent(fx('Leeds', 'Coventry', '2026-11-28T15:00:00Z'), events)?.id).toBe('b');
    // a different opponent or a different day is not the same match
    expect(findBbcEvent(fx('Man United', 'Chelsea', '2026-11-28T15:00:00Z'), events)).toBeUndefined();
    expect(findBbcEvent(fx('Man United', 'Brentford', '2026-11-21T15:00:00Z'), events)).toBeUndefined();
    // Manchester City is not Manchester United
    expect(findBbcEvent(fx('Man City', 'Brentford', '2026-11-28T15:00:00Z'), events)).toBeUndefined();
  });

  it('builds the request for one league and day', () => {
    const u = new URL(bbcUrl('LALIGA', '2026-11-28', '2026-12-06'));
    expect(u.searchParams.get('urn')).toBe('urn:bbc:sportsdata:football:tournament:spanish-la-liga');
    expect(u.searchParams.get('selectedStartDate')).toBe('2026-11-28');
    expect(u.searchParams.get('selectedEndDate')).toBe('2026-11-28');
    expect(u.searchParams.get('todayDate')).toBe('2026-12-06');
    // never a day after today: the feed answers that with HTTP 400
    expect(new URL(bbcUrl('LALIGA', '2026-12-07', '2026-12-06')).searchParams.get('selectedEndDate')).toBe('2026-12-06');
    expect(bbcDays([Date.parse('2026-12-06T15:00:00Z')], '2026-12-06')).toEqual(['2026-12-06']);
    expect(bbcDays([Date.parse('2026-12-05T23:00:00Z')], '2026-12-06')).toEqual(['2026-12-05', '2026-12-06']);
  });
});

describe('BBC live state', () => {
  const goal = (name: string, type: string, t: string) => ({ playerName: name, actionType: 'goal', actions: [{ type, timeLabel: { value: t } }] });
  const card = (name: string, type: string, t: string) => ({ playerName: name, actionType: 'card', actions: [{ type, timeLabel: { value: t } }] });
  const mid = (label: string, home: any, away: any) => ({
    eventGroups: [{ secondaryGroups: [{ events: [{ id: 'm', startDateTime: '2026-12-06T14:00:00Z', status: 'MidEvent', periodLabel: { value: label }, home, away }] }] }],
  });

  it('reads minute, score, red cards and the timeline', () => {
    const [e] = parseBbc(
      mid(
        "67'",
        { fullName: 'Leeds United', score: '2', scoreUnconfirmed: '2', actions: [goal('A', 'Goal', "12'"), goal('B', 'Penalty', "45'+2"), card('C', 'Red Card', "50'")] },
        { fullName: 'Everton', score: '1', scoreUnconfirmed: '1', actions: [goal('D', 'Own Goal', "30'"), card('E', 'Yellow Card', "20'")] },
      ),
    );
    expect(e.status).toBe('live');
    expect(e.live).toEqual({ minute: 67, score: { home: 2, away: 1 }, reds: { home: 1, away: 0 } });
    expect(e.timeline).toEqual([
      { m: 12, k: 'g' },
      { m: 30, k: 'g' },
      { m: 45.02, k: 'g' },
      { m: 50, k: 'r' },
    ]);
  });

  it('suspends while a goal is unconfirmed or the minute is unknown', () => {
    const a = parseBbc(mid("70'", { fullName: 'A', score: '1', scoreUnconfirmed: '2' }, { fullName: 'B', score: '0', scoreUnconfirmed: '0' }))[0];
    expect(a.live).toMatchObject({ suspended: true, score: { home: 2, away: 0 } });
    const b = parseBbc(mid('In Play', { fullName: 'A', score: '0' }, { fullName: 'B', score: '0' }))[0];
    expect(b.live?.suspended).toBe(true);
    const c = parseBbc(mid('HT', { fullName: 'A', score: '0' }, { fullName: 'B', score: '0' }))[0];
    expect(c.live).toEqual({ minute: 45, halfTime: true, score: { home: 0, away: 0 }, reds: { home: 0, away: 0 } });
  });
});
