import { describe, expect, it } from 'vitest';
import { buildCommand, isExpired, parseDeviceMessage, validateEnvelope, newCommandId, topics } from '../src/protocol';
import { chunkMessage, LineDecoder } from '../src/framing';
import { DeviceClient } from '../src/client';
import { Emitter, type LinkState, type Transport } from '../src/transport';
import type { CommandEnvelope, DeviceMessage } from '../src/protocol';

describe('command building and validation', () => {
  it('builds a valid start command with a unique 128-bit id', () => {
    const a = buildCommand({ op: 'start', args: { ch: 'water1', mode: 'time', value: 4 } }, 'ble', 1000);
    const b = buildCommand({ op: 'start', args: { ch: 'water1', mode: 'time', value: 4 } }, 'ble', 1000);
    expect(a.id).toMatch(/^[0-9a-f]{32}$/);
    expect(a.id).not.toBe(b.id);
    expect(validateEnvelope(JSON.parse(JSON.stringify(a))).ok).toBe(true);
  });
  it('rejects negative, zero, NaN and wrong-mode values', () => {
    expect(() => buildCommand({ op: 'start', args: { ch: 'water1', mode: 'time', value: -1 } }, 'ble')).toThrow();
    expect(() => buildCommand({ op: 'start', args: { ch: 'water2', mode: 'time', value: 0 } }, 'ble')).toThrow();
    expect(() => buildCommand({ op: 'start', args: { ch: 'powder', mode: 'rot', value: NaN } }, 'ble')).toThrow();
    expect(validateEnvelope({ v: 1, id: newCommandId(), ts: 1, ttl: 5000, src: 'mqtt', op: 'start', args: { ch: 'water1', mode: 'rot', value: 3 } }).ok).toBe(false);
  });
  it('rejects malformed envelopes and unknown ops', () => {
    expect(validateEnvelope({ v: 2 }).ok).toBe(false);
    expect(validateEnvelope({ v: 1, id: 'XYZ', ts: 1, ttl: 5000, src: 'mqtt', op: 'ping' }).ok).toBe(false);
    expect(validateEnvelope({ v: 1, id: newCommandId(), ts: 1, ttl: 5000, src: 'mqtt', op: 'self_destruct' }).ok).toBe(false);
    expect(validateEnvelope({ v: 1, id: newCommandId(), ts: 1, ttl: 999999, src: 'mqtt', op: 'ping' }).ok).toBe(false);
  });
  it('detects expired and future-dated commands', () => {
    expect(isExpired({ ts: 1000, ttl: 5000 }, 5999)).toBe(false);
    expect(isExpired({ ts: 1000, ttl: 5000 }, 6001)).toBe(true);
    expect(isExpired({ ts: 20000, ttl: 5000 }, 1000)).toBe(true);
  });
  it('requires TLS-free fields to be bounded for wifi_set', () => {
    expect(() => buildCommand({ op: 'wifi_set', args: { ssid: 'lab', pass: 'x', url: 'wss://a.b/mqtt', secret: 'short' } }, 'ble')).toThrow();
  });
  it('builds per-device topics', () => {
    expect(topics.ch('MLK-1', 'powder')).toBe('milkify/MLK-1/ch/powder');
  });
});

describe('device message parsing', () => {
  it('parses channel telemetry and rejects garbage', () => {
    const m = parseDeviceMessage('{"t":"ch","ch":"water1","st":"RUNNING","out":1,"fb":-1,"el":1200,"rem":2800,"est":12,"eu":"ml","meas":null}');
    expect(m?.t).toBe('ch');
    expect(parseDeviceMessage('{"t":"ch","ch":"water9"}')).toBeNull();
    expect(parseDeviceMessage('not json')).toBeNull();
  });
});

describe('NDJSON framing', () => {
  it('round-trips a long message through small chunks including multi-byte text', () => {
    const msg = JSON.stringify({ t: 'log', lvl: 'info', code: 'X', msg: 'température ✓'.repeat(20), up: 1 });
    const chunks = chunkMessage(msg, 20);
    expect(chunks.every((c) => c.length <= 20)).toBe(true);
    const dec = new LineDecoder();
    const td = new TextDecoder();
    const lines: string[] = [];
    for (const c of chunks) lines.push(...dec.push(td.decode(c, { stream: true })));
    expect(lines).toEqual([msg]);
  });
  it('handles multiple messages in one chunk and drops runaway buffers', () => {
    const d = new LineDecoder(10);
    expect(d.push('{"a":1}\n{"b"')).toEqual(['{"a":1}']);
    expect(d.push(':2}\n')).toEqual(['{"b":2}']);
    d.push('x'.repeat(50));
    expect(d.push('\n')).toEqual([]);
  });
});

class FakeTransport implements Transport {
  kind = 'ble' as const;
  state: LinkState = 'connected';
  deviceId = 'MLK-TEST';
  sentLog: CommandEnvelope[] = [];
  m = new Emitter<[DeviceMessage]>();
  s = new Emitter<[LinkState, string | undefined]>();
  autoAck = true;
  async connect() {}
  async disconnect() { this.state = 'disconnected'; }
  async send(env: CommandEnvelope) {
    this.sentLog.push(env);
    if (this.autoAck) queueMicrotask(() => this.m.emit({ t: 'ack', id: env.id, ok: true, code: 'ACCEPTED' }));
  }
  onMessage(cb: (m: DeviceMessage) => void) { return this.m.on(cb); }
  onState(cb: (s: LinkState, d?: string) => void) { return this.s.on(cb); }
}

describe('DeviceClient', () => {
  it('correlates acknowledgements by command id', async () => {
    const t = new FakeTransport();
    const c = new DeviceClient(200);
    c.attach(t);
    const r = await c.send({ op: 'ping' });
    expect(r.ack?.code).toBe('ACCEPTED');
    expect(r.ack?.id).toBe(r.env.id);
  });
  it('never resends on timeout or transport switch', async () => {
    const t = new FakeTransport();
    t.autoAck = false;
    const c = new DeviceClient(50);
    c.attach(t);
    const p = c.send({ op: 'start', args: { ch: 'water1', mode: 'time', value: 4 } });
    const t2 = new FakeTransport();
    c.attach(t2); // switch transport while pending
    const r = await p;
    expect(r.ack).toBeNull();
    expect(t.sentLog).toHaveLength(1);
    expect(t2.sentLog).toHaveLength(0);
  });
  it('refuses to send when disconnected', async () => {
    const t = new FakeTransport();
    t.state = 'disconnected';
    const c = new DeviceClient(50);
    c.attach(t);
    const r = await c.send({ op: 'stop_all' });
    expect(r.error).toBe('Not connected');
    expect(t.sentLog).toHaveLength(0);
  });
});
