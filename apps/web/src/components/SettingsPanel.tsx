import { useEffect, useState } from 'react';
import { BadgeCheck, Copy, KeyRound, LogOut, RadioTower, ShieldAlert, Trash2, UserPlus, Wifi } from 'lucide-react';
import { useStore, toast } from '../lib/store';
import { send } from '../lib/device';
import { api, supabase } from '../lib/api';
import { useDeviceRole } from '../lib/roles';
import { APP_VERSION, defaultMqttUrl } from '../lib/config';
import { fmt, parseNum } from '../lib/format';
import { AuthPanel } from './AuthPanel';
import { Badge, Field, SectionTitle } from './ui';

export function SettingsPanel() {
  const { me } = useStore();
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="card p-5 sm:p-6 lg:col-span-2">
        <SectionTitle kicker="Account" title={me ? 'Signed in' : 'Sign in for Wi-Fi / cloud control'} right={me && (
          <button className="btn-ghost" onClick={() => void supabase?.auth.signOut()}><LogOut size={15} /> Sign out</button>
        )} />
        {me ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">{me.user.email}</span>
            {me.admin && <Badge tone="info">administrator</Badge>}
            <span className="text-ink/50">· {me.devices.length} device{me.devices.length === 1 ? '' : 's'} assigned</span>
          </div>
        ) : <AuthPanel />}
      </section>
      <DeviceControls />
      {me?.admin && <RegisterDevice />}
      <ProvisionWifi />
      {me?.admin && <Members />}
      <section className="card p-5 sm:p-6 lg:col-span-2">
        <div className="flex items-start gap-3 text-sm">
          <ShieldAlert size={20} className="mt-0.5 shrink-0 text-alarm" />
          <div>
            <b>MILKIFY V{APP_VERSION} — engineering release. Not for infant use.</b>
            <p className="mt-1 text-ink/60 dark:text-slate-400">Infant feeding use is restricted until qualified hardware, dosing accuracy, food-contact hygiene and electrical safety validation are completed and documented. The software STOP controls are requests; the hard-wired emergency stop must cut actuator power independently of the ESP32.</p>
          </div>
        </div>
      </section>
    </div>
  );
}

function DeviceControls() {
  const { dev, link, transport } = useStore();
  const { canEngineer, role } = useDeviceRole();
  const [bench, setBench] = useState('');
  const connected = link === 'connected';
  const b = parseNum(bench);
  return (
    <section className="card p-5 sm:p-6">
      <SectionTitle kicker="Connected device" title={dev ? dev.dev : 'No device'} right={dev && <Badge tone="idle">fw {dev.fw}</Badge>} />
      {!connected ? <p className="text-sm text-ink/55">Connect over Bluetooth or Wi-Fi to manage the device.</p> : (
        <div className="space-y-4 text-sm">
          <p className="text-ink/60 dark:text-slate-400">Access: <b>{transport === 'ble' ? 'local Bluetooth (bonded, passkey)' : role ?? 'none'}</b>{!canEngineer && ' · engineering actions need the engineer role or a local Bluetooth session.'}</p>
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost" disabled={!canEngineer || !dev?.fault} onClick={() => void send({ op: 'clear_fault' })}><BadgeCheck size={15} /> Clear fault{dev?.fault ? ` (${dev.fault.code})` : ''}</button>
            <button className="btn-ghost" onClick={() => void send({ op: 'get_log' })}>Read device log</button>
            <button className="btn-ghost" onClick={() => void send({ op: 'ping' })}>Ping</button>
          </div>
          <div className="flex items-end gap-2">
            <Field label="Bench target (reference only)" hint={dev?.bench !== undefined ? `now ${fmt(dev.bench, 1)} °C` : undefined}>
              <input className="field py-2" type="number" step="0.5" min={0} max={45} value={bench} onChange={(e) => setBench(e.target.value)} placeholder="°C, 0–45" />
            </Field>
            <button className="btn-ghost mb-0.5" disabled={!canEngineer || !(b >= 0 && b <= 45)} onClick={() => void send({ op: 'set_bench', args: { c: b } })}>Save</button>
          </div>
          {transport === 'ble' && (
            <button className="btn-ghost text-alarm" onClick={() => void send({ op: 'wifi_clear' })}><Trash2 size={15} /> Erase Wi-Fi and cloud credentials</button>
          )}
        </div>
      )}
    </section>
  );
}

