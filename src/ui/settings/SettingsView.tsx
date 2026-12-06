import { useLiveQuery } from 'dexie-react-hooks';
import { Download, ExternalLink, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { LEAGUES } from '../../core/leagues';
import type { LeagueCode } from '../../core/types';
import { afTestConnection, AF_DEFAULT_BASE } from '../../data/apiFootball';
import { db, kvGet } from '../../data/db';
import { getUsage, type Usage } from '../../data/http';
import type { FeedInfo } from '../../data/robotFeed';
import { browserRobotRunning, getFeedStatus, maybeRunBrowserRobot, testBrowserFeed } from '../../data/browserFeed';
import { exportData, importData, resetProfile, todayUsage, type DayUsage } from '../../data/sync';
import { useI18n } from '../../i18n';
import { RESET_DELAY_MS, useSettings, type LimitKey } from '../../state/settings';
import { useSlip } from '../../state/slip';
import { Badge, Button, Card, Chip, Dialog, Field, Input, Segmented, Toggle, cx, useToasts } from '../kit';

export function SettingsView({ now, onRefresh }: { now: number; onRefresh: () => Promise<void> }) {
  const { t, f, lang } = useI18n();
  const s = useSettings();
  const push = useToasts((x) => x.push);
  const clearSlip = useSlip((x) => x.clear);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [day, setDay] = useState<DayUsage | null>(null);
  const [testing, setTesting] = useState(false);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [confirm, setConfirm] = useState<null | { text: string; run: () => void }>(null);
  const file = useRef<HTMLInputElement>(null);
  const lastErr = useLiveQuery(() => kvGet<{ at: number; message: string } | null>(`refresh:error:${s.provider}`), [s.provider, now]);
  const lastRefresh = useLiveQuery(() => kvGet<number>(`refresh:last:${s.provider}`), [s.provider, now]);
  const betCount = useLiveQuery(() => db.bets.count(), []) ?? 0;

  useEffect(() => {
    getUsage(s.provider === 'apifootball' ? 'af' : 'oa').then(setUsage);
    todayUsage(s.mode, now).then(setDay);
    navigator.storage
      ?.persisted?.()
      .then(setPersisted)
      .catch(() => setPersisted(null));
  }, [s.provider, s.mode, now, lastRefresh]);

  const switchMode = (mode: 'demo' | 'live') => {
    if (mode === s.mode) return;
    clearSlip();
    s.set({ mode });
  };

  const test = async () => {
    setTesting(true);
    try {
      if (s.provider === 'apifootball') {
        const info = await afTestConnection({ key: s.afKey, base: s.afBase });
        push(t('settings.testOk', { info }));
      } else {
        await onRefresh();
      }
    } catch (e: any) {
      push(e?.message ?? String(e), 'err');
    } finally {
      setTesting(false);
      getUsage(s.provider === 'apifootball' ? 'af' : 'oa').then(setUsage);
    }
  };

  const doExport = async () => {
    const data = await exportData();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pitchwise-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const doImport = async (fl: File) => {
    try {
      const data = JSON.parse(await fl.text());
      setConfirm({
        text: t('settings.importConfirm'),
        run: async () => push((await importData(data)) ? t('settings.importOk') : t('settings.importBad'), 'info'),
      });
    } catch {
      push(t('settings.importBad'), 'err');
    }
  };

  const limitRow = (k: LimitKey, label: string) => {
    const pending = s.pendingLimits[k];
    return (
      <LimitInput
        key={k}
        label={label}
        value={s.limits[k]}
        onSave={(v) => s.setLimit(k, v)}
        pending={
          pending
            ? t('settings.pending', { value: pending.value === null ? t('settings.noLimit') : String(pending.value), time: f.dateTime(pending.at) })
            : undefined
        }
      />
    );
  };

  return (
    <div className="space-y-4">
      <h1 className="display text-[28px] leading-tight font-semibold sm:text-[32px]">{t('settings.title')}</h1>
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-4">
          <Card title={t('settings.language')}>
            <Segmented
              value={lang}
              onChange={(v) => s.set({ lang: v })}
              options={[
                { value: 'en', label: 'English' },
                { value: 'no', label: 'Norsk' },
              ]}
            />
          </Card>

          <Card title={t('settings.data')}>
            <div className="grid gap-2 sm:grid-cols-2">
              {(['demo', 'live'] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => switchMode(m)}
                  className={cx(
                    'rounded-xl border p-3 text-left transition-colors',
                    s.mode === m ? 'border-chalk/70 bg-chalk/8' : 'border-line hover:border-line2',
                  )}
                >
                  <div className="flex items-center gap-2 font-semibold">
                    {m === 'demo' ? t('settings.demo') : t('settings.live')}
                    {s.mode === m && <Badge tone="chalk">✓</Badge>}
                  </div>
                  <p className="mt-1 text-xs text-muted">{m === 'demo' ? t('settings.demoDesc') : t('settings.liveDesc')}</p>
                </button>
              ))}
            </div>

            {s.mode === 'live' && (
              <div className="mt-5 space-y-4">
                <Field label={t('settings.provider')}>
                  <Segmented
                    value={s.provider}
                    onChange={(v) => s.set({ provider: v })}
                    options={[
                      { value: 'robot', label: t('settings.robot') },
                      { value: 'apifootball', label: 'API-Football' },
                      { value: 'oddsapi', label: 'The Odds API' },
                    ]}
                  />
                  <p className="mt-1.5 text-xs text-muted">
                    {s.provider === 'robot' ? t('settings.robotDesc') : s.provider === 'apifootball' ? t('settings.afDesc') : t('settings.oaDesc')}
                  </p>
                </Field>
                {s.provider === 'robot' ? (
                  <RobotPanel now={now} onRefresh={onRefresh} lastErr={lastErr} />
                ) : (
                  <>
                    <Field label={t('settings.apiKey')} hint={t('settings.keyStored')}>
                      <Input
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        value={s.provider === 'apifootball' ? s.afKey : s.oaKey}
                        onChange={(e) => s.set(s.provider === 'apifootball' ? { afKey: e.target.value.trim() } : { oaKey: e.target.value.trim() })}
                        placeholder={s.provider === 'apifootball' ? 'dashboard.api-football.com' : 'the-odds-api.com'}
                      />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" size="sm" onClick={test} disabled={testing}>
                        {t('settings.test')}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => onRefresh()}>
                        {t('settings.refreshNow')}
                      </Button>
                    </div>
                    <div className="space-y-1 text-xs text-muted">
                      {usage && (
                        <p className="num">
                          {s.provider === 'apifootball' ? t('settings.usageAf', { n: usage.count }) : t('settings.usageOa', { n: usage.count })}
                          {usage.remaining !== undefined && ` · ${t('settings.usageRemaining', { n: usage.remaining })}`}
                        </p>
                      )}
                      {lastRefresh ? <p className="num">{t('settings.lastRefresh', { time: f.dateTime(lastRefresh) })}</p> : null}
                      {lastErr && (
                        <p className="text-loss">
                          {t('settings.lastError')}: {lastErr.message}
                        </p>
                      )}
                    </div>
                    <Field label={t('settings.refreshEvery')}>
                      <Segmented
                        value={String(s.refreshHours)}
                        onChange={(v) => s.set({ refreshHours: Number(v) })}
                        options={[3, 6, 12, 24].map((h) => ({ value: String(h), label: t('settings.hours', { n: h }) }))}
                      />
                    </Field>
                    <details>
                      <summary className="cursor-pointer text-sm text-muted hover:text-ink">{t('settings.advanced')}</summary>
                      <div className="mt-3 space-y-3">
                        {s.provider === 'apifootball' ? (
                          <Field label={t('settings.proxy')}>
                            <Input value={s.afBase} onChange={(e) => s.set({ afBase: e.target.value.trim() || AF_DEFAULT_BASE })} spellCheck={false} />
                          </Field>
                        ) : (
                          <Toggle checked={s.oaSpreads} onChange={(v) => s.set({ oaSpreads: v })} label={t('settings.spreads')} />
                        )}
                      </div>
                    </details>
                  </>
                )}
              </div>
            )}

            <div className="mt-5">
              <div className="mb-2 text-sm font-medium">{t('settings.leagues')}</div>
              <div className="flex flex-wrap gap-2">
                {LEAGUES.map((l) => (
                  <Chip
                    key={l.code}
                    color={l.color}
                    active={s.leagues.includes(l.code)}
                    onClick={() => {
                      const on = s.leagues.includes(l.code);
                      const next = on ? s.leagues.filter((x) => x !== l.code) : [...s.leagues, l.code];
                      if (next.length) s.set({ leagues: LEAGUES.map((x) => x.code).filter((c) => next.includes(c)) as LeagueCode[] });
                    }}
                  >
                    {l.name}
                  </Chip>
                ))}
              </div>
            </div>
          </Card>

          <Card title={t('settings.bankroll')}>
            <p className="text-sm text-muted">{t('settings.bankrollText')}</p>
            <p className="mt-2 text-sm text-muted">{t('settings.houseEdge')}</p>
          </Card>
        </div>

        <div className="space-y-4">
          <Card title={t('settings.limits')}>
            <p className="mb-4 text-sm text-muted">{t('settings.limitsText')}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {limitRow('betsPerDay', t('settings.limitBets'))}
              {limitRow('stakePerDay', t('settings.limitStakeDay'))}
              {limitRow('stakePerBet', t('settings.limitStakeBet'))}
              {limitRow('minutesPerDay', t('settings.limitMinutes'))}
            </div>
            {day && <p className="num mt-4 text-xs text-muted">{t('settings.todayUsage', { bets: day.bets, stake: f.kr(day.stake), minutes: day.minutes })}</p>}
          </Card>

          <Card title={t('settings.backup')}>
            <p className="mb-3 text-sm text-muted">{t('settings.backupText')}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={doExport}>
                <Download size={15} /> {t('settings.export')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => file.current?.click()}>
                <Upload size={15} /> {t('settings.import')}
              </Button>
              <input
                ref={file}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && doImport(e.target.files[0])}
              />
            </div>
            {persisted !== null && <p className="mt-3 text-xs text-muted">{persisted ? t('settings.persisted') : t('settings.notPersisted')}</p>}
          </Card>

          {s.mode === 'demo' ? (
            <Card title={t('settings.demoTools')}>
              <p className="num mb-3 text-sm text-muted">{t('settings.demoClock', { time: f.dateTime(now) })}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => s.set({ demoOffset: s.demoOffset + 86_400_000 })}>
                  {t('settings.skipDay')}
                </Button>
                {s.demoOffset !== 0 && (
                  <Button variant="outline" size="sm" onClick={() => s.set({ demoOffset: 0 })}>
                    {t('settings.resetClock')}
                  </Button>
                )}
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() =>
                    setConfirm({
                      text: t('settings.resetDemo'),
                      run: async () => {
                        s.set({ demoOffset: 0 });
                        clearSlip();
                        await resetProfile('demo', Date.now());
                      },
                    })
                  }
                >
                  {t('settings.resetDemo')}
                </Button>
              </div>
            </Card>
          ) : (
            <Card title={t('settings.resetLive')}>
              <p className="mb-3 text-sm text-muted">{t('settings.resetLiveText')}</p>
              {s.resetRequestedAt ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="num text-sm text-warn">{t('settings.resetAt', { time: f.dateTime(s.resetRequestedAt + RESET_DELAY_MS) })}</span>
                  <Button variant="outline" size="sm" onClick={() => s.set({ resetRequestedAt: null })}>
                    {t('settings.cancelReset')}
                  </Button>
                </div>
              ) : (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setConfirm({ text: t('settings.resetLiveText'), run: () => s.set({ resetRequestedAt: Date.now() }) })}
                >
                  {t('settings.requestReset')}
                </Button>
              )}
            </Card>
          )}

          <Card title={t('settings.about')}>
            <p className="text-sm text-muted">{t('settings.aboutText')}</p>
            <p className="mt-3 text-sm text-muted">
              {t('settings.help')}{' '}
              <a
                href="https://hjelpelinjen.no"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-ink underline underline-offset-2"
              >
                hjelpelinjen.no <ExternalLink size={13} />
              </a>
            </p>
            <p className="num mt-3 text-xs text-faint">Pitchwise v1.0 · {betCount}</p>
          </Card>
        </div>
      </div>

      <Dialog open={!!confirm} onClose={() => setConfirm(null)} title={t('settings.confirm')}>
        <p className="text-sm text-muted">{confirm?.text}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              confirm?.run();
              setConfirm(null);
            }}
          >
            {t('settings.confirm')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

function LimitInput({ label, value, onSave, pending }: { label: string; value: number | null; onSave: (v: number | null) => void; pending?: string }) {
  const { t } = useI18n();
  const [v, setV] = useState(value === null ? '' : String(value));
  useEffect(() => setV(value === null ? '' : String(value)), [value]);
  const parsed = v.trim() === '' ? null : Math.max(0, Math.floor(Number(v.replace(/\s/g, ''))));
  const dirty = (parsed === null ? null : isFinite(parsed) ? parsed : value) !== value;
  return (
    <Field label={label} hint={pending}>
      <div className="flex gap-2">
        <Input inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/[^0-9]/g, ''))} placeholder={t('settings.noLimit')} />
        {dirty && (
          <Button variant="outline" onClick={() => onSave(parsed)}>
            ✓
          </Button>
        )}
      </div>
    </Field>
  );
}

