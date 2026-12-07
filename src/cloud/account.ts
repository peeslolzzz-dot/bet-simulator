// The Google account, when the player logs in: who it is, and keeping the game (predictions and
// balance) the same on every device. Firebase itself (./fb) only loads for players who log in.
import { create } from 'zustand';
import { cardKey, makeCard } from '../core/friends';
import { emptyGame, gameKey, mergeGame, type Game } from '../core/merge';
import type { Bet, LedgerEntry } from '../core/types';
import { db } from '../data/db';
import { useCups } from '../state/cups';
import type { CupInvite, Friend, Who } from './fb';

type FB = typeof import('./fb');

interface Account {
  /** out: not logged in; loading: checking; in: logged in. */
  status: 'out' | 'loading' | 'in';
  user: Who | null;
  syncedAt: number | null;
  error: string | null;
}

const FLAG = 'pw:account';
export const useAccount = create<Account>(() => ({ status: localStorage.getItem(FLAG) ? 'loading' : 'out', user: null, syncedAt: null, error: null }));


/** My friends and their cards (while logged in). */
export const useFriends = create<{ friends: Record<string, Friend>; loaded: boolean; inbox: CupInvite[] }>(() => ({ friends: {}, loaded: false, inbox: [] }));

let fbp: Promise<FB> | null = null;
let stopGame: (() => void) | null = null;
let stopFriends: (() => void) | null = null;
let stopInbox: (() => void) | null = null;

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
        useFriends.setState({ friends: {}, loaded: false, inbox: [] });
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
  }
  return g;
}

async function writeLocal(g: Game): Promise<void> {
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
    const merged = await db.transaction('rw', db.bets, db.ledger, db.kv, async () => {
      const local = await readLocal();
      const m = remote ? mergeGame(local, remote) : local;
      if (gameKey(m) !== gameKey(local)) await writeLocal(m);
      return m;
    });
    const key = gameKey(merged);
    if ((!remote || key !== gameKey(remote)) && key !== pushed) {
      await fb.saveGame(merged);
      pushed = key;
    }
    await publishCard(fb, merged.bets, merged.ledger).catch((e) => console.error('card', e));
    useAccount.setState({ syncedAt: Date.now() });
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
