import { PoolClient } from 'pg';
import { isDatabaseConfigured, withDbRetry, withDbTransaction } from './db';
import { logger } from './logger';
import { PersistedState } from './persistence';

function isoOrNow(val: unknown): string {
  if (typeof val === 'string' && val.trim()) {
    const t = Date.parse(val);
    if (Number.isFinite(t)) return new Date(t).toISOString();
  }
  return new Date().toISOString();
}

function isoOrNull(val: unknown): string | null {
  if (typeof val === 'string' && val.trim()) {
    const t = Date.parse(val);
    if (Number.isFinite(t)) return new Date(t).toISOString();
  }
  return null;
}

async function pruneMissing(
  client: PoolClient,
  table: string,
  pkCol: string,
  keepIds: string[]
): Promise<void> {
  if (keepIds.length === 0) {
    await client.query(`DELETE FROM ${table}`);
  } else {
    await client.query(`DELETE FROM ${table} WHERE NOT (${pkCol} = ANY($1::text[]))`, [keepIds]);
  }
}

export async function loadNormalizedStateFromDb(): Promise<{
  hasData: boolean;
  syncVersion: number;
  state: PersistedState;
} | null> {
  if (!isDatabaseConfigured()) return null;

  return withDbRetry(
    'load_normalized_entities',
    async (pool) => {
      const settingsRes = await pool.query<{
        sync_version: number;
        commission_rate: string;
        platform_config: any;
        booked_seats_map: Record<string, string[]>;
        rewards: any[];
      }>(
        `SELECT sync_version, commission_rate, platform_config, booked_seats_map, rewards
         FROM platform_settings WHERE id = 'primary'`
      );

      const [
        operatorsRes,
        passengersRes,
        agentsRes,
        busesRes,
        templatesRes,
        routesRes,
        schedulesRes,
        bookingsRes,
        ordersRes,
        reviewsRes,
        liabilitiesRes,
        alertsRes,
        notificationsRes,
        ticketsRes,
        promosRes,
        locationsRes,
        auditRes,
        otpRes,
        sessionsRes,
        ledgerRes,
        settlementsRes,
      ] = await Promise.all([
        pool.query<{ payload: any }>('SELECT payload FROM operators ORDER BY created_at ASC'),
        pool.query<{ payload: any }>('SELECT payload FROM passengers ORDER BY created_at ASC'),
        pool.query<{ payload: any }>('SELECT payload FROM agents ORDER BY created_at ASC'),
        pool.query<{ payload: any }>('SELECT payload FROM buses ORDER BY created_at ASC'),
        pool.query<{ payload: any }>('SELECT payload FROM seat_templates ORDER BY created_at ASC'),
        pool.query<{ payload: any }>('SELECT payload FROM approved_routes ORDER BY created_at ASC'),
        pool.query<{ payload: any }>('SELECT payload FROM schedules ORDER BY departure_time ASC'),
        pool.query<{ payload: any }>('SELECT payload FROM bookings ORDER BY created_at DESC'),
        pool.query<{ payload: any }>('SELECT payload FROM payment_orders ORDER BY created_at DESC'),
        pool.query<{ payload: any }>('SELECT payload FROM reviews ORDER BY created_at DESC'),
        pool.query<{ payload: any }>('SELECT payload FROM operator_liabilities ORDER BY created_at DESC'),
        pool.query<{ payload: any }>('SELECT payload FROM operator_alerts ORDER BY created_at DESC'),
        pool.query<{ payload: any }>('SELECT payload FROM notifications ORDER BY created_at DESC'),
        pool.query<{ payload: any }>('SELECT payload FROM support_tickets ORDER BY created_at DESC'),
        pool.query<{ payload: any }>('SELECT payload FROM promos'),
        pool.query<{ payload: any }>('SELECT payload FROM smart_locations'),
        pool.query<{ payload: any }>('SELECT payload FROM audit_logs ORDER BY created_at DESC LIMIT 2000'),
        pool.query<{ payload: any }>('SELECT payload FROM otp_challenges'),
        pool.query<{
          token: string;
          role: string;
          email: string;
          user_id: string | null;
          operator_id: string | null;
          agent_id: string | null;
          created_at: Date;
        }>(
          `SELECT token, role, email, user_id, operator_id, agent_id, created_at
           FROM sessions WHERE expires_at > NOW()`
        ),
        pool.query<{
          id: string;
          transaction_id: string | null;
          settlement_id: string | null;
          schedule_id: string | null;
          event_type: string;
          booking_id: string | null;
          payment_order_id: string | null;
          operator_id: string | null;
          agent_id: string | null;
          user_id: string | null;
          payment_method: string | null;
          actor: string | null;
          gross_amount: string;
          tax_amount: string;
          platform_fee: string;
          commission_amount: string;
          operator_net_amount: string;
          refund_amount: string;
          currency: string;
          status: string;
          description: string;
          created_at: Date;
        }>('SELECT * FROM financial_ledger ORDER BY created_at DESC LIMIT 5000'),
        pool.query<{ payload: any }>('SELECT payload FROM operator_settlements ORDER BY created_at DESC'),
      ]);

      const settings = settingsRes.rows[0];
      const hasEntityRows =
        operatorsRes.rows.length > 0 ||
        passengersRes.rows.length > 0 ||
        agentsRes.rows.length > 0 ||
        schedulesRes.rows.length > 0 ||
        bookingsRes.rows.length > 0;

      if (!settings && !hasEntityRows) {
        return {
          hasData: false,
          syncVersion: 0,
          state: {} as PersistedState,
        };
      }

      const syncVersion = settings?.sync_version ?? 1;
      const state: PersistedState = {
        operators: operatorsRes.rows.map((r) => r.payload),
        passengers: passengersRes.rows.map((r) => r.payload),
        agents: agentsRes.rows.map((r) => r.payload),
        buses: busesRes.rows.map((r) => r.payload),
        seatTemplates: templatesRes.rows.map((r) => r.payload),
        approvedRoutes: routesRes.rows.map((r) => r.payload),
        schedules: schedulesRes.rows.map((r) => r.payload),
        bookings: bookingsRes.rows.map((r) => r.payload),
        paymentOrders: ordersRes.rows.map((r) => r.payload),
        reviews: reviewsRes.rows.map((r) => r.payload),
        operatorLiabilities: liabilitiesRes.rows.map((r) => r.payload),
        operatorAlerts: alertsRes.rows.map((r) => r.payload),
        notifications: notificationsRes.rows.map((r) => r.payload),
        tickets: ticketsRes.rows.map((r) => r.payload),
        promos: promosRes.rows.map((r) => r.payload),
        smartLocations: locationsRes.rows.map((r) => r.payload),
        auditLogs: auditRes.rows.map((r) => r.payload),
        otpChallenges: otpRes.rows.map((r) => r.payload),
        sessions: sessionsRes.rows.map((s) => ({
          token: s.token,
          role: s.role,
          email: s.email,
          userId: s.user_id || undefined,
          operatorId: s.operator_id || undefined,
          agentId: s.agent_id || undefined,
          createdAt: s.created_at.toISOString(),
        })),
        ledgerEntries: ledgerRes.rows.map((l) => ({
          id: l.id,
          transactionId: l.transaction_id || undefined,
          settlementId: l.settlement_id || undefined,
          scheduleId: l.schedule_id || undefined,
          eventType: l.event_type,
          bookingId: l.booking_id || undefined,
          paymentOrderId: l.payment_order_id || undefined,
          operatorId: l.operator_id || undefined,
          agentId: l.agent_id || undefined,
          userId: l.user_id || undefined,
          paymentMethod: l.payment_method || undefined,
          actor: l.actor || undefined,
          grossAmount: Number(l.gross_amount || 0),
          taxAmount: Number(l.tax_amount || 0),
          platformFee: Number(l.platform_fee || 0),
          commissionAmount: Number(l.commission_amount || 0),
          operatorNetAmount: Number(l.operator_net_amount || 0),
          refundAmount: Number(l.refund_amount || 0),
          currency: l.currency || 'INR',
          status: l.status,
          description: l.description,
          createdAt: l.created_at.toISOString(),
        })),
        settlements: settlementsRes.rows.map((r) => r.payload),
        bookedSeatsMap: settings?.booked_seats_map ?? {},
        platformConfig: settings?.platform_config ?? undefined,
        rewards: Array.isArray(settings?.rewards) ? settings.rewards : [],
        commissionRate: Number(settings?.commission_rate ?? 0.1),
        syncVersion,
      };

      return {
        hasData: Boolean(settings) || hasEntityRows,
        syncVersion,
        state,
      };
    },
    { idempotent: true, maxAttempts: 3 }
  );
}

