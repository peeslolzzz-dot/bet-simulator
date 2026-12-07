// The Google account, when the player logs in: who it is, and keeping the game (predictions and
// balance) the same on every device. Firebase itself (./fb) only loads for players who log in.
import { create } from 'zustand';
import { cardKey, makeCard } from '../core/friends';
import { emptyGame, gameKey, mergeGame, planSync, retire, type Game } from '../core/merge';
import { balanceOf } from '../core/bankroll';
import type { Bet, LedgerEntry } from '../core/types';
import { db } from '../data/db';
import { useCups } from '../state/cups';
import type { Cup } from '../core/cup';
import type { CupInvite, Friend, Who } from './fb';

type FB = typeof import('./fb');

interface Account {
  /** out: not logged in; loading: checking; in: logged in. */
  status: 'out' | 'loading' | 'in';
  user: Who | null;
  syncedAt: number | null;
  error: string | null;
  /** Two different games (this device's and the account's): the player picks one. */
  conflict: { local: GameSummary; remote: GameSummary } | null;
}

export type GameSummary = { balance: number; bets: number; open: number; started: number };
const summary = (g: Game): GameSummary => {
  const live = g.ledger.filter((e) => e.profile === 'live');
  return {
    balance: balanceOf(live),
    bets: g.bets.filter((b) => b.profile === 'live').length,
    open: g.bets.filter((b) => b.profile === 'live' && b.status === 'open').length,
    started: Math.min(...live.filter((e) => e.type === 'start').map((e) => e.ts)),
  };
};

const FLAG = 'pw:account';
export const useAccount = create<Account>(() => ({ status: localStorage.getItem(FLAG) ? 'loading' : 'out', user: null, syncedAt: null, error: null, conflict: null }));


/** My friends and their cards (while logged in). */
export const useFriends = create<{ friends: Record<string, Friend>; loaded: boolean; inbox: CupInvite[] }>(() => ({ friends: {}, loaded: false, inbox: [] }));

let fbp: Promise<FB> | null = null;
let stopGame: (() => void) | null = null;
let stopFriends: (() => void) | null = null;
let stopInbox: (() => void) | null = null;
let stopCups: (() => void) | null = null;

/** Loads Firebase and follows the login state (once). */
export function cloud(): Promise<FB> {
  if (!fbp) {
    fbp = import('./fb').then((fb) => {
      fb.watchUser((u) => {
        stopGame?.();
        stopGame = null;
        stopFriends?.();
        stopFriends = null;
        stopInbox?.();
        stopInbox = null;
        stopCups?.();
        stopCups = null;
        useFriends.setState({ friends: {}, loaded: false, inbox: [] });
        // a new login (or none): nothing is known about the account's game yet
        remote = null;
        gotRemote = false;
        pushed = '';
        cardSent = '';
        useAccount.setState({ conflict: null });
        if (!u) {
          localStorage.removeItem(FLAG);
          useAccount.setState({ status: 'out', user: null, syncedAt: null });
          return;
        }
        localStorage.setItem(FLAG, '1');
        useAccount.setState({ status: 'in', user: u, error: null });
        // the name friends see in cups: the first name, unless one was chosen
        const cups = useCups.getState();
        if (!cups.me.name && u.name) cups.setName(u.name.split(' ')[0]);
        stopGame = fb.watchGame((remote) => void onRemote(fb, remote));
        stopFriends = fb.watchFriends((friends) => useFriends.setState({ friends, loaded: true }));
        stopInbox = fb.watchInbox((inbox) => useFriends.setState({ inbox }));
        stopCups = syncCups(fb);
      });
      return fb;
    });
    fbp.catch(() => {
      fbp = null;
      useAccount.setState({ status: 'out', error: 'load' });
    });
  }
  return fbp;
}

/** At start: reconnect a player who logged in before. */
export function startAccount() {
  if (localStorage.getItem(FLAG)) void cloud();
}

export async function logIn(): Promise<void> {
  useAccount.setState({ error: null });
  const fb = await cloud();
  try {
    await fb.logIn();
  } catch (e: any) {
    if (e?.code === 'auth/popup-closed-by-user' || e?.code === 'auth/cancelled-popup-request') return;
    useAccount.setState({ error: e?.code ?? 'login' });
    throw e;
  }
}

export async function logOut(): Promise<void> {
  const fb = await cloud();
  await pushGame(); // nothing made on this device is lost
  await fb.logOut();
}

