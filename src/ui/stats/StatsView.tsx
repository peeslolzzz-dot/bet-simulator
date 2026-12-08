import { BarChart3 } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { LEAGUE, LEAGUES } from '../../core/leagues';
import {
  applyFilter,
  bankrollSeries,
  betLeague,
  calibration,
  groupBy,
  legHitRates,
  ODDS_BANDS,
  oddsBand,
  periodSeries,
  predType,
  summarize,
  type GroupRow,
  type PeriodUnit,
} from '../../core/stats';
import type { Bet, LedgerEntry } from '../../core/types';
import { kvGet } from '../../data/db';
import type { FeedInfo } from '../../data/robotFeed';
import { useI18n } from '../../i18n';
import type { TKey } from '../../i18n/en';
import { Card, Empty, Segmented, Select, Stat, cx } from '../kit';

// Chart colours validated for the dark surface (colour-blind safe pairs).
const C_BLUE = '#338ced';
const C_ORANGE = '#e76624';
const C_RED = '#eb6263';
const GRID = '#233128';
const AXIS = '#93a59a';

type Period = '7' | '30' | '90' | '365' | 'all';

const tipStyle = {
  contentStyle: { background: '#17201b', border: '1px solid #2e3f34', borderRadius: 10, fontSize: 13, color: '#e8f0ea' },
  labelStyle: { color: '#93a59a', marginBottom: 4 },
  itemStyle: { color: '#e8f0ea', padding: 0 },
  cursor: { stroke: '#2e3f34' },
};

