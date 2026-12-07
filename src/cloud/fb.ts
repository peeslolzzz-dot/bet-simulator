// Everything that talks to Firebase (Google login and the database). Loaded only when someone
// logs in or joins a live cup, so the app stays small for everyone else.
import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  deleteUser,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  Bytes,
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  initializeFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { Cup, CupEntry, CupMatch, CupMode } from '../core/cup';
import type { Card } from '../core/friends';
import type { Game } from '../core/merge';

// The web app's public settings (not secret: they name the project; the database rules in
// firestore.rules decide what anyone may do).
const EMULATOR = typeof localStorage !== 'undefined' && localStorage.getItem('pw:emulator') === '1';
const app = initializeApp({
  apiKey: 'AIzaSyBvwskNHXQGJodhOpA3nmC7oTOSqSYwPMg',
  authDomain: 'pitch-87f7c.firebaseapp.com',
  projectId: EMULATOR ? 'demo-pitch' : 'pitch-87f7c',
  storageBucket: 'pitch-87f7c.firebasestorage.app',
  messagingSenderId: '256448208734',
  appId: '1:256448208734:web:a3fbb077204d0d20fff9cf',
});
const auth = getAuth(app);
const fs = initializeFirestore(app, {});
if (EMULATOR) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(fs, '127.0.0.1', 8080);
}

export type Who = { uid: string; name: string; email: string; photo?: string };
const who = (u: User): Who => ({ uid: u.uid, name: u.displayName ?? '', email: u.email ?? '', photo: u.photoURL ?? undefined });

export const watchUser = (cb: (u: Who | null) => void) => onAuthStateChanged(auth, (u) => cb(u ? who(u) : null));
export const uid = () => auth.currentUser?.uid ?? null;

export async function logIn(): Promise<void> {
  // tests against the local emulator: a made-up Google account, no pop-up
  const test = EMULATOR && localStorage.getItem('pw:testUser');
  if (test) return void (await signInWithCredential(auth, GoogleAuthProvider.credential(test)));
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    await signInWithPopup(auth, provider);
  } catch (e: any) {
    // some in-app browsers block the pop-up: go to Google in this tab instead
    if (e?.code === 'auth/popup-blocked' || e?.code === 'auth/operation-not-supported-in-this-environment') return signInWithRedirect(auth, provider);
    throw e;
  }
}

export const logOut = () => signOut(auth);

// ---------- the game (predictions and balance) ----------

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream)).arrayBuffer());
}
const pack = async (g: Game) => Bytes.fromUint8Array(await pipe(new TextEncoder().encode(JSON.stringify(g)), new CompressionStream('gzip')));
const unpack = async (b: Bytes): Promise<Game> => JSON.parse(new TextDecoder().decode(await pipe(b.toUint8Array(), new DecompressionStream('gzip'))));

export function watchGame(cb: (g: Game | null) => void): () => void {
  const id = uid();
  if (!id) return () => {};
  return onSnapshot(doc(fs, 'users', id), (s) => {
    const b = s.get('game');
    if (!(b instanceof Bytes)) return cb(null);
    void unpack(b).then(cb, () => cb(null));
  });
}

export async function saveGame(g: Game): Promise<void> {
  const id = uid();
  if (!id) return;
  await setDoc(doc(fs, 'users', id), { game: await pack(g), at: serverTimestamp(), v: 1 });
}

// ---------- live cups ----------

const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => [...crypto.getRandomValues(new Uint8Array(6))].map((x) => CODE_ABC[x % 32]).join('');

/** Saves a new cup and joins it; returns its code. */
export async function createCup(cup: Cup, name: string): Promise<string> {
  const id = uid();
  if (!id) throw new Error('not signed in');
  const data = {
    owner: id,
    name: cup.name,
    mode: cup.mode,
    created: serverTimestamp(),
    matches: cup.matches.map((m) => ({ id: m.id, h: m.h, a: m.a, k: m.k, ...(m.o ? { o: m.o } : {}) })),
    kick: Object.fromEntries(cup.matches.map((m) => [m.id, Timestamp.fromMillis(m.k)])),
  };
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    try {
      await setDoc(doc(fs, 'cups', code), data);
    } catch (e: any) {
      if (e?.code === 'permission-denied') continue; // the code is taken
      throw e;
    }
    await joinCup(code, name);
    return code;
  }
  throw new Error('no free code');
}

/** A cup by its code, without players (anyone may look). */
export async function fetchCup(code: string): Promise<Cup | null> {
  const s = await getDoc(doc(fs, 'cups', code));
  if (!s.exists()) return null;
  const d = s.data();
  return {
    id: code,
    code,
    owner: d.owner,
    name: d.name,
    mode: d.mode as CupMode,
    created: (d.created as Timestamp | null)?.toMillis() ?? Date.now(),
    matches: (d.matches as CupMatch[]).map((m) => ({ id: m.id, h: m.h, a: m.a, k: m.k, ...(m.o ? { o: m.o } : {}) })),
    players: {},
  };
}

