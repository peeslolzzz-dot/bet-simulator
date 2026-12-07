import { Check, Clock, Minus, Share2, X } from 'lucide-react';
import { useState } from 'react';
import { LEAGUE } from '../../core/leagues';
import { legLabelResult } from '../../core/settle';
import { betCategory } from '../../core/stats';
import type { Bet, Fixture, LegResult } from '../../core/types';
import { legLabel, selLabel, useI18n } from '../../i18n';
import { Badge, cx, useToasts } from '../kit';
import { legColor, shareSlip } from './shareSlip';

export function BetCard({ bet, lookup, now, readOnly }: { bet: Bet; lookup?: Map<string, Fixture>; now: number; readOnly?: boolean }) {
  const { t, f, lang } = useI18n();
  const cat = betCategory(bet);
  const settled = bet.status === 'settled';
  const p = (bet.ret ?? 0) - bet.stake;
  const push = useToasts((s) => s.push);
  const [sharing, setSharing] = useState(false);
  const share = async () => {
    setSharing(true);
    const site = /localhost|127\.0\.0\.1/.test(location.hostname) ? 'playpitchwise.com' : location.host;
    try {
      const r = await shareSlip(
        bet,
        {
          title: settled ? t(bet.outcome === 'won' ? 'share.won' : bet.outcome === 'lost' ? 'share.lost' : 'share.void') : cat === 'acca' ? t('share.acca', { n: bet.legs.length }) : t('share.open'),
          legs: bet.legs.map((l) => ({
            label: legLabel(t, l, lang),
            match: `${l.home} – ${l.away}`,
            odds: f.odds(l.odds),
            result: !l.result ? undefined : l.result === 'W' || l.result === 'HW' ? 'W' : l.result === 'L' || l.result === 'HL' ? 'L' : 'V',
            color: legColor(l.league),
            score: l.score ? `${l.score.home}–${l.score.away}` : undefined,
          })),
          stake: [t('common.stake'), f.kr(bet.stake)],
          odds: [t('common.odds'), f.odds(bet.odds)],
          ret: settled ? [t('common.return'), f.kr(bet.ret ?? 0)] : [t('share.potential'), f.kr(Math.round(bet.stake * bet.odds * 100) / 100)],
          outcome: bet.outcome,
          footer: t('share.footer'),
          site,
        },
        `${t('share.caption')} https://${site}`,
      );
      if (r === 'downloaded') push(t('share.saved'));
    } finally {
      setSharing(false);
    }
  };
  return (
    <article className="rounded-2xl border border-line bg-panel">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Badge tone={cat === 'builder' ? 'chalk' : cat === 'acca' ? 'info' : 'muted'}>
            {cat === 'acca' ? `${t('market.acca')} · ${bet.legs.length}` : cat === 'builder' ? t('market.builder') : t('market.single')}
          </Badge>
          <span className="num text-xs text-faint">{t('active.placed', { time: f.dateTime(bet.placedAt) })}</span>
        </div>
        <div className="flex items-center gap-2">
          {settled ? (
            <Badge tone={bet.outcome === 'won' ? 'win' : bet.outcome === 'lost' ? 'loss' : 'muted'}>
              {bet.outcome === 'won' ? t('history.won') : bet.outcome === 'lost' ? t('history.lost') : t('history.void')}
            </Badge>
          ) : null}
          {!readOnly && (
            <button
              onClick={share}
              disabled={sharing}
              className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-muted hover:border-line2 hover:text-ink disabled:opacity-50"
            >
              <Share2 size={13} />
              {t('share.button')}
            </button>
          )}
        </div>
      </header>
      <ul className="divide-y divide-line">
        {bet.legs.map((l, i) => {
          const fx = lookup?.get(l.fixtureId);
          const live = !l.result && (fx?.status === 'live' || (now >= l.kickoff && !fx));
          return (
            <li key={i} className="flex items-start gap-3 px-4 py-2.5">
              <LegIcon r={l.result} waiting={!l.result && now >= l.kickoff} />
              <div className="min-w-0 flex-1">
                {l.sels.length > 1 ? (
                  // a Bet Builder: every pick on its own line, never cut off
                  <ul className="flex flex-col gap-0.5 font-medium">
                    {l.sels.map((x, j) => (
                      <li key={j} className="flex items-start gap-1.5 break-words">
                        <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-muted" />
                        <span className="min-w-0">{selLabel(t, x.key, l.home, l.away, lang, x.name)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="font-medium break-words">{legLabel(t, l, lang)}</div>
                )}
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: LEAGUE[l.league].color }} />
                  <span className="truncate">
                    {l.home} – {l.away}
                  </span>
                  {l.score ? (
                    <span className="num font-semibold text-ink">
                      {l.score.home}–{l.score.away}
                    </span>
                  ) : fx?.live ? (
                    <span className="num font-semibold text-win">
                      {fx.live.halfTime ? t('live.ht') : f.minute(fx.live.minute)} · {fx.live.score.home}–{fx.live.score.away}
                    </span>
                  ) : (
                    <span className="num">{live ? t('active.waiting') : f.dateTime(l.kickoff)}</span>
                  )}
                  {l.inplay && <span className="num">· {t('live.at', { minute: f.minute(l.inplay.minute), score: `${l.inplay.score.home}–${l.inplay.score.away}` })}</span>}
                  {l.result && l.result !== 'W' && l.result !== 'L' && <span>· {t(resultKey(l.result))}</span>}
                </div>
              </div>
              <span className="display num shrink-0 font-semibold">{f.odds(l.odds)}</span>
            </li>
          );
        })}
      </ul>
      <footer className="grid grid-cols-3 gap-2 border-t border-line px-4 py-2.5 text-sm">
        <div>
          <div className="text-xs text-muted">{t('common.stake')}</div>
          <div className="display num font-semibold">{f.kr(bet.stake)}</div>
        </div>
        <div>
          <div className="text-xs text-muted">{t('common.odds')}</div>
          <div className="display num font-semibold">{f.odds(bet.odds)}</div>
        </div>
        <div className="text-right">
          <div className="text-xs text-muted">{settled ? t('common.return') : t('active.potential')}</div>
          <div className={cx('display num font-semibold', settled && (p > 0 ? 'text-win' : p < 0 ? 'text-loss' : ''))}>
            {settled ? f.kr(bet.ret ?? 0) : f.kr(Math.round(bet.stake * bet.odds * 100) / 100)}
          </div>
          {settled && <div className={cx('num text-xs', p > 0 ? 'text-win' : p < 0 ? 'text-loss' : 'text-muted')}>{f.krSigned(p)}</div>}
        </div>
      </footer>
    </article>
  );
}

function resultKey(r: LegResult) {
  const l = legLabelResult(r);
  return l === 'half-won' ? 'history.halfWon' : l === 'half-lost' ? 'history.halfLost' : l === 'void' ? 'history.void' : l === 'won' ? 'history.won' : 'history.lost';
}

function LegIcon({ r, waiting }: { r?: LegResult; waiting: boolean }) {
  const base = 'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full';
  if (!r) return <span className={cx(base, waiting ? 'bg-warn/15 text-warn' : 'bg-raise text-faint')}>{<Clock size={12} />}</span>;
  if (r === 'W' || r === 'HW') return <span className={cx(base, 'bg-win/15 text-win')}><Check size={13} strokeWidth={3} /></span>;
  if (r === 'L' || r === 'HL') return <span className={cx(base, 'bg-loss/15 text-loss')}><X size={13} strokeWidth={3} /></span>;
  return <span className={cx(base, 'bg-raise text-muted')}><Minus size={13} strokeWidth={3} /></span>;
}
