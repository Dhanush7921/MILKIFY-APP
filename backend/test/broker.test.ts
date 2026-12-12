import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mqtt, { type MqttClient } from 'mqtt';
import { buildCommand, topics } from '@milkify/connectivity/protocol';
import { attachMqttWebSocket, createBroker } from '../src/broker';
import { hashSecret, verifySecret, type Directory, type Role } from '../src/directory';

const DEV = 'MLK-00A1B2';
const OTHER = 'MLK-00C3D4';
const secrets: Record<string, string> = {};
const revoked = new Set<string>();
const users: Record<string, { id: string; roles: Record<string, Role> }> = {
  'tok-operator': { id: 'u-op', roles: { [DEV]: 'operator' } },
  'tok-viewer': { id: 'u-view', roles: { [DEV]: 'viewer' } },
  'tok-engineer': { id: 'u-eng', roles: { [DEV]: 'engineer' } },
  'tok-stranger': { id: 'u-x', roles: {} },
};
const hashes: Record<string, string> = {};
const dir: Directory = {
  async verifyUser(t) { const u = users[t]; return u ? { id: u.id, email: null } : null; },
  async verifyDevice(id, s) { return !revoked.has(id) && !!hashes[id] && verifySecret(s, hashes[id]!); },
  async roleFor(uid, dev) { const u = Object.values(users).find((x) => x.id === uid); return u?.roles[dev] ?? null; },
  async isAdmin() { return false; },
};

let url = '';
let server: http.Server;
let kick: (id: string) => void;
const recorded: string[] = [];
const clients: MqttClient[] = [];

