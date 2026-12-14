import crypto from 'crypto';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { v4 as uuidv4 } from 'uuid';
import {
  estimateRouteMetrics,
  resolveCityCanonical,
  searchAllAreas,
  searchCitiesOnly,
} from './cities';
import {
  checkDbReadiness,
  releaseAllScheduleSeatLocks,
  releaseDistributedSeatLocks,
  tryAcquireDistributedQrCheckin,
  tryAcquireDistributedRefundLock,
  tryAcquireDistributedSeatLock,
  tryClaimWebhookIdempotency,
} from './db';
import { logger } from './logger';
import { createLogicalBackupCheckpoint, listLogicalBackups } from './pgEntities';
import {
  DEFAULT_SUPPORTED_ADDONS,
  HOLD_DURATION_MS,
  PAYMENT_SIGNING_SECRET,
  SafarGoStore,
  sanitizeAgent,
  sanitizeOperator,
  store as defaultStore,
} from './store';
import {
  getAuthorizedDocumentDownload,
  getDocumentMeta,
  isObjectStorageConfigured,
  uploadPrivateDocument,
} from './storage';
import { generateOperatorStatementPdf, generateSingleSeatTicketPdf } from './pdfTicket';
import {
  getConfiguredEmailProvider,
  getConfiguredSmsProvider,
  isTwilioSmsEnabled,
  sendOnboardingConfirmationEmail,
  sendOperatorReviewEscalationEmail,
} from './verificationMailer';
import { AuthSession, PaymentMethod, SupportTicket, TimeBucket } from './types';

function paramStr(val: string | string[] | undefined): string {
  return Array.isArray(val) ? val[0] ?? '' : val ?? '';
}

function getBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const parts = header.split(' ');
  return parts.length === 2 && parts[0] === 'Bearer' ? parts[1] : undefined;
}

