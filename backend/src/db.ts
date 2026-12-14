import fs from 'fs';
import path from 'path';
import { Pool, PoolClient } from 'pg';
import { logger } from './logger';

const TRANSIENT_PG_CODES = new Set([
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now (failover in progress)
  '08000', // connection_exception
  '08003', // connection_does_not_exist
  '08006', // connection_failure
  '40001', // serialization_failure
]);

let pool: Pool | null = null;
let migrationsApplied = false;

export function isDatabaseConfigured(): boolean {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return false;
  if (/YOUR_POSTGRES_PASSWORD|YOUR_PASSWORD_HERE|<password>/i.test(url)) {
    return false;
  }
  return true;
}

export function isDatabasePlaceholderPresent(): boolean {
  const url = process.env.DATABASE_URL?.trim() || '';
  return /YOUR_POSTGRES_PASSWORD|YOUR_PASSWORD_HERE|<password>/i.test(url);
}

function resolveSslConfig(connStr: string): boolean | { rejectUnauthorized: boolean } {
  const mode = (process.env.PG_SSL || process.env.PGSSLMODE || '').toLowerCase();
  if (mode === 'disable' || mode === 'false') return false;
  if (mode === 'require' || mode === 'true') {
    return { rejectUnauthorized: false };
  }
  // Railway internal private network (*.railway.internal) runs encrypted/private mesh without public CA
  if (/\.railway\.internal\b|localhost|127\.0\.0\.1/i.test(connStr)) {
    return false;
  }
  return { rejectUnauthorized: false };
}

export function getDbPool(): Pool | null {
  if (!isDatabaseConfigured()) return null;
  if (pool) return pool;

  const connStr = process.env.DATABASE_URL!.trim();
  pool = new Pool({
    connectionString: connStr,
    ssl: resolveSslConfig(connStr),
    max: Math.max(2, Number(process.env.PG_POOL_MAX) || 20),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS) || 30_000,
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS) || 5_000,
    statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS) || 15_000,
    query_timeout: Number(process.env.PG_QUERY_TIMEOUT_MS) || 15_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });

  pool.on('error', (err) => {
    logger.error('pg_pool_idle_error', {
      message: err.message,
      code: (err as any).code,
    });
  });

  return pool;
}

function isTransientError(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  if (e?.code && TRANSIENT_PG_CODES.has(e.code)) return true;
  const msg = (e?.message || '').toLowerCase();
  return (
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('connection terminated unexpectedly') ||
    msg.includes('the database system is starting up') ||
    msg.includes('read-only transaction')
  );
}

/**
 * Safely retries ONLY idempotent operations or explicitly marked transactional retries
 * during Railway PostgreSQL HA failover. Never blind-retries non-idempotent financial writes.
 */
