import { motion } from 'motion/react';
import { ACTIVE_STATES, CODE_TEXT, type ChMsg, type JobState } from '@milkify/connectivity';
import { Badge, FreshTag } from './ui';
import type { Freshness } from '../lib/store';
import { fmt, fmtMs } from '../lib/format';

const tone = (st: JobState): 'ok' | 'warn' | 'err' | 'idle' | 'info' =>
  st === 'RUNNING' ? 'ok' : st === 'COMPLETED' ? 'info' : st === 'AWAIT_CONFIRM' || st === 'VALIDATING' || st === 'VERIFYING' ? 'warn' : st === 'FAULT' || st === 'TIMEOUT' || st === 'REJECTED' ? 'err' : st === 'STOPPED' ? 'warn' : 'idle';

export function JobStatus({ ch, fresh, accent }: { ch: ChMsg | null; fresh: Freshness; accent: 'sky' | 'sand' }) {
  const st: JobState = ch ? (fresh === 'offline' ? 'OFFLINE' : ch.st) : 'OFFLINE';
  const active = ch ? ACTIVE_STATES.includes(ch.st) : false;
  const total = ch ? ch.el + ch.rem : 0;
  const pct = ch && ch.st === 'RUNNING' && total > 0 ? Math.min(100, (ch.el / total) * 100) : ch?.st === 'COMPLETED' ? 100 : 0;
  const bar = accent === 'sky' ? 'from-sky-500 to-mint-500' : 'from-sand-500 to-amber-400';
  return (
    <div className="rounded-2xl bg-mist/70 p-4 ring-1 ring-ink/5 dark:bg-white/5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge tone={st === 'OFFLINE' ? 'idle' : tone(st)} pulse={st === 'RUNNING' || st === 'AWAIT_CONFIRM'}>{st.replace('_', ' ')}</Badge>
          <FreshTag f={fresh} />
        </div>
        <span className="text-[11px] text-ink/50 dark:text-slate-500">{ch?.job ? `job ${ch.job.slice(0, 8)}` : 'no active job'}</span>
      </div>
      {ch?.st === 'AWAIT_CONFIRM' && (
        <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="mt-3 rounded-xl bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-900 dark:bg-amber-400/15 dark:text-amber-100">
          Press the CONFIRM button on the device within 15 s to energise the output.
        </motion.div>
      )}
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-ink/5 dark:bg-white/10">
        <motion.div className={`h-full rounded-full bg-gradient-to-r ${bar}`} animate={{ width: `${pct}%` }} transition={{ ease: 'linear', duration: 0.45 }} />
      </div>
      <div className="mt-3 grid grid-cols-3 gap-3 text-xs">
        <div><div className="label">Elapsed</div><div className="mt-0.5 font-semibold tabular-nums">{ch ? fmtMs(ch.el) : '—'}</div></div>
        <div><div className="label">Remaining</div><div className="mt-0.5 font-semibold tabular-nums">{ch && active ? fmtMs(ch.rem) : '—'}</div></div>
        <div><div className="label">Output cmd</div><div className={`mt-0.5 font-semibold ${ch?.out ? 'text-mint-600' : ''}`}>{ch ? (ch.out ? 'ON' : 'OFF') : '—'}</div></div>
        <div><div className="label">Estimated</div><div className="mt-0.5 font-semibold tabular-nums">{ch?.est !== undefined ? `${fmt(ch.est, 1)} ${ch.eu ?? ''}` : '—'}</div></div>
        <div><div className="label">Measured</div><div className="mt-0.5 font-semibold tabular-nums">{ch?.meas !== null && ch?.meas !== undefined ? `${fmt(ch.meas, 1)} ${ch.mu ?? 'g'}` : <span className="font-medium text-ink/45 dark:text-slate-500">unavailable</span>}</div></div>
        <div><div className="label">Feedback</div><div className="mt-0.5 font-semibold">{!ch ? '—' : ch.fb === -1 ? <span className="font-medium text-ink/45 dark:text-slate-500">not fitted</span> : ch.fb ? 'ON' : 'OFF'}</div></div>
      </div>
      {ch?.why && !active && ch.st !== 'IDLE' && <div className="mt-2 text-[11px] text-ink/55 dark:text-slate-400">Result: {CODE_TEXT[ch.why] ?? ch.why}</div>}
    </div>
  );
}
