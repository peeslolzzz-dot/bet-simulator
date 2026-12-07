// One game on several devices: the account keeps a copy of the predictions and the money ledger,
// and each device merges its own copy with it. Merging is a union that never counts the same money
// twice: one starting bankroll, one allowance a day, one stake and one return per prediction.
// A game is known by when it started. Two different games (say one played on a phone and another
// on a laptop before logging in) are never combined: the player keeps one of them (planSync).
import type { Bet, LedgerEntry } from './types';

export interface Game {
  bets: Bet[];
  ledger: LedgerEntry[];
  /** Profile → the last day the allowance was paid ("2026-12-07"). */
  allowance: Record<string, string>;
  /** Profile → when the player last started over (Settings → reset); older history is dropped. */
  resetAt: Record<string, number>;
  /** Start times of games the player chose to drop for this one; devices still holding one take this game. */
  retired?: number[];
}

const ledgerKey = (e: LedgerEntry) => {
  switch (e.type) {
    case 'start':
      return `start|${e.profile}`;
    case 'allowance':
      return `allowance|${e.profile}|${e.ts}`;
    default:
      return `${e.type}|${e.profile}|${e.betId ?? e.ts}`;
  }
};

export function mergeGame(a: Game, b: Game): Game {
  const resetAt: Record<string, number> = { ...a.resetAt };
  for (const [p, t] of Object.entries(b.resetAt)) resetAt[p] = Math.max(resetAt[p] ?? 0, t);
  const fresh = (profile: string, t: number) => t >= (resetAt[profile] ?? 0);

  const bets = new Map<string, Bet>();
  for (const x of [...a.bets, ...b.bets]) {
    if (!fresh(x.profile, x.placedAt)) continue;
    const had = bets.get(x.id);
    // a settled copy beats an open one; between two settled copies, the earlier settlement
    if (!had || (had.status === 'open' && x.status === 'settled') || (had.status === 'settled' && x.status === 'settled' && (x.settledAt ?? 0) < (had.settledAt ?? 0))) bets.set(x.id, x);
  }

  const ledger = new Map<string, LedgerEntry>();
  for (const e of [...a.ledger, ...b.ledger]) {
    if (!fresh(e.profile, e.ts)) continue;
    if ((e.type === 'stake' || e.type === 'return') && e.betId && !bets.has(e.betId)) continue;
    const k = ledgerKey(e);
    const had = ledger.get(k);
    // the earliest start; for the rest the first copy (they are the same money)
    if (!had || (e.type === 'start' && e.ts < had.ts)) {
      const { id: _id, ...rest } = e;
      ledger.set(k, rest);
    }
  }

  const allowance: Record<string, string> = { ...a.allowance };
  for (const [p, d] of Object.entries(b.allowance)) if (!allowance[p] || d > allowance[p]) allowance[p] = d;

  const retired = [...new Set([...(a.retired ?? []), ...(b.retired ?? [])])].sort((x, y) => x - y);
  return {
    bets: [...bets.values()].sort((x, y) => x.placedAt - y.placedAt || x.id.localeCompare(y.id)),
    ledger: [...ledger.values()].sort((x, y) => x.ts - y.ts || ledgerKey(x).localeCompare(ledgerKey(y))),
    allowance,
    resetAt,
    ...(retired.length ? { retired } : {}),
  };
}

/** When the game on the real-match profile started (its identity), if it has started. */
export const startOf = (g: Game, profile = 'live'): number | undefined => {
  const s = g.ledger.filter((e) => e.type === 'start' && e.profile === profile).map((e) => e.ts);
  return s.length ? Math.min(...s) : undefined;
};

/**
 * What to do with this device's game and the account's:
 * merge (the same game), take the account's (this device's is empty or was dropped), keep this
 * device's (the account's is empty), or ask the player which game to keep (two different games).
 */
export function planSync(local: Game, remote: Game | null, profile = 'live'): 'merge' | 'takeRemote' | 'keepLocal' | 'ask' {
  if (!remote) return 'merge';
  const ls = startOf(local, profile);
  const rs = startOf(remote, profile);
  if (ls === undefined || rs === undefined || ls === rs) return 'merge';
  // a reset on one device: the merge drops what came before it
  if (ls < (remote.resetAt[profile] ?? 0) || rs < (local.resetAt[profile] ?? 0)) return 'merge';
  if (remote.retired?.includes(ls)) return 'takeRemote';
  if (local.retired?.includes(rs)) return 'keepLocal';
  const played = (g: Game) => g.bets.some((b) => b.profile === profile);
  if (!played(local)) return 'takeRemote';
  if (!played(remote)) return 'keepLocal';
  return 'ask';
}

/** This device's game replaces the account's: devices still on the account's game will follow. */
export function retire(keep: Game, drop: Game, profile = 'live'): Game {
  const rs = startOf(drop, profile);
  const retired = [...new Set([...(keep.retired ?? []), ...(drop.retired ?? []), ...(rs !== undefined ? [rs] : [])])].sort((x, y) => x - y);
  return { ...keep, retired };
}

/** A fingerprint of a game, to tell whether anything changed (ledger ids left out). */
export function gameKey(g: Game): string {
  const s = JSON.stringify([g.bets, g.ledger.map(({ id: _id, ...r }) => r), g.allowance, g.resetAt, g.retired ?? []]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return `${s.length}:${h.toString(36)}`;
}

export const emptyGame = (): Game => ({ bets: [], ledger: [], allowance: {}, resetAt: {} });