function RegisterDevice() {
  const { deviceId } = useStore();
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [out, setOut] = useState<{ id: string; secret: string } | null>(null);
  useEffect(() => { if (!id && deviceId) setId(deviceId); }, [deviceId, id]);
  const reg = async () => {
    try {
      const r = await api<{ id: string; secret: string }>('/devices', { method: 'POST', body: JSON.stringify({ id: id.trim().toUpperCase(), name: name.trim() }) });
      setOut(r);
      sessionStorage.setItem('milkify.pendingSecret', JSON.stringify(r));
      toast('Device registered. Provision the secret over Bluetooth now.', 'ok');
      const me = await api('/me'); useStore.setState({ me: me as never });
    } catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <section className="card p-5 sm:p-6">
      <SectionTitle kicker="Administrator" title="Register a device" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Device ID" hint="shown on serial / BLE name"><input className="field py-2 uppercase" value={id} onChange={(e) => setId(e.target.value)} placeholder="MLK-XXXXXX" /></Field>
        <Field label="Name"><input className="field py-2" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Bench unit 1" /></Field>
      </div>
      <button className="btn mt-3 bg-ink text-white hover:bg-ink-2 dark:bg-sky-600" disabled={!/^MLK-[0-9A-Fa-f]{6}$/.test(id.trim()) || !name.trim()} onClick={() => void reg()}><KeyRound size={15} /> Register &amp; issue secret</button>
      {out && (
        <div className="mt-4 rounded-2xl bg-amber-50 p-3 text-xs ring-1 ring-amber-300/50 dark:bg-amber-400/10">
          <b>Device secret for {out.id} (shown once):</b>
          <div className="mt-1 flex items-center gap-2"><code className="break-all font-mono">{out.secret}</code>
            <button aria-label="Copy secret" className="rounded-lg p-1.5 hover:bg-black/5" onClick={() => void navigator.clipboard.writeText(out.secret).then(() => toast('Copied', 'ok'))}><Copy size={14} /></button></div>
          <p className="mt-1 text-ink/60">It has been pre-filled in “Provision Wi-Fi over Bluetooth”. Re-registering issues a new secret and disconnects the old one.</p>
        </div>
      )}
    </section>
  );
}

