// Friends (people, not cups): a friend link, accepting one, the friends leaderboard and a friend's
// card with their balance, profit/loss and latest predictions (src/core/friends.ts).
import { Check, Copy, Crown, Mail, Share2, UserMinus, UserPlus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { acceptCupInvite, acceptFriend, cloud, dismissCupInvite, friendLink, inviteToCup, myName, removeFriend, useAccount, useFriends } from '../../cloud/account';
import type { Cup } from '../../core/cup';
import type { Invite } from '../../cloud/fb';
import { cardBet, makeCard, periodPl, ranking, roiOf, winRateOf, type Card, type Period } from '../../core/friends';
import { useI18n } from '../../i18n';
import { useCups } from '../../state/cups';
import { BetCard } from '../bets/BetCard';
import { useBets, useLedger } from '../hooks';
import { Button, Dialog, Segmented, cx, useToasts } from '../kit';
import { BackBar, LoginCard, useFriendsNav } from './FriendsView';

/** My own card, made from this device's game. */
function useMyCard(now: number): Card | null {
  const bets = useBets('live');
  const ledger = useLedger('live');
  const photo = useAccount((s) => s.user?.photo);
  const name = useCups((s) => s.me.name);
  return useMemo(() => (bets && ledger ? makeCard(name || myName(), photo, bets, ledger, now) : null), [bets, ledger, photo, name, now]);
}

async function share(text: string, copied: string, push: (m: string) => void) {
  try {
    if (navigator.share) return void (await navigator.share({ text }));
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
  }
  await navigator.clipboard?.writeText(text).catch(() => {});
  push(copied);
}

/** My friend link, ready before the button is pressed (phones only share straight from a tap). */
function useFriendLink() {
  const status = useAccount((s) => s.status);
  const uid = useAccount((s) => s.user?.uid);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (status !== 'in') return setUrl(null);
    let alive = true;
    void friendLink().then(
      (l) => alive && setUrl(l.url),
      (e) => console.error('friend link', e),
    );
    return () => void (alive = false);
  }, [status, uid]);
  return url;
}

