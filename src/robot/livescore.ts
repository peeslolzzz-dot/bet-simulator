// LiveScore's public match data (the JSON its own site uses). It answers servers such as
// GitHub's but refuses other web pages, so only the robot reads it. Per match it has the
// status, the score, every goal and card with the player, line-ups with substitutions, and
// corners. That settles goalscorer, card and corner selections minutes after the final whistle,
// for every league the app covers, and gives the player history for goalscorer and card prices.
import type { FixtureStatus, LeagueCode, TimelineEvent } from '../core/types';

export const LS_BASE = 'https://prod-public-api.livescore.com/v1/api/app';

const LEAGUE_OF: Record<string, LeagueCode> = {
  'england/premier-league': 'EPL',
  'england/championship': 'CHAMP',
  'spain/laliga': 'LALIGA',
  'italy/serie-a': 'SERIEA',
  'germany/bundesliga': 'BUNDES',
  'france/ligue-1': 'LIGUE1',
  'norway/eliteserien': 'ELITE',
};
const CUPS: Record<string, LeagueCode> = { 'champions-league': 'UCL', 'europa-league': 'UEL', 'conference-league': 'UECL' };
/** Senior men's national-team competitions (European ones, and the World Cup with its qualifiers). */
const NATIONS = /^(uefa-nations-league|euro-20\d\d|european-championship|world-cup)/;
const YOUTH = /u-?\d\d|under|women|youth|olympic/i;

/** The league of a LiveScore stage (country code + stage code), if the app covers it. */
export function lsLeague(ccd: unknown, scd: unknown): LeagueCode | undefined {
  const c = String(ccd ?? ''),
    s = String(scd ?? '');
  if (CUPS[c]) return /qualif|play-?off-round/.test(s) ? undefined : CUPS[c];
  if (YOUTH.test(c) || YOUTH.test(s)) return undefined;
  if ((c === 'international-friendlies' && s === 'friendlies') || NATIONS.test(c)) return 'INTL';
  return LEAGUE_OF[`${c}/${s}`];
}

/** European nations and the strongest others: friendlies count when one of them plays. */
const NOTABLE_NATIONS = new Set(
  (
    'albania andorra armenia austria azerbaijan belarus belgium bosnia-and-herzegovina bosnia-herzegovina bulgaria croatia cyprus czech-republic czechia ' +
    'denmark england estonia faroe-islands finland france georgia germany gibraltar greece hungary iceland ireland republic-of-ireland israel italy ' +
    'kazakhstan kosovo latvia liechtenstein lithuania luxembourg malta moldova montenegro netherlands north-macedonia northern-ireland norway poland ' +
    'portugal romania russia san-marino scotland serbia slovakia slovenia spain sweden switzerland turkey turkiye ukraine wales ' +
    'argentina brazil uruguay colombia mexico usa united-states canada japan south-korea korea-republic morocco senegal egypt nigeria australia'
  ).split(' '),
);
const slug = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const notableNation = (name: string) => NOTABLE_NATIONS.has(slug(name));

export const lsDay = (t: number) => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');
export const lsDayUrl = (t: number) => `${LS_BASE}/date/soccer/${lsDay(t)}/0?MD=1`;
export const lsUrl = (kind: 'scoreboard' | 'incidents' | 'lineups' | 'statistics', id: string) => `${LS_BASE}/${kind}/soccer/${id}?MD=1`;

export interface LsEvent {
  id: string;
  league: LeagueCode;
  kickoff: number;
  home: string;
  away: string;
  /** LiveScore team ids (the same team keeps its id in every competition). */
  hid: string;
  aid: string;
  status: FixtureStatus | 'other';
  /** Final score, for matches over after 90 minutes. */
  score?: { home: number; away: number };
  /** Ended after extra time or penalties: the 90-minute score comes from the goal list. */
  extra?: boolean;
}

const int = (x: unknown) => {
  const n = typeof x === 'number' ? x : typeof x === 'string' && /^\d+$/.test(x) ? Number(x) : NaN;
  return Number.isInteger(n) ? n : undefined;
};

