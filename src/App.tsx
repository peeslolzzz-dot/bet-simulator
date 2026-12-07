import { BarChart3, CalendarDays, Download, History, Layers, Settings as Cog, Timer, Trophy } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LEAGUE } from './core/leagues';
import { db, requestPersistence } from './data/db';
import { maybeRunBrowserRobot } from './data/browserFeed';
import { quickResults } from './data/quickResults';
import { LIVE_POLL_MS, liveCandidates, pollLive, useLive } from './data/liveFeed';
import { withLive } from './core/inplay';
import { accrueAllowance, ensureProfile, liveFetchResults, liveRefresh, resetProfile, settleOpen, settledListeners, tickMinutes } from './data/sync';
import { notify, notifySettled, useNotifications } from './ui/notify';
import { useI18n } from './i18n';
import { nowFor, RESET_DELAY_MS, useSettings } from './state/settings';
import { useSlip } from './state/slip';
import { ActiveView, HistoryView } from './ui/bets/BetsViews';
import { useBalance, useBets, useFixtureLookup, useFixtures, useLedger, useNow } from './ui/hooks';
import { Button, Dialog, Toasts, cx, useToasts } from './ui/kit';
import { SyncChoice } from './ui/SyncChoice';
import { MatchesView } from './ui/matches/MatchesView';
import { SettingsView } from './ui/settings/SettingsView';
import { FriendsView, useFriendsNav } from './ui/friends/FriendsView';
import { decodeCup, matchRef, readShortLink, type Cup } from './core/cup';
import { useCups } from './state/cups';
import { pushGame, startAccount, useFriends } from './cloud/account';
import { SlipView } from './ui/slip/SlipView';
import { install, useInstall } from './ui/install';
import { AdSlot, ADS_ON } from './ui/AdSlot';

// Charts are only loaded when the Stats tab is opened.
const StatsView = lazy(() => import('./ui/stats/StatsView').then((m) => ({ default: m.StatsView })));