function RobotPanel({ now, onRefresh, lastErr }: { now: number; onRefresh: () => Promise<void>; lastErr?: { at: number; message: string } | null }) {
  const { t, f } = useI18n();
  const info = useLiveQuery(() => kvGet<FeedInfo>('robot:info'), [now]);
  const st = info?.status;
  const stale = info && now - info.generatedAt > 12 * 3600_000;
  return (
    <div className="space-y-3">
      <div className="space-y-1 text-xs text-muted">
        {info ? (
          <>
            <p className="num">{t('settings.robotPublished', { time: f.dateTime(info.generatedAt) })}</p>
            <p className="num">{t('settings.robotChecked', { time: f.dateTime(info.checkedAt) })}</p>
            {!!st?.sources?.length && <p>{t('settings.robotSources', { list: st.sources.join(', ') })}</p>}
            <p>{st?.hasOddsKey || st?.sources?.includes('football-data.co.uk') ? t('settings.robotOddsMarket') : t('settings.robotOddsModel')}</p>
            {st?.remaining !== undefined && <p className="num">{t('settings.robotCredits', { n: st.remaining })}</p>}
            {!!st?.activeLeagues?.length && (
              <p>{t('settings.robotInSeason', { list: st.activeLeagues.map((c) => LEAGUES.find((l) => l.code === c)?.name ?? c).join(', ') })}</p>
            )}
          </>
        ) : (
          <p>{t('settings.robotNoData')}</p>
        )}
        {st?.error && (
          <p className="text-loss">
            {t('settings.robotProblem')}: {st.error}
          </p>
        )}
        {st?.oddsError && (
          <p className="text-warn">
            {t('settings.robotOddsProblem')}: {st.oddsError}
          </p>
        )}
        {stale && <p className="text-warn">{t('settings.robotStale')}</p>}
        {lastErr && (
          <p className="text-loss">
            {t('settings.lastError')}: {lastErr.message}
          </p>
        )}
      </div>
      <Button variant="outline" size="sm" onClick={() => onRefresh()}>
        {t('settings.refreshNow')}
      </Button>
      <BrowserFeedPanel now={now} />
      <details className="rounded-xl border border-line p-3">
        <summary className="cursor-pointer text-sm font-medium">{t('settings.robotSetup')}</summary>
        <p className="mt-2 text-sm text-muted">{t('settings.robotSetupIntro')}</p>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-muted">
          <li>{t('settings.robotStep1')}</li>
          <li>{t('settings.robotStep2')}</li>
          <li>{t('settings.robotStep3')}</li>
          <li>{t('settings.robotStep4')}</li>
        </ol>
      </details>
    </div>
  );
}

