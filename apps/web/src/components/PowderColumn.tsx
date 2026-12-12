import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Play, Square, RotateCcw, TimerOff } from 'lucide-react';
import { attempt, EXAMPLE_CALIBRATION, motorRotationsFromTime, motorTimeFromRotations, powderMassFromRotations, powderRotationsFromMass, roundTo, stepperPlan, type StepperPlan } from '@milkify/calibration';
import { ACTIVE_STATES } from '@milkify/connectivity';
import { useStore, freshness } from '../lib/store';
import { send } from '../lib/device';
import { fmt, parseNum } from '../lib/format';
import { Field, Segmented } from './ui';
import { JobStatus } from './JobStatus';
import type { ConfirmSpec } from './ConfirmDialog';

type Mode = 'rot' | 'mass' | 'time';

export function PowderColumn({ now, ask }: { now: number; ask: (s: ConfirmSpec) => void }) {
  const [mode, setMode] = useState<Mode>('rot');
  const [raw, setRaw] = useState('10');
  const [rpmRaw, setRpmRaw] = useState('');
  const [dir, setDir] = useState<'fwd' | 'rev'>('fwd');
  const { ch, chAt, cal, dev, devAt, link, engineering } = useStore();
  const status = ch.powder;
  const fresh = freshness(chAt.powder, now, 35000, 40000);
  const devFresh = freshness(devAt, now);
  const gpr = cal?.gpr ?? EXAMPLE_CALIBRATION.powderGramsPerRev;
  const calRpm = cal?.rpm ?? EXAMPLE_CALIBRATION.powderRpm;
  const rpm = rpmRaw.trim() === '' ? calRpm : parseNum(rpmRaw);
  const stepCfg = useMemo(() => (cal ? { fullStepsPerRev: cal.fsr, microstep: cal.micro, gearRatio: cal.gear } : EXAMPLE_CALIBRATION.stepper), [cal]);
  const drv = dev?.drv ?? 'stepper';
  const value = parseNum(raw);

  const plan = useMemo(() => attempt(() => {
    const rotations = mode === 'rot' ? value : mode === 'mass' ? powderRotationsFromMass(value, gpr) : motorRotationsFromTime(value, rpm);
    const mass = powderMassFromRotations(rotations, gpr);
    const time = motorTimeFromRotations(rotations, rpm);
    const sp: StepperPlan | null = drv === 'stepper' ? stepperPlan(rotations, rpm, stepCfg) : null;
    return { rotations, mass, time: sp ? sp.durationS : time, sp };
  }), [mode, value, gpr, rpm, drv, stepCfg]);

  const lim = dev?.lim;
  const limitMsg = plan.ok && lim ? (plan.value.rotations > lim.rot ? `Exceeds ${lim.rot} rotation limit` : plan.value.time > lim.ps ? `Exceeds ${lim.ps} s limit` : rpm > lim.rpm ? `RPM above ${lim.rpm}` : '') : '';
  const active = status ? ACTIVE_STATES.includes(status.st) : false;
  const anyActive = Object.values(ch).some((c) => c && ACTIVE_STATES.includes(c.st));
  const canStart = link === 'connected' && devFresh === 'live' && plan.ok && !limitMsg && !anyActive && drv !== 'none' && !dev?.fault && dev?.estop !== 1 && (dir === 'fwd' || engineering);
  const remainingRot = status?.pt && status.pd !== undefined ? (status.pt - status.pd) / (stepCfg.fullStepsPerRev * stepCfg.microstep * stepCfg.gearRatio) : null;

  const start = () => {
    if (!plan.ok) return;
    const p = plan.value;
    ask({
      title: `Auger motor · ${dir === 'rev' ? 'REVERSE (maintenance)' : 'surrogate powder'}`,
      accent: 'sand',
      lines: [
        { k: 'Mode', v: mode === 'rot' ? 'Rotations' : mode === 'mass' ? 'Mass (g)' : 'Duration (s)' },
        { k: 'Target', v: `${value} ${mode === 'rot' ? 'rev' : mode === 'mass' ? 'g' : 's'}` },
        { k: 'Rotations', v: `${fmt(p.rotations, 3)} rev` },
        { k: 'Estimated mass', v: `${fmt(p.mass, 2)} g @ ${gpr} g/rev` },
        { k: 'Run time', v: `${fmt(p.time, 2)} s @ ${rpm} rpm` },
        ...(p.sp ? [{ k: 'Stepper pulses', v: `${p.sp.pulses.toLocaleString()} (±${fmt(p.sp.resolutionRotations * gpr * 1000, 2)} mg res.)` }] : [{ k: 'Driver', v: 'DC relay: rotations estimated' }]),
      ],
      note: drv === 'dc' ? 'A relay-switched DC motor has no position feedback. Rotation and mass values are time-based estimates only.' : 'Pulse count is rounded to whole steps; actual dispensed mass requires load-cell verification.',
      onConfirm: () => { void send({ op: 'start', args: { ch: 'powder', mode, value, rpm, ...(dir === 'rev' ? { dir: 'rev' } : {}) } }); },
    });
  };

  return (
    <motion.section layout className="card flex flex-col gap-5 p-5 sm:p-6">
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-sand-100 to-sand-50 p-5 dark:from-sand-500/15 dark:to-sand-500/5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-3xl font-bold tracking-tight text-sand-600 dark:text-sand-200">POWDER</h2>
            <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-sand-600/80 dark:text-sand-200/80">Independent control</p>
          </div>
          <motion.svg viewBox="0 0 48 56" className="h-16 w-14" animate={status?.st === 'RUNNING' ? { rotate: [0, -4, 4, 0] } : { rotate: 0 }} transition={{ repeat: status?.st === 'RUNNING' ? Infinity : 0, duration: 0.5 }}>
            <path d="M4 4h40L30 34v14H18V34z" fill="#dcc396" stroke="#9a6a2f" strokeWidth="1.5" strokeLinejoin="round" />
          </motion.svg>
        </div>
      </div>

      <Field label="Mechanism" hint={drv === 'stepper' ? 'stepper driver' : drv === 'dc' ? 'DC relay, no feedback' : 'not fitted'}>
        <div className="field flex items-center justify-between"><span>Auger motor</span>
          {engineering ? <Segmented value={dir} onChange={setDir} disabled={active || drv !== 'stepper'} accent="sand" options={[{ value: 'fwd', label: 'Fwd' }, { value: 'rev', label: 'Rev' }]} /> : <span className="text-xs text-ink/45">forward</span>}
        </div>
      </Field>
      <Field label="Control mode">
        <Segmented value={mode} accent="sand" disabled={active} onChange={(m) => { setMode(m); setRaw(m === 'rot' ? '10' : m === 'mass' ? '12' : '10'); }} options={[{ value: 'rot', label: 'Rotations' }, { value: 'mass', label: 'Grams' }, { value: 'time', label: 'Seconds' }]} />
      </Field>
      <div className="grid grid-cols-[1fr_7rem] gap-3">
        <Field label="Target value" hint={lim ? `≤ ${lim.rot} rev` : undefined}>
          <div className="relative">
            <input className="field pr-12 tabular-nums" inputMode="decimal" type="number" step="0.01" min="0" value={raw} onChange={(e) => setRaw(e.target.value)} disabled={active} />
            <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-ink/40">{mode === 'rot' ? 'rev' : mode === 'mass' ? 'g' : 's'}</span>
          </div>
        </Field>
        <Field label="RPM">
          <input className="field tabular-nums" inputMode="decimal" type="number" min="1" placeholder={String(calRpm)} value={rpmRaw} onChange={(e) => setRpmRaw(e.target.value)} disabled={active} />
        </Field>
      </div>
      <Field label={cal ? 'Calibration (device)' : 'Calibration (example)'} hint={cal ? `v${cal.ver} · ${cal.op}` : 'not from device'}>
        <div className="field flex items-center justify-between"><span className="tabular-nums">{gpr} g/rev</span><span className="text-xs text-ink/45">{drv === 'stepper' ? `${stepCfg.fullStepsPerRev}×${stepCfg.microstep}×${stepCfg.gearRatio} steps/rev` : `${calRpm} rpm`}</span></div>
      </Field>

      <div className="flex items-end justify-between gap-4">
        <div>
          <div className="text-sm text-ink/55 dark:text-slate-400">{mode === 'mass' ? 'Rotations required' : 'Estimated mass'}</div>
          <div className="mt-1 text-5xl font-bold tracking-tight text-sand-600 tabular-nums dark:text-sand-200">
            {plan.ok ? (mode === 'mass' ? fmt(roundTo(plan.value.rotations, 2), 2) : fmt(roundTo(plan.value.mass, 1), 1)) : '—'}
            <span className="ml-1.5 text-3xl">{mode === 'mass' ? 'rev' : 'g'}</span>
          </div>
          <div className="mt-1 h-4 text-xs text-alarm">{!plan.ok ? plan.message : limitMsg}</div>
        </div>
        <div className="text-right text-sm text-ink/55 dark:text-slate-400">Status: <b className="text-ink dark:text-slate-100">{status ? (status.out ? 'ON' : 'OFF') : 'unknown'}</b></div>
      </div>

      {plan.ok && (
        <div className="grid grid-cols-3 gap-3 rounded-2xl bg-mist/70 p-4 text-xs ring-1 ring-ink/5 dark:bg-white/5">
          <div><div className="label">Motor time</div><div className="mt-1 text-base font-semibold tabular-nums">{fmt(plan.value.time, 2)} s</div></div>
          <div><div className="label">{plan.value.sp ? 'Pulses' : 'Rotations'}</div><div className="mt-1 text-base font-semibold tabular-nums">{plan.value.sp ? plan.value.sp.pulses.toLocaleString() : `${fmt(plan.value.rotations, 2)}*`}</div></div>
          <div><div className="label">Resolution</div><div className="mt-1 text-base font-semibold tabular-nums">{plan.value.sp ? `${fmt(plan.value.sp.resolutionRotations * 360, 3)}°` : 'n/a'}</div></div>
          {!plan.value.sp && <div className="col-span-3 text-[11px] text-ink/50">* DC motor without position feedback: rotations are estimated from calibrated RPM, not measured.</div>}
          {remainingRot !== null && active && <div className="col-span-3 text-[11px] font-semibold text-sand-700 dark:text-sand-200">Remaining: {fmt(remainingRot, 2)} rev</div>}
        </div>
      )}

      <JobStatus ch={status} fresh={fresh} accent="sand" />

      <div className="mt-auto flex flex-col gap-2">
        <button onClick={start} disabled={!canStart} className="btn w-full bg-sand-600 py-4 text-base text-white shadow-lg shadow-sand-600/25 hover:bg-sand-700">
          {dir === 'rev' ? <RotateCcw size={18} /> : <Play size={18} />} START{dir === 'rev' ? ' REVERSE' : ''}
        </button>
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1 text-[11px] text-ink/50"><TimerOff size={12} /> AUTO OFF at pulse count / timer</span>
          <button onClick={() => void send({ op: 'stop', args: { ch: 'powder' } })} disabled={link !== 'connected'} className="flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold tracking-wide text-alarm hover:bg-alarm-50 disabled:opacity-40 dark:hover:bg-alarm/15">
            <Square size={14} fill="currentColor" /> STOP
          </button>
        </div>
        {drv === 'none' && dev && <p className="text-[11px] text-ink/50">Powder driver not fitted in firmware configuration.</p>}
      </div>
    </motion.section>
  );
}
