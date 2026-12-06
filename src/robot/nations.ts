// National-team results for the international match ratings: Mart Jürisoo's list of every men's
// international since 1872 (public domain, CC0), updated after each international window. The
// robot keeps the last six years and adds the newest results it saw itself.
import type { ResultRow } from './ratings';

export const NATIONS_URL = 'https://raw.githubusercontent.com/martj42/international_results/master/results.csv';
const YEARS = 6;

/** [kick-off day, home key, away key, home goals, away goals, neutral 0/1] */
export type NationResult = [number, string, string, number, number, 0 | 1];

const ALIAS: Record<string, string> = {
  czechia: 'czech-republic',
  turkiye: 'turkey',
  'republic-of-ireland': 'ireland',
  'ireland-republic': 'ireland',
  'bosnia-herzegovina': 'bosnia-and-herzegovina',
  'bosnia-hercegovina': 'bosnia-and-herzegovina',
  usa: 'united-states',
  'united-states-of-america': 'united-states',
  'korea-republic': 'south-korea',
  'republic-of-korea': 'south-korea',
  'korea-dpr': 'north-korea',
  'cote-d-ivoire': 'ivory-coast',
  'fyr-macedonia': 'north-macedonia',
  macedonia: 'north-macedonia',
  'ir-iran': 'iran',
  'cape-verde-islands': 'cape-verde',
  'cabo-verde': 'cape-verde',
  'china-pr': 'china',
  'kyrgyz-republic': 'kyrgyzstan',
  'st-kitts-and-nevis': 'saint-kitts-and-nevis',
};

/** One spelling for a national team, whichever source wrote it. */
export function nationKey(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return ALIAS[s] ?? s;
}

/** The CSV (date,home_team,away_team,home_score,away_score,tournament,city,country,neutral). */
export function parseNations(csv: string, now: number): NationResult[] {
  const out: NationResult[] = [];
  const from = now - YEARS * 365 * 86_400_000;
  for (const line of csv.split(/\r?\n/).slice(1)) {
    // names never hold commas in this file except inside quotes, which only the city/tournament use
    const m = line.match(/^(\d{4}-\d{2}-\d{2}),([^,]+),([^,]+),(\d+),(\d+),/);
    if (!m) continue;
    const t = Date.parse(`${m[1]}T18:00:00Z`);
    if (!(t >= from) || t > now) continue;
    out.push([t, nationKey(m[2]), nationKey(m[3]), +m[4], +m[5], /,TRUE\s*$/i.test(line) ? 1 : 0]);
  }
  return out;
}

export const nationRows = (list: NationResult[]): ResultRow[] => list.map(([t, h, a, hg, ag, n]) => ({ t, h: `nat:${h}`, a: `nat:${a}`, hg, ag, n: n === 1 }));

/**
 * Expected goals for national teams, made less extreme: big wins over small nations inflate the
 * strong sides' ratings, and home advantage between two good teams is smaller than on average.
 * Keeps the total goals; caps home advantage at ×1.25 and shrinks the ratio between the teams.
 */
export function tameNations(xg: { lh: number; la: number }, home: number): { lh: number; la: number } {
  const h = Math.min(home, 1.25) / home;
  const lh = xg.lh * h;
  const ratio = Math.pow(lh / xg.la, 0.8);
  const total = lh + xg.la;
  return { lh: (total * ratio) / (1 + ratio), la: total / (1 + ratio) };
}
