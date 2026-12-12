import { AnimatePresence, motion } from 'motion/react';
import { useStore } from '../lib/store';

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const c = { info: 'bg-ink text-white', ok: 'bg-mint-600 text-white', warn: 'bg-amber-500 text-ink', error: 'bg-alarm text-white' };
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-3" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} layout initial={{ y: -20, opacity: 0, scale: 0.96 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ opacity: 0, y: -10 }}
            className={`pointer-events-auto max-w-md rounded-2xl px-4 py-2.5 text-sm font-medium shadow-xl ${c[t.lvl]}`}>{t.text}</motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