/** "20261206113000" (UTC) to epoch ms. */
export function lsTime(x: unknown): number {
  const s = String(x ?? '');
  if (!/^\d{14}$/.test(s)) return NaN;
  return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14));
}

export function lsStatus(eps: unknown): { status: LsEvent['status']; extra?: boolean } {
  const s = String(eps ?? '');
  if (s === 'NS') return { status: 'scheduled' };
  if (s === 'FT') return { status: 'finished' };
  if (s === 'AET' || s === 'AP') return { status: 'finished', extra: true };
  if (s === 'HT' || /^\d+'?(\+\d+'?)?$/.test(s) || s === 'BRK' || s === 'ET' || s === 'Pen.') return { status: 'live' };
  if (/^postp/i.test(s)) return { status: 'postponed' };
  if (/^canc/i.test(s)) return { status: 'cancelled' };
  if (/^aband/i.test(s)) return { status: 'abandoned' };
  if (/^awarded|^aw/i.test(s)) return { status: 'awarded' };
  return { status: 'other' };
}

function toEvent(e: any, league: LeagueCode): LsEvent | null {
  const kickoff = lsTime(e?.Esd);
  const t1 = e?.T1?.[0],
    t2 = e?.T2?.[0];
  if (!e?.Eid || !Number.isFinite(kickoff) || !t1?.Nm || !t2?.Nm) return null;
  const { status, extra } = lsStatus(e.Eps);
  const ev: LsEvent = { id: String(e.Eid), league, kickoff, home: String(t1.Nm), away: String(t2.Nm), hid: String(t1.ID ?? ''), aid: String(t2.ID ?? ''), status };
  if (status === 'finished') {
    const h = int(e.Tr1),
      a = int(e.Tr2);
    if (extra) ev.extra = true;
    else if (h !== undefined && a !== undefined) ev.score = { home: h, away: a };
  }
  return ev;
}

/**
 * Leagues whose results feed the team ratings, beyond the covered ones: the other top European
 * divisions, the English Championship and the three European cups. The cups link the leagues,
 * so a Champions League match between teams from two countries is priced on one scale.
 */
const RATING_STAGE = new RegExp(
  '^(' +
    [
      'england/championship',
      'france/ligue-1',
      'portugal/primeira-liga',
      'holland/eredivisie',
      'belgium/belgian-pro-league.*',
      'scotland/scotland-premiership',
      'turkey/super-lig',
      'austria/bundesliga',
      'switzerland/super-league',
      'greece/super-league',
      'denmark/superliga',
      'czech-republic/1st-league',
      'sweden/allsvenskan',
      'spain/laliga-2',
      'italy/serie-b',
      'germany/2-bundesliga',
      '(europa-league|conference-league)/.*',
    ].join('|') +
    ')$',
);

/**
 * A finished regular-time result for the ratings: [kick-off, home id, away id, home goals, away
 * goals, competition]. The competition (see lsGroup) is missing in results stored before it was kept.
 */
export type LsResult = [number, string, string, number, number, string?];

/** A result's competition: "cup" for the European cups, otherwise the league ("england/premier-league"). */
export function lsGroup(ccd: unknown, scd: unknown): string {
  const c = String(ccd ?? ''),
    s = String(scd ?? '');
  if (CUPS[c]) return 'cup';
  if (c === 'belgium') return 'belgium'; // the league splits into play-off stages
  return `${c}/${s}`;
}