export function createApp(
  store: SafarGoStore = defaultStore,
  runtimeState?: { isShuttingDown: () => boolean }
) {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true); // Native mobile / curl / same-origin
        if (allowedOrigins.length === 0) {
          if (process.env.NODE_ENV === 'production') {
            logger.warn('cors_allowed_origins_unset', { origin });
          }
          return callback(null, true);
        }
        if (allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        logger.warn('cors_blocked_origin', { origin });
        return callback(new Error(`Origin ${origin} not allowed by CORS policy.`));
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '6mb' }));

  // Request ID + Structured Access & Failure Logger
  app.use((req: Request, res: Response, next: NextFunction) => {
    const reqId =
      (typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id']) ||
      `req-${uuidv4().slice(0, 10)}`;
    (req as any).requestId = reqId;
    res.setHeader('X-Request-Id', reqId);

    const started = Date.now();
    res.on('finish', () => {
      if (req.path === '/health' || req.path === '/api/health') return;
      const ms = Date.now() - started;
      if (res.statusCode >= 500) {
        logger.error('http_request_error', {
          requestId: reqId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: ms,
        });
      } else if (res.statusCode >= 400) {
        logger.warn('http_request_rejected', {
          requestId: reqId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: ms,
        });
      }
    });
    next();
  });

  // Synchronize shared PostgreSQL snapshot across backend replicas when stale
  app.use('/api', async (_req: Request, _res: Response, next: NextFunction) => {
    try {
      await store.syncFromDbIfStale();
    } catch (err) {
      logger.warn('pg_sync_check_failed', { error: (err as Error).message });
    }
    next();
  });

  const enforceLimits =
    process.env.NODE_ENV !== 'test' || process.env.SAFARGO_ENFORCE_RATE_LIMIT === 'true';

  const globalApiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.API_RATE_LIMIT_MAX) || 1000,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => !enforceLimits,
    message: { error: 'Too many API requests from this IP. Please slow down.' },
  });

  const authStrictLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.AUTH_RATE_LIMIT_MAX) || 40,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => !enforceLimits,
    message: { error: 'Too many authentication or OTP attempts. Please try again later.' },
  });

  app.use('/api', globalApiLimiter);
  app.use('/api/auth/otp/send', authStrictLimiter);
  app.use('/api/auth/login', authStrictLimiter);
  app.use('/api/auth/passenger/login', authStrictLimiter);
  app.use('/api/admin/login', authStrictLimiter);
  app.use('/api/operator/login', authStrictLimiter);
  app.use('/api/agent/login', authStrictLimiter);

  function requireSession(
    req: Request,
    res: Response,
    role: AuthSession['role']
  ): AuthSession | null {
    const token = getBearerToken(req);
    const state = store.getSessionState(token);
    if (state.suspended) {
      res.status(403).json({
        code: 'ACCOUNT_SUSPENDED',
        error: state.message,
      });
      return null;
    }
    if (state.rejected) {
      res.status(403).json({
        code: 'ACCOUNT_REJECTED',
        error: state.message,
      });
      return null;
    }
    const session = state.session;
    if (!session || session.role !== role) {
      res.status(401).json({ error: `Authentication required (${role}).` });
      return null;
    }
    return session;
  }

  const healthHandler = (_req: Request, res: Response) => {
    if (runtimeState?.isShuttingDown()) {
      return res.status(503).json({
        ok: false,
        status: 'shutting_down',
        timestamp: new Date().toISOString(),
      });
    }
    store.releaseExpiredHolds();
    res.json({
      ok: true,
      service: 'SafarGo API',
      instanceId: logger.instanceId,
      uptimeSeconds: Math.round(process.uptime()),
      holdDurationSeconds: HOLD_DURATION_MS / 1000,
      smsProvider: getConfiguredSmsProvider(),
      emailProvider: getConfiguredEmailProvider(),
      storageProvider: isObjectStorageConfigured() ? 's3' : 'local',
      syncVersion: store.syncVersion,
      timestamp: new Date().toISOString(),
    });
  };

  const readinessHandler = async (_req: Request, res: Response) => {
    if (runtimeState?.isShuttingDown()) {
      return res.status(503).json({ ready: false, reason: 'shutting_down' });
    }
    const db = await checkDbReadiness();
    if (db.configured && !db.connected) {
      return res.status(503).json({
        ready: false,
        database: db,
        timestamp: new Date().toISOString(),
      });
    }
    return res.json({
      ready: true,
      database: db.configured ? db : { configured: false, mode: 'local_json_fallback' },
      storageProvider: isObjectStorageConfigured() ? 's3' : 'local',
      timestamp: new Date().toISOString(),
    });
  };

  app.get('/health', healthHandler);
  app.get('/api/health', healthHandler);
  app.get('/ready', readinessHandler);
  app.get('/api/ready', readinessHandler);

  app.get('/api/meta', (_req: Request, res: Response) => {
    res.json({
      cities: store.getCities(),
      operators: store.operators
        .filter((o) => o.accountStatus === 'active' && o.verified)
        .map(sanitizeOperator),
      promos: store.promos.filter((p) => p.active),
      rewards: store.rewards,
      cancellationPolicy: {
        customerFreeCancelHours: store.platformConfig.customerFreeCancelHours,
        customerLateCancelFeePct: store.platformConfig.customerLateCancelFeePct,
        customerUrgentCancelHours: store.platformConfig.customerUrgentCancelHours,
        customerUrgentCancelFeePct: store.platformConfig.customerUrgentCancelFeePct,
      },
    });
  });

  async function releaseDistributedBookingSeats(booking: {
    outbound: { scheduleId: string; seats: string[] };
    returnLeg?: { scheduleId: string; seats: string[] };
  }): Promise<void> {
    if (booking.outbound?.scheduleId && booking.outbound?.seats?.length) {
      await releaseDistributedSeatLocks(booking.outbound.scheduleId, booking.outbound.seats);
    }
    if (booking.returnLeg?.scheduleId && booking.returnLeg?.seats?.length) {
      await releaseDistributedSeatLocks(booking.returnLeg.scheduleId, booking.returnLeg.seats);
    }
  }

  // --- CITY-LEVEL AUTOCOMPLETE (CUSTOMER DEFAULT) & DETAILED AREA AUTOCOMPLETE (OPERATOR) ---
  app.get('/api/cities', async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const mode = req.query.mode === 'city' ? 'city' : 'area';
    const country = typeof req.query.country === 'string' ? req.query.country.trim().toLowerCase() : '';
    const byCountry = <T extends { country?: string }>(arr: T[]) =>
      !country || country === 'all'
        ? arr
        : arr.filter((x) => (x.country || 'India').toLowerCase() === country);

    if (mode === 'area') {
      const matches = byCountry(await searchAllAreas(q));
      const dirNames = new Set(matches.map((c) => c.name.toLowerCase()));
      const extraCities = store
        .getCities()
        .filter(
          (name) =>
            !dirNames.has(name.toLowerCase()) &&
            (!q || name.toLowerCase().includes(q.trim().toLowerCase()))
        )
        .map((name) => ({
          name,
          area: name,
          city: name,
          state: '',
          country: 'India',
          lat: 17.385,
          lng: 78.4867,
          defaultTerminal: `${name} Bus Hub`,
        }));
      return res.json({ cities: [...matches, ...byCountry(extraCities)].slice(0, 30) });
    }

    // Customer City Search: strictly city-level "<City> - All Stops" entries only
    const matches = byCountry(await searchCitiesOnly(q));
    const seenCityKeys = new Set(
      matches.map((c) => resolveCityCanonical(c.city || c.name).toLowerCase())
    );
    const qClean = q.trim().toLowerCase();
    const qCanon = resolveCityCanonical(q).toLowerCase();
    const extraCities = store
      .getCities()
      .map((rawName) => resolveCityCanonical(rawName))
      .filter((canonicalCity) => {
        const key = canonicalCity.toLowerCase();
        if (!canonicalCity || seenCityKeys.has(key)) return false;
        if (qClean && !key.includes(qClean) && !(qCanon && key.includes(qCanon))) {
          return false;
        }
        seenCityKeys.add(key);
        return true;
      })
      .map((canonicalCity) => ({
        name: `${canonicalCity} - All Stops`,
        area: 'All Boarding Points',
        city: canonicalCity,
        state: '',
        country: 'India',
        lat: 17.385,
        lng: 78.4867,
        defaultTerminal: `All ${canonicalCity} Stops`,
        isCityLevel: true,
      }));
    res.json({ cities: [...matches, ...byCountry(extraCities)].slice(0, 25) });
  });

  // --- SMART LOCATION & CORRIDOR SUGGESTIONS ---
  app.get('/api/locations/suggestions', (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const city = typeof req.query.city === 'string' ? req.query.city : undefined;
    const country = typeof req.query.country === 'string' ? req.query.country : undefined;
    const role =
      req.query.role === 'pickup' || req.query.role === 'dropping'
        ? req.query.role
        : 'all';
    res.json(store.getSmartLocationSuggestions({ q, city, role, country }));
  });

  app.get('/api/locations/corridor-suggestions', (req: Request, res: Response) => {
    const origin = typeof req.query.origin === 'string' ? req.query.origin : '';
    const destination =
      typeof req.query.destination === 'string' ? req.query.destination : '';
    res.json(store.getCorridorSuggestions(origin, destination));
  });

  app.get('/api/routes/estimate', (req: Request, res: Response) => {
    const origin = typeof req.query.origin === 'string' ? req.query.origin : '';
    const destination =
      typeof req.query.destination === 'string' ? req.query.destination : '';
    if (!origin || !destination) {
      return res.status(400).json({ error: 'origin and destination are required.' });
    }
    const estimate = estimateRouteMetrics({
      origin,
      destination,
      originLat: req.query.originLat ? Number(req.query.originLat) : undefined,
      originLng: req.query.originLng ? Number(req.query.originLng) : undefined,
      destLat: req.query.destLat ? Number(req.query.destLat) : undefined,
      destLng: req.query.destLng ? Number(req.query.destLng) : undefined,
    });
    res.json({ estimate });
  });

  // --- AUTH: PASSENGER, OPERATOR, ADMIN, OTP & PASSWORD RECOVERY ---
  app.get('/api/auth/otp/config', (_req: Request, res: Response) => {
    const smsEnabled = isTwilioSmsEnabled();
    res.json({
      smsOtpEnabled: smsEnabled,
      smsProvider: getConfiguredSmsProvider(),
      emailOtpEnabled: getConfiguredEmailProvider() !== 'sandbox_outbox',
      emailProvider: getConfiguredEmailProvider(),
      defaultChannel: smsEnabled ? 'sms' : 'email',
    });
  });

  app.post('/api/auth/passenger/register', async (req: Request, res: Response) => {
    try {
      const { name, email, phone, password, countryCode, requireOtp, otpChannel } = req.body ?? {};
      const result = await store.registerPassenger({
        name,
        email,
        phone,
        password,
        countryCode,
        requireOtp: Boolean(requireOtp),
        otpChannel: otpChannel === 'email' || otpChannel === 'sms' ? otpChannel : undefined,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/auth/passenger/pending-phone', async (req: Request, res: Response) => {
    try {
      const { email, phone, countryCode } = req.body ?? {};
      if (!email || !phone) {
        return res.status(400).json({ error: 'Email and new phone number are required.' });
      }
      const result = await store.updatePendingPassengerPhone(
        String(email),
        String(phone),
        countryCode ? String(countryCode) : 'IN'
      );
      res.json(result);
    } catch (err) {
      const e = err as Error & { status?: number };
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  app.post('/api/auth/otp/send', async (req: Request, res: Response) => {
    try {
      const { target, channel, purpose, countryCode } = req.body ?? {};
      if (!target || !purpose) {
        return res.status(400).json({ error: 'target and purpose are required.' });
      }
      const result = await store.requestOtp({
        target: String(target),
        channel,
        purpose,
        countryCode: countryCode ? String(countryCode) : undefined,
      });
      res.json(result);
    } catch (err) {
      const e = err as Error & { status?: number };
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  app.post('/api/auth/otp/verify', async (req: Request, res: Response) => {
    try {
      const { target, purpose, code, countryCode } = req.body ?? {};
      if (!target || !purpose || !code) {
        return res.status(400).json({ error: 'target, purpose, and 6-digit code are required.' });
      }
      const result = await store.verifyOtp({
        target: String(target),
        purpose,
        code: String(code),
        countryCode: countryCode ? String(countryCode) : undefined,
      });
      res.json(result);
    } catch (err) {
      const e = err as Error & { status?: number };
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  app.post('/api/auth/email/send', async (req: Request, res: Response) => {
    try {
      const session = store.getSession(getBearerToken(req));
      const rawEmail =
        req.body?.email ||
        (session?.role === 'passenger' ? session.email : '');
      if (!rawEmail) {
        return res.status(400).json({ error: 'Email address is required.' });
      }
      const result = await store.requestOtp({
        target: String(rawEmail),
        channel: 'email',
        purpose: 'verify_email',
      });
      res.json(result);
    } catch (err) {
      const e = err as Error & { status?: number };
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  app.post('/api/auth/email/verify', async (req: Request, res: Response) => {
    try {
      const session = store.getSession(getBearerToken(req));
      const rawEmail =
        req.body?.email ||
        (session?.role === 'passenger' ? session.email : '');
      const code = req.body?.code;
      if (!rawEmail || !code) {
        return res.status(400).json({ error: 'Email and 6-digit code are required.' });
      }
      const result = await store.verifyOtp({
        target: String(rawEmail),
        purpose: 'verify_email',
        code: String(code),
      });
      res.json(result);
    } catch (err) {
      const e = err as Error & { status?: number };
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  app.post('/api/auth/password/forgot', async (req: Request, res: Response) => {
    try {
      const { identifier, rolePreference, countryCode, otpChannel } = req.body ?? {};
      if (!identifier) {
        return res.status(400).json({ error: 'Mobile number or email address is required.' });
      }
      const result = await store.forgotPassword({
        identifier: String(identifier),
        rolePreference,
        countryCode: countryCode ? String(countryCode) : undefined,
        otpChannel: otpChannel === 'email' || otpChannel === 'sms' ? otpChannel : undefined,
      });
      res.json(result);
    } catch (err) {
      const e = err as Error & { status?: number };
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  app.post('/api/auth/password/reset', (req: Request, res: Response) => {
    try {
      const { target, resetToken, newPassword } = req.body ?? {};
      if (!target || !resetToken || !newPassword) {
        return res.status(400).json({ error: 'target, resetToken, and newPassword are required.' });
      }
      const result = store.resetPassword({
        target: String(target),
        resetToken: String(resetToken),
        newPassword: String(newPassword),
      });
      res.json(result);
    } catch (err) {
      const e = err as Error & { status?: number };
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  app.get('/api/auth/me', (req: Request, res: Response) => {
    try {
      const token = getBearerToken(req);
      const state = store.getSessionState(token);
      if (state.suspended) {
        return res.status(403).json({ code: 'ACCOUNT_SUSPENDED', error: state.message });
      }
      if (state.rejected) {
        return res.status(403).json({ code: 'ACCOUNT_REJECTED', error: state.message });
      }
      if (!state.session) {
        return res.status(401).json({ error: 'Invalid or expired session.' });
      }
      res.json(store.getAuthProfile(state.session));
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const { identifier, email, password, requireSmsOtp, requireOtp, otpChannel } = req.body ?? {};
      const loginId = identifier || email;
      if (!loginId || !password) {
        return res.status(400).json({ error: 'Mobile number/email and password are required.' });
      }
      const result = await store.loginUnifiedWithOtp(
        String(loginId),
        String(password),
        Boolean(requireSmsOtp || requireOtp),
        otpChannel === 'email' || otpChannel === 'sms' ? otpChannel : undefined
      );
      res.json(result);
    } catch (err) {
      const e = err as Error & { status?: number; code?: string; phone?: string; email?: string };
      const msg = e.message;
      const code =
        e.status ||
        (msg.includes('pending Admin approval') || msg.includes('suspended') ? 403 : 401);
      res.status(code).json({ error: msg, code: e.code, phone: e.phone, email: e.email });
    }
  });

  app.post('/api/auth/passenger/login', async (req: Request, res: Response) => {
    try {
      const { identifier, email, password, requireSmsOtp, requireOtp, otpChannel } = req.body ?? {};
      const loginId = identifier || email;
      if (!loginId || !password) {
        return res.status(400).json({ error: 'Mobile number/email and password are required.' });
      }
      const result = await store.loginPassengerWithOtp(
        String(loginId),
        String(password),
        Boolean(requireSmsOtp || requireOtp),
        otpChannel === 'email' || otpChannel === 'sms' ? otpChannel : undefined
      );
      res.json(result);
    } catch (err) {
      const e = err as Error & { status?: number; code?: string; phone?: string; email?: string };
      res.status(e.status || 401).json({ error: e.message, code: e.code, phone: e.phone, email: e.email });
    }
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const token = getBearerToken(req);
    if (token) store.revokeSession(token);
    res.json({ ok: true });
  });

  app.post('/api/admin/login', (req: Request, res: Response) => {
    try {
      const { email, password } = req.body ?? {};
      if (!email || !password) {
        return res.status(400).json({ error: 'Admin email and password are required.' });
      }
      const result = store.loginAdmin(String(email), String(password));
      res.json(result);
    } catch (err) {
      res.status(401).json({ error: (err as Error).message });
    }
  });

  // --- PUBLIC PASSENGER SEARCH & SEATS ---
  app.get('/api/schedules', (req: Request, res: Response) => {
    const {
      origin,
      destination,
      pickupPoint,
      dropPoint,
      date,
      minPrice,
      maxPrice,
      minRating,
      minSeats,
      busType,
      stopsCount,
      freeCancellation,
      liveTrackingOnly,
      hasDeals,
      departureBucket,
      arrivalBucket,
      operatorId,
      minAdvanceHours,
      sort,
    } = req.query;

    const results = store.searchSchedules({
      origin: typeof origin === 'string' ? origin : undefined,
      destination: typeof destination === 'string' ? destination : undefined,
      pickupPoint: typeof pickupPoint === 'string' ? pickupPoint : undefined,
      dropPoint: typeof dropPoint === 'string' ? dropPoint : undefined,
      date: typeof date === 'string' ? date : undefined,
      minPrice: minPrice ? Number(minPrice) : undefined,
      maxPrice: maxPrice ? Number(maxPrice) : undefined,
      minRating: minRating ? Number(minRating) : undefined,
      minSeats: minSeats ? Number(minSeats) : undefined,
      busType: typeof busType === 'string' ? busType : undefined,
      stopsCount: typeof stopsCount === 'string' ? stopsCount : undefined,
      freeCancellation: freeCancellation === 'true',
      liveTrackingOnly: liveTrackingOnly === 'true',
      hasDeals: hasDeals === 'true',
      minAdvanceHours: minAdvanceHours ? Number(minAdvanceHours) : undefined,
      departureBucket:
        typeof departureBucket === 'string'
          ? (departureBucket as TimeBucket)
          : undefined,
      arrivalBucket:
        typeof arrivalBucket === 'string'
          ? (arrivalBucket as TimeBucket)
          : undefined,
      operatorId: typeof operatorId === 'string' ? operatorId : undefined,
      sort:
        typeof sort === 'string'
          ? (sort as
              | 'recommended'
              | 'price_asc'
              | 'price_desc'
              | 'departure_asc'
              | 'arrival_asc'
              | 'duration_asc'
              | 'rating_desc'
              | 'seats_desc')
          : undefined,
    });

    res.json({
      syncVersion: store.syncVersion,
      count: results.length,
      schedules: results,
    });
  });

  app.get('/api/schedules/:id/seats', (req: Request, res: Response) => {
    try {
      const scheduleId = paramStr(req.params.id);
      const schedule = store.schedules.find((s) => s.id === scheduleId);
      if (!schedule) return res.status(404).json({ error: 'Schedule not found' });
      const seats = store.getSeatLayout(scheduleId);
      const interior = store.getScheduleInteriorMeta(scheduleId);
      const pointDetails = store.buildSchedulePointDetails(schedule);
      const linkedBus = schedule.busId
        ? store.buses.find((b) => b.id === schedule.busId)
        : store.buses.find(
            (b) =>
              b.operatorId === schedule.operatorId &&
              b.registrationNumber.toLowerCase() === schedule.busNumber.toLowerCase()
          );
      const operator = sanitizeOperator(
        store.operators.find((o) => o.id === schedule.operatorId)!
      );
      res.json({
        schedule: {
          ...schedule,
          busImages: linkedBus?.images ?? [],
          boardingPointDetails: pointDetails.boardingPointDetails,
          droppingPointDetails: pointDetails.droppingPointDetails,
          supportedAddOns: schedule.supportedAddOns ?? DEFAULT_SUPPORTED_ADDONS,
          freeCancellation: schedule.freeCancellation ?? true,
          instantConfirmation: schedule.instantConfirmation ?? true,
          liveTrackingEnabled:
            schedule.liveTrackingEnabled ??
            schedule.amenities.some((a) => a.toLowerCase().includes('gps')),
        },
        operator,
        availableCount: store.getAvailableSeatCount(schedule.id),
        syncVersion: store.syncVersion,
        seats,
        ...interior,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/holds', async (req: Request, res: Response) => {
    try {
      const { sessionId, scheduleId, outboundSeats, returnScheduleId, returnSeats } =
        req.body ?? {};
      if (!sessionId || !scheduleId || !Array.isArray(outboundSeats)) {
        return res
          .status(400)
          .json({ error: 'sessionId, scheduleId, and outboundSeats are required.' });
      }
      const expiresIso = new Date(Date.now() + HOLD_DURATION_MS).toISOString();
      const outLock = await tryAcquireDistributedSeatLock({
        scheduleId: String(scheduleId),
        seats: outboundSeats.map(String),
        lockType: 'hold',
        holdId: `hold_pre_${sessionId}`,
        sessionId: String(sessionId),
        expiresAtIso: expiresIso,
      });
      if (!outLock.ok) {
        return res.status(409).json({
          error: `Seat ${outLock.conflictSeat} is already held or booked.`,
        });
      }
      if (returnScheduleId && Array.isArray(returnSeats) && returnSeats.length > 0) {
        const retLock = await tryAcquireDistributedSeatLock({
          scheduleId: String(returnScheduleId),
          seats: returnSeats.map(String),
          lockType: 'hold',
          holdId: `hold_pre_${sessionId}`,
          sessionId: String(sessionId),
          expiresAtIso: expiresIso,
        });
        if (!retLock.ok) {
          await releaseDistributedSeatLocks(
            String(scheduleId),
            outboundSeats.map(String),
            String(sessionId)
          );
          return res.status(409).json({
            error: `Return seat ${retLock.conflictSeat} is already held or booked.`,
          });
        }
      }
      const hold = store.createSeatHold({
        sessionId,
        scheduleId,
        outboundSeats,
        returnScheduleId,
        returnSeats,
      });
      logger.info('seat_hold_created', {
        holdId: hold.id,
        scheduleId,
        seats: outboundSeats,
      });
      res.status(201).json({ hold, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(409).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/holds/:id', async (req: Request, res: Response) => {
    try {
      const hold = store.releaseHold(paramStr(req.params.id));
      await releaseDistributedSeatLocks(hold.scheduleId, hold.outboundSeats, hold.sessionId);
      if (hold.returnScheduleId && hold.returnSeats?.length) {
        await releaseDistributedSeatLocks(
          hold.returnScheduleId,
          hold.returnSeats,
          hold.sessionId
        );
      }
      res.json({ hold, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  // --- COUPON VALIDATION, PAYMENT ORDERS & CUSTOMER PROFILE ---
  app.post('/api/coupons/validate', (req: Request, res: Response) => {
    try {
      const token = getBearerToken(req);
      const session = store.getSession(token);
      const { code, subtotal } = req.body ?? {};
      const result = store.validateCoupon(
        String(code || ''),
        Number(subtotal || 0),
        session?.role === 'passenger' ? session.userId : undefined
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/payments/orders', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    try {
      const passenger = store.getPassengerById(session.userId);
      if (!passenger) return res.status(404).json({ error: 'Passenger not found' });

      const body = req.body ?? {};
      if (
        !body.sessionId ||
        !body.scheduleId ||
        !Array.isArray(body.outboundSeats) ||
        !body.outboundSeats.length
      ) {
        return res.status(400).json({ error: 'Missing seat selection fields.' });
      }

      const order = store.createPaymentOrder({
        userId: session.userId,
        idempotencyKey: body.idempotencyKey,
        holdId: body.holdId,
        sessionId: body.sessionId,
        scheduleId: body.scheduleId,
        outboundSeats: body.outboundSeats,
        returnScheduleId: body.returnScheduleId,
        returnSeats: body.returnSeats,
        boardingPoint: body.boardingPoint,
        droppingPoint: body.droppingPoint,
        returnBoardingPoint: body.returnBoardingPoint,
        returnDroppingPoint: body.returnDroppingPoint,
        seatPassengers: Array.isArray(body.seatPassengers) ? body.seatPassengers : undefined,
        selectedAddOnIds: Array.isArray(body.selectedAddOnIds)
          ? body.selectedAddOnIds
          : undefined,
        passengerName: String(body.passengerName ?? ''),
        passengerEmail: String(body.passengerEmail ?? ''),
        passengerPhone: String(body.passengerPhone ?? ''),
        nationality: body.nationality,
        idType: body.idType,
        idNumber: body.idNumber,
        specialInstructions: body.specialInstructions,
        paymentMethod: (body.paymentMethod as PaymentMethod) || 'upi',
        promoCode: body.promoCode,
        redeemPoints: body.redeemPoints ? Number(body.redeemPoints) : 0,
      });

      res.status(201).json({ order, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(409).json({ error: (err as Error).message });
    }
  });

  app.get('/api/payments/orders/:id', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    try {
      const order = store.getPaymentOrder(paramStr(req.params.id), session.userId);
      const booking = order.bookingId
        ? store.bookings.find((b) => b.id === order.bookingId) ?? null
        : null;
      res.json({ order, booking });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.post('/api/payments/verify', async (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    try {
      const { orderId, signature, outcome, failureReason } = req.body ?? {};
      if (!orderId || !signature) {
        return res.status(400).json({ error: 'orderId and signature are required.' });
      }
      const existingOrder = store.getPaymentOrder(String(orderId), session.userId);
      if ((outcome || 'succeeded') === 'succeeded') {
        const lock = await tryAcquireDistributedSeatLock({
          scheduleId: existingOrder.scheduleId,
          seats: existingOrder.outboundSeats,
          lockType: 'booked',
          holdId: existingOrder.holdId || existingOrder.orderId,
          sessionId: existingOrder.sessionId,
          expiresAtIso: new Date(Date.now() + 365 * 24 * 3600_000).toISOString(),
        });
        if (!lock.ok && existingOrder.status !== 'succeeded') {
          return res.status(409).json({
            error: `Seat ${lock.conflictSeat} is no longer available.`,
          });
        }
        if (existingOrder.returnScheduleId && existingOrder.returnSeats?.length) {
          const retLock = await tryAcquireDistributedSeatLock({
            scheduleId: existingOrder.returnScheduleId,
            seats: existingOrder.returnSeats,
            lockType: 'booked',
            holdId: existingOrder.holdId || existingOrder.orderId,
            sessionId: existingOrder.sessionId,
            expiresAtIso: new Date(Date.now() + 365 * 24 * 3600_000).toISOString(),
          });
          if (!retLock.ok && existingOrder.status !== 'succeeded') {
            return res.status(409).json({
              error: `Return seat ${retLock.conflictSeat} is no longer available.`,
            });
          }
        }
      }
      const result = store.verifyPaymentOrder({
        orderId: String(orderId),
        signature: String(signature),
        userId: session.userId,
        outcome,
        failureReason: failureReason ? String(failureReason) : undefined,
      });
      logger.info('payment_verified', {
        orderId,
        outcome: outcome || 'succeeded',
        bookingId: result.booking?.id,
        duplicateCallback: result.duplicateCallback,
      });
      res.json({ ...result, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Payment Gateway Webhook with HMAC signature verification + idempotency guard
  app.post('/api/payments/webhook', async (req: Request, res: Response) => {
    try {
      const sigHeader = String(req.headers['x-safargo-signature'] || '').trim();
      const { orderId, eventId, outcome, failureReason } = req.body ?? {};
      if (!orderId || !sigHeader) {
        return res.status(400).json({ error: 'Missing orderId or X-SafarGo-Signature header.' });
      }
      const expected = crypto
        .createHmac('sha256', PAYMENT_SIGNING_SECRET)
        .update(`${orderId}:${outcome || 'succeeded'}:${eventId || ''}`)
        .digest('hex');
      const sigBuf = Buffer.from(sigHeader, 'utf8');
      const expBuf = Buffer.from(expected, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        logger.warn('payment_webhook_invalid_signature', { orderId, eventId });
        return res.status(401).json({ error: 'Invalid webhook signature.' });
      }
      const idemKey = String(eventId || `wh_${orderId}_${outcome || 'succeeded'}`);
      const claimed = await tryClaimWebhookIdempotency(
        idemKey,
        String(orderId),
        String(outcome || 'succeeded')
      );
      if (!claimed) {
        return res.json({ ok: true, duplicateWebhook: true });
      }
      const order = store.getPaymentOrder(String(orderId));
      const result = store.verifyPaymentOrder({
        orderId: order.orderId,
        signature: order.signature,
        userId: order.userId,
        outcome: outcome === 'failed' || outcome === 'pending' ? outcome : 'succeeded',
        failureReason: failureReason ? String(failureReason) : undefined,
      });
      logger.info('payment_webhook_processed', {
        orderId,
        eventId: idemKey,
        outcome: outcome || 'succeeded',
        bookingId: result.booking?.id,
      });
      res.json({ ok: true, ...result, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/profile', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    const passenger = store.getPassengerById(session.userId);
    if (!passenger) return res.status(404).json({ error: 'Passenger not found' });
    res.json({ profile: store.toLoyaltyAccount(passenger) });
  });

  app.put('/api/profile', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    try {
      const profile = store.updatePassengerProfile(session.userId, req.body ?? {});
      res.json({ profile, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- AUTHENTICATED PASSENGER BOOKINGS, LOYALTY, NOTIFICATIONS, SUPPORT ---
  app.get('/api/bookings', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    store.releaseExpiredHolds();
    store.autoCompleteElapsedTrips();
    const myBookings = store.bookings
      .filter((b) => b.userId === session.userId)
      .map((b) => store.enrichBookingForClient(b));
    const myReviews = store.reviews.filter((r) => r.userId === session.userId);
    res.json({
      syncVersion: store.syncVersion,
      bookings: myBookings,
      reviews: myReviews,
    });
  });

  const handleSingleSeatTicketPdf = async (
    req: Request,
    res: Response,
    explicitTicketId?: string
  ) => {
    const rawToken =
      getBearerToken(req) ||
      (typeof req.query.token === 'string' ? req.query.token : undefined);
    const state = store.getSessionState(rawToken);
    if (state.suspended) {
      return res.status(403).json({ code: 'ACCOUNT_SUSPENDED', error: state.message });
    }
    const session = state.session;
    if (!session) {
      return res.status(401).json({ error: 'Authentication required to download ticket PDF.' });
    }
    const bookingId = paramStr(req.params.id);
    const booking = store.bookings.find((b) => b.id === bookingId || b.pnr === bookingId);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });

    const allowed =
      session.role === 'admin' ||
      (session.role === 'passenger' && booking.userId === session.userId) ||
      (session.role === 'agent' && booking.agentId === session.agentId) ||
      (session.role === 'operator' &&
        (booking.outbound.operatorId === session.operatorId ||
          booking.returnLeg?.operatorId === session.operatorId));
    if (!allowed) {
      return res.status(403).json({ error: 'You are not authorized to download this ticket.' });
    }

    try {
      const prepared = store.ensureBookingQrTickets(booking);
      const qTicketId =
        explicitTicketId ||
        (typeof req.query.ticketId === 'string' ? req.query.ticketId : undefined);
      const qSeat = typeof req.query.seat === 'string' ? req.query.seat : undefined;
      const qLeg =
        req.query.leg === 'outbound' || req.query.leg === 'return'
          ? req.query.leg
          : undefined;

      const { buffer, filename } = await generateSingleSeatTicketPdf(prepared, {
        ticketId: qTicketId,
        seat: qSeat,
        leg: qLeg,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', String(buffer.length));
      res.send(buffer);
    } catch (err) {
      const msg = (err as Error).message || 'Failed to generate PDF ticket.';
      const status = msg.includes('Specify ticketId') || msg.includes('specify ticketId') || msg.includes('not found') ? 400 : 500;
      res.status(status).json({ error: msg });
    }
  };

  app.get('/api/bookings/:id/ticket.pdf', (req: Request, res: Response) =>
    handleSingleSeatTicketPdf(req, res)
  );

  app.get('/api/bookings/:id/tickets/:ticketId/ticket.pdf', (req: Request, res: Response) =>
    handleSingleSeatTicketPdf(req, res, paramStr(req.params.ticketId))
  );

  app.post('/api/bookings', async (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    try {
      const passenger = store.getPassengerById(session.userId);
      if (!passenger) return res.status(404).json({ error: 'Passenger not found' });

      const {
        holdId,
        sessionId,
        scheduleId,
        outboundSeats,
        returnScheduleId,
        returnSeats,
        passengerName,
        passengerEmail,
        passengerPhone,
        boardingPoint,
        droppingPoint,
        seatPassengers,
        paymentMethod,
        promoCode,
        redeemPoints,
      } = req.body ?? {};

      if (!sessionId || !scheduleId || !Array.isArray(outboundSeats) || !outboundSeats.length) {
        return res.status(400).json({ error: 'Missing seat selection fields.' });
      }

      const lock = await tryAcquireDistributedSeatLock({
        scheduleId: String(scheduleId),
        seats: outboundSeats.map(String),
        lockType: 'booked',
        holdId: holdId ? String(holdId) : `bk_${sessionId}`,
        sessionId: String(sessionId),
        expiresAtIso: new Date(Date.now() + 365 * 24 * 3600_000).toISOString(),
      });
      if (!lock.ok) {
        return res.status(409).json({
          error: `Seat ${lock.conflictSeat} is already booked on another instance.`,
        });
      }
      if (returnScheduleId && Array.isArray(returnSeats) && returnSeats.length > 0) {
        const retLock = await tryAcquireDistributedSeatLock({
          scheduleId: String(returnScheduleId),
          seats: returnSeats.map(String),
          lockType: 'booked',
          holdId: holdId ? String(holdId) : `bk_${sessionId}`,
          sessionId: String(sessionId),
          expiresAtIso: new Date(Date.now() + 365 * 24 * 3600_000).toISOString(),
        });
        if (!retLock.ok) {
          await releaseDistributedSeatLocks(String(scheduleId), outboundSeats.map(String), String(sessionId));
          return res.status(409).json({
            error: `Return seat ${retLock.conflictSeat} is already booked on another instance.`,
          });
        }
      }

      const booking = store.createBooking({
        userId: session.userId,
        holdId,
        sessionId,
        scheduleId,
        outboundSeats,
        returnScheduleId,
        returnSeats,
        passengerName: passengerName || passenger.name,
        passengerEmail: passengerEmail || passenger.email,
        passengerPhone: passengerPhone || passenger.phone,
        boardingPoint,
        droppingPoint,
        seatPassengers: Array.isArray(seatPassengers) ? seatPassengers : undefined,
        paymentMethod: (paymentMethod as PaymentMethod) || 'upi',
        promoCode,
        redeemPoints: redeemPoints ? Number(redeemPoints) : 0,
      });

      logger.info('booking_created', {
        bookingId: booking.id,
        pnr: booking.pnr,
        scheduleId,
        totalPaid: booking.totalPaid,
      });

      res.status(201).json({
        booking,
        loyalty: store.toLoyaltyAccount(passenger),
        syncVersion: store.syncVersion,
      });
    } catch (err) {
      res.status(409).json({ error: (err as Error).message });
    }
  });

  app.get('/api/bookings/:id/cancellation-preview', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    try {
      const bookingId = paramStr(req.params.id);
      const bk = store.bookings.find((b) => b.id === bookingId);
      if (!bk || bk.userId !== session.userId) {
        return res.status(404).json({ error: 'Booking not found.' });
      }
      const preferredDate =
        typeof req.query.preferredDate === 'string' ? req.query.preferredDate : undefined;
      const preview = store.getBookingCancellationPreview(bookingId, preferredDate);
      res.json(preview);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/bookings/:id/cancel', async (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    try {
      const { reason, category, preferredDate } = req.body ?? {};
      if (!reason || !String(reason).trim()) {
        return res.status(400).json({ error: 'Please tell us your reason for cancellation.' });
      }
      const bookingId = paramStr(req.params.id);
      const booking = store.cancelBooking(bookingId, String(reason), session.userId, {
        category: category ? String(category) : undefined,
        preferredDate: preferredDate ? String(preferredDate) : undefined,
        cancelledBy: 'customer',
      });
      await releaseDistributedBookingSeats(booking);
      const alternatives = store.findAlternativeSchedules(
        booking.outbound.scheduleId,
        preferredDate ? String(preferredDate) : undefined
      );
      const passenger = store.getPassengerById(session.userId)!;
      res.json({
        booking,
        alternatives,
        loyalty: store.toLoyaltyAccount(passenger),
        syncVersion: store.syncVersion,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  async function handleOperatorQrVerify(req: Request, res: Response) {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const {
        qrPayload,
        expectedScheduleId,
        staffName,
        enforceJourneyDate,
        preview,
        checkInLocation,
      } = req.body ?? {};
      if (!qrPayload) return res.status(400).json({ error: 'qrPayload is required.' });
      const result = store.verifyQrAndCheckIn(
        typeof qrPayload === 'string' ? qrPayload : JSON.stringify(qrPayload),
        session.operatorId,
        {
          expectedScheduleId: expectedScheduleId ? String(expectedScheduleId) : undefined,
          staffName: staffName ? String(staffName) : undefined,
          enforceJourneyDate: Boolean(enforceJourneyDate),
          previewOnly: Boolean(preview),
          checkInLocation: checkInLocation ? String(checkInLocation) : undefined,
        }
      );
      if (!preview && result.ticketId) {
        const lockScheduleId = expectedScheduleId ? String(expectedScheduleId) : 'trip';
        const claimed = await tryAcquireDistributedQrCheckin({
          ticketId: result.ticketId,
          bookingId: result.bookingId,
          scheduleId: lockScheduleId,
          seatNo: result.seat || result.seats.join(','),
          operatorId: session.operatorId,
          staff: staffName ? String(staffName) : 'Bus Captain',
          location: result.checkInLocation || result.boardingPoint || 'Bus Boarding',
        });
        if (!claimed) {
          return res.status(409).json({
            error: `Already Onboarded! Ticket ${result.ticketId} was checked in by another session.`,
          });
        }
        logger.info('qr_boarding_completed', {
          ticketId: result.ticketId,
          bookingId: result.bookingId,
          scheduleId: lockScheduleId,
        });
      }
      let emailDelivery: {
        sent: boolean;
        provider: string;
        message: string;
        error?: string;
      } = {
        sent: false,
        provider: 'none',
        message: 'You have successfully onboarded your SafarGo bus.',
      };
      if (!preview && result.passengerEmail) {
        try {
          const mailRes = await sendOnboardingConfirmationEmail({
            to: result.passengerEmail,
            passengerName: result.passengerName,
            bookingId: result.bookingId,
            pnr: result.pnr,
            seat: result.seat || result.seats.join(', '),
            operatorName: result.operatorName,
            busNumber: result.busNumber || 'SafarGo Coach',
            route: result.route,
            boardingPoint: result.boardingPoint || 'Terminal',
            checkedInAt: result.checkedInAt || new Date().toISOString(),
            checkInLocation: result.checkInLocation,
            writeSandbox: store.isPersistenceEnabled,
          });
          emailDelivery = {
            sent: mailRes.sent,
            provider: mailRes.provider,
            message: mailRes.message,
          };
          store.recordTicketOnboardingEmailStatus(result.ticketId, mailRes.sent);
        } catch (emailErr) {
          const errMsg = (emailErr as Error).message || 'Email delivery failed';
          emailDelivery = {
            sent: false,
            provider: 'error',
            message: 'You have successfully onboarded your SafarGo bus.',
            error: errMsg,
          };
          store.recordTicketOnboardingEmailStatus(result.ticketId, false, errMsg);
        }
      }
      res.json({
        ...result,
        emailNotificationSent: emailDelivery.sent,
        emailProvider: emailDelivery.provider,
        emailError: emailDelivery.error,
        onboardingMessage: !preview
          ? 'You have successfully onboarded your SafarGo bus.'
          : undefined,
        syncVersion: store.syncVersion,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  }

  app.post('/api/bookings/verify-qr', handleOperatorQrVerify);

  app.get('/api/loyalty', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    const passenger = store.getPassengerById(session.userId);
    if (!passenger) return res.status(404).json({ error: 'Passenger not found' });
    res.json({
      loyalty: store.toLoyaltyAccount(passenger),
      rewards: store.rewards,
      promos: store.promos,
    });
  });

  app.post('/api/loyalty/claim', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    try {
      const { rewardId } = req.body ?? {};
      if (!rewardId) return res.status(400).json({ error: 'rewardId is required' });
      const result = store.claimReward(session.userId, rewardId);
      res.json({ ...result, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/reviews', (req: Request, res: Response) => {
    const operatorId =
      typeof req.query.operatorId === 'string' ? req.query.operatorId : undefined;
    const reviews = operatorId
      ? store.reviews.filter((r) => r.operatorId === operatorId)
      : store.reviews;
    res.json({
      reviews,
      operators: store.operators
        .filter((o) => o.accountStatus === 'active')
        .map(sanitizeOperator),
    });
  });

  app.post('/api/reviews', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    try {
      const passenger = store.getPassengerById(session.userId);
      const { operatorId, bookingId, scheduleId, passengerName, rating, comment, categories } = req.body ?? {};
      if (!operatorId || !rating) {
        return res
          .status(400)
          .json({ error: 'operatorId and rating are required.' });
      }
      const review = store.addReview({
        userId: session.userId,
        operatorId,
        bookingId,
        scheduleId,
        passengerName: passengerName || passenger?.name || 'Passenger',
        rating: Number(rating),
        comment: comment ? String(comment) : '',
        categories,
      });
      res.status(201).json({
        review,
        operators: store.operators.map(sanitizeOperator),
        syncVersion: store.syncVersion,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/notifications', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    const items = store.notifications.filter((n) => n.userId === session.userId);
    res.json({
      notifications: items,
      unreadCount: items.filter((n) => !n.read).length,
    });
  });

  app.post('/api/notifications/:id/read', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    const notif = store.notifications.find(
      (n) => n.id === paramStr(req.params.id) && n.userId === session.userId
    );
    if (notif) {
      notif.read = true;
      store.persist();
    }
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    store.notifications
      .filter((n) => n.userId === session.userId)
      .forEach((n) => {
        n.read = true;
      });
    res.json({ ok: true });
  });

  app.get('/api/support/tickets', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    res.json({ tickets: store.tickets.filter((t) => t.userId === session.userId) });
  });

  app.post('/api/support/tickets', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    try {
      const { bookingId, subject, category, message } = req.body ?? {};
      if (!subject || !message) {
        return res.status(400).json({ error: 'subject and message are required.' });
      }
      const ticket = store.createSupportTicket({
        userId: session.userId,
        bookingId,
        subject,
        category: (category as SupportTicket['category']) || 'booking',
        message,
      });
      res.status(201).json({ ticket, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/notifications/abandoned-search', (req: Request, res: Response) => {
    const token = getBearerToken(req);
    const session = store.getSession(token);
    const { origin, destination, date, searchId } = req.body ?? {};
    if (!destination) {
      return res.status(400).json({ error: 'destination is required.' });
    }
    const result = store.recordAbandonedSearchAndNotify({
      userId: session?.role === 'passenger' ? session.userId : undefined,
      origin: origin ? String(origin) : undefined,
      destination: String(destination),
      date: date ? String(date) : undefined,
      searchId: searchId ? String(searchId) : undefined,
    });
    res.json({ ...result, syncVersion: store.syncVersion });
  });

  app.get('/api/sync', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'passenger');
    if (!session || !session.userId) return;
    store.releaseExpiredHolds();
    store.autoCompleteElapsedTrips();
    const slaEscalated = store.escalateUnrespondedReviews(
      Math.max(1, Number(process.env.REVIEW_ESCALATION_SLA_MINUTES) || 15)
    );
    if (slaEscalated.length > 0) {
      void store.dispatchReviewEscalationEmails(slaEscalated);
    }
    store.checkAndSendAccountAnniversaries(session.userId);
    const passenger = store.getPassengerById(session.userId);
    if (!passenger) return res.status(404).json({ error: 'Passenger not found' });

    const sessionId =
      typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined;
    const activeHold = sessionId
      ? store.holds.find((h) => h.sessionId === sessionId && h.status === 'active')
      : undefined;
    const myNotifications = store.notifications.filter(
      (n) => n.userId === session.userId
    );
    const myBookings = store.bookings
      .filter((b) => b.userId === session.userId)
      .map((b) => store.enrichBookingForClient(b));

    res.json({
      syncVersion: store.syncVersion,
      activeHold: activeHold ?? null,
      bookings: myBookings,
      loyalty: store.toLoyaltyAccount(passenger),
      notifications: myNotifications,
      unreadCount: myNotifications.filter((n) => !n.read).length,
    });
  });

  // --- LIVE BUS TRACKING & REAL DEVICE GPS ---
  app.get('/api/tracking', (_req: Request, res: Response) => {
    res.json({ buses: store.getAllLiveBuses(), serverTimeMs: Date.now() });
  });

  app.get('/api/tracking/:scheduleId', (req: Request, res: Response) => {
    try {
      const telemetry = store.getBusTelemetry(paramStr(req.params.scheduleId));
      res.json({ telemetry, serverTimeMs: Date.now() });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.post('/api/tracking/:scheduleId/gps', (req: Request, res: Response) => {
    try {
      const { lat, lng, speedKmh, headingDeg, accuracyMeters } = req.body ?? {};
      if (lat === undefined || lng === undefined) {
        return res.status(400).json({ error: 'lat and lng are required.' });
      }
      const telemetry = store.updateBusGps(
        paramStr(req.params.scheduleId),
        Number(lat),
        Number(lng),
        speedKmh !== undefined ? Number(speedKmh) : 0,
        headingDeg !== undefined ? Number(headingDeg) : undefined,
        accuracyMeters !== undefined ? Number(accuracyMeters) : undefined
      );
      res.json({ telemetry });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/tracking/:scheduleId/gps', (req: Request, res: Response) => {
    try {
      const telemetry = store.clearBusGps(paramStr(req.params.scheduleId));
      res.json({ telemetry });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- BUS OPERATOR PORTAL APIs (STRICTLY SINGLE-ACCOUNT ISOLATED) ---
  app.post('/api/operator/register', (req: Request, res: Response) => {
    try {
      const {
        name,
        code,
        fleetType,
        contactEmail,
        loginEmail,
        password,
        phone,
        countryCode,
        requireSmsOtp,
        smsVerificationToken,
        requireEmailOtp,
        emailVerificationToken,
        hqCity,
        taxId,
        fleetSize,
        amenities,
        licenseNumber,
        logoColor,
        currency,
      } = req.body ?? {};
      if (!name || !code || !fleetType || !contactEmail || !licenseNumber || !password) {
        return res.status(400).json({
          error: 'Company name, code, fleet type, email, license #, and password are required.',
        });
      }
      const result = store.registerOperator({
        name,
        code,
        fleetType,
        contactEmail,
        loginEmail,
        password,
        phone,
        countryCode,
        requireSmsOtp: Boolean(requireSmsOtp),
        smsVerificationToken,
        requireEmailOtp: Boolean(requireEmailOtp),
        emailVerificationToken,
        hqCity,
        taxId,
        fleetSize: fleetSize ? Number(fleetSize) : undefined,
        amenities: Array.isArray(amenities) ? amenities : undefined,
        licenseNumber,
        logoColor,
        currency,
      });
      res.status(201).json({ ...result, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/operator/login', async (req: Request, res: Response) => {
    try {
      const { email, identifier, password, requireApproved, requireSmsOtp, requireOtp, otpChannel } =
        req.body ?? {};
      const loginId = identifier || email;
      if (!loginId || !password) {
        return res.status(400).json({ error: 'Operator email/code and password are required.' });
      }
      const result = await store.loginOperatorWithOtp(String(loginId), String(password), {
        requireApproved: Boolean(requireApproved),
        requireSmsOtp: Boolean(requireSmsOtp || requireOtp),
        otpChannel: otpChannel === 'email' || otpChannel === 'sms' ? otpChannel : undefined,
      });
      res.json(result);
    } catch (err) {
      const msg = (err as Error).message;
      const code = msg.includes('pending Admin approval') || msg.includes('suspended') ? 403 : 401;
      res.status(code).json({ error: msg });
    }
  });

  // Single-operator dashboard data (isolated strictly to session.operatorId)
  app.get('/api/operator/me', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    const op = store.operators.find((o) => o.id === session.operatorId);
    if (!op) return res.status(404).json({ error: 'Operator account not found' });

    store.autoCompleteElapsedTrips();
    const opEscalated = store.escalateUnrespondedReviews(
      Math.max(1, Number(process.env.REVIEW_ESCALATION_SLA_MINUTES) || 15)
    );
    if (opEscalated.length > 0) {
      void store.dispatchReviewEscalationEmails(opEscalated);
    }
    const myRoutes = store.approvedRoutes.filter((r) => r.operatorId === op.id);
    const myRegisteredBuses = store.buses.filter((b) => b.operatorId === op.id);
    const mySeatTemplates = store.seatTemplates.filter((t) => t.operatorId === op.id);
    const mySchedules = store.schedules
      .filter((s) => s.operatorId === op.id)
      .map((s) => ({
        ...s,
        lifecycleState: store.computeTripLifecycleState(s),
        availableSeats: store.getAvailableSeatCount(s.id),
        passengerBookedSeats: store.bookedSeatsMap[s.id] ?? [],
        blockedSeats: s.blockedSeats ?? [],
      }));
    const myBookings = store.bookings
      .filter((b) => b.outbound.operatorId === op.id || b.returnLeg?.operatorId === op.id)
      .map((b) => store.ensureBookingQrTickets(b));
    const mySettlements = store.getOperatorSettlements(op.id);
    const myBuses = mySchedules.map((s) => store.getBusTelemetry(s.id));
    const myReviews = store.reviews.filter((r) => r.operatorId === op.id);
    const myAlerts = store.operatorAlerts.filter((a) => a.operatorId === op.id);
    const myLiabilities = store.operatorLiabilities.filter((l) => l.operatorId === op.id);
    const financialOverview = store.getOperatorFinancialOverview(op.id);
    const paymentHistory = store.getOperatorPaymentHistory(op.id);
    const tripHistory = store.getOperatorTripHistory(op.id);

    const liveTrips = store.getLiveTripsMonitor(op.id);

    res.json({
      operator: sanitizeOperator(op),
      routes: myRoutes,
      registeredBuses: myRegisteredBuses,
      seatTemplates: mySeatTemplates,
      schedules: mySchedules,
      liveTrips,
      bookings: myBookings,
      settlement: mySettlements[0] ?? null,
      financialOverview,
      paymentHistory,
      tripHistory,
      buses: myBuses,
      reviews: myReviews,
      alerts: myAlerts,
      liabilities: myLiabilities,
      unrespondedAttentionCount: myReviews.filter(
        (r) => r.requiresAttention && !r.operatorResponse
      ).length,
      platformPolicy: {
        commissionRatePct: store.platformConfig.commissionRatePct,
        operatorCutoffHours: store.platformConfig.operatorCutoffHours,
        operatorCancelRuleMode: store.platformConfig.operatorCancelRuleMode,
      },
    });
  });

  app.get('/api/operator/financials/summary', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      res.json(store.getOperatorFinancialOverview(session.operatorId));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/operator/financials/payments', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const rows = store.getOperatorPaymentHistory(session.operatorId, {
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        scheduleId: typeof req.query.scheduleId === 'string' ? req.query.scheduleId : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
      });
      res.json({ payments: rows });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/operator/financials/statement.csv', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const op = store.operators.find((o) => o.id === session.operatorId);
      const rows = store.getOperatorPaymentHistory(session.operatorId, {
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        scheduleId: typeof req.query.scheduleId === 'string' ? req.query.scheduleId : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
      });
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = [
        'DateTime',
        'TransactionID',
        'SettlementID',
        'Type',
        'Trip',
        'BookingPNR',
        'GrossAmount',
        'Commission',
        'Refund',
        'NetOperatorEarnings',
        'AmountPaid',
        'PaymentMethod',
        'Reference',
        'Status',
        'RemainingBalanceAfter',
        'Description',
      ].join(',');
      const lines = rows.map((r) =>
        [
          esc(r.dateTime),
          esc(r.transactionId),
          esc(r.settlementId || ''),
          esc(r.eventType),
          esc(r.tripLabel),
          esc(r.pnr || ''),
          r.grossAmount,
          r.commissionAmount,
          r.refundAmount,
          r.netOperatorAmount,
          r.amountPaid,
          esc(r.paymentMethod || ''),
          esc(r.paymentReference || ''),
          esc(r.status),
          r.remainingBalanceAfter,
          esc(r.description),
        ].join(',')
      );
      const csv = [header, ...lines].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="SafarGo-Statement-${op?.code || 'OP'}.csv"`
      );
      res.send(csv);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/operator/financials/statement.pdf', async (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const op = store.operators.find((o) => o.id === session.operatorId);
      if (!op) return res.status(404).json({ error: 'Operator not found' });
      const summary = store.getOperatorFinancialOverview(op.id);
      const rows = store.getOperatorPaymentHistory(op.id, {
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined,
        scheduleId: typeof req.query.scheduleId === 'string' ? req.query.scheduleId : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
      });
      const pdf = await generateOperatorStatementPdf({
        operatorName: op.name,
        operatorCode: op.code,
        currency: op.currency || 'INR',
        generatedAt: new Date().toISOString(),
        moneySummary: summary.moneySummary,
        rows,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${pdf.filename}"`);
      res.send(pdf.buffer);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/operator/trips/history', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const cat = typeof req.query.status === 'string' ? req.query.status : 'all';
      res.json(store.getOperatorTripHistory(session.operatorId, cat));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/operator/trips/:id/history-detail', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      res.json(
        store.getOperatorTripDetail(session.operatorId, paramStr(req.params.id))
      );
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.post('/api/operator/verify-qr', handleOperatorQrVerify);

  app.post('/api/operator/verify-qr/batch', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    const scans = Array.isArray(req.body?.scans) ? req.body.scans : [];
    const results = store.verifyQrBatch(scans, session.operatorId);
    res.json({ results, syncVersion: store.syncVersion });
  });

  app.post(
    '/api/operator/tickets/:ticketId/resend-onboarding-email',
    async (req: Request, res: Response) => {
      const session = requireSession(req, res, 'operator');
      if (!session || !session.operatorId) return;
      try {
        const ticketId = paramStr(req.params.ticketId);
        const info = store.getTicketForOnboardingEmailResend(
          ticketId,
          session.operatorId
        );
        const mailRes = await sendOnboardingConfirmationEmail({
          to: info.passengerEmail,
          passengerName: info.passengerName,
          bookingId: info.bookingId,
          pnr: info.pnr,
          seat: info.seat,
          operatorName: info.operatorName,
          busNumber: info.busNumber,
          route: info.route,
          boardingPoint: info.boardingPoint,
          checkedInAt: info.checkedInAt,
          checkInLocation: info.checkInLocation,
          writeSandbox: store.isPersistenceEnabled,
        });
        store.recordTicketOnboardingEmailStatus(ticketId, mailRes.sent);
        res.json({
          sent: mailRes.sent,
          provider: mailRes.provider,
          passengerEmail: info.passengerEmail,
          subject: mailRes.subject,
          syncVersion: store.syncVersion,
        });
      } catch (err) {
        const errMsg = (err as Error).message || 'Failed to resend onboarding email.';
        store.recordTicketOnboardingEmailStatus(
          paramStr(req.params.ticketId),
          false,
          errMsg
        );
        res.status(400).json({ error: errMsg });
      }
    }
  );

  app.get('/api/operator/live-trips', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    res.json({
      liveTrips: store.getLiveTripsMonitor(session.operatorId),
      serverTimeMs: Date.now(),
      syncVersion: store.syncVersion,
    });
  });

  app.get('/api/admin/live-trips', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'admin');
    if (!session) return;
    res.json({
      liveTrips: store.getLiveTripsMonitor(),
      serverTimeMs: Date.now(),
      syncVersion: store.syncVersion,
    });
  });

  app.post('/api/operator/schedules/:id/start-live', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const { earlyDepartureReason, startedBy } = req.body ?? {};
      const schedule = store.startLiveTrip(paramStr(req.params.id), session.operatorId, {
        earlyDepartureReason:
          typeof earlyDepartureReason === 'string' ? earlyDepartureReason : undefined,
        startedBy: typeof startedBy === 'string' ? startedBy : session.email,
      });
      res.json({ schedule, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/operator/schedules/:id/complete', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const result = store.completeTrip(paramStr(req.params.id), session.operatorId);
      res.json({ ...result, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/operator/schedules/:id/cancel', async (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const { reason } = req.body ?? {};
      const scheduleId = paramStr(req.params.id);
      const result = store.cancelScheduleByOperator(
        scheduleId,
        String(reason || 'Low seat occupancy'),
        session.operatorId
      );
      await releaseAllScheduleSeatLocks(scheduleId);
      res.json({ ...result, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/operator/reviews/:id/respond', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const { response } = req.body ?? {};
      const review = store.respondToReview(
        paramStr(req.params.id),
        String(response || ''),
        session.operatorId
      );
      res.json({ review, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/operator/alerts/:id/read', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    const alert = store.operatorAlerts.find(
      (a) => a.id === paramStr(req.params.id) && a.operatorId === session.operatorId
    );
    if (alert) {
      alert.read = true;
      store.persist();
    }
    res.json({ ok: true });
  });

  app.patch('/api/operator/profile', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    const op = store.operators.find((o) => o.id === session.operatorId);
    if (!op) return res.status(404).json({ error: 'Operator account not found' });
    if (typeof req.body?.currency === 'string' && req.body.currency.trim()) {
      op.currency = req.body.currency.trim().toUpperCase().slice(0, 5);
    }
    store.persist();
    res.json({ operator: sanitizeOperator(op), syncVersion: store.syncVersion });
  });

  // --- OPERATOR REGISTERED BUSES & VISUAL SEAT LAYOUTS ---
  app.get('/api/operator/buses', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    res.json({
      buses: store.buses.filter((b) => b.operatorId === session.operatorId),
      seatTemplates: store.seatTemplates.filter((t) => t.operatorId === session.operatorId),
    });
  });

  app.post('/api/operator/buses', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const bus = store.registerBus({
        operatorId: session.operatorId,
        ...req.body,
      });
      res.status(201).json({ bus, syncVersion: store.syncVersion });
    } catch (err) {
      const msg = (err as Error).message;
      const code = msg.includes('pending Admin approval') || msg.includes('suspended') ? 403 : 400;
      res.status(code).json({ error: msg });
    }
  });

  app.patch('/api/operator/buses/:id', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const bus = store.updateBus(paramStr(req.params.id), req.body ?? {}, session.operatorId);
      res.json({ bus, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/operator/buses/:id', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      store.deleteBus(paramStr(req.params.id), session.operatorId);
      res.json({ ok: true, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/operator/seat-templates', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const template = store.saveSeatTemplate({
        operatorId: session.operatorId,
        ...req.body,
      });
      res.status(201).json({ template, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/operator/seat-templates/:id', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      store.deleteSeatTemplate(paramStr(req.params.id), session.operatorId);
      res.json({ ok: true, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/operator/routes', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const {
        origin,
        originTerminal,
        destination,
        destinationTerminal,
        originLat,
        originLng,
        destLat,
        destLng,
        distanceKm,
        estimatedMinutes,
        basePrice,
        stops,
        boardingPoints,
        droppingPoints,
        busId,
        status,
        autoPublishSchedule,
        busNumber,
        busClass,
        departureTime,
        repeatDays,
        weekdays,
        seatPricing,
        weekendSurchargePct,
      } = req.body ?? {};
      if (!origin || !destination) {
        return res.status(400).json({ error: 'origin and destination are required.' });
      }
      const result = store.addApprovedRoute({
        operatorId: session.operatorId,
        origin,
        originTerminal,
        destination,
        destinationTerminal,
        originLat: originLat !== undefined ? Number(originLat) : undefined,
        originLng: originLng !== undefined ? Number(originLng) : undefined,
        destLat: destLat !== undefined ? Number(destLat) : undefined,
        destLng: destLng !== undefined ? Number(destLng) : undefined,
        distanceKm: distanceKm ? Number(distanceKm) : undefined,
        estimatedMinutes: estimatedMinutes ? Number(estimatedMinutes) : undefined,
        basePrice: basePrice ? Number(basePrice) : undefined,
        stops: Array.isArray(stops) ? stops : undefined,
        boardingPoints: Array.isArray(boardingPoints) ? boardingPoints : undefined,
        droppingPoints: Array.isArray(droppingPoints) ? droppingPoints : undefined,
        busId,
        status,
        autoPublishSchedule: autoPublishSchedule !== false,
        busNumber,
        busClass,
        departureTime,
        repeatDays: repeatDays ? Number(repeatDays) : undefined,
        weekdays: Array.isArray(weekdays) ? weekdays.map(Number) : undefined,
        seatPricing,
        weekendSurchargePct:
          weekendSurchargePct !== undefined ? Number(weekendSurchargePct) : undefined,
      });
      res.status(201).json({
        route: result.route,
        schedule: result.schedule ?? null,
        schedulesCreated: result.schedulesCreated,
        syncVersion: store.syncVersion,
      });
    } catch (err) {
      const msg = (err as Error).message;
      const code = msg.includes('pending Admin approval') || msg.includes('suspended') ? 403 : 400;
      res.status(code).json({ error: msg });
    }
  });

  app.post('/api/operator/schedules', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const {
        busId,
        routeId,
        busNumber,
        busClass,
        origin,
        originTerminal,
        destination,
        destinationTerminal,
        boardingPoints,
        droppingPoints,
        stops,
        departureTime,
        durationMinutes,
        price,
        tripStatus,
        seatPricing,
        blockedSeats,
        weekendSurchargePct,
        repeatDays,
        weekdays,
      } = req.body ?? {};
      if (!origin || !destination || !departureTime || !price) {
        return res.status(400).json({ error: 'Missing required schedule fields.' });
      }
      const days = Math.min(30, Math.max(1, Number(repeatDays) || 1));
      const baseDepMs = new Date(departureTime).getTime();
      const created: any[] = [];
      for (let d = 0; d < days; d++) {
        const depDate = new Date(baseDepMs + d * 86_400_000);
        if (
          Array.isArray(weekdays) &&
          weekdays.length > 0 &&
          !weekdays.includes(depDate.getDay())
        ) {
          continue;
        }
        const sch = store.addSchedule({
          operatorId: session.operatorId,
          busId,
          routeId,
          busNumber: busNumber || `SG-${Math.floor(100 + Math.random() * 899)}`,
          busClass: busClass || 'Executive Coach',
          origin,
          originTerminal: originTerminal || `${origin} Central Hub`,
          destination,
          destinationTerminal: destinationTerminal || `${destination} Central Hub`,
          boardingPoints: Array.isArray(boardingPoints) ? boardingPoints : undefined,
          droppingPoints: Array.isArray(droppingPoints) ? droppingPoints : undefined,
          stops: Array.isArray(stops) ? stops : undefined,
          departureTime: depDate.toISOString(),
          durationMinutes: Number(durationMinutes) || 180,
          price: Number(price),
          tripStatus,
          seatPricing,
          blockedSeats: Array.isArray(blockedSeats) ? blockedSeats : undefined,
          weekendSurchargePct:
            weekendSurchargePct !== undefined ? Number(weekendSurchargePct) : undefined,
        });
        created.push(sch);
      }
      res.status(201).json({
        schedule: created[0],
        schedules: created,
        schedulesCreated: created.length,
        syncVersion: store.syncVersion,
      });
    } catch (err) {
      const msg = (err as Error).message;
      const code = msg.includes('pending Admin approval') || msg.includes('suspended') ? 403 : 400;
      res.status(code).json({ error: msg });
    }
  });

  app.get('/api/operator/schedules/:id/seat-map', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const scheduleId = paramStr(req.params.id);
      const sch = store.schedules.find((s) => s.id === scheduleId);
      if (!sch || sch.operatorId !== session.operatorId) {
        return res.status(404).json({ error: 'Trip not found in your account.' });
      }
      const seats = store.getSeatLayout(scheduleId);
      res.json({
        schedule: sch,
        seats,
        availableSeats: store.getAvailableSeatCount(scheduleId),
        passengerBookedSeats: store.bookedSeatsMap[scheduleId] ?? [],
        blockedSeats: sch.blockedSeats ?? [],
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/operator/schedules/:id', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const schedule = store.updateSchedule(
        paramStr(req.params.id),
        req.body ?? {},
        session.operatorId
      );
      res.json({ schedule, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/operator/schedules/:id/seat-pricing', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const { seatPricing, weekendSurchargePct } = req.body ?? {};
      const schedule = store.updateScheduleSeatPrices(
        paramStr(req.params.id),
        seatPricing ?? {},
        session.operatorId,
        weekendSurchargePct !== undefined ? Number(weekendSurchargePct) : undefined
      );
      res.json({
        schedule,
        seats: store.getSeatLayout(schedule.id),
        syncVersion: store.syncVersion,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/operator/schedules/:id/price', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const schedule = store.updateSchedulePrice(
        paramStr(req.params.id),
        Number(req.body?.price),
        session.operatorId
      );
      res.json({ schedule, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/operator/schedules/:id/seats', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const { blockedSeats } = req.body ?? {};
      if (!Array.isArray(blockedSeats)) {
        return res.status(400).json({ error: 'blockedSeats array is required.' });
      }
      const schedule = store.updateSeatAvailability(
        paramStr(req.params.id),
        blockedSeats,
        session.operatorId
      );
      res.json({
        schedule,
        availableSeats: store.getAvailableSeatCount(schedule.id),
        bookedSeats: store.bookedSeatsMap[schedule.id],
        syncVersion: store.syncVersion,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/operator/schedules/:id/manifest', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const manifest = store.getScheduleManifest(
        paramStr(req.params.id),
        session.operatorId
      );
      res.json(manifest);
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.post('/api/operator/bookings/:id/decision', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const { decision } = req.body ?? {};
      if (decision !== 'confirm' && decision !== 'reject') {
        return res.status(400).json({ error: 'decision must be confirm or reject' });
      }
      const booking = store.operatorConfirmOrReject(
        paramStr(req.params.id),
        decision,
        session.operatorId
      );
      res.json({ booking, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/operator/bookings/:id/cancel', async (req: Request, res: Response) => {
    const session = requireSession(req, res, 'operator');
    if (!session || !session.operatorId) return;
    try {
      const bk = store.bookings.find((b) => b.id === paramStr(req.params.id));
      if (!bk || bk.outbound.operatorId !== session.operatorId) {
        return res.status(403).json({ error: 'Booking does not belong to your company.' });
      }
      const booking = store.cancelBooking(
        paramStr(req.params.id),
        req.body?.reason || 'Processed by Bus Operator'
      );
      await releaseDistributedBookingSeats(booking);
      res.json({ booking, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- ADMIN CONTROL TOWER APIs (STRICTLY ADMIN-ONLY AUTH) ---
  app.get('/api/admin/operators', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json({ operators: store.operators.map(sanitizeOperator) });
  });

  app.patch('/api/admin/operators/:id', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'admin');
    if (!session) return;
    try {
      const { accountStatus, reason } = req.body ?? {};
      const operator = store.updateOperatorStatus(
        paramStr(req.params.id),
        accountStatus,
        session.email || 'super_admin',
        reason
      );
      res.json({ operator: sanitizeOperator(operator), syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/passengers', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json({ passengers: store.getAdminPassengers() });
  });

  app.get('/api/admin/bookings', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json({ bookings: store.bookings });
  });

  app.get('/api/admin/reconciliation', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json({ records: store.getPaymentReconciliation() });
  });

  app.get('/api/admin/refunds', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    const refunds = store.bookings.filter(
      (b) =>
        b.status === 'CANCELLED' ||
        b.status === 'REJECTED' ||
        b.refundStatus === 'pending_admin' ||
        (b.refundAmount ?? 0) > 0
    );
    res.json({
      refunds,
      pendingCount: refunds.filter(
        (r) => r.refundStatus === 'pending_admin' || r.refundStatus === 'processing'
      ).length,
    });
  });

  app.post('/api/admin/refunds/:id/decision', async (req: Request, res: Response) => {
    const session = requireSession(req, res, 'admin');
    if (!session) return;
    try {
      const { decision, reason, simulateFailure } = req.body ?? {};
      if (decision !== 'approve' && decision !== 'reject' && decision !== 'reopen') {
        return res
          .status(400)
          .json({ error: 'decision must be approve, reject, or reopen.' });
      }
      const bkId = paramStr(req.params.id);
      if (decision === 'approve' && !simulateFailure) {
        const existingBk = store.bookings.find((b) => b.id === bkId);
        const amt = existingBk?.requestedRefundAmount ?? existingBk?.refundAmount ?? 0;
        const lockOk = await tryAcquireDistributedRefundLock({
          bookingId: bkId,
          refundTxnId: `RFD-LOCK-${Date.now()}`,
          amount: amt,
          actor: session.email || 'super_admin',
        });
        if (!lockOk) {
          return res.status(400).json({
            error: 'Refund payout already locked or processed. Duplicate refund prevented.',
          });
        }
      }
      const booking = store.decideRefund(
        bkId,
        decision,
        reason,
        session.email || 'super_admin',
        { simulateFailure: Boolean(simulateFailure) }
      );
      logger.info('admin_refund_decision', {
        bookingId: booking.id,
        decision,
        refundStatus: booking.refundStatus,
        amount: booking.refundAmount,
      });
      res.json({ booking, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/refunds/:id/retry', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'admin');
    if (!session) return;
    try {
      const booking = store.retryRefundProcessing(
        paramStr(req.params.id),
        req.body?.reason,
        session.email || 'super_admin'
      );
      res.json({ booking, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/commissions', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json({
      commissionRatePct: Math.round(store.commissionRate * 100),
      settlements: store.getOperatorSettlements(),
    });
  });

  app.patch('/api/admin/commissions/rate', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    const pct = Number(req.body?.commissionRatePct);
    if (Number.isNaN(pct) || pct < 0 || pct > 50) {
      return res.status(400).json({ error: 'Commission rate must be 0%–50%.' });
    }
    store.updatePlatformConfig({ commissionRatePct: pct });
    res.json({
      commissionRatePct: pct,
      settlements: store.getOperatorSettlements(),
    });
  });

  app.patch('/api/admin/passengers/:id/status', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'admin');
    if (!session) return;
    try {
      const accountStatus =
        req.body?.accountStatus === 'suspended'
          ? 'suspended'
          : req.body?.accountStatus === 'rejected'
            ? 'rejected'
            : 'active';
      const customer = store.updatePassengerStatus(
        paramStr(req.params.id),
        accountStatus,
        session.email || 'super_admin',
        req.body?.reason
      );
      res.json({ customer, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/financials/overview', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json(
      store.getAdminFinancialOverview({
        range: typeof req.query.range === 'string' ? req.query.range : 'all',
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      })
    );
  });

  app.get('/api/admin/financials/ledger', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    const entries = store.getAdminLedgerFiltered({
      range: typeof req.query.range === 'string' ? req.query.range : 'all',
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      eventType: typeof req.query.eventType === 'string' ? req.query.eventType : undefined,
      operatorId: typeof req.query.operatorId === 'string' ? req.query.operatorId : undefined,
      bookingId: typeof req.query.bookingId === 'string' ? req.query.bookingId : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 250,
    });
    res.json({ entries });
  });

  app.get('/api/admin/db-backups', async (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const backups = await listLogicalBackups();
      res.json({ backups });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/db-backups/create', async (req: Request, res: Response) => {
    const session = requireSession(req, res, 'admin');
    if (!session) return;
    try {
      await store.flushPersistence();
      const created = await createLogicalBackupCheckpoint(
        `manual_admin:${session.email || 'admin'}`,
        store.exportSnapshot()
      );
      const backups = await listLogicalBackups();
      res.json({ created, backups });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/financials/settlements', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    const opId = typeof req.query.operatorId === 'string' ? req.query.operatorId : undefined;
    res.json({
      settlements: store.getAdminSettlements(opId),
      operatorBalances: store.getOperatorSettlements(),
    });
  });

  app.post('/api/admin/financials/settlements', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'admin');
    if (!session) return;
    try {
      const {
        operatorId,
        amountPaid,
        paymentMethod,
        transactionReference,
        notes,
        status,
        failureReason,
      } = req.body ?? {};
      const settlement = store.createOperatorSettlementPayout({
        operatorId: String(operatorId || ''),
        amountPaid: amountPaid !== undefined ? Number(amountPaid) : undefined,
        paymentMethod,
        transactionReference,
        notes,
        status,
        failureReason,
        actor: session.email || 'super_admin',
      });
      res.status(201).json({ settlement, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/financials/settlements/:id/retry', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'admin');
    if (!session) return;
    try {
      const settlement = store.retryOperatorSettlementPayout(paramStr(req.params.id), {
        transactionReference: req.body?.transactionReference,
        notes: req.body?.notes,
        actor: session.email || 'super_admin',
      });
      res.json({ settlement, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/accounts', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    const role = (typeof req.query.role === 'string' ? req.query.role : 'all') as
      | 'all'
      | 'customer'
      | 'operator'
      | 'agent'
      | 'admin'
      | 'driver';
    const status = (typeof req.query.status === 'string' ? req.query.status : 'all') as
      | 'all'
      | 'pending'
      | 'approved'
      | 'suspended'
      | 'rejected';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json(store.getAdminAccountsDirectory({ role, status, q }));
  });

  app.get('/api/admin/accounts/:role/:id', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const role = paramStr(req.params.role);
      const id = paramStr(req.params.id);
      if (role === 'customer') {
        return res.json({ role: 'customer', detail: store.getAdminCustomerDetail(id) });
      }
      if (role === 'operator') {
        return res.json({ role: 'operator', detail: store.getAdminOperatorDetail(id) });
      }
      if (role === 'agent') {
        const ag = store.agents.find((a) => a.id === id);
        if (!ag) return res.status(404).json({ error: 'Agency not found.' });
        return res.json({
          role: 'agent',
          detail: {
            account: sanitizeAgent(ag),
            bookings: store.bookings.filter((b) => b.agentId === ag.id),
          },
        });
      }
      return res.status(400).json({ error: 'Detail view available for customer, operator, or agent.' });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/accounts/:role/:id/status', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'admin');
    if (!session) return;
    try {
      const role = paramStr(req.params.role) as 'customer' | 'operator' | 'agent';
      const { action, reason } = req.body ?? {};
      if (!['approve', 'reject', 'suspend', 'unsuspend'].includes(action)) {
        return res.status(400).json({ error: 'action must be approve, reject, suspend, or unsuspend.' });
      }
      const account = store.setAccountStatusByAdmin(
        role,
        paramStr(req.params.id),
        action,
        reason,
        session.email || 'super_admin'
      );
      res.json({ account, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/accounts/:role/:id/notes', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'admin');
    if (!session) return;
    try {
      const role = paramStr(req.params.role) as 'customer' | 'operator' | 'agent';
      const note = store.addAdminAccountNote(
        role,
        paramStr(req.params.id),
        req.body?.note,
        session.email || 'super_admin'
      );
      res.status(201).json({ note, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/admin/routes/:id/approval', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const approvalStatus = req.body?.approvalStatus;
      const route = store.setRouteApproval(paramStr(req.params.id), approvalStatus);
      res.json({ route, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/schedules/:id/intervene', async (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const { action, reason } = req.body ?? {};
      const scheduleId = paramStr(req.params.id);
      const schedule = store.adminInterveneSchedule(scheduleId, action, reason);
      if (action === 'cancel') {
        await releaseAllScheduleSeatLocks(scheduleId);
      }
      res.json({ schedule, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/config', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json({ config: store.getPlatformConfig() });
  });

  app.put('/api/admin/config', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    const config = store.updatePlatformConfig(req.body ?? {});
    res.json({ config, syncVersion: store.syncVersion });
  });

  app.get('/api/admin/ledger', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json({ entries: store.getFinancialLedger() });
  });

  app.post('/api/admin/ledger', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    const { operatorId, amount, description } = req.body ?? {};
    if (!description || Number.isNaN(Number(amount))) {
      return res.status(400).json({ error: 'amount and description are required.' });
    }
    const entry = store.addManualLedgerAdjustment({
      operatorId,
      amount: Number(amount),
      description: String(description),
    });
    res.status(201).json({ entry, syncVersion: store.syncVersion });
  });

  app.get('/api/admin/audit-logs', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json({ logs: store.getAuditLogs() });
  });

  app.get('/api/admin/locations', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json(store.getAdminLocations());
  });

  app.post('/api/admin/locations', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const location = store.createAdminLocation(req.body ?? {});
      res.status(201).json({ location, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/admin/locations/:id', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const location = store.updateAdminLocation(paramStr(req.params.id), req.body ?? {});
      res.json({ location, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/locations/merge', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const { sourceId, targetId } = req.body ?? {};
      const location = store.mergeAdminLocations(String(sourceId), String(targetId));
      res.json({ location, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/complaints', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json({ complaints: store.tickets });
  });

  app.post('/api/admin/complaints/:id/reply', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const { replyText, status } = req.body ?? {};
      const ticket = store.replyComplaint(paramStr(req.params.id), replyText, status);
      res.json({ ticket });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/promos', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json({ promos: store.promos });
  });

  app.post('/api/admin/promos', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const promo = store.createPromo(req.body);
      res.status(201).json({ promo });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/admin/promos/:code/toggle', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const promo = store.togglePromo(paramStr(req.params.code));
      res.json({ promo });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/revenue', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json({ report: store.getRevenueReport() });
  });

  app.get('/api/admin/agents', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    res.json({ agents: store.agents.map(sanitizeAgent) });
  });

  app.patch('/api/admin/agents/:id', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const { accountStatus } = req.body ?? {};
      const agent = store.updateAgentStatus(paramStr(req.params.id), accountStatus);
      res.json({ agent: sanitizeAgent(agent), syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/reviews', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    store.autoCompleteElapsedTrips();
    const adminEscalated = store.escalateUnrespondedReviews(
      Math.max(1, Number(process.env.REVIEW_ESCALATION_SLA_MINUTES) || 15)
    );
    if (adminEscalated.length > 0) {
      void store.dispatchReviewEscalationEmails(adminEscalated);
    }
    const enriched = store.reviews.map((r) => ({
      ...r,
      operatorName:
        store.operators.find((o) => o.id === r.operatorId)?.name || r.operatorId,
    }));
    res.json({ reviews: enriched });
  });

  app.post('/api/admin/reviews/:id/escalate', async (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const customNote = req.body?.note ? String(req.body.note) : undefined;
      const review = store.escalateReviewByAdmin(paramStr(req.params.id), customNote);
      const op = store.operators.find((o) => o.id === review.operatorId);
      const targetEmail = (op?.contactEmail || op?.loginEmail || '').trim();
      let emailNotification: {
        sent: boolean;
        provider: string;
        to?: string;
        error?: string;
      } = { sent: false, provider: 'none' };

      if (op && targetEmail) {
        try {
          const sentRes = await sendOperatorReviewEscalationEmail({
            to: targetEmail,
            operatorName: op.name,
            reviewId: review.id,
            passengerName: review.passengerName,
            rating: review.rating,
            comment: review.comment,
            attentionReason: review.attentionReason,
            createdAt: review.createdAt,
            escalatedAt: review.escalatedAt || new Date().toISOString(),
            customNote,
          });
          review.escalationEmailSentAt = new Date().toISOString();
          review.escalationEmailProvider = sentRes.provider;
          review.escalationEmailError = undefined;
          store.persist();
          emailNotification = {
            sent: sentRes.sent,
            provider: sentRes.provider,
            to: targetEmail,
          };
        } catch (emailErr) {
          const msg = (emailErr as Error).message || 'Failed to send escalation email.';
          review.escalationEmailError = msg;
          store.persist();
          emailNotification = { sent: false, provider: 'smtp', to: targetEmail, error: msg };
        }
      }
      res.json({ review, emailNotification, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/liabilities', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    const enriched = store.operatorLiabilities.map((l) => ({
      ...l,
      operatorName:
        store.operators.find((o) => o.id === l.operatorId)?.name || l.operatorId,
    }));
    res.json({ liabilities: enriched });
  });

  app.post('/api/admin/notifications/broadcast', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    try {
      const { category, title, body, userIds } = req.body ?? {};
      if (!title || !body) {
        return res.status(400).json({ error: 'title and body are required.' });
      }
      const validCat =
        category === 'anniversary' || category === 'event' ? category : 'promo';
      const result = store.broadcastAdminNotification({
        category: validCat,
        title: String(title),
        body: String(body),
        userIds: Array.isArray(userIds) ? userIds : undefined,
      });
      res.status(201).json({ ...result, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/catalog', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    store.autoCompleteElapsedTrips();
    res.json(store.getAdminCatalog());
  });

  app.patch('/api/admin/schedules/:id/policy', (req: Request, res: Response) => {
    if (!requireSession(req, res, 'admin')) return;
    const sch = store.schedules.find((s) => s.id === paramStr(req.params.id));
    if (!sch) return res.status(404).json({ error: 'Schedule not found.' });
    const { cancellationPolicy, freeCancellation, amenities, specialOfferText, originalPrice } =
      req.body ?? {};
    if (typeof cancellationPolicy === 'string') sch.cancellationPolicy = cancellationPolicy;
    if (typeof freeCancellation === 'boolean') sch.freeCancellation = freeCancellation;
    if (Array.isArray(amenities)) sch.amenities = amenities;
    if (specialOfferText !== undefined) sch.specialOfferText = specialOfferText;
    if (originalPrice !== undefined) sch.originalPrice = Number(originalPrice);
    store.persist();
    res.json({ schedule: sch, syncVersion: store.syncVersion });
  });

  // --- TRAVEL AGENCY / AGENT DASHBOARD APIs ---
  app.post('/api/agent/register', (req: Request, res: Response) => {
    try {
      const { agencyName, agencyCode, contactName, email, phone, licenseNumber, password } =
        req.body ?? {};
      const result = store.registerAgent({
        agencyName,
        agencyCode,
        contactName,
        email,
        phone,
        licenseNumber,
        password,
      });
      res.status(201).json({ ...result, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/agent/login', (req: Request, res: Response) => {
    try {
      const { email, identifier, password } = req.body ?? {};
      const loginId = identifier || email;
      if (!loginId || !password) {
        return res.status(400).json({ error: 'Agency email/code and password are required.' });
      }
      const result = store.loginAgent(String(loginId), String(password));
      res.json(result);
    } catch (err) {
      res.status(401).json({ error: (err as Error).message });
    }
  });

  app.get('/api/agent/me', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'agent');
    if (!session || !session.agentId) return;
    const agent = store.agents.find((a) => a.id === session.agentId);
    if (!agent) return res.status(404).json({ error: 'Agent account not found.' });

    const reqAdvance = store.platformConfig.agentMinAdvanceHours ?? 72;
    const allSchedules = store.searchSchedules({ sort: 'departure_asc' }).map((s) => {
      const hoursToDeparture =
        (new Date(s.departureTime).getTime() - Date.now()) / 3_600_000;
      return {
        ...s,
        hoursToDeparture: Math.round(hoursToDeparture * 10) / 10,
        agentEligible3Days: hoursToDeparture >= reqAdvance,
      };
    });

    const myBookings = store.bookings
      .filter((b) => b.agentId === agent.id)
      .map((b) => store.ensureBookingQrTickets(b));

    res.json({
      agent: sanitizeAgent(agent),
      schedules: allSchedules,
      bookings: myBookings,
      minAdvanceHoursRequired: reqAdvance,
    });
  });

  app.get('/api/agent/schedules/:id/seats', (req: Request, res: Response) => {
    const session = requireSession(req, res, 'agent');
    if (!session || !session.agentId) return;
    try {
      const scheduleId = paramStr(req.params.id);
      const schedule = store.schedules.find((s) => s.id === scheduleId);
      if (!schedule) return res.status(404).json({ error: 'Schedule not found.' });
      const seats = store.getSeatLayout(scheduleId);
      const interior = store.getScheduleInteriorMeta(scheduleId);
      const operator = sanitizeOperator(
        store.operators.find((o) => o.id === schedule.operatorId)!
      );
      const hoursToDeparture =
        (new Date(schedule.departureTime).getTime() - Date.now()) / 3_600_000;
      res.json({
        schedule,
        operator,
        availableCount: store.getAvailableSeatCount(schedule.id),
        hoursToDeparture: Math.round(hoursToDeparture * 10) / 10,
        agentEligible3Days: hoursToDeparture >= 72,
        seats,
        ...interior,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/agent/bookings', async (req: Request, res: Response) => {
    const session = requireSession(req, res, 'agent');
    if (!session || !session.agentId) return;
    try {
      const {
        scheduleId,
        seats,
        bookWholeBus,
        packageName,
        passengerPhone,
        boardingPoint,
        droppingPoint,
        seatPassengers,
        paymentMethod,
      } = req.body ?? {};
      if (!scheduleId) {
        return res.status(400).json({ error: 'scheduleId is required.' });
      }
      if (Array.isArray(seats) && seats.length > 0 && !bookWholeBus) {
        const lock = await tryAcquireDistributedSeatLock({
          scheduleId: String(scheduleId),
          seats: seats.map(String),
          lockType: 'booked',
          holdId: `ag_${session.agentId}_${Date.now()}`,
          sessionId: session.agentId,
          expiresAtIso: new Date(Date.now() + 365 * 24 * 3600_000).toISOString(),
        });
        if (!lock.ok) {
          return res.status(409).json({
            error: `Seat ${lock.conflictSeat} is already held or booked on another instance.`,
          });
        }
      }
      const booking = store.createAgentBooking({
        agentId: session.agentId,
        scheduleId: String(scheduleId),
        seats: Array.isArray(seats) ? seats : undefined,
        bookWholeBus: Boolean(bookWholeBus),
        packageName: packageName ? String(packageName) : undefined,
        passengerPhone: passengerPhone ? String(passengerPhone) : undefined,
        boardingPoint: boardingPoint ? String(boardingPoint) : undefined,
        droppingPoint: droppingPoint ? String(droppingPoint) : undefined,
        seatPassengers: Array.isArray(seatPassengers) ? seatPassengers : undefined,
        paymentMethod,
      });
      if (bookWholeBus && booking.outbound?.seats?.length) {
        await tryAcquireDistributedSeatLock({
          scheduleId: String(scheduleId),
          seats: booking.outbound.seats,
          lockType: 'booked',
          holdId: booking.id,
          sessionId: session.agentId,
          bookingId: booking.id,
          expiresAtIso: new Date(Date.now() + 365 * 24 * 3600_000).toISOString(),
        });
      }
      res.status(201).json({ booking, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/agent/bookings/:id/cancel', async (req: Request, res: Response) => {
    const session = requireSession(req, res, 'agent');
    if (!session || !session.agentId) return;
    try {
      const reason = req.body?.reason || 'Cancelled by Travel Agency';
      const booking = store.cancelBooking(
        paramStr(req.params.id),
        String(reason),
        session.agentId,
        { cancelledBy: 'agent', category: 'Agency Package Change' }
      );
      await releaseDistributedBookingSeats(booking);
      res.json({ booking, syncVersion: store.syncVersion });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- AUTHORIZED PRIVATE OBJECT STORAGE (KYC / BUS PHOTOS / DOCUMENTS) ---
  app.post('/api/files/upload', async (req: Request, res: Response) => {
    const token = getBearerToken(req);
    const session = store.getSession(token);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required to upload files.' });
    }
    try {
      const { docType, originalName, contentType, base64Data, isPrivate } = req.body ?? {};
      if (!contentType || !base64Data) {
        return res.status(400).json({ error: 'contentType and base64Data are required.' });
      }
      const rawB64 = String(base64Data).replace(/^data:[^;]+;base64,/, '');
      const buffer = Buffer.from(rawB64, 'base64');
      const ownerId =
        session.role === 'operator'
          ? session.operatorId || session.email
          : session.role === 'agent'
            ? session.agentId || session.email
            : session.role === 'admin'
              ? 'admin-super'
              : session.userId || session.email;

      const allowedDocTypes = new Set([
        'kyc',
        'bus_photo',
        'ticket_pdf',
        'profile_avatar',
        'operator_doc',
      ]);
      const cleanType = allowedDocTypes.has(String(docType))
        ? (docType as 'kyc' | 'bus_photo' | 'ticket_pdf' | 'profile_avatar' | 'operator_doc')
        : 'operator_doc';

      const document = await uploadPrivateDocument({
        ownerRole: session.role,
        ownerId: String(ownerId),
        docType: cleanType,
        originalName: String(originalName || 'upload'),
        contentType: String(contentType),
        buffer,
        isPrivate: isPrivate !== false,
      });

      res.status(201).json({
        document: {
          id: document.id,
          docType: document.docType,
          originalName: document.originalName,
          contentType: document.contentType,
          sizeBytes: document.sizeBytes,
          storageProvider: document.storageProvider,
          isPrivate: document.isPrivate,
          url: `/api/files/${document.id}`,
          createdAt: document.createdAt,
        },
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/files/:id', async (req: Request, res: Response) => {
    const token = getBearerToken(req);
    const session = store.getSession(token);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required to access files.' });
    }
    try {
      const meta = await getDocumentMeta(paramStr(req.params.id));
      if (!meta) return res.status(404).json({ error: 'Document not found.' });

      const callerId =
        session.role === 'operator'
          ? session.operatorId || session.email
          : session.role === 'agent'
            ? session.agentId || session.email
            : session.role === 'admin'
              ? 'admin-super'
              : session.userId || session.email;

      if (
        meta.isPrivate &&
        session.role !== 'admin' &&
        (meta.ownerRole !== session.role || meta.ownerId !== String(callerId))
      ) {
        return res.status(403).json({ error: 'Forbidden: you cannot access another user document.' });
      }

      const fileRes = await getAuthorizedDocumentDownload(meta);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=60');
      if (fileRes.signedUrl) {
        return res.redirect(302, fileRes.signedUrl);
      }
      res.setHeader('Content-Type', meta.contentType);
      res.setHeader('Content-Disposition', `inline; filename="${meta.originalName}"`);
      return res.send(fileRes.localBuffer);
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  // Safe Global Production Error Handler (never leaks internal stacks to client)
  app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
    const requestId = (req as any).requestId;
    logger.error('unhandled_express_error', {
      requestId,
      method: req.method,
      path: req.path,
      error: err.message,
    });
    if (err.message?.includes('not allowed by CORS policy')) {
      return res.status(403).json({ error: err.message, requestId });
    }
    const status = (err as any).status || 500;
    const safeMsg =
      process.env.NODE_ENV === 'production' && status >= 500
        ? "We couldn't complete your request right now. Please try again shortly."
        : status >= 500
          ? "We couldn't complete your request right now. Please try again shortly."
          : err.message || 'Something went wrong. Please try again.';
    return res.status(status).json({ error: safeMsg, ref: requestId });
  });

  return app;
}
