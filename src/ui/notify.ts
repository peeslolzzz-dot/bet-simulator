// Notifications: goals in matches you have a prediction on or whose team you follow, your
// predictions settling, and your teams kicking off within the hour. They come from the app itself
// (no server), so they arrive while Pitchwise is open or in a background tab; when the page is
// on screen a toast shows the same text instead.
import { useEffect, useRef } from 'react';
import type { Bet, Fixture, LiveInfo } from '../core/types';
import { useLive } from '../data/liveFeed';
import { i18nFor } from '../i18n';
import { useSettings } from '../state/settings';
import { useToasts } from './kit';

export const notifySupported = () => typeof window !== 'undefined' && 'Notification' in window;

/** Asks for permission and turns notifications on. Returns whether they are on. */
export async function enableNotifications(): Promise<boolean> {
  if (!notifySupported()) return false;
  const p = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  useSettings.getState().set({ notify: p === 'granted' });
  return p === 'granted';
}

const seen = new Set<string>(JSON.parse(localStorage.getItem('pw:notified') ?? '[]'));
function once(key: string) {
  if (seen.has(key)) return false;
  seen.add(key);
  localStorage.setItem('pw:notified', JSON.stringify([...seen].slice(-300)));
  return true;
}

export async function notify(title: string, body: string, tag: string) {
  if (!useSettings.getState().notify) return;
  if (document.visibilityState === 'visible' || !notifySupported() || Notification.permission !== 'granted') {
    useToasts.getState().push(`${title} · ${body}`);
    return;
  }
  const opts: NotificationOptions = { body, tag, icon: './icon-192.png', badge: './icon-192.png' };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) return void (await reg.showNotification(title, opts));
  } catch {
    /* fall through */
  }
  try {
    new Notification(title, opts);
  } catch {
    /* some phones only allow notifications from the service worker */
  }
}

/** A prediction just settled. */
export function notifySettled(bet: Bet) {
  if (!once(`bet:${bet.id}`)) return;
  const { t, f } = i18nFor(useSettings.getState().lang);
  const teams = [...new Set(bet.legs.map((l) => l.home))].slice(0, 3).join(', ');
  const title = bet.outcome === 'won' ? t('notify.won', { amount: f.kr(bet.ret ?? 0) }) : bet.outcome === 'lost' ? t('notify.lost') : t('notify.void');
  void notify(title, teams, `bet:${bet.id}`);
}

/** Watches the live scores and the clock while the app runs. */
export function useNotifications(fixtures: Fixture[], bets: Bet[] | undefined, now: number) {
  const on = useSettings((s) => s.notify);
  const favs = useSettings((s) => s.favs);
  const ref = useRef({ fixtures, bets, favs });
  ref.current = { fixtures, bets, favs };

  // goals
  useEffect(() => {
    if (!on) return;
    return useLive.subscribe((s, prev) => {
      const { fixtures, bets, favs } = ref.current;
      const mine = new Set((bets ?? []).filter((b) => b.status === 'open').flatMap((b) => b.legs.map((l) => l.fixtureId)));
      for (const [id, live] of Object.entries(s.map) as [string, LiveInfo][]) {
        const before = prev.map[id];
        if (!before) continue;
        const goals = live.score.home + live.score.away;
        if (goals <= before.score.home + before.score.away) continue;
        const fx = fixtures.find((x) => x.id === id);
        if (!fx || !(mine.has(id) || favs.includes(fx.home.name) || favs.includes(fx.away.name))) continue;
        if (!once(`goal:${id}:${live.score.home}-${live.score.away}`)) continue;
        const { t, f } = i18nFor(useSettings.getState().lang);
        const scorer = live.score.home > before.score.home ? fx.home.name : fx.away.name;
        void notify(t('notify.goal', { team: scorer }), `${fx.home.name} ${live.score.home}–${live.score.away} ${fx.away.name} · ${f.minute(live.minute)}`, `goal:${id}`);
      }
    });
  }, [on]);

  // your teams kick off within the hour
  useEffect(() => {
    if (!on || !favs.length) return;
    const { t } = i18nFor(useSettings.getState().lang);
    for (const fx of fixtures) {
      const lead = fx.kickoff - now;
      if (fx.status !== 'scheduled' || lead <= 0 || lead > 60 * 60_000) continue;
      if (!favs.includes(fx.home.name) && !favs.includes(fx.away.name)) continue;
      if (!once(`ko:${fx.id}`)) continue;
      void notify(t('notify.kickoff', { min: Math.max(1, Math.round(lead / 60_000)) }), `${fx.home.name} – ${fx.away.name}`, `ko:${fx.id}`);
    }
  }, [on, favs, fixtures, now]);
}
