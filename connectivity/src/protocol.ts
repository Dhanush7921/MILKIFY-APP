/**
 * MILKIFY device protocol v1 (shared by app, website, backend and firmware).
 * Firmware mirror: firmware/esp32/src/protocol.h. Keep in sync.
 * Transport framing: newline-delimited JSON (one message per line) over BLE
 * GATT; one JSON message per MQTT publish.
 */
import { z } from 'zod';

export const PROTOCOL_VERSION = 1;

export const BLE_SERVICE_UUID = '6d696c6b-0001-4c1f-9a2b-7469657272a1';
export const BLE_RX_UUID = '6d696c6b-0002-4c1f-9a2b-7469657272a1'; // app -> device (write)
export const BLE_TX_UUID = '6d696c6b-0003-4c1f-9a2b-7469657272a1'; // device -> app (notify)
export const BLE_NAME_PREFIX = 'MILKIFY-';

export const topics = {
  cmd: (dev: string) => `milkify/${dev}/cmd`,
  ack: (dev: string) => `milkify/${dev}/ack`,
  dev: (dev: string) => `milkify/${dev}/dev`,
  ch: (dev: string, ch: ChannelId) => `milkify/${dev}/ch/${ch}`,
  cal: (dev: string) => `milkify/${dev}/cal`,
  log: (dev: string) => `milkify/${dev}/log`,
  status: (dev: string) => `milkify/${dev}/status`,
  all: (dev: string) => `milkify/${dev}/#`,
};

export const CHANNELS = ['water1', 'water2', 'powder'] as const;
export type ChannelId = (typeof CHANNELS)[number];

export const JOB_STATES = [
  'IDLE', 'VALIDATING', 'AWAIT_CONFIRM', 'RUNNING', 'VERIFYING', 'COMPLETED',
  'STOPPED', 'REJECTED', 'TIMEOUT', 'FAULT',
] as const;
export type JobState = (typeof JOB_STATES)[number] | 'OFFLINE';
export const ACTIVE_STATES: readonly JobState[] = ['VALIDATING', 'AWAIT_CONFIRM', 'RUNNING', 'VERIFYING'];

export const ACK_CODES = [
  'ACCEPTED', 'DONE', 'DUPLICATE', 'EXPIRED', 'INVALID', 'BUSY', 'INTERLOCK', 'UNAUTHORIZED',
  'LIMIT', 'NOT_FITTED', 'FAULT_LATCHED', 'TIME_UNSYNCED', 'TRANSPORT', 'RATE_LIMITED', 'UNKNOWN_OP',
] as const;
export type AckCode = (typeof ACK_CODES)[number];

/** Operations that change calibration, connectivity or maintenance (engineer role). */
export const ENGINEER_OPS = ['set_cal', 'tare', 'scale_cal', 'wifi_set', 'wifi_clear', 'set_bench', 'set_limits', 'clear_fault'] as const;
/** Operations only accepted over an authenticated local BLE session. */
export const BLE_ONLY_OPS = ['wifi_set', 'wifi_clear', 'set_time'] as const;

const finite = z.number().refine(Number.isFinite, 'must be finite');
const positive = finite.refine((v) => v > 0, 'must be > 0');

export const startArgs = z.discriminatedUnion('ch', [
  z.object({ ch: z.literal('water1'), mode: z.enum(['time', 'volume']), value: positive }),
  z.object({ ch: z.literal('water2'), mode: z.enum(['time', 'volume']), value: positive }),
  z.object({
    ch: z.literal('powder'),
    mode: z.enum(['time', 'rot', 'mass']),
    value: positive,
    rpm: positive.optional(),
    dir: z.enum(['fwd', 'rev']).optional(),
  }),
]);
export type StartArgs = z.infer<typeof startArgs>;

export const calArgs = z.object({
  flow1: positive.optional(),
  flow2: positive.optional(),
  gpr: positive.optional(),
  rpm: positive.optional(),
  fsr: z.number().int().min(1).max(400).optional(),
  micro: z.number().int().min(1).max(256).optional(),
  gear: positive.optional(),
  toff: finite.optional(),
  op: z.string().min(1).max(24),
});
export type CalArgs = z.infer<typeof calArgs>;

