// App services: profile set-up, daily allowance, settlement, live refresh, placing predictions,
// daily usage/limits, backup and reset. Everything is stored locally in IndexedDB.
import { allowanceEntries, balanceOf, START_BANKROLL } from '../core/bankroll';
import { MATCH_DURATION_MS, money, settleBet } from '../core/settle';
import { dayKey } from '../core/time';
import type { Bet, BetLeg, Fixture, LeagueCode, LedgerEntry, Profile } from '../core/types';
import type { Limits, Settings } from '../state/settings';
import { afH2H, fetchAfResults, refreshApiFootball } from './apiFootball';
import { db, kvGet, kvSet } from './db';
import type { H2HRow, StandingRow } from './demo/generator';
import { fetchOaScores, refreshOddsApi } from './oddsApi';
import { followMove, refreshFromRobot } from './robotFeed';
import { ROBOT_REFRESH_MS } from '../state/settings';

// ---------- profile & bankroll ----------
export async function ensureProfile(profile: Profile, now: number) {
  const has = await db.ledger.where('profile').equals(profile).first();
  if (has) return;
  await db.ledger.add({ profile, ts: now, type: 'start', amount: START_BANKROLL });
  await kvSet(`allowance:last:${profile}`, dayKey(now));
}

export async function accrueAllowance(profile: Profile, now: number): Promise<number> {
  const last = (await kvGet<string>(`allowance:last:${profile}`)) ?? dayKey(now);
  const today = dayKey(now);
  if (last >= today) return 0;
  const entries = allowanceEntries(profile, last, today);
  await db.transaction('rw', db.ledger, db.kv, async () => {
    if (entries.length) await db.ledger.bulkAdd(entries);
    await kvSet(`allowance:last:${profile}`, today);
  });
  return entries.length;
}

export async function getBalance(profile: Profile): Promise<number> {
  return balanceOf(await db.ledger.where('profile').equals(profile).toArray());
}

// ---------- fixtures ----------
export async function fixtureMap(_profile: Profile, ids: string[], _now?: number): Promise<Map<string, Fixture>> {
  const map = new Map<string, Fixture>();
  const rows = await db.fixtures.bulkGet(ids);
  rows.forEach((f) => f && map.set(f.id, f));
  // old copies of a match the robot now lists under another id: follow the new copy
  const moved = rows.filter((f) => typeof f?.ref?.movedTo === 'string') as Fixture[];
  if (moved.length) {
    const next = await db.fixtures.bulkGet(moved.map((f) => String(f.ref!.movedTo)));
    moved.forEach((f, i) => map.set(f.id, followMove(f, next[i])));
  }
  return map;
}

// ---------- settlement ----------
/** Called with every prediction that settles (the notifications listen here). */
export const settledListeners = new Set<(b: Bet) => void>();

export async function settleOpen(profile: Profile, now: number): Promise<number> {
  const bets = await db.bets.where('profile').equals(profile).filter((b) => b.status === 'open' || b.legs.some((l) => !l.result)).toArray();
  if (!bets.length) return 0;
  const ids = [...new Set(bets.flatMap((b) => b.legs.map((l) => l.fixtureId)))];
  const fx = await fixtureMap(profile, ids, now);
  let settled = 0;
  const done: Bet[] = [];
  await db.transaction('rw', db.bets, db.ledger, async () => {
    for (const b of bets) {
      const next = settleBet(b, (id) => fx.get(id), now);
      if (!next) continue;
      await db.bets.put(next);
      if (b.status === 'open' && next.status === 'settled') {
        settled++;
        done.push(next);
        if ((next.ret ?? 0) > 0) await db.ledger.add({ profile, ts: now, type: 'return', amount: next.ret!, betId: b.id });
      }
    }
  });
  for (const b of done) settledListeners.forEach((l) => l(b));
  return settled;
}

// ---------- live data ----------
export interface RefreshResult {
  ok: boolean;
  message: string;
  kind?: string;
}

