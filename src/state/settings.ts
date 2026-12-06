import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { LEAGUES } from '../core/leagues';
import type { LeagueCode, Profile } from '../core/types';
import { AF_DEFAULT_BASE } from '../data/apiFootball';

export type Lang = 'en' | 'no';
export type LiveProvider = 'apifootball' | 'oddsapi';
export type LimitKey = 'betsPerDay' | 'stakePerDay' | 'stakePerBet' | 'minutesPerDay';
export type Limits = Record<LimitKey, number | null>;

/** Raising or removing a limit only takes effect after this delay; lowering is immediate. */
export const LIMIT_COOLDOWN_MS = 24 * 3600_000;
/** Starting over in live mode is delayed so it can't be used to instantly refill the bankroll. */
export const RESET_DELAY_MS = 72 * 3600_000;

export interface Settings {
  lang: Lang;
  mode: Profile;
  provider: LiveProvider;
  afKey: string;
  afBase: string;
  oaKey: string;
  oaRegions: string;
  oaSpreads: boolean;
  leagues: LeagueCode[];
  refreshHours: number;
  demoOffset: number;
  limits: Limits;
  pendingLimits: Partial<Record<LimitKey, { value: number | null; at: number }>>;
  resetRequestedAt: number | null;
  set: (p: Partial<Settings>) => void;
  setLimit: (k: LimitKey, value: number | null) => void;
  applyPendingLimits: (now: number) => void;
}

const isLooser = (cur: number | null, next: number | null) => (cur === null ? false : next === null ? true : next > cur);

export const useSettings = create<Settings>()(
  persist(
    (set, get) => ({
      lang: navigator.language?.toLowerCase().startsWith('n') ? 'no' : 'en',
      mode: 'demo',
      provider: 'apifootball',
      afKey: '',
      afBase: AF_DEFAULT_BASE,
      oaKey: '',
      oaRegions: 'eu',
      oaSpreads: false,
      leagues: LEAGUES.map((l) => l.code),
      refreshHours: 6,
      demoOffset: 0,
      limits: { betsPerDay: null, stakePerDay: null, stakePerBet: null, minutesPerDay: null },
      pendingLimits: {},
      resetRequestedAt: null,
      set: (p) => set(p),
      setLimit: (k, value) => {
        const { limits, pendingLimits } = get();
        if (isLooser(limits[k], value)) {
          set({ pendingLimits: { ...pendingLimits, [k]: { value, at: Date.now() + LIMIT_COOLDOWN_MS } } });
        } else {
          const rest = { ...pendingLimits };
          delete rest[k];
          set({ limits: { ...limits, [k]: value }, pendingLimits: rest });
        }
      },
      applyPendingLimits: (now) => {
        const { limits, pendingLimits } = get();
        let changed = false;
        const nextLimits = { ...limits };
        const nextPending = { ...pendingLimits };
        for (const [k, p] of Object.entries(pendingLimits) as [LimitKey, { value: number | null; at: number }][]) {
          if (p && p.at <= now) {
            nextLimits[k] = p.value;
            delete nextPending[k];
            changed = true;
          }
        }
        if (changed) set({ limits: nextLimits, pendingLimits: nextPending });
      },
    }),
    { name: 'pitchwise-settings', version: 1 },
  ),
);

export function nowFor(mode: Profile, demoOffset: number): number {
  return mode === 'demo' ? Date.now() + demoOffset : Date.now();
}
