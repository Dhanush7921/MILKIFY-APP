import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import type { Freshness } from '../lib/store';

export function Badge({ tone, children, pulse }: { tone: 'ok' | 'warn' | 'err' | 'idle' | 'info'; children: ReactNode; pulse?: boolean }) {
  const map = {
    ok: 'bg-mint-100 text-mint-700 dark:bg-mint-500/15 dark:text-mint-200',
    warn: 'bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200',
    err: 'bg-alarm-50 text-alarm dark:bg-alarm/20 dark:text-red-200',
    idle: 'bg-ink/5 text-ink/60 dark:bg-white/10 dark:text-slate-300',
    info: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-200',
  } as const;
  const dot = { ok: 'bg-mint-500', warn: 'bg-amber-500', err: 'bg-alarm', idle: 'bg-ink/30 dark:bg-white/30', info: 'bg-sky-500' }[tone];
  return (
    <span className={`chip ${map[tone]}`}>
      <span className="relative flex size-1.5">
        {pulse && <span className={`absolute inline-flex size-full animate-ping rounded-full opacity-70 ${dot}`} />}
        <span className={`relative inline-flex size-1.5 rounded-full ${dot}`} />
      </span>
      {children}
    </span>
  );
}

export function FreshTag({ f }: { f: Freshness }) {
  if (f === 'live') return <Badge tone="ok">live</Badge>;
  if (f === 'stale') return <Badge tone="warn">stale</Badge>;
  if (f === 'offline') return <Badge tone="err">no data</Badge>;
  return <Badge tone="idle">unavailable</Badge>;
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label mb-1.5 flex items-center justify-between gap-2">{label}{hint && <span className="normal-case tracking-normal font-medium text-[11px] text-ink/45 dark:text-slate-500">{hint}</span>}</span>
      {children}
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange, disabled, accent = 'sky' }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean; accent?: 'sky' | 'sand' | 'mint' }) {
  const active = { sky: 'text-sky-700 dark:text-sky-100', sand: 'text-sand-700 dark:text-sand-100', mint: 'text-mint-700 dark:text-mint-100' }[accent];
  return (
    <div className={`relative grid rounded-2xl bg-mist p-1 ring-1 ring-ink/5 dark:bg-white/5 ${disabled ? 'opacity-55' : ''}`} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button key={o.value} type="button" disabled={disabled} onClick={() => onChange(o.value)}
          className={`relative z-10 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${value === o.value ? active : 'text-ink/55 hover:text-ink dark:text-slate-400 dark:hover:text-slate-100'}`}>
          {value === o.value && <motion.span layoutId={`seg-${options.map((x) => x.value).join()}`} className="absolute inset-0 -z-10 rounded-xl bg-white shadow-sm dark:bg-white/15" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, unit, sub, tone = 'ink' }: { label: string; value: ReactNode; unit?: string; sub?: ReactNode; tone?: 'ink' | 'sky' | 'sand' | 'mint' }) {
  const c = { ink: 'text-ink dark:text-slate-100', sky: 'text-sky-600 dark:text-sky-300', sand: 'text-sand-600 dark:text-sand-200', mint: 'text-mint-600 dark:text-mint-200' }[tone];
  return (
    <div className="min-w-0">
      <div className="label">{label}</div>
      <div className={`mt-1 truncate text-lg font-semibold tabular-nums ${c}`}>{value}{unit && <span className="ml-1 text-sm font-medium opacity-60">{unit}</span>}</div>
      {sub && <div className="mt-0.5 text-[11px] text-ink/50 dark:text-slate-500">{sub}</div>}
    </div>
  );
}

export function SectionTitle({ title, kicker, right }: { title: string; kicker?: string; right?: ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-3">
      <div>
        {kicker && <div className="label mb-1">{kicker}</div>}
        <h2 className="text-xl font-semibold tracking-tight text-ink dark:text-slate-100">{title}</h2>
      </div>
      {right}
    </div>
  );
}
