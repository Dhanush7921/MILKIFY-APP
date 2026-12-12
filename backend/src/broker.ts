import { Aedes, type AuthenticateError } from 'aedes';
import type { Client } from 'aedes';
import { ENGINEER_OPS, BLE_ONLY_OPS, isExpired, validateEnvelope, CHANNELS } from '@milkify/connectivity/protocol';
import { atLeast, type Directory, type Role } from './directory.js';

export type Principal = { kind: 'device'; deviceId: string } | { kind: 'user'; userId: string; email: string | null };

export interface BrokerHooks {
  onUserCommand?(p: { userId: string; deviceId: string; env: { id: string; op: string; args?: unknown } }): void;
  onDeviceMessage?(deviceId: string, sub: string, payload: string): void;
}

const DEVICE_ID = /^MLK-[0-9A-F]{6}$/;
const DEVICE_PUB = new RegExp(`^milkify/(MLK-[0-9A-F]{6})/(ack|dev|cal|log|status|ch/(${CHANNELS.join('|')}))$`);
const USER_SUB = /^milkify\/(MLK-[0-9A-F]{6})\/(#|cmd|ack|dev|cal|log|status|ch\/[a-z0-9]+|ch\/\+|ch\/#)$/;
const CMD_TOPIC = /^milkify\/(MLK-[0-9A-F]{6})\/cmd$/;

function authError(msg: string, code = 4): AuthenticateError {
  return Object.assign(new Error(msg), { returnCode: code }) as AuthenticateError;
}

const principals = new WeakMap<Client, Principal>();
export const principalOf = (c: Client | null) => (c ? principals.get(c) : undefined);

/** Token bucket per client for command publishes. */
class Bucket {
  private tokens: number;
  private last = Date.now();
  constructor(private rate: number, private burst: number) { this.tokens = burst; }
  take(): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

export async function createBroker(dir: Directory, hooks: BrokerHooks = {}, opts: { cmdRate?: number; cmdBurst?: number; maxPacket?: number } = {}) {
  const buckets = new WeakMap<Client, Bucket>();
  const broker = await Aedes.createBroker({
    maximumPacketSize: opts.maxPacket ?? 4096,
    connectTimeout: 15000,

    authenticate(client, username, password, done) {
      const pw = password?.toString() ?? '';
      const id = client.id ?? '';
      (async () => {
        if (username === 'jwt') {
          if (!/^app-[a-zA-Z0-9]{4,40}$/.test(id)) return done(authError('client id must be app-*', 2), false);
          const u = await dir.verifyUser(pw);
          if (!u) return done(authError('invalid or unverified user token', 4), false);
          principals.set(client, { kind: 'user', userId: u.id, email: u.email });
          buckets.set(client, new Bucket(opts.cmdRate ?? 2, opts.cmdBurst ?? 5));
          return done(null, true);
        }
        if (username && DEVICE_ID.test(username) && id === username) {
          if (!(await dir.verifyDevice(username, pw))) return done(authError('device credential rejected or revoked', 5), false);
          principals.set(client, { kind: 'device', deviceId: username });
          return done(null, true);
        }
        return done(authError('unknown principal', 4), false);
      })().catch(() => done(authError('authentication unavailable', 3), false));
    },

    authorizeSubscribe(client, sub, done) {
      const p = principals.get(client);
      if (!p) return done(null, null); // negative SUBACK (0x80), connection kept
      if (p.kind === 'device') {
        return sub.topic === `milkify/${p.deviceId}/cmd` ? done(null, sub) : done(null, null);
      }
      const m = USER_SUB.exec(sub.topic);
      if (!m) return done(null, null);
      dir.roleFor(p.userId, m[1]!).then((role) => {
        if (!role) return done(null, null);
        if (sub.topic.endsWith('/cmd')) return done(null, null);
        done(null, sub);
      }, () => done(null, null));
    },

    authorizePublish(client, packet, done) {
      const p = principalOf(client);
      if (!p) return done(new Error('no principal'));
      if (p.kind === 'device') {
        const m = DEVICE_PUB.exec(packet.topic);
        if (!m || m[1] !== p.deviceId) return done(new Error('device publish not permitted'));
        hooks.onDeviceMessage?.(p.deviceId, m[2]!, packet.payload.toString());
        return done(null);
      }
      const m = CMD_TOPIC.exec(packet.topic);
      if (!m) return done(new Error('users may only publish commands'));
      const deviceId = m[1]!;
      if (packet.retain) return done(new Error('retained commands not allowed'));
      if (!buckets.get(client!)?.take()) return done(new Error('rate limited'));
      let raw: unknown;
      try { raw = JSON.parse(packet.payload.toString()); } catch { return done(new Error('malformed json')); }
      const v = validateEnvelope(raw);
      if (!v.ok) return done(new Error(v.error));
      const env = v.env;
      if (env.src !== 'mqtt') return done(new Error('src must be mqtt'));
      if ((BLE_ONLY_OPS as readonly string[]).includes(env.op)) return done(new Error('operation only allowed over local BLE'));
      if (isExpired(env)) return done(new Error('command expired'));
      dir.roleFor(p.userId, deviceId).then((role: Role | null) => {
        if (!atLeast(role, 'operator')) {
          // viewers may only read state
          if (!(role && ['get_state', 'get_cal', 'get_log', 'ping'].includes(env.op))) return done(new Error('insufficient role'));
        }
        if ((ENGINEER_OPS as readonly string[]).includes(env.op) && !atLeast(role, 'engineer')) return done(new Error('engineer role required'));
        if (env.op === 'start' && (env.args as { dir?: string })?.dir === 'rev' && !atLeast(role, 'engineer')) return done(new Error('maintenance reverse requires engineer'));
        hooks.onUserCommand?.({ userId: p.userId, deviceId, env });
        done(null);
      }, () => done(new Error('authorization unavailable')));
    },
  });

  /** Disconnects a device (e.g. after revocation). */
  function kickDevice(deviceId: string) {
    const clients = (broker as unknown as { clients: Record<string, Client & { close(): void }> }).clients;
    clients[deviceId]?.close();
  }

  return { broker, kickDevice };
}

import type http from 'node:http';
import { WebSocketServer, createWebSocketStream } from 'ws';

/** Serves MQTT over WebSocket on /mqtt (TLS terminated by the HTTPS host). */
export function attachMqttWebSocket(server: http.Server, broker: Aedes) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8192, handleProtocols: (p) => (p.has('mqtt') ? 'mqtt' : p.has('mqttv3.1') ? 'mqttv3.1' : false) });
  server.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/mqtt')) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      const stream = createWebSocketStream(ws);
      stream.on('error', () => ws.terminate());
      broker.handle(stream, req);
    });
  });
  return wss;
}
