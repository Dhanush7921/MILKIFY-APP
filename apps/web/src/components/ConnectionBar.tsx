import { useEffect, useState } from 'react';
import { Bluetooth, Wifi, Plug, Unplug, Signal, Cpu, Clock } from 'lucide-react';
import { bleSupport, type BleSupport } from '@milkify/connectivity';
import { useStore, freshness } from '../lib/store';
import { connectBle, connectWifi, disconnect } from '../lib/device';
import { defaultMqttUrl } from '../lib/config';
import { ago } from '../lib/format';
import { Badge, FreshTag } from './ui';

export function ConnectionBar({ now, onNeedSignIn }: { now: number; onNeedSignIn: () => void }) {
  const { transport, link, linkDetail, dev, devAt, me, deviceId, deviceOnline } = useStore();
  const [mode, setMode] = useState<'ble' | 'mqtt'>(transport ?? 'ble');
  const [ble, setBle] = useState<BleSupport | null>(null);
  const [selected, setSelected] = useState<string>('');
  useEffect(() => { bleSupport().then(setBle); }, []);
  useEffect(() => { if (transport) setMode(transport); }, [transport]);
  useEffect(() => { if (!selected && me?.devices[0]) setSelected(me.devices[0].id); }, [me, selected]);

  const f = freshness(devAt, now);
  const connected = link === 'connected';
  const busy = link === 'connecting';
  const statusText = !transport ? 'Disconnected' : link === 'connected' ? (f === 'live' ? 'Connected' : deviceOnline === false ? 'Device offline' : f === 'none' ? 'Waiting for device' : 'Telemetry stale') : link === 'connecting' ? 'Connecting…' : link === 'error' ? 'Error' : 'Disconnected';
  const tone = !transport || link !== 'connected' ? (link === 'error' ? 'err' : busy ? 'warn' : 'err') : f === 'live' ? 'ok' : 'warn';
  const color = { ok: 'text-mint-600 dark:text-mint-300', warn: 'text-amber-600 dark:text-amber-300', err: 'text-alarm dark:text-red-300' }[tone];

  const doConnect = async () => {
    if (mode === 'ble') return connectBle();
    if (!me) return onNeedSignIn();
    const url = me.mqttUrl || defaultMqttUrl();
    if (!selected) return;
    return connectWifi(selected, url);
  };

  return (
    <section className="card p-4 sm:p-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
        <div className="flex items-center gap-3">
          <span className="label w-24 shrink-0">Connection</span>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setMode('ble')} disabled={connected || busy}
              className={`btn px-4 py-2.5 ${mode === 'ble' ? 'bg-sky-100 text-sky-700 ring-2 ring-sky-500/30 dark:bg-sky-500/20 dark:text-sky-100' : 'bg-mist text-ink/60 dark:bg-white/5 dark:text-slate-400'}`}>
              <Bluetooth size={16} /> Bluetooth
            </button>
            <button onClick={() => setMode('mqtt')} disabled={connected || busy}
              className={`btn px-4 py-2.5 ${mode === 'mqtt' ? 'bg-mint-100 text-mint-700 ring-2 ring-mint-500/30 dark:bg-mint-500/20 dark:text-mint-100' : 'bg-mist text-ink/60 dark:bg-white/5 dark:text-slate-400'}`}>
              <Wifi size={16} /> Wi-Fi
            </button>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {mode === 'ble' && ble && !ble.supported && <p className="text-xs text-amber-700 dark:text-amber-300">{ble.reason}</p>}
          {mode === 'mqtt' && !me && <p className="text-xs text-ink/60 dark:text-slate-400">Sign in to use Wi-Fi / cloud control.</p>}
          {mode === 'mqtt' && me && (
            <select value={selected} onChange={(e) => setSelected(e.target.value)} disabled={connected || busy} className="field max-w-xs py-2 text-sm">
              {me.devices.length === 0 && <option value="">No devices assigned</option>}
              {me.devices.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.id} ({d.role})</option>)}
            </select>
          )}
          {!transport || link === 'disconnected' || link === 'error' ? (
            <button onClick={doConnect} disabled={(mode === 'ble' && ble?.supported === false) || (mode === 'mqtt' && !!me && !selected)}
              className="btn bg-ink text-white hover:bg-ink-2 dark:bg-sky-600 dark:hover:bg-sky-500">
              <Plug size={16} /> {mode === 'ble' ? 'Scan & connect' : me ? 'Connect' : 'Sign in'}
            </button>
          ) : (
            <button onClick={() => disconnect()} className="btn-ghost"><Unplug size={16} /> Disconnect</button>
          )}
        </div>

        <div className="flex flex-col items-start gap-1 lg:items-end">
          <div className={`text-base font-semibold ${color}`}>ESP32 <span className="opacity-50">/</span> {statusText}</div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink/55 dark:text-slate-400">
            {(dev?.dev ?? deviceId) && <span className="flex items-center gap-1"><Cpu size={12} />{dev?.dev ?? deviceId}</span>}
            {dev && <span>fw {dev.fw}</span>}
            {transport === 'mqtt' && dev?.wifi.rssi !== undefined && dev.wifi.rssi !== 0 && <span className="flex items-center gap-1"><Signal size={12} />{dev.wifi.rssi} dBm</span>}
            {transport && <span className="flex items-center gap-1"><Clock size={12} />{ago(devAt, now)}</span>}
            {transport && <FreshTag f={f} />}
          </div>
          {linkDetail && link !== 'connected' && <div className="max-w-xs truncate text-[11px] text-ink/45 dark:text-slate-500">{linkDetail}</div>}
        </div>
      </div>
      {dev && (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-ink/5 pt-3 dark:border-white/5">
          <Badge tone={dev.ble ? 'info' : 'idle'}>BLE {dev.ble ? 'paired' : 'idle'}</Badge>
          <Badge tone={dev.wifi.st === 'connected' ? 'ok' : dev.wifi.st === 'unprovisioned' ? 'idle' : 'warn'}>Wi-Fi {dev.wifi.st}</Badge>
          <Badge tone={dev.mqtt ? 'ok' : 'idle'}>Cloud {dev.mqtt ? 'online' : 'offline'}</Badge>
          <Badge tone={dev.estop === 1 ? 'err' : dev.estop === 0 ? 'ok' : 'warn'} pulse={dev.estop === 1}>E-stop {dev.estop === 1 ? 'ACTIVE' : dev.estop === 0 ? 'healthy' : 'not fitted'}</Badge>
          <Badge tone={dev.lc ? 'info' : 'warn'}>Local confirm {dev.lc ? 'required' : 'off'}</Badge>
          <Badge tone={dev.ts ? 'ok' : 'warn'}>Clock {dev.ts ? 'synced' : 'unsynced'}</Badge>
          {dev.fault && <Badge tone="err" pulse>Fault {dev.fault.code}</Badge>}
        </div>
      )}
    </section>
  );
}
