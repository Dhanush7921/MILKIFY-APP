import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.tierraautomation.milkify',
  appName: 'MILKIFY',
  webDir: 'dist',
  android: { allowMixedContent: false },
  plugins: {
    BluetoothLe: {
      displayStrings: { scanning: 'Scanning for MILKIFY…', cancel: 'Cancel', availableDevices: 'MILKIFY devices', noDeviceFound: 'No MILKIFY device found' },
    },
  },
};
export default config;
