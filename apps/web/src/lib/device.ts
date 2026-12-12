import {
  BleTransport, DeviceClient, MqttTransport, CODE_TEXT, type CommandBody, type DeviceMessage, type SendResult, type Transport,
} from '@milkify/connectivity';
import { accessToken, api } from './api';
import { get, resetDeviceState, set, term, toast, upsertOp } from './store';

/** Single device session: one active transport at a time, never replays commands. */
const client = new DeviceClient(7000);
let transport: Transport | null = null;
let unsubs: (() => void)[] = [];

function onMessage(m: DeviceMessage) {
  const now = Date.now();
  switch (m.t) {
    case 'dev': {
      const prevFault = get().dev?.fault?.code;
      set({ dev: m, devAt: now, deviceId: m.dev });
      if (m.fault && m.fault.code !== prevFault) toast(`Device fault ${m.fault.code}: ${m.fault.msg}`, 'error');
      break;
    }
    case 'ch': {
      set((s) => ({ ch: { ...s.ch, [m.ch]: m }, chAt: { ...s.chAt, [m.ch]: now } }));
      if (m.job) {
        upsertOp({ command_id: m.job, channel: m.ch, state: m.st, why: m.why ?? null, elapsed_ms: m.el, estimate: m.est ?? null, estimate_unit: m.eu ?? null, measured: m.meas ?? null });
      }
      break;
    }
    case 'cal': set({ cal: m, calAt: now }); break;
    case 'log':
      set((s) => ({ events: [...s.events.slice(-199), m] }));
      term('rx', `[${m.code}] ${m.msg}`, m.lvl);
      return;
    case 'ack':
      term('rx', `ACK ${m.id.slice(0, 8)} ${m.ok ? 'OK' : 'NO'} ${m.code}${m.msg ? ` - ${m.msg}` : ''}`, m.ok ? 'info' : 'warn');
      upsertOp({ command_id: m.id, ack_code: m.code });
      return;
  }
}

async function attach(t: Transport) {
  await disconnect();
  transport = t;
  resetDeviceState();
  set({ transport: t.kind, link: 'connecting', linkDetail: '' });
  unsubs.push(t.onState((s, d) => {
    set({ link: s, linkDetail: d ?? '' });
    term('sys', `${t.kind.toUpperCase()} ${s}${d ? `: ${d}` : ''}`, s === 'error' ? 'error' : 'info');
  }));
  unsubs.push(t.onMessage(onMessage));
  if (t instanceof MqttTransport) unsubs.push(t.onDeviceOnline((o) => set({ deviceOnline: o })));
  client.attach(t);
}

export async function connectBle() {
  const t = new BleTransport();
  await attach(t);
  try {
    await t.connect();
    set({ deviceId: t.deviceId });
    // Authenticated local session: synchronise the device clock (command expiry), then read state.
    await send({ op: 'set_time', args: { epoch: Date.now() } }, { quiet: true });
    await send({ op: 'get_state' }, { quiet: true });
    await send({ op: 'get_cal' }, { quiet: true });
  } catch (e) {
    toast(`Bluetooth: ${(e as Error).message}`, 'error');
  }
}

export async function connectWifi(deviceId: string, url: string) {
  const t = new MqttTransport({ url, deviceId, getToken: accessToken });
  await attach(t);
  set({ deviceId });
  try {
    await t.connect();
    await send({ op: 'get_state' }, { quiet: true });
    await send({ op: 'get_cal' }, { quiet: true });
  } catch (e) {
    toast(`Wi-Fi/cloud: ${(e as Error).message}`, 'error');
  }
}

export async function disconnect() {
  unsubs.forEach((u) => u());
  unsubs = [];
  client.detach();
  if (transport) { const t = transport; transport = null; await t.disconnect().catch(() => {}); }
  set({ transport: null, link: 'disconnected', linkDetail: '' });
}

export async function send(body: CommandBody, o: { quiet?: boolean } = {}): Promise<SendResult> {
  const a = (('args' in body ? body.args : undefined) ?? {}) as { ch?: string; mode?: string; value?: number };
  const r = await client.send(body);
  term('tx', `${body.op}${'args' in body ? ' ' + JSON.stringify(body.args).replace(/"pass":"[^"]*"/, '"pass":"***"').replace(/"secret":"[^"]*"/, '"secret":"***"') : ''}  id=${r.env.id.slice(0, 8)} via ${r.env.src.toUpperCase()}`);
  if (['start', 'stop', 'stop_all'].includes(body.op)) {
    upsertOp({ command_id: r.env.id, op: body.op, channel: a.ch ?? null, mode: a.mode ?? null, target: a.value ?? null, transport: r.env.src, device: get().deviceId ?? '', ack_code: r.ack?.code ?? null, at: Date.now() });
  }
  if (r.error) {
    term('sys', r.error, 'warn');
    if (!o.quiet) toast(r.error, 'warn');
  } else if (r.ack && !r.ack.ok && !o.quiet) {
    toast(`${CODE_TEXT[r.ack.code] ?? r.ack.code}${r.ack.msg ? `: ${r.ack.msg}` : ''}`, 'error');
  }
  return r;
}

/** Uploads operations performed over BLE (offline) once signed in. */
export async function syncBleHistory() {
  const pending = get().ops.filter((o) => o.transport === 'ble' && !o.uploaded && o.device && o.op === 'start' && o.state && ['COMPLETED', 'STOPPED', 'REJECTED', 'TIMEOUT', 'FAULT'].includes(o.state));
  for (const o of pending) {
    try {
      await api(`/devices/${o.device}/operations`, { method: 'POST', body: JSON.stringify({ command_id: o.command_id, op: o.op, channel: o.channel, mode: o.mode, target: o.target, ack_code: o.ack_code, state: o.state, why: o.why, elapsed_ms: o.elapsed_ms, estimate: o.estimate, estimate_unit: o.estimate_unit, measured: o.measured }) });
      upsertOp({ command_id: o.command_id, uploaded: true });
    } catch { /* retried later */ }
  }
}
