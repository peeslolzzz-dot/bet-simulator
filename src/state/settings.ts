import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { LEAGUES } from '../core/leagues';
import type { LeagueCode, Profile } from '../core/types';
import { AF_DEFAULT_BASE } from '../data/apiFootball';

/** English only (Norwegian was dropped). */
export type Lang = 'en';
/** 'robot' = data published by the GitHub data robot (no key in the browser). */
export type LiveProvider = 'robot' | 'apifootball' | 'oddsapi';

/** Which fixture source a provider's data is stored under. */
export const sourceOf = (p: LiveProvider) => (p === 'robot' ? 'espn' : p === 'apifootball' ? 'apifootball' : 'oddsapi');
/** The robot's file is small and same-site, so it is checked often. */
export const ROBOT_REFRESH_MS = 5 * 60_000;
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
  /** Favourite teams, by name. */
  favs: string[];
  /** Notifications for goals, results and kick-offs (src/ui/notify.ts). */
  notify: boolean;
  toggleFav: (team: string) => void;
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
      lang: 'en',
      mode: 'live',
      provider: 'robot',
      afKey: '',
      afBase: AF_DEFAULT_BASE,
      oaKey: '',
      oaRegions: 'eu',
      oaSpreads: false,
      leagues: LEAGUES.map((l) => l.code),
      refreshHours: 6,
      demoOffset: 0,
      favs: [],
      notify: false,
      toggleFav: (team) => {
        const favs = get().favs;
        set({ favs: favs.includes(team) ? favs.filter((x) => x !== team) : [...favs, team].sort((a, b) => a.localeCompare(b)) });
      },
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
    {
      name: 'pitchwise-settings',
      version: 6,
      // v3: the app makes every price itself; the key-based sources are gone
      // v4: practice mode is gone; only real matches
      // v5: English only
      // v6: Europa League, Conference League, Ligue 1, Championship and national teams (switched on)
      migrate: (old: any, version) => {
        if (old) {
          old.provider = 'robot';
          old.mode = 'live';
          old.demoOffset = 0;
          old.lang = 'en';
          if (version < 6 && Array.isArray(old.leagues)) old.leagues = [...new Set([...old.leagues, 'UEL', 'UECL', 'LIGUE1', 'CHAMP', 'INTL'])];
        }
        return old;
      },
    },
  ),
);

export function nowFor(_mode?: Profile, _offset?: number): number {
  return Date.now();
}
