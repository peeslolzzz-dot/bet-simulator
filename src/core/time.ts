// Local-date helpers. Days are the user's local calendar days (never UTC strings).

export const DAY = 86_400_000;

export function dayKey(ts: number): string {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function parseDayKey(k: string): number {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** Adds n calendar days (DST-safe). */
export function addDays(ts: number, n: number): number {
  const d = new Date(ts);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

/** Calendar days in (fromKey, toKey], as day keys. */
export function daysBetween(fromKey: string, toKey: string): string[] {
  const out: string[] = [];
  let t = addDays(parseDayKey(fromKey), 1);
  const end = parseDayKey(toKey);
  let guard = 0;
  while (t <= end && guard++ < 5000) {
    out.push(dayKey(t));
    t = addDays(t, 1);
  }
  return out;
}

/** ISO week key, e.g. 2026-W49 */
export function weekKey(ts: number): string {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const week1 = new Date(d.getFullYear(), 0, 4);
  const w = 1 + Math.round(((d.getTime() - week1.getTime()) / DAY - 3 + ((week1.getDay() + 6) % 7)) / 7);
  return `${d.getFullYear()}-W${String(w).padStart(2, '0')}`;
}

export function monthKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
