import type { Fixture, Selection } from '../../core/types';
import { useI18n } from '../../i18n';
import { useSlip } from '../../state/slip';
import { cx, useToasts } from '../kit';

export function usePick() {
  const { t } = useI18n();
  const pick = useSlip((s) => s.pick);
  const push = useToasts((s) => s.push);
  return (fx: Fixture, key: string) => {
    const r = pick(fx, key);
    if (r.kind === 'error') push(t(`err.${r.error}` as any), 'err');
  };
}

export function OddsButton({
  fx,
  sel,
  label,
  compact,
  disabled,
  bare,
}: {
  fx: Fixture;
  sel?: Selection;
  label: string;
  compact?: boolean;
  disabled?: boolean;
  /** Odds only, centred (for tables such as goalscorers). */
  bare?: boolean;
}) {
  const { t, f } = useI18n();
  const selected = useSlip((s) => !!sel && s.items.some((i) => i.fixtureId === fx.id && i.keys.includes(sel.key)));
  const onPick = usePick();
  const off = !sel || disabled;
  return (
    <button
      disabled={off}
      onClick={() => sel && onPick(fx, sel.key)}
      aria-pressed={selected}
      aria-label={bare && label ? `${label} ${sel ? f.odds(sel.odds) : ''}` : undefined}
      title={sel?.src === 'model' ? t('detail.modelBadge') : undefined}
      className={cx(
        'group relative flex min-w-0 items-center gap-2 rounded-lg border text-left transition-colors',
        bare ? 'h-10 justify-center px-1' : 'justify-between',
        bare ? '' : compact ? 'h-11 px-2.5' : 'h-12 px-3',
        selected
          ? 'border-chalk bg-chalk text-chalk-ink'
          : off
            ? 'cursor-not-allowed border-line/50 bg-transparent text-faint opacity-50'
            : 'border-line bg-panel2 hover:border-chalk/60 hover:bg-raise',
      )}
    >
      {!bare && <span className={cx('truncate text-[13px]', selected ? 'font-semibold' : off ? '' : 'text-muted group-hover:text-ink')}>{label}</span>}
      <span className={cx('display num flex items-center gap-1 font-semibold', bare ? 'text-[14px]' : 'text-[15px]')}>
        {sel?.src === 'model' && <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', selected ? 'bg-chalk-ink/60' : 'bg-info')} aria-hidden />}
        {sel ? f.odds(sel.odds) : '–'}
      </span>
    </button>
  );
}
