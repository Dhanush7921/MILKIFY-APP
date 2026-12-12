import mqtt, { type MqttClient } from 'mqtt';
import { parseDeviceMessage, topics, type CommandEnvelope, type DeviceMessage } from './protocol.js';
import { Emitter, type LinkState, type Transport } from './transport.js';

export interface MqttOptions {
  url: string; // wss://host/mqtt
  deviceId: string;
  /** Returns a fresh user access token (Supabase JWT) for each (re)connect. */
  getToken: () => Promise<string>;
}

/**
 * Wi-Fi/cloud transport: MQTT over secure WebSocket (TLS) to the MILKIFY
 * broker, authenticated with the signed-in user's access token. The broker
 * enforces per-device membership and role-based topic ACLs.
 */
export class MqttTransport implements Transport {
  readonly kind = 'mqtt' as const;
  state: LinkState = 'disconnected';
  readonly deviceId: string;
  private client: MqttClient | null = null;
  private msg = new Emitter<[DeviceMessage]>();
  private st = new Emitter<[LinkState, string | undefined]>();
  /** Last known device online status from the retained status topic. */
  deviceOnline: boolean | null = null;
  private online = new Emitter<[boolean]>();

  constructor(private readonly opts: MqttOptions) { this.deviceId = opts.deviceId; }

  onMessage(cb: (m: DeviceMessage) => void) { return this.msg.on(cb); }
  onState(cb: (s: LinkState, d?: string) => void) { return this.st.on(cb); }
  onDeviceOnline(cb: (o: boolean) => void) { return this.online.on(cb); }
  private set(s: LinkState, d?: string) { this.state = s; this.st.emit(s, d); }

  async connect(): Promise<void> {
    if (!/^wss:\/\//.test(this.opts.url) && !/^ws:\/\/(localhost|127\.0\.0\.1)/.test(this.opts.url)) throw new Error('MQTT URL must use wss:// (TLS)');
    this.set('connecting', 'Connecting to broker');
    const token = await this.opts.getToken();
    const rnd = Math.random().toString(16).slice(2, 10);
    await new Promise<void>((resolve, reject) => {
      const c = mqtt.connect(this.opts.url, {
        clientId: `app-${rnd}`,
        username: 'jwt',
        password: token,
        protocolVersion: 4,
        clean: true,
        keepalive: 30,
        reconnectPeriod: 3000,
        connectTimeout: 15000,
      });
      this.client = c;
      let settled = false;
      c.on('connect', () => {
        c.subscribe(topics.all(this.deviceId), { qos: 1 }, (err) => {
          if (err) { this.set('error', `Subscribe denied: ${err.message}`); if (!settled) { settled = true; reject(err); } return; }
          this.set('connected', 'Broker connected (TLS)');
          if (!settled) { settled = true; resolve(); }
        });
      });
      c.on('reconnect', async () => {
        this.set('connecting', 'Reconnecting');
        try { c.options.password = await this.opts.getToken(); } catch { /* keep old */ }
      });
      c.on('close', () => { if (this.state !== 'disconnected') this.set('connecting', 'Connection closed, retrying'); });
      c.on('offline', () => this.set('connecting', 'Offline'));
      c.on('error', (e) => { this.set('error', e.message); if (!settled) { settled = true; reject(e); } });
      c.on('message', (topic, payload) => {
        const text = payload.toString();
        if (topic === topics.status(this.deviceId)) {
          this.deviceOnline = text === 'online';
          this.online.emit(this.deviceOnline);
          return;
        }
        const m = parseDeviceMessage(text);
        if (m) this.msg.emit(m);
      });
    });
  }

  async disconnect(): Promise<void> {
    const c = this.client;
    this.client = null;
    this.set('disconnected');
    if (c) await new Promise<void>((r) => c.end(false, {}, () => r()));
  }

  async send(env: CommandEnvelope): Promise<void> {
    const c = this.client;
    if (!c || this.state !== 'connected') throw new Error('Broker not connected');
    await new Promise<void>((resolve, reject) => c.publish(topics.cmd(this.deviceId), JSON.stringify(env), { qos: 1 }, (e) => (e ? reject(e) : resolve())));
  }
}
