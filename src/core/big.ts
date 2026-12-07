// Which matches are "big": the ones in the daily videos and the daily challenge.
import type { Fixture, LeagueCode } from './types';

/** Leagues in order of interest. */
export const PRIORITY: LeagueCode[] = ['UCL', 'EPL', 'INTL', 'LALIGA', 'SERIEA', 'BUNDES', 'LIGUE1', 'UEL', 'UECL'];
/** Outside the Champions League and the Premier League, only matches with one of these clubs. */
const BIG_CLUB =
  /real madrid|barcelona|atl[eé]tico|bayern|dortmund|leverkusen|\binter\b|milan|juventus|napoli|\broma\b|lazio|atalanta|paris|\bpsg\b|marseille|monaco|manchester|liverpool|arsenal|chelsea|tottenham|newcastle|aston villa|ajax|porto|benfica|sporting|celtic|rangers|galatasaray|fenerbah|feyenoord/i;
/** National teams for the videos and the challenge. */
const BIG_NATION = /^(england|france|spain|germany|italy|portugal|netherlands|belgium|norway|croatia|brazil|argentina|denmark|sweden|scotland|turkey|türkiye)$/i;

/** A big match: every Champions League and Premier League match, and big clubs elsewhere. */
export function isBigMatch(f: Fixture): boolean {
  if (f.league === 'UCL' || f.league === 'EPL') return true;
  if (!PRIORITY.includes(f.league)) return false;
  if (f.league === 'INTL') return BIG_NATION.test(f.home.name) && BIG_NATION.test(f.away.name);
  return BIG_CLUB.test(f.home.name) || BIG_CLUB.test(f.away.name);
}