/** Finished matches in a day's list from the covered and the rating leagues. */
export function parseLsResults(json: any, names?: Record<string, string>): Record<string, LsResult> {
  const out: Record<string, LsResult> = {};
  for (const s of json?.Stages ?? []) {
    const stage = `${s?.Ccd}/${s?.Scd}`;
    const lg = lsLeague(s?.Ccd, s?.Scd);
    if (lg === 'INTL' || (!lg && !RATING_STAGE.test(stage))) continue;
    if (/qualif/.test(String(s?.Scd))) continue;
    for (const e of s?.Events ?? []) {
      const ev = toEvent(e, 'UCL');
      if (names && ev?.hid && ev.aid) {
        names[ev.hid] = ev.home;
        names[ev.aid] = ev.away;
      }
      if (ev?.status === 'finished' && ev.score && ev.hid && ev.aid) out[ev.id] = [ev.kickoff, ev.hid, ev.aid, ev.score.home, ev.score.away, lsGroup(s?.Ccd, s?.Scd)];
    }
  }
  return out;
}

/** Matches of the covered leagues in one day's list. */
export function parseLsDay(json: any): LsEvent[] {
  const out: LsEvent[] = [];
  for (const s of json?.Stages ?? []) {
    const league = lsLeague(s?.Ccd, s?.Scd);
    if (!league) continue;
    const friendly = s?.Ccd === 'international-friendlies';
    for (const e of s?.Events ?? []) {
      const ev = toEvent(e, league);
      if (ev && (!friendly || notableNation(ev.home) || notableNation(ev.away))) out.push(ev);
    }
  }
  return out;
}

/** One match's scoreboard (status and score). */
export function parseLsScoreboard(json: any, league: LeagueCode): LsEvent | null {
  return toEvent(json, league);
}

// ---------- match details ----------
const GOAL = 36,
  PEN_GOAL = 37,
  OWN_GOAL = 39,
  YELLOW = 43,
  ASSIST = 63,
  SECOND_YELLOW = 44,
  RED = 45;
const CARDS = new Set([YELLOW, SECOND_YELLOW, RED]);

export interface LsDetails {
  /** 90-minute score worked out from the goal list (check it against the reported score). */
  score: { home: number; away: number };
  corners?: { home: number; away: number };
  /** Cards per team: every card shown counts 1 (a second yellow adds 1), coaches included. */
  cards: { home: number; away: number };
  /** Goals in the 90 minutes per player id ("ls:<id>"), own goals excluded. */
  goals: Record<string, number>;
  /** First goalscorer (own goals do not count); null when no player scored, undefined if unknown. */
  first: string | null | undefined;
  played: string[];
  /** Ids of players shown a card (a booked substitute who never came on stays out of `played`). */
  booked: string[];
  /** Assists in the 90 minutes per player id, for goals that count (own goals have none). */
  assists: Record<string, number>;
  /** Shots and shots on target (goals included) in the 90 minutes per player id, when LiveScore has its shot map. */
  shots?: Record<string, [number, number]>;
  /** Position of every player in the line-ups (bench too): 1 goalkeeper, 2 defender, 3 midfielder, 4 forward. */
  pos: Record<string, 1 | 2 | 3 | 4>;
  /** 0 = home, 1 = away, for every player who played. */
  side: Record<string, 0 | 1>;
  names: Record<string, string>;
  /** Goals and red cards in the 90 minutes, by minute (45.02 = 45+2). */
  timeline: TimelineEvent[];
}

const pid = (x: unknown) => `ls:${x}`;
const norm = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z]/g, '');
const fullName = (p: any) => (p?.Snm ? String(p.Snm) : [p?.Fn, p?.Ln].filter(Boolean).join(' ')) || String(p?.Pn ?? '');

function flatten(list: any[]): any[] {
  const out: any[] = [];
  for (const x of list ?? []) {
    if (Array.isArray(x?.Incs)) out.push(...x.Incs);
    else out.push(x);
  }
  return out;
}
const order = (x: any) => (int(x?.Min) ?? 0) * 100 + (int(x?.MinEx) ?? 0);
const minuteOf = (x: any) => (int(x?.Min) ?? 0) + Math.min(int(x?.MinEx) ?? 0, 30) / 100;

/**
 * Shots per player in the 90 minutes from the statistics answer's shot map: [shots, on target].
 * Shot types: 1 saved, 2 off target or blocked, 3 goal (on target = 1 and 3, as LiveScore's team
 * totals count them). Undefined when the match has no shot map.
 */
