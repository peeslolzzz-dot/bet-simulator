import { useLiveQuery } from 'dexie-react-hooks';
import { Download, ExternalLink, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { LEAGUES } from '../../core/leagues';
import type { LeagueCode } from '../../core/types';
import { db } from '../../data/db';
import { exportData, importData, todayUsage, type DayUsage } from '../../data/sync';
import { useI18n } from '../../i18n';
import { install, isIos, useInstall } from '../install';
import { RESET_DELAY_MS, useSettings, type LimitKey } from '../../state/settings';
import { Button, Card, Chip, Dialog, Field, Input, Toggle, useToasts } from '../kit';
import { enableNotifications, notifySupported } from '../notify';
import { FavButton } from '../matches/MatchDetail';
import { AccountCard } from './AccountCard';

export function SettingsView({ now }: { now: number; onRefresh?: () => Promise<void> }) {
  const { t, f } = useI18n();
  const s = useSettings();
  const push = useToasts((x) => x.push);
  const [day, setDay] = useState<DayUsage | null>(null);
  const [notifyMsg, setNotifyMsg] = useState('');
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [confirm, setConfirm] = useState<null | { text: string; run: () => void }>(null);
  const file = useRef<HTMLInputElement>(null);
  const betCount = useLiveQuery(() => db.bets.count(), []) ?? 0;
  // every team in the published fixtures, for the favourites picker
  const teams =
    useLiveQuery(async () => {
      const set = new Set<string>();
      await db.fixtures.where('kickoff').above(Date.now() - 60 * 86_400_000).each((fx) => {
        if (fx.ref?.hiddenBy || !s.leagues.includes(fx.league)) return;
        set.add(fx.home.name);
        set.add(fx.away.name);
      });
      return [...set].sort((a, b) => a.localeCompare(b));
    }, [s.leagues.join(',')]) ?? [];
  const canInstall = useInstall((x) => !!x.prompt);
  const installed = useInstall((x) => x.installed);

  useEffect(() => {
    todayUsage(s.mode, now).then(setDay);
    navigator.storage
      ?.persisted?.()
      .then(setPersisted)
      .catch(() => setPersisted(null));
  }, [s.mode, now]);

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
          <AccountCard />
          <Card title={t('app.install')}>
            {installed ? (
              <p className="text-sm text-muted">{t('app.installed')}</p>
            ) : (
              <>
                <p className="text-sm text-muted">{t('app.installText')}</p>
                {canInstall ? (
                  <Button variant="primary" size="sm" className="mt-3" onClick={() => void install()}>
                    <Download size={15} /> {t('app.install')}
                  </Button>
                ) : (
                  <p className="mt-2 text-sm text-ink">{isIos() ? t('app.installIos') : t('app.installOther')}</p>
                )}
              </>
            )}
          </Card>

          <Card title={t('notify.title')}>
            <p className="mb-3 text-sm text-muted">{t('notify.text')}</p>
            {notifySupported() ? (
              <Toggle
                checked={s.notify}
                onChange={async (v) => {
                  if (!v) return s.set({ notify: false });
                  if (!(await enableNotifications())) setNotifyMsg(t('notify.denied'));
                  else setNotifyMsg('');
                }}
                label={t('notify.toggle')}
              />
            ) : (
              <p className="text-sm text-ink">{t('notify.unsupported')}</p>
            )}
            {notifyMsg && <p className="mt-2 text-sm text-warn">{notifyMsg}</p>}
            <p className="mt-3 text-xs text-faint">{t('notify.note')}</p>
          </Card>

          <Card title={t('fav.settings')}>
            <p className="mb-3 text-sm text-muted">{t('fav.settingsText')}</p>
            {s.favs.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-2">
                {s.favs.map((team) => (
                  <FavButton key={team} team={team} />
                ))}
              </div>
            )}
            <select
              value=""
              onChange={(e) => e.target.value && s.toggleFav(e.target.value)}
              aria-label={t('fav.pick')}
              className="h-10 w-full rounded-lg border border-line bg-bg px-3 text-base text-ink sm:max-w-xs sm:text-sm"
            >
              <option value="">{t('fav.pick')}</option>
              {teams
                .filter((x) => !s.favs.includes(x))
                .map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
            </select>
          </Card>

          <Card title={t('settings.data')}>
            <p className="mb-4 text-sm text-muted">{t('settings.liveDesc')}</p>
            <div>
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

          {(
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
                href="https://www.gamblingtherapy.org/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-ink underline underline-offset-2"
              >
                GamblingTherapy.org <ExternalLink size={13} />
              </a>
            </p>
            <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <a href="predictions/" className="text-muted underline underline-offset-2 hover:text-ink">
                {t('settings.predictions')}
              </a>
              <a href="guides/" className="text-muted underline underline-offset-2 hover:text-ink">
                {t('settings.guides')}
              </a>
              <a href="privacy.html" className="text-muted underline underline-offset-2 hover:text-ink">
                {t('settings.privacy')}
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