type Tab = 'matches' | 'slip' | 'active' | 'friends' | 'history' | 'stats' | 'settings';
const TABS: Tab[] = ['matches', 'slip', 'active', 'friends', 'history', 'stats', 'settings'];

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
  const [, setRefreshing] = useState(false);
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
        // logged in: the account keeps the same game on every device
        void pushGame();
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
    startAccount();
  }, []);
  // a friends-cup link (?g=…&m=…, or the older ?cup=…): add the cup or the friend's picks, then
  // show the cup. Short links name the matches by code, so this waits for the match list.
  const cupLink = useRef(new URLSearchParams(location.search));
  useEffect(() => {
    const q = cupLink.current;
    // a friend link (?f=token): the add-friend screen
    const friend = q.get('f')?.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (friend) {
      cupLink.current = new URLSearchParams();
      history.replaceState(null, '', location.pathname + '#friends');
      useFriendsNav.getState().go(`add:${friend}`);
      setTabState('friends');
      return;
    }
    // a live cup's link (?j=CODE): the join screen
    const join = q.get('j')?.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (join) {
      cupLink.current = new URLSearchParams();
      history.replaceState(null, '', location.pathname + '#friends');
      useFriendsNav.getState().go(`join:${join}`);
      setTabState('friends');
      return;
    }
    const old = q.get('cup');
    const short = q.has('g') && q.has('m');
    if (!old && !short) return;
    if (!ready) {
      // show the Friends tab at once; the cup opens when the matches have loaded
      setTabState('friends');
      return;
    }
    cupLink.current = new URLSearchParams();
    history.replaceState(null, '', location.pathname + '#friends');
    void (async () => {
      let r: { cup: Cup; playerId: string } | null = null;
      if (old) r = await decodeCup(old);
      else {
        const all = await db.fixtures.toArray();
        const byRef = new Map(all.map((x) => [matchRef(x.id), x]));
        r = readShortLink(q, (ref) => byRef.get(ref), Date.now());
      }
      if (!r) return push(t('cup.badLink'), 'err');
      useCups.getState().receive(r.cup);
      useFriendsNav.getState().go(r.cup.id);
      setTabState('friends');
      const who = r.cup.players[r.playerId];
      if (who && r.playerId !== useCups.getState().me.id) push(t('cup.joined', { name: who.name, cup: r.cup.name }));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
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
  // live matches: score, minute and in-play prices, read from this browser every 10 seconds
  const liveMap = useLive((s) => s.map);
  const fixtures = useMemo(
    () =>
      stored.map((fx) => withLive(fx, liveMap[fx.id], Date.now())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stored, liveMap, profile, now],
  );
  const storedRef = useRef(stored);
  storedRef.current = stored;
  // poll at once when a match kicks off (or the list loads), then every 10 seconds
  const liveKey = profile === 'live' ? liveCandidates(stored, now).map((f) => f.id).join(',') : '';
  useEffect(() => {
    if (profile !== 'live') return;
    const run = () => {
      // in a background tab only for notifications (the browser slows this to about once a minute)
      if (document.visibilityState !== 'visible' && !useSettings.getState().notify) return;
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
  useNotifications(fixtures, bets, now);
  useEffect(() => {
    settledListeners.add(notifySettled);
    return () => void settledListeners.delete(notifySettled);
  }, []);
  const ledger = useLedger(profile) ?? [];
  const balance = useBalance(profile) ?? 0;
  const slipItems = useSlip((s) => s.items);
  const conflict = useSlip((s) => s.conflict);
  const resolveConflict = useSlip((s) => s.resolveConflict);
  const ids = useMemo(() => [...new Set([...slipItems.map((i) => i.fixtureId), ...bets.filter((b) => b.status === 'open').flatMap((b) => b.legs.map((l) => l.fixtureId))])], [slipItems, bets]);
  const lookup = useFixtureLookup(ids, fixtures, now);
  const openCount = bets.filter((b) => b.status === 'open').length;

  // only problems are shown; the data updates on its own
  const statusLine = profile === 'live' ? status : '';

  const conflictFx = conflict ? lookup.get(conflict.fixtureId) : undefined;
  const onConflict = (choice: 'replace' | 'builder' | 'cancel') => {
    const r = resolveConflict(choice, conflictFx);
    if (r?.kind === 'error') push(t(`err.${r.error}` as any), 'err');
  };

  // invitations to friends' cups: a badge on the Friends tab, and a notification for new ones
  const inbox = useFriends((x) => x.inbox);
  const told = useRef(new Set<string>());
  useEffect(() => {
    for (const i of inbox) {
      if (told.current.has(i.code)) continue;
      told.current.add(i.code);
      if (Date.now() - i.at < 10 * 60_000) void notify(t('nav.friends'), t('inv.notify', { name: i.name, cup: i.cup }), `inv:${i.code}`);
    }
  }, [inbox, t]);
  const nav: { id: Tab; icon: typeof Layers; label: string; short?: string; count?: number; mobileOnly?: boolean }[] = [
    { id: 'matches', icon: CalendarDays, label: t('nav.matches') },
    { id: 'slip', icon: Layers, label: t('nav.slip'), count: slipItems.length, mobileOnly: true },
    { id: 'active', icon: Timer, label: t('nav.active'), count: openCount },
    { id: 'friends', icon: Trophy, label: t('nav.friends'), count: inbox.length },
    { id: 'history', icon: History, label: t('nav.history') },
    { id: 'stats', icon: BarChart3, label: t('nav.stats') },
    { id: 'settings', icon: Cog, label: t('nav.settings'), short: t('nav.settingsShort') },
  ];

  const slip = <SlipView lookup={lookup} now={now} balance={balance} onPlaced={() => tab === 'slip' && setTab('active')} />;

  const canInstall = useInstall((x) => !!x.prompt);
  const navItem = (n: (typeof nav)[number]) => (
    <a
      key={n.id}
      href={`#${n.id}`}
      onClick={(e) => {
        e.preventDefault();
        setTab(n.id);
      }}
      aria-current={tab === n.id ? 'page' : undefined}
      className={cx(
        'flex h-10 items-center gap-3 rounded-xl px-3 text-[14px] font-medium transition-colors',
        n.mobileOnly && 'xl:hidden',
        tab === n.id ? 'bg-raise text-ink' : 'text-muted hover:bg-raise/50 hover:text-ink',
      )}
    >
      <n.icon size={18} className={tab === n.id ? 'text-chalk' : ''} />
      {n.label}
      {!!n.count && <span className="num ml-auto rounded-full bg-chalk px-1.5 text-[11px] font-bold text-chalk-ink">{n.count}</span>}
    </a>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[240px_minmax(0,1fr)]">
      {/* computer: a side bar like a desktop app */}
      <aside className="sticky top-0 hidden h-screen flex-col gap-5 border-r border-line bg-panel/50 px-3 py-5 lg:flex">
        <a href="#matches" onClick={() => setTab('matches')} className="flex items-center gap-2.5 px-2">
          <Logo />
          <span className="display text-lg font-semibold">Pitchwise</span>
        </a>
        <div className="rounded-2xl border border-line bg-bg/60 px-4 py-3">
          <div className="text-[11px] text-muted">{t('balance')}</div>
          <div className="display num text-2xl leading-tight font-semibold">{ready ? f.kr(balance) : '…'}</div>
          <div className="text-[11px] text-faint">{t('app.virtual')}</div>
        </div>
        <nav className="flex flex-col gap-1" aria-label="Main">
          {nav.map(navItem)}
        </nav>
        {canInstall && (
          <button onClick={() => void install()} className="mt-auto flex h-10 items-center gap-3 rounded-xl border border-line px-3 text-[14px] font-medium text-muted hover:text-ink">
            <Download size={18} /> {t('app.install')}
          </button>
        )}
      </aside>

      <div className="min-w-0 pb-20 lg:pb-8">
        {/* phone: a compact app bar */}
        <header className="sticky top-0 z-30 border-b border-line bg-bg lg:hidden">
          <div className="flex h-14 items-center gap-2.5 px-4">
            <a href="#matches" onClick={() => setTab('matches')} className="flex items-center gap-2">
              <Logo size={28} />
              <span className="display text-base font-semibold">Pitchwise</span>
            </a>
            <div className="ml-auto rounded-full border border-line bg-panel px-3 py-1">
              <span className="display num text-[15px] font-semibold">{ready ? f.kr(balance) : '…'}</span>
            </div>
          </div>
        </header>

        <div className="mx-auto grid max-w-[1240px] gap-6 px-4 pt-4 sm:px-6 lg:pt-6 xl:grid-cols-[minmax(0,1fr)_340px]">
          <main className="min-w-0">
            {/* kept mounted: going back to the list is instant and keeps the open match */}
            <div hidden={tab !== 'matches'}>
              <MatchesView fixtures={fixtures} now={now} status={statusLine} />
            </div>
            {tab === 'slip' && (
              <div className="xl:hidden">
                <h1 className="display mb-4 text-2xl font-semibold">{t('slip.title')}</h1>
                {slip}
                {ADS_ON && (
                  <div className="mt-6">
                    <AdSlot />
                  </div>
                )}
              </div>
            )}
            {tab === 'slip' && (
              <div className="hidden xl:block">
                <MatchesView fixtures={fixtures} now={now} />
              </div>
            )}
            {tab === 'active' && <ActiveView bets={bets} lookup={lookup} now={now} />}
            {tab === 'friends' && <FriendsView fixtures={fixtures} now={now} />}
            {tab === 'history' && <HistoryView bets={bets} now={now} />}
            {tab === 'stats' && (
              <Suspense fallback={<div className="py-20 text-center text-muted">…</div>}>
                <StatsView bets={bets} ledger={ledger} now={now} />
              </Suspense>
            )}
            {tab === 'settings' && <SettingsView now={now} />}
          </main>
          <aside className="hidden xl:block">
            <div className="sticky top-6 flex max-h-[calc(100vh-48px)] flex-col gap-4">
              <div className="min-h-0 overflow-y-auto rounded-2xl border border-line bg-panel p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="display text-lg font-semibold">{t('slip.title')}</h2>
                  {slipItems.length > 0 && <span className="num rounded-full bg-chalk px-2 text-xs font-bold text-chalk-ink">{slipItems.length}</span>}
                </div>
                {slip}
              </div>
              <div className="shrink-0">
                <AdSlot />
              </div>
            </div>
          </aside>
        </div>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-7 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Main">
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
      <SyncChoice />
    </div>
  );
}

function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx="14" fill="#16211a" />
      <rect x="10" y="14" width="44" height="36" rx="3" fill="none" stroke="#c6f45a" strokeWidth="3" />
      <line x1="32" y1="14" x2="32" y2="50" stroke="#c6f45a" strokeWidth="3" />
      <circle cx="32" cy="32" r="7" fill="none" stroke="#c6f45a" strokeWidth="3" />
    </svg>
  );
}
