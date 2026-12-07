// Friends cups: a small competition over a handful of real matches, played by sharing links in a
// group chat (no accounts, no server). A link carries the cup itself and one player's picks;
// everyone who opens it adds that player to their own copy of the table.
//
// Two ways to play:
//  - score: predict the exact score. 3 points for the exact score, 1 for the right result.
//  - odds:  pick home, draw or away. A right pick earns its odds as points (fixed when the cup is
//           made, the same for everyone), so a brave pick on an outsider pays more.
import { isBigMatch, PRIORITY } from './big';
import type { Fixture } from './types';

export type CupMode = 'score' | 'odds';
export type Side = 'H' | 'D' | 'A';

export interface CupMatch {
  id: string;
  /** Team names and kick-off, so the cup reads well even before the match data has loaded. */
  h: string;
  a: string;
  k: number;
  /** Odds cup: home, draw and away odds when the cup was made. */
  o?: [number, number, number];
}

export interface CupEntry {
  name: string;
  /** When these picks were made (the newest copy of a player wins, see mergeEntry). */
  at: number;
  /** Match id → "2-1" (score cup) or "H" / "D" / "A" (odds cup). */
  picks: Record<string, string>;
}

export interface Cup {
  id: string;
  name: string;
  mode: CupMode;
  created: number;
  matches: CupMatch[];
  /** Player id → picks. */
  players: Record<string, CupEntry>;
  /** A live cup (saved online, joined with this code); link cups have none. */
  code?: string;
  owner?: string;
}

export const MAX_CUP_MATCHES = 15;
const H = 3600_000;

/** The biggest priced matches still to come in the next days, for a new cup. */
export function suggestMatches(list: Fixture[], now: number, n = 10, days = 7): Fixture[] {
  const open = list.filter((f) => f.status === 'scheduled' && !f.ref?.hiddenBy && f.kickoff > now + 0.25 * H && f.kickoff < now + days * 24 * H && sides(f));
  const rank = (f: Fixture) => (isBigMatch(f) ? 0 : 100) + (PRIORITY.includes(f.league) ? PRIORITY.indexOf(f.league) : 50);
  return [...open]
    .sort((a, b) => rank(a) - rank(b) || a.kickoff - b.kickoff)
    .slice(0, n)
    .sort((a, b) => a.kickoff - b.kickoff);
}

/** Home, draw and away odds of a match, when it has them. */
export function sides(f: Fixture): [number, number, number] | undefined {
  const o = (k: string) => f.selections.find((s) => s.key === `1X2:${k}`)?.odds;
  const h = o('H'),
    d = o('D'),
    a = o('A');
  return h && d && a ? [h, d, a] : undefined;
}

export function newCup(name: string, mode: CupMode, fixtures: Fixture[], now: number): Cup {
  const n = name.trim().slice(0, 40) || 'Friends cup';
  const list = [...fixtures].sort((a, b) => a.kickoff - b.kickoff).slice(0, MAX_CUP_MATCHES);
  return {
    id: cupIdOf(mode, n, list.map((f) => matchRef(f.id))),
    name: n,
    mode,
    created: now,
    matches: list.map((f) => {
      const o = sides(f);
      // odds in steps of 0.05, so they survive the short link exactly
      return { id: f.id, h: f.home.name, a: f.away.name, k: f.kickoff, ...(mode === 'odds' && o ? { o: o.map(roundOdds) as [number, number, number] } : {}) };
    }),
    players: {},
  };
}

const roundOdds = (x: number) => Math.min(64.75, Math.max(1.05, Math.round(x * 20) / 20));

/** FNV-1a: a short, stable code for a text. */
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}
/** Five characters standing for a match id in a link (each app finds the match in its own list). */
export const matchRef = (id: string) => fnv(id).toString(36).padStart(7, '0').slice(-5);
/** The same cup made on two phones gets the same id, so the id never has to travel. */
const cupIdOf = (mode: CupMode, name: string, refs: string[]) => fnv(`${mode}|${name}|${refs.join('')}`).toString(36);

export const randomId = (n: number) => {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint8Array(n));
  return [...r].map((x) => abc[x % abc.length]).join('');
};

/** A pick is well formed for the cup's mode. */
export function validPick(mode: CupMode, p: string): boolean {
  return mode === 'odds' ? p === 'H' || p === 'D' || p === 'A' : /^\d{1,2}-\d{1,2}$/.test(p);
}

/**
 * Adds or updates a player's picks. A newer copy replaces an older one, except for matches that
 * have already kicked off: a pick on those can no longer change. Picks dated after a match's
 * kick-off are never taken.
 */
