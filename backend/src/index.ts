import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import pg from 'pg';
import { PgDirectory } from './directory.js';
import { attachMqttWebSocket, createBroker } from './broker.js';
import { Recorder } from './recorder.js';
import { createApi } from './api.js';

const env = (k: string, d?: string) => {
  const v = process.env[k] ?? d;
  if (v === undefined) throw new Error(`missing env ${k}`);
  return v;
};

const PORT = Number(process.env.PORT ?? 8080);
const SUPABASE_URL = env('SUPABASE_URL');
const SUPABASE_KEY = env('SUPABASE_PUBLISHABLE_KEY');
const PUBLIC_URL = process.env.PUBLIC_URL ?? process.env.RENDER_EXTERNAL_URL ?? '';
const ADMINS = (process.env.BOOTSTRAP_ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

/** DATABASE_URLS may contain several candidates separated by '|' (pooler hosts differ by region generation). */
async function connectPool(): Promise<pg.Pool> {
  const urls = env('DATABASE_URLS').split('|').map((s) => s.trim()).filter(Boolean);
  let last: unknown;
  for (const u of urls) {
    const pool = new pg.Pool({ connectionString: u, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, ssl: { rejectUnauthorized: false } });
    try {
      await pool.query('select 1');
      console.log('[db] connected via', new URL(u).host);
      pool.on('error', (e) => console.error('[db]', e.message));
      return pool;
    } catch (e) {
      last = e;
      console.error('[db] candidate failed', new URL(u).host, (e as Error).message);
      await pool.end().catch(() => {});
    }
  }
  throw last ?? new Error('no database candidates');
}

async function main() {
  const pool = await connectPool();
  const dir = new PgDirectory(pool, SUPABASE_URL, SUPABASE_KEY, ADMINS);
  const recorder = new Recorder(pool);
  const { broker, kickDevice } = await createBroker(dir, {
    onUserCommand: ({ userId, deviceId, env }) => recorder.userCommand(userId, deviceId, env),
    onDeviceMessage: (id, sub, payload) => recorder.deviceMessage(id, sub, payload),
  });

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        connectSrc: ["'self'", SUPABASE_URL, SUPABASE_URL.replace('https://', 'wss://'), 'wss:'],
        imgSrc: ["'self'", 'data:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'", 'data:'],
        scriptSrc: ["'self'"],
        workerSrc: ["'self'"],
        manifestSrc: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));
  const mqttUrl = () => (PUBLIC_URL ? `${PUBLIC_URL.replace(/^http/, 'ws')}/mqtt` : '');
  app.use('/api', (req, res, next) => {
    // CORS for the Android app (capacitor://localhost / https://localhost) and web origin.
    const origin = req.headers.origin;
    if (origin && /^(https:\/\/localhost|capacitor:\/\/localhost|http:\/\/localhost(:\d+)?)$/.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  }, createApi(pool, dir, { kickDevice, mqttUrl }));

  const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../apps/web/dist');
  app.use(express.static(webDir, { index: false, maxAge: '1h', setHeaders: (res, p) => { if (p.endsWith('sw.js') || p.endsWith('.webmanifest')) res.setHeader('Cache-Control', 'no-cache'); } }));
  app.get(/^\/(?!api|mqtt).*/, (_req, res) => res.sendFile(path.join(webDir, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }));

  const server = http.createServer(app);
  attachMqttWebSocket(server, broker);
  broker.on('clientError', (c, e) => console.warn('[mqtt] client error', c?.id, e.message));
  broker.on('client', (c) => console.log('[mqtt] connected', c.id));
  broker.on('clientDisconnect', (c) => console.log('[mqtt] disconnected', c.id));

  server.listen(PORT, () => console.log(`[milkify] listening on ${PORT} public=${PUBLIC_URL || '(unset)'}`));
  const shutdown = () => { server.close(); broker.close(); pool.end().finally(() => process.exit(0)); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => { console.error('[milkify] fatal', e); process.exit(1); });
