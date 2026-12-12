import { useStore } from './store';

export type DeviceRole = 'admin' | 'engineer' | 'operator' | 'viewer' | null;

/** Role for the connected device. A bonded, passkey-authenticated BLE link is the local engineering path. */
export function useDeviceRole(): { role: DeviceRole; canOperate: boolean; canEngineer: boolean; local: boolean } {
  const { transport, deviceId, me } = useStore();
  const local = transport === 'ble';
  const d = me?.devices.find((x) => x.id === deviceId);
  const role: DeviceRole = me?.admin ? 'admin' : d?.role ?? null;
  const rank = { admin: 4, engineer: 3, operator: 2, viewer: 1 } as const;
  const r = role ? rank[role] : 0;
  return { role, local, canOperate: local || r >= 2, canEngineer: local || r >= 3 };
}