export async function deleteAccount(): Promise<void> {
  deleting = true;
  const fb = await cloud();
  const codes = Object.values(useCups.getState().cups).flatMap((c) => (c.code ? [c.code] : []));
  try {
    await fb.deleteAccount(codes);
  } finally {
    deleting = false;
  }
  for (const c of codes) useCups.getState().remove(c);
}

// ---------- the game on every device ----------

async function readLocal(): Promise<Game> {
  const [bets, ledger, kv] = await Promise.all([db.bets.toArray(), db.ledger.toArray(), db.kv.toArray()]);
  const g = emptyGame();
  g.bets = bets;
  g.ledger = ledger;
  for (const r of kv) {
    if (r.k.startsWith('allowance:last:')) g.allowance[r.k.slice(15)] = String(r.v);
    if (r.k.startsWith('reset:')) g.resetAt[r.k.slice(6)] = Number(r.v);
    if (r.k === 'sync:retired' && Array.isArray(r.v)) g.retired = r.v as number[];
  }
  return g;
}

async function writeLocal(g: Game): Promise<void> {
  // this device's game becomes exactly g
  await db.kv.where('k').startsWithAnyOf(['allowance:last:', 'reset:', 'sync:retired']).delete();
  if (g.retired?.length) await db.kv.put({ k: 'sync:retired', v: g.retired });
  await db.bets.clear();
  await db.ledger.clear();
  await db.bets.bulkPut(g.bets as Bet[]);
  await db.ledger.bulkAdd(g.ledger.map(({ id: _id, ...r }) => r) as LedgerEntry[]);
  for (const [p, d] of Object.entries(g.allowance)) await db.kv.put({ k: `allowance:last:${p}`, v: d });
  for (const [p, t] of Object.entries(g.resetAt)) await db.kv.put({ k: `reset:${p}`, v: t });
}

let remote: Game | null = null;
let gotRemote = false;
let pushed = '';
let busy: Promise<void> = Promise.resolve();
const serial = (f: () => Promise<void>) => (busy = busy.then(f, f));

/** This device's game merged with the account's; whatever changed is saved on both sides. */
function mergeIn(fb: FB): Promise<void> {
  return serial(async () => {
    if (useAccount.getState().conflict) return; // waiting for the player to pick a game
    const merged = await db.transaction('rw', db.bets, db.ledger, db.kv, async () => {
      const local = await readLocal();
      const plan = planSync(local, remote);
      if (plan === 'ask') {
        useAccount.setState({ conflict: { local: summary(local), remote: summary(remote!) } });
        return null;
      }
      const m = plan === 'takeRemote' ? remote! : plan === 'keepLocal' ? retire(local, remote!) : remote ? mergeGame(local, remote) : local;
      if (gameKey(m) !== gameKey(local)) await writeLocal(m);
      return m;
    });
    if (!merged) return;
    const key = gameKey(merged);
    if ((!remote || key !== gameKey(remote)) && key !== pushed) {
      await fb.saveGame(merged);
      pushed = key;
    }
    await publishCard(fb, merged.bets, merged.ledger).catch((e) => console.error('card', e));
    useAccount.setState({ syncedAt: Date.now() });
  });
}

/** The player's choice between this device's game and the account's. */
export function resolveConflict(keep: 'account' | 'device'): Promise<void> {
  return serial(async () => {
    const fb = await cloud();
    const r = remote;
    if (!r) return void useAccount.setState({ conflict: null });
    const game = await db.transaction('rw', db.bets, db.ledger, db.kv, async () => {
      const local = await readLocal();
      const g = keep === 'account' ? r : retire(local, r);
      await writeLocal(g);
      return g;
    });
    if (keep === 'device') {
      await fb.saveGame(game);
      pushed = gameKey(game);
    }
    useAccount.setState({ conflict: null, syncedAt: Date.now() });
    await publishCard(fb, game.bets, game.ledger).catch((e) => console.error('card', e));
  });
}

let cardSent = '';
let deleting = false;
/** The card my friends see, saved when it changed. */
async function publishCard(fb: FB, bets: Bet[], ledger: LedgerEntry[]) {
  const user = useAccount.getState().user;
  if (!user || deleting) return;
  const card = makeCard(myName(), user.photo, bets, ledger, Date.now());
  const key = `${user.uid}|${cardKey(card)}`;
  if (key === cardSent) return;
  await fb.saveCard(card);
  cardSent = key;
}