let lastAutoBackupAtMs = 0;
let lastBackedUpSignature = '';

export async function createLogicalBackupCheckpoint(
  reason: string,
  state: PersistedState
): Promise<{ id: string; createdAt: string } | null> {
  if (!isDatabaseConfigured()) return null;
  const opsCnt = state.operators?.length ?? 0;
  const paxCnt = state.passengers?.length ?? 0;
  const agCnt = state.agents?.length ?? 0;
  const schCnt = state.schedules?.length ?? 0;
  const bkCnt = state.bookings?.length ?? 0;
  if (opsCnt + paxCnt + agCnt + schCnt + bkCnt === 0) return null;

  const id = `bak-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const createdAt = new Date().toISOString();
  await withDbTransaction(async (client) => {
    await client.query(
      `INSERT INTO postgres_logical_backups
         (id, reason, sync_version, operators_count, passengers_count, agents_count, schedules_count, bookings_count, payload, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::timestamptz)`,
      [
        id,
        reason,
        state.syncVersion ?? 1,
        opsCnt,
        paxCnt,
        agCnt,
        schCnt,
        bkCnt,
        JSON.stringify(state),
        createdAt,
      ]
    );
    // Keep newest 50 checkpoints inside postgres-volume
    await client.query(
      `DELETE FROM postgres_logical_backups
       WHERE id NOT IN (
         SELECT id FROM postgres_logical_backups ORDER BY created_at DESC LIMIT 50
       )`
    );
  });
  lastAutoBackupAtMs = Date.now();
  lastBackedUpSignature = `${opsCnt}:${paxCnt}:${schCnt}:${bkCnt}`;
  return { id, createdAt };
}

export async function listLogicalBackups(): Promise<
  {
    id: string;
    reason: string;
    syncVersion: number;
    operatorsCount: number;
    passengersCount: number;
    agentsCount: number;
    schedulesCount: number;
    bookingsCount: number;
    createdAt: string;
  }[]
> {
  if (!isDatabaseConfigured()) return [];
  return withDbRetry(
    'list_logical_backups',
    async (pool) => {
      const res = await pool.query<{
        id: string;
        reason: string;
        sync_version: number;
        operators_count: number;
        passengers_count: number;
        agents_count: number;
        schedules_count: number;
        bookings_count: number;
        created_at: Date;
      }>(
        `SELECT id, reason, sync_version, operators_count, passengers_count, agents_count, schedules_count, bookings_count, created_at
         FROM postgres_logical_backups ORDER BY created_at DESC LIMIT 50`
      );
      return res.rows.map((r) => ({
        id: r.id,
        reason: r.reason,
        syncVersion: r.sync_version,
        operatorsCount: r.operators_count,
        passengersCount: r.passengers_count,
        agentsCount: r.agents_count,
        schedulesCount: r.schedules_count,
        bookingsCount: r.bookings_count,
        createdAt: r.created_at.toISOString(),
      }));
    },
    { idempotent: true, maxAttempts: 3 }
  );
}

export async function saveNormalizedStateToDb(
  state: PersistedState,
  options?: { force?: boolean }
): Promise<{ saved: boolean }> {
  if (!isDatabaseConfigured()) return { saved: false };

  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const result = await withDbTransaction(async (client) => {
        // Hard guard: never overwrite populated accounts tables with empty account lists
        const acctRes = await client.query<{ op_cnt: string; pax_cnt: string; bk_cnt: string }>(
          `SELECT (SELECT COUNT(*) FROM operators)::text AS op_cnt,
                  (SELECT COUNT(*) FROM passengers)::text AS pax_cnt,
                  (SELECT COUNT(*) FROM bookings)::text AS bk_cnt`
        );
        const dbOps = Number(acctRes.rows[0]?.op_cnt || 0);
        const dbPax = Number(acctRes.rows[0]?.pax_cnt || 0);
        const dbBks = Number(acctRes.rows[0]?.bk_cnt || 0);
        if (
          (dbOps > 0 && (state.operators?.length ?? 0) === 0) ||
          (dbPax > 0 && (state.passengers?.length ?? 0) === 0) ||
          (dbBks > 0 && (state.bookings?.length ?? 0) === 0)
        ) {
          logger.error('pg_destructive_wipe_blocked', {
            dbOps,
            dbPax,
            dbBks,
            incomingOps: state.operators?.length ?? 0,
            incomingPax: state.passengers?.length ?? 0,
            incomingBks: state.bookings?.length ?? 0,
          });
          throw new Error(
            'Blocked destructive write: incoming state cannot erase existing PostgreSQL operators, passengers, or bookings.'
          );
        }

        // Lock singleton settings row to prevent out-of-order / stale writes across replicas
        const curRes = await client.query<{ sync_version: number }>(
          `SELECT sync_version FROM platform_settings WHERE id = 'primary' FOR UPDATE`
        );
        const currentDbVer = curRes.rows[0]?.sync_version ?? 0;

        if (!options?.force && currentDbVer > state.syncVersion) {
          logger.warn('pg_normalized_stale_write_skipped', {
            dbSyncVersion: currentDbVer,
            incomingSyncVersion: state.syncVersion,
          });
          return { saved: false };
        }

    await client.query(
      `INSERT INTO platform_settings (id, sync_version, commission_rate, platform_config, booked_seats_map, rewards, updated_at)
       VALUES ('primary', $1, $2, $3::jsonb, $4::jsonb, $5::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE
         SET sync_version = EXCLUDED.sync_version,
             commission_rate = EXCLUDED.commission_rate,
             platform_config = EXCLUDED.platform_config,
             booked_seats_map = EXCLUDED.booked_seats_map,
             rewards = EXCLUDED.rewards,
             updated_at = NOW()`,
      [
        state.syncVersion,
        state.commissionRate ?? 0.1,
        JSON.stringify(state.platformConfig ?? {}),
        JSON.stringify(state.bookedSeatsMap ?? {}),
        JSON.stringify(state.rewards ?? []),
      ]
    );

    // Operators
    for (const op of state.operators ?? []) {
      await client.query(
        `INSERT INTO operators (id, name, code, login_email, phone, phone_e164, account_status, rating, review_count, verified, payload, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::timestamptz, NOW())
         ON CONFLICT (id) DO UPDATE
           SET name = EXCLUDED.name, code = EXCLUDED.code, login_email = EXCLUDED.login_email,
               phone = EXCLUDED.phone, phone_e164 = EXCLUDED.phone_e164,
               account_status = EXCLUDED.account_status, rating = EXCLUDED.rating,
               review_count = EXCLUDED.review_count, verified = EXCLUDED.verified,
               payload = EXCLUDED.payload, updated_at = NOW()`,
        [
          op.id,
          op.name || 'Operator',
          op.code || 'OP',
          op.loginEmail || op.contactEmail || '',
          op.phone || null,
          op.phoneE164 || op.phone || null,
          op.accountStatus || 'pending',
          Number(op.rating || 0),
          Number(op.reviewCount || 0),
          Boolean(op.verified),
          JSON.stringify(op),
          isoOrNow(op.createdAt),
        ]
      );
    }

    // Passengers
    for (const pax of state.passengers ?? []) {
      await client.query(
        `INSERT INTO passengers (id, name, email, phone, phone_e164, country_code, account_status, mobile_verified, email_verified, points, lifetime_points, tier, payload, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14::timestamptz, NOW())
         ON CONFLICT (id) DO UPDATE
           SET name = EXCLUDED.name, email = EXCLUDED.email, phone = EXCLUDED.phone,
               phone_e164 = EXCLUDED.phone_e164, country_code = EXCLUDED.country_code,
               account_status = EXCLUDED.account_status, mobile_verified = EXCLUDED.mobile_verified,
               email_verified = EXCLUDED.email_verified, points = EXCLUDED.points,
               lifetime_points = EXCLUDED.lifetime_points, tier = EXCLUDED.tier,
               payload = EXCLUDED.payload, updated_at = NOW()`,
        [
          pax.id,
          pax.name || 'Passenger',
          pax.email || '',
          pax.phone || null,
          pax.phoneE164 || pax.phone || null,
          pax.countryCode || null,
          pax.accountStatus || 'active',
          Boolean(pax.mobileVerified),
          Boolean(pax.emailVerified),
          Number(pax.points || 0),
          Number(pax.lifetimePoints || 0),
          pax.tier || 'Silver',
          JSON.stringify(pax),
          isoOrNow(pax.createdAt),
        ]
      );
    }

    // Agents
    for (const ag of state.agents ?? []) {
      await client.query(
        `INSERT INTO agents (id, agency_name, email, phone, account_status, payload, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz, NOW())
         ON CONFLICT (id) DO UPDATE
           SET agency_name = EXCLUDED.agency_name, email = EXCLUDED.email, phone = EXCLUDED.phone,
               account_status = EXCLUDED.account_status, payload = EXCLUDED.payload, updated_at = NOW()`,
        [
          ag.id,
          ag.agencyName || ag.name || 'Agency',
          ag.email || '',
          ag.phone || null,
          ag.accountStatus || 'pending',
          JSON.stringify(ag),
          isoOrNow(ag.createdAt),
        ]
      );
    }

    // Buses
    for (const b of state.buses ?? []) {
      await client.query(
        `INSERT INTO buses (id, operator_id, bus_name, registration_number, category, driver_name, driver_phone, payload, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::timestamptz, NOW())
         ON CONFLICT (id) DO UPDATE
           SET operator_id = EXCLUDED.operator_id, bus_name = EXCLUDED.bus_name,
               registration_number = EXCLUDED.registration_number, category = EXCLUDED.category,
               driver_name = EXCLUDED.driver_name, driver_phone = EXCLUDED.driver_phone,
               payload = EXCLUDED.payload, updated_at = NOW()`,
        [
          b.id,
          b.operatorId,
          b.busName || 'Coach',
          b.registrationNumber || 'N/A',
          b.category || null,
          b.driverName || null,
          b.driverPhone || null,
          JSON.stringify(b),
          isoOrNow(b.createdAt),
        ]
      );
    }

    // Seat Templates
    for (const t of state.seatTemplates ?? []) {
      await client.query(
        `INSERT INTO seat_templates (id, operator_id, name, payload, created_at, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz, NOW())
         ON CONFLICT (id) DO UPDATE
           SET name = EXCLUDED.name, payload = EXCLUDED.payload, updated_at = NOW()`,
        [t.id, t.operatorId || '', t.name || 'Layout', JSON.stringify(t), isoOrNow(t.createdAt)]
      );
    }

    // Approved Routes
    for (const r of state.approvedRoutes ?? []) {
      await client.query(
        `INSERT INTO approved_routes (id, operator_id, origin, destination, distance_km, payload, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz, NOW())
         ON CONFLICT (id) DO UPDATE
           SET origin = EXCLUDED.origin, destination = EXCLUDED.destination,
               distance_km = EXCLUDED.distance_km, payload = EXCLUDED.payload, updated_at = NOW()`,
        [
          r.id,
          r.operatorId,
          r.origin || '',
          r.destination || '',
          Number(r.distanceKm || 0),
          JSON.stringify(r),
          isoOrNow(r.createdAt),
        ]
      );
    }

    // Schedules
    for (const s of state.schedules ?? []) {
      await client.query(
        `INSERT INTO schedules (id, operator_id, bus_id, route_id, bus_number, origin, destination, departure_time, arrival_time, price, status, trip_status, lifecycle_state, early_departure, early_departure_reason, actual_started_at, actual_completed_at, payload, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz, $10, $11, $12, $13, $14, $15, $16::timestamptz, $17::timestamptz, $18::jsonb, $19::timestamptz, NOW())
         ON CONFLICT (id) DO UPDATE
           SET operator_id = EXCLUDED.operator_id, bus_id = EXCLUDED.bus_id, route_id = EXCLUDED.route_id,
               bus_number = EXCLUDED.bus_number, origin = EXCLUDED.origin, destination = EXCLUDED.destination,
               departure_time = EXCLUDED.departure_time, arrival_time = EXCLUDED.arrival_time,
               price = EXCLUDED.price, status = EXCLUDED.status, trip_status = EXCLUDED.trip_status,
               lifecycle_state = EXCLUDED.lifecycle_state, early_departure = EXCLUDED.early_departure,
               early_departure_reason = EXCLUDED.early_departure_reason,
               actual_started_at = EXCLUDED.actual_started_at, actual_completed_at = EXCLUDED.actual_completed_at,
               payload = EXCLUDED.payload, updated_at = NOW()`,
        [
          s.id,
          s.operatorId,
          s.busId || null,
          s.routeId || null,
          s.busNumber || '',
          s.origin || '',
          s.destination || '',
          isoOrNow(s.departureTime),
          isoOrNow(s.arrivalTime),
          Number(s.price || 0),
          s.status || 'scheduled',
          s.tripStatus || null,
          s.lifecycleState || null,
          Boolean(s.earlyDeparture),
          s.earlyDepartureReason || null,
          isoOrNull(s.actualStartedAt),
          isoOrNull(s.actualCompletedAt),
          JSON.stringify(s),
          isoOrNow(s.createdAt),
        ]
      );
    }

    // Bookings
    for (const bk of state.bookings ?? []) {
      await client.query(
        `INSERT INTO bookings (id, pnr, user_id, schedule_id, operator_id, passenger_name, passenger_email, passenger_phone, status, total_paid, refund_status, refund_amount, payload, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14::timestamptz, NOW())
         ON CONFLICT (id) DO UPDATE
           SET status = EXCLUDED.status, total_paid = EXCLUDED.total_paid,
               refund_status = EXCLUDED.refund_status, refund_amount = EXCLUDED.refund_amount,
               payload = EXCLUDED.payload, updated_at = NOW()`,
        [
          bk.id,
          bk.pnr || bk.id,
          bk.userId || '',
          bk.outbound?.scheduleId || bk.scheduleId || null,
          bk.outbound?.operatorId || bk.operatorId || null,
          bk.passengerName || '',
          bk.passengerEmail || '',
          bk.passengerPhone || '',
          bk.status || 'CONFIRMED',
          Number(bk.totalPaid || 0),
          bk.refundStatus || null,
          bk.refundAmount ?? null,
          JSON.stringify(bk),
          isoOrNow(bk.createdAt),
        ]
      );
    }

    // Payment Orders
    for (const po of state.paymentOrders ?? []) {
      const poId = po.orderId || po.id;
      if (!poId) continue;
      await client.query(
        `INSERT INTO payment_orders (id, user_id, booking_id, status, amount, payload, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz, NOW())
         ON CONFLICT (id) DO UPDATE
           SET booking_id = EXCLUDED.booking_id, status = EXCLUDED.status,
               amount = EXCLUDED.amount, payload = EXCLUDED.payload, updated_at = NOW()`,
        [
          poId,
          po.userId || null,
          po.bookingId || null,
          po.status || 'created',
          Number(po.totalPayable ?? po.amount ?? 0),
          JSON.stringify(po),
          isoOrNow(po.createdAt),
        ]
      );
    }

    // Reviews
    for (const rev of state.reviews ?? []) {
      await client.query(
        `INSERT INTO reviews (id, booking_id, schedule_id, operator_id, user_id, rating, requires_attention, operator_response, payload, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::timestamptz)
         ON CONFLICT (id) DO UPDATE
           SET rating = EXCLUDED.rating, requires_attention = EXCLUDED.requires_attention,
               operator_response = EXCLUDED.operator_response, payload = EXCLUDED.payload`,
        [
          rev.id,
          rev.bookingId || null,
          rev.scheduleId || null,
          rev.operatorId,
          rev.userId || '',
          Number(rev.rating || 5),
          Boolean(rev.requiresAttention),
          rev.operatorResponse || null,
          JSON.stringify(rev),
          isoOrNow(rev.createdAt),
        ]
      );
    }

    // Operator Liabilities & Alerts & Notifications & Support Tickets
    for (const l of state.operatorLiabilities ?? []) {
      await client.query(
        `INSERT INTO operator_liabilities (id, operator_id, booking_id, status, amount, payload, created_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz)
         ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, amount = EXCLUDED.amount, payload = EXCLUDED.payload`,
        [l.id, l.operatorId, l.bookingId || null, l.status || 'open', Number(l.amount || 0), JSON.stringify(l), isoOrNow(l.createdAt)]
      );
    }
    for (const a of state.operatorAlerts ?? []) {
      await client.query(
        `INSERT INTO operator_alerts (id, operator_id, read, payload, created_at)
         VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz)
         ON CONFLICT (id) DO UPDATE SET read = EXCLUDED.read, payload = EXCLUDED.payload`,
        [a.id, a.operatorId, Boolean(a.read), JSON.stringify(a), isoOrNow(a.createdAt)]
      );
    }
    for (const n of state.notifications ?? []) {
      await client.query(
        `INSERT INTO notifications (id, user_id, type, read, payload, created_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz)
         ON CONFLICT (id) DO UPDATE SET read = EXCLUDED.read, payload = EXCLUDED.payload`,
        [n.id, n.userId, n.type || 'promo', Boolean(n.read), JSON.stringify(n), isoOrNow(n.createdAt)]
      );
    }
    for (const tk of state.tickets ?? []) {
      await client.query(
        `INSERT INTO support_tickets (id, user_id, booking_id, status, payload, created_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz)
         ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, payload = EXCLUDED.payload`,
        [tk.id, tk.userId, tk.bookingId || null, tk.status || 'open', JSON.stringify(tk), isoOrNow(tk.createdAt)]
      );
    }

    // Promos
    for (const pr of state.promos ?? []) {
      await client.query(
        `INSERT INTO promos (code, title, active, payload)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (code) DO UPDATE SET title = EXCLUDED.title, active = EXCLUDED.active, payload = EXCLUDED.payload`,
        [pr.code, pr.title || pr.code, pr.active !== false, JSON.stringify(pr)]
      );
    }
    await pruneMissing(client, 'promos', 'code', (state.promos ?? []).map((x) => x.code));

    // Smart Locations
    for (const loc of state.smartLocations ?? []) {
      await client.query(
        `INSERT INTO smart_locations (id, name, city, state, country, is_popular, active, payload)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
         ON CONFLICT (id) DO UPDATE
           SET name = EXCLUDED.name, city = EXCLUDED.city, state = EXCLUDED.state,
               country = EXCLUDED.country, is_popular = EXCLUDED.is_popular,
               active = EXCLUDED.active, payload = EXCLUDED.payload`,
        [
          loc.id,
          loc.name,
          loc.city,
          loc.state || null,
          loc.country || null,
          Boolean(loc.isPopular),
          loc.active !== false,
          JSON.stringify(loc),
        ]
      );
    }
    await pruneMissing(client, 'smart_locations', 'id', (state.smartLocations ?? []).map((x) => x.id));

    // Audit Logs & OTP Challenges & Sessions & Financial Ledger
    for (const log of state.auditLogs ?? []) {
      await client.query(
        `INSERT INTO audit_logs (id, action, actor_role, actor_email, target_id, payload, created_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz)
         ON CONFLICT (id) DO NOTHING`,
        [
          log.id,
          log.action || 'event',
          log.actorRole || null,
          log.actorEmail || null,
          log.targetId || null,
          JSON.stringify(log),
          isoOrNow(log.createdAt),
        ]
      );
    }

    for (const otp of state.otpChallenges ?? []) {
      if (!otp?.id) continue;
      const expIso =
        typeof otp.expiresAtMs === 'number'
          ? new Date(otp.expiresAtMs).toISOString()
          : isoOrNow(otp.expiresAt);
      await client.query(
        `INSERT INTO otp_challenges (id, target, channel, purpose, attempts, verified, expires_at, payload, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE
           SET attempts = EXCLUDED.attempts, verified = EXCLUDED.verified,
               expires_at = EXCLUDED.expires_at, payload = EXCLUDED.payload, updated_at = NOW()`,
        [
          otp.id,
          otp.target || '',
          otp.channel || 'email',
          otp.purpose || 'register',
          Number(otp.attempts ?? otp.attemptsLeft ?? 0),
          Boolean(otp.verified ?? otp.verifiedAt),
          expIso,
          JSON.stringify(otp),
        ]
      );
    }

    for (const sess of state.sessions ?? []) {
      await client.query(
        `INSERT INTO sessions (token, role, email, user_id, operator_id, agent_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)
         ON CONFLICT (token) DO NOTHING`,
        [
          sess.token,
          sess.role,
          sess.email,
          sess.userId || null,
          sess.operatorId || null,
          sess.agentId || null,
          isoOrNow(sess.createdAt),
        ]
      );
    }

    for (const st of state.settlements ?? []) {
      await client.query(
        `INSERT INTO operator_settlements (id, operator_id, status, net_amount, payload, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz, NOW())
         ON CONFLICT (id) DO UPDATE
           SET status = EXCLUDED.status, net_amount = EXCLUDED.net_amount,
               payload = EXCLUDED.payload, updated_at = NOW()`,
        [
          st.id,
          st.operatorId,
          st.status || 'pending',
          Number(st.amount ?? st.netAmount ?? 0),
          JSON.stringify(st),
          isoOrNow(st.createdAt),
        ]
      );
    }

    for (const entry of state.ledgerEntries ?? []) {
      await client.query(
        `INSERT INTO financial_ledger (id, transaction_id, settlement_id, schedule_id, event_type, booking_id, payment_order_id, operator_id, agent_id, user_id, payment_method, actor, gross_amount, tax_amount, platform_fee, commission_amount, operator_net_amount, refund_amount, currency, status, description, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22::timestamptz)
         ON CONFLICT (id) DO NOTHING`,
        [
          entry.id,
          entry.transactionId || null,
          entry.settlementId || null,
          entry.scheduleId || null,
          entry.eventType,
          entry.bookingId || null,
          entry.paymentOrderId || null,
          entry.operatorId || null,
          entry.agentId || null,
          entry.userId || null,
          entry.paymentMethod || null,
          entry.actor || null,
          Number(entry.grossAmount || 0),
          Number(entry.taxAmount || 0),
          Number(entry.platformFee || 0),
          Number(entry.commissionAmount || 0),
          Number(entry.operatorNetAmount || 0),
          Number(entry.refundAmount || 0),
          entry.currency || 'INR',
          entry.status || 'completed',
          entry.description || '',
          isoOrNow(entry.createdAt),
        ]
      );
    }

    return { saved: true };
      });

      if (result.saved) {
        const sig = `${state.operators?.length ?? 0}:${state.passengers?.length ?? 0}:${
          state.schedules?.length ?? 0
        }:${state.bookings?.length ?? 0}`;
        const sigChanged = sig !== lastBackedUpSignature;
        if (sigChanged || Date.now() - lastAutoBackupAtMs >= 10 * 60_000) {
          createLogicalBackupCheckpoint(sigChanged ? 'entity_growth_checkpoint' : 'periodic_checkpoint', state).catch(
            () => {}
          );
        }
      }
      return result;
    } catch (err) {
      lastErr = err;
      const msg = ((err as Error)?.message || '').toLowerCase();
      if (msg.includes('blocked destructive write')) {
        throw err;
      }
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 200 * attempt));
        continue;
      }
    }
  }
  throw lastErr;
}
