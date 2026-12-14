import fs from 'fs';
import path from 'path';
import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';

// Load backend/.env if present so Twilio/SMS/Email webhooks work automatically
try {
  const envPath = path.resolve(__dirname, '../.env');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i.exec(line);
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
      }
    }
  }
} catch {
  // ignore
}

import { createApp } from './app';
import { closeDbPool, isDatabaseConfigured, isDatabasePlaceholderPresent } from './db';
import { logger } from './logger';
import { isObjectStorageConfigured } from './storage';
import { ADMIN_PASSWORD, PAYMENT_SIGNING_SECRET, store } from './store';

const PORT = Number(process.env.PORT) || 4000;
let shuttingDown = false;

const app = createApp(store, { isShuttingDown: () => shuttingDown });
const server = http.createServer(app);
server.requestTimeout = Number(process.env.HTTP_REQUEST_TIMEOUT_MS) || 30_000;
server.headersTimeout = 35_000;
server.keepAliveTimeout = 65_000;

// Ultra-low-latency WebSocket stream for live bus location, route & ETA
const wss = new WebSocketServer({ server, path: '/ws/tracking' });
const clientScheduleFilter = new Map<WebSocket, string | null>();

function broadcastTelemetry(onlyScheduleId?: string) {
  if (wss.clients.size === 0) return;
  const nowMs = Date.now();
  const fleet = store.getAllLiveBuses();
  const fleetPayload = JSON.stringify({ type: 'fleet', serverTimeMs: nowMs, buses: fleet });

  wss.clients.forEach((ws) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const filterId = clientScheduleFilter.get(ws);
    if (filterId) {
      if (onlyScheduleId && filterId !== onlyScheduleId) return;
      try {
        const bus = store.getBusTelemetry(filterId);
        ws.send(JSON.stringify({ type: 'telemetry', serverTimeMs: nowMs, bus }));
      } catch {
        // ignore
      }
    } else {
      ws.send(fleetPayload);
    }
  });
}

wss.on('connection', (ws, req) => {
  const url = new URL(req.url || '/ws/tracking', `http://localhost:${PORT}`);
  const scheduleId = url.searchParams.get('scheduleId');
  clientScheduleFilter.set(ws, scheduleId);

  try {
    const payload = scheduleId
      ? { type: 'telemetry', serverTimeMs: Date.now(), bus: store.getBusTelemetry(scheduleId) }
      : { type: 'fleet', serverTimeMs: Date.now(), buses: store.getAllLiveBuses() };
    ws.send(JSON.stringify(payload));
  } catch {
    // ignore invalid scheduleId
  }

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', clientTs: msg.clientTs, serverTimeMs: Date.now() }));
      } else if (msg.type === 'subscribe') {
        clientScheduleFilter.set(ws, msg.scheduleId || null);
      } else if (
        msg.type === 'driver_gps' &&
        msg.scheduleId &&
        msg.lat !== undefined &&
        msg.lng !== undefined
      ) {
        // Real device GPS frame from operator/bus captain mobile: update & push immediately!
        const updated = store.updateBusGps(
          String(msg.scheduleId),
          Number(msg.lat),
          Number(msg.lng),
          msg.speedKmh !== undefined ? Number(msg.speedKmh) : 0,
          msg.headingDeg !== undefined ? Number(msg.headingDeg) : undefined,
          msg.accuracyMeters !== undefined ? Number(msg.accuracyMeters) : undefined
        );
        ws.send(
          JSON.stringify({
            type: 'driver_ack',
            scheduleId: updated.scheduleId,
            seq: updated.seq,
            clientTs: msg.clientTs,
            serverTimeMs: Date.now(),
          })
        );
      } else if (msg.type === 'driver_gps_stop' && msg.scheduleId) {
        store.clearBusGps(String(msg.scheduleId));
        broadcastTelemetry(String(msg.scheduleId));
      }
    } catch {
      // ignore malformed messages
    }
  });

  ws.on('close', () => {
    clientScheduleFilter.delete(ws);
  });
});

store.onTelemetryPush = (scheduleId: string) => {
  broadcastTelemetry(scheduleId);
};

// High-frequency 200ms (5Hz) broadcast so every single meter of movement updates smoothly
const telemetryInterval = setInterval(() => {
  if (shuttingDown) return;
  store.tickTelemetry();
  broadcastTelemetry();
}, 200);
if (telemetryInterval.unref) telemetryInterval.unref();

async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    if (PAYMENT_SIGNING_SECRET === 'safargo-dev-hmac-secret-key') {
      logger.warn('insecure_default_secret', {
        varName: 'PAYMENT_SIGNING_SECRET',
        message: 'Set a strong random PAYMENT_SIGNING_SECRET in Railway Variables.',
      });
    }
    if (ADMIN_PASSWORD === 'Admin@123') {
      logger.warn('insecure_default_secret', {
        varName: 'ADMIN_PASSWORD',
        message: 'Change ADMIN_PASSWORD from development default in Railway Variables.',
      });
    }
  }

  if (isDatabasePlaceholderPresent()) {
    logger.warn('pg_password_placeholder_detected', {
      message:
        'Replace YOUR_POSTGRES_PASSWORD in backend/.env DATABASE_URL with your local PostgreSQL password, then run `npm run db:verify`. Running in local JSON fallback until password is set.',
    });
  }

  let dbInitOk = false;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await store.initPersistence();
      dbInitOk = true;
      break;
    } catch (err) {
      logger.error('startup_db_init_failed', {
        attempt,
        error: (err as Error).message,
      });
      if (attempt < 3 && isDatabaseConfigured()) {
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }
  if (!dbInitOk && isDatabaseConfigured()) {
    logger.error('startup_db_init_aborted_to_protect_data');
    process.exit(1);
  }

  store.startAutoReleaseSweep(5000);

  server.listen(PORT, '0.0.0.0', () => {
    logger.info('server_started', {
      port: PORT,
      host: '0.0.0.0',
      nodeEnv: process.env.NODE_ENV || 'development',
      databaseConfigured: isDatabaseConfigured(),
      objectStorageConfigured: isObjectStorageConfigured(),
    });
  });
}

async function gracefulShutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('server_shutdown_initiated', { signal });

  store.stopAutoReleaseSweep();
  clearInterval(telemetryInterval);

  const forceTimer = setTimeout(() => {
    logger.error('server_shutdown_forced_timeout');
    process.exit(1);
  }, 10_000);
  if (forceTimer.unref) forceTimer.unref();

  try {
    wss.clients.forEach((ws) => {
      try {
        ws.close(1001, 'Server restarting gracefully');
      } catch {
        // ignore
      }
    });
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await store.flushPersistence();
    await closeDbPool();
    clearTimeout(forceTimer);
    logger.info('server_shutdown_complete', { signal });
    process.exit(0);
  } catch (err) {
    logger.error('server_shutdown_error', { error: (err as Error).message });
    process.exit(1);
  }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.error('unhandled_rejection', {
    error: reason instanceof Error ? reason.message : String(reason),
  });
});
process.on('uncaughtException', (err) => {
  logger.error('uncaught_exception', { error: err.message, stack: err.stack });
  gracefulShutdown('uncaughtException');
});

startServer();
