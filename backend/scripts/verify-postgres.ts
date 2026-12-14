import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

// Load backend/.env before importing DB/store modules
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

import {
  checkDbReadiness,
  closeDbPool,
  deleteSessionFromDb,
  getDbPool,
  isDatabaseConfigured,
  isDatabasePlaceholderPresent,
  releaseDistributedSeatLocks,
  runMigrations,
  tryAcquireDistributedQrCheckin,
  tryAcquireDistributedRefundLock,
  tryAcquireDistributedSeatLock,
  tryClaimWebhookIdempotency,
  upsertSessionInDb,
} from '../src/db';
import { loadNormalizedStateFromDb } from '../src/pgEntities';
import { SafarGoStore } from '../src/store';

async function main() {
  console.log('\n=== SafarGo PostgreSQL End-to-End Verification ===\n');

  if (isDatabasePlaceholderPresent()) {
    console.error(
      'ERROR: DATABASE_URL in backend/.env still has the placeholder "YOUR_POSTGRES_PASSWORD".\n' +
        'Open backend/.env, replace YOUR_POSTGRES_PASSWORD with your actual PostgreSQL password, save the file, and re-run:\n' +
        '  npm run db:verify\n'
    );
    process.exit(1);
  }

  if (!isDatabaseConfigured()) {
    console.error(
      'ERROR: DATABASE_URL is missing in backend/.env.\n' +
        'Set DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@127.0.0.1:5432/safargo in backend/.env and re-run.'
    );
    process.exit(1);
  }

  const safeDisplayUrl = process.env.DATABASE_URL!.replace(/:([^:@]+)@/, ':****@');
  console.log(`1. Connecting to PostgreSQL: ${safeDisplayUrl}`);

  const migRes = await runMigrations();
  console.log(
    `2. Migrations applied OK (newly applied: ${migRes.applied.length ? migRes.applied.join(', ') : 'already up-to-date'})`
  );

  const readiness = await checkDbReadiness();
  assert.equal(readiness.configured, true, 'Expected database configured=true');
  assert.equal(readiness.connected, true, `Database ping failed: ${readiness.error || 'unknown'}`);
  assert.equal(readiness.migrationsApplied, true, 'Expected migrationsApplied=true');
  console.log(`3. Readiness check PASSED (latency: ${readiness.latencyMs}ms)`);

  const pool = getDbPool()!;
  const tablesRes = await pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`
  );
  const tableNames = tablesRes.rows.map((r) => r.table_name);
  const expectedTables = [
    'agents',
    'approved_routes',
    'audit_logs',
    'bookings',
    'buses',
    'distributed_rate_limits',
    'documents_metadata',
    'financial_ledger',
    'notifications',
    'operator_alerts',
    'operator_liabilities',
    'operator_settlements',
    'operators',
    'otp_challenges',
    'passengers',
    'payment_orders',
    'payment_webhook_idempotency',
    'platform_settings',
    'postgres_logical_backups',
    'promos',
    'qr_checkins',
    'refund_payout_locks',
    'reviews',
    'safargo_state_snapshots',
    'schedules',
    'schema_migrations',
    'seat_locks',
    'seat_templates',
    'sessions',
    'smart_locations',
    'support_tickets',
  ];
  for (const t of expectedTables) {
    assert.ok(tableNames.includes(t), `Missing PostgreSQL table: ${t}`);
  }
  console.log(`4. Verified all ${expectedTables.length} production tables exist in public schema.`);

  // 5. Normalized PostgreSQL tables save/reload across simulated container restart (without JSON files)
  const storeA = new SafarGoStore({ enablePersistence: true });
  await storeA.initPersistence();
  const initialSyncVersion = storeA.syncVersion;
  storeA.persist();
  await storeA.flushPersistence();
  const loadedNorm = await loadNormalizedStateFromDb();
  assert.ok(loadedNorm && loadedNorm.syncVersion >= initialSyncVersion, 'Normalized PostgreSQL state should be persisted');

  const storeB = new SafarGoStore({ enablePersistence: true });
  await storeB.initPersistence();
  assert.equal(
    storeB.schedules.length,
    storeA.schedules.length,
    'Restarted / second replica instance should load same schedules from normalized PostgreSQL tables'
  );
  assert.equal(
    storeB.operators.length,
    storeA.operators.length,
    'Restarted / second replica instance should load same operators from PostgreSQL'
  );
  console.log(
    `5. Direct SQL normalized persistence & restart recovery PASSED (syncVersion=${loadedNorm.syncVersion}, operators=${storeB.operators.length}, passengers=${storeB.passengers.length}, schedules=${storeB.schedules.length}).`
  );

  // 6. Distributed lock tests (use isolated verification keys & clean up afterwards)
  const suffix = `pgverify-${Date.now()}`;
  const testSch = `sch-${suffix}`;
  const testSeat = 'V1';
  const testBookingId = `bk-${suffix}`;
  const testTicketId = `tk-${suffix}`;
  const testWebhookKey = `wh-${suffix}`;
  const testToken = `tok-${suffix}`;

  try {
    const lock1 = await tryAcquireDistributedSeatLock({
      scheduleId: testSch,
      seats: [testSeat],
      lockType: 'hold',
      holdId: `hold-${suffix}`,
      sessionId: 'sess-A',
      expiresAtIso: new Date(Date.now() + 60_000).toISOString(),
    });
    assert.equal(lock1.ok, true, 'First instance seat hold should succeed');

    const lock2 = await tryAcquireDistributedSeatLock({
      scheduleId: testSch,
      seats: [testSeat],
      lockType: 'hold',
      holdId: `hold-B-${suffix}`,
      sessionId: 'sess-B',
      expiresAtIso: new Date(Date.now() + 60_000).toISOString(),
    });
    assert.equal(lock2.ok, false, 'Second instance seat hold must be rejected');
    assert.equal(lock2.conflictSeat, testSeat);

    await releaseDistributedSeatLocks(testSch, [testSeat]);
    const lock3 = await tryAcquireDistributedSeatLock({
      scheduleId: testSch,
      seats: [testSeat],
      lockType: 'booked',
      holdId: `bk-${suffix}`,
      sessionId: 'sess-B',
      bookingId: testBookingId,
      expiresAtIso: new Date(Date.now() + 60_000).toISOString(),
    });
    assert.equal(lock3.ok, true, 'Released seat should become bookable immediately');
    console.log('6. Distributed seat hold, conflict rejection & release PASSED.');

    const qr1 = await tryAcquireDistributedQrCheckin({
      ticketId: testTicketId,
      bookingId: testBookingId,
      scheduleId: testSch,
      seatNo: testSeat,
      operatorId: 'op-verify',
      staff: 'Verifier',
      location: 'Gate 1',
    });
    const qr2 = await tryAcquireDistributedQrCheckin({
      ticketId: testTicketId,
      bookingId: testBookingId,
      scheduleId: testSch,
      seatNo: testSeat,
      operatorId: 'op-verify',
      staff: 'Verifier',
      location: 'Gate 2',
    });
    assert.equal(qr1, true, 'First QR check-in must succeed');
    assert.equal(qr2, false, 'Duplicate QR check-in must be rejected atomically');

    const rf1 = await tryAcquireDistributedRefundLock({
      bookingId: testBookingId,
      refundTxnId: `rfn-${suffix}`,
      amount: 500,
      actor: 'admin',
    });
    const rf2 = await tryAcquireDistributedRefundLock({
      bookingId: testBookingId,
      refundTxnId: `rfn2-${suffix}`,
      amount: 500,
      actor: 'admin',
    });
    assert.equal(rf1, true, 'First refund lock must succeed');
    assert.equal(rf2, false, 'Duplicate refund lock must be rejected atomically');

    const wh1 = await tryClaimWebhookIdempotency(testWebhookKey, `ord-${suffix}`, 'succeeded', testBookingId);
    const wh2 = await tryClaimWebhookIdempotency(testWebhookKey, `ord-${suffix}`, 'succeeded', testBookingId);
    assert.equal(wh1, true, 'First webhook event must be claimed');
    assert.equal(wh2, false, 'Duplicate webhook delivery must be ignored');

    await upsertSessionInDb({
      token: testToken,
      role: 'passenger',
      email: 'pgverify@safargo.test',
      userId: 'usr-verify',
      createdAt: new Date().toISOString(),
    });
    const sessCheck = await pool.query('SELECT email FROM sessions WHERE token = $1', [testToken]);
    assert.equal(sessCheck.rows[0]?.email, 'pgverify@safargo.test');
    await deleteSessionFromDb(testToken);
    const sessAfterDelete = await pool.query('SELECT 1 FROM sessions WHERE token = $1', [testToken]);
    assert.equal(sessAfterDelete.rowCount, 0);

    // 8. Verify PostgreSQL trigger blocks accidental bulk DELETE on protected entity tables
    let deleteBlocked = false;
    try {
      await pool.query('DELETE FROM operators');
    } catch (triggerErr: any) {
      if (/Protected entity table/i.test(triggerErr?.message || '')) {
        deleteBlocked = true;
      }
    }
    assert.equal(deleteBlocked, true, 'PostgreSQL trigger must block unprotected DELETE on operators table');

    console.log('7. Atomic QR lock, refund lock, webhook idempotency, sessions & anti-wipe SQL triggers PASSED.');
  } finally {
    await pool.query('DELETE FROM seat_locks WHERE schedule_id = $1', [testSch]).catch(() => {});
    await pool.query('DELETE FROM qr_checkins WHERE ticket_id = $1', [testTicketId]).catch(() => {});
    await pool.query('DELETE FROM refund_payout_locks WHERE booking_id = $1', [testBookingId]).catch(() => {});
    await pool.query('DELETE FROM payment_webhook_idempotency WHERE idempotency_key = $1', [testWebhookKey]).catch(() => {});
    await pool.query('DELETE FROM sessions WHERE token = $1', [testToken]).catch(() => {});
  }

  console.log('\nALL POSTGRESQL CHECKS PASSED! SafarGo is verified for PostgreSQL and Railway deployment.\n');
}

main()
  .catch((err) => {
    console.error('\nPostgreSQL verification FAILED:\n', err?.message || err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDbPool();
  });
