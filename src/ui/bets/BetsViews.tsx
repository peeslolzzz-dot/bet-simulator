import { History, Timer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { LEAGUES } from '../../core/leagues';
import { betCategory } from '../../core/stats';
import type { Bet, Fixture } from '../../core/types';
import { useI18n } from '../../i18n';
import { Button, Empty, Select } from '../kit';
import { BetCard } from './BetCard';

export function ActiveView({ bets, lookup, now }: { bets: Bet[]; lookup: Map<string, Fixture>; now: number }) {
  const { t, f } = useI18n();
  const open = bets.filter((b) => b.status === 'open').sort((a, b) => Math.min(...a.legs.map((l) => l.kickoff)) - Math.min(...b.legs.map((l) => l.kickoff)));
  const atStake = open.reduce((s, b) => s + b.stake, 0);
  const potential = open.reduce((s, b) => s + b.stake * b.odds, 0);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="display text-[28px] leading-tight font-semibold sm:text-[32px]">{t('active.title')}</h1>
        {open.length > 0 && (
          <p className="num text-sm text-muted">
            {open.length} · {t('common.staked')} {f.kr(atStake)} · {t('active.potential')} {f.kr(Math.round(potential * 100) / 100)}
          </p>
        )}
      </div>
      {!open.length ? (
        <Empty icon={<Timer className="text-faint" />}>{t('active.empty')}</Empty>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {open.map((b) => (
            <BetCard key={b.id} bet={b} lookup={lookup} now={now} />
          ))}
        </div>
      )}
    </div>
  );
}

export function HistoryView({ bets, now }: { bets: Bet[]; now: number }) {
  const { t } = useI18n();
  const [result, setResult] = useState('all');
  const [type, setType] = useState('all');
  const [league, setLeague] = useState('all');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(30);

  const list = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return bets
      .filter((b) => b.status === 'settled')
      .filter((b) => result === 'all' || b.outcome === result)
      .filter((b) => type === 'all' || betCategory(b) === type)
      .filter((b) => league === 'all' || b.legs.some((l) => l.league === league))
      .filter((b) => !qq || b.legs.some((l) => `${l.home} ${l.away}`.toLowerCase().includes(qq)))
      .sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0));
  }, [bets, result, type, league, q]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="display text-[28px] leading-tight font-semibold sm:text-[32px]">{t('history.title')}</h1>
        <p className="text-sm text-muted">{t('history.count', { n: list.length })}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Select
          label={t('history.anyResult')}
          value={result}
          onChange={setResult}
          options={[
            { value: 'all', label: t('history.anyResult') },
            { value: 'won', label: t('history.won') },
            { value: 'lost', label: t('history.lost') },
            { value: 'void', label: t('history.void') },
          ]}
        />
        <Select
          label={t('common.type')}
          value={type}
          onChange={setType}
          options={[
            { value: 'all', label: t('common.allTypes') },
            { value: 'single', label: t('market.single') },
            { value: 'acca', label: t('market.acca') },
            { value: 'builder', label: t('market.builder') },
          ]}
        />
        <Select
          label={t('common.league')}
          value={league}
          onChange={setLeague}
          options={[{ value: 'all', label: t('common.allLeagues') }, ...LEAGUES.map((l) => ({ value: l.code, label: l.name }))]}
        />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('common.search')}
          aria-label={t('common.search')}
          className="h-9 min-w-[160px] flex-1 rounded-lg border border-line bg-bg px-3 text-base placeholder:text-faint focus:border-chalk/70 focus:outline-none sm:max-w-xs sm:text-sm"
        />
      </div>
      {!list.length ? (
        <Empty icon={<History className="text-faint" />}>{t('history.empty')}</Empty>
      ) : (
        <>
          <div className="grid gap-3 xl:grid-cols-2">
            {list.slice(0, limit).map((b) => (
              <BetCard key={b.id} bet={b} now={now} />
            ))}
          </div>
          {list.length > limit && (
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => setLimit(limit + 30)}>
                {t('common.showMore')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
