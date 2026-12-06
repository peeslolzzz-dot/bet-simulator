import type { LeagueCode } from './types';

export interface LeagueDef {
  code: LeagueCode;
  name: string;
  short: string;
  country: string;
  apiFootballId: number;
  oddsApiKey: string;
  /** 'cross' = Aug–May season named by its starting year; 'calendar' = Mar–Dec season */
  season: 'cross' | 'calendar';
  color: string;
}

export const LEAGUES: LeagueDef[] = [
  { code: 'EPL', name: 'Premier League', short: 'PL', country: 'England', apiFootballId: 39, oddsApiKey: 'soccer_epl', season: 'cross', color: '#a78bfa' },
  { code: 'UCL', name: 'Champions League', short: 'UCL', country: 'Europe', apiFootballId: 2, oddsApiKey: 'soccer_uefa_champs_league', season: 'cross', color: '#60a5fa' },
  { code: 'LALIGA', name: 'La Liga', short: 'LL', country: 'Spain', apiFootballId: 140, oddsApiKey: 'soccer_spain_la_liga', season: 'cross', color: '#f97316' },
  { code: 'SERIEA', name: 'Serie A', short: 'SA', country: 'Italy', apiFootballId: 135, oddsApiKey: 'soccer_italy_serie_a', season: 'cross', color: '#22d3ee' },
  { code: 'BUNDES', name: 'Bundesliga', short: 'BL', country: 'Germany', apiFootballId: 78, oddsApiKey: 'soccer_germany_bundesliga', season: 'cross', color: '#f43f5e' },
  { code: 'ELITE', name: 'Eliteserien', short: 'ES', country: 'Norway', apiFootballId: 103, oddsApiKey: 'soccer_norway_eliteserien', season: 'calendar', color: '#facc15' },
];

export const LEAGUE: Record<LeagueCode, LeagueDef> = Object.fromEntries(LEAGUES.map((l) => [l.code, l])) as Record<LeagueCode, LeagueDef>;

/** Season year as used by most data providers (2026 for 2026/27). */
export function seasonYear(league: LeagueCode, ts: number): number {
  const d = new Date(ts);
  if (LEAGUE[league].season === 'calendar') return d.getFullYear();
  return d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
}