/** The name friends see: the one chosen for cups, else the Google first name. */
export const myName = () => useCups.getState().me.name || useAccount.getState().user?.name.split(' ')[0] || 'Player';

async function onRemote(fb: FB, g: Game | null) {
  remote = g;
  gotRemote = true;
  await mergeIn(fb).catch((e) => console.error('sync', e));
}

/** After something changed on this device (a prediction, a result): save it to the account. */
export async function pushGame(): Promise<void> {
  if (useAccount.getState().status !== 'in' || !gotRemote || !fbp) return;
  await mergeIn(await fbp).catch((e) => console.error('sync', e));
}

// ---------- friends ----------

/** My friend link (a new one each week). */
export async function friendLink(): Promise<{ url: string; until: number }> {
  const fb = await cloud();
  const inv = await fb.myInvite(myName());
  const site = /localhost|127\.0\.0\.1/.test(location.hostname) ? location.origin : `https://${location.host}`;
  return { url: `${site}/?f=${inv.token}`, until: inv.until };
}

export async function acceptFriend(token: string, inv: import('./fb').Invite): Promise<void> {
  const fb = await cloud();
  await fb.acceptInvite(token, inv, myName());
  await pushGame(); // my card is there for my new friend
}

export async function removeFriend(fid: string): Promise<void> {
  const fb = await cloud();
  await fb.removeFriend(fid);
}

export async function inviteToCup(code: string, cup: string, friends: string[]): Promise<void> {
  const fb = await cloud();
  await fb.inviteToCup(code, cup, friends, myName());
}

/** Joining a cup a friend invited me to: one tap, no link. */
export async function acceptCupInvite(code: string): Promise<boolean> {
  const fb = await cloud();
  const cup = await fb.fetchCup(code);
  if (!cup) {
    await fb.dismissInvite(code).catch(() => {});
    return false;
  }
  await fb.joinCup(code, myName());
  useCups.getState().add(cup);
  await fb.dismissInvite(code).catch(() => {});
  return true;
}

export async function dismissCupInvite(code: string): Promise<void> {
  const fb = await cloud();
  await fb.dismissInvite(code);
}

// ---------- my cups on every device ----------

/** The account keeps the list of cups I play: live cups by code, link cups whole. */
function syncCups(fb: FB): () => void {
  const stored = (c: Cup) => (c.code ? `code:${c.code}` : JSON.stringify(c));
  const sent = new Map<string, string>(); // cup id → what the account has
  let seen = new Set<string>(); // cup ids the account listed
  let ready = false;
  const push = () => {
    if (!ready) return;
    const { cups } = useCups.getState();
    for (const c of Object.values(cups)) {
      const v = stored(c);
      if (sent.get(c.id) === v) continue;
      sent.set(c.id, v);
      void fb.saveMyCup(c.code ? { id: c.id, code: c.code } : { id: c.id, cup: v }).catch((e) => console.error('save cup', e));
    }
  };
  let prevLocal = new Set(Object.keys(useCups.getState().cups));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsub = useCups.subscribe((s) => {
    const now = new Set(Object.keys(s.cups));
    // removed on this device: off the account too (so not on my other devices)
    for (const id of prevLocal)
      if (!now.has(id) && sent.has(id)) {
        sent.delete(id);
        void fb.deleteMyCup(id).catch(() => {});
      }
    prevLocal = now;
    clearTimeout(timer);
    timer = setTimeout(push, 800);
  });
  const stop = fb.watchMyCups(async (list) => {
    const ids = new Set(list.map((x) => x.id));
    const store = useCups.getState();
    // removed on another device
    for (const id of seen) if (!ids.has(id) && store.cups[id]) {
      sent.delete(id);
      store.remove(id);
    }
    seen = ids;
    for (const x of list) {
      if (x.code) {
        sent.set(x.id, `code:${x.code}`);
        if (!useCups.getState().cups[x.id]) {
          const cup = await fb.fetchCup(x.code).catch(() => null);
          if (cup) useCups.getState().add(cup);
        }
      } else if (x.cup) {
        try {
          const cup = JSON.parse(x.cup) as Cup;
          sent.set(x.id, x.cup);
          useCups.getState().receive(cup);
        } catch {}
      }
    }
    ready = true;
    push(); // cups only this device had go to the account
  });
  return () => {
    unsub();
    stop();
    clearTimeout(timer);
  };
}
