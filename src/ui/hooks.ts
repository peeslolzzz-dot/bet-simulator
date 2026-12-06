import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { balanceOf } from '../core/bankroll';
import type { Bet, Fixture, LedgerEntry, Profile } from '../core/types';
import { db } from '../data/db';
import { demoFixtureById, demoFixtures } from '../data/demo/generator';
import { nowFor, sourceOf, useSettings } from '../state/settings';

/** Current time for the active profile (demo mode can run ahead of real time). Re-renders every 30 s. */
export function useNow(): number {
  const mode = useSettings((s) => s.mode);
  const offset = useSettings((s) => s.demoOffset);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const i = setInterval(() => setTick((x) => x + 1), 30_000);
    return () => clearInterval(i);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => nowFor(mode, offset), [mode, offset, tick]);
}

export function useProfile(): Profile {
  return useSettings((s) => s.mode);
}

export function useFixtures(now: number): { list: Fixture[]; loading: boolean } {
  const mode = useSettings((s) => s.mode);
  const leagues = useSettings((s) => s.leagues);
  const provider = useSettings((s) => s.provider);
  const minute = Math.floor(now / 60_000);
  const demo = useMemo(() => (mode === 'demo' ? demoFixtures(minute * 60_000, leagues) : []), [mode, leagues, minute]);
  const live = useLiveQuery(
    () =>
      mode === 'live'
        ? db.fixtures
            .where('kickoff')
            .above(minute * 60_000 - 6 * 3600_000)
            .filter((f) => (provider === 'robot' ? (f.source === 'espn' || f.source === 'oddsapi' || f.source === 'fd' || f.source === 'ls') && !f.ref?.hiddenBy : f.source === sourceOf(provider)) && leagues.includes(f.league))
            .sortBy('kickoff')
        : Promise.resolve([] as Fixture[]),
    [mode, provider, leagues.join(','), Math.floor(minute / 5)],
  );
  return mode === 'demo' ? { list: demo, loading: false } : { list: live ?? [], loading: live === undefined };
}

/** Fixture lookup for slip / bet items (falls back to storage or the demo generator). */
export function useFixtureLookup(ids: string[], list: Fixture[], now: number): Map<string, Fixture> {
  const mode = useSettings((s) => s.mode);
  const key = ids.join('|');
  const stored = useLiveQuery<(Fixture | undefined)[]>(() => (mode === 'live' && ids.length ? db.fixtures.bulkGet(ids) : Promise.resolve([])), [mode, key]);
  return useMemo(() => {
    const m = new Map<string, Fixture>();
    for (const f of list) m.set(f.id, f);
    if (mode === 'demo') for (const id of ids) if (!m.has(id)) { const f = demoFixtureById(id, now); if (f) m.set(id, f); }
    for (const f of stored ?? []) if (f && !m.has(f.id)) m.set(f.id, f);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, stored, mode, key, Math.floor(now / 60_000)]);
}

export function useBets(profile: Profile): Bet[] | undefined {
  return useLiveQuery(() => db.bets.where('profile').equals(profile).toArray(), [profile]);
}

export function useLedger(profile: Profile): LedgerEntry[] | undefined {
  return useLiveQuery(() => db.ledger.where('profile').equals(profile).sortBy('ts'), [profile]);
}

export function useBalance(profile: Profile): number | undefined {
  const l = useLedger(profile);
  return l ? balanceOf(l) : undefined;
}
