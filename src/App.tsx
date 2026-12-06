import { BarChart3, CalendarDays, History, Layers, Settings as Cog, Timer } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LEAGUE } from './core/leagues';
import { requestPersistence } from './data/db';
import { maybeRunBrowserRobot } from './data/browserFeed';
import { quickResults } from './data/quickResults';
import { LIVE_POLL_MS, liveCandidates, pollLive, useLive } from './data/liveFeed';
import { withLive } from './core/inplay';
import { accrueAllowance, ensureProfile, liveFetchResults, liveRefresh, resetProfile, settleOpen, tickMinutes } from './data/sync';
import { useI18n } from './i18n';
import { nowFor, RESET_DELAY_MS, useSettings } from './state/settings';
import { useSlip } from './state/slip';
import { ActiveView, HistoryView } from './ui/bets/BetsViews';
import { useBalance, useBets, useFixtureLookup, useFixtures, useLedger, useNow } from './ui/hooks';
import { Badge, Button, Dialog, Toasts, cx, useToasts } from './ui/kit';
import { MatchesView } from './ui/matches/MatchesView';
import { SettingsView } from './ui/settings/SettingsView';
import { SlipView } from './ui/slip/SlipView';

// Charts are only loaded when the Stats tab is opened.
const StatsView = lazy(() => import('./ui/stats/StatsView').then((m) => ({ default: m.StatsView })));

type Tab = 'matches' | 'slip' | 'active' | 'history' | 'stats' | 'settings';
const TABS: Tab[] = ['matches', 'slip', 'active', 'history', 'stats', 'settings'];

function readHash(): Tab {
  const h = location.hash.replace('#', '') as Tab;
  return TABS.includes(h) ? h : 'matches';
}

