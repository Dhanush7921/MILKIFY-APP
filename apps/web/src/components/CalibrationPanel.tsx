import { useState } from 'react';
import { Plus, Trash2, Upload, Scale, Thermometer, Cog, FlaskConical } from 'lucide-react';
import { attempt, flowFromTrial, gramsPerRevFromTrial, rpmFromTrial, roundTo, stepperPlan, temperatureOffset, trialStats } from '@milkify/calibration';
import { useStore, toast } from '../lib/store';
import { send } from '../lib/device';
import { api } from '../lib/api';
import { useDeviceRole } from '../lib/roles';
import { fmt, parseNum } from '../lib/format';
import { Field, SectionTitle, Segmented, Stat } from './ui';

type Kind = 'water1' | 'water2' | 'powder_gpr' | 'powder_rpm';
const KINDS: Record<Kind, { label: string; input: string; inUnit: string; measured: string; mUnit: string; unit: string; derive: (input: number, measured: number) => number; calKey: 'flow1' | 'flow2' | 'gpr' | 'rpm' }> = {
  water1: { label: 'Pump 1 flow', input: 'Run time', inUnit: 's', measured: 'Measured volume', mUnit: 'ml', unit: 'ml/s', derive: (i, m) => flowFromTrial(m, i), calKey: 'flow1' },
  water2: { label: 'Pump 2 flow', input: 'Run time', inUnit: 's', measured: 'Measured volume', mUnit: 'ml', unit: 'ml/s', derive: (i, m) => flowFromTrial(m, i), calKey: 'flow2' },
  powder_gpr: { label: 'Powder g/rev', input: 'Rotations', inUnit: 'rev', measured: 'Measured mass', mUnit: 'g', unit: 'g/rev', derive: (i, m) => gramsPerRevFromTrial(m, i), calKey: 'gpr' },
  powder_rpm: { label: 'Motor RPM', input: 'Run time', inUnit: 's', measured: 'Counted revolutions', mUnit: 'rev', unit: 'rpm', derive: (i, m) => rpmFromTrial(m, i), calKey: 'rpm' },
};

interface Row { input: string; measured: string }

