// Settings → Account: log in with Google to keep the game on every device (src/cloud/account.ts).
import { useState } from 'react';
import { deleteAccount, logIn, logOut, useAccount } from '../../cloud/account';
import { useI18n } from '../../i18n';
import { GoogleButton } from '../GoogleButton';
import { Button, Card, Dialog, useToasts } from '../kit';

export function AccountCard() {
  const { t, f } = useI18n();
  const push = useToasts((s) => s.push);
  const { status, user, syncedAt } = useAccount();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Card title={t('account.title')}>
      {status === 'in' && user ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            {user.photo ? <img src={user.photo} alt="" referrerPolicy="no-referrer" className="h-10 w-10 rounded-full" /> : <div className="flex h-10 w-10 items-center justify-center rounded-full bg-raise font-semibold">{(user.name || user.email)[0]?.toUpperCase()}</div>}
            <div className="min-w-0">
              <div className="truncate font-medium">{t('account.signedIn', { name: user.name || user.email })}</div>
              <div className="truncate text-xs text-muted">
                {user.email} · {syncedAt ? t('account.synced', { time: f.time(syncedAt) }) : t('account.syncing')}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await logOut().catch(() => {});
                setBusy(false);
                push(t('account.loggedOut'));
              }}
            >
              {t('account.logout')}
            </Button>
            <Button variant="danger" size="sm" disabled={busy} onClick={() => setConfirm(true)}>
              {t('account.delete')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">{t('account.text')}</p>
          <div>
            <GoogleButton disabled={status === 'loading'} onClick={() => void logIn().catch(() => push(t('account.failed'), 'err'))} />
          </div>
        </div>
      )}
      <Dialog open={confirm} onClose={() => setConfirm(false)} title={t('account.deleteTitle')}>
        <p className="text-sm text-muted">{t('account.deleteText')}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => setConfirm(false)}>{t('common.cancel')}</Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await deleteAccount();
                push(t('account.deleted'));
              } catch (e) {
                console.error(e);
                push(t('cup.saveFailed'), 'err');
              } finally {
                setBusy(false);
                setConfirm(false);
              }
            }}
          >
            {t('account.delete')}
          </Button>
        </div>
      </Dialog>
    </Card>
  );
}
