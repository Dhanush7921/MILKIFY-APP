import { motion } from 'motion/react';
import { useEffect, useRef } from 'react';

/** Animated MILKIFY introduction (~2 s). Click/tap or any key skips it. */
export function Intro({ onDone }: { onDone: () => void }) {
  // Keep the latest callback without restarting the timer when the parent re-renders.
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; }, [onDone]);
  useEffect(() => {
    const t = setTimeout(() => done.current(), 2400);
    const k = () => done.current();
    window.addEventListener('keydown', k);
    return () => { clearTimeout(t); window.removeEventListener('keydown', k); };
  }, []);
  return (
    <motion.div className="fixed inset-0 z-[100] flex cursor-pointer flex-col items-center justify-center overflow-hidden bg-ink" onClick={onDone}
      initial={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.5 } }}>
      <motion.div className="absolute size-[70vmax] rounded-full bg-[radial-gradient(circle,rgba(143,211,244,0.28),transparent_60%)]"
        initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 1.6, ease: [0.16, 1, 0.3, 1] }} />
      <motion.div className="absolute left-1/2 top-1/2 size-[40vmax] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(79,195,161,0.22),transparent_60%)]"
        initial={{ x: '10%', y: '20%', opacity: 0 }} animate={{ x: '-60%', y: '-40%', opacity: 1 }} transition={{ duration: 2, ease: 'easeOut' }} />
      <svg viewBox="0 0 64 80" className="relative h-24 w-20 drop-shadow-[0_20px_40px_rgba(143,211,244,0.35)]">
        <defs>
          <linearGradient id="ig" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#bfe6fa" /><stop offset="1" stopColor="#4fc3a1" /></linearGradient>
          <clipPath id="drop"><path d="M32 4C22 18 8 32 8 48a24 24 0 0 0 48 0C56 32 42 18 32 4z" /></clipPath>
        </defs>
        <motion.path d="M32 4C22 18 8 32 8 48a24 24 0 0 0 48 0C56 32 42 18 32 4z" fill="none" stroke="url(#ig)" strokeWidth="2.5"
          initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1, ease: 'easeInOut' }} />
        <g clipPath="url(#drop)">
          <motion.rect x="0" width="64" height="80" fill="url(#ig)" initial={{ y: 80 }} animate={{ y: 30 }} transition={{ delay: 0.6, duration: 1, ease: [0.16, 1, 0.3, 1] }} />
          <motion.path d="M0 34 Q16 28 32 34 T64 34 V80 H0Z" fill="#ffffff" opacity="0.25" initial={{ x: -20, y: 46 }} animate={{ x: 0, y: 0 }} transition={{ delay: 0.6, duration: 1.2 }} />
        </g>
      </svg>
      <motion.div className="relative mt-6 overflow-hidden">
        <motion.h1 className="text-5xl font-bold tracking-tight text-white sm:text-6xl" initial={{ y: '110%' }} animate={{ y: 0 }} transition={{ delay: 0.35, duration: 0.9, ease: [0.16, 1, 0.3, 1] }}>
          milkify<span className="text-mint-500">.</span>
        </motion.h1>
      </motion.div>
      <motion.p className="relative mt-3 text-xs font-semibold uppercase tracking-[0.4em] text-sky-200/80" initial={{ opacity: 0, letterSpacing: '0.8em' }} animate={{ opacity: 1, letterSpacing: '0.4em' }} transition={{ delay: 0.9, duration: 1 }}>
        TIERRA AUTOMATION
      </motion.p>
      <motion.p className="relative mt-10 text-[11px] uppercase tracking-[0.25em] text-white/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.3 }}>
        Engineering release V0.1 · Not for infant use
      </motion.p>
    </motion.div>
  );
}