export function CalibrationPanel() {
  const { cal, dev, link, deviceId, me } = useStore();
  const { canEngineer } = useDeviceRole();
  const [kind, setKind] = useState<Kind>('water1');
  const [rows, setRows] = useState<Row[]>([{ input: '', measured: '' }, { input: '', measured: '' }, { input: '', measured: '' }]);
  const [note, setNote] = useState('');
  const k = KINDS[kind];
  const connected = link === 'connected';
  const allowed = connected && canEngineer;

  const per = rows.map((r) => {
    const i = parseNum(r.input); const m = parseNum(r.measured);
    if (!Number.isFinite(i) && !Number.isFinite(m)) return null;
    return attempt(() => k.derive(i, m));
  });
  const values = per.flatMap((p) => (p && p.ok ? [p.value] : []));
  const current = cal ? cal[k.calKey] : undefined;
  const stats = attempt(() => trialStats(values, current));
  const proposed = stats.ok ? roundTo(stats.value.mean, 4) : NaN;
  const anyError = per.some((p) => p && !p.ok);

  const apply = async () => {
    if (!stats.ok || !deviceId) return;
    const r = await send({ op: 'set_cal', args: { [k.calKey]: proposed, op: (me?.user.email ?? 'local').slice(0, 24) } as never });
    if (!r.ack?.ok) return;
    toast(`${k.label} set to ${proposed} ${k.unit} on the device`, 'ok');
    await send({ op: 'get_cal' }, { quiet: true });
    if (me) {
      try {
        await api(`/devices/${deviceId}/calibrations`, { method: 'POST', body: JSON.stringify({
          channel: kind, value: proposed, unit: k.unit,
          trials: rows.flatMap((x) => { const i = parseNum(x.input), m = parseNum(x.measured); return Number.isFinite(i) && Number.isFinite(m) ? [{ input: i, measured: m }] : []; }),
          stats: { n: stats.value.n, mean: stats.value.mean, stdDev: stats.value.stdDev, cvPercent: Number.isFinite(stats.value.cvPercent) ? stats.value.cvPercent : null, previous: current ?? null },
          device_cal_version: cal ? cal.ver + 1 : null, note: note || undefined,
        }) });
        toast('Calibration record saved to the cloud log', 'ok');
      } catch (e) { toast(`Record not uploaded: ${(e as Error).message}`, 'warn'); }
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <section className="card p-5 sm:p-6">
        <SectionTitle kicker="Bench trials" title="Calibrate from measurements" right={cal ? <span className="chip bg-mist text-ink/60 dark:bg-white/10 dark:text-slate-300">device v{cal.ver}</span> : undefined} />
        <Segmented value={kind} onChange={(v) => { setKind(v); setRows([{ input: '', measured: '' }, { input: '', measured: '' }, { input: '', measured: '' }]); }} accent="mint"
          options={(Object.keys(KINDS) as Kind[]).map((x) => ({ value: x, label: KINDS[x].label }))} />
        <p className="mt-3 text-xs text-ink/55 dark:text-slate-400">Run the mechanism for a known {k.input.toLowerCase()}, weigh or measure the real output with a reference instrument, and enter each trial. At least two trials are required. The mean is applied; spread is shown so poor repeatability is visible before you commit.</p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[440px] text-sm">
            <thead><tr className="text-left"><th className="label pb-2">#</th><th className="label pb-2">{k.input} ({k.inUnit})</th><th className="label pb-2">{k.measured} ({k.mUnit})</th><th className="label pb-2 text-right">Result ({k.unit})</th><th /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-ink/5 dark:border-white/5">
                  <td className="py-2 pr-2 text-ink/45">{i + 1}</td>
                  <td className="py-2 pr-2"><input className="field py-2 tabular-nums" type="number" inputMode="decimal" step="any" value={r.input} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, input: e.target.value } : x)))} /></td>
                  <td className="py-2 pr-2"><input className="field py-2 tabular-nums" type="number" inputMode="decimal" step="any" value={r.measured} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, measured: e.target.value } : x)))} /></td>
                  <td className="py-2 text-right tabular-nums">{per[i] ? (per[i]!.ok ? fmt(per[i]!.value, 4) : <span className="text-xs text-alarm">{per[i]!.message}</span>) : '—'}</td>
                  <td className="py-2 pl-2 text-right"><button aria-label="Remove trial" disabled={rows.length <= 2} onClick={() => setRows(rows.filter((_, j) => j !== i))} className="rounded-lg p-2 text-ink/40 hover:bg-alarm-50 hover:text-alarm disabled:opacity-30"><Trash2 size={15} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button onClick={() => setRows([...rows, { input: '', measured: '' }])} disabled={rows.length >= 20} className="btn-ghost mt-2"><Plus size={15} /> Add trial</button>

        <div className="mt-5 grid grid-cols-2 gap-4 rounded-2xl bg-mist/70 p-4 ring-1 ring-ink/5 sm:grid-cols-4 dark:bg-white/5">
          <Stat label="Mean" value={stats.ok ? fmt(stats.value.mean, 4) : '—'} unit={k.unit} tone="mint" />
          <Stat label="Std dev" value={stats.ok ? fmt(stats.value.stdDev, 4) : '—'} />
          <Stat label="CV" value={stats.ok ? fmt(stats.value.cvPercent, 2) : '—'} unit="%" sub={stats.ok && stats.value.cvPercent > 5 ? 'poor repeatability' : undefined} />
          <Stat label="vs current" value={stats.ok && stats.value.meanErrorPercent !== undefined ? fmt(stats.value.meanErrorPercent, 2) : '—'} unit="%" sub={current !== undefined ? `current ${current} ${k.unit}` : 'device value unknown'} />
        </div>
        {!stats.ok && values.length > 0 && <p className="mt-2 text-xs text-ink/55">{stats.message}</p>}

        <Field label="Note (optional)"><input className="field mt-4" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Instrument, batch, conditions" /></Field>
        <button onClick={() => void apply()} disabled={!allowed || !stats.ok || anyError} className="btn mt-4 w-full bg-mint-600 py-3.5 text-white hover:bg-mint-700">
          <Upload size={16} /> Apply {stats.ok ? `${proposed} ${k.unit}` : ''} to device
        </button>
        <p className="mt-2 text-[11px] text-ink/50">{!connected ? 'Connect to the device first.' : !canEngineer ? 'Engineer role (or a local Bluetooth session) is required to change calibration.' : 'Stored in ESP32 NVS with a CRC and a new calibration version. Every change is logged.'}</p>
      </section>

      <div className="flex flex-col gap-5">
        <StepperCard allowed={allowed} />
        <TemperatureCard allowed={allowed} />
        <LoadCellCard allowed={allowed} hasScale={dev?.scale !== null && dev?.scale !== undefined} sf={cal?.sf} />
      </div>
    </div>
  );
}