export function parseLsShots(statJson: any): Record<string, [number, number]> | undefined {
  const map = statJson?.shotsMap;
  if (!map || typeof map !== 'object') return undefined;
  const out: Record<string, [number, number]> = {};
  let n = 0;
  for (const half of ['1', '2'])
    for (const t of Array.isArray(map[half]) ? map[half] : [])
      for (const x of Array.isArray(t?.shots) ? t.shots : []) {
        const type = int(x?.ST);
        if (!x?.Aid || !type) continue;
        const r = (out[pid(x.Aid)] ??= [0, 0]);
        r[0]++;
        if (type === 1 || type === 3) r[1]++;
        n++;
      }
  return n ? out : undefined;
}

/**
 * Details from the incidents, line-ups and statistics answers. Returns null without a usable
 * line-up (who played decides whether a player selection is void).
 */
export function parseLsDetails(incJson: any, luJson: any, statJson: any): LsDetails | null {
  const lu: any[] = Array.isArray(luJson?.Lu) ? luJson.Lu : [];
  const teams = [1, 2].map((n) => lu.find((t) => t?.Tnb === n));
  if (!teams[0] || !teams[1]) return null;
  const starters = teams.map((t) => (t.Ps ?? []).filter((p: any) => p?.Fp && p?.Pon !== 'COACH'));
  if (starters[0].length < 7 || starters[1].length < 7) return null;

  const incs: Record<string, any[]> = incJson?.Incs && typeof incJson.Incs === 'object' ? incJson.Incs : {};
  const regular = [...flatten(incs['1'] ?? []), ...flatten(incs['2'] ?? [])].sort((a, b) => order(a) - order(b));
  const subs: any[] = Object.values(luJson?.Subs ?? {}).flatMap((l: any) => (Array.isArray(l) ? l : []));

  const names: Record<string, string> = {};
  const side: Record<string, 0 | 1> = {};
  const played = new Set<string>();
  // players named in goals, cards and substitutions, by team: used to give a line-up entry
  // without the usual id (it has another one) the id the incidents use
  const known: { id: string; ln: string; fn: string; sn: string }[][] = [[], []];
  const note = (x: any, s: 0 | 1) => {
    if (!x?.ID) return;
    const id = pid(x.ID);
    if (!known[s].some((k) => k.id === id)) known[s].push({ id, ln: norm(x.Ln), fn: norm(x.Fn), sn: norm(x.Snm) });
  };
  for (const x of [...flatten(Object.values(incs).flat() as any[]), ...subs])
    if (x?.Nm === 1 || x?.Nm === 2) note(x, (int(x.IT) === OWN_GOAL ? 2 - x.Nm : x.Nm - 1) as 0 | 1);
  const resolve = (p: any, s: 0 | 1): string | undefined => {
    if (p?.Aid) return pid(p.Aid);
    const ln = norm(p?.Ln);
    if (!ln) return undefined;
    const fn = norm(p?.Fn),
      sn = norm(p?.Snm);
    const hits = known[s].filter((k) => k.ln === ln && (!fn || !k.fn || k.fn[0] === fn[0] || k.sn === fn || (sn && (k.fn === sn || k.sn === sn))));
    return hits.length === 1 ? hits[0].id : undefined;
  };
  const add = (id: string | undefined, s: 0 | 1, name: string) => {
    if (!id) return;
    played.add(id);
    side[id] = s;
    if (name && !names[id]) names[id] = name;
  };
  starters.forEach((list, s) => list.forEach((p: any) => add(resolve(p, s as 0 | 1), s as 0 | 1, fullName(p))));
  const pos: Record<string, 1 | 2 | 3 | 4> = {};
  const POS: Record<string, 1 | 2 | 3 | 4> = { goalkeeper: 1, defender: 2, midfielder: 3, forward: 4 };
  teams.forEach((t, s) => {
    for (const p of t.Ps ?? []) {
      const k = POS[String(p?.Pon ?? '').toLowerCase()];
      const id = k ? resolve(p, s as 0 | 1) : undefined;
      if (id && k) pos[id] = k;
    }
  });
  for (const x of subs) if (x?.ID && (x.Nm === 1 || x.Nm === 2)) add(pid(x.ID), (x.Nm - 1) as 0 | 1, fullName(x));

  const goals: Record<string, number> = {};
  const booked = new Set<string>();
  const cards = { home: 0, away: 0 };
  const timeline: TimelineEvent[] = [];
  let hg = 0,
    ag = 0,
    first: string | null | undefined = null,
    firstSeen = false;
  const counted = new Set<string>(); // running scores of the goals that count, "1-0"
  for (const x of regular) {
    const it = int(x?.IT),
      s = x?.Nm === 1 ? 0 : x?.Nm === 2 ? 1 : -1;
    if (s < 0) continue;
    if (it === GOAL || it === PEN_GOAL || it === OWN_GOAL) {
      // the scoring team: from the running score after the goal when given (an entry that does
      // not change it was corrected or repeated, and is left out), else from the entry's team
      // (an own goal is listed under the team it counts for)
      let to: 0 | 1 = s as 0 | 1;
      const sc = Array.isArray(x.Sc) ? x.Sc.map(int) : null;
      if (sc && sc[0] !== undefined && sc[1] !== undefined) {
        if (sc[0] === hg + 1 && sc[1] === ag) to = 0;
        else if (sc[0] === hg && sc[1] === ag + 1) to = 1;
        else continue;
      }
      if (to === 0) hg++;
      else ag++;
      counted.add(`${hg}-${ag}`);
      timeline.push({ m: minuteOf(x), k: 'g' });
      if (it === OWN_GOAL) {
        if (x.ID) add(pid(x.ID), (1 - to) as 0 | 1, fullName(x));
        continue;
      }
      const id = x.ID ? pid(x.ID) : undefined;
      if (!firstSeen) {
        firstSeen = true;
        first = id; // undefined: the first goal has no scorer name
      }
      if (id) {
        goals[id] = (goals[id] ?? 0) + 1;
        add(id, to, fullName(x)); // a scorer took part, whatever the line-up says
      }
    } else if (it !== undefined && CARDS.has(it)) {
      if (s === 0) cards.home++;
      else cards.away++;
      if (x.ID) booked.add(pid(x.ID));
      if (it === SECOND_YELLOW || it === RED) timeline.push({ m: minuteOf(x), k: 'r' });
    }
  }
  // assists: listed with their goal (the same running score); an assist to a goal left out above
  // (corrected or repeated) does not count
  const assists: Record<string, number> = {};
  for (const x of regular) {
    if (int(x?.IT) !== ASSIST || !x.ID || (x.Nm !== 1 && x.Nm !== 2)) continue;
    const sc = Array.isArray(x.Sc) ? x.Sc.map(int) : null;
    // one assist per goal (a goal listed twice brings its assist twice)
    if (sc && !counted.delete(`${sc[0]}-${sc[1]}`)) continue;
    const id = pid(x.ID);
    assists[id] = (assists[id] ?? 0) + 1;
    add(id, (x.Nm - 1) as 0 | 1, fullName(x));
  }
  const shots = parseLsShots(statJson);
  const stat: any[] = Array.isArray(statJson?.Stat) ? statJson.Stat : [];
  const sh = stat.find((x) => x?.Tnb === 1),
    sa = stat.find((x) => x?.Tnb === 2);
  const ch = int(sh?.Cos),
    ca = int(sa?.Cos);
  return {
    score: { home: hg, away: ag },
    ...(ch !== undefined && ca !== undefined ? { corners: { home: ch, away: ca } } : {}),
    cards,
    goals,
    first,
    played: [...played],
    booked: [...booked],
    assists,
    ...(shots ? { shots } : {}),
    pos,
    side,
    names,
    timeline,
  };
}
