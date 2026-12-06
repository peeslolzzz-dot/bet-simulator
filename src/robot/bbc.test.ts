import { describe, expect, it } from 'vitest';
import { bbcUrl, findBbcEvent, parseBbc } from './bbc';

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

  it('builds the request for one league', () => {
    const u = new URL(bbcUrl('LALIGA', '2026-11-28', '2026-11-30'));
    expect(u.searchParams.get('urn')).toBe('urn:bbc:sportsdata:football:tournament:spanish-la-liga');
    expect(u.searchParams.get('selectedStartDate')).toBe('2026-11-28');
  });
});
