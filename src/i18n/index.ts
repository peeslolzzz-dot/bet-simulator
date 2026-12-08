import { useSettings, type Lang } from '../state/settings';
import { en, type TKey } from './en';
import { fmtLine, parseKey } from '../core/markets';
import type { BetLeg } from '../core/types';

const DICTS = { en } as const;

export type T = (k: TKey, vars?: Record<string, string | number>) => string;

export function makeT(lang: Lang): T {
  const d = DICTS[lang] as Record<string, string>;
  return (k, vars) => {
    let s = d[k] ?? (en as Record<string, string>)[k] ?? k;
    if (vars) for (const [name, v] of Object.entries(vars)) s = s.split(`{${name}}`).join(String(v));
    return s;
  };
}

export function makeFmt(_lang: Lang) {
  const locale = 'en-GB';
  const n0 = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const n2 = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const p1 = new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const p0 = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
  const dayLong = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  const dayShort = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const dateTime = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return {
    locale,
    /** Virtual money: "$10,000" (decimals only when needed). */
    kr: (x: number) => (x < -0.004 ? '−$' : '$') + (Number.isInteger(Math.round(Math.abs(x) * 100) / 100) ? n0.format(Math.abs(x)) : n2.format(Math.abs(x))),
    krSigned: (x: number) => (x > 0.004 ? '+' : x < -0.004 ? '−' : '') + '$' + (Number.isInteger(Math.round(Math.abs(x) * 100) / 100) ? n0.format(Math.abs(x)) : n2.format(Math.abs(x))),
    odds: (x: number) => n2.format(x),
    /** Match minute: 67 → "67'", 45.02 → "45+2'". */
    minute: (m: number) => {
      const base = Math.floor(m + 1e-9),
        extra = Math.round((m - base) * 100);
      return extra ? `${base}+${extra}'` : `${base}'`;
    },
    pct: (x: number) => p1.format(x),
    pct0: (x: number) => p0.format(x),
    pctSigned: (x: number) => (x > 0.0005 ? '+' : '') + p1.format(x),
    num: (x: number) => n0.format(x),
    time: (t: number) => time.format(t),
    dayLong: (t: number) => dayLong.format(t),
    dayShort: (t: number) => dayShort.format(t),
    date: (t: number) => date.format(t),
    dateTime: (t: number) => dateTime.format(t),
  };
}

export type Fmt = ReturnType<typeof makeFmt>;

// one set of formatters per language: building Intl formatters is slow, and hundreds of odds
// buttons each asking for their own made opening a match lag
const cache = new Map<Lang, { lang: Lang; t: T; f: Fmt }>();
export function i18nFor(lang: Lang) {
  let v = cache.get(lang);
  if (!v) cache.set(lang, (v = { lang, t: makeT(lang), f: makeFmt(lang) }));
  return v;
}

export function useI18n() {
  return i18nFor(useSettings((s) => s.lang));
}

/** Human label of one selection, e.g. "Arsenal", "Over 2.5", "Chelsea +0.25", "Haaland to score". */
export function selLabel(t: T, key: string, home: string, away: string, _lang: Lang, player?: string): string {
  const k = parseKey(key);
  const dec = (x: number) => String(x);
  switch (k.market) {
    case '1X2':
      return k.side === 'H' ? home : k.side === 'A' ? away : t('sel.draw');
    case 'OU':
      return `${k.side === 'O' ? t('sel.over') : t('sel.under')} ${dec(k.line!)}`;
    case 'AH':
      return `${k.side === 'H' ? home : away} ${dec(Number(fmtLine(k.line!))) === '0' ? '0' : (k.line! > 0 ? '+' : k.line! < 0 ? '−' : '') + dec(Math.abs(k.line!))}`;
    case 'BTTS':
      return `${t('sel.btts')}: ${k.side === 'Y' ? t('sel.yes') : t('sel.no')}`;
    case 'DC': {
      const part = (c: string) => (c === '1' ? home : c === '2' ? away : t('sel.draw').toLowerCase());
      return `${part(k.side[0])} ${t('sel.or')} ${part(k.side[1])}`;
    }
    case 'CS':
      return `${t('sel.cs')} ${k.side.replace('-', '–')}`;
    case 'TT':
      return `${k.team === 'H' ? home : away} ${k.side === 'O' ? t('sel.over').toLowerCase() : t('sel.under').toLowerCase()} ${dec(k.line!)} ${t('sel.goals')}`;
    case 'DNB':
      return `${k.side === 'H' ? home : away} (${t('market.DNB').toLowerCase()})`;
    case 'WM': {
      if (k.side === 'D') return t('sel.draw');
      const n = Number(k.side.slice(1));
      return `${k.side[0] === 'H' ? home : away} ${t('sel.byGoals', { n: n === 3 ? '3+' : String(n) })}`;
    }
    case 'WTN':
      return `${k.side === 'H' ? home : away} ${t('sel.toNil')}`;
    case 'CLS':
      return `${k.side === 'H' ? home : away}: ${t('market.CLS').toLowerCase()}`;
    case 'OE':
      return `${t('sel.goals').replace(/^./, (c) => c.toUpperCase())}: ${k.side === 'O' ? t('sel.odd') : t('sel.even')}`;
    case 'EG':
      return `${k.side === '6' ? '6+' : k.side} ${t('sel.goals')}`;
    case 'RB':
    case 'RT': {
      const [r, x] = k.side.split(':');
      const who = r === 'H' ? home : r === 'A' ? away : t('sel.draw');
      const second = k.market === 'RB' ? `${t('sel.btts').toLowerCase()}: ${x === 'Y' ? t('sel.yes').toLowerCase() : t('sel.no').toLowerCase()}` : `${x === 'O' ? t('sel.over').toLowerCase() : t('sel.under').toLowerCase()} ${dec(2.5)}`;
      return `${who} & ${second}`;
    }
    case 'SC':
      return t(`sel.sc${k.side}` as any, { name: player ?? '?' });
    case 'PC':
      return t('sel.pc', { name: player ?? '?' });
    case 'PS': {
      const name = player ?? '?';
      if (k.side.startsWith('SH') || k.side.startsWith('ST')) return t(k.side.startsWith('SH') ? 'sel.psSH' : 'sel.psST', { name, n: k.side.slice(2) });
      return t(`sel.ps${k.side}` as any, { name });
    }
    case 'COR':
    case 'CRD': {
      if (k.line === undefined) return `${t('sel.mostCorners')}: ${k.side === 'H' ? home : k.side === 'A' ? away : t('sel.equal')}`;
      const what = k.market === 'COR' ? t('sel.corners') : t('sel.cards');
      return `${what} ${k.side === 'O' ? t('sel.over').toLowerCase() : t('sel.under').toLowerCase()} ${dec(k.line)}`;
    }
  }
}

/** Player name for a goalscorer key, from the fixture. */
export function playerName(fx: { players?: { id: string; name: string }[] } | undefined, key: string): string | undefined {
  if (!key.startsWith('SC:') && !key.startsWith('PS:') && !key.startsWith('PC:')) return undefined;
  const id = parseKey(key).player;
  return fx?.players?.find((p) => p.id === id)?.name;
}

export function legLabel(t: T, leg: BetLeg, lang: Lang): string {
  return leg.sels.map((s) => selLabel(t, s.key, leg.home, leg.away, lang, s.name)).join(' + ');
}