export function mergeEntry(cup: Cup, playerId: string, e: CupEntry, now: number): Cup {
  const old = cup.players[playerId];
  const picks: Record<string, string> = { ...(old?.picks ?? {}) };
  if (!old || e.at >= old.at) {
    for (const m of cup.matches) {
      const p = e.picks[m.id];
      const started = m.k <= now;
      if (started && old?.picks[m.id] !== undefined) continue;
      if (p === undefined || !validPick(cup.mode, p) || e.at >= m.k) {
        if (!started && old && e.at >= old.at) delete picks[m.id];
        continue;
      }
      picks[m.id] = p;
    }
  }
  const name = (!old || e.at >= old.at ? e.name : old.name).trim().slice(0, 24) || 'Player';
  return { ...cup, players: { ...cup.players, [playerId]: { name, at: Math.max(e.at, old?.at ?? 0), picks } } };
}

/** Adds the matches and players of another copy of the same cup. */
export function mergeCup(mine: Cup | undefined, other: Cup, now: number): Cup {
  let cup: Cup = mine ?? { ...other, players: {} };
  for (const [id, e] of Object.entries(other.players)) cup = mergeEntry(cup, id, e, now);
  return cup;
}

export type Outcome = { state: 'void' } | { state: 'open' } | { state: 'done'; h: number; a: number };

export function outcome(f: Fixture | undefined): Outcome {
  if (!f) return { state: 'open' };
  if (f.status === 'postponed' || f.status === 'cancelled' || f.status === 'abandoned') return { state: 'void' };
  if (f.status === 'finished' && f.score) return { state: 'done', h: f.score.home, a: f.score.away };
  return { state: 'open' };
}

const sideOf = (h: number, a: number): Side => (h > a ? 'H' : h < a ? 'A' : 'D');

/** Points for one pick, or undefined while the match is still to finish. */
export function points(cup: Cup, m: CupMatch, pick: string | undefined, r: Outcome): number | undefined {
  if (r.state === 'open') return undefined;
  if (r.state === 'void' || !pick) return 0;
  if (cup.mode === 'odds') {
    const i = pick === 'H' ? 0 : pick === 'D' ? 1 : 2;
    return pick === sideOf(r.h, r.a) ? Math.round((m.o?.[i] ?? 0) * 100) / 100 : 0;
  }
  const [ph, pa] = pick.split('-').map(Number);
  if (ph === r.h && pa === r.a) return 3;
  return sideOf(ph, pa) === sideOf(r.h, r.a) ? 1 : 0;
}

export interface Standing {
  id: string;
  name: string;
  points: number;
  /** Exact scores (score cup) or right picks (odds cup). */
  hits: number;
  picked: number;
}

/** The table: most points first, then most exact scores / right picks. */
export function standings(cup: Cup, results: Record<string, Outcome>): Standing[] {
  return Object.entries(cup.players)
    .map(([id, e]) => {
      let pts = 0,
        hits = 0;
      for (const m of cup.matches) {
        const p = points(cup, m, e.picks[m.id], results[m.id] ?? { state: 'open' });
        if (!p) continue;
        pts += p;
        if (cup.mode === 'odds' || p === 3) hits++;
      }
      return { id, name: e.name, points: Math.round(pts * 100) / 100, hits, picked: Object.keys(e.picks).length };
    })
    .sort((a, b) => b.points - a.points || b.hits - a.hits || a.name.localeCompare(b.name));
}

// ---------- links ----------
// The cup and one player's picks, as compact JSON, deflated where the browser can, in base64url.

type Wire = [1, string, string, CupMode, number, [string, string, string, number, ...number[]][], string, string, number, [number, string][]];

export function toWire(cup: Cup, playerId: string): Wire {
  const e = cup.players[playerId];
  const idx = new Map(cup.matches.map((m, i) => [m.id, i]));
  return [
    1,
    cup.id,
    cup.name,
    cup.mode,
    Math.round(cup.created / 1000),
    cup.matches.map((m) => [m.id, m.h, m.a, Math.round(m.k / 60_000), ...(m.o ?? [])]),
    playerId,
    e?.name ?? '',
    Math.round((e?.at ?? 0) / 1000),
    Object.entries(e?.picks ?? {}).map(([id, p]) => [idx.get(id)!, p] as [number, string]).filter(([i]) => i !== undefined),
  ];
}

export function fromWire(w: unknown): { cup: Cup; playerId: string } | null {
  if (!Array.isArray(w) || w[0] !== 1 || w.length < 10) return null;
  const [, id, name, mode, created, ms, pid, pname, at, picks] = w as Wire;
  if (typeof id !== 'string' || (mode !== 'score' && mode !== 'odds') || !Array.isArray(ms) || !Array.isArray(picks)) return null;
  const matches: CupMatch[] = ms.slice(0, MAX_CUP_MATCHES).flatMap((m) => {
    if (!Array.isArray(m) || typeof m[0] !== 'string') return [];
    const [mid, h, a, k, ...o] = m;
    return [{ id: mid, h: String(h), a: String(a), k: Number(k) * 60_000, ...(o.length === 3 ? { o: o.map(Number) as [number, number, number] } : {}) }];
  });
  const cup: Cup = { id: id.slice(0, 16), name: String(name).slice(0, 40), mode, created: Number(created) * 1000, matches, players: {} };
  if (typeof pid === 'string' && pid) {
    const pk: Record<string, string> = {};
    for (const [i, p] of picks) if (matches[i] && validPick(mode, String(p))) pk[matches[i].id] = String(p);
    cup.players[pid.slice(0, 16)] = { name: String(pname).slice(0, 24), at: Number(at) * 1000, picks: pk };
  }
  return { cup, playerId: String(pid) };
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export async function encodeCup(cup: Cup, playerId: string): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(toWire(cup, playerId)));
  if (typeof CompressionStream !== 'undefined') return 'z' + b64(await pipe(raw, new CompressionStream('deflate-raw')));
  return 'j' + b64(raw);
}