export default function App() {
  const { t, f } = useI18n();
  const settings = useSettings();
  const profile = settings.mode;
  const now = useNow();
  const [tab, setTabState] = useState<Tab>(readHash);
  const [ready, setReady] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [status, setStatus] = useState<string>('');
  const push = useToasts((s) => s.push);

  const setTab = (x: Tab) => {
    setTabState(x);
    history.replaceState(null, '', `#${x}`);
    window.scrollTo({ top: 0 });
  };
  useEffect(() => {
    const on = () => setTabState(readHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // ---------- background upkeep: allowance, data refresh, settlement, usage minutes ----------
  const busy = useRef(false);
  const upkeep = useCallback(
    async (opts: { force?: boolean } = {}) => {
      if (busy.current) return;
      busy.current = true;
      try {
        const s = useSettings.getState();
        s.applyPendingLimits(Date.now());
        if (s.resetRequestedAt && Date.now() >= s.resetRequestedAt + RESET_DELAY_MS) {
          await resetProfile('live', Date.now());
          s.set({ resetRequestedAt: null });
        }
        const n = nowFor(s.mode, s.demoOffset);
        await ensureProfile(s.mode, n);
        await accrueAllowance(s.mode, n);
        if (s.mode === 'live') {
          const hasKey = s.provider === 'robot' || (s.provider === 'apifootball' ? !!s.afKey : !!s.oaKey);
          if (hasKey) {
            if (opts.force) setRefreshing(true);
            const r = await liveRefresh(s, n, opts.force);
            if (!r.ok) {
              setStatus(r.message);
              if (opts.force) push(r.message, 'err');
            } else if (r.message !== 'fresh') setStatus('');
            await liveFetchResults(s, n, opts.force);
            // final scores right after the whistle (match result, goals, handicap...)
            await quickResults(Date.now(), opts.force);
            // goalscorer, corner and card markets: read the free match feed from this browser
            if (s.provider === 'robot') void maybeRunBrowserRobot(n, opts.force).then((updated) => {
              if (updated) void settleOpen('live', Date.now());
            });
          }
        }
        await settleOpen(s.mode, n);
      } catch (e: any) {
        console.error(e);
      } finally {
        busy.current = false;
        setRefreshing(false);
        setReady(true);
      }
    },
    [push],
  );

  useEffect(() => {
    requestPersistence();
  }, []);
  useEffect(() => {
    upkeep();
  }, [profile, settings.demoOffset, settings.provider, settings.afKey, settings.oaKey, settings.leagues.join(','), upkeep]);
  useEffect(() => {
    const i = setInterval(() => {
      if (document.visibilityState === 'visible') tickMinutes();
      upkeep();
    }, 60_000);
    // coming back to the app: look for results at once
    const onVisible = () => document.visibilityState === 'visible' && upkeep();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(i);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [upkeep]);

  // ---------- data ----------
  const { list: stored } = useFixtures(now);
  // live matches: score, minute and in-play prices, read from this browser every 15 seconds
  const liveMap = useLive((s) => s.map);
  const fixtures = useMemo(
    () => (profile === 'live' ? stored.map((fx) => withLive(fx, liveMap[fx.id], Date.now())) : stored),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stored, liveMap, profile, now],
  );
  const storedRef = useRef(stored);
  storedRef.current = stored;
  // poll at once when a match kicks off (or the list loads), then every 15 seconds
  const liveKey = profile === 'live' ? liveCandidates(stored, now).map((f) => f.id).join(',') : '';
  useEffect(() => {
    if (profile !== 'live') return;
    const run = () => {
      if (document.visibilityState !== 'visible') return;
      const list = liveCandidates(storedRef.current, Date.now());
      if (!list.length) {
        if (Object.keys(useLive.getState().map).length) useLive.getState().set({});
        return;
      }
      void pollLive(list).then((ended) => ended && settleOpen('live', Date.now()));
    };
    run();
    const i = setInterval(run, LIVE_POLL_MS);
    document.addEventListener('visibilitychange', run);
    return () => {
      clearInterval(i);
      document.removeEventListener('visibilitychange', run);
    };
  }, [profile, liveKey]);
  const bets = useBets(profile) ?? [];
  const ledger = useLedger(profile) ?? [];
  const balance = useBalance(profile) ?? 0;
  const slipItems = useSlip((s) => s.items);
  const conflict = useSlip((s) => s.conflict);
  const resolveConflict = useSlip((s) => s.resolveConflict);
  const ids = useMemo(() => [...new Set([...slipItems.map((i) => i.fixtureId), ...bets.filter((b) => b.status === 'open').flatMap((b) => b.legs.map((l) => l.fixtureId))])], [slipItems, bets]);
  const lookup = useFixtureLookup(ids, fixtures, now);
  const openCount = bets.filter((b) => b.status === 'open').length;

  const lastOdds = useMemo(() => Math.max(0, ...fixtures.map((x) => x.oddsUpdatedAt ?? 0)), [fixtures]);
  const statusLine = profile === 'live' ? status || (lastOdds ? t('matches.updated', { time: f.dateTime(lastOdds) }) : '') : '';

  const conflictFx = conflict ? lookup.get(conflict.fixtureId) : undefined;
  const onConflict = (choice: 'replace' | 'builder' | 'cancel') => {
    const r = resolveConflict(choice, conflictFx);
    if (r?.kind === 'error') push(t(`err.${r.error}` as any), 'err');
  };

  const nav: { id: Tab; icon: typeof Layers; label: string; short?: string; count?: number; mobileOnly?: boolean }[] = [
    { id: 'matches', icon: CalendarDays, label: t('nav.matches') },
    { id: 'slip', icon: Layers, label: t('nav.slip'), count: slipItems.length, mobileOnly: true },
    { id: 'active', icon: Timer, label: t('nav.active'), count: openCount },
    { id: 'history', icon: History, label: t('nav.history') },
    { id: 'stats', icon: BarChart3, label: t('nav.stats') },
    { id: 'settings', icon: Cog, label: t('nav.settings'), short: t('nav.settingsShort') },
  ];

  const slip = <SlipView lookup={lookup} now={now} balance={balance} onPlaced={() => tab === 'slip' && setTab('active')} />;

  return (
    <div className="min-h-screen pb-20 lg:pb-8">
      <header className="turf sticky top-0 z-30 border-b border-line backdrop-blur">
        <div className="mx-auto flex max-w-[1320px] items-center gap-3 px-4 py-3 sm:px-6">
          <a href="#matches" onClick={() => setTab('matches')} className="flex items-center gap-2.5">
            <Logo />
            <div className="leading-tight">
              <div className="display text-lg font-semibold">Pitchwise</div>
              <div className="hidden text-[11px] text-muted sm:block">{t('app.tagline')}</div>
            </div>
          </a>
          <Badge tone={profile === 'demo' ? 'warn' : 'win'} className="ml-1">
            {profile === 'demo' ? t('mode.demo') : t('mode.live')}
          </Badge>
          <nav className="ml-6 hidden items-center gap-1 lg:flex" aria-label="Main">
            {nav
              .filter((n) => !n.mobileOnly)
              .map((n) => (
                <a
                  key={n.id}
                  href={`#${n.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    setTab(n.id);
                  }}
                  aria-current={tab === n.id ? 'page' : undefined}
                  className={cx('flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium', tab === n.id ? 'bg-raise text-ink' : 'text-muted hover:text-ink')}
                >
                  {n.label}
                  {!!n.count && <span className="num rounded-full bg-chalk px-1.5 text-[11px] font-bold text-chalk-ink">{n.count}</span>}
                </a>
              ))}
          </nav>
          <div className="ml-auto text-right">
            <div className="text-[11px] text-muted">
              {t('balance')} · {t('app.virtual').toLowerCase()}
            </div>
            <div className="display num text-lg leading-tight font-semibold">{ready ? f.kr(balance) : '…'}</div>
          </div>
        </div>
      </header>

      {profile === 'demo' && (
        <div className="border-b border-warn/25 bg-warn/8 px-4 py-2 text-center text-xs text-warn sm:text-sm">
          {t('mode.demoBanner')}{' '}
          <button className="underline underline-offset-2" onClick={() => setTab('settings')}>
            {t('nav.settings')}
          </button>
        </div>
      )}

      <div className="mx-auto grid max-w-[1320px] gap-6 px-4 pt-5 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <main className="min-w-0">
          {tab === 'matches' && <MatchesView fixtures={fixtures} now={now} onRefresh={profile === 'live' ? () => upkeep({ force: true }) : undefined} refreshing={refreshing} status={statusLine} />}
          {tab === 'slip' && (
            <div className="lg:hidden">
              <h1 className="display mb-4 text-[28px] font-semibold">{t('slip.title')}</h1>
              {slip}
            </div>
          )}
          {tab === 'slip' && (
            <div className="hidden lg:block">
              <MatchesView fixtures={fixtures} now={now} />
            </div>
          )}
          {tab === 'active' && <ActiveView bets={bets} lookup={lookup} now={now} />}
          {tab === 'history' && <HistoryView bets={bets} now={now} />}
          {tab === 'stats' && (
            <Suspense fallback={<div className="py-20 text-center text-muted">…</div>}>
              <StatsView bets={bets} ledger={ledger} now={now} />
            </Suspense>
          )}
          {tab === 'settings' && <SettingsView now={now} onRefresh={() => upkeep({ force: true })} />}
        </main>
        <aside className="hidden lg:block">
          <div className="sticky top-[84px] max-h-[calc(100vh-100px)] overflow-y-auto rounded-2xl border border-line bg-panel p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="display text-lg font-semibold">{t('slip.title')}</h2>
              {slipItems.length > 0 && <span className="num rounded-full bg-chalk px-2 text-xs font-bold text-chalk-ink">{slipItems.length}</span>}
            </div>
            {slip}
          </div>
        </aside>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-t border-line bg-panel/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="Main">
        {nav.map((n) => (
          <button key={n.id} onClick={() => setTab(n.id)} aria-current={tab === n.id ? 'page' : undefined} className={cx('relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium', tab === n.id ? 'text-chalk' : 'text-muted')}>
            <n.icon size={20} />
            <span className="max-w-full truncate px-0.5">{n.short ?? n.label}</span>
            {!!n.count && <span className="num absolute top-2 left-1/2 ml-2 rounded-full bg-chalk px-1.5 text-[10px] font-bold text-chalk-ink">{n.count}</span>}
          </button>
        ))}
      </nav>

      <Dialog open={!!conflict} onClose={() => onConflict('cancel')} title={t('slip.conflictTitle')}>
        <p className="text-sm text-muted">{t('slip.conflictText')}</p>
        {conflictFx && (
          <p className="mt-2 text-sm">
            <span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: LEAGUE[conflictFx.league].color }} />
            {conflictFx.home.name} – {conflictFx.away.name}
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => onConflict('cancel')}>
            {t('common.cancel')}
          </Button>
          <Button variant="outline" onClick={() => onConflict('replace')}>
            {t('slip.replace')}
          </Button>
          <Button variant="primary" onClick={() => onConflict('builder')}>
            {t('slip.makeBuilder')}
          </Button>
        </div>
      </Dialog>
      <Toasts />
    </div>
  );
}

function Logo() {
  return (
    <svg width="32" height="32" viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx="14" fill="#16211a" />
      <rect x="10" y="14" width="44" height="36" rx="3" fill="none" stroke="#c6f45a" strokeWidth="3" />
      <line x1="32" y1="14" x2="32" y2="50" stroke="#c6f45a" strokeWidth="3" />
      <circle cx="32" cy="32" r="7" fill="none" stroke="#c6f45a" strokeWidth="3" />
    </svg>
  );
}
