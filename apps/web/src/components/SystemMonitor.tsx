import { AlertTriangle } from 'lucide-react';
import { ACTIVE_STATES } from '@milkify/connectivity';
import { useStore, freshness } from '../lib/store';
import { fmt } from '../lib/format';
import { FreshTag } from './ui';

export function SystemMonitor({ now }: { now: number }) {
  const { dev, devAt, ch } = useStore();
  const f = freshness(devAt, now);
  const activeJob = Object.values(ch).find((c) => c && ACTIVE_STATES.includes(c.st));
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center justify-between"><span className="label">System monitor</span><FreshTag f={f} /></div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[15px]">
        <span>Temperature: <b className="tabular-nums">{dev?.temp ? `${fmt(dev.temp.c, 2)} °C` : 'unavailable'}</b></span>
        <span className="hidden text-ink/20 sm:inline">|</span>
        <span>Actual quantity: <b className="tabular-nums">{dev?.scale ? `${fmt(dev.scale.g, 1)} g (load cell)` : 'unavailable'}</b></span>
        <span className="hidden text-ink/20 sm:inline">|</span>
        <span>{activeJob ? <>Active job: <b>{activeJob.ch} {activeJob.st.toLowerCase().replace('_', ' ')}</b></> : 'No active job'}</span>
      </div>
      {dev?.fault && (
        <div className="mt-4 flex items-start gap-3 rounded-2xl bg-alarm-50 p-3 text-sm text-alarm ring-1 ring-alarm/20 dark:bg-alarm/15 dark:text-red-200">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <div><b>Fault {dev.fault.code}</b> — {dev.fault.msg}. All outputs are held OFF. Inspect the hardware, then clear the fault in Settings.</div>
        </div>
      )}
      {dev?.estop === 1 && !dev.fault && (
        <div className="mt-4 flex items-center gap-3 rounded-2xl bg-alarm-50 p-3 text-sm font-semibold text-alarm dark:bg-alarm/15 dark:text-red-200"><AlertTriangle size={18} /> Emergency-stop input is open. Operations are blocked.</div>
      )}
    </section>
  );
}
