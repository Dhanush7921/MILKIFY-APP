import type pg from 'pg';

const TERMINAL = new Set(['COMPLETED', 'STOPPED', 'REJECTED', 'TIMEOUT', 'FAULT']);

/** Persists operation history and device events (audit trail). Failures are logged, never thrown. */
export class Recorder {
  constructor(private pool: pg.Pool, private log = console) {}

  private q(sql: string, params: unknown[]) {
    this.pool.query(sql, params).catch((e) => this.log.error('[recorder]', (e as Error).message));
  }

  userCommand(userId: string, deviceId: string, env: { id: string; op: string; args?: unknown }) {
    const a = (env.args ?? {}) as { ch?: string; mode?: string; value?: number };
    this.q(
      `insert into public.operations(command_id, device_id, user_id, transport, op, channel, mode, target, state)
       values ($1,$2,$3,'mqtt',$4,$5,$6,$7,'SENT') on conflict (command_id) do nothing`,
      [env.id, deviceId, userId, env.op, a.ch ?? null, a.mode ?? null, typeof a.value === 'number' ? a.value : null],
    );
  }

  deviceMessage(deviceId: string, sub: string, payload: string) {
    let m: Record<string, unknown>;
    try { m = JSON.parse(payload) as Record<string, unknown>; } catch { return; }
    if (sub === 'ack' && typeof m.id === 'string') {
      this.q('update public.operations set ack_code = $2, state = case when $3 then coalesce(state, $2) else $2 end, updated_at = now() where command_id = $1 and device_id = $4', [m.id, String(m.code ?? ''), m.ok === true, deviceId]);
    } else if (sub.startsWith('ch/') && typeof m.job === 'string' && m.job) {
      const st = String(m.st ?? '');
      this.q(
        `update public.operations set state = $2, why = $3, elapsed_ms = $4, estimate = $5, estimate_unit = $6, measured = $7, updated_at = now()
         where command_id = $1 and device_id = $8 and (state is null or state not in ('COMPLETED','STOPPED','REJECTED','TIMEOUT','FAULT') or $9)`,
        [m.job, st, m.why ?? null, typeof m.el === 'number' ? Math.round(m.el) : null, typeof m.est === 'number' ? m.est : null, m.eu ?? null, typeof m.meas === 'number' ? m.meas : null, deviceId, TERMINAL.has(st)],
      );
    } else if (sub === 'dev') {
      this.q('update public.devices set last_seen = now(), fw_version = $2 where id = $1', [deviceId, typeof m.fw === 'string' ? m.fw.slice(0, 20) : null]);
    } else if (sub === 'log' && typeof m.code === 'string') {
      const lvl = ['info', 'warn', 'error'].includes(String(m.lvl)) ? String(m.lvl) : 'info';
      this.q('insert into public.device_events(device_id, level, code, message, device_uptime_ms) values ($1,$2,$3,$4,$5)', [deviceId, lvl, m.code.slice(0, 40), String(m.msg ?? '').slice(0, 200), typeof m.up === 'number' ? m.up : null]);
    }
  }
}
