import { Capacitor } from '@capacitor/core';

/** Backend origin: same origin on the website, absolute URL inside the Android app. */
export const BACKEND_URL: string = Capacitor.isNativePlatform()
  ? (import.meta.env.VITE_BACKEND_URL as string | undefined) ?? ''
  : (import.meta.env.VITE_BACKEND_URL as string | undefined) ?? '';

export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';
export const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_KEY as string | undefined) ?? '';
export const APP_VERSION = '0.1.0';

export function defaultMqttUrl(): string {
  if (BACKEND_URL) return BACKEND_URL.replace(/^http/, 'ws') + '/mqtt';
  if (typeof location !== 'undefined' && location.protocol === 'https:') return `wss://${location.host}/mqtt`;
  return '';
}

export const cloudConfigured = () => Boolean(SUPABASE_URL && SUPABASE_KEY);