export async function liveRefresh(s: Settings, now: number, force = false): Promise<RefreshResult> {
  const last = (await kvGet<number>(`refresh:last:${s.provider}`)) ?? 0;
  const every = s.provider === 'robot' ? ROBOT_REFRESH_MS : s.refreshHours * 3600_000;
  if (!force && now - last < every) return { ok: true, message: 'fresh' };
  try {
    const r =
      s.provider === 'robot'
        ? await refreshFromRobot(now)
        : s.provider === 'apifootball'
        ? await refreshApiFootball({ key: s.afKey, base: s.afBase }, s.leagues, now)
        : await refreshOddsApi({ key: s.oaKey, regions: s.oaRegions, spreads: s.oaSpreads }, s.leagues, now);
    await kvSet(`refresh:last:${s.provider}`, now);
    await kvSet(`refresh:error:${s.provider}`, null);
    await housekeeping(now);
    return { ok: true, message: `${r.fixtures} fixtures, ${r.withOdds} with odds` };
  } catch (e: any) {
    const msg = e?.message ?? String(e);
    await kvSet(`refresh:error:${s.provider}`, { at: now, message: msg, kind: e?.kind });
    return { ok: false, message: msg, kind: e?.kind };
  }
}

/** Look up results for open predictions whose matches should be over. */
export async function liveFetchResults(s: Settings, now: number, force = false): Promise<RefreshResult> {
  // the robot's file already carries results
  if (s.provider === 'robot') return { ok: true, message: 'from robot' };
  const last = (await kvGet<number>(`results:last:${s.provider}`)) ?? 0;
  if (!force && now - last < 30 * 60_000) return { ok: true, message: 'fresh' };
  const bets = await db.bets.where('profile').equals('live').filter((b) => b.legs.some((l) => !l.result)).toArray();
  const legs: BetLeg[] = bets.flatMap((b) => b.legs.filter((l) => !l.result && now > l.kickoff + MATCH_DURATION_MS));
  if (!legs.length) return { ok: true, message: 'nothing pending' };
  const fx = await fixtureMap('live', [...new Set(legs.map((l) => l.fixtureId))], now);
  const pending = legs.filter((l) => {
    const f = fx.get(l.fixtureId);
    return !f || (f.status !== 'finished' && f.status !== 'cancelled' && f.status !== 'abandoned' && f.status !== 'awarded');
  });
  if (!pending.length) return { ok: true, message: 'nothing pending' };
  try {
    if (s.provider === 'apifootball') {
      const ids = [...new Set(pending.filter((l) => l.fixtureId.startsWith('af:')).map((l) => Number(l.fixtureId.slice(3))))];
      if (ids.length) await fetchAfResults({ key: s.afKey, base: s.afBase }, ids, now);
    } else {
      const recent = pending.filter((l) => l.fixtureId.startsWith('oa:') && now - l.kickoff < 3 * 86_400_000);
      const leagues = [...new Set(recent.map((l) => l.league))] as LeagueCode[];
      if (leagues.length) await fetchOaScores({ key: s.oaKey, regions: s.oaRegions, spreads: s.oaSpreads }, leagues, now);
    }
    await kvSet(`results:last:${s.provider}`, now);
    return { ok: true, message: 'results updated' };
  } catch (e: any) {
    return { ok: false, message: e?.message ?? String(e), kind: e?.kind };
  }
}

async function housekeeping(now: number) {
  const open = await db.bets.where('status').equals('open').toArray();
  const keep = new Set(open.flatMap((b) => b.legs.map((l) => l.fixtureId)));
  const old = await db.fixtures.where('kickoff').below(now - 30 * 86_400_000).primaryKeys();
  await db.fixtures.bulkDelete(old.filter((id) => !keep.has(id)));
}

// ---------- analysis ----------
export async function standingsFor(_profile: Profile, league: LeagueCode, _now?: number): Promise<StandingRow[] | null> {
  const c = await kvGet<{ rows: StandingRow[] }>(`af:standings:${league}`);
  if (c?.rows?.length) return c.rows;
  // tables published by the data robot (free results data)
  const t = await kvGet<Partial<Record<LeagueCode, StandingRow[]>>>('robot:tables');
  return t?.[league] ?? null;
}

