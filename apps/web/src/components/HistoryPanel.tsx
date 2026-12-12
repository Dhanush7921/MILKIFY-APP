import { useEffect, useState } from 'react';
import { CloudUpload, RefreshCw } from 'lucide-react';
import { CODE_TEXT } from '@milkify/connectivity';
import { useStore, toast } from '../lib/store';
import { api, type OperationRow } from '../lib/api';
import { syncBleHistory } from '../lib/device';
import { fmt, fmtMs } from '../lib/format';
import { Badge, SectionTitle } from './ui';

interface Row { id: string; at: number; op: string; channel: string | null; mode: string | null; target: number | null; ack: string | null; state: string | null; why: string | null; el: number | null; est: number | null; eu: string | null; meas: number | null; via: string; src: 'local' | 'cloud'; uploaded?: boolean }

const tone = (s: string | null) => (s === 'COMPLETED' ? 'ok' : s === 'FAULT' || s === 'TIMEOUT' || s === 'REJECTED' ? 'err' : s === 'STOPPED' ? 'warn' : 'idle') as 'ok' | 'err' | 'warn' | 'idle';

export function HistoryPanel() {
  const { ops, me, deviceId, events } = useStore();
  const [dev, setDev] = useState(deviceId ?? me?.devices[0]?.id ?? '');
  const [cloud, setCloud] = useState<OperationRow[]>([]);
  const [cloudEvents, setCloudEvents] = useState<{ level: string; code: string; message: string; created_at: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    if (!me || !dev) return;
    setBusy(true);
    try {
      const [o, e] = await Promise.all([api<OperationRow[]>(`/devices/${dev}/operations?limit=100`), api<typeof cloudEvents>(`/devices/${dev}/events`)]);
      setCloud(o); setCloudEvents(e);
    } catch (err) { toast((err as Error).message, 'warn'); } finally { setBusy(false); }
  };
  useEffect(() => { void load(); }, [me, dev]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows: Row[] = [
    ...cloud.map((c): Row => ({ id: c.command_id, at: Date.parse(c.created_at), op: c.op, channel: c.channel, mode: c.mode, target: c.target, ack: c.ack_code, state: c.state, why: c.why, el: c.elapsed_ms, est: c.estimate, eu: c.estimate_unit, meas: c.measured, via: c.transport, src: 'cloud' })),
    ...ops.filter((o) => !cloud.some((c) => c.command_id === o.command_id)).map((o): Row => ({ id: o.command_id, at: o.at, op: o.op, channel: o.channel, mode: o.mode, target: o.target, ack: o.ack_code, state: o.state, why: o.why, el: o.elapsed_ms, est: o.estimate, eu: o.estimate_unit, meas: o.measured, via: o.transport, src: 'local', uploaded: o.uploaded })),
  ].sort((a, b) => b.at - a.at);
  const pendingUpload = ops.filter((o) => o.transport === 'ble' && !o.uploaded && o.op === 'start').length;

  return (
    <div className="grid gap-5">
      <section className="card p-5 sm:p-6">
        <SectionTitle kicker="Operations" title="History" right={
          <div className="flex flex-wrap items-center gap-2">
            {me && me.devices.length > 0 && (
              <select className="field py-2 text-sm" value={dev} onChange={(e) => setDev(e.target.value)}>{me.devices.map((d) => <option key={d.id} value={d.id}>{d.id}</option>)}</select>
            )}
            {me && pendingUpload > 0 && <button className="btn-ghost" onClick={() => void syncBleHistory().then(load)}><CloudUpload size={15} /> Upload {pendingUpload} offline</button>}
            {me && <button className="btn-ghost" disabled={busy} onClick={() => void load()}><RefreshCw size={15} className={busy ? 'animate-spin' : ''} /> Refresh</button>}
          </div>} />
        {!me && <p className="mb-3 text-xs text-ink/55">Showing operations recorded on this device only. Sign in to see the shared cloud log.</p>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead><tr className="text-left">{['Time', 'Operation', 'Target', 'Result', 'Elapsed', 'Estimate', 'Measured', 'Via'].map((h) => <th key={h} className="label pb-2 pr-3">{h}</th>)}</tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={8} className="py-6 text-center text-ink/45">No operations yet.</td></tr>}
              {rows.slice(0, 200).map((r) => (
                <tr key={r.id} className="border-t border-ink/5 align-top dark:border-white/5">
                  <td className="py-2 pr-3 whitespace-nowrap tabular-nums text-ink/60">{new Date(r.at).toLocaleString()}</td>
                  <td className="py-2 pr-3"><b>{r.op}</b> {r.channel ?? ''}<div className="font-mono text-[10px] text-ink/40">{r.id.slice(0, 12)}</div></td>
                  <td className="py-2 pr-3 tabular-nums">{r.target !== null ? `${r.target} ${r.mode === 'time' ? 's' : r.mode === 'volume' ? 'ml' : r.mode === 'grams' ? 'g' : r.mode === 'rot' ? 'rev' : r.mode ?? ''}` : '—'}</td>
                  <td className="py-2 pr-3">{r.state ? <Badge tone={tone(r.state)}>{r.state.toLowerCase()}</Badge> : r.ack ? <Badge tone={r.ack === 'OK' || r.ack === 'ACCEPTED' ? 'idle' : 'err'}>{r.ack}</Badge> : '—'}
                    {r.why && <div className="mt-0.5 text-[11px] text-ink/50">{CODE_TEXT[r.why] ?? r.why}</div>}</td>
                  <td className="py-2 pr-3 tabular-nums">{fmtMs(r.el)}</td>
                  <td className="py-2 pr-3 tabular-nums">{r.est !== null ? `${fmt(r.est, 2)} ${r.eu ?? ''}` : '—'}<div className="text-[10px] text-ink/40">calculated</div></td>
                  <td className="py-2 pr-3 tabular-nums">{r.meas !== null ? fmt(r.meas, 2) : <span className="text-ink/40">no sensor</span>}</td>
                  <td className="py-2 pr-3 text-xs uppercase text-ink/55">{r.via}{r.src === 'local' && <div className="normal-case text-[10px]">{r.via === 'ble' ? (r.uploaded ? 'uploaded' : 'on this device') : 'local copy'}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card p-5 sm:p-6">
        <SectionTitle kicker="Faults & events" title="Device events" />
        <ul className="max-h-80 divide-y divide-ink/5 overflow-y-auto text-sm dark:divide-white/5">
          {cloudEvents.length === 0 && events.length === 0 && <li className="py-4 text-ink/45">No events received.</li>}
          {[...events].reverse().map((e, i) => <li key={`l${i}`} className="flex gap-3 py-2"><Badge tone={e.lvl === 'error' ? 'err' : e.lvl === 'warn' ? 'warn' : 'idle'}>{e.code}</Badge><span>{e.msg}</span><span className="ml-auto text-xs text-ink/40">live · up {fmtMs(e.up)}</span></li>)}
          {cloudEvents.map((e, i) => <li key={`c${i}`} className="flex gap-3 py-2"><Badge tone={e.level === 'error' ? 'err' : e.level === 'warn' ? 'warn' : 'idle'}>{e.code}</Badge><span>{e.message}</span><span className="ml-auto whitespace-nowrap text-xs text-ink/40">{new Date(e.created_at).toLocaleString()}</span></li>)}
        </ul>
      </section>
    </div>
  );
}