function BrowserFeedPanel({ now }: { now: number }) {
  const { t, f } = useI18n();
  const push = useToasts((x) => x.push);
  const [busy, setBusy] = useState(false);
  const st = useLiveQuery(() => getFeedStatus(), [now, busy]);
  const running = !!st?.running && browserRobotRunning();
  const test = async () => {
    setBusy(true);
    try {
      const r = await testBrowserFeed(Date.now());
      if (r.state === 'ok') {
        push(t('settings.feedTestOk'), 'info');
        await maybeRunBrowserRobot(Date.now(), true);
      } else push(t('settings.feedTestBlocked', { message: r.message ?? '' }), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rounded-xl border border-line p-3">
      <div className="text-sm font-medium">{t('settings.feedTitle')}</div>
      <div className="mt-1 space-y-1 text-xs text-muted">
        {!st && <p>{t('settings.feedUnknown')}</p>}
        {st?.state === 'ok' && (
          <>
            <p className="text-win">{t('settings.feedOk')}</p>
            {running && <p className="text-ink">{t('settings.feedRunning', { step: st.running!.step })}</p>}
            {st.ranAt && <p className="num">{t('settings.feedRan', { time: f.dateTime(st.ranAt), matches: st.matches ?? 0, players: st.players ?? 0 })}</p>}
            {st.ranAt && <p className="num">{t('settings.feedMarkets', { scorers: st.scorerMatches ?? 0, props: st.propMatches ?? 0 })}</p>}
            {st.catchingUp && <p>{t('settings.feedCatchingUp')}</p>}
            {!running && !st.ranAt && !st.lastError && <p>{t('settings.feedNotRun')}</p>}
            {st.lastError && !running && <p className="text-loss">{t('settings.feedError', { message: st.lastError })}</p>}
          </>
        )}
        {st?.state === 'blocked' && (
          <p className="text-warn">
            {t('settings.feedBlocked')} ({st.message})
          </p>
        )}
        {!!st?.log?.length && (
          <details>
            <summary className="cursor-pointer select-none">{t('settings.feedLog')}</summary>
            <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-black/20 p-2 text-[11px] leading-snug">{st.log.join('\n')}</pre>
          </details>
        )}
      </div>
      <Button variant="outline" size="sm" className="mt-2" onClick={test} disabled={busy || running}>
        {running ? t('settings.feedCollecting') : busy ? t('settings.feedTesting') : t('settings.feedTest')}
      </Button>
    </div>
  );
}
