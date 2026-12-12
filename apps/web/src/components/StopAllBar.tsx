import { OctagonX } from 'lucide-react';
import { useStore } from '../lib/store';
import { send } from '../lib/device';

export function StopAllBar() {
  const link = useStore((s) => s.link);
  const on = link === 'connected';
  return (
    <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 mt-1 md:bottom-4">
      <button onClick={() => void send({ op: 'stop_all' })} disabled={!on} aria-label="Stop all: request device shutdown"
        className={`group flex w-full items-center justify-center gap-3 rounded-2xl px-5 py-3.5 text-base font-bold tracking-wide shadow-lg ring-1 transition active:scale-[0.99] ${on
          ? 'bg-alarm text-white ring-alarm/30 hover:bg-[#9a2c33]'
          : 'cursor-not-allowed bg-[#f6e3e4] text-alarm/60 ring-alarm/15 dark:bg-[#3a1f24] dark:text-red-200/60'}`}>
        <OctagonX size={20} className="shrink-0 transition group-hover:rotate-90" />
        STOP ALL<span className="hidden font-semibold opacity-70 sm:inline">/ Request device shutdown</span>
      </button>
      <p className="mt-1.5 hidden text-center text-[10px] uppercase tracking-[0.14em] text-ink/45 sm:block dark:text-slate-500">A software stop request — not a substitute for the physical emergency stop</p>
    </div>
  );
}
