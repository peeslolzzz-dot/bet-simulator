// Friends: small competitions over real matches (src/core/cup.ts). Logged in, a cup is live:
// saved online and joined with a code, and everyone's picks arrive by themselves. Logged out, it is
// played by sharing links.
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Check, Copy, Lock, Plus, Radio, Share2, Target, Trash2, Trophy, Users, Zap } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { MAX_CUP_MATCHES, shortLink, newCup, outcome, points, sides, standings, suggestMatches, tableText, type Cup, type CupMatch, type CupMode, type Outcome } from '../../core/cup';
import { LEAGUE } from '../../core/leagues';
import type { Fixture } from '../../core/types';
import { useLive } from '../../data/liveFeed';
import { cupFixtures } from '../../data/robotFeed';
import { useI18n } from '../../i18n';
import { useCups } from '../../state/cups';
import { cloud, logIn, useAccount } from '../../cloud/account';
import { GoogleButton } from '../GoogleButton';
import { Button, Dialog, Field, Input, cx, useToasts } from '../kit';
import { AcceptFriend, CupInvites, FriendsPanel, FriendView, InviteFriends } from './People';

/** Which screen of the tab is showing: the list, a new cup, or one cup (by id). */
export const useFriendsNav = create<{ at: string | null; draft?: { name: string; mode: CupMode }; go: (at: string | null, draft?: { name: string; mode: CupMode }) => void }>((set) => ({
  at: null,
  go: (at, draft) => set({ at, draft }),
}));

