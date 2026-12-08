import { Star } from 'lucide-react';
import { isPropKey } from '../../core/props';
import { useEffect, useMemo, useState } from 'react';
import { priceBuilder, builderSupports } from '../../core/builder';
import { LEAGUE } from '../../core/leagues';
import { fmtLine, parseKey, sortKeyValue } from '../../core/markets';
import { bttsProb, overProb, scoreMatrix, topScores } from '../../core/model';
import type { Fixture, Selection } from '../../core/types';
import type { H2HRow, StandingRow } from '../../data/demo/generator';
import { h2hFor, standingsFor } from '../../data/sync';
import { selLabel, useI18n } from '../../i18n';
import { useSettings } from '../../state/settings';
import { useSlip } from '../../state/slip';
import { Badge, Button, Segmented, Toggle, cx } from '../kit';
import { OddsButton } from './OddsButton';

export function MatchDetail({ fx, now }: { fx: Fixture; now: number }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'markets' | 'analysis'>('markets');
  return (
    <div className="border-t border-line bg-bg/40 px-3 pt-3 pb-4 sm:px-4">
      <div className="mb-3 flex flex-wrap gap-2">
        <FavButton team={fx.home.name} />
        <FavButton team={fx.away.name} />
      </div>
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'markets', label: t('detail.markets') },
          { value: 'analysis', label: t('detail.analysis') },
        ]}
        className="mb-4 w-full sm:w-auto"
      />
      {tab === 'markets' ? <Markets fx={fx} /> : <Analysis fx={fx} now={now} />}
    </div>
  );
}

export function FavButton({ team }: { team: string }) {
  const { t } = useI18n();
  const on = useSettings((s) => s.favs.includes(team));
  const toggle = useSettings((s) => s.toggleFav);
  return (
    <button
      onClick={() => toggle(team)}
      aria-pressed={on}
      className={cx(
        'inline-flex h-9 max-w-full items-center gap-1.5 rounded-full border px-3 text-sm font-medium',
        on ? 'border-warn/50 bg-warn/10 text-ink' : 'border-line text-muted hover:text-ink',
      )}
      title={on ? t('fav.remove') : t('fav.add')}
    >
      <Star size={15} className={on ? 'fill-warn text-warn' : ''} />
      <span className="truncate">{team}</span>
    </button>
  );
}

