import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { BACKEND_URL, SUPABASE_KEY, SUPABASE_URL, cloudConfigured } from './config';

export const supabase: SupabaseClient | null = cloudConfigured()
  ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

export async function accessToken(): Promise<string> {
  if (!supabase) throw new Error('Cloud sign-in is not configured');
  const { data } = await supabase.auth.getSession();
  const s: Session | null = data.session;
  if (!s) throw new Error('Not signed in');
  return s.access_token;
}

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await accessToken();
  const r = await fetch(`${BACKEND_URL}/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
  const body = (await r.json().catch(() => ({}))) as { error?: string };
  if (!r.ok) throw new ApiError(r.status, body.error ?? `HTTP ${r.status}`);
  return body as T;
}

export interface MeDevice { id: string; name: string; revoked: boolean; last_seen: string | null; fw_version: string | null; role: 'admin' | 'engineer' | 'operator' | 'viewer' }
export interface Me { user: { id: string; email: string | null }; admin: boolean; devices: MeDevice[]; mqttUrl: string }
export interface OperationRow {
  command_id: string; transport: 'mqtt' | 'ble'; op: string; channel: string | null; mode: string | null; target: number | null;
  ack_code: string | null; state: string | null; why: string | null; elapsed_ms: number | null; estimate: number | null;
  estimate_unit: string | null; measured: number | null; created_at: string; updated_at: string;
}