export async function h2hFor(_profile: Profile, s: Settings, fx: Fixture, now: number): Promise<H2HRow[] | null> {
  if (fx.h2h) return fx.h2h;
  if (fx.source !== 'apifootball' || !s.afKey) return null;
  return afH2H({ key: s.afKey, base: s.afBase }, fx.home.id, fx.away.id, now);
}

// ---------- daily usage & limits ----------
export interface DayUsage {
  bets: number;
  stake: number;
  minutes: number;
}

export async function todayUsage(profile: Profile, now: number): Promise<DayUsage> {
  const today = dayKey(now);
  const bets = await db.bets.where('profile').equals(profile).filter((b) => dayKey(b.placedAt) === today).toArray();
  const minutes = (await kvGet<number>(`usage:minutes:${dayKey(Date.now())}`)) ?? 0;
  return { bets: bets.length, stake: money(bets.reduce((s, b) => s + b.stake, 0)), minutes };
}

export async function tickMinutes() {
  const k = `usage:minutes:${dayKey(Date.now())}`;
  await kvSet(k, ((await kvGet<number>(k)) ?? 0) + 1);
}

export type LimitError = 'limit_bets' | 'limit_stake_day' | 'limit_stake_bet' | 'limit_time';

export function checkLimits(l: Limits, u: DayUsage, newBets: { stake: number }[]): LimitError | null {
  if (l.minutesPerDay !== null && u.minutes >= l.minutesPerDay) return 'limit_time';
  if (l.betsPerDay !== null && u.bets + newBets.length > l.betsPerDay) return 'limit_bets';
  const total = newBets.reduce((s, b) => s + b.stake, 0);
  if (l.stakePerDay !== null && u.stake + total > l.stakePerDay) return 'limit_stake_day';
  if (l.stakePerBet !== null && newBets.some((b) => b.stake > l.stakePerBet!)) return 'limit_stake_bet';
  return null;
}

// ---------- placing ----------
const uid = () => (crypto?.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

export async function placeBets(profile: Profile, now: number, drafts: Omit<Bet, 'id' | 'profile' | 'placedAt' | 'status'>[]): Promise<'ok' | 'balance'> {
  return db.transaction('rw', db.bets, db.ledger, async () => {
    const bal = balanceOf(await db.ledger.where('profile').equals(profile).toArray());
    const total = drafts.reduce((s, d) => s + d.stake, 0);
    if (total > bal + 1e-9) return 'balance' as const;
    for (const d of drafts) {
      const bet: Bet = { ...d, id: uid(), profile, placedAt: now, status: 'open' };
      await db.bets.add(bet);
      await db.ledger.add({ profile, ts: now, type: 'stake', amount: -d.stake, betId: bet.id });
    }
    return 'ok' as const;
  });
}

// ---------- backup & reset ----------
export async function exportData() {
  const [bets, ledger, kv] = await Promise.all([db.bets.toArray(), db.ledger.toArray(), db.kv.toArray()]);
  return {
    app: 'pitchwise',
    version: 1,
    exportedAt: new Date().toISOString(),
    bets,
    ledger,
    kv: kv.filter((r) => r.k.startsWith('allowance:')),
  };
}

export async function importData(data: any): Promise<boolean> {
  if (!data || data.app !== 'pitchwise' || !Array.isArray(data.bets) || !Array.isArray(data.ledger)) return false;
  await db.transaction('rw', db.bets, db.ledger, db.kv, async () => {
    await db.bets.clear();
    await db.ledger.clear();
    await db.bets.bulkPut(data.bets as Bet[]);
    await db.ledger.bulkAdd((data.ledger as LedgerEntry[]).map(({ id: _id, ...r }) => r));
    for (const r of data.kv ?? []) if (typeof r?.k === 'string' && r.k.startsWith('allowance:')) await db.kv.put(r);
  });
  return true;
}

export async function resetProfile(profile: Profile, now: number) {
  await db.transaction('rw', db.bets, db.ledger, db.kv, async () => {
    await db.bets.where('profile').equals(profile).delete();
    await db.ledger.where('profile').equals(profile).delete();
    await db.kv.delete(`allowance:last:${profile}`);
    // other devices on the same account drop their history from before this too
    await db.kv.put({ k: `reset:${profile}`, v: now });
  });
  await ensureProfile(profile, now);
}
