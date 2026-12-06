// Persistent storage in the browser (IndexedDB via Dexie). Nothing leaves the device.
import Dexie, { type Table } from 'dexie';
import type { Bet, Fixture, LedgerEntry } from '../core/types';

export interface KV {
  k: string;
  v: unknown;
}

class PitchwiseDB extends Dexie {
  bets!: Table<Bet, string>;
  ledger!: Table<LedgerEntry, number>;
  fixtures!: Table<Fixture, string>;
  kv!: Table<KV, string>;
  constructor() {
    super('pitchwise');
    this.version(1).stores({
      bets: 'id, profile, status, placedAt, settledAt',
      ledger: '++id, profile, ts',
      fixtures: 'id, source, league, kickoff',
      kv: 'k',
    });
  }
}

export const db = new PitchwiseDB();

export async function kvGet<T>(k: string): Promise<T | undefined> {
  const row = await db.kv.get(k);
  return row?.v as T | undefined;
}

export async function kvSet(k: string, v: unknown): Promise<void> {
  await db.kv.put({ k, v });
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    /* ignore */
  }
  return false;
}
