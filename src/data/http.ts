import { dayKey } from '../core/time';
import { kvGet, kvSet } from './db';

export type ApiErrorKind = 'auth' | 'plan' | 'quota' | 'network' | 'other';

export class ApiError extends Error {
  kind: ApiErrorKind;
  constructor(kind: ApiErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface Usage {
  day: string;
  count: number; // requests sent today, counted by the app
  remaining?: number; // as reported by the provider, if readable
  limit?: number;
  updatedAt: number;
}

export async function getUsage(provider: string): Promise<Usage> {
  const u = await kvGet<Usage>(`usage:${provider}`);
  const today = dayKey(Date.now());
  if (!u || (provider === 'af' && u.day !== today)) return { day: today, count: 0, updatedAt: 0, remaining: u?.day === today ? u.remaining : undefined };
  return u;
}

export async function recordUsage(provider: string, remaining?: number, limit?: number) {
  const u = await getUsage(provider);
  const today = dayKey(Date.now());
  const next: Usage = {
    day: today,
    count: (u.day === today ? u.count : 0) + 1,
    remaining: remaining ?? u.remaining,
    limit: limit ?? u.limit,
    updatedAt: Date.now(),
  };
  await kvSet(`usage:${provider}`, next);
}

export async function fetchJson(url: string, init?: RequestInit): Promise<{ json: any; res: Response }> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError(
      'network',
      'Could not reach the data provider. Check your internet connection. If it keeps failing, the provider may block browser requests (CORS) – see the README for the proxy option.',
    );
  }
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON */
  }
  if (res.status === 401 || res.status === 403) throw new ApiError('auth', json?.message || 'The API key was rejected.');
  if (res.status === 429) throw new ApiError('quota', json?.message || 'Request limit reached for now.');
  if (!res.ok) throw new ApiError('other', json?.message || `HTTP ${res.status}`);
  return { json, res };
}
