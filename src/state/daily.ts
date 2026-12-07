// The player's daily-challenge picks, on this device (src/core/challenge.ts).
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Pick } from '../core/challenge';

interface Daily {
  /** Challenge day → fixture id → pick. */
  picks: Record<string, Record<string, Pick>>;
  pick: (day: string, id: string, p: Pick) => void;
}

export const useDaily = create<Daily>()(
  persist(
    (set, get) => ({
      picks: {},
      pick: (day, id, p) => {
        const keep = Object.fromEntries(Object.entries(get().picks).filter(([d]) => Date.parse(d) > Date.now() - 60 * 86_400_000));
        set({ picks: { ...keep, [day]: { ...(keep[day] ?? {}), [id]: p } } });
      },
    }),
    { name: 'pitchwise-daily' },
  ),
);
