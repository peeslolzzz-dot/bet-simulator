// What goes into the automatic short videos (see scripts/videos.ts): the next matches with the
// model's chances, and how the model's favourites did last week. Pure functions of the published
// fixtures, so the videos always show the same numbers as the app.
import { LEAGUES } from '../core/leagues';
import type { Fixture, LeagueCode } from '../core/types';

export type Side = 'H' | 'D' | 'A';

export interface MatchCard {
  id: string;
  league: LeagueCode;
  kickoff: number;
  home: string;
  away: string;
  /** Chances without the house margin, adding up to 1. */
  p: Record<Side, number>;
  /** The app's prices. */
  odds: Record<Side, number>;
  /** Most likely correct score, "2-1". */
  score?: string;
}

export interface ResultCard extends MatchCard {
  final: { home: number; away: number };
  pick: Side;
  hit: boolean;
}

const H = 3600_000;
const SIDES: Side[] = ['H', 'D', 'A'];
const PRIORITY: LeagueCode[] = ['UCL', 'EPL', 'INTL', 'LALIGA', 'SERIEA', 'BUNDES', 'LIGUE1', 'UEL', 'UECL'];
/** Outside the Champions League and the Premier League, only matches with one of these clubs. */
const BIG_CLUB =
  /real madrid|barcelona|atl[eé]tico|bayern|dortmund|leverkusen|\binter\b|milan|juventus|napoli|\broma\b|lazio|atalanta|paris|\bpsg\b|marseille|monaco|manchester|liverpool|arsenal|chelsea|tottenham|newcastle|aston villa|ajax|porto|benfica|sporting|celtic|rangers|galatasaray|fenerbah|feyenoord/i;
/** National teams worth a video. */
const BIG_NATION = /^(england|france|spain|germany|italy|portugal|netherlands|belgium|norway|croatia|brazil|argentina|denmark|sweden|scotland|turkey|türkiye)$/i;

/** A match worth a video: every Champions League and Premier League match, and big clubs elsewhere. */
export function isBigMatch(f: Fixture): boolean {
  if (f.league === 'UCL' || f.league === 'EPL') return true;
  if (!PRIORITY.includes(f.league)) return false;
  if (f.league === 'INTL') return BIG_NATION.test(f.home.name) && BIG_NATION.test(f.away.name);
  return BIG_CLUB.test(f.home.name) || BIG_CLUB.test(f.away.name);
}

function card(f: Fixture): MatchCard | null {
  const sel = (s: Side) => f.selections.find((x) => x.key === `1X2:${s}`);
  const [h, d, a] = SIDES.map(sel);
  if (!h || !d || !a) return null;
  const raw = { H: h.fair ?? 1 / h.odds, D: d.fair ?? 1 / d.odds, A: a.fair ?? 1 / a.odds };
  const sum = raw.H + raw.D + raw.A;
  const cs = f.selections.filter((x) => x.key.startsWith('CS:')).sort((x, y) => x.odds - y.odds)[0];
  return {
    id: f.id,
    league: f.league,
    kickoff: f.kickoff,
    home: f.home.name,
    away: f.away.name,
    p: { H: raw.H / sum, D: raw.D / sum, A: raw.A / sum },
    odds: { H: h.odds, D: d.odds, A: a.odds },
    score: cs?.key.slice(3),
  };
}

const favourite = (c: MatchCard): Side => SIDES.reduce((b, s) => (c.p[s] > c.p[b] ? s : b), 'H' as Side);

/** Up to `max` matches kicking off in the next 36 hours: the bigger leagues first, then by time. */
export function predictionsPlan(list: Fixture[], now: number, max = 5): MatchCard[] {
  const cards = list
    .filter((f) => f.status === 'scheduled' && !f.ref?.hiddenBy && isBigMatch(f) && f.kickoff > now + 0.5 * H && f.kickoff < now + 36 * H)
    .map(card)
    .filter((c): c is MatchCard => !!c);
  // one or two per league before a third from any, so the video covers more fans
  const byLeague = new Map<LeagueCode, MatchCard[]>();
  for (const c of cards.sort((a, b) => a.kickoff - b.kickoff)) byLeague.set(c.league, [...(byLeague.get(c.league) ?? []), c]);
  const order = PRIORITY.filter((l) => byLeague.has(l));
  const out: MatchCard[] = [];
  for (let round = 0; out.length < max && order.some((l) => byLeague.get(l)!.length > round); round++)
    for (const l of order) {
      const c = byLeague.get(l)![round];
      if (c && out.length < max) out.push(c);
    }
  return out.sort((a, b) => a.kickoff - b.kickoff);
}

/** Finished matches of the last `days` days with the model's favourite and whether it won. */
export function resultsPlan(list: Fixture[], now: number, days = 7, max = 8): ResultCard[] {
  return list
    .filter((f) => f.status === 'finished' && f.score && !f.ref?.hiddenBy && isBigMatch(f) && f.kickoff > now - days * 24 * H && f.kickoff < now)
    .map((f) => {
      const c = card(f);
      if (!c) return null;
      const pick = favourite(c);
      const { home, away } = f.score!;
      const res: Side = home > away ? 'H' : home < away ? 'A' : 'D';
      return { ...c, final: { home, away }, pick, hit: pick === res };
    })
    .filter((c): c is ResultCard => !!c)
    .sort((a, b) => PRIORITY.indexOf(a.league) - PRIORITY.indexOf(b.league) || b.kickoff - a.kickoff)
    .slice(0, max)
    .sort((a, b) => a.kickoff - b.kickoff);
}

/** Money after betting `stake` on every favourite at the app's prices. */
export function favouritesProfit(cards: ResultCard[], stake = 100): number {
  return cards.reduce((s, c) => s + (c.hit ? stake * (c.odds[c.pick] - 1) : -stake), 0);
}

export function leagueName(code: LeagueCode) {
  return LEAGUES.find((l) => l.code === code)!;
}

const TAGS: Record<LeagueCode, string> = {
  EPL: '#premierleague',
  UCL: '#championsleague',
  LALIGA: '#laliga',
  SERIEA: '#seriea',
  BUNDES: '#bundesliga',
  ELITE: '#eliteserien',
  UEL: '#europaleague',
  UECL: '#conferenceleague',
  LIGUE1: '#ligue1',
  CHAMP: '#championship',
  INTL: '#internationalfootball',
};

/** Post text: what it is, that it is virtual money, and hashtags. */
export function caption(kind: 'predictions' | 'results', cards: MatchCard[], site: string): string {
  const tags = ['#football', '#soccer', ...new Set(cards.map((c) => TAGS[c.league]))].join(' ');
  if (kind === 'predictions')
    return `Who wins? Our football model's chances for ${cards.map((c) => `${c.home}–${c.away}`).join(', ')} ⚽ Do you agree? Make your own predictions in the free football prediction game at ${site} ${tags}`;
  return `How did our model's favourites do this week? ⚽ Even the favourites lose more often than you think. Think you can do better? Free football prediction game at ${site} ${tags}`;
}
