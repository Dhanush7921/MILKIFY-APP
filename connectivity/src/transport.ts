import type { CommandEnvelope, DeviceMessage } from './protocol.js';

export type LinkState = 'disconnected' | 'connecting' | 'connected' | 'error';
export type TransportKind = 'ble' | 'mqtt';

export interface Transport {
  readonly kind: TransportKind;
  readonly state: LinkState;
  /** Device id once known (BLE: from advertised name; MQTT: configured). */
  readonly deviceId: string | null;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  send(env: CommandEnvelope): Promise<void>;
  onMessage(cb: (m: DeviceMessage) => void): () => void;
  onState(cb: (s: LinkState, detail?: string) => void): () => void;
}

export class Emitter<T extends unknown[]> {
  private l = new Set<(...a: T) => void>();
  on(cb: (...a: T) => void) { this.l.add(cb); return () => { this.l.delete(cb); }; }
  emit(...a: T) { for (const cb of [...this.l]) { try { cb(...a); } catch (e) { console.error(e); } } }
  clear() { this.l.clear(); }
}
