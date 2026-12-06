import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { priceBuilder, type BuilderError } from '../core/builder';
import { groupOf } from '../core/markets';
import type { Fixture } from '../core/types';

export interface SlipItem {
  fixtureId: string;
  builder: boolean;
  keys: string[];
  /** odds when the selection was added / last accepted, used to flag price changes */
  seen: Record<string, number>;
}

export type SlipMode = 'single' | 'acca';

export type PickResult = { kind: 'added' } | { kind: 'removed' } | { kind: 'conflict' } | { kind: 'error'; error: BuilderError };

interface SlipState {
  items: SlipItem[];
  mode: SlipMode;
  stakes: Record<string, string>;
  accaStake: string;
  probs: Record<string, string>;
  accaProb: string;
  builderOn: string[];
  conflict: { fixtureId: string; key: string; odds: number } | null;
  pick: (fx: Fixture, key: string) => PickResult;
  resolveConflict: (choice: 'replace' | 'builder' | 'cancel', fx?: Fixture) => PickResult | null;
  toggleBuilder: (fixtureId: string, on: boolean) => void;
  removeItem: (fixtureId: string) => void;
  removeKey: (fixtureId: string, key: string) => void;
  setMode: (m: SlipMode) => void;
  setStake: (fixtureId: string, v: string) => void;
  setAccaStake: (v: string) => void;
  setProb: (fixtureId: string, v: string) => void;
  setAccaProb: (v: string) => void;
  acceptOdds: (seen: Record<string, Record<string, number>>) => void;
  clear: () => void;
}

const oddsOf = (fx: Fixture, key: string) => fx.selections.find((s) => s.key === key)?.odds ?? 0;

function withBuilderSeen(item: SlipItem, fx: Fixture): SlipItem {
  if (item.keys.length < 2) return item;
  const p = priceBuilder(item.keys, fx);
  return p.ok ? { ...item, seen: { ...item.seen, builder: p.odds } } : item;
}

export const useSlip = create<SlipState>()(
  persist(
    (set, get) => ({
      items: [],
      mode: 'single',
      stakes: {},
      accaStake: '',
      probs: {},
      accaProb: '',
      builderOn: [],
      conflict: null,
      pick: (fx, key) => {
        const { items, builderOn, mode } = get();
        const item = items.find((i) => i.fixtureId === fx.id);
        const odds = oddsOf(fx, key);
        if (!item) {
          const next: SlipItem = { fixtureId: fx.id, builder: !fx.live && builderOn.includes(fx.id), keys: [key], seen: { [key]: odds } };
          const all = [...items, next];
          set({ items: all, mode: all.length === 2 && mode === 'single' ? 'acca' : mode });
          return { kind: 'added' };
        }
        if (item.keys.includes(key)) {
          get().removeKey(fx.id, key);
          return { kind: 'removed' };
        }
        if (fx.live) {
          // in play: one selection per match (no Bet Builder), so a new pick replaces the old one
          set({ items: items.map((i) => (i.fixtureId === fx.id ? { ...i, builder: false, keys: [key], seen: { [key]: odds } } : i)) });
          return { kind: 'added' };
        }
        if (item.builder) {
          // another line of the same market replaces the one already picked
          const keys = [...item.keys.filter((k) => groupOf(k) !== groupOf(key)), key];
          const p = priceBuilder(keys, fx);
          if (!p.ok) return { kind: 'error', error: p.error };
          const updated = withBuilderSeen({ ...item, keys, seen: { ...item.seen, [key]: odds } }, fx);
          set({ items: items.map((i) => (i.fixtureId === fx.id ? updated : i)) });
          return { kind: 'added' };
        }
        set({ conflict: { fixtureId: fx.id, key, odds } });
        return { kind: 'conflict' };
      },
      resolveConflict: (choice, fx) => {
        const { conflict, items, builderOn } = get();
        if (!conflict) return null;
        set({ conflict: null });
        if (choice === 'cancel') return null;
        const item = items.find((i) => i.fixtureId === conflict.fixtureId);
        if (!item) return null;
        if (choice === 'replace') {
          set({ items: items.map((i) => (i === item ? { ...i, keys: [conflict.key], seen: { [conflict.key]: conflict.odds } } : i)) });
          return { kind: 'added' };
        }
        if (!fx) return null;
        const keys = [...item.keys.filter((k) => groupOf(k) !== groupOf(conflict.key)), conflict.key];
        const p = priceBuilder(keys, fx);
        if (!p.ok) return { kind: 'error', error: p.error };
        const updated = withBuilderSeen({ ...item, builder: true, keys, seen: { ...item.seen, [conflict.key]: conflict.odds } }, fx);
        set({
          items: items.map((i) => (i === item ? updated : i)),
          builderOn: builderOn.includes(fx.id) ? builderOn : [...builderOn, fx.id],
        });
        return { kind: 'added' };
      },
      toggleBuilder: (fixtureId, on) => {
        const { builderOn, items } = get();
        set({
          builderOn: on ? [...new Set([...builderOn, fixtureId])] : builderOn.filter((x) => x !== fixtureId),
          items: items.map((i) =>
            i.fixtureId !== fixtureId ? i : on ? { ...i, builder: true } : { ...i, builder: false, keys: i.keys.slice(0, 1) },
          ),
        });
      },
      removeItem: (fixtureId) => {
        const s = get();
        const items = s.items.filter((i) => i.fixtureId !== fixtureId);
        set({ items, mode: items.length < 2 ? 'single' : s.mode });
      },
      removeKey: (fixtureId, key) => {
        const s = get();
        const item = s.items.find((i) => i.fixtureId === fixtureId);
        if (!item) return;
        const keys = item.keys.filter((k) => k !== key);
        if (!keys.length) return s.removeItem(fixtureId);
        const seen = { ...item.seen };
        delete seen[key];
        delete seen.builder;
        set({ items: s.items.map((i) => (i.fixtureId === fixtureId ? { ...i, keys, seen } : i)) });
      },
      setMode: (mode) => set({ mode }),
      setStake: (fixtureId, v) => set({ stakes: { ...get().stakes, [fixtureId]: v } }),
      setAccaStake: (v) => set({ accaStake: v }),
      setProb: (fixtureId, v) => set({ probs: { ...get().probs, [fixtureId]: v } }),
      setAccaProb: (v) => set({ accaProb: v }),
      acceptOdds: (seen) => set({ items: get().items.map((i) => (seen[i.fixtureId] ? { ...i, seen: seen[i.fixtureId] } : i)) }),
      clear: () => set({ items: [], stakes: {}, accaStake: '', probs: {}, accaProb: '', conflict: null, mode: 'single' }),
    }),
    { name: 'pitchwise-slip', version: 1, partialize: (s) => ({ ...s, conflict: null }) },
  ),
);