export async function joinCup(code: string, name: string): Promise<void> {
  const id = uid();
  if (!id) throw new Error('not signed in');
  await setDoc(doc(fs, 'cups', code, 'players', id), { name: name.slice(0, 24) || 'Player', at: Date.now() });
}

export async function setPick(code: string, matchId: string, p: string | undefined): Promise<void> {
  const id = uid();
  if (!id) throw new Error('not signed in');
  const ref = doc(fs, 'cups', code, 'picks', `${id}_${matchId}`);
  if (p === undefined) await deleteDoc(ref);
  else await setDoc(ref, { uid: id, m: matchId, p });
}

/** The players and their picks, live. */
export function watchCup(code: string, cb: (players: Record<string, CupEntry>) => void): () => void {
  let names: Record<string, { name: string; at: number }> = {};
  let picks: Record<string, Record<string, string>> = {};
  const emit = () => cb(Object.fromEntries(Object.entries(names).map(([id, n]) => [id, { name: n.name, at: n.at, picks: picks[id] ?? {} }])));
  const a = onSnapshot(collection(fs, 'cups', code, 'players'), (s) => {
    names = Object.fromEntries(s.docs.map((d) => [d.id, { name: String(d.get('name') ?? 'Player'), at: Number(d.get('at') ?? 0) }]));
    emit();
  });
  const b = onSnapshot(collection(fs, 'cups', code, 'picks'), (s) => {
    picks = {};
    for (const d of s.docs) (picks[d.get('uid')] ??= {})[d.get('m')] = String(d.get('p'));
    emit();
  });
  return () => {
    a();
    b();
  };
}

/** Out of a cup: my name and picks go. */
export async function leaveCup(code: string): Promise<void> {
  const id = uid();
  if (!id) return;
  const mine = await getDocs(query(collection(fs, 'cups', code, 'picks'), where('uid', '==', id)));
  await Promise.all(mine.docs.map((d) => deleteDoc(d.ref)));
  await deleteDoc(doc(fs, 'cups', code, 'players', id));
}

// ---------- friends ----------

/** My card, the one my friends see (src/core/friends.ts). */
export async function saveCard(card: Card): Promise<void> {
  const id = uid();
  if (!id) return;
  await setDoc(doc(fs, 'profiles', id), card);
}

const TOKEN_ABC = 'abcdefghijkmnpqrstuvwxyz23456789';
const DAY = 86_400_000;

/** My friend link's token: a new one when there is none or it runs out within 2 days. */
export async function myInvite(name: string): Promise<{ token: string; until: number }> {
  const id = uid();
  if (!id) throw new Error('not signed in');
  const key = `pw:invite:${id}`;
  try {
    const had = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (had && had.until - Date.now() > 2 * DAY) return had;
  } catch {}
  const token = [...crypto.getRandomValues(new Uint8Array(14))].map((x) => TOKEN_ABC[x % 32]).join('');
  const until = Date.now() + 7 * DAY;
  await setDoc(doc(fs, 'invites', token), { from: id, name: name.slice(0, 24) || 'Player', until: Timestamp.fromMillis(until) });
  const inv = { token, until };
  localStorage.setItem(key, JSON.stringify(inv));
  return inv;
}

export type Invite = { from: string; name: string; until: number };
export async function fetchInvite(token: string): Promise<Invite | null> {
  const s = await getDoc(doc(fs, 'invites', token));
  if (!s.exists()) return null;
  return { from: String(s.get('from')), name: String(s.get('name') ?? 'Player'), until: (s.get('until') as Timestamp).toMillis() };
}

/** Accepting a friend link: we go on each other's lists. */
export async function acceptInvite(token: string, inv: Invite, myName: string): Promise<void> {
  const id = uid();
  if (!id) throw new Error('not signed in');
  if (id === inv.from) throw new Error('self');
  const at = Date.now();
  const b = writeBatch(fs);
  b.set(doc(fs, 'profiles', id, 'friends', inv.from), { invite: token, name: inv.name.slice(0, 24), at });
  b.set(doc(fs, 'profiles', inv.from, 'friends', id), { invite: token, name: myName.slice(0, 24) || 'Player', at });
  await b.commit();
}

export type Friend = { name: string; since: number; card: Card | null };

/** My friends and their cards, live. */
export function watchFriends(cb: (friends: Record<string, Friend>) => void): () => void {
  const id = uid();
  if (!id) return () => {};
  const subs = new Map<string, () => void>();
  let list: Record<string, { name: string; since: number }> = {};
  const cards: Record<string, Card | null> = {};
  const emit = () => cb(Object.fromEntries(Object.entries(list).map(([f, x]) => [f, { ...x, card: cards[f] ?? null }])));
  const follow = (f: string, tries = 0) => {
    subs.set(
      f,
      onSnapshot(
        doc(fs, 'profiles', f),
        (d) => {
          cards[f] = d.exists() ? (d.data() as Card) : null;
          emit();
        },
        () => {
          // refused: the friendship is not saved yet, or they removed me. Try again a few times.
          cards[f] = null;
          emit();
          if (tries < 4)
            setTimeout(() => {
              if (subs.has(f) && list[f]) follow(f, tries + 1);
            }, 1500 * (tries + 1));
        },
      ),
    );
  };
  const stop = onSnapshot(collection(fs, 'profiles', id, 'friends'), { includeMetadataChanges: true }, (s) => {
    list = Object.fromEntries(s.docs.map((d) => [d.id, { name: String(d.get('name') ?? 'Player'), since: Number(d.get('at') ?? 0) }]));
    for (const [f, unsub] of subs)
      if (!list[f]) {
        unsub();
        subs.delete(f);
        delete cards[f];
      }
    // a friendship this device is still saving: its card can only be read once it is saved
    for (const d of s.docs) if (!subs.has(d.id) && !d.metadata.hasPendingWrites) follow(d.id);
    emit();
  });
  return () => {
    stop();
    for (const u of subs.values()) u();
    subs.clear();
  };
}