export const commandSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('ping') }),
  z.object({ op: z.literal('get_state') }),
  z.object({ op: z.literal('get_cal') }),
  z.object({ op: z.literal('get_log') }),
  z.object({ op: z.literal('start'), args: startArgs }),
  z.object({ op: z.literal('stop'), args: z.object({ ch: z.enum(CHANNELS) }) }),
  z.object({ op: z.literal('stop_all') }),
  z.object({ op: z.literal('clear_fault') }),
  z.object({ op: z.literal('set_cal'), args: calArgs }),
  z.object({ op: z.literal('tare') }),
  z.object({ op: z.literal('scale_cal'), args: z.object({ mass: positive }) }),
  z.object({ op: z.literal('set_bench'), args: z.object({ c: finite.refine((v) => v >= 0 && v <= 45, '0..45 C') }) }),
  z.object({ op: z.literal('set_time'), args: z.object({ epoch: positive }) }),
  z.object({
    op: z.literal('wifi_set'),
    args: z.object({ ssid: z.string().min(1).max(32), pass: z.string().max(63), url: z.string().url().max(120), secret: z.string().min(16).max(64) }),
  }),
  z.object({ op: z.literal('wifi_clear') }),
]);
export type CommandBody = z.infer<typeof commandSchema>;
export type Op = CommandBody['op'];

export interface CommandEnvelope {
  v: 1;
  id: string; // unique command id; also job id for 'start'
  ts: number; // issue time, epoch ms
  ttl: number; // validity in ms
  src: 'ble' | 'mqtt';
  op: Op;
  args?: unknown;
}

// ------------------------------------------------------- device messages ----

export const ackMsg = z.object({ t: z.literal('ack'), id: z.string(), ok: z.boolean(), code: z.string(), msg: z.string().optional(), job: z.string().optional() });

export const devMsg = z.object({
  t: z.literal('dev'),
  dev: z.string(),
  fw: z.string(),
  hw: z.string().optional(),
  up: z.number(), // uptime ms
  ts: z.number().optional(), // device epoch ms when time synced, else 0
  wifi: z.object({ st: z.string(), rssi: z.number().optional(), ip: z.string().optional() }),
  mqtt: z.number(),
  ble: z.number(),
  estop: z.number(), // 1 = emergency stop input active
  lc: z.number(), // 1 = local operator confirmation required
  fault: z.object({ code: z.string(), msg: z.string() }).nullable(),
  temp: z.object({ c: z.number(), age: z.number(), ok: z.number() }).nullable(),
  scale: z.object({ g: z.number(), age: z.number(), ok: z.number() }).nullable(),
  bench: z.number().optional(),
  lim: z.object({ ws: z.number(), ps: z.number(), rot: z.number(), rpm: z.number() }),
  calv: z.number(),
  drv: z.enum(['stepper', 'dc', 'none']),
});

export const chMsg = z.object({
  t: z.literal('ch'),
  ch: z.enum(CHANNELS),
  st: z.enum(JOB_STATES),
  job: z.string().optional(),
  mode: z.string().optional(),
  tgt: z.number().optional(),
  out: z.number(), // commanded output 1/0
  fb: z.number(), // relay/driver feedback: -1 unavailable, 0 off, 1 on
  el: z.number(), // elapsed ms (device timer)
  rem: z.number(), // remaining ms (device timer estimate)
  est: z.number().optional(), // estimated quantity
  eu: z.string().optional(), // estimated unit
  meas: z.number().nullable().optional(), // measured quantity (sensor), null if unavailable
  mu: z.string().optional(),
  pd: z.number().optional(), // pulses done
  pt: z.number().optional(), // pulses total
  why: z.string().optional(), // end reason code
});

