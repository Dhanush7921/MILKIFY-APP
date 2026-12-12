import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Gauge, FlaskConical, History, TerminalSquare, Settings } from 'lucide-react';
import { useStore, toast } from './lib/store';
import { api, supabase, type Me } from './lib/api';
import { syncBleHistory } from './lib/device';
import { useNow } from './lib/useNow';
import { freshness } from './lib/store';
import { Intro } from './components/Intro';
import { Header } from './components/Header';
import { ConnectionBar } from './components/ConnectionBar';
import { WaterColumn } from './components/WaterColumn';
import { PowderColumn } from './components/PowderColumn';
import { SystemMonitor } from './components/SystemMonitor';
import { StopAllBar } from './components/StopAllBar';
import { ConfirmDialog, type ConfirmSpec } from './components/ConfirmDialog';
import { Toasts } from './components/Toasts';
import { CalibrationPanel } from './components/CalibrationPanel';
import { SettingsPanel } from './components/SettingsPanel';
import { HistoryPanel } from './components/HistoryPanel';
import { TerminalPanel } from './components/TerminalPanel';

type Tab = 'control' | 'calibration' | 'history' | 'terminal' | 'settings';
const TABS: { id: Tab; label: string; icon: typeof Gauge }[] = [
  { id: 'control', label: 'Control', icon: Gauge },
  { id: 'calibration', label: 'Calibration', icon: FlaskConical },
  { id: 'history', label: 'History', icon: History },
  { id: 'terminal', label: 'Terminal', icon: TerminalSquare },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [intro, setIntro] = useState(() => sessionStorage.getItem('milkify.intro') !== '1');
  const [tab, setTab] = useState<Tab>('control');
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const theme = useStore((s) => s.theme);
  const devAt = useStore((s) => s.devAt);
  const now = useNow(1000);

  useEffect(() => { document.documentElement.classList.toggle('dark', theme === 'dark'); }, [theme]);

  useEffect(() => {
    if (!supabase) return;
    const loadMe = async () => {
      try { const me = await api<Me>('/me'); useStore.setState({ me }); void syncBleHistory(); } catch (e) { useStore.setState({ me: null }); toast(`Cloud: ${(e as Error).message}`, 'warn'); }
    };
    void supabase.auth.getSession().then(({ data }) => { if (data.session) void loadMe(); });
    const { data } = supabase.auth.onAuthStateChange((ev, session) => {
      if (ev === 'SIGNED_IN' && session) void loadMe();
      if (ev === 'SIGNED_OUT') useStore.setState({ me: null });
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const endIntro = () => { sessionStorage.setItem('milkify.intro', '1'); setIntro(false); };
  const live = freshness(devAt, now) === 'live';

  return (
    <>
      <AnimatePresence>{intro && <Intro onDone={endIntro} />}</AnimatePresence>
      <div className="mx-auto min-h-dvh max-w-7xl pb-28 sm:px-5 sm:pt-5 md:pb-10">
        <Header live={live} />
        <nav className="sticky top-0 z-30 mt-4 hidden md:block" aria-label="Sections">
          <div className="card flex gap-1 p-1.5">
            {TABS.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}
                className={`relative flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${tab === t.id ? 'text-ink dark:text-white' : 'text-ink/55 hover:text-ink dark:text-slate-400'}`}>
                {tab === t.id && <motion.span layoutId="tab" className="absolute inset-0 -z-10 rounded-xl bg-mist dark:bg-white/10" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
                <t.icon size={16} /> {t.label}
              </button>
            ))}
          </div>
        </nav>

        <main className="mt-4 flex flex-col gap-5 px-3 sm:px-0">
          <ConnectionBar now={now} onNeedSignIn={() => setTab('settings')} />
          <AnimatePresence mode="wait">
            <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }}>
              {tab === 'control' && (
                <div className="flex flex-col gap-5">
                  <div className="grid gap-5 lg:grid-cols-2">
                    <WaterColumn now={now} ask={setConfirm} />
                    <PowderColumn now={now} ask={setConfirm} />
                  </div>
                  <SystemMonitor now={now} />
                </div>
              )}
              {tab === 'calibration' && <CalibrationPanel />}
              {tab === 'history' && <HistoryPanel />}
              {tab === 'terminal' && <TerminalPanel />}
              {tab === 'settings' && <SettingsPanel />}
            </motion.div>
          </AnimatePresence>
          <StopAllBar />
        </main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-ink/10 bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden dark:border-white/10 dark:bg-[#0f1d2b]/90" aria-label="Sections">
        <div className="grid grid-cols-5">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}
              className={`flex flex-col items-center gap-1 py-2.5 text-[10px] font-semibold ${tab === t.id ? 'text-sky-600 dark:text-sky-300' : 'text-ink/50 dark:text-slate-400'}`}>
              <t.icon size={20} /> {t.label}
            </button>
          ))}
        </div>
      </nav>
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
      <Toasts />
    </>
  );
}