export function Avatar({ card, name, size = 36 }: { card?: Card | null; name: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const photo = card?.photo;
  return photo && !broken ? (
    <img
      src={photo}
      alt=""
      width={size}
      height={size}
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      className="shrink-0 rounded-full bg-raise object-cover"
      style={{ width: size, height: size }}
    />
  ) : (
    <span className="flex shrink-0 items-center justify-center rounded-full bg-chalk/15 font-semibold text-chalk" style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

function AddFriendButtons({ url, primary = false }: { url: string | null; primary?: boolean }) {
  const { t } = useI18n();
  const push = useToasts((s) => s.push);
  return (
    <div className="flex gap-2">
      <Button
        variant={primary ? 'primary' : 'outline'}
        size={primary ? 'md' : 'sm'}
        className={primary ? 'flex-1' : ''}
        disabled={!url}
        onClick={() => url && void share(t('fr.inviteText', { url }), t('fr.copied'), push)}
      >
        <UserPlus size={16} /> {t('fr.add')}
      </Button>
      {primary && (
        <Button
          variant="outline"
          disabled={!url}
          aria-label={t('cup.copyCode')}
          onClick={() => {
            if (!url) return;
            void navigator.clipboard?.writeText(url).catch(() => {});
            push(t('fr.copied'));
          }}
        >
          <Copy size={16} />
        </Button>
      )}
    </div>
  );
}

// ---------- the leaderboard (top of the Friends tab) ----------

export function FriendsPanel({ now }: { now: number }) {
  const { t, f } = useI18n();
  const status = useAccount((s) => s.status);
  const uid = useAccount((s) => s.user?.uid);
  const { friends, loaded } = useFriends();
  const go = useFriendsNav((s) => s.go);
  const mine = useMyCard(now);
  const url = useFriendLink();
  const [period, setPeriod] = useState<Period>('week');
  const ids = Object.keys(friends);
  const rows = useMemo(() => {
    const cards = Object.entries(friends).map(([id, x]) => ({
      id,
      card: x.card ?? emptyCard(x.name),
    }));
    if (mine && uid) cards.push({ id: uid, card: mine });
    return ranking(cards, period, now);
  }, [friends, mine, uid, period, now]);

  if (status !== 'in')
    return (
      <section className="flex flex-col gap-3">
        <h2 className="display text-xl font-semibold">{t('fr.title')}</h2>
        <LoginCard text={t('fr.loginText')} />
      </section>
    );

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="display text-xl font-semibold">{ids.length ? t('fr.leaderboard') : t('fr.title')}</h2>
        {ids.length > 0 && <AddFriendButtons url={url} />}
      </div>
      {loaded && ids.length === 0 ? (
        <div className="rounded-2xl border border-line bg-panel p-5">
          <div className="mb-1 flex items-center gap-2 text-chalk">
            <UserPlus size={20} />
            <h3 className="display text-lg font-semibold text-ink">{t('fr.emptyTitle')}</h3>
          </div>
          <p className="mb-4 text-sm text-muted">{t('fr.emptyText')}</p>
          <AddFriendButtons url={url} primary />
          <p className="mt-2 text-xs text-faint">{t('fr.linkHelp')}</p>
        </div>
      ) : !loaded ? (
        <div className="h-24 animate-pulse rounded-2xl border border-line bg-panel" />
      ) : (
        <div className="rounded-2xl border border-line bg-panel">
          <div className="border-b border-line p-2">
            <Segmented
              className="w-full"
              value={period}
              onChange={setPeriod}
              options={[
                { value: 'week', label: t('fr.week') },
                { value: 'month', label: t('fr.month') },
                { value: 'all', label: t('fr.all') },
              ]}
            />
          </div>
          <ol className="divide-y divide-line">
            {rows.map((r) => {
              const me = r.id === uid;
              const decided = r.card.won + r.card.lost;
              return (
                <li key={r.id}>
                  <button
                    onClick={() => (me ? undefined : go(`friend:${r.id}`))}
                    className={cx('flex w-full items-center gap-3 px-4 py-2.5 text-left', me ? 'cursor-default bg-chalk/5' : 'hover:bg-raise/50')}
                  >
                    <span className={cx('num w-5 shrink-0 text-center text-sm font-bold', r.rank === 1 && r.value > 0 ? 'text-chalk' : 'text-faint')}>
                      {r.rank === 1 && r.value > 0 ? <Crown size={16} className="mx-auto" /> : r.rank}
                    </span>
                    <Avatar card={r.card} name={r.card.name} size={34} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">
                        {r.card.name}
                        {me && <span className="ml-1.5 text-xs font-normal text-muted">({t('fr.you')})</span>}
                      </div>
                      <div className="num truncate text-xs text-muted">
                        {f.kr(r.card.balance)} · {decided ? `${r.card.won}–${r.card.lost}` : r.card.open ? `${t('fr.open')}: ${r.card.open}` : t('fr.noBets')}
                      </div>
                    </div>
                    <span className={cx('display num shrink-0 font-semibold', r.value > 0 ? 'text-win' : r.value < 0 ? 'text-loss' : 'text-muted')}>{f.krSigned(r.value)}</span>
                    {!me && <span className="text-faint">›</span>}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}

const emptyCard = (name: string): Card => ({
  name,
  balance: 0,
  pl: 0,
  staked: 0,
  settled: 0,
  won: 0,
  lost: 0,
  open: 0,
  best: 0,
  days: {},
  recent: [],
  at: 0,
});

// ---------- one friend ----------

export function FriendView({ id, now }: { id: string; now: number }) {
  const { t, f } = useI18n();
  const push = useToasts((s) => s.push);
  const go = useFriendsNav((s) => s.go);
  const friend = useFriends((s) => s.friends[id]);
  const loaded = useFriends((s) => s.loaded);
  const mine = useMyCard(now);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!friend)
    return (
      <div className="flex flex-col gap-4">
        <BackBar title={t('fr.title')} />
        {loaded ? null : <p className="py-10 text-center text-muted">…</p>}
      </div>
    );
  const card = friend.card;
  const name = card?.name ?? friend.name;
  const remove = async () => {
    setBusy(true);
    try {
      await removeFriend(id);
      push(t('fr.removed', { name }));
      go(null);
    } catch (e) {
      console.error(e);
      push(t('cup.saveFailed'), 'err');
    } finally {
      setBusy(false);
      setAsk(false);
    }
  };
  const stat = (label: string, a: string, b?: string, tone?: number) => (
    <div className="rounded-xl border border-line bg-bg/50 p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={cx('display num text-lg font-semibold', tone !== undefined && (tone > 0 ? 'text-win' : tone < 0 ? 'text-loss' : ''))}>{a}</div>
      {b !== undefined && (
        <div className="num text-xs text-faint">
          {t('fr.you')}: {b}
        </div>
      )}
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      <BackBar title={name} />
      {!card ? (
        <p className="rounded-2xl border border-line bg-panel p-5 text-sm text-muted">{t('fr.noCard', { name })}</p>
      ) : (
        <>
          <section className="rounded-2xl border border-line bg-panel p-4">
            <div className="mb-3 flex items-center gap-3">
              <Avatar card={card} name={name} size={48} />
              <div className="min-w-0 flex-1">
                <div className="text-xs text-muted">{t('fr.balance')}</div>
                <div className="display num text-2xl font-semibold">{f.kr(card.balance)}</div>
              </div>
              {card.at > 0 && <div className="text-right text-xs text-faint">{t('fr.updated', { time: f.dateTime(card.at) })}</div>}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {stat(`${t('fr.profit')} · ${t('fr.week')}`, f.krSigned(periodPl(card, 'week', now)), mine ? f.krSigned(periodPl(mine, 'week', now)) : undefined, periodPl(card, 'week', now))}
              {stat(`${t('fr.profit')} · ${t('fr.all')}`, f.krSigned(card.pl), mine ? f.krSigned(mine.pl) : undefined, card.pl)}
              {stat(t('fr.record'), `${card.won}–${card.lost}`, mine ? `${mine.won}–${mine.lost}` : undefined)}
              {stat(t('fr.winRate'), card.won + card.lost ? f.pct0(winRateOf(card)) : '–', mine && mine.won + mine.lost ? f.pct0(winRateOf(mine)) : mine ? '–' : undefined)}
              {stat(t('fr.roi'), card.staked ? f.pctSigned(roiOf(card)) : '–', mine ? (mine.staked ? f.pctSigned(roiOf(mine)) : '–') : undefined, card.staked ? roiOf(card) : undefined)}
              {stat(t('fr.best'), card.best > 0 ? f.krSigned(card.best) : '–', mine ? (mine.best > 0 ? f.krSigned(mine.best) : '–') : undefined)}
            </div>
          </section>
          <section className="flex flex-col gap-3">
            <h2 className="display text-lg font-semibold">
              {t('fr.recent')}
              {card.open > 0 && (
                <span className="ml-2 text-sm font-normal text-muted">
                  {t('fr.open')}: {card.open}
                </span>
              )}
            </h2>
            {card.recent.length === 0 ? <p className="text-sm text-muted">{t('fr.noBets')}</p> : card.recent.map((b) => <BetCard key={b.id} bet={cardBet(b)} now={now} readOnly />)}
          </section>
        </>
      )}
      <Button variant="ghost" className="self-center text-muted" onClick={() => setAsk(true)}>
        <UserMinus size={16} /> {t('fr.remove')}
      </Button>
      <Dialog open={ask} onClose={() => setAsk(false)} title={t('fr.removeTitle', { name })}>
        <p className="mb-4 text-sm text-muted">{t('fr.removeText')}</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setAsk(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => void remove()}>
            {t('fr.remove')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

// ---------- opening a friend link ----------

export function AcceptFriend({ token }: { token: string }) {
  const { t } = useI18n();
  const push = useToasts((s) => s.push);
  const go = useFriendsNav((s) => s.go);
  const status = useAccount((s) => s.status);
  const uid = useAccount((s) => s.user?.uid);
  const friends = useFriends((s) => s.friends);
  const [inv, setInv] = useState<Invite | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void cloud()
      .then((fb) => fb.fetchInvite(token))
      .then(
        (x) => alive && setInv(x),
        () => alive && setInv(null),
      );
    return () => void (alive = false);
  }, [token]);
  const valid = inv && inv.until > Date.now();
  const accept = async () => {
    if (!inv) return;
    setBusy(true);
    try {
      await acceptFriend(token, inv);
      push(t('fr.added', { name: inv.name }));
      go(`friend:${inv.from}`);
    } catch (e) {
      console.error(e);
      push(t('cup.saveFailed'), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <BackBar title={t('fr.add')} />
      {inv === undefined && <p className="py-10 text-center text-muted">…</p>}
      {inv !== undefined && !valid && <p className="rounded-2xl border border-line bg-panel p-5 text-sm text-muted">{t('fr.badLink')}</p>}
      {valid && (
        <section className="flex flex-col items-center gap-3 rounded-2xl border border-line bg-panel p-6 text-center">
          <Avatar name={inv.name} size={56} />
          <div className="display text-xl font-semibold">{t('fr.acceptTitle', { name: inv.name })}</div>
          <p className="max-w-sm text-sm text-muted">{t('fr.acceptText')}</p>
          {status !== 'in' ? (
            <div className="w-full text-left">
              <LoginCard text={t('fr.loginToAccept', { name: inv.name })} />
            </div>
          ) : uid === inv.from ? (
            <>
              <p className="text-sm font-semibold">{t('fr.self')}</p>
              <Button variant="outline" onClick={() => go(null)}>
                <Share2 size={16} /> {t('fr.title')}
              </Button>
            </>
          ) : friends[inv.from] ? (
            <>
              <p className="text-sm font-semibold">{t('fr.already', { name: inv.name })}</p>
              <Button variant="primary" onClick={() => go(`friend:${inv.from}`)}>
                {inv.name} ›
              </Button>
            </>
          ) : (
            <Button variant="primary" className="w-full max-w-xs" disabled={busy} onClick={() => void accept()}>
              <UserPlus size={16} /> {busy ? '…' : t('fr.accept', { name: inv.name })}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}

// ---------- inviting friends to a live cup, inside the app ----------

/** In a live cup: my friends, each with an Invite button (no link to send). */
export function InviteFriends({ cup }: { cup: Cup }) {
  const { t } = useI18n();
  const push = useToasts((s) => s.push);
  const friends = useFriends((s) => s.friends);
  const key = `pw:cupInvited:${cup.code}`;
  const [invited, setInvited] = useState<string[]>(() => JSON.parse(localStorage.getItem(key) ?? '[]'));
  const [busy, setBusy] = useState<string | null>(null);
  const list = Object.entries(friends)
    .map(([id, x]) => ({ id, name: x.card?.name ?? x.name, card: x.card }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!cup.code || list.length === 0) return null;
  const open = list.filter((x) => !cup.players[x.id] && !invited.includes(x.id));
  const send = async (ids: string[]) => {
    setBusy(ids.length > 1 ? '*' : ids[0]);
    try {
      await inviteToCup(cup.code!, cup.name, ids);
      const next = [...new Set([...invited, ...ids])];
      setInvited(next);
      localStorage.setItem(key, JSON.stringify(next));
      push(ids.length === 1 ? t('inv.sentOne', { name: list.find((x) => x.id === ids[0])?.name ?? '' }) : t('inv.sentMany', { n: ids.length }));
    } catch (e) {
      console.error(e);
      push(t('cup.saveFailed'), 'err');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="mt-4 border-t border-line pt-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="text-sm font-semibold">{t('inv.title')}</div>
        {open.length > 1 && (
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void send(open.map((x) => x.id))}>
            <Mail size={14} /> {t('inv.all')}
          </Button>
        )}
      </div>
      <ul className="flex flex-col gap-1">
        {list.map((x) => {
          const joined = !!cup.players[x.id];
          const sent = invited.includes(x.id);
          return (
            <li key={x.id} className="flex items-center gap-3 py-1">
              <Avatar card={x.card} name={x.name} size={30} />
              <span className="min-w-0 flex-1 truncate text-sm">{x.name}</span>
              {joined ? (
                <span className="flex items-center gap-1 text-xs font-semibold text-win">
                  <Check size={14} /> {t('inv.joined')}
                </span>
              ) : (
                <Button size="sm" variant={sent ? 'ghost' : 'primary'} disabled={busy !== null} onClick={() => void send([x.id])}>
                  {busy === x.id ? '…' : sent ? t('inv.again') : t('inv.invite')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Cups friends invited me to, at the top of the Friends tab. */
export function CupInvites() {
  const { t } = useI18n();
  const push = useToasts((s) => s.push);
  const go = useFriendsNav((s) => s.go);
  const inbox = useFriends((s) => s.inbox);
  const [busy, setBusy] = useState<string | null>(null);
  if (inbox.length === 0) return null;
  const join = async (code: string) => {
    setBusy(code);
    try {
      if (await acceptCupInvite(code)) go(code);
      else push(t('inv.gone'), 'err');
    } catch (e) {
      console.error(e);
      push(t('cup.saveFailed'), 'err');
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="flex flex-col gap-2">
      {inbox.map((i) => (
        <div key={i.code} className="pop flex items-center gap-3 rounded-2xl border border-chalk/50 bg-chalk/5 p-3">
          <Mail size={20} className="shrink-0 text-chalk" />
          <div className="min-w-0 flex-1 text-sm">
            <div className="font-semibold">{t('inv.from', { name: i.name })}</div>
            <div className="truncate text-muted">{i.cup}</div>
          </div>
          <Button size="sm" variant="primary" disabled={busy !== null} onClick={() => void join(i.code)}>
            {busy === i.code ? '…' : t('cup.join')}
          </Button>
          <button aria-label={t('common.close')} className="flex h-8 w-8 items-center justify-center rounded-lg text-faint hover:bg-raise hover:text-ink" onClick={() => void dismissCupInvite(i.code).catch(() => {})}>
            <X size={16} />
          </button>
        </div>
      ))}
    </section>
  );
}
