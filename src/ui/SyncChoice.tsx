// Two different games met when logging in (one on this device, another on the account): the
// player keeps one of them. Never combined, so no one counts two starting bankrolls.
import { useState } from 'react';
import { resolveConflict, useAccount, type GameSummary } from '../cloud/account';
import { useI18n } from '../i18n';
import { Button, Dialog, cx } from './kit';

export function SyncChoice() {
  const { t, f } = useI18n();
  const conflict = useAccount((s) => s.conflict);
  const [busy, setBusy] = useState(false);
  if (!conflict) return null;
  const pick = async (keep: 'account' | 'device') => {
    setBusy(true);
    try {
      await resolveConflict(keep);
    } finally {
      setBusy(false);
    }
  };
  const card = (title: string, g: GameSummary, keep: 'account' | 'device', primary: boolean) => (
    <div className={cx('flex flex-col gap-2 rounded-xl border p-3', primary ? 'border-chalk/50 bg-chalk/5' : 'border-line')}>
      <div className="text-sm font-semibold">{title}</div>
      <div className="display num text-2xl font-semibold">{f.kr(g.balance)}</div>
      <div className="text-xs text-muted">
        {g.bets === 1 ? t('sync.bet1') : t('sync.bets', { n: g.bets })}
        {g.open ? ` · ${t('sync.open', { n: g.open })}` : ''} · {t('sync.since', { date: f.dateTime(g.started) })}
      </div>
      <Button variant={primary ? 'primary' : 'outline'} disabled={busy} onClick={() => void pick(keep)}>
        {t('sync.keep')}
      </Button>
    </div>
  );
  const accountFirst = conflict.remote.balance >= conflict.local.balance;
  return (
    <Dialog open onClose={() => {}} title={t('sync.title')}>
      <p className="mb-4 text-sm text-muted">{t('sync.text')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {card(t('sync.account'), conflict.remote, 'account', accountFirst)}
        {card(t('sync.device'), conflict.local, 'device', !accountFirst)}
      </div>
      <p className="mt-3 text-xs text-faint">{t('sync.note')}</p>
    </Dialog>
  );
}