export const calMsg = z.object({
  t: z.literal('cal'),
  ver: z.number(),
  ts: z.number(),
  op: z.string(),
  flow1: z.number(),
  flow2: z.number(),
  gpr: z.number(),
  rpm: z.number(),
  fsr: z.number(),
  micro: z.number(),
  gear: z.number(),
  toff: z.number(),
  sf: z.number(), // load cell counts per gram (0 = uncalibrated)
});

export const logMsg = z.object({ t: z.literal('log'), lvl: z.enum(['info', 'warn', 'error']), code: z.string(), msg: z.string(), up: z.number(), ts: z.number().optional() });

export const deviceMessage = z.discriminatedUnion('t', [ackMsg, devMsg, chMsg, calMsg, logMsg]);
export type AckMsg = z.infer<typeof ackMsg>;
export type DevMsg = z.infer<typeof devMsg>;
export type ChMsg = z.infer<typeof chMsg>;
export type CalMsg = z.infer<typeof calMsg>;
export type LogMsg = z.infer<typeof logMsg>;
export type DeviceMessage = z.infer<typeof deviceMessage>;

export function parseDeviceMessage(raw: string): DeviceMessage | null {
  try {
    const r = deviceMessage.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** Random 128-bit command id (hex). Uses Web Crypto. */
export function newCommandId(): string {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export const DEFAULT_TTL_MS = 8000;

export function buildCommand(body: CommandBody, src: 'ble' | 'mqtt', now = Date.now(), ttl = DEFAULT_TTL_MS): CommandEnvelope {
  const parsed = commandSchema.parse(body);
  const env: CommandEnvelope = { v: 1, id: newCommandId(), ts: now, ttl, src, op: parsed.op };
  if ('args' in parsed) env.args = parsed.args;
  return env;
}

/** Validates an inbound command envelope (used by the backend broker). */
export const envelopeSchema = z.object({
  v: z.literal(1),
  id: z.string().regex(/^[0-9a-f]{16,32}$/),
  ts: z.number(),
  ttl: z.number().int().min(500).max(60000),
  src: z.enum(['ble', 'mqtt']),
  op: z.string(),
  args: z.unknown().optional(),
});

export function validateEnvelope(raw: unknown): { ok: true; env: CommandEnvelope } | { ok: false; error: string } {
  const e = envelopeSchema.safeParse(raw);
  if (!e.success) return { ok: false, error: 'malformed envelope' };
  const body = commandSchema.safeParse(e.data.args === undefined ? { op: e.data.op } : { op: e.data.op, args: e.data.args });
  if (!body.success) return { ok: false, error: `invalid ${e.data.op} command` };
  return { ok: true, env: e.data as CommandEnvelope };
}

export function isExpired(env: Pick<CommandEnvelope, 'ts' | 'ttl'>, now = Date.now(), futureSkewMs = 5000): boolean {
  return now > env.ts + env.ttl || env.ts > now + futureSkewMs;
}

/** Human readable descriptions for end reasons / ack codes. */
export const CODE_TEXT: Record<string, string> = {
  ACCEPTED: 'Accepted by device',
  DONE: 'Completed',
  DUPLICATE: 'Duplicate command rejected',
  EXPIRED: 'Command expired before reaching device',
  INVALID: 'Invalid parameters',
  BUSY: 'Another operation is active',
  INTERLOCK: 'Safety interlock active',
  UNAUTHORIZED: 'Not authorized',
  LIMIT: 'Exceeds firmware limit',
  NOT_FITTED: 'Hardware not fitted / disabled',
  FAULT_LATCHED: 'Device fault latched: inspect and clear',
  TIME_UNSYNCED: 'Device clock not synchronised',
  TRANSPORT: 'Transport error',
  RATE_LIMITED: 'Too many commands',
  UNKNOWN_OP: 'Unknown operation',
  CONFIRM_TIMEOUT: 'Local confirmation not received in time',
  AUTO_OFF: 'Automatic OFF at target',
  MEAS_TARGET: 'Stopped at measured target',
  USER_STOP: 'Stopped by request',
  ESTOP: 'Emergency stop input',
  WATCHDOG: 'Watchdog / runtime limit',
  SENSOR: 'Sensor fault',
};
