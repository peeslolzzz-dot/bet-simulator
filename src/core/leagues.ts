import type { LeagueCode } from './types';

export interface LeagueDef {
  code: LeagueCode;
  name: string;
  short: string;
  country: string;
  apiFootballId: number;
  oddsApiKey: string;
  /** League slug in ESPN's public match feed. */
  espn: string;
  /** 'cross' = Aug–May season named by its starting year; 'calendar' = Mar–Dec season */
  season: 'cross' | 'calendar';
  /** 'cup': clubs from different leagues (priced on one scale); 'intl': national teams. */
  kind?: 'cup' | 'intl';
  color: string;
}

export const LEAGUES: LeagueDef[] = [
  { code: 'EPL', espn: 'eng.1', name: 'Premier League', short: 'PL', country: 'England', apiFootballId: 39, oddsApiKey: 'soccer_epl', season: 'cross', color: '#a78bfa' },
  { code: 'UCL', espn: 'uefa.champions', name: 'Champions League', short: 'UCL', country: 'Europe', apiFootballId: 2, oddsApiKey: 'soccer_uefa_champs_league', season: 'cross', color: '#60a5fa', kind: 'cup' },
  { code: 'UEL', espn: 'uefa.europa', name: 'Europa League', short: 'UEL', country: 'Europe', apiFootballId: 3, oddsApiKey: 'soccer_uefa_europa_league', season: 'cross', color: '#fb923c', kind: 'cup' },
  { code: 'UECL', espn: 'uefa.europa.conf', name: 'Conference League', short: 'UECL', country: 'Europe', apiFootballId: 848, oddsApiKey: 'soccer_uefa_europa_conference_league', season: 'cross', color: '#2dd4bf', kind: 'cup' },
  { code: 'LALIGA', espn: 'esp.1', name: 'La Liga', short: 'LL', country: 'Spain', apiFootballId: 140, oddsApiKey: 'soccer_spain_la_liga', season: 'cross', color: '#fbbf24' },
  { code: 'SERIEA', espn: 'ita.1', name: 'Serie A', short: 'SA', country: 'Italy', apiFootballId: 135, oddsApiKey: 'soccer_italy_serie_a', season: 'cross', color: '#22d3ee' },
  { code: 'BUNDES', espn: 'ger.1', name: 'Bundesliga', short: 'BL', country: 'Germany', apiFootballId: 78, oddsApiKey: 'soccer_germany_bundesliga', season: 'cross', color: '#f43f5e' },
  { code: 'LIGUE1', espn: 'fra.1', name: 'Ligue 1', short: 'L1', country: 'France', apiFootballId: 61, oddsApiKey: 'soccer_france_ligue_one', season: 'cross', color: '#e879f9' },
  { code: 'CHAMP', espn: 'eng.2', name: 'Championship', short: 'CH', country: 'England', apiFootballId: 40, oddsApiKey: 'soccer_efl_champ', season: 'cross', color: '#86efac' },
  { code: 'INTL', espn: 'fifa.friendly', name: 'Internationals', short: 'INT', country: 'World', apiFootballId: 10, oddsApiKey: 'soccer_uefa_euro_qualification', season: 'calendar', color: '#e2e8f0', kind: 'intl' },
  { code: 'ELITE', espn: 'nor.1', name: 'Eliteserien', short: 'ES', country: 'Norway', apiFootballId: 103, oddsApiKey: 'soccer_norway_eliteserien', season: 'calendar', color: '#facc15' },
];

export const LEAGUE: Record<LeagueCode, LeagueDef> = Object.fromEntries(LEAGUES.map((l) => [l.code, l])) as Record<LeagueCode, LeagueDef>;

/** Season year as used by most data providers (2026 for 2026/27). */
export function seasonYear(league: LeagueCode, ts: number): number {
  const d = new Date(ts);
  if (LEAGUE[league].season === 'calendar') return d.getFullYear();
  return d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
}

/** Extra ESPN leagues used only to rate Champions League opponents (never offered). */
export const RATING_ONLY_ESPN = ['ned.1', 'por.1', 'bel.1', 'sco.1', 'tur.1'];
