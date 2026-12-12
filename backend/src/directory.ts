import { scrypt as _scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type pg from 'pg';

const scrypt = promisify(_scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export type Role = 'admin' | 'engineer' | 'operator' | 'viewer';
export const ROLE_RANK: Record<Role, number> = { viewer: 1, operator: 2, engineer: 3, admin: 4 };
export const atLeast = (r: Role | null, min: Role) => r !== null && ROLE_RANK[r] >= ROLE_RANK[min];

export interface UserIdentity { id: string; email: string | null }

/** Identity and authorization lookups used by the broker and the API. */
export interface Directory {
  verifyUser(token: string): Promise<UserIdentity | null>;
  verifyDevice(deviceId: string, secret: string): Promise<boolean>;
  roleFor(userId: string, deviceId: string): Promise<Role | null>;
  isAdmin(userId: string): Promise<boolean>;
}

export async function hashSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(secret, salt, 32);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  const [alg, s, k] = stored.split('$');
  if (alg !== 'scrypt' || !s || !k) return false;
  const expected = Buffer.from(k, 'base64');
  const got = await scrypt(secret, Buffer.from(s, 'base64'), expected.length);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export function newDeviceSecret(): string {
  return randomBytes(24).toString('base64url'); // 32 chars
}

class TtlCache<V> {
  private m = new Map<string, { v: V; exp: number }>();
  constructor(private ttlMs: number, private max = 2000) {}
  get(k: string): V | undefined {
    const e = this.m.get(k);
    if (!e) return undefined;
    if (Date.now() > e.exp) { this.m.delete(k); return undefined; }
    return e.v;
  }
  set(k: string, v: V) {
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value as string);
    this.m.set(k, { v, exp: Date.now() + this.ttlMs });
  }
  clear() { this.m.clear(); }
}

/** Production directory: Supabase Auth (token introspection) + Postgres. */
export class PgDirectory implements Directory {
  private tokenCache = new TtlCache<UserIdentity | null>(60_000);
  private roleCache = new TtlCache<Role | null>(30_000);
  constructor(private pool: pg.Pool, private supabaseUrl: string, private supabaseKey: string, private bootstrapAdmins: string[]) {}

  async verifyUser(token: string): Promise<UserIdentity | null> {
    if (!token || token.length > 4096) return null;
    const cached = this.tokenCache.get(token);
    if (cached !== undefined) return cached;
    let ident: UserIdentity | null = null;
    try {
      const r = await fetch(`${this.supabaseUrl}/auth/v1/user`, { headers: { apikey: this.supabaseKey, authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        const u = (await r.json()) as { id?: string; email?: string; email_confirmed_at?: string | null };
        if (u.id && u.email_confirmed_at) ident = { id: u.id, email: u.email ?? null };
      }
    } catch {
      return null; // do not cache transient failures
    }
    this.tokenCache.set(token, ident);
    if (ident?.email && this.bootstrapAdmins.includes(ident.email.toLowerCase())) {
      await this.pool.query('insert into public.app_admins(user_id) values ($1) on conflict do nothing', [ident.id]);
    }
    return ident;
  }

  async verifyDevice(deviceId: string, secret: string): Promise<boolean> {
    const r = await this.pool.query<{ secret_hash: string; revoked: boolean }>('select secret_hash, revoked from public.devices where id = $1', [deviceId]);
    const row = r.rows[0];
    if (!row || row.revoked) return false;
    return verifySecret(secret, row.secret_hash);
  }

  async isAdmin(userId: string): Promise<boolean> {
    const r = await this.pool.query('select 1 from public.app_admins where user_id = $1', [userId]);
    return (r.rowCount ?? 0) > 0;
  }

  async roleFor(userId: string, deviceId: string): Promise<Role | null> {
    const key = `${userId}|${deviceId}`;
    const c = this.roleCache.get(key);
    if (c !== undefined) return c;
    let role: Role | null = null;
    const d = await this.pool.query<{ revoked: boolean }>('select revoked from public.devices where id = $1', [deviceId]);
    if (d.rows[0] && !d.rows[0].revoked) {
      if (await this.isAdmin(userId)) role = 'admin';
      else {
        const r = await this.pool.query<{ role: Role }>('select role from public.memberships where user_id = $1 and device_id = $2', [userId, deviceId]);
        role = r.rows[0]?.role ?? null;
      }
    }
    this.roleCache.set(key, role);
    return role;
  }

  invalidate() { this.roleCache.clear(); }
}