function ProvisionWifi() {
  const { transport, link, me } = useStore();
  const pending = (() => { try { return JSON.parse(sessionStorage.getItem('milkify.pendingSecret') ?? 'null') as { id: string; secret: string } | null; } catch { return null; } })();
  const [ssid, setSsid] = useState('');
  const [pass, setPass] = useState('');
  const [url, setUrl] = useState(me?.mqttUrl || defaultMqttUrl());
  const [secret, setSecret] = useState(pending?.secret ?? '');
  useEffect(() => { if (!url && me?.mqttUrl) setUrl(me.mqttUrl); }, [me, url]);
  const ok = transport === 'ble' && link === 'connected';
  const valid = ssid.length >= 1 && ssid.length <= 32 && pass.length <= 63 && /^wss:\/\//.test(url) && secret.length >= 16;
  const go = async () => {
    const r = await send({ op: 'wifi_set', args: { ssid, pass, url, secret } });
    if (r.ack?.ok) { toast('Wi-Fi and cloud credentials stored on the device', 'ok'); setPass(''); sessionStorage.removeItem('milkify.pendingSecret'); }
  };
  return (
    <section className="card p-5 sm:p-6">
      <SectionTitle kicker="Bluetooth only" title="Provision Wi-Fi" right={<Wifi size={18} className="text-mint-600" />} />
      {!ok && <p className="mb-3 text-xs text-ink/55">Connect to the device over Bluetooth first. Credentials are only accepted on the bonded, encrypted local link.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Wi-Fi SSID"><input className="field py-2" maxLength={32} value={ssid} onChange={(e) => setSsid(e.target.value)} autoComplete="off" /></Field>
        <Field label="Wi-Fi password"><input className="field py-2" type="password" maxLength={63} value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" /></Field>
        <Field label="Broker URL (wss)"><input className="field py-2" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="wss://…/mqtt" /></Field>
        <Field label="Device secret"><input className="field py-2 font-mono" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" /></Field>
      </div>
      <button className="btn mt-3 w-full bg-mint-600 text-white hover:bg-mint-700" disabled={!ok || !valid} onClick={() => void go()}><RadioTower size={15} /> Send to device</button>
    </section>
  );
}

function Members() {
  const { me, deviceId } = useStore();
  const [dev, setDev] = useState(deviceId ?? me?.devices[0]?.id ?? '');
  const [rows, setRows] = useState<{ user_id: string; role: string }[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'engineer' | 'operator' | 'viewer'>('operator');
  const load = async (d = dev) => { if (!d) return; try { setRows(await api(`/devices/${d}/members`)); } catch (e) { toast((e as Error).message, 'warn'); } };
  useEffect(() => { void load(); }, [dev]); // eslint-disable-line react-hooks/exhaustive-deps
  const setMember = async (r: typeof role | null) => {
    try { await api(`/devices/${dev}/members`, { method: 'POST', body: JSON.stringify({ email: email.trim(), role: r }) }); toast(r ? `Granted ${r}` : 'Access removed', 'ok'); await load(); } catch (e) { toast((e as Error).message, 'error'); }
  };
  const revoke = async () => {
    if (!confirmRevoke(dev)) return;
    try { await api(`/devices/${dev}/revoke`, { method: 'POST' }); toast(`${dev} revoked and disconnected`, 'ok'); useStore.setState({ me: await api('/me') }); } catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <section className="card p-5 sm:p-6 lg:col-span-2">
      <SectionTitle kicker="Administrator" title="Access control" right={
        <select className="field max-w-[16rem] py-2 text-sm" value={dev} onChange={(e) => setDev(e.target.value)}>
          {me?.devices.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.id}{d.revoked ? ' (revoked)' : ''}</option>)}
        </select>} />
      {!dev ? <p className="text-sm text-ink/55">Register a device first.</p> : (
        <>
          <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto] sm:items-end">
            <Field label="User email (verified account)"><input className="field py-2" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <select className="field py-2" value={role} onChange={(e) => setRole(e.target.value as typeof role)}><option value="viewer">viewer</option><option value="operator">operator</option><option value="engineer">engineer</option></select>
            <button className="btn-ghost" disabled={!email} onClick={() => void setMember(role)}><UserPlus size={15} /> Grant</button>
            <button className="btn-ghost text-alarm" disabled={!email} onClick={() => void setMember(null)}>Remove</button>
          </div>
          <ul className="mt-4 divide-y divide-ink/5 text-sm dark:divide-white/5">
            {rows.length === 0 && <li className="py-2 text-ink/50">No members yet.</li>}
            {rows.map((r) => <li key={r.user_id} className="flex justify-between py-2"><code className="text-xs text-ink/60">{r.user_id}</code><Badge tone="info">{r.role}</Badge></li>)}
          </ul>
          <button className="btn-ghost mt-4 text-alarm" onClick={() => void revoke()}><Trash2 size={15} /> Revoke device credential</button>
        </>
      )}
    </section>
  );
}

function confirmRevoke(id: string): boolean {
  // Revocation is reversible only by re-registering (which issues a new secret), so ask explicitly.
  return window.confirm(`Revoke ${id}? The device is disconnected immediately and must be re-registered and re-provisioned to reconnect.`);
}