beforeAll(async () => {
  secrets[DEV] = 'device-secret-aaaaaaaaaaaaaaaa';
  secrets[OTHER] = 'device-secret-bbbbbbbbbbbbbbbb';
  hashes[DEV] = await hashSecret(secrets[DEV]!);
  hashes[OTHER] = await hashSecret(secrets[OTHER]!);
  const { broker, kickDevice } = await createBroker(dir, { onUserCommand: ({ env }) => recorded.push(env.op) }, { cmdRate: 1, cmdBurst: 3 });
  kick = kickDevice;
  server = http.createServer();
  attachMqttWebSocket(server, broker);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/mqtt`;
});
afterAll(async () => { clients.forEach((c) => c.end(true)); await new Promise((r) => server.close(r)); });

function connect(username: string, password: string, clientId: string): Promise<MqttClient> {
  return new Promise((resolve, reject) => {
    const c = mqtt.connect(url, { username, password, clientId, reconnectPeriod: 0, connectTimeout: 3000 });
    clients.push(c);
    c.once('connect', () => resolve(c));
    c.once('error', (e) => { c.end(true); reject(e); });
  });
}
const sub = (c: MqttClient, t: string) => new Promise<number>((res, rej) => c.subscribe(t, { qos: 1 }, (e, g) => {
  if (e) return /Subscribe error/.test(e.message) ? res(128) : rej(e);
  res(g?.[0]?.qos ?? -1);
}));
const nextMessage = (c: MqttClient, ms = 1500) => new Promise<string | null>((res) => {
  const t = setTimeout(() => { c.off('message', h); res(null); }, ms);
  const h = (_t: string, p: Buffer) => { clearTimeout(t); c.off('message', h); res(p.toString()); };
  c.on('message', h);
});
const closed = (c: MqttClient, ms = 1500) => new Promise<boolean>((res) => { const t = setTimeout(() => res(false), ms); c.once('close', () => { clearTimeout(t); res(true); }); });
const cmd = (body: Parameters<typeof buildCommand>[0], ts = Date.now()) => JSON.stringify(buildCommand(body, 'mqtt', ts));

describe('MQTT broker security (API tests)', () => {
  it('authenticates devices by per-device secret and rejects wrong or revoked credentials', async () => {
    await expect(connect(DEV, 'wrong-secret', DEV)).rejects.toThrow();
    await expect(connect(DEV, secrets[DEV]!, 'spoofed-id')).rejects.toThrow();
    const d = await connect(DEV, secrets[DEV]!, DEV);
    expect(d.connected).toBe(true);
    revoked.add(OTHER);
    await expect(connect(OTHER, secrets[OTHER]!, OTHER)).rejects.toThrow();
    revoked.delete(OTHER);
    d.end(true);
  });

  it('rejects invalid user tokens and enforces device membership on subscribe', async () => {
    await expect(connect('jwt', 'bogus', 'app-abcd1234')).rejects.toThrow();
    const s = await connect('jwt', 'tok-stranger', 'app-stranger1');
    expect(await sub(s, topics.all(DEV))).toBe(128);
    expect(await sub(s, 'milkify/#')).toBe(128);
    const v = await connect('jwt', 'tok-viewer', 'app-viewer01');
    expect(await sub(v, topics.all(DEV))).toBe(1);
  });

  it('delivers an authorized operator command to the device and telemetry back', async () => {
    const d = await connect(DEV, secrets[DEV]!, DEV);
    expect(await sub(d, topics.cmd(DEV))).toBe(1);
    expect(await sub(d, topics.all(OTHER))).toBe(128); // devices cannot read other devices
    const op = await connect('jwt', 'tok-operator', 'app-operator1');
    await sub(op, topics.ch(DEV, 'water1'));
    const got = nextMessage(d);
    op.publish(topics.cmd(DEV), cmd({ op: 'start', args: { ch: 'water1', mode: 'time', value: 4 } }), { qos: 1 });
    const m = JSON.parse((await got)!);
    expect(m.op).toBe('start');
    expect(recorded).toContain('start');
    const tele = nextMessage(op);
    d.publish(topics.ch(DEV, 'water1'), JSON.stringify({ t: 'ch', ch: 'water1', st: 'RUNNING', out: 1, fb: -1, el: 100, rem: 3900 }), { qos: 1 });
    expect(JSON.parse((await tele)!).st).toBe('RUNNING');
  });

  it('blocks viewers from control, operators from engineering ops, BLE-only, expired and malformed commands', async () => {
    const d = await connect(DEV, secrets[DEV]!, DEV);
    await sub(d, topics.cmd(DEV));
    const cases: [string, string][] = [
      ['tok-viewer', cmd({ op: 'start', args: { ch: 'water1', mode: 'time', value: 1 } })],
      ['tok-operator', cmd({ op: 'set_cal', args: { flow1: 11, op: 'x' } })],
      ['tok-engineer', cmd({ op: 'wifi_clear' })],
      ['tok-operator', cmd({ op: 'stop_all' }, Date.now() - 60_000)],
      ['tok-operator', '{"v":1,"op":"start"'],
      ['tok-operator', JSON.stringify({ v: 1, id: '0123456789abcdef', ts: Date.now(), ttl: 5000, src: 'mqtt', op: 'start', args: { ch: 'water1', mode: 'time', value: -5 } })],
      ['tok-stranger', cmd({ op: 'stop_all' })],
    ];
    let i = 0;
    for (const [tok, payload] of cases) {
      const c = await connect('jwt', tok, `app-case${i++}x`);
      const got = nextMessage(d, 700);
      const cl = closed(c);
      c.publish(topics.cmd(DEV), payload, { qos: 1 });
      expect(await got).toBeNull(); // never reaches the device
      expect(await cl).toBe(true); // offending client is disconnected
    }
    const eng = await connect('jwt', 'tok-engineer', 'app-engineer1');
    const got = nextMessage(d);
    eng.publish(topics.cmd(DEV), cmd({ op: 'set_cal', args: { flow1: 10.4, op: 'bench' } }), { qos: 1 });
    expect(JSON.parse((await got)!).op).toBe('set_cal');
  });

  it('prevents devices from publishing outside their own namespace', async () => {
    const d = await connect(DEV, secrets[DEV]!, DEV);
    const v = await connect('jwt', 'tok-engineer', 'app-engwatch1');
    await sub(v, topics.all(DEV));
    const cl = closed(d);
    d.publish(topics.dev(OTHER), '{"t":"dev"}', { qos: 1 });
    expect(await cl).toBe(true);
  });

  it('rate limits command floods', async () => {
    const d = await connect(DEV, secrets[DEV]!, DEV);
    await sub(d, topics.cmd(DEV));
    let received = 0;
    d.on('message', () => received++);
    const op = await connect('jwt', 'tok-operator', 'app-flooder1');
    for (let i = 0; i < 10; i++) op.publish(topics.cmd(DEV), cmd({ op: 'ping' }), { qos: 0 });
    await new Promise((r) => setTimeout(r, 800));
    expect(received).toBeGreaterThanOrEqual(1);
    expect(received).toBeLessThanOrEqual(4);
  });

  it('kicks a device immediately on revocation', async () => {
    const d = await connect(DEV, secrets[DEV]!, DEV);
    const cl = closed(d);
    kick(DEV);
    expect(await cl).toBe(true);
  });
});
