// The daily challenge card at the top of the match list: five matches, one pick each, a score
// out of five to share (src/core/challenge.ts).
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronDown, Flame, Share2 } from 'lucide-react';
import { useState } from 'react';
import { challengeDay, challengeNumber, marks, shareText, streak, type Challenges, type Mark, type Pick } from '../../core/challenge';
import { LEAGUE } from '../../core/leagues';
import type { Fixture } from '../../core/types';
import { db, kvGet } from '../../data/db';
import { useLive } from '../../data/liveFeed';
import { useI18n } from '../../i18n';
import { useDaily } from '../../state/daily';
import { cx, useToasts } from '../kit';

export function DailyChallenge({ now }: { now: number }) {
  const { t, f } = useI18n();
  const push = useToasts((s) => s.push);
  const challenges = useLiveQuery(() => kvGet<Challenges>('robot:challenges'), [Math.floor(now / 300_000)]);
  const today = challengeDay(now);
  const days = Object.keys(challenges ?? {}).filter((d) => d <= today).sort();
  const day = days.at(-1);
  const ids = (day && challenges?.[day]) || [];
  const fixtures = useLiveQuery(() => (ids.length ? db.fixtures.bulkGet(ids) : Promise.resolve([] as (Fixture | undefined)[])), [ids.join(','), Math.floor(now / 60_000)]);
  const all = useDaily((s) => s.picks);
  const choose = useDaily((s) => s.pick);
  const live = useLive((s) => s.map);
  const picks = (day && all[day]) || {};
  const [open, setOpen] = useState<boolean | null>(null);
  if (!day || !fixtures?.length) return null;

  const m = marks(fixtures, picks, now);
  const total = m.filter((x) => x !== 'void').length;
  const picked = fixtures.filter((x) => x && picks[x.id]).length;
  const done = m.every((x) => x !== 'open');
  const wins = m.filter((x) => x === 'win').length;
  const played = (d: string) => Object.keys(all[d] ?? {}).length > 0;
  const run = streak(played(today) ? days : days.filter((d) => d !== today), played);
  const expanded = open ?? !done;

  const share = async () => {
    const text = shareText(day, m, location.host || 'playpitchwise.com');
    try {
      if (navigator.share) return void (await navigator.share({ text }));
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
    await navigator.clipboard?.writeText(text).catch(() => {});
    push(t('daily.copied'));
  };

  return (
    <section className="rounded-2xl border border-chalk/40 bg-panel">
      <button onClick={() => setOpen(!expanded)} className="flex w-full items-center gap-3 px-4 py-3 text-left" aria-expanded={expanded}>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="display font-semibold">{t('daily.title')}</span>
            <span className="num text-xs text-faint">#{challengeNumber(day)}</span>
            {run > 1 && (
              <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-warn">
                <Flame size={13} /> {t('daily.streak', { n: run })}
              </span>
            )}
          </div>
          <div className="text-xs text-muted">
            {done ? t('daily.score', { n: wins, total }) : picked < total ? t('daily.picked', { n: picked, total: fixtures.length }) : t('daily.waiting')}
          </div>
        </div>
        <Squares m={m} picked={fixtures.map((x) => !!(x && picks[x.id]))} />
        <ChevronDown size={16} className={cx('shrink-0 text-faint transition-transform', expanded && 'rotate-180')} />
      </button>
      {expanded && (
        <div className="border-t border-line px-4 pt-2 pb-4">
          {picked === 0 && <p className="mb-2 text-sm text-muted">{t('daily.intro')}</p>}
          <ul className="divide-y divide-line">
            {fixtures.map((fx, i) =>
              fx ? <Row key={fx.id} fx={fx} pick={picks[fx.id]} mark={m[i]} now={now} live={live[fx.id]} onPick={(p) => choose(day, fx.id, p)} timeLabel={f.time(fx.kickoff)} /> : null,
            )}
          </ul>
          {done && (
            <button onClick={share} className="mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-chalk font-semibold text-chalk-ink">
              <Share2 size={16} /> {t('daily.share')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

const SQUARE: Record<Mark, string> = { win: 'bg-win', loss: 'bg-loss', void: 'bg-line2', open: 'bg-raise', missed: 'bg-raise' };
function Squares({ m, picked }: { m: Mark[]; picked: boolean[] }) {
  return (
    <div className="flex gap-1" aria-hidden>
      {m.map((x, i) => (
        <span key={i} className={cx('h-3 w-3 rounded-[3px]', x === 'open' && picked[i] ? 'bg-chalk/60' : SQUARE[x])} />
      ))}
    </div>
  );
}

function Row({ fx, pick, mark, now, live, onPick, timeLabel }: { fx: Fixture; pick?: Pick; mark: Mark; now: number; live?: { minute: number; score: { home: number; away: number } }; onPick: (p: Pick) => void; timeLabel: string }) {
  const { t, f } = useI18n();
  const started = fx.kickoff <= now || fx.status !== 'scheduled';
  const score = fx.score ?? live?.score;
  const opts: [Pick, string][] = [
    ['H', fx.home.name],
    ['D', t('daily.draw')],
    ['A', fx.away.name],
  ];
  return (
    <li className="py-2.5">
      <div className="mb-1.5 flex items-center gap-2 text-xs text-muted">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: LEAGUE[fx.league].color }} />
        <span>{LEAGUE[fx.league].name}</span>
        <span className="num">· {mark === 'void' ? t('daily.void') : score ? `${score.home}–${score.away}${live && fx.status !== 'finished' ? ` · ${f.minute(live.minute)}` : ''}` : started ? t('daily.locked') : timeLabel}</span>
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] gap-1.5">
        {opts.map(([p, label]) => {
          const chosen = pick === p;
          const tone = chosen && mark === 'win' ? 'border-win bg-win/15 text-win' : chosen && mark === 'loss' ? 'border-loss bg-loss/15 text-loss' : chosen ? 'border-chalk bg-chalk text-chalk-ink' : 'border-line text-ink';
          return (
            <button
              key={p}
              disabled={started}
              onClick={() => onPick(p)}
              className={cx('h-10 min-w-0 truncate rounded-lg border px-2 text-sm font-medium transition-colors', p === 'D' && 'px-3', tone, !started && !chosen && 'hover:border-line2', started && !chosen && 'opacity-50')}
            >
              {label}
            </button>
          );
        })}
      </div>
    </li>
  );
}