export async function decodeCup(s: string): Promise<{ cup: Cup; playerId: string } | null> {
  try {
    let bytes: Uint8Array = unb64(s.slice(1));
    if (s[0] === 'z') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    else if (s[0] !== 'j') return null;
    return fromWire(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

// Short links: plain query parameters, about 150 characters for ten matches.
//   g  game: s (score) or o (odds)      n  cup name
//   m  match codes, 5 characters each   o  odds ×20 in base 36, 2 characters each (odds cup)
//   p  player id   u  player name   t  time of the picks (seconds, base 36)
//   k  picks: two digits per match (score) or h/d/a per match (odds), "-" for none

export function shortLink(cup: Cup, playerId: string): string {
  const e = cup.players[playerId];
  const q = new URLSearchParams();
  q.set('g', cup.mode === 'odds' ? 'o' : 's');
  q.set('n', cup.name);
  q.set('m', cup.matches.map((m) => matchRef(m.id)).join(''));
  if (cup.mode === 'odds') q.set('o', cup.matches.map((m) => (m.o ?? [0, 0, 0]).map((x) => Math.round(x * 20).toString(36).padStart(2, '0')).join('')).join(''));
  if (e) {
    q.set('p', playerId);
    q.set('u', e.name);
    q.set('t', Math.round(e.at / 1000).toString(36));
    q.set(
      'k',
      cup.matches
        .map((m) => {
          const p = e.picks[m.id];
          if (cup.mode === 'odds') return p ? p.toLowerCase() : '-';
          return p ? p.split('-').join('') : '--';
        })
        .join(''),
    );
  }
  return q.toString();
}

/** A short link back into a cup; `find` turns a match code into this app's match. */
export function readShortLink(q: URLSearchParams, find: (ref: string) => Fixture | undefined, now: number): { cup: Cup; playerId: string } | null {
  const g = q.get('g');
  const refs = (q.get('m') ?? '').match(/[0-9a-z]{5}/g) ?? [];
  if ((g !== 's' && g !== 'o') || !refs.length) return null;
  const mode: CupMode = g === 'o' ? 'odds' : 'score';
  const name = (q.get('n') ?? '').trim().slice(0, 40) || 'Friends cup';
  const odds = q.get('o') ?? '';
  const matches: CupMatch[] = refs.slice(0, MAX_CUP_MATCHES).map((ref, i) => {
    const f = find(ref);
    const o = mode === 'odds' ? ([0, 1, 2].map((j) => parseInt(odds.slice(i * 6 + j * 2, i * 6 + j * 2 + 2), 36) / 20) as [number, number, number]) : undefined;
    const base = f ? { id: f.id, h: f.home.name, a: f.away.name, k: f.kickoff } : { id: `?${ref}`, h: '?', a: '?', k: 0 };
    return { ...base, ...(o && o.every((x) => x > 1) ? { o } : {}) };
  });
  const cup: Cup = { id: cupIdOf(mode, name, refs.slice(0, MAX_CUP_MATCHES)), name, mode, created: now, matches, players: {} };
  const pid = (q.get('p') ?? '').slice(0, 16);
  if (pid) {
    const k = q.get('k') ?? '';
    const w = mode === 'odds' ? 1 : 2;
    const picks: Record<string, string> = {};
    matches.forEach((m, i) => {
      const c = k.slice(i * w, i * w + w);
      const p = mode === 'odds' ? c.toUpperCase() : /^\d\d$/.test(c) ? `${c[0]}-${c[1]}` : '';
      if (p && validPick(mode, p)) picks[m.id] = p;
    });
    cup.players[pid] = { name: (q.get('u') ?? '').trim().slice(0, 24) || 'Player', at: parseInt(q.get('t') ?? '0', 36) * 1000 || 0, picks };
  }
  return { cup, playerId: pid };
}

/** "🏆 Weekend cup: 1. Leo 7 · 2. Ola 4 …" for the group chat. */
export function tableText(cup: Cup, table: Standing[], done: number, url: string): string {
  const medal = ['🥇', '🥈', '🥉'];
  const fmt = (x: number) => (cup.mode === 'odds' ? x.toFixed(2) : String(x));
  const rows = table.map((s, i) => `${medal[i] ?? `${i + 1}.`} ${s.name} ${fmt(s.points)}`).join('\n');
  return `🏆 ${cup.name} (${done}/${cup.matches.length} played)\n${rows}\n${url}`;
}
