import express, { type Request, type Response, type NextFunction } from 'express';
import { rateLimit } from 'express-rate-limit';
import type pg from 'pg';
import { z } from 'zod';
import { atLeast, hashSecret, newDeviceSecret, type Directory, type PgDirectory, type Role, type UserIdentity } from './directory.js';

type Authed = Request & { user: UserIdentity };

export function createApi(pool: pg.Pool, dir: Directory & Pick<PgDirectory, 'invalidate'>, opts: { kickDevice: (id: string) => void; mqttUrl: () => string }) {
  const api = express.Router();
  api.use(express.json({ limit: '32kb' }));
  api.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false }));

  const auth = async (req: Request, res: Response, next: NextFunction) => {
    const h = req.headers.authorization ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    const u = token ? await dir.verifyUser(token) : null;
    if (!u) return res.status(401).json({ error: 'unauthorized' });
    (req as Authed).user = u;
    next();
  };
  const deviceRole = async (req: Request, min: Role): Promise<Role | null> => {
    const role = await dir.roleFor((req as Authed).user.id, String(req.params.id));
    return atLeast(role, min) ? role : null;
  };
  const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
    fn(req, res).catch((e) => { console.error('[api]', (e as Error).message); if (!res.headersSent) res.status(500).json({ error: 'internal error' }); });
  };

  api.get('/health', wrap(async (_req, res) => {
    let db = false;
    try { await pool.query('select 1'); db = true; } catch { /* reported */ }
    res.json({ ok: true, db, mqtt: opts.mqttUrl(), time: Date.now(), version: '0.1.0' });
  }));

  api.get('/me', auth, wrap(async (req, res) => {
    const u = (req as Authed).user;
    const admin = await dir.isAdmin(u.id);
    const devices = admin
      ? (await pool.query(`select id, name, revoked, last_seen, fw_version, 'admin' as role from public.devices order by created_at`)).rows
      : (await pool.query(`select d.id, d.name, d.revoked, d.last_seen, d.fw_version, m.role from public.memberships m join public.devices d on d.id = m.device_id where m.user_id = $1 and not d.revoked order by d.created_at`, [u.id])).rows;
    res.json({ user: { id: u.id, email: u.email }, admin, devices, mqttUrl: opts.mqttUrl() });
  }));

  const registerBody = z.object({ id: z.string().regex(/^MLK-[0-9A-F]{6}$/), name: z.string().min(1).max(60) });
  api.post('/devices', auth, wrap(async (req, res) => {
    const u = (req as Authed).user;
    if (!(await dir.isAdmin(u.id))) return res.status(403).json({ error: 'admin role required' });
    const b = registerBody.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'id must be MLK-XXXXXX (from the device) and name 1-60 chars' });
    const secret = newDeviceSecret();
    const r = await pool.query(
      `insert into public.devices(id, name, secret_hash, created_by) values ($1,$2,$3,$4)
       on conflict (id) do update set secret_hash = excluded.secret_hash, name = excluded.name, revoked = false
       returning id`, [b.data.id, b.data.name, await hashSecret(secret), u.id]);
    dir.invalidate();
    opts.kickDevice(b.data.id); // old credential no longer valid
    // The secret is returned ONCE and must be provisioned to the device over BLE.
    res.status(201).json({ id: r.rows[0].id, secret, mqttUrl: opts.mqttUrl() });
  }));

  api.post('/devices/:id/revoke', auth, wrap(async (req, res) => {
    if (!(await dir.isAdmin((req as Authed).user.id))) return res.status(403).json({ error: 'admin role required' });
    const r = await pool.query('update public.devices set revoked = true where id = $1', [req.params.id]);
    dir.invalidate();
    opts.kickDevice(String(req.params.id));
    res.json({ revoked: (r.rowCount ?? 0) > 0 });
  }));

  const memberBody = z.object({ email: z.string().email().max(200), role: z.enum(['engineer', 'operator', 'viewer']).nullable() });
  api.post('/devices/:id/members', auth, wrap(async (req, res) => {
    if (!(await dir.isAdmin((req as Authed).user.id))) return res.status(403).json({ error: 'admin role required' });
    const b = memberBody.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'email and role (engineer/operator/viewer or null to remove)' });
    const f = await pool.query<{ id: string | null }>('select public.milkify_find_user($1) as id', [b.data.email]);
    const uid = f.rows[0]?.id;
    if (!uid) return res.status(404).json({ error: 'no verified user with that email' });
    if (b.data.role === null) await pool.query('delete from public.memberships where device_id = $1 and user_id = $2', [req.params.id, uid]);
    else await pool.query('insert into public.memberships(device_id, user_id, role) values ($1,$2,$3) on conflict (device_id, user_id) do update set role = excluded.role', [req.params.id, uid, b.data.role]);
    dir.invalidate();
    res.json({ ok: true });
  }));

  api.get('/devices/:id/members', auth, wrap(async (req, res) => {
    if (!(await deviceRole(req, 'engineer'))) return res.status(403).json({ error: 'forbidden' });
    const r = await pool.query('select user_id, role, created_at from public.memberships where device_id = $1', [req.params.id]);
    res.json(r.rows);
  }));

  api.get('/devices/:id/operations', auth, wrap(async (req, res) => {
    if (!(await deviceRole(req, 'viewer'))) return res.status(403).json({ error: 'forbidden' });
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50) || 50));
    const r = await pool.query('select command_id, transport, op, channel, mode, target, ack_code, state, why, elapsed_ms, estimate, estimate_unit, measured, created_at, updated_at from public.operations where device_id = $1 order by created_at desc limit $2', [req.params.id, limit]);
    res.json(r.rows);
  }));

  const bleOpBody = z.object({
    command_id: z.string().regex(/^[0-9a-f]{16,32}$/), op: z.string().max(20), channel: z.string().max(10).nullable().optional(),
    mode: z.string().max(10).nullable().optional(), target: z.number().finite().nullable().optional(), ack_code: z.string().max(20).nullable().optional(),
    state: z.string().max(16).nullable().optional(), why: z.string().max(20).nullable().optional(), elapsed_ms: z.number().int().nullable().optional(),
    estimate: z.number().finite().nullable().optional(), estimate_unit: z.string().max(4).nullable().optional(), measured: z.number().finite().nullable().optional(),
  });
  // Operations performed offline over BLE are uploaded later by the app (transport = 'ble').
  api.post('/devices/:id/operations', auth, wrap(async (req, res) => {
    if (!(await deviceRole(req, 'operator'))) return res.status(403).json({ error: 'forbidden' });
    const b = bleOpBody.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'invalid operation record' });
    const o = b.data;
    await pool.query(
      `insert into public.operations(command_id, device_id, user_id, transport, op, channel, mode, target, ack_code, state, why, elapsed_ms, estimate, estimate_unit, measured)
       values ($1,$2,$3,'ble',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       on conflict (command_id) do update set state = excluded.state, why = excluded.why, elapsed_ms = excluded.elapsed_ms, estimate = excluded.estimate, measured = excluded.measured, updated_at = now()
       where public.operations.device_id = excluded.device_id`,
      [o.command_id, req.params.id, (req as Authed).user.id, o.op, o.channel ?? null, o.mode ?? null, o.target ?? null, o.ack_code ?? null, o.state ?? null, o.why ?? null, o.elapsed_ms ?? null, o.estimate ?? null, o.estimate_unit ?? null, o.measured ?? null]);
    res.status(201).json({ ok: true });
  }));

  api.get('/devices/:id/events', auth, wrap(async (req, res) => {
    if (!(await deviceRole(req, 'viewer'))) return res.status(403).json({ error: 'forbidden' });
    const r = await pool.query('select level, code, message, device_uptime_ms, created_at from public.device_events where device_id = $1 order by created_at desc limit 100', [req.params.id]);
    res.json(r.rows);
  }));

  const calBody = z.object({
    channel: z.enum(['water1', 'water2', 'powder_gpr', 'powder_rpm', 'temperature', 'load_cell']), value: z.number().finite(), unit: z.string().max(10),
    trials: z.array(z.object({ input: z.number().finite(), measured: z.number().finite() })).max(100), stats: z.record(z.string(), z.number().nullable()).optional(),
    device_cal_version: z.number().int().nullable().optional(), note: z.string().max(500).optional(),
  });
  api.post('/devices/:id/calibrations', auth, wrap(async (req, res) => {
    if (!(await deviceRole(req, 'engineer'))) return res.status(403).json({ error: 'engineer role required' });
    const b = calBody.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'invalid calibration record' });
    const c = b.data;
    await pool.query('insert into public.calibration_records(device_id, user_id, channel, value, unit, trials, stats, device_cal_version, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [req.params.id, (req as Authed).user.id, c.channel, c.value, c.unit, JSON.stringify(c.trials), c.stats ? JSON.stringify(c.stats) : null, c.device_cal_version ?? null, c.note ?? null]);
    res.status(201).json({ ok: true });
  }));
  api.get('/devices/:id/calibrations', auth, wrap(async (req, res) => {
    if (!(await deviceRole(req, 'viewer'))) return res.status(403).json({ error: 'forbidden' });
    const r = await pool.query('select id, channel, value, unit, trials, stats, device_cal_version, note, created_at from public.calibration_records where device_id = $1 order by created_at desc limit 100', [req.params.id]);
    res.json(r.rows);
  }));

  return api;
}
