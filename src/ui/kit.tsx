import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { create } from 'zustand';

export const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');

export function Button({
  variant = 'ghost',
  size = 'md',
  className,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'outline' | 'danger'; size?: 'sm' | 'md' }) {
  return (
    <button
      {...p}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
        size === 'sm' ? 'h-9 px-3 text-sm' : 'h-11 px-4',
        variant === 'primary' && 'bg-chalk text-chalk-ink hover:bg-[#d4fa76]',
        variant === 'ghost' && 'text-ink hover:bg-raise',
        variant === 'outline' && 'border border-line2 text-ink hover:bg-raise',
        variant === 'danger' && 'border border-loss/50 text-loss hover:bg-loss/10',
        className,
      )}
    />
  );
}

export function Card({ children, className, title, action }: { children: ReactNode; className?: string; title?: ReactNode; action?: ReactNode }) {
  return (
    <section className={cx('rounded-2xl border border-line bg-panel', className)}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5">
          {title && <h2 className="display text-[15px] font-semibold text-ink">{title}</h2>}
          {action}
        </header>
      )}
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: { value: T; label: ReactNode; disabled?: boolean }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div role="tablist" className={cx('scroll-x inline-flex max-w-full rounded-lg border border-line bg-bg p-0.5', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={o.value === value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cx(
            'h-9 min-w-fit flex-1 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors disabled:opacity-40',
            o.value === value ? 'bg-raise text-ink shadow-sm' : 'text-muted hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({ active, onClick, children, color }: { active?: boolean; onClick?: () => void; children: ReactNode; color?: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        'inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-sm font-medium transition-colors',
        active ? 'border-chalk/60 bg-chalk/10 text-ink' : 'border-line text-muted hover:border-line2 hover:text-ink',
      )}
    >
      {color && <span className="h-2 w-2 rounded-full" style={{ background: color }} />}
      {children}
    </button>
  );
}

export function Badge({ tone = 'muted', children, className }: { tone?: 'muted' | 'win' | 'loss' | 'warn' | 'chalk' | 'info'; children: ReactNode; className?: string }) {
  const tones = {
    muted: 'bg-raise text-muted',
    win: 'bg-win/12 text-win',
    loss: 'bg-loss/12 text-loss',
    warn: 'bg-warn/14 text-warn',
    chalk: 'bg-chalk/14 text-chalk',
    info: 'bg-info/12 text-info',
  } as const;
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-semibold', tones[tone], className)}>{children}</span>;
}

export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Input(p: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...p}
      className={cx(
        'h-11 w-full rounded-lg border border-line2 bg-bg px-3 text-base text-ink placeholder:text-faint focus:border-chalk/70 focus:outline-none',
        p.className,
      )}
    />
  );
}

export function Select({ value, onChange, options, className, label }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; className?: string; label?: string }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cx('h-9 rounded-lg border border-line bg-bg px-2.5 text-sm text-ink focus:border-chalk/70 focus:outline-none', className)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium select-none">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx('relative h-6 w-11 shrink-0 rounded-full transition-colors', checked ? 'bg-chalk' : 'bg-line2')}
      >
        <span className={cx('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', checked ? 'left-[22px] bg-chalk-ink' : 'left-0.5')} />
      </button>
      {label}
    </label>
  );
}

export function Stat({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'win' | 'loss' | null }) {
  return (
    <div className="rounded-xl border border-line bg-panel2 px-4 py-3">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className={cx('display num mt-1 text-[22px] font-semibold leading-tight sm:text-2xl', tone === 'win' && 'text-win', tone === 'loss' && 'text-loss')}>{value}</div>
      {sub && <div className="num mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Empty({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line px-6 py-12 text-center text-muted">
      {icon}
      <div className="max-w-sm text-sm">{children}</div>
    </div>
  );
}

export function Dialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" className="pop w-full max-w-md rounded-2xl border border-line2 bg-panel p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="display mb-2 text-lg font-semibold">{title}</h2>
        {children}
      </div>
    </div>
  );
}

// ---------- toasts (in-app only; the app never sends notifications) ----------
interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'err' | 'info';
}
export const useToasts = create<{ list: Toast[]; push: (text: string, tone?: Toast['tone']) => void; drop: (id: number) => void }>((set, get) => ({
  list: [],
  push: (text, tone = 'ok') => {
    const id = Date.now() + Math.random();
    set({ list: [...get().list.slice(-2), { id, text, tone }] });
    setTimeout(() => get().drop(id), 3800);
  },
  drop: (id) => set({ list: get().list.filter((t) => t.id !== id) }),
}));

export function Toasts() {
  const list = useToasts((s) => s.list);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-3 lg:bottom-6" aria-live="polite">
      {list.map((t) => (
        <div
          key={t.id}
          className={cx(
            'pop pointer-events-auto max-w-md rounded-xl border px-4 py-2.5 text-sm font-medium shadow-xl',
            t.tone === 'ok' && 'border-win/40 bg-[#10241a] text-ink',
            t.tone === 'err' && 'border-loss/40 bg-[#2a1515] text-ink',
            t.tone === 'info' && 'border-line2 bg-panel text-ink',
          )}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}