export async function removeFriend(fid: string): Promise<void> {
  const id = uid();
  if (!id) return;
  const b = writeBatch(fs);
  b.delete(doc(fs, 'profiles', id, 'friends', fid));
  b.delete(doc(fs, 'profiles', fid, 'friends', id));
  await b.commit();
}

// ---------- my cups on every device ----------

export type MyCup = { id: string; code?: string; cup?: string };

/** A cup on my account's list: a live cup by its code, a link cup whole (as JSON). */
export async function saveMyCup(c: MyCup): Promise<void> {
  const id = uid();
  if (!id) return;
  await setDoc(doc(fs, 'users', id, 'cups', c.id), { ...(c.code ? { code: c.code } : {}), ...(c.cup ? { cup: c.cup } : {}), at: Date.now() });
}

export async function deleteMyCup(cupId: string): Promise<void> {
  const id = uid();
  if (id) await deleteDoc(doc(fs, 'users', id, 'cups', cupId));
}

export function watchMyCups(cb: (cups: MyCup[]) => void): () => void {
  const id = uid();
  if (!id) return () => {};
  return onSnapshot(
    collection(fs, 'users', id, 'cups'),
    (s) => cb(s.docs.map((d) => ({ id: d.id, code: d.get('code') ?? undefined, cup: d.get('cup') ?? undefined }))),
    (e) => console.error('my cups', e),
  );
}

// ---------- cup invitations (to friends, inside the app) ----------

export type CupInvite = { code: string; from: string; name: string; cup: string; at: number };

/** Invites friends to a live cup: it shows up in their app. */
export async function inviteToCup(code: string, cup: string, friends: string[], myName: string): Promise<void> {
  const id = uid();
  if (!id) throw new Error('not signed in');
  const b = writeBatch(fs);
  for (const f of friends) b.set(doc(fs, 'profiles', f, 'inbox', code), { from: id, name: myName.slice(0, 24) || 'Player', cup: cup.slice(0, 40), at: Date.now() });
  await b.commit();
}

export function watchInbox(cb: (invites: CupInvite[]) => void): () => void {
  const id = uid();
  if (!id) return () => {};
  return onSnapshot(
    collection(fs, 'profiles', id, 'inbox'),
    (s) => cb(s.docs.map((d) => ({ code: d.id, from: String(d.get('from')), name: String(d.get('name') ?? 'Player'), cup: String(d.get('cup') ?? ''), at: Number(d.get('at') ?? 0) })).sort((a, b) => b.at - a.at)),
    () => cb([]),
  );
}

export async function dismissInvite(code: string): Promise<void> {
  const id = uid();
  if (id) await deleteDoc(doc(fs, 'profiles', id, 'inbox', code));
}

/** Deletes everything stored for this account, then the account itself. */
export async function deleteAccount(codes: string[]): Promise<void> {
  const u = auth.currentUser;
  if (!u) return;
  for (const c of codes) await leaveCup(c).catch(() => {});
  const friends = await getDocs(collection(fs, 'profiles', u.uid, 'friends')).catch(() => null);
  for (const d of friends?.docs ?? []) await removeFriend(d.id).catch(() => {});
  const invites = await getDocs(query(collection(fs, 'invites'), where('from', '==', u.uid))).catch(() => null);
  for (const d of invites?.docs ?? []) await deleteDoc(d.ref).catch(() => {});
  const inbox = await getDocs(collection(fs, 'profiles', u.uid, 'inbox')).catch(() => null);
  for (const d of inbox?.docs ?? []) await deleteDoc(d.ref).catch(() => {});
  localStorage.removeItem(`pw:invite:${u.uid}`);
  await deleteDoc(doc(fs, 'profiles', u.uid));
  const mine = await getDocs(collection(fs, 'users', u.uid, 'cups')).catch(() => null);
  for (const d of mine?.docs ?? []) await deleteDoc(d.ref).catch(() => {});
  await deleteDoc(doc(fs, 'users', u.uid));
  try {
    await deleteUser(u);
  } catch (e: any) {
    if (e?.code !== 'auth/requires-recent-login') throw e;
    await reauthenticateWithPopup(u, new GoogleAuthProvider());
    await deleteUser(u);
  }
}