export function StatsView({ bets, ledger, now }: { bets: Bet[]; ledger: LedgerEntry[]; now: number }) {
  const { t, f } = useI18n();
  const [period, setPeriod] = useState<Period>('all');
  const [league, setLeague] = useState('all');
  const [type, setType] = useState('all');
  const [unit, setUnit] = useState<PeriodUnit>('day');
  const [curve, setCurve] = useState<'balance' | 'pl'>('balance');

  const from = period === 'all' ? undefined : now - Number(period) * 86_400_000;
  const filtered = useMemo(
    () => applyFilter(bets, { from, league: league as any, category: ['single', 'acca', 'builder'].includes(type) ? (type as any) : 'all', market: ['1X2', 'OU', 'AH', 'BTTS', 'DC', 'CS', 'TT', 'DNB', 'WM', 'WTN', 'CLS', 'OE', 'EG', 'RB', 'RT', 'SC', 'PS', 'PC', 'COR', 'CRD'].includes(type) ? (type as any) : 'all' }),
    [bets, from, league, type],
  );
  const s = useMemo(() => summarize(filtered), [filtered]);
  const series = useMemo(() => {
    const all = bankrollSeries(ledger, bets);
    return from ? all.filter((p) => p.ts >= from) : all;
  }, [ledger, bets, from]);
  const per = useMemo(() => periodSeries(filtered, unit), [filtered, unit]);
  const byLeague = useMemo(() => groupBy(filtered, (b) => betLeague(b)), [filtered]);
  const byType = useMemo(() => groupBy(filtered, (b) => predType(b)), [filtered]);
  const byOdds = useMemo(() => {
    const g = groupBy(filtered, (b) => oddsBand(b.odds));
    return ODDS_BANDS.map((k) => g.find((r) => r.key === k)).filter((r): r is GroupRow => !!r);
  }, [filtered]);
  const legs = useMemo(() => legHitRates(filtered), [filtered]);
  const calM = useMemo(() => calibration(filtered, 'market'), [filtered]);
  const calU = useMemo(() => calibration(filtered, 'user'), [filtered]);

  const typeLabel = (k: string) => (k === 'acca' ? t('market.acca') : k === 'builder' ? t('market.builder') : t(`market.${k}` as TKey));
  const leagueLabel = (k: string) => (k === 'mixed' ? t('stats.mixed') : LEAGUE[k as keyof typeof LEAGUE]?.name ?? k);

  const filters = (
    <div className="flex flex-wrap items-center gap-2">
      <Segmented
        value={period}
        onChange={setPeriod}
        options={[
          { value: '7', label: t('stats.p7') },
          { value: '30', label: t('stats.p30') },
          { value: '90', label: t('stats.p90') },
          { value: '365', label: t('stats.p365') },
          { value: 'all', label: t('stats.pAll') },
        ]}
        className="scroll-x max-w-full"
      />
      <Select label={t('common.league')} value={league} onChange={setLeague} options={[{ value: 'all', label: t('common.allLeagues') }, ...LEAGUES.map((l) => ({ value: l.code, label: l.name }))]} />
      <Select
        label={t('common.type')}
        value={type}
        onChange={setType}
        options={[
          { value: 'all', label: t('common.allTypes') },
          { value: 'single', label: t('market.single') },
          { value: 'acca', label: t('market.acca') },
          { value: 'builder', label: t('market.builder') },
          { value: '1X2', label: t('market.1X2') },
          { value: 'OU', label: t('market.OU') },
          { value: 'AH', label: t('market.AH') },
          { value: 'BTTS', label: t('market.BTTS') },
          { value: 'DC', label: t('market.DC') },
          { value: 'TT', label: t('market.TT') },
          { value: 'CS', label: t('market.CS') },
          ...(['DNB', 'WM', 'WTN', 'CLS', 'OE', 'EG', 'RB', 'RT'] as const).map((m) => ({ value: m, label: t(`market.${m}`) })),
          { value: 'SC', label: t('market.SC') },
          { value: 'PS', label: t('market.PS') },
          { value: 'PC', label: t('market.PC') },
          { value: 'COR', label: t('market.COR') },
          { value: 'CRD', label: t('market.CRD') },
        ]}
      />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="display text-[28px] leading-tight font-semibold sm:text-[32px]">{t('stats.title')}</h1>
          <p className="mt-0.5 text-sm text-muted">{t('stats.settled', { n: s.settled })}</p>
        </div>
      </div>
      {filters}

      {!s.settled ? (
        <Empty icon={<BarChart3 className="text-faint" />}>{t('stats.empty')}</Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
            <Stat label={t('stats.netPl')} value={f.krSigned(s.pl)} tone={s.pl > 0 ? 'win' : s.pl < 0 ? 'loss' : null} sub={`${t('stats.staked')} ${f.kr(s.staked)}`} />
            <Stat label={t('stats.roi')} value={f.pctSigned(s.roi)} tone={s.roi > 0 ? 'win' : s.roi < 0 ? 'loss' : null} sub={t('stats.settled', { n: s.settled })} />
            <Stat label={t('common.winRate')} value={f.pct(s.winRate)} sub={`${t('stats.winLoss')}: ${s.won} / ${s.lost}${s.void ? ` · ${t('history.void')} ${s.void}` : ''}`} />
            <Stat label={t('stats.avgOdds')} value={s.avgOdds ? f.odds(s.avgOdds) : '–'} sub={`${t('common.stake')} ⌀ ${f.kr(Math.round(s.avgStake))}`} />
            <Stat label={t('stats.maxDD')} value={f.kr(Math.round(s.maxDD))} sub={f.pct(s.maxDDPct)} />
            <Stat label={t('stats.expected')} value={f.krSigned(Math.round(s.expectedPl))} sub={`${t('stats.diff')}: ${f.krSigned(Math.round(s.pl - s.expectedPl))}`} />
            <Stat label={t('stats.longestWin')} value={String(s.longestWin)} sub={`${t('stats.biggestWin')} ${f.krSigned(s.biggestWin)}`} />
            <Stat label={t('stats.longestLoss')} value={String(s.longestLoss)} sub={`${t('stats.biggestLoss')} ${f.krSigned(s.biggestLoss)}`} />
          </div>

          <Card
            title={t('stats.bankroll')}
            action={
              <Segmented
                value={curve}
                onChange={setCurve}
                options={[
                  { value: 'balance', label: t('stats.balanceLine') },
                  { value: 'pl', label: t('stats.plLine') },
                ]}
              />
            }
          >
            <div className="h-64 sm:h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <defs>
                    <linearGradient id="gBal" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={C_BLUE} stopOpacity={0.28} />
                      <stop offset="100%" stopColor={C_BLUE} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke={GRID} />
                  <XAxis dataKey="ts" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={(v) => f.date(v)} stroke={AXIS} tickLine={false} axisLine={false} minTickGap={40} />
                  <YAxis width={64} tickFormatter={(v) => f.num(v)} stroke={AXIS} tickLine={false} axisLine={false} domain={curve === 'pl' ? [(mn: number) => Math.min(0, Math.floor(mn)), (mx: number) => Math.max(0, Math.ceil(mx))] : [(mn: number) => Math.floor(mn * 0.98), (mx: number) => Math.ceil(mx * 1.02)]} allowDecimals={false} />
                  {curve === 'pl' && <ReferenceLine y={0} stroke="#66786d" />}
                  <Tooltip {...tipStyle} labelFormatter={(v) => f.dateTime(Number(v))} formatter={(v: any) => [curve === 'pl' ? f.krSigned(Number(v)) : f.kr(Number(v)), curve === 'pl' ? t('stats.plLine') : t('stats.balanceLine')]} />
                  <Area type="stepAfter" baseValue="dataMin" dataKey={curve} stroke={C_BLUE} strokeWidth={2} fill="url(#gBal)" dot={false} activeDot={{ r: 4, stroke: '#111814', strokeWidth: 2 }} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 text-xs text-muted">{t('stats.allowanceNote')}</p>
          </Card>

          <Card
            title={t('stats.overTime')}
            action={
              <Segmented
                value={unit}
                onChange={setUnit}
                options={[
                  { value: 'day', label: t('stats.day') },
                  { value: 'week', label: t('stats.week') },
                  { value: 'month', label: t('stats.month') },
                ]}
              />
            }
          >
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={per.slice(-40)} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} stroke={GRID} />
                  <XAxis dataKey="key" stroke={AXIS} tickLine={false} axisLine={false} minTickGap={24} tickFormatter={(k: string) => (unit === 'day' ? k.slice(5) : k)} />
                  <YAxis width={64} tickFormatter={(v) => f.num(v)} stroke={AXIS} tickLine={false} axisLine={false} domain={[(mn: number) => Math.min(0, mn), (mx: number) => Math.max(0, mx)]} />
                  <ReferenceLine y={0} stroke="#66786d" />
                  <Tooltip
                    {...tipStyle}
                    cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                    formatter={(v: any, _n: any, item: any) => [`${f.krSigned(Number(v))} · ${t('common.roi')} ${f.pctSigned(item.payload.roi)} · ${item.payload.count} ${t('common.count').toLowerCase()}`, t('common.pl')]}
                  />
                  <Bar dataKey="pl" radius={[4, 4, 4, 4]} maxBarSize={28} isAnimationActive={false}>
                    {per.slice(-40).map((r) => (
                      <Cell key={r.key} fill={r.pl >= 0 ? C_BLUE : C_RED} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <PeriodTable rows={per.slice().reverse().slice(0, 12)} />
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={t('stats.byLeague')}>
              <GroupTable rows={byLeague} label={leagueLabel} />
            </Card>
            <Card title={t('stats.byType')}>
              <GroupTable rows={byType} label={typeLabel} />
            </Card>
            <Card title={t('stats.byOdds')}>
              <GroupTable rows={byOdds} label={(k) => k} />
            </Card>
            <Card title={t('stats.legs')}>
              <table className="num w-full text-sm">
                <thead className="text-xs text-muted">
                  <tr>
                    <th className="py-1 text-left font-medium">{t('common.type')}</th>
                    <th className="py-1 text-right font-medium">n</th>
                    <th className="py-1 text-right font-medium">{t('common.avgOdds')}</th>
                    <th className="w-2/5 py-1 pl-3 text-left font-medium">{t('stats.hitRate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {legs.map((r) => (
                    <tr key={r.key} className="border-t border-line">
                      <td className="py-2">{typeLabel(r.key)}</td>
                      <td className="py-2 text-right">{r.n}</td>
                      <td className="py-2 text-right">{f.odds(r.avgOdds)}</td>
                      <td className="py-2 pl-3">
                        <MeterBar value={r.rate} label={f.pct(r.rate)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>

          <Card title={t('stats.calibration')}>
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
                    <CartesianGrid stroke={GRID} />
                    <XAxis type="number" dataKey="predicted" domain={[0, 1]} ticks={[0, 0.2, 0.4, 0.6, 0.8, 1]} tickFormatter={(v) => f.pct0(v)} stroke={AXIS} tickLine={false} axisLine={false} name={t('stats.predicted')} />
                    <YAxis type="number" dataKey="actual" domain={[0, 1]} ticks={[0, 0.2, 0.4, 0.6, 0.8, 1]} tickFormatter={(v) => f.pct0(v)} stroke={AXIS} tickLine={false} axisLine={false} width={48} name={t('stats.hitRate')} />
                    <Line data={[{ predicted: 0, actual: 0 }, { predicted: 1, actual: 1 }]} dataKey="actual" stroke="#66786d" strokeDasharray="4 4" dot={false} activeDot={false} isAnimationActive={false} legendType="none" tooltipType="none" />
                    <Tooltip
                      {...tipStyle}
                      cursor={{ strokeDasharray: '3 3', stroke: '#2e3f34' }}
                      content={({ active, payload }) => {
                        const p: any = active && payload?.find((x: any) => x.payload?.n)?.payload;
                        if (!p) return null;
                        return (
                          <div className="rounded-lg border border-line2 bg-panel2 px-3 py-2 text-xs">
                            <div className="font-semibold">{p.series}</div>
                            <div className="num text-muted">
                              {t('stats.predicted')}: <span className="text-ink">{f.pct(p.predicted)}</span>
                            </div>
                            <div className="num text-muted">
                              {t('stats.hitRate')}: <span className="text-ink">{f.pct(p.actual)}</span> · n={p.n}
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 13, color: '#93a59a' }} />
                    <Scatter name={t('stats.market')} data={calM.buckets.filter((b) => b.n).map((b) => ({ ...b, series: t('stats.market') }))} fill={C_BLUE} stroke="#111814" strokeWidth={2} isAnimationActive={false} />
                    {calU.n > 0 && <Scatter name={t('stats.you')} data={calU.buckets.filter((b) => b.n).map((b) => ({ ...b, series: t('stats.you') }))} fill={C_ORANGE} stroke="#111814" strokeWidth={2} shape="diamond" isAnimationActive={false} />}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-3 text-sm">
                <p className="text-xs text-muted">{t('stats.calibrationHint')}</p>
                <KV label={`${t('stats.brier')} · ${t('stats.market')}`} value={calM.brier !== null ? calM.brier.toFixed(3) : '–'} sub={`n=${calM.n}`} />
                <KV label={`${t('stats.brier')} · ${t('stats.you')}`} value={calU.brier !== null ? calU.brier.toFixed(3) : '–'} sub={`n=${calU.n}`} />
                <KV label={t('stats.expected')} value={f.krSigned(Math.round(s.expectedPl))} />
                <KV label={t('stats.actual')} value={f.krSigned(Math.round(s.pl))} sub={`${t('stats.diff')} ${f.krSigned(Math.round(s.pl - s.expectedPl))}`} />
                <p className="text-xs text-faint">{t('stats.diffHint')}</p>
                <KV label={t('stats.clv')} value={s.clv !== null ? f.pctSigned(s.clv) : '–'} sub={s.clvN ? `n=${s.clvN}` : undefined} />
                <p className="text-xs text-faint">{t('stats.clvHint')}</p>
              </div>
            </div>
            <CalTable market={calM.buckets} user={calU.buckets} />
          </Card>
        </>
      )}
      <OddsAccuracy />
    </div>
  );
}

/** How the robot's odds did on finished matches (published with the match data). */
function OddsAccuracy() {
  const { t, f } = useI18n();
  const info = useLiveQuery(() => kvGet<FeedInfo>('robot:info'), []);
  const a = info?.status?.accuracy;
  if (!a) return null;
  return (
    <Card title={t('acc.title')}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
          <Stat label={t('acc.matches')} value={String(a.n)} sub={t('acc.days', { n: a.days })} />
          <Stat label={t('acc.favWon')} value={f.pct0(a.won / a.n)} sub={t('acc.oddsSaid', { p: f.pct0(a.expected / a.n) })} />
          <Stat label={t('acc.draws')} value={f.pct0(a.draws / a.n)} sub={t('acc.oddsSaid', { p: f.pct0(a.drawsExpected / a.n) })} />
        </div>
        <p className="text-xs text-muted">{t('acc.hint')}</p>
      </div>
    </Card>
  );
}

function KV({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line pb-2">
      <span className="text-muted">{label}</span>
      <span className="text-right">
        <span className="display num font-semibold">{value}</span>
        {sub && <span className="num ml-1.5 text-xs text-faint">{sub}</span>}
      </span>
    </div>
  );
}

function MeterBar({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: C_BLUE }} />
      </div>
      <span className="num w-12 shrink-0 text-right text-xs">{label}</span>
    </div>
  );
}

function GroupTable({ rows, label }: { rows: GroupRow[]; label: (k: string) => string }) {
  const { t, f } = useI18n();
  if (!rows.length) return <p className="text-sm text-muted">{t('stats.notEnough')}</p>;
  const maxAbs = Math.max(...rows.map((r) => Math.abs(r.roi)), 0.01);
  return (
    <div className="scroll-x">
      <table className="num w-full min-w-[420px] text-sm [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
        <thead className="text-xs text-muted">
          <tr>
            <th className="py-1 text-left font-medium" />
            <th className="py-1 text-right font-medium">n</th>
            <th className="py-1 text-right font-medium">{t('common.winRate')}</th>
            <th className="py-1 text-right font-medium">{t('common.pl')}</th>
            <th className="w-1/3 py-1 pl-3 text-left font-medium">{t('common.roi')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-line">
              <td className="py-2 pr-2 font-medium">
                {r.key in LEAGUE && <span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: LEAGUE[r.key as keyof typeof LEAGUE].color }} />}
                {label(r.key)}
              </td>
              <td className="py-2 text-right">{r.count}</td>
              <td className="py-2 text-right">{f.pct0(r.winRate)}</td>
              <td className={cx('py-2 text-right', r.pl > 0 ? 'text-win' : r.pl < 0 ? 'text-loss' : '')}>{f.krSigned(Math.round(r.pl))}</td>
              <td className="py-2 pl-3">
                <div className="flex items-center gap-2">
                  <div className="relative h-2 min-w-12 flex-1 rounded-full bg-line">
                    <div className="absolute top-0 left-1/2 h-full w-px bg-faint" />
                    <div
                      className="absolute top-0 h-full rounded-full"
                      style={{
                        background: r.roi >= 0 ? C_BLUE : C_RED,
                        left: r.roi >= 0 ? '50%' : `${50 - (Math.abs(r.roi) / maxAbs) * 50}%`,
                        width: `${(Math.abs(r.roi) / maxAbs) * 50}%`,
                      }}
                    />
                  </div>
                  <span className="w-16 shrink-0 text-right text-xs">{f.pctSigned(r.roi)}</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PeriodTable({ rows }: { rows: { key: string; count: number; staked: number; pl: number; roi: number }[] }) {
  const { t, f } = useI18n();
  if (!rows.length) return null;
  return (
    <details className="mt-3">
      <summary className="cursor-pointer text-sm text-muted hover:text-ink">{t('stats.showTable')}</summary>
      <div className="scroll-x mt-2">
        <table className="num w-full min-w-[380px] text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="py-1 text-left font-medium" />
              <th className="py-1 text-right font-medium">n</th>
              <th className="py-1 text-right font-medium">{t('common.staked')}</th>
              <th className="py-1 text-right font-medium">{t('common.pl')}</th>
              <th className="py-1 text-right font-medium">{t('common.roi')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-line">
                <td className="py-1.5">{r.key}</td>
                <td className="py-1.5 text-right">{r.count}</td>
                <td className="py-1.5 text-right">{f.kr(Math.round(r.staked))}</td>
                <td className={cx('py-1.5 text-right', r.pl > 0 ? 'text-win' : r.pl < 0 ? 'text-loss' : '')}>{f.krSigned(Math.round(r.pl))}</td>
                <td className="py-1.5 text-right">{f.pctSigned(r.roi)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function CalTable({ market, user }: { market: { lo: number; hi: number; n: number; predicted: number; actual: number }[]; user: { n: number; actual: number }[] }) {
  const { t, f } = useI18n();
  const rows = market.map((m, i) => ({ m, u: user[i] })).filter((r) => r.m.n || r.u.n);
  if (!rows.length) return null;
  return (
    <details className="mt-3">
      <summary className="cursor-pointer text-sm text-muted hover:text-ink">{t('stats.showTable')}</summary>
      <div className="scroll-x mt-2">
        <table className="num w-full min-w-[380px] text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="py-1 text-left font-medium">{t('stats.predicted')}</th>
              <th className="py-1 text-right font-medium">n · {t('stats.market')}</th>
              <th className="py-1 text-right font-medium">{t('stats.hitRate')}</th>
              <th className="py-1 text-right font-medium">n · {t('stats.you')}</th>
              <th className="py-1 text-right font-medium">{t('stats.hitRate')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ m, u }) => (
              <tr key={m.lo} className="border-t border-line">
                <td className="py-1.5">
                  {f.pct0(m.lo)}–{f.pct0(m.hi)}
                </td>
                <td className="py-1.5 text-right">{m.n}</td>
                <td className="py-1.5 text-right">{m.n ? f.pct0(m.actual) : '–'}</td>
                <td className="py-1.5 text-right">{u.n}</td>
                <td className="py-1.5 text-right">{u.n ? f.pct0(u.actual) : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
