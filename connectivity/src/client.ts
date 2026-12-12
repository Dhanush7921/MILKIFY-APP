import { buildCommand, type AckMsg, type CommandBody, type CommandEnvelope, type DeviceMessage } from './protocol.js';
import type { Transport } from './transport.js';
import { Emitter } from './transport.js';

export interface SendResult { env: CommandEnvelope; ack: AckMsg | null; error?: string }

/**
 * Sends commands over the active transport and correlates acknowledgements.
 * A command is NEVER re-sent automatically (no replay after disconnect or
 * transport switch); an unacknowledged command must be resolved by reading
 * the authoritative device state.
 */
export class DeviceClient {
  private pending = new Map<string, { resolve: (a: AckMsg | null) => void; timer: ReturnType<typeof setTimeout> }>();
  private unsub: (() => void) | null = null;
  readonly messages = new Emitter<[DeviceMessage]>();
  readonly sent = new Emitter<[CommandEnvelope]>();
  transport: Transport | null = null;

  constructor(private readonly ackTimeoutMs = 6000) {}

  attach(t: Transport) {
    this.detach();
    this.transport = t;
    this.unsub = t.onMessage((m) => {
      if (m.t === 'ack') {
        const p = this.pending.get(m.id);
        if (p) { clearTimeout(p.timer); this.pending.delete(m.id); p.resolve(m); }
      }
      this.messages.emit(m);
    });
  }

  /** Detaching fails every pending command as TRANSPORT (not resent). */
  detach() {
    this.unsub?.();
    this.unsub = null;
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.resolve(null); }
    this.pending.clear();
    this.transport = null;
  }

  async send(body: CommandBody, opts: { ttl?: number } = {}): Promise<SendResult> {
    const t = this.transport;
    const env = buildCommand(body, t?.kind ?? 'ble', Date.now(), opts.ttl);
    if (!t || t.state !== 'connected') return { env, ack: null, error: 'Not connected' };
    const ackP = new Promise<AckMsg | null>((resolve) => {
      const timer = setTimeout(() => { this.pending.delete(env.id); resolve(null); }, this.ackTimeoutMs);
      this.pending.set(env.id, { resolve, timer });
    });
    try {
      await t.send(env);
      this.sent.emit(env);
    } catch (e) {
      const p = this.pending.get(env.id);
      if (p) { clearTimeout(p.timer); this.pending.delete(env.id); }
      return { env, ack: null, error: (e as Error).message };
    }
    const ack = await ackP;
    return ack ? { env, ack } : { env, ack: null, error: 'No acknowledgement received: verify device state before retrying' };
  }
}
