import { AlertTriangle, Layers, Trash2, X } from 'lucide-react';
import { pushGame } from '../../cloud/account';
import { useEffect, useMemo, useState } from 'react';
import { LEAGUE } from '../../core/leagues';
import { buildLeg, combine, MAX_ACCA_LEGS, MAX_ACCA_ODDS, MIN_STAKE, parseProb, parseStake, round2 } from '../../core/slipcalc';
import type { Bet, BetLeg, Fixture } from '../../core/types';
import { INPLAY_ACCEPT_DELAY_MS } from '../../core/inplay';
import { liveFixture, pollLive, useLive } from '../../data/liveFeed';
import { checkLimits, placeBets, todayUsage, type DayUsage } from '../../data/sync';
import { playerName, selLabel, useI18n } from '../../i18n';
import { nowFor, useSettings } from '../../state/settings';
import { useSlip } from '../../state/slip';
import { Badge, Button, Empty, Segmented, cx, useToasts } from '../kit';

const QUICK = [50, 100, 200, 500];

export function SlipView({ lookup, now, balance, onPlaced }: { lookup: Map<string, Fixture>; now: number; balance: number; onPlaced?: () => void }) {
  const { t, f, lang } = useI18n();
  const slip = useSlip();
  const mode = useSettings((s) => s.mode);
  const limits = useSettings((s) => s.limits);
  const push = useToasts((s) => s.push);
  const [usage, setUsage] = useState<DayUsage>({ bets: 0, stake: 0, minutes: 0 });
  const [busy, setBusy] = useState(false);
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
    todayUsage(mode, now).then(setUsage);
  }, [mode, now, slip.items.length, busy]);

  const calcs = useMemo(() => slip.items.map((it) => ({ item: it, c: buildLeg(it, lookup.get(it.fixtureId), now) })), [slip.items, lookup, now]);
  const legs = calcs.map((x) => x.c.leg).filter((l): l is NonNullable<typeof l> => !!l);
  const anyError = calcs.some((x) => x.c.error);
  // live prices move all the time: the slip shows the move and places at the current price
  const anyChanged = calcs.some((x) => x.c.changed && !x.c.leg?.inplay);
  const isAcca = slip.mode === 'acca' && slip.items.length > 1;

  // Build the predictions that would be placed
  const drafts: Omit<Bet, 'id' | 'profile' | 'placedAt' | 'status'>[] = useMemo(() => {
    if (anyError) return [];
    if (isAcca) {
      const stake = parseStake(slip.accaStake);
      const c = combine(legs);
      return stake ? [{ stake, legs, ...c, userProb: parseProb(slip.accaProb) }] : [];
    }
    return legs
      .map((leg) => {
        const stake = parseStake(slip.stakes[leg.fixtureId]);
        const c = combine([leg]);
        return { stake, legs: [leg], ...c, userProb: parseProb(slip.probs[leg.fixtureId]) };
      })
      .filter((d) => d.stake > 0);
  }, [anyError, isAcca, legs, slip.accaStake, slip.accaProb, slip.stakes, slip.probs]);

  const totalStake = round2(drafts.reduce((s, d) => s + d.stake, 0));
  const potential = round2(drafts.reduce((s, d) => s + d.stake * d.odds, 0));
  const acca = isAcca ? combine(legs) : null;

  let block: string | null = null;
  if (anyError) block = null;
  else if (isAcca && legs.length > MAX_ACCA_LEGS) block = t('err.maxLegs');
  else if (isAcca && acca && acca.odds > MAX_ACCA_ODDS) block = t('err.maxOdds');
  else if (!drafts.length) block = t('err.stakeMissing');
  else if (drafts.some((d) => d.stake < MIN_STAKE)) block = t('err.minStake');
  else if (totalStake > balance + 1e-9) block = t('err.balance');
  else {
    const le = checkLimits(limits, usage, drafts);
    if (le) block = t(`err.${le}`);
  }

  const place = async () => {
    if (block || anyError || anyChanged || busy) return;
    setBusy(true);
    try {
      let final = drafts;
      const live = calcs.filter((x) => x.c.leg?.inplay);
      if (live.length) {
        // in play: wait a few seconds, read the live score again, and accept only if nothing
        // happened (no goal, no red card, prices still open)
        setAccepting(true);
        const t0 = Date.now();
        await new Promise((r) => setTimeout(r, INPLAY_ACCEPT_DELAY_MS));
        const base = live.map((x) => lookup.get(x.item.fixtureId)).filter((x): x is Fixture => !!x);
        if (mode === 'live') {
          await pollLive(base);
          if (base.some((fx) => (useLive.getState().map[fx.id]?.at ?? 0) < t0)) await pollLive(base);
        }
        const fresh = new Map<string, BetLeg>();
        for (const x of live) {
          const fx = lookup.get(x.item.fixtureId);
          const c = fx ? (mode === 'live' ? buildLeg(x.item, liveFixture(fx), Date.now()) : buildLeg(x.item, fx, now)) : null;
          const a = x.c.leg!.inplay!,
            b = c?.leg?.inplay;
          if (!c?.leg || !b || b.goals !== a.goals || b.reds !== a.reds || b.score.home !== a.score.home || b.score.away !== a.score.away) {
            push(t('live.moved'), 'err');
            return;
          }
          // the price shown is kept; the later minute is recorded (the void check starts from it)
          fresh.set(x.item.fixtureId, { ...x.c.leg!, inplay: b });
        }
        const swap = (l: BetLeg) => fresh.get(l.fixtureId) ?? l;
        final = drafts.map((d) => ({ ...d, legs: d.legs.map(swap) }));
      }
      const s = useSettings.getState();
      const r = await placeBets(mode, Math.max(now, nowFor(s.mode, s.demoOffset)), final);
      if (r === 'balance') push(t('err.balance'), 'err');
      else {
        push(drafts.length > 1 ? t('slip.placedN', { n: drafts.length }) : t('slip.placed'));
        slip.clear();
        onPlaced?.();
        void pushGame(); // logged in: the prediction shows on the other devices too
      }
    } finally {
      setBusy(false);
      setAccepting(false);
    }
  };

  const acceptAll = () => slip.acceptOdds(Object.fromEntries(calcs.map((x) => [x.item.fixtureId, x.c.current])));

  if (!slip.items.length)
    return (
      <Empty icon={<Layers className="text-faint" />}>
        <p>{t('slip.empty')}</p>
        <p className="mt-2 text-xs text-faint">{t('slip.oneMatch')}</p>
      </Empty>
    );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Segmented
          value={slip.items.length > 1 ? slip.mode : 'single'}
          onChange={slip.setMode}
          options={[
            { value: 'single', label: t('slip.singles') },
            { value: 'acca', label: t('slip.acca'), disabled: slip.items.length < 2 },
          ]}
          className="flex-1"
        />
        <button onClick={slip.clear} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-raise hover:text-loss" title={t('slip.clear')} aria-label={t('slip.clear')}>
          <Trash2 size={16} />
        </button>
      </div>

      <ul className="space-y-2">
        {calcs.map(({ item, c }) => {
          const fx = lookup.get(item.fixtureId);
          const home = c.leg?.home ?? fx?.home.name ?? '';
          const away = c.leg?.away ?? fx?.away.name ?? '';
          const builder = item.keys.length > 1;
          return (
            <li key={item.fixtureId} className={cx('rounded-xl border bg-panel2 p-3', c.error ? 'border-loss/50' : 'border-line')}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-muted">
                    {fx && <span className="h-1.5 w-1.5 rounded-full" style={{ background: LEAGUE[fx.league].color }} />}
                    <span className="truncate">
                      {home} – {away}
                    </span>
                  </div>
                  {fx?.live ? (
                    <div className="num text-xs font-semibold text-win">
                      {t('live.badge')} {fx.live.halfTime ? t('live.ht') : f.minute(fx.live.minute)} · {fx.live.score.home}–{fx.live.score.away}
                    </div>
                  ) : (
                    fx && <div className="num text-xs text-faint">{f.dateTime(fx.kickoff)}</div>
                  )}
                </div>
                <button onClick={() => slip.removeItem(item.fixtureId)} className="-m-1 rounded p-1 text-faint hover:text-ink" aria-label={t('common.remove')}>
                  <X size={16} />
                </button>
              </div>
              {builder && (
                <Badge tone="chalk" className="mt-2">
                  {t('market.builder')}
                </Badge>
              )}
              <ul className="mt-1.5 space-y-1">
                {item.keys.map((k) => (
                  <li key={k} className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{selLabel(t, k, home, away, lang, playerName(fx, k))}</span>
                    <span className="flex items-center gap-2">
                      {!builder && <OddsCell seen={item.seen[k]} cur={c.current[k]} />}
                      {builder && (
                        <button onClick={() => slip.removeKey(item.fixtureId, k)} className="rounded p-0.5 text-faint hover:text-ink" aria-label={t('common.remove')}>
                          <X size={14} />
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {builder && c.current.builder !== undefined && (
                <div className="mt-1.5 flex items-center justify-between border-t border-line pt-1.5 text-sm">
                  <span className="text-muted">{t('detail.builderOdds')}</span>
                  <OddsCell seen={item.seen.builder} cur={c.current.builder} />
                </div>
              )}
              {c.error && (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-loss">
                  <AlertTriangle size={13} /> {t(`err.${c.error}` as any)}
                </p>
              )}
              {!isAcca && c.leg && (
                <StakeRow
                  value={slip.stakes[item.fixtureId] ?? ''}
                  onChange={(v) => slip.setStake(item.fixtureId, v)}
                  prob={slip.probs[item.fixtureId] ?? ''}
                  onProb={(v) => slip.setProb(item.fixtureId, v)}
                  odds={c.leg.odds}
                  fair={c.leg.fair}
                />
              )}
            </li>
          );
        })}
      </ul>

      {isAcca && acca && !anyError && (
        <div className="rounded-xl border border-line bg-panel2 p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted">
              {t('slip.acca')} · {legs.length}
            </span>
            <span className="display num text-lg font-semibold">{f.odds(acca.odds)}</span>
          </div>
          <StakeRow value={slip.accaStake} onChange={slip.setAccaStake} prob={slip.accaProb} onProb={slip.setAccaProb} odds={acca.odds} fair={acca.fair} />
        </div>
      )}

      {anyChanged && !anyError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
          <span>{t('slip.oddsChanged')}</span>
          <Button size="sm" variant="outline" onClick={acceptAll}>
            {t('slip.accept')}
          </Button>
        </div>
      )}

      <div className="space-y-1.5 rounded-xl border border-line bg-bg px-3 py-3 text-sm">
        <Row label={t('slip.totalStake')} value={f.kr(totalStake)} />
        <Row label={t('active.potential')} value={f.kr(potential)} strong />
        <Row label={t('balance')} value={f.kr(balance)} muted />
      </div>

      {block && drafts.length > 0 && <p className="text-sm text-loss">{block}</p>}
      <Button variant="primary" className="w-full" disabled={!!block || anyError || anyChanged || busy} onClick={place}>
        {accepting ? t('live.accepting') : drafts.length > 1 ? t('slip.placeN', { n: drafts.length }) : t('slip.place')}
      </Button>
    </div>
  );
}

function OddsCell({ seen, cur }: { seen?: number; cur?: number }) {
  const { f } = useI18n();
  if (cur === undefined) return <span className="text-faint">–</span>;
  const moved = seen !== undefined && seen !== cur;
  return (
    <span className="display num flex items-center gap-1.5 font-semibold">
      {moved && <span className="text-xs text-faint line-through">{f.odds(seen!)}</span>}
      <span className={cx(moved && (cur > seen! ? 'text-win' : 'text-loss'))}>{f.odds(cur)}</span>
    </span>
  );
}

function StakeRow({ value, onChange, prob, onProb, odds, fair }: { value: string; onChange: (v: string) => void; prob: string; onProb: (v: string) => void; odds: number; fair: number }) {
  const { t, f } = useI18n();
  const [showProb, setShowProb] = useState(!!prob);
  const stake = parseStake(value);
  const p = parseProb(prob);
  return (
    <div className="mt-2.5 space-y-2">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <input
            inputMode="decimal"
            value={value}
            onChange={(e) => onChange(e.target.value.replace(/[^0-9.,]/g, ''))}
            placeholder={t('common.stake')}
            aria-label={t('common.stake')}
            className="num h-11 w-full rounded-lg border border-line2 bg-bg pr-9 pl-3 text-base focus:border-chalk/70 focus:outline-none"
          />
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-faint">$</span>
        </div>
        <div className="text-right text-xs text-muted">
          {t('common.return')}
          <div className="display num text-sm font-semibold text-ink">{f.kr(round2(stake * odds))}</div>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {QUICK.map((q) => (
          <button key={q} onClick={() => onChange(String(q))} className="num h-8 rounded-md border border-line px-2.5 text-xs text-muted hover:border-line2 hover:text-ink">
            {q}
          </button>
        ))}
        <button onClick={() => setShowProb(!showProb)} className={cx('h-8 rounded-md px-2 text-xs underline-offset-2 hover:underline', showProb ? 'text-ink' : 'text-muted')}>
          {t('slip.myProb')}
        </button>
      </div>
      {showProb && (
        <div className="rounded-lg border border-line bg-bg p-2.5">
          <div className="flex items-center gap-2">
            <input
              inputMode="decimal"
              value={prob}
              onChange={(e) => onProb(e.target.value.replace(/[^0-9.,]/g, ''))}
              placeholder="%"
              aria-label={t('slip.myProb')}
              className="num h-10 w-20 rounded-lg border border-line2 bg-panel px-2.5 text-base focus:border-chalk/70 focus:outline-none"
            />
            <div className="flex-1 text-xs text-muted">
              {t('slip.marketProb')}: <span className="num text-ink">{f.pct(fair)}</span>
              {p !== undefined && (
                <>
                  {' · '}
                  {t('slip.edge')}: <span className={cx('num font-semibold', p * odds - 1 >= 0 ? 'text-win' : 'text-loss')}>{f.pctSigned(p * odds - 1)}</span>
                </>
              )}
            </div>
          </div>
          <p className="mt-1.5 text-[11px] text-faint">{t('slip.myProbHint')}</p>
        </div>
      )}
    </div>
  );
}

function Row({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className={muted ? 'text-faint' : 'text-muted'}>{label}</span>
      <span className={cx('display num', strong ? 'text-base font-semibold' : '', muted && 'text-faint')}>{value}</span>
    </div>
  );
}
