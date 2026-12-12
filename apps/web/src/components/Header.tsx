import { Moon, Sun, ShieldAlert } from 'lucide-react';
import { useStore } from '../lib/store';
import { APP_VERSION } from '../lib/config';

export function Header({ live }: { live: boolean }) {
  const theme = useStore((s) => s.theme);
  const toggle = () => {
    const t = theme === 'dark' ? 'light' : 'dark';
    useStore.setState({ theme: t });
    localStorage.setItem('milkify.theme', t);
  };
  return (
    <header className="grain relative overflow-hidden rounded-b-[2rem] bg-ink px-5 pb-5 pt-[max(1.25rem,env(safe-area-inset-top))] text-white shadow-xl sm:rounded-[2rem] sm:px-8 sm:py-6">
      <div className="pointer-events-none absolute -right-20 -top-24 size-72 rounded-full bg-[radial-gradient(circle,rgba(143,211,244,0.25),transparent_65%)]" />
      <div className="pointer-events-none absolute -bottom-28 left-1/3 size-72 rounded-full bg-[radial-gradient(circle,rgba(79,195,161,0.18),transparent_65%)]" />
      <div className="relative flex items-start justify-between gap-4">
        <div>
          <div className="text-[34px] font-bold leading-none tracking-tight sm:text-[42px]">milkify<span className="text-mint-500">.</span></div>
          <div className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.22em] text-sky-100/80">Mechanism control · Tierra Automation</div>
        </div>
        <div className="flex flex-col items-end gap-2 text-right">
          <div className="flex items-center gap-2">
            <span className="hidden text-sm font-semibold tracking-wider sm:inline">ENGINEERING / V{APP_VERSION.replace(/\.0$/, '')}</span>
            <button onClick={toggle} aria-label="Toggle colour theme" className="rounded-full bg-white/10 p-2 transition hover:bg-white/20">
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-sky-100/80">
            <span className="flex items-center gap-1.5">
              <span className={`size-1.5 rounded-full ${live ? 'bg-mint-500 shadow-[0_0_10px_2px_rgba(47,179,140,0.6)]' : 'bg-white/40'}`} />
              {live ? 'Live device' : 'No live device'}
            </span>
          </div>
        </div>
      </div>
      <div className="relative mt-4 flex items-center gap-2 rounded-2xl bg-white/[0.07] px-3.5 py-2 text-[11px] leading-snug text-amber-100/90 ring-1 ring-white/10">
        <ShieldAlert size={15} className="shrink-0 text-amber-300" />
        <span><b className="font-semibold text-amber-200">NOT FOR INFANT USE.</b> Water and surrogate-powder bench calibration only, under local supervision. Time/rotation dosing is not verified dosing.</span>
      </div>
    </header>
  );
}
