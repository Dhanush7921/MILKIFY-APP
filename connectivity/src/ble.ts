import { BleClient, type BleDevice } from '@capacitor-community/bluetooth-le';
import { Capacitor } from '@capacitor/core';
import { BLE_NAME_PREFIX, BLE_RX_UUID, BLE_SERVICE_UUID, BLE_TX_UUID, parseDeviceMessage, type CommandEnvelope, type DeviceMessage } from './protocol.js';
import { chunkMessage, LineDecoder } from './framing.js';
import { Emitter, type LinkState, type Transport } from './transport.js';

export interface BleSupport { supported: boolean; reason?: string }

/** Native Android always supports BLE; browsers need the Web Bluetooth API. */
export async function bleSupport(): Promise<BleSupport> {
  if (Capacitor.isNativePlatform()) return { supported: true };
  const nav = globalThis.navigator as Navigator & { bluetooth?: { getAvailability?: () => Promise<boolean> } };
  if (!nav?.bluetooth) return { supported: false, reason: 'This browser does not support Web Bluetooth. Use Chrome/Edge on desktop or Android, the MILKIFY Android app, or Wi-Fi mode.' };
  if (!globalThis.isSecureContext) return { supported: false, reason: 'Web Bluetooth requires HTTPS.' };
  try {
    if (nav.bluetooth.getAvailability && !(await nav.bluetooth.getAvailability())) return { supported: false, reason: 'No Bluetooth adapter available on this computer.' };
  } catch { /* availability API optional */ }
  return { supported: true };
}

/**
 * BLE GATT transport. Security: the firmware requires an encrypted, MITM-
 * authenticated (passkey) bonded link for both characteristics, so the OS
 * pairing dialog asks for the 6-digit passkey printed on the device's
 * serial console at first boot.
 */
export class BleTransport implements Transport {
  readonly kind = 'ble' as const;
  state: LinkState = 'disconnected';
  deviceId: string | null = null;
  private device: BleDevice | null = null;
  private decoder = new LineDecoder();
  private textDec = new TextDecoder();
  private msg = new Emitter<[DeviceMessage]>();
  private st = new Emitter<[LinkState, string | undefined]>();
  private mtu = 23;
  private manualDisconnect = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private initialized = false;
  autoReconnect = true;

  onMessage(cb: (m: DeviceMessage) => void) { return this.msg.on(cb); }
  onState(cb: (s: LinkState, d?: string) => void) { return this.st.on(cb); }

  private set(s: LinkState, d?: string) { this.state = s; this.st.emit(s, d); }

  private async init() {
    if (this.initialized) return;
    await BleClient.initialize({ androidNeverForLocation: true });
    this.initialized = true;
  }

  /** Opens the system device chooser (user gesture required on web). */
  async connect(): Promise<void> {
    const sup = await bleSupport();
    if (!sup.supported) { this.set('error', sup.reason); throw new Error(sup.reason); }
    this.manualDisconnect = false;
    this.set('connecting', 'Scanning for MILKIFY devices');
    try {
      await this.init();
      if (Capacitor.isNativePlatform() && !(await BleClient.isEnabled())) await BleClient.requestEnable();
      this.device = await BleClient.requestDevice({ namePrefix: BLE_NAME_PREFIX, optionalServices: [BLE_SERVICE_UUID] });
      await this.open();
    } catch (e) {
      this.set('error', (e as Error).message);
      throw e;
    }
  }

  private async open() {
    if (!this.device) throw new Error('No device selected');
    const id = this.device.deviceId;
    this.set('connecting', `Connecting to ${this.device.name ?? id}`);
    await BleClient.connect(id, () => this.handleDisconnect(), { timeout: 15000 });
    if (Capacitor.getPlatform() === 'android') {
      // Trigger passkey pairing explicitly; the OS shows the PIN dialog.
      if (!(await BleClient.isBonded(id))) await BleClient.createBond(id, { timeout: 60000 });
    }
    try { this.mtu = await BleClient.getMtu(id); } catch { this.mtu = 185; }
    this.decoder.reset();
    this.textDec = new TextDecoder();
    await BleClient.startNotifications(id, BLE_SERVICE_UUID, BLE_TX_UUID, (dv) => {
      const text = this.textDec.decode(new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength), { stream: true });
      for (const line of this.decoder.push(text)) {
        const m = parseDeviceMessage(line);
        if (m) this.msg.emit(m);
      }
    });
    const name = this.device.name ?? '';
    this.deviceId = name.startsWith(BLE_NAME_PREFIX) ? name.slice(BLE_NAME_PREFIX.length) : name || id;
    this.reconnectAttempts = 0;
    this.set('connected', `BLE MTU ${this.mtu}`);
  }

  private handleDisconnect() {
    if (this.manualDisconnect) { this.set('disconnected'); return; }
    this.set('disconnected', 'BLE link lost');
    if (!this.autoReconnect || !this.device) return;
    const delay = Math.min(30000, 1000 * 2 ** this.reconnectAttempts++);
    this.reconnectTimer = setTimeout(() => {
      this.open().catch((e) => { this.set('error', `Reconnect failed: ${(e as Error).message}`); this.handleDisconnect(); });
    }, delay);
  }

  async disconnect(): Promise<void> {
    this.manualDisconnect = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.device) {
      try { await BleClient.stopNotifications(this.device.deviceId, BLE_SERVICE_UUID, BLE_TX_UUID); } catch { /* ignore */ }
      try { await BleClient.disconnect(this.device.deviceId); } catch { /* ignore */ }
    }
    this.set('disconnected');
  }

  async send(env: CommandEnvelope): Promise<void> {
    if (this.state !== 'connected' || !this.device) throw new Error('BLE not connected');
    const size = Math.max(20, this.mtu - 3);
    for (const chunk of chunkMessage(JSON.stringify(env), size)) {
      await BleClient.write(this.device.deviceId, BLE_SERVICE_UUID, BLE_RX_UUID, new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    }
  }
}
