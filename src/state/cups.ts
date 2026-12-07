// Friends cups kept on this device (src/core/cup.ts): the cups, this player's id and name, and
// when this player last sent their picks to the group.
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { mergeCup, mergeEntry, randomId, type Cup, type CupEntry } from '../core/cup';

interface Cups {
  me: { id: string; name: string };
  cups: Record<string, Cup>;
  /** Cup id → the time of the picks last shared (to remind about changed picks). */
  sent: Record<string, number>;
  setName: (name: string) => void;
  add: (cup: Cup) => void;
  /** A cup from a link: adds the cup or the player in it. */
  receive: (cup: Cup) => void;
  /** My pick; in a live cup `as` is my account id. */
  pick: (cupId: string, matchId: string, pick: string | undefined, as?: string) => void;
  /** A live cup's players as the database has them. */
  setPlayers: (cupId: string, players: Record<string, CupEntry>) => void;
  markSent: (cupId: string) => void;
  remove: (cupId: string) => void;
}

export const useCups = create<Cups>()(
  persist(
    (set, get) => ({
      me: { id: randomId(10), name: '' },
      cups: {},
      sent: {},
      setName: (name) => {
        const { me, cups } = get();
        const n = name.trim().slice(0, 24);
        // my name in every cup I play
        const next = Object.fromEntries(Object.entries(cups).map(([id, c]) => [id, c.players[me.id] ? { ...c, players: { ...c.players, [me.id]: { ...c.players[me.id], name: n } } } : c]));
        set({ me: { ...me, name: n }, cups: next });
      },
      add: (cup) => set({ cups: { ...prune(get().cups), [cup.id]: cup } }),
      receive: (cup) => {
        const cups = prune(get().cups);
        set({ cups: { ...cups, [cup.id]: mergeCup(cups[cup.id], cup, Date.now()) } });
      },
      pick: (cupId, matchId, p, as) => {
        const { me, cups } = get();
        const cup = cups[cupId];
        if (!cup) return;
        const now = Date.now();
        const id = as ?? me.id;
        const old = cup.players[id]?.picks ?? {};
        const picks = { ...old };
        if (p === undefined) delete picks[matchId];
        else picks[matchId] = p;
        set({ cups: { ...cups, [cupId]: mergeEntry(cup, id, { name: me.name || 'Me', at: now, picks }, now) } });
      },
      setPlayers: (cupId, players) => {
        const { cups } = get();
        if (cups[cupId]) set({ cups: { ...cups, [cupId]: { ...cups[cupId], players } } });
      },
      markSent: (cupId) => {
        const { me, cups, sent } = get();
        set({ sent: { ...sent, [cupId]: cups[cupId]?.players[me.id]?.at ?? Date.now() } });
      },
      remove: (cupId) => {
        const { [cupId]: _, ...rest } = get().cups;
        set({ cups: rest });
      },
    }),
    { name: 'pitchwise-cups' },
  ),
);

/** Cups whose last match was more than 60 days ago are dropped. */
function prune(cups: Record<string, Cup>): Record<string, Cup> {
  const cut = Date.now() - 60 * 86_400_000;
  return Object.fromEntries(Object.entries(cups).filter(([, c]) => Math.max(c.created, ...c.matches.map((m) => m.k)) > cut));
}