export async function withDbRetry<T>(
  opName: string,
  fn: (p: Pool) => Promise<T>,
  options: { idempotent: boolean; maxAttempts?: number }
): Promise<T> {
  const p = getDbPool();
  if (!p) throw new Error('PostgreSQL DATABASE_URL is not configured.');
  const attempts = options.idempotent ? Math.max(1, options.maxAttempts ?? 3) : 1;

  let lastErr: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn(p);
    } catch (err) {
      lastErr = err;
      if (i < attempts && isTransientError(err)) {
        const delayMs = 150 * Math.pow(2, i - 1);
        logger.warn('pg_transient_retry', {
          opName,
          attempt: i,
          delayMs,
          error: (err as Error).message,
        });
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function withDbTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const p = getDbPool();
  if (!p) throw new Error('PostgreSQL DATABASE_URL is not configured.');
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    const res = await fn(client);
    await client.query('COMMIT');
    return res;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error on dead socket
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * On fresh PostgreSQL installations (e.g. local Windows/macOS Postgres), the target database
 * in DATABASE_URL (such as "safargo") may not exist yet (error code 3D000).
 * Connects briefly to the maintenance "postgres" database with the same credentials and creates it.
 */
async function ensureTargetDatabaseExists(): Promise<void> {
  const connStr = process.env.DATABASE_URL?.trim();
  if (!connStr || !isDatabaseConfigured()) return;

  const p = getDbPool()!;
  try {
    await p.query('SELECT 1');
    return;
  } catch (err: any) {
    if (err?.code === '28P01') {
      throw new Error(
        'PostgreSQL password authentication failed. Check the password in DATABASE_URL inside backend/.env.'
      );
    }
    if (err?.code !== '3D000') {
      throw err;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(connStr);
  } catch {
    throw new Error('Invalid DATABASE_URL format. Expected postgresql://user:password@host:5432/dbname');
  }

  const targetDb = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
  if (!targetDb || !/^[a-zA-Z0-9_-]{1,63}$/.test(targetDb)) {
    throw new Error(`Cannot auto-create invalid database name: "${targetDb}"`);
  }

  parsed.pathname = '/postgres';
  const adminConnStr = parsed.toString();
  const adminPool = new Pool({
    connectionString: adminConnStr,
    ssl: resolveSslConfig(adminConnStr),
    max: 1,
    connectionTimeoutMillis: 5_000,
  });

  try {
    const existsRes = await adminPool.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [targetDb]
    );
    if (existsRes.rowCount === 0) {
      await adminPool.query(`CREATE DATABASE "${targetDb}"`);
      logger.info('pg_database_created', { database: targetDb });
    }
  } finally {
    await adminPool.end().catch(() => {});
  }

  // Reset primary pool so fresh connections target the newly created database
  if (pool) {
    const oldPool = pool;
    pool = null;
    await oldPool.end().catch(() => {});
  }
}

export async function runMigrations(): Promise<{ applied: string[] }> {
  if (!isDatabaseConfigured()) return { applied: [] };
  await ensureTargetDatabaseExists();
  const p = getDbPool();
  if (!p) return { applied: [] };

  const migrationsDir = fs.existsSync(path.resolve(__dirname, 'migrations'))
    ? path.resolve(__dirname, 'migrations')
    : path.resolve(__dirname, '../src/migrations');

  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found at ${migrationsDir}`);
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const newlyApplied: string[] = [];

  await withDbTransaction(async (client) => {
    // Advisory lock ensures concurrent booting replicas run migrations strictly one at a time
    await client.query('SELECT pg_advisory_xact_lock(72839104)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const appliedRes = await client.query<{ version: string }>(
      'SELECT version FROM schema_migrations'
    );
    const doneSet = new Set(appliedRes.rows.map((r) => r.version));

    for (const file of files) {
      if (doneSet.has(file)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(version) VALUES ($1)', [file]);
      newlyApplied.push(file);
    }
  });

  migrationsApplied = true;
  logger.info('pg_migrations_complete', {
    totalFiles: files.length,
    newlyApplied,
  });
  return { applied: newlyApplied };
}

export async function checkDbReadiness(): Promise<{
  configured: boolean;
  connected: boolean;
  migrationsApplied: boolean;
  latencyMs?: number;
  error?: string;
}> {
  if (!isDatabaseConfigured()) {
    return {
      configured: false,
      connected: false,
      migrationsApplied: false,
    };
  }
  const start = Date.now();
  try {
    await withDbRetry('readiness_ping', (p) => p.query('SELECT 1'), {
      idempotent: true,
      maxAttempts: 2,
    });
    return {
      configured: true,
      connected: true,
      migrationsApplied,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    logger.error('pg_readiness_failed', { error: (err as Error).message });
    return {
      configured: true,
      connected: false,
      migrationsApplied,
      error: (err as Error).message,
    };
  }
}

export async function saveSnapshotToDb(
  syncVersion: number,
  payload: unknown,
  updatedBy = logger.instanceId
): Promise<void> {
  if (!isDatabaseConfigured()) return;
  await withDbTransaction(async (client) => {
    await client.query(
      `INSERT INTO safargo_state_snapshots (id, sync_version, payload, updated_by, updated_at)
       VALUES ('primary', $1, $2::jsonb, $3, NOW())
       ON CONFLICT (id) DO UPDATE
         SET sync_version = EXCLUDED.sync_version,
             payload = EXCLUDED.payload,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()
       WHERE safargo_state_snapshots.sync_version < EXCLUDED.sync_version
          OR (
            safargo_state_snapshots.sync_version = EXCLUDED.sync_version
            AND jsonb_array_length(COALESCE(EXCLUDED.payload->'operators', '[]'::jsonb)) >= jsonb_array_length(COALESCE(safargo_state_snapshots.payload->'operators', '[]'::jsonb))
            AND jsonb_array_length(COALESCE(EXCLUDED.payload->'passengers', '[]'::jsonb)) >= jsonb_array_length(COALESCE(safargo_state_snapshots.payload->'passengers', '[]'::jsonb))
          )`,
      [syncVersion, JSON.stringify(payload), updatedBy]
    );
  });
}

export async function loadActiveSessionsFromDb(): Promise<
  {
    token: string;
    role: string;
    email: string;
    userId?: string;
    operatorId?: string;
    agentId?: string;
    createdAt: string;
  }[]
> {
  if (!isDatabaseConfigured()) return [];
  return withDbRetry(
    'load_active_sessions',
    async (p) => {
      const res = await p.query<{
        token: string;
        role: string;
        email: string;
        user_id: string | null;
        operator_id: string | null;
        agent_id: string | null;
        created_at: Date;
      }>(
        `SELECT token, role, email, user_id, operator_id, agent_id, created_at
         FROM sessions
         WHERE expires_at > NOW()`
      );
      return res.rows.map((r) => ({
        token: r.token,
        role: r.role,
        email: r.email,
        userId: r.user_id || undefined,
        operatorId: r.operator_id || undefined,
        agentId: r.agent_id || undefined,
        createdAt: r.created_at.toISOString(),
      }));
    },
    { idempotent: true, maxAttempts: 3 }
  );
}

export async function loadSnapshotFromDb<T = unknown>(): Promise<{
  syncVersion: number;
  payload: T;
} | null> {
  if (!isDatabaseConfigured()) return null;
  return withDbRetry(
    'load_snapshot',
    async (p) => {
      const res = await p.query<{ sync_version: number; payload: T }>(
        `SELECT sync_version, payload FROM safargo_state_snapshots WHERE id = 'primary'`
      );
      if (res.rows.length === 0) return null;
      return {
        syncVersion: res.rows[0].sync_version,
        payload: res.rows[0].payload,
      };
    },
    { idempotent: true, maxAttempts: 3 }
  );
}

/**
 * Atomic multi-instance seat reservation lock via PostgreSQL PK (schedule_id, seat_no).
 * Returns false if ANY requested seat is already held or booked by another replica.
 */
export async function tryAcquireDistributedSeatLock(input: {
  scheduleId: string;
  seats: string[];
  lockType: 'hold' | 'booked';
  holdId: string;
  sessionId: string;
  bookingId?: string;
  expiresAtIso: string;
}): Promise<{ ok: boolean; conflictSeat?: string }> {
  if (!isDatabaseConfigured()) return { ok: true };
  return withDbTransaction(async (client) => {
    // Purge expired holds for these seats atomically inside transaction
    await client.query(
      `DELETE FROM seat_locks WHERE schedule_id = $1 AND lock_type = 'hold' AND expires_at <= NOW()`,
      [input.scheduleId]
    );
    for (const seat of input.seats) {
      const res = await client.query(
        `INSERT INTO seat_locks (schedule_id, seat_no, lock_type, hold_id, session_id, booking_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)
         ON CONFLICT (schedule_id, seat_no) DO UPDATE
           SET lock_type = CASE
                 WHEN seat_locks.session_id = EXCLUDED.session_id AND seat_locks.lock_type = 'hold'
                   THEN EXCLUDED.lock_type
                 ELSE seat_locks.lock_type
               END,
               hold_id = CASE
                 WHEN seat_locks.session_id = EXCLUDED.session_id AND seat_locks.lock_type = 'hold'
                   THEN EXCLUDED.hold_id
                 ELSE seat_locks.hold_id
               END,
               booking_id = COALESCE(EXCLUDED.booking_id, seat_locks.booking_id),
               expires_at = CASE
                 WHEN seat_locks.session_id = EXCLUDED.session_id AND seat_locks.lock_type = 'hold'
                   THEN EXCLUDED.expires_at
                 ELSE seat_locks.expires_at
               END
         WHERE seat_locks.session_id = $5 AND seat_locks.lock_type = 'hold'`,
        [
          input.scheduleId,
          seat,
          input.lockType,
          input.holdId,
          input.sessionId,
          input.bookingId || null,
          input.expiresAtIso,
        ]
      );
      if ((res.rowCount ?? 0) === 0) {
        throw Object.assign(new Error(`Seat ${seat} is locked or booked on another replica.`), {
          conflictSeat: seat,
        });
      }
    }
    return { ok: true };
  }).catch((err: any) => {
    if (err.conflictSeat) return { ok: false, conflictSeat: err.conflictSeat };
    throw err;
  });
}

export async function releaseDistributedSeatLocks(
  scheduleId: string,
  seats: string[],
  sessionId?: string
): Promise<void> {
  if (!isDatabaseConfigured() || seats.length === 0) return;
  await withDbTransaction(async (client) => {
    if (sessionId) {
      await client.query(
        `DELETE FROM seat_locks WHERE schedule_id = $1 AND seat_no = ANY($2::text[]) AND session_id = $3 AND lock_type = 'hold'`,
        [scheduleId, seats, sessionId]
      );
    } else {
      await client.query(
        `DELETE FROM seat_locks WHERE schedule_id = $1 AND seat_no = ANY($2::text[])`,
        [scheduleId, seats]
      );
    }
  });
}

export async function releaseAllScheduleSeatLocks(scheduleId: string): Promise<void> {
  if (!isDatabaseConfigured()) return;
  await withDbTransaction(async (client) => {
    await client.query(`DELETE FROM seat_locks WHERE schedule_id = $1`, [scheduleId]);
  });
}

export async function tryAcquireDistributedRefundLock(input: {
  bookingId: string;
  refundTxnId: string;
  amount: number;
  actor: string;
}): Promise<boolean> {
  if (!isDatabaseConfigured()) return true;
  const p = getDbPool()!;
  const res = await p.query(
    `INSERT INTO refund_payout_locks (booking_id, refund_txn_id, amount, actor)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (booking_id) DO NOTHING`,
    [input.bookingId, input.refundTxnId, input.amount, input.actor]
  );
  return (res.rowCount ?? 0) > 0;
}

export async function tryAcquireDistributedQrCheckin(input: {
  ticketId: string;
  bookingId: string;
  scheduleId: string;
  seatNo: string;
  operatorId: string;
  staff: string;
  location: string;
}): Promise<boolean> {
  if (!isDatabaseConfigured()) return true;
  const p = getDbPool()!;
  const res = await p.query(
    `INSERT INTO qr_checkins (ticket_id, booking_id, schedule_id, seat_no, operator_id, checked_in_by, checked_in_location)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (ticket_id) DO NOTHING`,
    [
      input.ticketId,
      input.bookingId,
      input.scheduleId,
      input.seatNo,
      input.operatorId,
      input.staff,
      input.location,
    ]
  );
  return (res.rowCount ?? 0) > 0;
}

export async function tryClaimWebhookIdempotency(
  key: string,
  orderId: string,
  status: string,
  bookingId?: string
): Promise<boolean> {
  if (!isDatabaseConfigured()) return true;
  const p = getDbPool()!;
  const res = await p.query(
    `INSERT INTO payment_webhook_idempotency (idempotency_key, order_id, booking_id, status)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [key, orderId, bookingId || null, status]
  );
  return (res.rowCount ?? 0) > 0;
}

export async function upsertSessionInDb(session: {
  token: string;
  role: string;
  email: string;
  userId?: string;
  operatorId?: string;
  agentId?: string;
  createdAt: string;
}): Promise<void> {
  if (!isDatabaseConfigured()) return;
  const p = getDbPool()!;
  await p.query(
    `INSERT INTO sessions (token, role, email, user_id, operator_id, agent_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)
     ON CONFLICT (token) DO NOTHING`,
    [
      session.token,
      session.role,
      session.email,
      session.userId || null,
      session.operatorId || null,
      session.agentId || null,
      session.createdAt,
    ]
  );
}

export async function deleteSessionFromDb(token: string): Promise<void> {
  if (!isDatabaseConfigured()) return;
  const p = getDbPool()!;
  await p.query('DELETE FROM sessions WHERE token = $1', [token]);
}

export async function tryRunAsBackgroundLeader(
  lockId: number,
  task: () => Promise<void> | void
): Promise<boolean> {
  if (!isDatabaseConfigured()) {
    await task();
    return true;
  }
  const p = getDbPool()!;
  const client = await p.connect();
  try {
    const res = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [lockId]
    );
    if (!res.rows[0]?.locked) return false;
    try {
      await task();
      return true;
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [lockId]).catch(() => {});
    }
  } finally {
    client.release();
  }
}

export async function closeDbPool(): Promise<void> {
  if (pool) {
    const closing = pool;
    pool = null;
    await closing.end();
    logger.info('pg_pool_closed');
  }
}