function Markets({ fx }: { fx: Fixture }) {
  const { t, f, lang } = useI18n();
  const builderOn = useSlip((s) => s.builderOn.includes(fx.id)) && !fx.live;
  const toggleBuilder = useSlip((s) => s.toggleBuilder);
  const item = useSlip((s) => s.items.find((i) => i.fixtureId === fx.id));
  const by = (prefix: string) => fx.selections.filter((s) => s.key.startsWith(prefix)).sort((a, b) => sortKeyValue(a.key) - sortKeyValue(b.key));
  const get = (k: string) => fx.selections.find((s) => s.key === k);
  const label = (s: Selection) => selLabel(t, s.key, fx.home.name, fx.away.name, lang);

  const ou = by('OU:');
  // only lines with both sides priced (a near-certain side, like over 0.5, has no price)
  const ouLines = [...new Set(ou.map((s) => parseKey(s.key).line!))].filter((l) => get(`OU:${l}:O`) && get(`OU:${l}:U`)).sort((a, b) => a - b);
  const ah = by('AH:H:');
  const builderPrice = item && item.keys.length > 1 ? priceBuilder(item.keys, fx) : null;
  const dis = (k: string) => builderOn && !builderSupports(k);
  // markets in tabs, so the page stays short
  const has = (re: RegExp) => fx.selections.some((s) => re.test(s.key));
  const cats = (
    [
      ['popular', /^(1X2|DC|DNB|BTTS|OU):/],
      ['goals', /^(OU|TT|EG|OE|CLS|WTN):/],
      ['handicap', /^(AH|WM):/],
      ['combos', /^(RB|RT|CS):/],
      ['players', /^(SC|PC):/],
      ['PS', /^PS:/],
      ['specials', /^(COR|CRD):/],
    ] as const
  ).filter(([, re]) => has(re));
  const [catPick, setCat] = useState<string>('popular');
  const cat = cats.some(([c]) => c === catPick) ? catPick : (cats[0]?.[0] ?? 'popular');
  const on = (c: string) => cat === c;
  // short labels for the combined markets: "1 & Yes", "X & Over 2.5"
  const comboLabel = (k: string) => {
    const [m, r, x] = k.split(':');
    const res = r === 'H' ? '1' : r === 'D' ? 'X' : '2';
    const second = m === 'RB' ? (x === 'Y' ? t('sel.yes') : t('sel.no')) : `${x === 'O' ? t('sel.over') : t('sel.under')} 2.5`;
    return `${res} & ${second}`;
  };
  const simple = (title: string, keys: string[], cols: 2 | 3 = 2, lbl?: (k: string) => string) => {
    const sels = keys.map((k) => get(k)).filter((x): x is Selection => !!x);
    if (!sels.length) return null;
    return (
      <MarketBlock title={title}>
        <div className={cx('grid gap-2', cols === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
          {sels.map((sel) => (
            <OddsButton key={sel.key} fx={fx} sel={sel} label={lbl ? lbl(sel.key) : label(sel)} disabled={dis(sel.key)} compact />
          ))}
        </div>
      </MarketBlock>
    );
  };

  return (
    <div className="space-y-5">
      {fx.live ? (
        <p className="rounded-xl border border-win/30 bg-win/8 px-3 py-2.5 text-xs text-muted">{t('live.note')}</p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-panel2 px-3 py-2.5">
          <Toggle checked={builderOn} onChange={(v) => toggleBuilder(fx.id, v)} label={t('detail.builder')} />
          {builderPrice?.ok && (
            <span className="text-sm text-muted">
              {t('detail.builderOdds')} <span className="display num ml-1 text-base font-semibold text-chalk">{f.odds(builderPrice.odds)}</span>
            </span>
          )}
          {builderOn && <p className="w-full text-xs text-muted">{t('detail.builderHint')}</p>}
        </div>
      )}

      {cats.length > 1 && (
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="tablist">
          {cats.map(([c]) => (
            <button
              key={c}
              role="tab"
              aria-selected={on(c)}
              onClick={() => setCat(c)}
              className={cx(
                'h-8 shrink-0 rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors',
                on(c) ? 'border-chalk bg-chalk text-chalk-ink' : 'border-line text-muted hover:text-ink',
              )}
            >
              {t(`market.${c}` as any)}
            </button>
          ))}
        </div>
      )}

      {on('popular') && (
      <MarketBlock title={t('market.1X2')}>
        <div className="grid grid-cols-3 gap-2">
          {(['H', 'D', 'A'] as const).map((s) => {
            const sel = get(`1X2:${s}`);
            return <OddsButton key={s} fx={fx} sel={sel} label={sel ? label(sel) : s} />;
          })}
        </div>
      </MarketBlock>
      )}
      {on('popular') && simple(t('market.DNB'), ['DNB:H', 'DNB:A'], 2, (k) => (k.endsWith('H') ? fx.home.name : fx.away.name))}

      {(on('popular') || on('goals')) && ouLines.length > 0 && (
        <MarketBlock title={t('market.OU')}>
          <div className="grid grid-cols-2 gap-2">
            {ouLines.map((line) =>
              (['O', 'U'] as const).map((side) => {
                const sel = get(`OU:${line}:${side}`);
                return <OddsButton key={`${line}${side}`} fx={fx} sel={sel} label={sel ? label(sel) : ''} disabled={sel && dis(sel.key)} compact />;
              }),
            )}
          </div>
        </MarketBlock>
      )}

      {on('handicap') && ah.length > 0 && (
        <MarketBlock title={t('market.AH')}>
          <div className="grid grid-cols-2 gap-2">
            {ah.map((h) => {
              const line = parseKey(h.key).line!;
              const a = get(`AH:A:${fmtLine(-line)}`);
              return [
                <OddsButton key={h.key} fx={fx} sel={h} label={label(h)} disabled={dis(h.key)} compact />,
                <OddsButton key={h.key + 'a'} fx={fx} sel={a} label={a ? label(a) : ''} disabled={a && dis(a.key)} compact />,
              ];
            })}
          </div>
        </MarketBlock>
      )}

      {on('popular') && get('BTTS:Y') && (
        <MarketBlock title={t('market.BTTS')}>
          <div className="grid grid-cols-2 gap-2">
            <OddsButton fx={fx} sel={get('BTTS:Y')} label={t('sel.yes')} />
            <OddsButton fx={fx} sel={get('BTTS:N')} label={t('sel.no')} />
          </div>
        </MarketBlock>
      )}

      {on('popular') && get('DC:1X') && (
        <MarketBlock title={t('market.DC')}>
          <div className="grid grid-cols-3 gap-2">
            {(['1X', '12', 'X2'] as const).map((s) => {
              const sel = get(`DC:${s}`);
              return <OddsButton key={s} fx={fx} sel={sel} label={s} disabled={sel && dis(sel.key)} compact />;
            })}
          </div>
          <p className="mt-1.5 truncate text-[11px] text-faint">{t('detail.dcLegend', { home: fx.home.name, away: fx.away.name })}</p>
        </MarketBlock>
      )}

      {on('goals') && by('TT:').length > 0 && (
        <MarketBlock title={t('market.TT')}>
          <div className="space-y-3">
            {(['H', 'A'] as const).map((team) => {
              const lines = [...new Set(by(`TT:${team}:`).map((s) => parseKey(s.key).line!))].sort((a, b) => a - b);
              if (!lines.length) return null;
              return (
                <div key={team}>
                  <div className="mb-1 truncate text-[11px] font-semibold text-faint">{team === 'H' ? fx.home.name : fx.away.name}</div>
                  <div className="grid grid-cols-2 gap-2">
                    {lines.flatMap((line) =>
                      (['O', 'U'] as const).map((side) => {
                        const sel = get(`TT:${team}:${line}:${side}`);
                        const lbl = `${side === 'O' ? t('sel.over') : t('sel.under')} ${line}`;
                        return <OddsButton key={`${line}${side}`} fx={fx} sel={sel} label={lbl} disabled={sel && dis(sel.key)} compact />;
                      }),
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </MarketBlock>
      )}

      {on('goals') && simple(t('market.EG'), ['EG:0', 'EG:1', 'EG:2', 'EG:3', 'EG:4', 'EG:5', 'EG:6'], 3, (k) => (k === 'EG:6' ? '6+' : k.slice(3)))}
      {on('goals') && simple(t('market.OE'), ['OE:O', 'OE:E'], 2, (k) => (k.endsWith('O') ? t('sel.odd') : t('sel.even')))}
      {on('goals') && simple(t('market.CLS'), ['CLS:H', 'CLS:A'], 2, (k) => (k.endsWith('H') ? fx.home.name : fx.away.name))}
      {on('goals') && simple(t('market.WTN'), ['WTN:H', 'WTN:A'], 2, (k) => (k.endsWith('H') ? fx.home.name : fx.away.name))}
      {on('handicap') && simple(t('market.WM'), ['WM:H1', 'WM:H2', 'WM:H3', 'WM:D', 'WM:A1', 'WM:A2', 'WM:A3'], 2)}
      {on('combos') && simple(t('market.RB'), ['RB:H:Y', 'RB:H:N', 'RB:D:Y', 'RB:D:N', 'RB:A:Y', 'RB:A:N'], 2, comboLabel)}
      {on('combos') && simple(t('market.RT'), ['RT:H:O', 'RT:H:U', 'RT:D:O', 'RT:D:U', 'RT:A:O', 'RT:A:U'], 2, comboLabel)}
      {on('combos') && (by('RB:').length > 0 || by('RT:').length > 0) && (
        <p className="-mt-3 truncate text-[11px] text-faint">{t('detail.dcLegend', { home: fx.home.name, away: fx.away.name })}</p>
      )}

      {on('players') && <Scorers fx={fx} dis={dis} />}
      {on('players') && <PlayerCards fx={fx} dis={dis} />}

      {on('PS') && <PlayerTable fx={fx} dis={dis} title={t('market.PA')} cols={[['PS:AST', t('col.assist')], ['PS:GA', t('col.ga')], ['PS:GOA', t('col.goa')]]} />}
      {on('PS') && <PlayerTable fx={fx} dis={dis} title={t('market.SH')} cols={[1, 2, 3].map((n) => [`PS:SH${n}`, t('col.shots', { n })] as [string, string])} />}
      {on('PS') && <PlayerTable fx={fx} dis={dis} title={t('market.ST')} cols={[1, 2].map((n) => [`PS:ST${n}`, t('col.sot', { n })] as [string, string])} />}

      {on('combos') && <CorrectScore fx={fx} dis={dis} />}

      {on('specials') && by('COR:').length > 0 && (
        <MarketBlock title={t('market.corTotal')}>
          <LinePairs fx={fx} prefix="COR" dis={dis} />
          {get('COR:MOST:H') && <h4 className="mt-3 mb-2 text-[11px] font-semibold text-faint">{t('market.corMost')}</h4>}
          {get('COR:MOST:H') && (
            <div className="grid grid-cols-3 gap-2">
              {(['H', 'D', 'A'] as const).map((sd) => {
                const sel = get(`COR:MOST:${sd}`);
                return (
                  <OddsButton key={sd} fx={fx} sel={sel} label={sd === 'H' ? '1' : sd === 'A' ? '2' : 'X'} disabled={sel && dis(sel.key)} compact />
                );
              })}
            </div>
          )}
          {get('COR:MOST:H') && <p className="mt-1.5 truncate text-[11px] text-faint">{t('detail.corLegend', { home: fx.home.name, away: fx.away.name })}</p>}
        </MarketBlock>
      )}

      {on('specials') && by('CRD:').length > 0 && (
        <MarketBlock title={t('market.crdTotal')}>
          <LinePairs fx={fx} prefix="CRD" dis={dis} />
        </MarketBlock>
      )}

      {(on('players') || on('PS') || on('specials')) && fx.selections.some((s) => isPropKey(s.key)) && (
        <p className="text-xs text-muted">{t('detail.propsNote')}</p>
      )}
    </div>
  );
}

/** Over/under pairs for corners or cards. */
function LinePairs({ fx, prefix, dis }: { fx: Fixture; prefix: 'COR' | 'CRD'; dis: (k: string) => boolean }) {
  const { t } = useI18n();
  const lines = [...new Set(fx.selections.filter((s) => s.key.startsWith(prefix + ':') && !s.key.includes('MOST')).map((s) => parseKey(s.key).line!))].sort((a, b) => a - b);
  const get = (k: string) => fx.selections.find((s) => s.key === k);
  return (
    <div className="grid grid-cols-2 gap-2">
      {lines.map((line) =>
        (['O', 'U'] as const).map((side) => {
          const sel = get(`${prefix}:${line}:${side}`);
          const lbl = `${side === 'O' ? t('sel.over') : t('sel.under')} ${line}`;
          return <OddsButton key={`${line}${side}`} fx={fx} sel={sel} label={lbl} disabled={sel && dis(sel.key)} compact />;
        }),
      )}
    </div>
  );
}

/** Player to be booked: one list per team, most likely first. */
function PlayerCards({ fx, dis }: { fx: Fixture; dis: (k: string) => boolean }) {
  const { t } = useI18n();
  const rows = (fx.players ?? []).map((p) => ({ p, sel: fx.selections.find((s) => s.key === `PC:${p.id}`) })).filter((x) => x.sel);
  if (!rows.length) return null;
  const team = (side: 'H' | 'A') => rows.filter((x) => x.p.team === side).sort((a, b) => a.sel!.odds - b.sel!.odds);
  return (
    <MarketBlock title={t('market.PC')}>
      <div className="grid gap-3 sm:grid-cols-2">
        {(['H', 'A'] as const).map((side) =>
          team(side).length ? (
            <div key={side}>
              <div className="mb-1 truncate text-[11px] font-semibold text-faint">{side === 'H' ? fx.home.name : fx.away.name}</div>
              <div className="space-y-1.5">
                {team(side).map(({ p, sel }) => (
                    <div key={p.id} className="grid grid-cols-[minmax(0,1fr)_minmax(56px,72px)] items-center gap-2">
                      <span className="truncate text-sm">{p.name}</span>
                      <OddsButton fx={fx} sel={sel} label={t('sel.pc', { name: p.name })} disabled={sel && dis(sel.key)} bare />
                    </div>
                  ))}
              </div>
            </div>
          ) : null,
        )}
      </div>
      <p className="mt-2 text-[11px] text-faint">{t('detail.pcNote')}</p>
    </MarketBlock>
  );
}

/** Correct score: home wins, draws and away wins in three columns. */
function CorrectScore({ fx, dis }: { fx: Fixture; dis: (k: string) => boolean }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const cs = fx.selections.filter((s) => s.key.startsWith('CS:'));
  if (!cs.length) return null;
  const score = (k: string) => k.slice(3).split('-').map(Number);
  const col = (f: (h: number, a: number) => boolean) =>
    cs
      .filter((s) => {
        const [h, a] = score(s.key);
        return f(h, a);
      })
      .sort((x, y) => x.odds - y.odds);
  const cols = [col((h, a) => h > a), col((h, a) => h === a), col((h, a) => h < a)];
  const n = all ? Math.max(...cols.map((c) => c.length)) : 4;
  return (
    <MarketBlock title={t('market.CS')}>
      <div className="grid grid-cols-3 gap-2">
        {cols.map((c, i) => (
          <div key={i} className="space-y-2">
            {c.slice(0, n).map((s) => (
              <OddsButton key={s.key} fx={fx} sel={s} label={s.key.slice(3).replace('-', '–')} disabled={dis(s.key)} compact />
            ))}
          </div>
        ))}
      </div>
      {cols.some((c) => c.length > 4) && (
        <button onClick={() => setAll(!all)} className="mt-2 text-sm text-muted underline-offset-2 hover:text-ink hover:underline">
          {all ? t('sc.showFewer') : t('cs.showAll')}
        </button>
      )}
    </MarketBlock>
  );
}

/** Goalscorer table: one row per player, columns anytime / first / 2+ / hat-trick. */
function Scorers({ fx, dis }: { fx: Fixture; dis: (k: string) => boolean }) {
  const { t } = useI18n();
  return (
    <PlayerTable
      fx={fx}
      dis={dis}
      title={t('market.SC')}
      keep
      cols={[
        ['SC:ANY', t('sc.any')],
        ['SC:FIRST', t('sc.first')],
        ['SC:2', t('sc.two')],
        ['SC:3', t('sc.three')],
      ]}
    />
  );
}

/**
 * One row per player, a column per selection ("SC:ANY" + ":" + player id). Only columns this match
 * has prices for (e.g. no first goalscorer without goal times). Players in the fixture's order
 * (likeliest scorers first) with `keep`, else by the first column's odds.
 */
function PlayerTable({ fx, dis, title, cols: all, keep }: { fx: Fixture; dis: (k: string) => boolean; title: string; cols: [string, string][]; keep?: boolean }) {
  const get = (k: string) => fx.selections.find((s) => s.key === k);
  const cols = all.filter(([k]) => fx.selections.some((s) => s.key.startsWith(`${k}:`)));
  const players = (fx.players ?? []).filter((p) => cols.some(([k]) => get(`${k}:${p.id}`)));
  if (!players.length || !cols.length) return null;
  const odds = (id: string) => cols.map(([k]) => get(`${k}:${id}`)?.odds).find((x) => x !== undefined) ?? Infinity;
  const team = (side: 'H' | 'A') => {
    const l = players.filter((p) => p.team === side);
    return keep ? l : l.sort((a, b) => odds(a.id) - odds(b.id));
  };
  // phones: the full name on its own line above the odds; wider screens: name and odds in one row
  const grid = cx(
    'grid items-center gap-x-1.5 gap-y-1 sm:gap-2',
    cols.length === 4
      ? 'grid-cols-4 sm:grid-cols-[minmax(0,1fr)_repeat(4,minmax(46px,64px))]'
      : cols.length === 3
        ? 'grid-cols-3 sm:grid-cols-[minmax(0,1fr)_repeat(3,minmax(46px,64px))]'
        : cols.length === 2
          ? 'grid-cols-2 sm:grid-cols-[minmax(0,1fr)_repeat(2,minmax(46px,64px))]'
          : 'grid-cols-[minmax(0,1fr)_minmax(56px,72px)]',
  );
  const one = cols.length === 1;
  return (
    <MarketBlock title={title}>
      <div className="space-y-3">
        {(['H', 'A'] as const).map((side) =>
          team(side).length ? (
            <div key={side}>
              <div className={cx(grid, 'mb-1 text-[11px] font-semibold text-faint')}>
                <span className={cx('truncate', !one && 'col-span-full text-xs text-muted sm:col-span-1 sm:text-[11px] sm:text-faint')}>{side === 'H' ? fx.home.name : fx.away.name}</span>
                {cols.map(([k, l]) => (
                  <span key={k} className="truncate text-center leading-tight">
                    {l}
                  </span>
                ))}
              </div>
              <div className="space-y-2.5 sm:space-y-1.5">
                {team(side).map((p) => (
                  <div key={p.id} className={grid}>
                    <span className={cx('text-sm leading-tight', one ? 'truncate' : 'col-span-full sm:col-span-1 sm:truncate')}>{p.name}</span>
                    {cols.map(([k, l]) => {
                      const sel = get(`${k}:${p.id}`);
                      return <OddsButton key={k} fx={fx} sel={sel} label={`${p.name} – ${l}`} disabled={sel && dis(sel.key)} bare />;
                    })}
                  </div>
                ))}
              </div>
            </div>
          ) : null,
        )}
      </div>
    </MarketBlock>
  );
}

function MarketBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted">{title}</h3>
      {children}
    </div>
  );
}

function Analysis({ fx, now }: { fx: Fixture; now: number }) {
  const { t, f } = useI18n();
  const mode = useSettings((s) => s.mode);
  const settings = useSettings();
  const [table, setTable] = useState<StandingRow[] | null | undefined>(undefined);
  const [h2h, setH2h] = useState<H2HRow[] | null | undefined>(undefined);
  const [h2hBusy, setH2hBusy] = useState(false);

  useEffect(() => {
    let live = true;
    standingsFor(mode, fx.league, now).then((r) => live && setTable(r));
    if (mode === 'demo' || fx.h2h) h2hFor(mode, settings, fx, now).then((r) => live && setH2h(r));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fx.id, mode]);

  const m = useMemo(() => (fx.model ? scoreMatrix(fx.model) : null), [fx.model]);
  const p = { H: fx.selections.find((s) => s.key === '1X2:H')?.fair, D: fx.selections.find((s) => s.key === '1X2:D')?.fair, A: fx.selections.find((s) => s.key === '1X2:A')?.fair };
  const ids = [fx.home.id, fx.away.id, ...(fx.ref?.fdH ? [`fd:${fx.ref.fdH}`, `fd:${fx.ref.fdA}`] : [])];
  const rows = table?.filter((r) => ids.includes(r.teamId) || r.team === fx.home.name || r.team === fx.away.name) ?? [];

  const loadH2h = async () => {
    setH2hBusy(true);
    try {
      setH2h(await h2hFor(mode, settings, fx, now));
    } catch {
      setH2h(null);
    } finally {
      setH2hBusy(false);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="space-y-4">
        {p.H !== undefined && (
          <div>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted">{t('an.probabilities')}</h3>
            <div className="flex h-9 overflow-hidden rounded-lg text-xs font-semibold">
              {[
                { k: 'H', v: p.H!, c: 'bg-chalk text-chalk-ink', l: fx.home.name },
                { k: 'D', v: p.D!, c: 'bg-line2 text-ink', l: t('sel.draw') },
                { k: 'A', v: p.A!, c: 'bg-info text-[#05223a]', l: fx.away.name },
              ].map((x) => (
                <div key={x.k} className={cx('flex items-center justify-center px-1', x.c)} style={{ width: `${x.v * 100}%` }} title={x.l}>
                  <span className="num truncate">{f.pct0(x.v)}</span>
                </div>
              ))}
            </div>
            <div className="mt-1 flex justify-between text-xs text-muted">
              <span className="truncate">{fx.home.name}</span>
              <span>{t('sel.draw')}</span>
              <span className="truncate text-right">{fx.away.name}</span>
            </div>
          </div>
        )}
        {m && fx.model && (
          <div className="grid grid-cols-2 gap-2">
            <Mini label={t('an.xg')} value={`${fx.model.lh.toFixed(2)}–${fx.model.la.toFixed(2)}`} />
            <Mini label={t('an.over25')} value={f.pct0(overProb(m, 2.5))} />
            <Mini label={t('an.btts')} value={f.pct0(bttsProb(m))} />
            <Mini label={t('an.margin')} value={fx.margin !== undefined ? f.pct(fx.margin) : '–'} />
          </div>
        )}
        {m && (
          <div>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted">{t('an.likelyScores')}</h3>
            <div className="flex flex-wrap gap-2">
              {topScores(m, 6).map((s) => (
                <span key={`${s.h}-${s.a}`} className="num rounded-lg border border-line bg-panel2 px-2.5 py-1.5 text-sm">
                  <span className="display font-semibold">
                    {s.h}–{s.a}
                  </span>{' '}
                  <span className="text-muted">{f.pct0(s.p)}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="space-y-4">
        <div>
          <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted">
            {t('an.table')} · {LEAGUE[fx.league].name}
          </h3>
          {table === undefined ? null : !rows.length ? (
            <p className="text-sm text-muted">{t('an.noTable')}</p>
          ) : (
            <table className="num w-full text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  <th className="w-8 py-1 text-left font-medium">{t('an.pos')}</th>
                  <th className="py-1 text-left font-medium" />
                  <th className="w-8 py-1 text-right font-medium">{t('an.played')}</th>
                  <th className="w-10 py-1 text-right font-medium">{t('an.gd')}</th>
                  <th className="w-10 py-1 text-right font-medium">{t('an.pts')}</th>
                  <th className="hidden w-28 py-1 pl-3 text-left font-medium sm:table-cell">{t('an.form')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.teamId} className="border-t border-line">
                    <td className="py-1.5">{r.rank}</td>
                    <td className="truncate py-1.5 font-medium">{r.team}</td>
                    <td className="py-1.5 text-right">{r.played}</td>
                    <td className="py-1.5 text-right">{r.gf - r.ga > 0 ? '+' : ''}{r.gf - r.ga}</td>
                    <td className="py-1.5 text-right font-semibold">{r.pts}</td>
                    <td className="hidden py-1.5 pl-3 sm:table-cell">
                      <Form s={r.form} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div>
          <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted">{t('an.h2h')}</h3>
          {h2h === undefined ? (
            fx.source === 'apifootball' ? (
              <Button size="sm" variant="outline" onClick={loadH2h} disabled={h2hBusy}>
                {t('an.loadH2h')}
              </Button>
            ) : mode === 'live' ? (
              <p className="text-sm text-muted">{t('an.noH2h')}</p>
            ) : null
          ) : !h2h?.length ? (
            <p className="text-sm text-muted">{t('an.noH2h')}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {h2h.map((r, i) => (
                <li key={i} className="num flex items-center justify-between gap-3 border-t border-line py-1.5 first:border-0">
                  <span className="w-24 shrink-0 text-xs text-muted">{f.date(r.date)}</span>
                  <span className="flex-1 truncate text-right">{r.home}</span>
                  <span className="display w-12 text-center font-semibold">
                    {r.hg}–{r.ag}
                  </span>
                  <span className="flex-1 truncate">{r.away}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-panel2 px-3 py-2">
      <div className="truncate text-[11px] text-muted">{label}</div>
      <div className="display num text-base font-semibold">{value}</div>
    </div>
  );
}

export function Form({ s }: { s: string }) {
  return (
    <span className="inline-flex gap-1">
      {s.split('').map((c, i) => (
        <span
          key={i}
          className={cx(
            'flex h-5 w-5 items-center justify-center rounded text-[10px] font-bold',
            c === 'W' ? 'bg-win/20 text-win' : c === 'L' ? 'bg-loss/20 text-loss' : 'bg-line2 text-muted',
          )}
        >
          {c}
        </span>
      ))}
    </span>
  );
}

export { Badge };