function StepperCard({ allowed }: { allowed: boolean }) {
  const { cal, me } = useStore();
  const [fsr, setFsr] = useState(''); const [micro, setMicro] = useState(''); const [gear, setGear] = useState('');
  const f = fsr ? Number(fsr) : cal?.fsr ?? 200; const m = micro ? Number(micro) : cal?.micro ?? 16; const g = gear ? parseNum(gear) : cal?.gear ?? 1;
  const plan = attempt(() => stepperPlan(1, cal?.rpm ?? 60, { fullStepsPerRev: f, microstep: m, gearRatio: g }));
  const save = async () => {
    const r = await send({ op: 'set_cal', args: { fsr: f, micro: m, gear: g, op: (me?.user.email ?? 'local').slice(0, 24) } });
    if (r.ack?.ok) { toast('Stepper drive parameters saved', 'ok'); await send({ op: 'get_cal' }, { quiet: true }); }
  };
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center gap-2"><Cog size={16} className="text-sand-600" /><span className="label">Stepper drive</span></div>
      <div className="grid grid-cols-3 gap-2">
        <Field label="Steps/rev"><input className="field py-2" type="number" placeholder={String(cal?.fsr ?? 200)} value={fsr} onChange={(e) => setFsr(e.target.value)} /></Field>
        <Field label="Microstep"><input className="field py-2" type="number" placeholder={String(cal?.micro ?? 16)} value={micro} onChange={(e) => setMicro(e.target.value)} /></Field>
        <Field label="Gear"><input className="field py-2" type="number" step="any" placeholder={String(cal?.gear ?? 1)} value={gear} onChange={(e) => setGear(e.target.value)} /></Field>
      </div>
      <p className="mt-2 text-xs text-ink/55">{plan.ok ? `${plan.value.pulsesPerRev} pulses per output revolution · resolution ${fmt(plan.value.resolutionRotations, 6)} rev` : plan.message}</p>
      <button onClick={() => void save()} disabled={!allowed || !plan.ok || (!fsr && !micro && !gear)} className="btn-ghost mt-3 w-full">Save drive parameters</button>
    </section>
  );
}

function TemperatureCard({ allowed }: { allowed: boolean }) {
  const { dev, cal, me } = useStore();
  const [ref, setRef] = useState('');
  const raw = dev?.temp && cal ? dev.temp.c - cal.toff : NaN;
  const off = attempt(() => temperatureOffset(parseNum(ref), raw));
  const save = async () => {
    if (!off.ok) return;
    const r = await send({ op: 'set_cal', args: { toff: roundTo(off.value, 3), op: (me?.user.email ?? 'local').slice(0, 24) } });
    if (r.ack?.ok) { toast(`Temperature offset ${roundTo(off.value, 3)} °C saved`, 'ok'); await send({ op: 'get_cal' }, { quiet: true }); }
  };
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center gap-2"><Thermometer size={16} className="text-sky-600" /><span className="label">Temperature offset</span></div>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <Stat label="Sensor (raw)" value={Number.isFinite(raw) ? fmt(raw, 2) : 'unavailable'} unit={Number.isFinite(raw) ? '°C' : undefined} />
        <Stat label="Current offset" value={cal ? fmt(cal.toff, 3) : '—'} unit="°C" />
      </div>
      <Field label="Reference thermometer"><input className="field mt-3 py-2" type="number" step="0.01" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="°C" /></Field>
      <p className="mt-2 text-xs text-ink/55">{ref ? (off.ok ? `New offset ${fmt(off.value, 3)} °C` : off.message) : 'Hold the probe and a calibrated reference in the same stirred water.'}</p>
      <button onClick={() => void save()} disabled={!allowed || !off.ok} className="btn-ghost mt-3 w-full">Save offset</button>
    </section>
  );
}

function LoadCellCard({ allowed, hasScale, sf }: { allowed: boolean; hasScale: boolean; sf?: number }) {
  const [mass, setMass] = useState('');
  const m = parseNum(mass);
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center gap-2"><Scale size={16} className="text-mint-600" /><span className="label">Load cell (optional HX711)</span></div>
      {!hasScale ? (
        <p className="flex items-start gap-2 text-xs text-ink/55"><FlaskConical size={14} className="mt-0.5 shrink-0" /><span>No load cell is reporting. Set <code className="font-mono">HX711_ENABLED 1</code> in firmware config.h and wire the HX711 to use measured-mass stop and scale calibration.</span></p>
      ) : (
        <>
          <p className="text-xs text-ink/55">Scale factor: {sf ? `${fmt(sf, 3)} counts/g` : 'uncalibrated'}. Tare with the empty container, then place a known reference mass.</p>
          <div className="mt-3 flex gap-2">
            <button onClick={() => void send({ op: 'tare' })} disabled={!allowed} className="btn-ghost flex-1">Tare</button>
            <input className="field flex-1 py-2" type="number" step="any" value={mass} onChange={(e) => setMass(e.target.value)} placeholder="Known g" />
            <button onClick={() => void send({ op: 'scale_cal', args: { mass: m } })} disabled={!allowed || !(m > 0)} className="btn-ghost flex-1">Calibrate</button>
          </div>
        </>
      )}
    </section>
  );
}
