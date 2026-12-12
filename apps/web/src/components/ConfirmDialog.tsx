import { AnimatePresence, motion } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { ShieldCheck, X } from 'lucide-react';

export interface ConfirmSpec { title: string; lines: { k: string; v: ReactNode }[]; accent: 'sky' | 'sand'; note?: ReactNode; onConfirm: () => void }

export function ConfirmDialog({ spec, onClose }: { spec: ConfirmSpec | null; onClose: () => void }) {
  const [ack, setAck] = useState(false);
  const close = () => { setAck(false); onClose(); };
  const btn = spec?.accent === 'sand' ? 'bg-sand-600 hover:bg-sand-700' : 'bg-sky-600 hover:bg-sky-700';
  return (
    <AnimatePresence>
      {spec && (
        <motion.div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 p-3 backdrop-blur-sm sm:items-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close}>
          <motion.div role="dialog" aria-modal="true" aria-label={spec.title} className="card w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}
            initial={{ y: 40, scale: 0.97, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: 30, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 34 }}>
            <div className="flex items-start justify-between">
              <div>
                <div className="label">Confirm supervised start</div>
                <h3 className="mt-1 text-xl font-semibold">{spec.title}</h3>
              </div>
              <button onClick={close} aria-label="Cancel" className="rounded-full p-1.5 hover:bg-ink/5 dark:hover:bg-white/10"><X size={18} /></button>
            </div>
            <dl className="mt-4 divide-y divide-ink/5 rounded-2xl bg-mist/70 px-4 dark:divide-white/5 dark:bg-white/5">
              {spec.lines.map((l) => (
                <div key={l.k} className="flex justify-between gap-4 py-2.5 text-sm"><dt className="text-ink/55 dark:text-slate-400">{l.k}</dt><dd className="text-right font-semibold tabular-nums">{l.v}</dd></div>
              ))}
            </dl>
            {spec.note && <div className="mt-3 text-xs leading-relaxed text-ink/60 dark:text-slate-400">{spec.note}</div>}
            <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl bg-amber-50 p-3 text-xs leading-relaxed text-amber-900 ring-1 ring-amber-200 dark:bg-amber-400/10 dark:text-amber-100 dark:ring-amber-300/20">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-4 accent-amber-600" />
              <span>I am physically supervising the bench, using <b>water or surrogate powder only</b>, the physical E-stop is within reach, and no infant feed is being prepared.</span>
            </label>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button onClick={close} className="btn-ghost">Cancel</button>
              <button disabled={!ack} onClick={() => { spec.onConfirm(); close(); }} className={`btn text-white ${btn}`}><ShieldCheck size={16} /> Send START</button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
