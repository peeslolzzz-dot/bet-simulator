import { ChevronDown, RefreshCw, Search, Star } from 'lucide-react';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { LEAGUE, LEAGUES } from '../../core/leagues';
import { dayKey } from '../../core/time';
import type { Fixture, LeagueCode } from '../../core/types';
import { useI18n } from '../../i18n';
import { useSettings } from '../../state/settings';
import { useSlip } from '../../state/slip';
import { Chip, Empty, Segmented, cx } from '../kit';
import { AdSlot, ADS_ON } from '../AdSlot';
import { DailyChallenge } from './DailyChallenge';
import { MatchDetail } from './MatchDetail';
import { OddsButton } from './OddsButton';

type DayFilter = 'all' | 'today' | 'tomorrow';

export function MatchesView({
  fixtures,
  now,
  onRefresh,
  refreshing,
  status,
}: {
  fixtures: Fixture[];
  now: number;
  onRefresh?: () => void;
  refreshing?: boolean;
  status?: string;
}) {
  const { t, f } = useI18n();
  const enabled = useSettings((s) => s.leagues);
  const mode = useSettings((s) => s.mode);
  const favs = useSettings((s) => s.favs);
  const [league, setLeague] = useState<LeagueCode | 'all' | 'fav'>('all');
  const [day, setDay] = useState<DayFilter>('all');
  const [q, setQ] = useState('');
  // a link from a prediction page (?match=<id>) opens that match
  const [open, setOpen] = useState<string | null>(() => new URLSearchParams(location.search).get('match'));
  const [linked, setLinked] = useState(open);

  const today = dayKey(now);
  const tomorrow = dayKey(now + 86_400_000);
  const isFav = (fx: Fixture) => favs.includes(fx.home.name) || favs.includes(fx.away.name);
  const list = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return fixtures.filter((fx) => {
      if (fx.status !== 'scheduled' && fx.status !== 'live') return false;
      // nothing to predict on: an upcoming match without prices is left out
      if (!fx.live && fx.kickoff > now && !fx.selections.length) return false;
      if (fx.kickoff < now - 3 * 3600_000) return false;
      if (league === 'fav' ? !isFav(fx) : league !== 'all' && fx.league !== league) return false;
      const dk = dayKey(fx.kickoff);
      if (day === 'today' && dk !== today) return false;
      if (day === 'tomorrow' && dk !== tomorrow) return false;
      if (qq && !`${fx.home.name} ${fx.away.name}`.toLowerCase().includes(qq)) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixtures, league, day, q, now, today, tomorrow, favs]);

  useEffect(() => {
    if (!linked || !list.some((fx) => fx.id === linked)) return;
    document.getElementById(`m-${linked}`)?.scrollIntoView({ block: 'start' });
    history.replaceState(null, '', location.pathname + location.hash);
    setLinked(null);
  }, [linked, list]);

  const groups = useMemo(() => {
    const g = new Map<string, Fixture[]>();
    // favourite teams first within each day
    const sorted = [...list].sort((a, b) => Number(isFav(b)) - Number(isFav(a)) || a.kickoff - b.kickoff);
    for (const fx of sorted) {
      const k = dayKey(fx.kickoff);
      if (!g.has(k)) g.set(k, []);
      g.get(k)!.push(fx);
    }
    return [...g.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, favs]);

  const eliteOff = enabled.includes('ELITE') && !fixtures.some((x) => x.league === 'ELITE');
  // a chip only for leagues with matches coming up (national teams and Eliteserien have breaks)
  const playing = useMemo(() => new Set(fixtures.filter((fx) => (fx.status === 'scheduled' || fx.status === 'live') && fx.kickoff > now - 3 * 3600_000).map((fx) => fx.league)), [fixtures, now]);

  const liveNow = list.filter((fx) => fx.live);
  const later = list.filter((fx) => !fx.live);
  const groupsLater = groups.map(([k, fxs]) => [k, fxs.filter((fx) => !fx.live)] as const).filter(([, fxs]) => fxs.length);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h1 className="display text-2xl leading-tight font-semibold sm:text-[28px]">{t('matches.title')}</h1>
        {onRefresh && (
          <button onClick={onRefresh} disabled={refreshing} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:text-ink disabled:opacity-50" aria-label={t('matches.refresh')}>
            <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
          </button>
        )}
      </div>
      {status && <p className="text-sm text-warn">{status}</p>}
      <DailyChallenge now={now} />

      <div className="scroll-x -mx-4 flex gap-2 px-4 sm:mx-0 sm:flex-wrap sm:px-0">
        <Chip active={league === 'all'} onClick={() => setLeague('all')}>
          {t('common.all')}
        </Chip>
        <Chip active={league === 'fav'} onClick={() => setLeague(league === 'fav' ? 'all' : 'fav')}>
          <Star size={13} className={cx('-mt-0.5 mr-1 inline', favs.length > 0 && 'fill-warn text-warn')} />
          {t('fav.mine')}
        </Chip>
        {LEAGUES.filter((l) => enabled.includes(l.code) && (playing.has(l.code) || league === l.code)).map((l) => (
          <Chip key={l.code} active={league === l.code} onClick={() => setLeague(l.code)} color={l.color}>
            {l.name}
          </Chip>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <Segmented
          value={day}
          onChange={setDay}
          options={[
            { value: 'all', label: t('matches.next7') },
            { value: 'today', label: t('common.today') },
            { value: 'tomorrow', label: t('common.tomorrow') },
          ]}
        />
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('common.search')}
            aria-label={t('common.search')}
            className="h-9 w-full rounded-lg border border-line bg-bg pr-3 pl-9 text-base text-ink placeholder:text-faint focus:border-chalk/70 focus:outline-none sm:text-sm"
          />
        </div>
      </div>

      {eliteOff && league === 'ELITE' && <p className="text-sm text-muted">{t('matches.offSeason')}</p>}

      {league === 'fav' && !favs.length ? (
        <Empty>{t('fav.empty')}</Empty>
      ) : !groups.length ? (
        <Empty>{mode === 'live' && !fixtures.length ? t('matches.emptyLive') : t('matches.empty')}</Empty>
      ) : (
        <>
          {liveNow.length > 0 && (
            <section>
              <h2 className="sticky top-14 z-10 -mx-1 mb-2 flex items-center gap-2 bg-bg px-1 py-1.5 text-sm font-semibold text-win lg:top-0">
                <span className="h-2 w-2 animate-pulse rounded-full bg-win" aria-hidden /> {t('matches.liveNow')}
              </h2>
              <div className="overflow-hidden rounded-2xl border border-win/30 bg-panel">
                {liveNow.map((fx, i) => (
                  <FixtureRow key={fx.id} fx={fx} now={now} first={i === 0} open={open === fx.id} onToggle={() => setOpen(open === fx.id ? null : fx.id)} />
                ))}
              </div>
            </section>
          )}
          {groupsLater.map(([k, fxs], gi) => (
            <Fragment key={k}>
            {gi === 1 && ADS_ON && (
              <div className="xl:hidden">
                <AdSlot />
              </div>
            )}
            <section>
              <h2 className="sticky top-14 z-10 -mx-1 mb-2 bg-bg px-1 py-1.5 text-sm font-semibold text-muted first-letter:uppercase lg:top-0">
                {k === today ? t('common.today') : k === tomorrow ? t('common.tomorrow') : f.dayLong(fxs[0].kickoff)}
              </h2>
              <div className="overflow-hidden rounded-2xl border border-line bg-panel">
                {fxs.map((fx, i) => (
                  <FixtureRow key={fx.id} fx={fx} now={now} first={i === 0} open={open === fx.id} onToggle={() => setOpen(open === fx.id ? null : fx.id)} />
                ))}
              </div>
            </section>
            </Fragment>
          ))}
          {!later.length && !liveNow.length && <Empty>{t('matches.empty')}</Empty>}
        </>
      )}
    </div>
  );
}

function FixtureRow({ fx, now, first, open, onToggle }: { fx: Fixture; now: number; first: boolean; open: boolean; onToggle: () => void }) {
  const { t, f } = useI18n();
  const inSlip = useSlip((s) => s.items.find((i) => i.fixtureId === fx.id));
  const favs = useSettings((s) => s.favs);
  const get = (k: string) => fx.selections.find((s) => s.key === k);
  const lg = LEAGUE[fx.league];
  const live = fx.live;
  // in play: prices open while the live data is fresh; otherwise closed from kick-off
  const started = !live && (fx.status !== 'scheduled' || fx.kickoff <= now);
  const suspended = !!live && !fx.selections.length;
  const extra = fx.selections.length - 3;
  return (
    <div id={`m-${fx.id}`} className={cx('scroll-mt-20', !first && 'border-t border-line')}>
      <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-3 px-3 py-3 sm:px-4 md:grid-cols-[minmax(0,1fr)_minmax(0,330px)_auto]">
        <button onClick={onToggle} className="flex min-w-0 items-center gap-3 text-left" aria-expanded={open}>
          <div className="w-12 shrink-0 text-center">
            {live ? (
              <span className="num text-xs font-semibold text-win">
                <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-win align-middle" aria-hidden />
                {live.halfTime ? t('live.ht') : f.minute(live.minute)}
              </span>
            ) : started ? (
              <span className="text-xs font-semibold text-warn">{fx.status === 'postponed' ? t('matches.postponed') : t('matches.live')}</span>
            ) : (
              <span className="display num text-[15px] font-semibold">{f.time(fx.kickoff)}</span>
            )}
            <div className="mt-0.5 flex items-center justify-center gap-1 text-[11px] font-semibold text-muted">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: lg.color }} />
              {lg.short}
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate font-medium">{fx.home.name}</span>
              {favs.includes(fx.home.name) && <Star size={12} className="shrink-0 fill-warn text-warn" aria-label={t('fav.mine')} />}
              {live && <span className="display num ml-auto font-semibold">{live.score.home}</span>}
            </div>
            <div className="flex items-center gap-2">
              <span className="truncate font-medium">{fx.away.name}</span>
              {favs.includes(fx.away.name) && <Star size={12} className="shrink-0 fill-warn text-warn" aria-label={t('fav.mine')} />}
              {live && <span className="display num ml-auto font-semibold">{live.score.away}</span>}
            </div>
          </div>
          {inSlip && <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-chalk md:hidden" aria-hidden />}
        </button>
        {fx.selections.length && !started ? (
          <div className="grid grid-cols-3 gap-2">
            <OddsButton fx={fx} sel={get('1X2:H')} label="1" compact />
            <OddsButton fx={fx} sel={get('1X2:D')} label="X" compact />
            <OddsButton fx={fx} sel={get('1X2:A')} label="2" compact />
          </div>
        ) : (
          <div className="text-sm text-muted md:text-right">{suspended ? t('live.suspended') : started ? '' : t('matches.noOdds')}</div>
        )}
        {!started && fx.selections.length > 3 && (
          <button
            onClick={onToggle}
            className={cx(
              'inline-flex h-11 items-center justify-center gap-1 rounded-lg border px-3 text-sm font-medium whitespace-nowrap',
              open ? 'border-chalk/60 text-ink' : 'border-line text-muted hover:text-ink',
            )}
          >
            {open ? t('matches.less') : t('matches.more', { n: extra })}
            <ChevronDown size={15} className={cx('transition-transform', open && 'rotate-180')} />
          </button>
        )}
      </div>
      {open && !started && <MatchDetail fx={fx} now={now} />}
    </div>
  );
}
