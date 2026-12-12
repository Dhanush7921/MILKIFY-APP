import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Play, Square, Thermometer, TimerOff } from 'lucide-react';
import { attempt, EXAMPLE_CALIBRATION, roundTo, waterTimeFromVolume, waterVolumeFromTime } from '@milkify/calibration';
import { ACTIVE_STATES, type ChannelId } from '@milkify/connectivity';
import { useStore, freshness } from '../lib/store';
import { send } from '../lib/device';
import { parseNum, fmt } from '../lib/format';
import { Field, Segmented } from './ui';
import { JobStatus } from './JobStatus';
import type { ConfirmSpec } from './ConfirmDialog';

export function WaterColumn({ now, ask }: { now: number; ask: (s: ConfirmSpec) => void }) {
  const [chan, setChan] = useState<'water1' | 'water2'>('water1');
  const [mode, setMode] = useState<'time' | 'volume'>('time');
  const [raw, setRaw] = useState('4.00');
  const { ch, chAt, cal, dev, devAt, link } = useStore();
  const status = ch[chan as ChannelId];
  const fresh = freshness(chAt[chan], now, 35000, 40000);
  const devFresh = freshness(devAt, now);
  const flow = cal ? (chan === 'water1' ? cal.flow1 : cal.flow2) : chan === 'water1' ? EXAMPLE_CALIBRATION.water1FlowMlPerSec : EXAMPLE_CALIBRATION.water2FlowMlPerSec;
  const flowFromDevice = Boolean(cal);
  const value = parseNum(raw);
  const calc = useMemo(() => (mode === 'time' ? attempt(() => waterVolumeFromTime(value, flow)) : attempt(() => waterTimeFromVolume(value, flow))), [mode, value, flow]);
  const limitS = dev?.lim.ws;
  const seconds = calc.ok ? (mode === 'time' ? value : calc.value) : NaN;
  const overLimit = limitS !== undefined && Number.isFinite(seconds) && seconds > limitS;
  const active = status ? ACTIVE_STATES.includes(status.st) : false;
  const anyActive = Object.values(ch).some((c) => c && ACTIVE_STATES.includes(c.st));
  const canStart = link === 'connected' && devFresh === 'live' && calc.ok && !overLimit && !anyActive && !dev?.fault && dev?.estop !== 1;
  const temp = dev?.temp;

  const start = () => ask({
    title: `${chan === 'water1' ? 'Valve / Pump 1' : 'Valve / Pump 2'} · water`,
    accent: 'sky',
    lines: [
      { k: 'Mode', v: mode === 'time' ? 'Duration' : 'Volume' },
      { k: 'Target', v: mode === 'time' ? `${value} s` : `${value} ml` },
      { k: 'Flow calibration', v: `${flow} ml/s ${flowFromDevice ? '(device)' : '(example)'}` },
      { k: mode === 'time' ? 'Estimated volume' : 'Planned run time', v: calc.ok ? (mode === 'time' ? `${fmt(calc.value, 1)} ml` : `${fmt(calc.value, 2)} s`) : '—' },
      { k: 'Automatic OFF', v: 'ESP32 hardware timer' },
    ],
    note: 'The ESP32 validates limits, interlocks and duplicate IDs, then waits for the local CONFIRM button. The output turns OFF automatically on the device even if this app disconnects.',
    onConfirm: () => { void send({ op: 'start', args: { ch: chan, mode, value } }); },
  });

  return (
    <motion.section layout className="card flex flex-col gap-5 p-5 sm:p-6">
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-sky-100 to-sky-50 p-5 dark:from-sky-500/15 dark:to-sky-500/5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-3xl font-bold tracking-tight text-sky-600 dark:text-sky-200">WATER</h2>
            <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-sky-600/80 dark:text-sky-300/80">Independent control</p>
          </div>
          <div className="relative h-16 w-12 overflow-hidden rounded-xl border-2 border-sky-500/50 bg-white/60 dark:bg-white/5">
            <motion.div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-sky-500/70 to-sky-200/70"
              animate={{ height: status?.st === 'RUNNING' ? ['35%', '80%'] : '45%' }} transition={status?.st === 'RUNNING' ? { duration: 1.4, repeat: Infinity, repeatType: 'reverse' } : { duration: 0.6 }} />
          </div>
        </div>
      </div>

      <Field label="Mechanism">
        <Segmented value={chan} onChange={setChan} disabled={active} options={[{ value: 'water1', label: 'Valve / Pump 1' }, { value: 'water2', label: 'Valve / Pump 2' }]} />
      </Field>
      <Field label="Control mode">
        <Segmented value={mode} onChange={(m) => { setMode(m); setRaw(m === 'time' ? '4.00' : '40'); }} disabled={active} options={[{ value: 'time', label: 'Duration (sec)' }, { value: 'volume', label: 'Volume (ml)' }]} />
      </Field>
      <Field label="Target value" hint={limitS !== undefined ? `firmware limit ${limitS} s` : undefined}>
        <div className="relative">
          <input className="field pr-14 tabular-nums" inputMode="decimal" type="number" step="0.01" min="0" value={raw} onChange={(e) => setRaw(e.target.value)} disabled={active} aria-invalid={!calc.ok || overLimit} />
          <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-ink/40">{mode === 'time' ? 's' : 'ml'}</span>
        </div>
      </Field>
      <Field label={flowFromDevice ? 'Calibration (device)' : 'Calibration (example)'} hint={flowFromDevice ? `v${cal!.ver} · ${cal!.op}` : 'not from device'}>
        <div className="field flex items-center justify-between"><span className="tabular-nums">{flow} ml/sec</span><span className="text-xs text-ink/45">edit in Calibration</span></div>
      </Field>

      <div className="flex items-end justify-between gap-4">
        <div>
          <div className="text-sm text-ink/55 dark:text-slate-400">{mode === 'time' ? 'Estimated volume' : 'Planned run time'}</div>
          <div className="mt-1 text-5xl font-bold tracking-tight text-sky-600 tabular-nums dark:text-sky-300">
            {calc.ok ? (mode === 'time' ? `${fmt(roundTo(calc.value, 1), 1)}` : `${fmt(roundTo(calc.value, 2), 2)}`) : '—'}
            <span className="ml-1.5 text-3xl">{mode === 'time' ? 'ml' : 's'}</span>
          </div>
          <div className="mt-1 h-4 text-xs text-alarm">{!calc.ok ? calc.message : overLimit ? `Exceeds firmware limit (${limitS} s)` : ''}</div>
        </div>
        <div className="text-right text-sm text-ink/55 dark:text-slate-400">Status: <b className="text-ink dark:text-slate-100">{status ? (status.out ? 'ON' : 'OFF') : 'unknown'}</b></div>
      </div>

      <div className="grid grid-cols-2 gap-3 rounded-2xl bg-mist/70 p-4 text-xs ring-1 ring-ink/5 dark:bg-white/5">
        <div>
          <div className="label flex items-center gap-1"><Thermometer size={12} /> Water temperature</div>
          <div className="mt-1 text-base font-semibold tabular-nums">{temp ? `${fmt(temp.c, 1)} °C` : <span className="font-medium text-ink/45">unavailable</span>}</div>
          <div className="text-[11px] text-ink/45">{temp ? `DS18B20 · ${(temp.age / 1000).toFixed(1)} s old` : 'sensor not reporting'}</div>
        </div>
        <div>
          <div className="label">Bench target (restricted)</div>
          <div className="mt-1 text-base font-semibold tabular-nums">{dev?.bench !== undefined ? `${fmt(dev.bench, 1)} °C` : '—'}</div>
          <div className="text-[11px] text-ink/45">reference only · no heater fitted</div>
        </div>
      </div>

      <JobStatus ch={status} fresh={fresh} accent="sky" />

      <div className="mt-auto flex flex-col gap-2">
        <button onClick={start} disabled={!canStart} className="btn w-full bg-sky-600 py-4 text-base text-white shadow-lg shadow-sky-600/25 hover:bg-sky-700">
          <Play size={18} /> START
        </button>
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1 text-[11px] text-ink/50"><TimerOff size={12} /> AUTO OFF by ESP32 timer</span>
          <button onClick={() => void send({ op: 'stop', args: { ch: chan } })} disabled={link !== 'connected'} className="flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold tracking-wide text-alarm hover:bg-alarm-50 disabled:opacity-40 dark:hover:bg-alarm/15">
            <Square size={14} fill="currentColor" /> STOP
          </button>
        </div>
        {!canStart && link === 'connected' && <p className="text-[11px] text-ink/50">{dev?.fault ? 'Fault latched: inspect and clear in Settings.' : dev?.estop === 1 ? 'E-stop input active.' : anyActive ? 'Another operation is active (exclusive control).' : devFresh !== 'live' ? 'Waiting for live device telemetry.' : ''}</p>}
      </div>
    </motion.section>
  );
}