/** "Office cup" → "Office cup #2", "Office cup #2" → "Office cup #3". */
export const nextRound = (name: string) => {
  const m = name.match(/^(.*?)\s*#(\d+)$/);
  return m ? `${m[1]} #${Number(m[2]) + 1}` : `${name} #2`;
};

export function FriendsView({ fixtures, now }: { fixtures: Fixture[]; now: number }) {
  const at = useFriendsNav((s) => s.at);
  const cups = useCups((s) => s.cups);
  const status = useAccount((s) => s.status);
  // friends and cups need an account, so everyone in a cup sees everyone's picks.
  // A cup's join screen and a friend link still show what they are, with a log-in button.
  if (status !== 'in') {
    if (at?.startsWith('add:')) return <AcceptFriend token={at.slice(4)} />;
    if (at?.startsWith('join:')) return <JoinCup code={at.slice(5)} />;
    return <SignInGate loading={status === 'loading'} />;
  }
  if (at === 'new') return <NewCup fixtures={fixtures} now={now} />;
  if (at?.startsWith('friend:')) return <FriendView id={at.slice(7)} now={now} />;
  if (at?.startsWith('add:')) return <AcceptFriend token={at.slice(4)} />;
  if (at?.startsWith('join:')) return cups[at.slice(5)] ? <CupView cup={cups[at.slice(5)]} now={now} /> : <JoinCup code={at.slice(5)} />;
  if (at && cups[at]) return <CupView cup={cups[at]} now={now} />;
  return <CupList now={now} />;
}

// ---------- the list ----------

function CupList({ now }: { now: number }) {
  const { t } = useI18n();
  const cups = useCups((s) => s.cups);
  const me = useCups((s) => s.me);
  const uid = useAccount((s) => s.user?.uid);
  const go = useFriendsNav((s) => s.go);
  const list = Object.values(cups).sort((a, b) => lastKick(b) - lastKick(a));
  const [code, setCode] = useState('');
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return (
    <div className="flex flex-col gap-6">
      <CupInvites />
      <FriendsPanel now={now} />
      <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="display text-xl font-semibold">{t('cup.title')}</h2>
        <Button variant="primary" size="sm" onClick={() => go('new')}>
          <Plus size={16} /> {t('cup.new')}
        </Button>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (clean.length === 6) go(`join:${clean}`);
        }}
      >
        <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder={t('cup.codePlaceholder')} maxLength={8} autoCapitalize="characters" autoComplete="off" className="num uppercase" />
        <Button variant="outline" type="submit" disabled={clean.length !== 6}>
          {t('cup.join')}
        </Button>
      </form>
      {list.length === 0 ? (
        <section className="rounded-2xl border border-line bg-panel p-5">
          <div className="mb-1 flex items-center gap-2 text-chalk">
            <Trophy size={20} />
            <h2 className="display text-lg font-semibold text-ink">{t('cup.emptyTitle')}</h2>
          </div>
          <p className="mb-4 text-sm text-muted">{t('cup.emptyText')}</p>
          <ol className="mb-5 grid gap-3 sm:grid-cols-3">
            {[t('cup.step1'), t('cup.step2'), t('cup.step3')].map((s, i) => (
              <li key={i} className="flex gap-3 rounded-xl border border-line bg-bg/50 p-3 text-sm">
                <span className="num flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-chalk text-xs font-bold text-chalk-ink">{i + 1}</span>
                <span>{s}</span>
              </li>
            ))}
          </ol>
          <Button variant="primary" className="w-full sm:w-auto" onClick={() => go('new')}>
            <Plus size={16} /> {t('cup.new')}
          </Button>
        </section>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((c) => {
            const players = Object.keys(c.players).length;
            const finished = lastKick(c) + 3 * 3600_000 < now;
            const mine = c.players[c.code ? (uid ?? '') : me.id];
            return (
              <li key={c.id}>
                <button onClick={() => go(c.id)} className="flex w-full items-center gap-3 rounded-2xl border border-line bg-panel px-4 py-3 text-left hover:border-line2">
                  <ModeIcon mode={c.mode} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 truncate font-semibold">
                      {c.name}
                      {c.code && <Radio size={13} className="shrink-0 text-win" aria-label={t('cup.live')} />}
                    </div>
                    <div className="text-xs text-muted">
                      {t(c.mode === 'odds' ? 'cup.modeOdds' : 'cup.modeScore')} · {(players === 1 ? t('cup.player') : t('cup.players', { n: players }))} · {finished ? t('cup.finished') : t('cup.picksOf', { n: Object.keys(mine?.picks ?? {}).length, total: c.matches.length })}
                    </div>
                  </div>
                  <span className="text-faint">›</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      </div>
    </div>
  );
}

const lastKick = (c: Cup) => Math.max(c.created, ...c.matches.map((m) => m.k));

function ModeIcon({ mode }: { mode: CupMode }) {
  return (
    <span className={cx('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', mode === 'odds' ? 'bg-warn/15 text-warn' : 'bg-chalk/15 text-chalk')}>
      {mode === 'odds' ? <Zap size={18} /> : <Target size={18} />}
    </span>
  );
}

// ---------- a new cup ----------

function NewCup({ fixtures, now }: { fixtures: Fixture[]; now: number }) {
  const { t, f } = useI18n();
  const go = useFriendsNav((s) => s.go);
  const me = useCups((s) => s.me);
  const setName = useCups((s) => s.setName);
  const add = useCups((s) => s.add);
  const draft = useFriendsNav((s) => s.draft);
  const [mode, setMode] = useState<CupMode>(draft?.mode ?? 'score');
  const [name, setCupName] = useState(draft?.name ?? '');
  const [player, setPlayer] = useState(me.name);
  const options = useMemo(() => fixtures.filter((x) => x.status === 'scheduled' && x.kickoff > now + 15 * 60_000 && x.kickoff < now + 8 * 86_400_000 && sides(x)).sort((a, b) => a.kickoff - b.kickoff), [fixtures, now]);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(suggestMatches(fixtures, now).map((x) => x.id)));
  const [showAll, setShowAll] = useState(false);
  // the matches can load after the screen opens: suggest them until the player changes the list
  const [touched, setTouched] = useState(false);
  const suggestKey = touched ? '' : suggestMatches(fixtures, now).map((x) => x.id).join(',');
  useEffect(() => {
    if (suggestKey) setChosen(new Set(suggestKey.split(',')));
  }, [suggestKey]);
  const shown = showAll ? options : options.filter((x) => chosen.has(x.id));
  const toggle = (id: string) => {
    setTouched(true);
    setChosen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else if (n.size < MAX_CUP_MATCHES) n.add(id);
      return n;
    });
  };
  const status = useAccount((s) => s.status);
  const push = useToasts((s) => s.push);
  const [saving, setSaving] = useState(false);
  const create = async () => {
    if (player.trim() !== me.name) setName(player);
    const cup = newCup(name || t('cup.defaultName'), mode, options.filter((x) => chosen.has(x.id)), Date.now());
    if (status !== 'in') return void logIn().catch(() => {});
    // every cup is live: saved online, friends join with its code and see each other's picks
    setSaving(true);
    try {
      const fb = await cloud();
      const code = await fb.createCup(cup, player.trim() || me.name);
      add({ ...cup, id: code, code, owner: useAccount.getState().user?.uid });
      go(code);
    } catch (e) {
      console.error(e);
      push(t('cup.saveFailed'), 'err');
    } finally {
      setSaving(false);
    }
  };

  let lastDay = '';
  return (
    <div className="flex flex-col gap-4">
      <BackBar title={t('cup.new')} />
      <div className="grid gap-2 sm:grid-cols-2">
        {(['score', 'odds'] as const).map((m) => (
          <button key={m} onClick={() => setMode(m)} aria-pressed={mode === m} className={cx('flex gap-3 rounded-2xl border p-4 text-left transition-colors', mode === m ? 'border-chalk bg-chalk/5' : 'border-line bg-panel hover:border-line2')}>
            <ModeIcon mode={m} />
            <div>
              <div className="font-semibold">{t(m === 'odds' ? 'cup.modeOdds' : 'cup.modeScore')}</div>
              <div className="text-sm text-muted">{t(m === 'odds' ? 'cup.modeOddsText' : 'cup.modeScoreText')}</div>
            </div>
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('cup.name')}>
          <Input value={name} onChange={(e) => setCupName(e.target.value)} placeholder={t('cup.defaultName')} maxLength={40} />
        </Field>
        <Field label={t('cup.yourName')} hint={t('cup.yourNameHint')}>
          <Input value={player} onChange={(e) => setPlayer(e.target.value)} placeholder="Alex" maxLength={24} />
        </Field>
      </div>
      <section className="rounded-2xl border border-line bg-panel">
        <header className="flex items-center justify-between gap-3 px-4 pt-4">
          <h2 className="display text-[15px] font-semibold">{t('cup.matches', { n: chosen.size, max: MAX_CUP_MATCHES })}</h2>
          <button className="text-sm font-medium text-chalk" onClick={() => setShowAll(!showAll)}>
            {showAll ? t('cup.showChosen') : t('cup.addMore')}
          </button>
        </header>
        <ul className="px-2 py-2">
          {shown.length === 0 && <li className="px-2 py-6 text-center text-sm text-muted">{t('cup.noMatches')}</li>}
          {shown.map((x) => {
            const d = f.dayShort(x.kickoff);
            const head = d !== lastDay ? (lastDay = d) : null;
            const on = chosen.has(x.id);
            return (
              <li key={x.id}>
                {head && <div className="px-2 pt-2 pb-1 text-xs font-medium text-faint">{head}</div>}
                <button onClick={() => toggle(x.id)} aria-pressed={on} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-raise/50">
                  <span className={cx('flex h-5 w-5 shrink-0 items-center justify-center rounded border', on ? 'border-chalk bg-chalk text-chalk-ink' : 'border-line2')}>{on && <Check size={14} strokeWidth={3} />}</span>
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: LEAGUE[x.league].color }} />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {x.home.name} – {x.away.name}
                  </span>
                  <span className="num text-xs text-muted">{f.time(x.kickoff)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      <Button variant="primary" disabled={!chosen.size || !player.trim() || saving} onClick={() => void create()}>
        {saving ? '…' : t('cup.createLive')}
      </Button>
    </div>
  );
}

export function BackBar({ title, action }: { title: string; action?: React.ReactNode }) {
  const go = useFriendsNav((s) => s.go);
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-2">
      <button onClick={() => go(null)} className="-ml-2 flex h-10 w-10 items-center justify-center rounded-lg text-muted hover:bg-raise hover:text-ink" aria-label={t('common.back')}>
        <ArrowLeft size={20} />
      </button>
      <h1 className="display min-w-0 flex-1 truncate text-2xl font-semibold">{title}</h1>
      {action}
    </div>
  );
}

// ---------- one cup ----------

function useResults(cup: Cup, now: number) {
  const ids = cup.matches.map((m) => m.id);
  // follows a match the robot now lists under another id
  const stored = useLiveQuery(() => cupFixtures(cup.matches), [ids.join(','), Math.floor(now / 60_000)]);
  const live = useLive((s) => s.map);
  return useMemo(() => {
    const res: Record<string, Outcome> = {};
    const fx: Record<string, Fixture | undefined> = {};
    ids.forEach((id, i) => {
      fx[id] = stored?.[i];
      res[id] = outcome(stored?.[i]);
    });
    return { res, fx, live };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored, live]);
}

function CupView({ cup, now }: { cup: Cup; now: number }) {
  const { t } = useI18n();
  const push = useToasts((s) => s.push);
  const me = useCups((s) => s.me);
  const sent = useCups((s) => s.sent[cup.id] ?? 0);
  const markSent = useCups((s) => s.markSent);
  const setName = useCups((s) => s.setName);
  const pick = useCups((s) => s.pick);
  const remove = useCups((s) => s.remove);
  const go = useFriendsNav((s) => s.go);
  const { res, fx, live } = useResults(cup, now);
  const liveOf = (id: string) => live[fx[id]?.id ?? id];
  const table = standings(cup, res);
  const account = useAccount((s) => s.user);
  const online = !!cup.code;
  // in a live cup I am my account; in a link cup, this device
  const myId = online ? (account?.uid ?? '') : me.id;
  const mine = cup.players[myId];
  const unsent = !online && !!mine && Object.keys(mine.picks).length > 0 && mine.at > sent;
  const setPlayers = useCups((s) => s.setPlayers);
  useEffect(() => {
    if (!cup.code || !account) return;
    let stop = () => {};
    let alive = true;
    void cloud().then((fb) => {
      if (alive) stop = fb.watchCup(cup.code!, (players) => setPlayers(cup.id, players));
    });
    return () => {
      alive = false;
      stop();
    };
  }, [cup.code, cup.id, account, setPlayers]);
  const onPick = (matchId: string, p: string | undefined) => {
    if (!online) return pick(cup.id, matchId, p);
    if (!account) return void logIn().catch(() => {});
    pick(cup.id, matchId, p, account.uid);
    void cloud()
      .then((fb) => fb.setPick(cup.code!, matchId, p))
      .catch((e) => {
        console.error(e);
        push(t('cup.pickFailed'), 'err');
      });
  };
  const done = cup.matches.filter((m) => res[m.id].state !== 'open').length;
  const over = done === cup.matches.length && table.length > 0;
  const top = table.filter((s) => s.points === table[0]?.points);
  const [ask, setAsk] = useState(false);
  const [nameDraft, setNameDraft] = useState(me.name);
  const [confirmDel, setConfirmDel] = useState(false);
  const others = Object.entries(cup.players).filter(([id]) => id !== myId);

  const share = async (text: string) => {
    try {
      if (navigator.share) {
        await navigator.share({ text });
        return true;
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false;
    }
    await navigator.clipboard?.writeText(text).catch(() => {});
    push(t('cup.copied'));
    return true;
  };
  const link = (c: Cup, id: string) => `${location.origin}${location.pathname}?${shortLink(c, id)}`;
  const sendPicks = async () => {
    const { me: who, cups } = useCups.getState();
    if (!who.name) return setAsk(true);
    const c = cups[cup.id] ?? cup;
    const url = link(c, who.id);
    const has = Object.keys(c.players[who.id]?.picks ?? {}).length > 0;
    const text = has ? t('cup.inviteText', { name: who.name, cup: c.name, url }) : t('cup.inviteEmpty', { cup: c.name, url });
    if (await share(text)) markSent(cup.id);
  };
  // an old link cup: start a live cup with its matches that have not kicked off, and my picks
  const [moving, setMoving] = useState(false);
  const upcoming = cup.matches.filter((m) => m.k > now + 5 * 60_000);
  const add = useCups((s) => s.add);
  const makeLive = async () => {
    if (!account) return void logIn().catch(() => {});
    setMoving(true);
    try {
      const fb = await cloud();
      const fresh: Cup = { ...cup, matches: upcoming, players: {}, created: Date.now() };
      const code = await fb.createCup(fresh, mine?.name || me.name || account.name || 'Me');
      const picks = Object.entries(mine?.picks ?? {}).filter(([id]) => upcoming.some((m) => m.id === id));
      await Promise.all(picks.map(([id, p]) => fb.setPick(code, id, p)));
      add({ ...fresh, id: code, code, owner: account.uid });
      go(code);
    } catch (e) {
      console.error(e);
      push(t('cup.saveFailed'), 'err');
    } finally {
      setMoving(false);
    }
  };
  const joinLink = () => `${location.origin}${location.pathname}?j=${cup.code}`;
  const invite = () => void share(t('cup.joinText', { cup: cup.name, code: cup.code!, url: joinLink() }));
  const shareTable = async () => void share(tableText(cup, table, done, online ? joinLink() : link(cup, me.id)));

  return (
    <div className="flex flex-col gap-4">
      <BackBar title={cup.name} />
      {over && (
        <section className="pop flex flex-col items-center gap-2 rounded-2xl border border-chalk/50 bg-gradient-to-b from-chalk/15 to-panel px-4 py-6 text-center">
          <Trophy size={36} className="text-chalk" />
          <div className="display text-xl font-semibold">{top.length > 1 ? t('cup.tie', { names: top.map((s) => s.name).join(' & ') }) : t('cup.winner', { name: top[0].name })}</div>
          <div className="text-sm text-muted">
            {t('cup.over', { pts: cup.mode === 'odds' ? table[0].points.toFixed(2) : table[0].points })}
            {top.some((s) => s.id === myId) ? ` ${t('cup.youWon')}` : ''}
          </div>
          <div className="mt-2 flex w-full max-w-sm gap-2">
            <Button variant="primary" className="flex-1" onClick={() => go('new', { name: nextRound(cup.name), mode: cup.mode })}>
              {t('cup.rematch')}
            </Button>
            <Button variant="outline" onClick={shareTable}>
              <Share2 size={16} /> {t('cup.shareTable')}
            </Button>
          </div>
        </section>
      )}
      <div className="-mt-2 flex items-center gap-2 text-sm text-muted">
        {cup.mode === 'odds' ? <Zap size={15} className="text-warn" /> : <Target size={15} className="text-chalk" />}
        <span>{t(cup.mode === 'odds' ? 'cup.modeOddsShort' : 'cup.modeScoreShort')}</span>
      </div>

      {online && !over && (
        <section className="rounded-2xl border border-line bg-panel p-4">
          <div className="flex items-start gap-3">
            <Radio size={20} className="mt-0.5 shrink-0 text-win" />
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-semibold">{others.length === 1 ? t('cup.withFriend') : others.length ? t('cup.withFriends', { n: others.length }) : t('cup.inviteTitle')}</div>
              <div className="text-muted">{t('cup.liveHelp')}</div>
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <Button variant="primary" className="flex-1" onClick={invite}>
              <Share2 size={16} /> {t('cup.invite')}
            </Button>
            <Button
              variant="outline"
              aria-label={t('cup.copyCode')}
              onClick={() => {
                void navigator.clipboard?.writeText(cup.code!).catch(() => {});
                push(t('cup.codeCopied', { code: cup.code! }));
              }}
            >
              <span className="num tracking-wider">{cup.code}</span> <Copy size={14} />
            </Button>
          </div>
          {account && <InviteFriends cup={cup} />}
          {!account && (
            <div className="mt-3">
              <LoginCard text={t('cup.loginToPlay')} />
            </div>
          )}
        </section>
      )}
      {!online && !over && (
        <section className="rounded-2xl border border-chalk/50 bg-chalk/5 p-4">
          <div className="flex items-start gap-3">
            <Radio size={20} className="mt-0.5 shrink-0 text-chalk" />
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-semibold">{t('cup.oldTitle')}</div>
              <div className="text-muted">{upcoming.length ? t('cup.oldText') : t('cup.oldDone')}</div>
            </div>
          </div>
          {upcoming.length > 0 && (
            <Button variant="primary" className="mt-3 w-full" disabled={moving} onClick={() => void makeLive()}>
              {moving ? '…' : t('cup.makeLive')}
            </Button>
          )}
        </section>
      )}
      <section className={cx('rounded-2xl border p-4', unsent ? 'border-chalk/50 bg-chalk/5' : 'border-line bg-panel', (over || online) && 'hidden')}>
        <div className="flex items-start gap-3">
          <Users size={20} className="mt-0.5 shrink-0 text-chalk" />
          <div className="min-w-0 flex-1 text-sm">
            <div className="font-semibold">{unsent ? t('cup.sendTitle') : others.length === 1 ? t('cup.withFriend') : others.length ? t('cup.withFriends', { n: others.length }) : t('cup.inviteTitle')}</div>
            <div className="text-muted">{unsent ? t('cup.sendText') : t('cup.inviteHelp')}</div>
          </div>
        </div>
        <div className="mt-3 flex gap-2">
          <Button variant="outline" className="flex-1" onClick={sendPicks}>
            <Share2 size={16} /> {mine && Object.keys(mine.picks).length ? t('cup.sendPicks') : t('cup.invite')}
          </Button>
          {done > 0 && (
            <Button variant="outline" onClick={shareTable}>
              <Trophy size={16} /> {t('cup.shareTable')}
            </Button>
          )}
        </div>
      </section>

      {table.length > 0 && (
        <section className="rounded-2xl border border-line bg-panel">
          <h2 className="display px-4 pt-4 text-[15px] font-semibold">{t('cup.table', { done, total: cup.matches.length })}</h2>
          <ol className="px-2 py-2">
            {table.map((s, i) => (
              <li key={s.id} className={cx('flex items-center gap-3 rounded-lg px-2 py-2', s.id === myId && 'bg-raise/60')}>
                <span className={cx('num w-6 text-center text-sm font-bold', i === 0 && done > 0 ? 'text-chalk' : 'text-faint')}>{i + 1}</span>
                <span className="min-w-0 flex-1 truncate">
                  {s.name}
                  {s.id === myId && <span className="text-faint"> ({t('cup.you')})</span>}
                </span>
                <span className="text-xs text-faint">{cup.mode === 'odds' ? t('cup.hitsOdds', { n: s.hits }) : t('cup.hitsScore', { n: s.hits })}</span>
                <span className="num w-14 text-right font-semibold">{cup.mode === 'odds' ? s.points.toFixed(2) : s.points}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="rounded-2xl border border-line bg-panel">
        <h2 className="display px-4 pt-4 text-[15px] font-semibold">{t('cup.yourPicks')}</h2>
        <ul className="divide-y divide-line px-4">
          {cup.matches.map((m) => (
            <MatchRow key={m.id} cup={cup} m={m} me={myId} now={now} r={res[m.id]} fx={fx[m.id]} liveScore={liveOf(m.id)?.score} minute={liveOf(m.id)?.minute} onPick={(p) => onPick(m.id, p)} />
          ))}
        </ul>
      </section>

      <button onClick={() => setConfirmDel(true)} className="mx-auto mt-2 inline-flex items-center gap-1.5 text-sm text-faint hover:text-loss">
        <Trash2 size={14} /> {t('cup.delete')}
      </button>

      <Dialog open={ask} onClose={() => setAsk(false)} title={t('cup.yourName')}>
        <p className="mb-3 text-sm text-muted">{t('cup.yourNameHint')}</p>
        <Input autoFocus value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} placeholder="Alex" maxLength={24} />
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => setAsk(false)}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!nameDraft.trim()}
            onClick={() => {
              setName(nameDraft);
              setAsk(false);
              void sendPicks();
            }}
          >
            {t('common.save')}
          </Button>
        </div>
      </Dialog>
      <Dialog open={confirmDel} onClose={() => setConfirmDel(false)} title={t('cup.deleteTitle')}>
        <p className="text-sm text-muted">{t('cup.deleteText')}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => setConfirmDel(false)}>{t('common.cancel')}</Button>
          <Button
            variant="danger"
            onClick={() => {
              go(null);
              remove(cup.id);
              // a live cup: my name and picks leave it too
              if (cup.code && account) void cloud().then((fb) => fb.leaveCup(cup.code!)).catch(() => {});
            }}
          >
            {t('cup.delete')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

function MatchRow({
  cup,
  m,
  me,
  now,
  r,
  fx,
  liveScore,
  minute,
  onPick,
}: {
  cup: Cup;
  m: CupMatch;
  me: string;
  now: number;
  r: Outcome;
  fx?: Fixture;
  liveScore?: { home: number; away: number };
  minute?: number;
  onPick: (p: string | undefined) => void;
}) {
  const { t, f } = useI18n();
  const kick = fx?.kickoff ?? m.k;
  const started = m.k <= now || (!!fx && fx.status !== 'scheduled');
  const mine = cup.players[me]?.picks[m.id];
  const myPts = points(cup, m, mine, r);
  const home = fx?.home.name ?? m.h;
  const away = fx?.away.name ?? m.a;
  const score = r.state === 'done' ? { home: r.h, away: r.a } : liveScore;
  const others = Object.entries(cup.players).filter(([id]) => id !== me);
  const othersPicked = others.filter(([, e]) => e.picks[m.id]).length;
  const label = (p: string) => (cup.mode === 'odds' ? (p === 'H' ? home : p === 'A' ? away : t('daily.draw')) : p.replace('-', '–'));

  return (
    <li className="py-3">
      <div className="mb-2 flex items-center gap-2 text-xs text-muted">
        {fx && <span className="h-1.5 w-1.5 rounded-full" style={{ background: LEAGUE[fx.league].color }} />}
        <span>
          {f.dayShort(kick)} · {f.time(kick)}
        </span>
        {r.state === 'void' && <span className="text-warn">· {t('daily.void')}</span>}
        {score && (
          <span className="num font-semibold text-ink">
            · {score.home}–{score.away}
            {r.state !== 'done' && minute !== undefined && <span className="ml-1 font-normal text-loss">{f.minute(minute)}</span>}
          </span>
        )}
        {myPts !== undefined && mine && <PointsBadge pts={myPts} mode={cup.mode} />}
      </div>
      {cup.mode === 'odds' ? (
        <div className="grid grid-cols-3 gap-1.5">
          {(['H', 'D', 'A'] as const).map((s, i) => {
            const chosen = mine === s;
            const tone = chosen && myPts !== undefined ? (myPts > 0 ? 'border-win bg-win/15 text-win' : 'border-loss bg-loss/15 text-loss') : chosen ? 'border-chalk bg-chalk text-chalk-ink' : 'border-line';
            return (
              <button key={s} disabled={started} onClick={() => onPick(chosen ? undefined : s)} className={cx('flex h-12 min-w-0 flex-col items-center justify-center rounded-lg border px-1.5 text-sm transition-colors', tone, started && !chosen && 'opacity-50', !started && !chosen && 'hover:border-line2')}>
                <span className="w-full truncate text-center font-medium">{s === 'D' ? t('daily.draw') : s === 'H' ? home : away}</span>
                <span className={cx('num text-xs', chosen ? '' : 'text-muted')}>{m.o ? f.odds(m.o[i]) : '–'}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <ScorePick home={home} away={away} value={mine} disabled={started} onChange={onPick} tone={mine && myPts !== undefined ? (myPts === 3 ? 'win' : myPts === 1 ? 'part' : 'loss') : undefined} />
      )}
      {others.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
          {started ? (
            others.map(([id, e]) => {
              const p = e.picks[m.id];
              const pts = points(cup, m, p, r);
              return (
                <span key={id}>
                  {e.name}: <span className="text-ink">{p ? label(p) : '–'}</span>
                  {pts !== undefined && p && <span className={cx('ml-1 font-semibold', pts > 0 ? 'text-win' : 'text-faint')}>+{cup.mode === 'odds' ? pts.toFixed(2) : pts}</span>}
                </span>
              );
            })
          ) : (
            <span className="inline-flex items-center gap-1">
              <Lock size={11} /> {others.length === 1 ? t('cup.hiddenOne') : t('cup.hidden', { n: othersPicked, total: others.length })}
            </span>
          )}
        </div>
      )}
    </li>
  );
}

function PointsBadge({ pts, mode }: { pts: number; mode: CupMode }) {
  return <span className={cx('num ml-auto rounded-full px-2 py-0.5 text-xs font-bold', pts > 0 ? 'bg-win/15 text-win' : 'bg-raise text-faint')}>+{mode === 'odds' ? pts.toFixed(2) : pts}</span>;
}

const GOALS = Array.from({ length: 10 }, (_, i) => i);

function ScorePick({ home, away, value, disabled, onChange, tone }: { home: string; away: string; value?: string; disabled: boolean; onChange: (p: string | undefined) => void; tone?: 'win' | 'part' | 'loss' }) {
  const [h, a] = value ? value.split('-').map(Number) : [undefined, undefined];
  const set = (side: 0 | 1, v: string) => {
    if (v === '') return onChange(undefined);
    const n = Number(v);
    onChange(side === 0 ? `${n}-${a ?? 0}` : `${h ?? 0}-${n}`);
  };
  const box = cx(
    'num h-11 w-14 shrink-0 appearance-none rounded-lg border bg-bg text-center text-lg font-semibold disabled:opacity-60',
    tone === 'win' ? 'border-win text-win' : tone === 'part' ? 'border-warn text-warn' : tone === 'loss' ? 'border-loss text-loss' : value ? 'border-chalk' : 'border-line2',
  );
  const sel = (side: 0 | 1, v: number | undefined, name: string) => (
    <select aria-label={name} disabled={disabled} value={v ?? ''} onChange={(e) => set(side, e.target.value)} className={box} style={{ textAlignLast: 'center' }}>
      <option value="">–</option>
      {GOALS.map((g) => (
        <option key={g} value={g}>
          {g}
        </option>
      ))}
    </select>
  );
  return (
    <div className="grid grid-cols-[1fr_auto_auto_auto_1fr] items-center gap-2">
      <span className="min-w-0 truncate text-right text-sm font-medium">{home}</span>
      {sel(0, h, home)}
      <span className="text-faint">–</span>
      {sel(1, a, away)}
      <span className="min-w-0 truncate text-sm font-medium">{away}</span>
    </div>
  );
}


// ---------- joining a live cup ----------

function JoinCup({ code }: { code: string }) {
  const { t, f } = useI18n();
  const push = useToasts((s) => s.push);
  const go = useFriendsNav((s) => s.go);
  const add = useCups((s) => s.add);
  const me = useCups((s) => s.me);
  const setName = useCups((s) => s.setName);
  const status = useAccount((s) => s.status);
  const [cup, setCup] = useState<Cup | null | undefined>(undefined);
  const [name, setNameDraft] = useState(me.name);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void cloud()
      .then((fb) => fb.fetchCup(code))
      .then((c) => alive && setCup(c), () => alive && setCup(null));
    return () => void (alive = false);
  }, [code]);
  useEffect(() => setNameDraft((n) => n || me.name), [me.name]);

  const join = async () => {
    if (!cup) return;
    setBusy(true);
    try {
      if (name.trim() !== me.name) setName(name);
      const fb = await cloud();
      await fb.joinCup(code, name.trim());
      add(cup);
      go(code);
    } catch (e) {
      console.error(e);
      push(t('cup.saveFailed'), 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <BackBar title={t('cup.joinTitle')} />
      {cup === undefined && <p className="py-10 text-center text-muted">…</p>}
      {cup === null && <p className="rounded-2xl border border-line bg-panel p-5 text-sm text-muted">{t('cup.notFound', { code })}</p>}
      {cup && (
        <section className="rounded-2xl border border-line bg-panel p-5">
          <div className="flex items-center gap-3">
            <ModeIcon mode={cup.mode} />
            <div className="min-w-0">
              <div className="display truncate text-lg font-semibold">{cup.name}</div>
              <div className="text-sm text-muted">{t(cup.mode === 'odds' ? 'cup.modeOddsShort' : 'cup.modeScoreShort')}</div>
            </div>
          </div>
          <ul className="my-4 flex flex-col gap-1 text-sm">
            {cup.matches.slice(0, 5).map((m) => (
              <li key={m.id} className="flex justify-between gap-3">
                <span className="truncate">
                  {m.h} – {m.a}
                </span>
                <span className="num shrink-0 text-muted">{f.dayShort(m.k)}</span>
              </li>
            ))}
            {cup.matches.length > 5 && <li className="text-muted">{t('cup.andMore', { n: cup.matches.length - 5 })}</li>}
          </ul>
          {status === 'in' ? (
            <div className="flex flex-col gap-3">
              <Field label={t('cup.yourName')} hint={t('cup.yourNameHint')}>
                <Input value={name} onChange={(e) => setNameDraft(e.target.value)} placeholder="Alex" maxLength={24} />
              </Field>
              <Button variant="primary" disabled={!name.trim() || busy} onClick={() => void join()}>
                {busy ? '…' : t('cup.join')}
              </Button>
            </div>
          ) : (
            <LoginCard text={t('cup.loginToJoin')} />
          )}
        </section>
      )}
    </div>
  );
}

function SignInGate({ loading }: { loading: boolean }) {
  const { t } = useI18n();
  return (
    <section className="flex flex-col items-center gap-3 rounded-2xl border border-line bg-panel px-5 py-8 text-center">
      <Users size={36} className="text-chalk" />
      <h2 className="display text-xl font-semibold">{t('cup.gateTitle')}</h2>
      <p className="max-w-md text-sm text-muted">{t('cup.gateText')}</p>
      <ul className="my-1 flex max-w-md flex-col gap-2 text-left text-sm">
        {[t('cup.gate1'), t('cup.gate2'), t('cup.gate3')].map((x, i) => (
          <li key={i} className="flex gap-2">
            <Check size={16} className="mt-0.5 shrink-0 text-win" />
            <span>{x}</span>
          </li>
        ))}
      </ul>
      <GoogleButton disabled={loading} onClick={() => void logIn().catch(() => {})} />
      <p className="text-xs text-faint">{t('cup.gateFree')}</p>
    </section>
  );
}

export function LoginCard({ text }: { text: string }) {
  const status = useAccount((s) => s.status);
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-line bg-panel p-4 sm:flex-row sm:items-center">
      <p className="min-w-0 flex-1 text-sm text-muted">{text}</p>
      <GoogleButton disabled={status === 'loading'} onClick={() => void logIn().catch(() => {})} />
    </div>
  );
}
