import crypto from 'crypto';
import { CountryCode, parsePhoneNumberFromString } from 'libphonenumber-js';
import { v4 as uuidv4 } from 'uuid';
import {
  CITY_DIRECTORY,
  buildCityLevelSummaries,
  estimateRouteMetrics,
  findCityEntry,
  resolveCityCanonical,
} from './cities';
import {
  CORRIDOR_INTERMEDIATES,
  SEED_SMART_LOCATIONS,
  normalizeLocationKey,
  resolveSmartLocation,
} from './locations';
import { loadPersistedState, PersistedState, savePersistedState } from './persistence';
import {
  deleteSessionFromDb,
  isDatabaseConfigured,
  loadActiveSessionsFromDb,
  loadSnapshotFromDb,
  runMigrations,
  tryRunAsBackgroundLeader,
  upsertSessionInDb,
} from './db';
import {
  createLogicalBackupCheckpoint,
  loadNormalizedStateFromDb,
  saveNormalizedStateToDb,
} from './pgEntities';
import { logger } from './logger';
import { REWARD_CATALOG } from './seed';
import {
  checkTwilioVerificationCode,
  dispatchVerificationCode,
  isTwilioSmsEnabled,
  maskTarget,
  sendOperatorReviewEscalationEmail,
} from './verificationMailer';
import {
  GeoPoint,
  LiveBusTelemetry,
  computeHeadingDeg,
  findCorridorGeometry,
  haversineKm,
  interpolateWaypoints,
} from './tracking';
import {
  AccountStatusChangeRecord,
  AdminAccountNote,
  AdminAuditLog,
  ApprovedRoute,
  AuthSession,
  Booking,
  BookingAddOnOption,
  BusCellType,
  BusSeatCell,
  FinancialLedgerEntry,
  JourneyLeg,
  LoyaltyAccount,
  NotificationItem,
  Operator,
  OperatorAlert,
  OperatorLiabilityRecord,
  OperatorSettlementPayout,
  OtpChallengeRecord,
  PassengerAccount,
  PaymentMethod,
  PaymentOrder,
  PlatformConfig,
  PromoCampaign,
  RefundDecisionRecord,
  RegisteredBus,
  Review,
  RewardCatalogItem,
  RouteStop,
  SavedPassengerProfile,
  Schedule,
  SeatHold,
  SeatLayoutItem,
  SeatPassengerInfo,
  SeatQrTicket,
  SeatTemplate,
  SeatType,
  SelectedAddOn,
  SmartLocation,
  StopPointDetail,
  SupportTicket,
  TimeBucket,
  TravelAgent,
  TripLifecycleState,
} from './types';

export const DEFAULT_PLATFORM_CONFIG: PlatformConfig = {
  holdDurationSeconds: 300,
  customerFreeCancelHours: 24,
  customerLateCancelFeePct: 30,
  customerUrgentCancelHours: 4,
  customerUrgentCancelFeePct: 50,
  operatorCutoffHours: 24,
  operatorCancelRuleMode: 'at_least_24h_before',
  lateOperatorPenaltyPct: 25,
  agentMinAdvanceHours: 72,
  agentCommissionPct: 5,
  commissionRatePct: 10,
  taxPercent: 5,
  loyaltyEarnPer100: 10,
  loyaltyPointsPerCurrencyUnit: 50,
  requireRouteApproval: false,
  supportedCurrencies: ['INR', 'SAR', 'AED', 'USD', 'EUR'],
  supportedLanguages: ['en', 'hi', 'ar'],
};

export const PAYMENT_SIGNING_SECRET =
  process.env.PAYMENT_SIGNING_SECRET || 'safargo-dev-hmac-secret-key';

export const DEFAULT_SUPPORTED_ADDONS: BookingAddOnOption[] = [
  {
    id: 'addon-baggage',
    title: 'Extra Luggage Allowance (+15 kg)',
    description: 'Priority under-bay luggage tagging & excess baggage coverage.',
    price: 120,
    perSeat: false,
  },
  {
    id: 'addon-meal',
    title: 'Hygienic Travel Meal & Water Kit',
    description: 'Fresh veg/non-veg meal combo with 1L sealed mineral water bottle delivered onboard.',
    price: 180,
    perSeat: true,
  },
  {
    id: 'addon-assist',
    title: 'Priority Boarding & Senior Assistance',
    description: 'Dedicated coach attendant greeting at boarding hub & wheelchair aid if needed.',
    price: 0,
    perSeat: false,
  },
];

export const SEAT_CELL_TYPES: BusCellType[] = [
  'seat',
  'sleeper_single',
  'sleeper_double',
  'semi_sleeper',
];

export function isBookableSeatCell(cellType: BusCellType): boolean {
  return SEAT_CELL_TYPES.includes(cellType);
}

export function buildPresetSeatCells(
  preset: string,
  opts?: { rows?: number; hasUpperDeck?: boolean; basePrice?: number }
): {
  rows: number;
  cols: number;
  upperRows?: number;
  upperCols?: number;
  hasUpperDeck: boolean;
  seats: BusSeatCell[];
  totalSeats: number;
} {
  const rows = Math.max(4, Math.min(16, opts?.rows ?? (preset === '2+1 Sleeper' ? 6 : 9)));
  const cells: BusSeatCell[] = [];
  let cols = 5;
  const hasUpperDeck = preset === '2+1 Sleeper' ? true : Boolean(opts?.hasUpperDeck);

  // Driver / front door row (row 0)
  if (preset === '2+1' || preset === '2+1 Sleeper') {
    cols = 4; // [L1, L2, Aisle, R1]
  } else if (preset === '1+1') {
    cols = 3; // [L1, Aisle, R1]
  } else {
    cols = 5; // 2+2: [L1, L2, Aisle, R1, R2]
  }

  // Row 0 structural markers (door left, driver right)
  cells.push({
    id: `cell-lower-0-0`,
    deck: 'lower',
    row: 0,
    col: 0,
    cellType: 'door',
  });
  cells.push({
    id: `cell-lower-0-${cols - 1}`,
    deck: 'lower',
    row: 0,
    col: cols - 1,
    cellType: 'driver',
  });

  const letters = ['A', 'B', 'C', 'D', 'E'];
  for (let r = 1; r <= rows; r++) {
    let letterIdx = 0;
    const aisleCol = preset === '1+1' ? 1 : 2;
    for (let c = 0; c < cols; c++) {
      if (c === aisleCol) {
        cells.push({
          id: `cell-lower-${r}-${c}`,
          deck: 'lower',
          row: r,
          col: c,
          cellType: 'aisle',
        });
        continue;
      }
      const isWindow = c === 0 || c === cols - 1;
      const cellType: BusCellType =
        preset === '2+1 Sleeper'
          ? 'sleeper_single'
          : preset === '2+1' || preset === '1+1'
            ? 'semi_sleeper'
            : 'seat';
      const seatNumber =
        preset === '2+1 Sleeper' ? `L${r}${letters[letterIdx]}` : `${r}${letters[letterIdx]}`;
      letterIdx++;
      const seatType: SeatType =
        preset === '2+1 Sleeper'
          ? 'lower_berth'
          : preset === '1+1'
            ? 'recliner'
            : isWindow
              ? 'window'
              : 'aisle';
      const mult =
        preset === '2+1 Sleeper'
          ? 1.25
          : r <= 2
            ? 1.1
            : isWindow
              ? 1.05
              : 1;
      cells.push({
        id: `cell-lower-${r}-${c}`,
        deck: 'lower',
        row: r,
        col: c,
        cellType,
        seatNumber,
        seatType,
        isWindow,
        defaultMultiplier: mult,
        defaultPrice: opts?.basePrice ? Math.round(opts.basePrice * mult) : undefined,
      });
    }
  }

  let upperRows: number | undefined;
  let upperCols: number | undefined;
  if (hasUpperDeck) {
    upperRows = rows;
    upperCols = cols;
    const aisleCol = cols === 3 ? 1 : 2;
    for (let r = 1; r <= upperRows; r++) {
      let letterIdx = 0;
      for (let c = 0; c < cols; c++) {
        if (c === aisleCol) {
          cells.push({
            id: `cell-upper-${r}-${c}`,
            deck: 'upper',
            row: r,
            col: c,
            cellType: 'aisle',
          });
          continue;
        }
        const isWindow = c === 0 || c === cols - 1;
        const seatNumber = `U${r}${letters[letterIdx]}`;
        letterIdx++;
        const mult = isWindow ? 1.15 : 1.1;
        cells.push({
          id: `cell-upper-${r}-${c}`,
          deck: 'upper',
          row: r,
          col: c,
          cellType: 'sleeper_single',
          seatNumber,
          seatType: 'upper_berth',
          isWindow,
          defaultMultiplier: mult,
          defaultPrice: opts?.basePrice ? Math.round(opts.basePrice * mult) : undefined,
        });
      }
    }
  }

  const totalSeats = cells.filter((c) => isBookableSeatCell(c.cellType) && c.seatNumber).length;
  return { rows, cols, upperRows, upperCols, hasUpperDeck, seats: cells, totalSeats };
}

export const HOLD_DURATION_MS = 5 * 60 * 1000; // 5 minutes

export const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@safargo.in').toLowerCase();
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin@123';

export function hashPassword(password: string): string {
  return crypto.createHash('sha256').update(`safargo:${password}`).digest('hex');
}

export function hashOtpCode(code: string, salt: string): string {
  return crypto.createHash('sha256').update(`safargo-otp:${salt}:${code}`).digest('hex');
}

export function verifyOtpHash(code: string, salt: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashOtpCode(code, salt), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function isValidEmailAddress(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export function normalizePhoneNumber(
  rawPhone: string,
  defaultCountry: CountryCode = 'IN'
): { valid: boolean; e164: string; countryCode: string } {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) {
    return { valid: false, e164: '', countryCode: defaultCountry };
  }
  const parsed = parsePhoneNumberFromString(trimmed, defaultCountry);
  if (parsed && parsed.isValid()) {
    return {
      valid: true,
      e164: parsed.number,
      countryCode: parsed.country || defaultCountry,
    };
  }
  return { valid: false, e164: trimmed, countryCode: defaultCountry };
}

export function validateStrongPassword(password: string): string | null {
  if (!password || password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'Password must contain at least one letter and one number.';
  }
  return null;
}

export function sanitizeOperator(op: Operator): Omit<Operator, 'passwordHash'> {
  const { passwordHash: _ignored, ...safe } = op;
  return safe;
}

export function sanitizePassenger(p: PassengerAccount): Omit<PassengerAccount, 'passwordHash'> {
  const { passwordHash: _ignored, ...safe } = p;
  return safe;
}

export function sanitizeAgent(a: TravelAgent): Omit<TravelAgent, 'passwordHash'> {
  const { passwordHash: _ignored, ...safe } = a;
  return safe;
}

export const SUSPENDED_ACCOUNT_MESSAGE =
  'Account Suspended. Your account has been suspended. Please contact the administrator for assistance.';

export function ensureChronologicalArrival(
  departureIso: string,
  arrivalIso?: string,
  durationMinutes = 180
): string {
  const depMs = new Date(departureIso).getTime();
  if (!Number.isFinite(depMs)) return arrivalIso || departureIso;
  const arrMs = arrivalIso ? new Date(arrivalIso).getTime() : NaN;
  const safeDurMs = Math.max(15, Math.round(durationMinutes || 180)) * 60_000;
  if (!Number.isFinite(arrMs) || arrMs <= depMs) {
    return new Date(depMs + safeDurMs).toISOString();
  }
  return new Date(arrMs).toISOString();
}

export function getTimeBucket(isoDate: string): TimeBucket {
  const hour = new Date(isoDate).getHours();
  if (hour < 6) return 'night'; // 12:00 AM - 6:00 AM
  if (hour < 12) return 'morning'; // 6:00 AM - 12:00 PM
  if (hour < 18) return 'afternoon'; // 12:00 PM - 6:00 PM
  return 'evening'; // 6:00 PM - 12:00 AM
}

export class SafarGoStore {
  public operators: Operator[] = [];
  public passengers: PassengerAccount[] = [];
  public agents: TravelAgent[] = [];
  public buses: RegisteredBus[] = [];
  public seatTemplates: SeatTemplate[] = [];
  public approvedRoutes: ApprovedRoute[] = [];
  public schedules: Schedule[] = [];
  public bookedSeatsMap: Record<string, string[]> = {};
  public holds: SeatHold[] = [];
  public bookings: Booking[] = [];
  public paymentOrders: PaymentOrder[] = [];
  public ledgerEntries: FinancialLedgerEntry[] = [];
  public settlements: OperatorSettlementPayout[] = [];
  public auditLogs: AdminAuditLog[] = [];
  public platformConfig: PlatformConfig = { ...DEFAULT_PLATFORM_CONFIG };
  public smartLocations: SmartLocation[] = SEED_SMART_LOCATIONS.map((l) => ({
    ...l,
    aliases: [...l.aliases],
  }));
  public reviews: Review[] = [];
  public operatorLiabilities: OperatorLiabilityRecord[] = [];
  public operatorAlerts: OperatorAlert[] = [];
  public notifications: NotificationItem[] = [];
  public tickets: SupportTicket[] = [];
  public promos: PromoCampaign[] = [];
  public rewards: RewardCatalogItem[] = [...REWARD_CATALOG];
  public sessions: AuthSession[] = [];
  public otpChallenges: OtpChallengeRecord[] = [];
  public commissionRate = 0.1;
  public syncVersion = 1;
  private lastTestOtpMap: Record<string, string> = {};
  private checkingInTickets = new Set<string>();
  private abandonedSearchLog = new Map<
    string,
    { sentAtMs: number; searchId?: string; scheduleId?: string }
  >();

  private telemetryProgress: Record<
    string,
    {
      progress01: number;
      speedKmh: number;
      overrideLat?: number;
      overrideLng?: number;
      overrideHeading?: number;
      accuracyMeters?: number;
      lastRealGpsAtMs?: number;
      seq: number;
      totalMovedMeters: number;
      trail: GeoPoint[];
    }
  > = {};
  public onTelemetryPush?: (scheduleId: string) => void;
  private sweepTimer?: NodeJS.Timeout;
  private persistenceEnabled: boolean;
  private pgInitialized = false;
  private pgPersistChain: Promise<void> = Promise.resolve();

  private applySnapshot(saved: Partial<PersistedState>): void {
    this.operators = saved.operators ?? [];
    this.passengers = saved.passengers ?? [];
    this.agents = saved.agents ?? [];
    this.buses = saved.buses ?? [];
    this.seatTemplates = saved.seatTemplates ?? [];
    this.approvedRoutes = saved.approvedRoutes ?? [];
    this.schedules = saved.schedules ?? [];
    this.bookedSeatsMap = saved.bookedSeatsMap ?? {};
    this.bookings = saved.bookings ?? [];
    this.paymentOrders = saved.paymentOrders ?? [];
    this.ledgerEntries = saved.ledgerEntries ?? [];
    this.settlements = saved.settlements ?? [];
    this.auditLogs = saved.auditLogs ?? [];
    this.platformConfig = { ...DEFAULT_PLATFORM_CONFIG, ...(saved.platformConfig ?? {}) };
    this.smartLocations =
      Array.isArray(saved.smartLocations) && saved.smartLocations.length > 0
        ? saved.smartLocations
        : SEED_SMART_LOCATIONS.map((l) => ({ ...l, aliases: [...l.aliases] }));
    this.reviews = saved.reviews ?? [];
    this.operatorLiabilities = saved.operatorLiabilities ?? [];
    this.operatorAlerts = saved.operatorAlerts ?? [];
    this.notifications = saved.notifications ?? [];
    this.tickets = saved.tickets ?? [];
    this.promos = saved.promos ?? [];
    this.rewards = saved.rewards?.length ? saved.rewards : [...REWARD_CATALOG];
    this.sessions = saved.sessions ?? [];
    this.otpChallenges = saved.otpChallenges ?? [];
    this.commissionRate =
      saved.commissionRate ?? this.platformConfig.commissionRatePct / 100;
    this.platformConfig.commissionRatePct = Math.round(this.commissionRate * 100);
    this.syncVersion = saved.syncVersion ?? 1;
  }

  public exportSnapshot(): PersistedState {
    return {
      operators: this.operators,
      passengers: this.passengers,
      agents: this.agents,
      buses: this.buses,
      seatTemplates: this.seatTemplates,
      approvedRoutes: this.approvedRoutes,
      schedules: this.schedules,
      bookedSeatsMap: this.bookedSeatsMap,
      bookings: this.bookings,
      paymentOrders: this.paymentOrders,
      ledgerEntries: this.ledgerEntries,
      settlements: this.settlements,
      auditLogs: this.auditLogs,
      platformConfig: this.platformConfig,
      smartLocations: this.smartLocations,
      reviews: this.reviews,
      operatorLiabilities: this.operatorLiabilities,
      operatorAlerts: this.operatorAlerts,
      notifications: this.notifications,
      tickets: this.tickets,
      promos: this.promos,
      rewards: this.rewards,
      sessions: this.sessions,
      otpChallenges: this.otpChallenges,
      commissionRate: this.commissionRate,
      syncVersion: this.syncVersion,
    };
  }

  constructor(options?: { enablePersistence?: boolean }) {
    this.persistenceEnabled = options?.enablePersistence ?? false;
    // Direct rigid SQL mode: when PostgreSQL is configured, do not seed/load from JSON files in constructor.
    if (this.persistenceEnabled && !isDatabaseConfigured()) {
      const saved = loadPersistedState();
      if (saved) {
        this.applySnapshot(saved);
      } else {
        savePersistedState(this.exportSnapshot());
      }
    }
  }

  public async initPersistence(): Promise<void> {
    if (!this.persistenceEnabled || !isDatabaseConfigured()) return;
    await runMigrations();

    // 1. Primary source of truth: load directly from normalized PostgreSQL entity tables
    const norm = await loadNormalizedStateFromDb();
    if (norm && norm.hasData) {
      this.applySnapshot(norm.state);
    } else {
      // 2. One-time upgrade path if migrating from v1 snapshot table (001_init) -> normalized SQL tables (002)
      const legacySnapshot = await loadSnapshotFromDb<PersistedState>();
      const localJsonBackup = loadPersistedState();
      const hasLegacyData =
        legacySnapshot &&
        legacySnapshot.payload &&
        ((legacySnapshot.payload.operators?.length || 0) > 0 ||
          (legacySnapshot.payload.passengers?.length || 0) > 0 ||
          (legacySnapshot.payload.bookings?.length || 0) > 0);
      const hasLocalJson =
        localJsonBackup &&
        ((localJsonBackup.operators?.length || 0) > 0 ||
          (localJsonBackup.passengers?.length || 0) > 0 ||
          (localJsonBackup.bookings?.length || 0) > 0);

      if (hasLegacyData && legacySnapshot?.payload) {
        this.applySnapshot(legacySnapshot.payload);
      } else if (hasLocalJson && localJsonBackup) {
        this.applySnapshot(localJsonBackup);
      }

      // Persist initial or migrated normalized entity rows transactionally into PostgreSQL
      await saveNormalizedStateToDb(this.exportSnapshot(), { force: true });
    }

    // Rehydrate active sessions from sessions table
    try {
      const dbSessions = await loadActiveSessionsFromDb();
      const existingTokens = new Set(this.sessions.map((s) => s.token));
      for (const s of dbSessions) {
        if (!existingTokens.has(s.token)) {
          this.sessions.push({
            token: s.token,
            role: s.role as AuthSession['role'],
            email: s.email,
            userId: s.userId,
            operatorId: s.operatorId,
            agentId: s.agentId,
            createdAt: s.createdAt,
          });
        }
      }
    } catch (err) {
      logger.warn('pg_session_rehydrate_failed', { error: (err as Error).message });
    }

    this.pgInitialized = true;
    createLogicalBackupCheckpoint('startup_checkpoint', this.exportSnapshot()).catch(() => {});
    logger.info('store_pg_initialized', {
      syncVersion: this.syncVersion,
      operators: this.operators.length,
      passengers: this.passengers.length,
      schedules: this.schedules.length,
      bookings: this.bookings.length,
    });
  }

  public async syncFromDbIfStale(): Promise<boolean> {
    if (!this.persistenceEnabled || !isDatabaseConfigured()) return false;
    const remote = await loadNormalizedStateFromDb();
    if (remote && remote.hasData && remote.syncVersion > this.syncVersion) {
      this.applySnapshot(remote.state);
      return true;
    }
    return false;
  }

  public async flushPersistence(): Promise<void> {
    await this.pgPersistChain;
  }

  public persist(): void {
    if (!this.persistenceEnabled) return;
    const snap = this.exportSnapshot();
    if (!isDatabaseConfigured()) {
      // Offline dev fallback only when PostgreSQL is not configured
      savePersistedState(snap);
      return;
    }
    if (this.pgInitialized) {
      const ver = this.syncVersion;
      this.pgPersistChain = this.pgPersistChain
        .then(() => saveNormalizedStateToDb(snap))
        .then(() => {})
        .catch((err) => {
          logger.error('pg_entities_persist_failed', {
            syncVersion: ver,
            error: (err as Error).message,
          });
        });
    }
  }

  private bumpSync(): void {
    this.syncVersion++;
    this.persist();
  }

  private issueSession(
    role: AuthSession['role'],
    email: string,
    ids: { userId?: string; operatorId?: string; agentId?: string }
  ): AuthSession {
    const session: AuthSession = {
      token: `sg_${role}_${uuidv4().replace(/-/g, '')}`,
      role,
      email,
      userId: ids.userId,
      operatorId: ids.operatorId,
      agentId: ids.agentId,
      createdAt: new Date().toISOString(),
    };
    this.sessions.push(session);
    this.persist();
    if (this.persistenceEnabled && isDatabaseConfigured()) {
      upsertSessionInDb(session).catch((err) =>
        logger.warn('session_db_upsert_failed', { error: (err as Error).message })
      );
    }
    return session;
  }

  public getSessionState(token?: string): {
    session?: AuthSession;
    suspended?: boolean;
    rejected?: boolean;
    message?: string;
  } {
    if (!token) return {};
    const session = this.sessions.find((s) => s.token === token);
    if (!session) return {};
    if (session.role === 'passenger' && session.userId) {
      const pax = this.passengers.find((p) => p.id === session.userId);
      if (pax?.accountStatus === 'suspended') {
        return { suspended: true, message: SUSPENDED_ACCOUNT_MESSAGE };
      }
      if (pax?.accountStatus === 'rejected') {
        return { rejected: true, message: 'Your account application was rejected by the administrator.' };
      }
    }
    if (session.role === 'operator' && session.operatorId) {
      const op = this.operators.find((o) => o.id === session.operatorId);
      if (op?.accountStatus === 'suspended') {
        return { suspended: true, message: SUSPENDED_ACCOUNT_MESSAGE };
      }
      if (op?.accountStatus === 'rejected') {
        return { rejected: true, message: 'Your operator application was rejected by the administrator.' };
      }
    }
    if (session.role === 'agent' && session.agentId) {
      const ag = this.agents.find((a) => a.id === session.agentId);
      if (ag?.accountStatus === 'suspended') {
        return { suspended: true, message: SUSPENDED_ACCOUNT_MESSAGE };
      }
      if (ag?.accountStatus === 'rejected') {
        return { rejected: true, message: 'Your agent account was rejected by the administrator.' };
      }
    }
    return { session };
  }

  public getSession(token?: string): AuthSession | undefined {
    return this.getSessionState(token).session;
  }

  public revokeSession(token: string): void {
    this.sessions = this.sessions.filter((s) => s.token !== token);
    this.persist();
    if (this.persistenceEnabled && isDatabaseConfigured()) {
      deleteSessionFromDb(token).catch((err) =>
        logger.warn('session_db_delete_failed', { error: (err as Error).message })
      );
    }
  }

  public getLastOtpForTest(
    target: string,
    purpose?: OtpChallengeRecord['purpose']
  ): string | undefined {
    const clean = target.trim().toLowerCase();
    if (purpose) {
      return this.lastTestOtpMap[`${purpose}:${clean}`] ?? this.lastTestOtpMap[`${purpose}:${target.trim()}`];
    }
    const exact = Object.entries(this.lastTestOtpMap).find(
      ([k]) => k.endsWith(`:${clean}`) || k.endsWith(`:${target.trim()}`)
    );
    return exact?.[1];
  }

  private findPassengerByIdentifier(identifier: string): PassengerAccount | undefined {
    const trimmed = identifier.trim();
    const lower = trimmed.toLowerCase();
    if (lower.includes('@')) {
      return this.passengers.find((p) => p.email.toLowerCase() === lower);
    }
    const normalized = normalizePhoneNumber(trimmed, 'IN');
    const normalizedSa = normalizePhoneNumber(trimmed, 'SA');
    const digitsOnly = trimmed.replace(/\D/g, '');
    const digitsTrimmed = digitsOnly.replace(/^0+/, '');
    return this.passengers.find((p) => {
      if (
        (normalized.valid &&
          (p.phoneE164 === normalized.e164 ||
            normalizePhoneNumber(p.phone, 'IN').e164 === normalized.e164)) ||
        (normalizedSa.valid &&
          (p.phoneE164 === normalizedSa.e164 ||
            normalizePhoneNumber(p.phone, 'SA').e164 === normalizedSa.e164))
      ) {
        return true;
      }
      const pDigits = (p.phoneE164 || p.phone).replace(/\D/g, '');
      return Boolean(
        digitsTrimmed &&
          pDigits &&
          (pDigits === digitsOnly ||
            pDigits.endsWith(digitsOnly) ||
            pDigits.endsWith(digitsTrimmed))
      );
    });
  }

  // --- PLATFORM-WIDE PHONE NUMBER UNIQUENESS (ONE PHONE = ONE ACCOUNT) ---
  private assertPhoneNotRegisteredAcrossAccounts(
    phoneRaw: string,
    countryCode: string = 'IN',
    excludeAccountId?: string
  ): string {
    const region = ((countryCode || 'IN').toUpperCase() || 'IN') as CountryCode;
    const parsed = normalizePhoneNumber(phoneRaw, region);
    if (!parsed.valid) {
      throw new Error('Please enter a valid mobile number (international format).');
    }
    const targetE164 = parsed.e164;

    const dupPax = this.passengers.find((p) => {
      if (p.id === excludeAccountId) return false;
      if (p.accountStatus === 'pending_verification' && !p.mobileVerified && !p.emailVerified) return false;
      const paxE164 =
        p.phoneE164 || normalizePhoneNumber(p.phone || '', (p.countryCode as CountryCode) || 'SA').e164;
      return paxE164 === targetE164;
    });
    if (dupPax) {
      throw new Error('This mobile number is already registered with another SafarGo Customer account.');
    }

    const dupOp = this.operators.find((o) => {
      if (o.id === excludeAccountId) return false;
      if (!o.phone) return false;
      return normalizePhoneNumber(o.phone, 'IN').e164 === targetE164;
    });
    if (dupOp) {
      throw new Error('This mobile number is already registered with a SafarGo Operator account.');
    }

    const dupAgent = this.agents.find((a) => {
      if (a.id === excludeAccountId) return false;
      if (!a.phone) return false;
      return normalizePhoneNumber(a.phone, 'IN').e164 === targetE164;
    });
    if (dupAgent) {
      throw new Error('This mobile number is already registered with a SafarGo Travel Agent account.');
    }

    return targetE164;
  }

  public get isPersistenceEnabled(): boolean {
    return this.persistenceEnabled;
  }

  private assertMandatoryCustomerDetails(input: {
    passengerName?: string;
    passengerEmail?: string;
    passengerPhone?: string;
    seatPassengers?: SeatPassengerInfo[];
  }): void {
    const name = (input.passengerName || '').trim();
    const email = (input.passengerEmail || '').trim();
    const phone = (input.passengerPhone || '').trim();
    if (name.length < 2) {
      throw new Error('Customer full name is required (at least 2 characters).');
    }
    if (!phone || (!normalizePhoneNumber(phone, 'IN').valid && phone.replace(/\D/g, '').length < 8)) {
      throw new Error('A valid customer mobile number is required before payment.');
    }
    if (!email || !isValidEmailAddress(email)) {
      throw new Error('A valid customer email address is required before payment.');
    }
    if (Array.isArray(input.seatPassengers)) {
      for (const sp of input.seatPassengers) {
        if (!sp.name || sp.name.trim().length < 2) {
          throw new Error(`Passenger full name is required for Seat ${sp.seat}.`);
        }
        const spEmail = (sp.email || '').trim();
        if (!spEmail || !isValidEmailAddress(spEmail)) {
          throw new Error(`A valid email address is required for Seat ${sp.seat}.`);
        }
        const spPhone = (sp.phone || '').trim();
        if (!spPhone || (!normalizePhoneNumber(spPhone, 'IN').valid && spPhone.replace(/\D/g, '').length < 8)) {
          throw new Error(`A valid mobile number is required for Seat ${sp.seat}.`);
        }
        if (sp.age !== undefined && String(sp.age).trim() !== '') {
          const n = Number(sp.age);
          if (!Number.isFinite(n) || n < 1 || n > 120) {
            throw new Error(`Valid age (1-120) is required for Seat ${sp.seat}.`);
          }
        }
      }
    }
  }

  // --- PASSENGER ACCOUNTS & AUTH ---
  public async registerPassenger(input: {
    name: string;
    email: string;
    phone: string;
    password: string;
    countryCode?: string;
    requireOtp?: boolean;
    otpChannel?: 'sms' | 'email';
  }) {
    const cleanName = (input.name || '').trim();
    const cleanEmail = (input.email || '').trim().toLowerCase();
    const rawPhone = (input.phone || '').trim();
    const region = ((input.countryCode || 'IN').toUpperCase() || 'IN') as CountryCode;

    if (!cleanName || cleanName.length < 2) {
      throw new Error('Please enter your full name (at least 2 characters).');
    }
    if (!cleanEmail || !isValidEmailAddress(cleanEmail)) {
      throw new Error('Please enter a valid email address.');
    }

    const phoneParsed = normalizePhoneNumber(rawPhone, region);
    if (!rawPhone || !phoneParsed.valid) {
      throw new Error(
        `Please enter a valid mobile number (${
          region === 'IN'
            ? '+91 98765 43210'
            : region === 'SA'
              ? '+966 5X XXX XXXX'
              : 'international format'
        }).`
      );
    }

    if (input.requireOtp) {
      const pwErr = validateStrongPassword(input.password);
      if (pwErr) throw new Error(pwErr);
    } else if (!input.password || input.password.length < 4) {
      throw new Error('Password must be at least 4 characters.');
    }

    const existingEmail = this.passengers.find((p) => p.email.toLowerCase() === cleanEmail);
    // Enforce 1 phone = 1 account across Customer, Operator, and Travel Agent roles
    this.assertPhoneNotRegisteredAcrossAccounts(
      phoneParsed.e164,
      region,
      existingEmail?.accountStatus === 'pending_verification' ? existingEmail.id : undefined
    );

    const existingPhone = this.passengers.find(
      (p) => (p.phoneE164 || normalizePhoneNumber(p.phone, 'SA').e164) === phoneParsed.e164
    );

    // If an active account already owns either email or phone, reject duplicates
    if (existingEmail && existingEmail.accountStatus !== 'pending_verification') {
      throw new Error('An account with this email address already exists.');
    }
    if (
      existingPhone &&
      existingPhone.accountStatus !== 'pending_verification' &&
      existingPhone.id !== existingEmail?.id
    ) {
      throw new Error('An account with this mobile number already exists.');
    }

    let passenger: PassengerAccount;
    if (
      input.requireOtp &&
      existingEmail &&
      existingEmail.accountStatus === 'pending_verification'
    ) {
      // Update pending registration and re-issue fresh OTP
      existingEmail.name = cleanName;
      existingEmail.phone = phoneParsed.e164;
      existingEmail.phoneE164 = phoneParsed.e164;
      existingEmail.countryCode = phoneParsed.countryCode;
      existingEmail.passwordHash = hashPassword(input.password);
      passenger = existingEmail;
    } else if (
      input.requireOtp &&
      existingPhone &&
      existingPhone.accountStatus === 'pending_verification'
    ) {
      existingPhone.name = cleanName;
      existingPhone.email = cleanEmail;
      existingPhone.passwordHash = hashPassword(input.password);
      existingPhone.countryCode = phoneParsed.countryCode;
      passenger = existingPhone;
    } else {
      passenger = {
        id: `pax-${uuidv4().slice(0, 8)}`,
        name: cleanName,
        email: cleanEmail,
        phone: phoneParsed.e164,
        phoneE164: phoneParsed.e164,
        countryCode: phoneParsed.countryCode,
        mobileVerified: !input.requireOtp,
        emailVerified: false,
        accountStatus: input.requireOtp ? 'pending_verification' : 'active',
        passwordHash: hashPassword(input.password),
        points: 0,
        lifetimePoints: 0,
        tier: 'Silver',
        claimedRewards: [],
        history: [],
        createdAt: new Date().toISOString(),
      };
      this.passengers.unshift(passenger);
    }

    if (input.requireOtp) {
      const useEmailOtpForSignup =
        input.otpChannel === 'email' || (this.persistenceEnabled && !isTwilioSmsEnabled());

      if (useEmailOtpForSignup) {
        const emailOtp = await this.requestOtp({
          target: cleanEmail,
          channel: 'email',
          purpose: 'register_mobile',
          accountId: passenger.id,
          role: 'passenger',
          bypassCooldown: true,
        });
        this.bumpSync();
        return {
          verificationRequired: true,
          otpChannel: 'email' as const,
          otpTarget: cleanEmail,
          maskedTarget: emailOtp.maskedTarget,
          passenger: sanitizePassenger(passenger),
          phone: phoneParsed.e164,
          email: cleanEmail,
          maskedPhone: maskTarget(phoneParsed.e164, 'sms'),
          maskedEmail: emailOtp.maskedTarget,
          expiresInSeconds: emailOtp.expiresInSeconds,
          resendAfterSeconds: emailOtp.resendAfterSeconds,
        };
      }

      const mobileOtp = await this.requestOtp({
        target: phoneParsed.e164,
        channel: 'sms',
        purpose: 'register_mobile',
        accountId: passenger.id,
        role: 'passenger',
        bypassCooldown: true,
      });
      await this.requestOtp({
        target: cleanEmail,
        channel: 'email',
        purpose: 'verify_email',
        accountId: passenger.id,
        role: 'passenger',
        bypassCooldown: true,
      });
      this.bumpSync();
      return {
        verificationRequired: true,
        otpChannel: 'sms' as const,
        otpTarget: phoneParsed.e164,
        maskedTarget: mobileOtp.maskedTarget,
        passenger: sanitizePassenger(passenger),
        phone: phoneParsed.e164,
        email: cleanEmail,
        maskedPhone: mobileOtp.maskedTarget,
        maskedEmail: maskTarget(cleanEmail, 'email'),
        expiresInSeconds: mobileOtp.expiresInSeconds,
        resendAfterSeconds: mobileOtp.resendAfterSeconds,
      };
    }

    const session = this.issueSession('passenger', cleanEmail, { userId: passenger.id });
    this.addNotification(
      passenger.id,
      'Welcome to SafarGo!',
      'Your passenger account is active. Book rides to earn SafarGo Loyalty Points.',
      'loyalty'
    );
    this.bumpSync();
    return { token: session.token, passenger: sanitizePassenger(passenger) };
  }

  public async updatePendingPassengerPhone(
    email: string,
    newPhone: string,
    countryCode: string = 'IN'
  ) {
    const cleanEmail = email.trim().toLowerCase();
    const pax = this.passengers.find((p) => p.email.toLowerCase() === cleanEmail);
    if (!pax) {
      throw new Error('Pending registration account not found.');
    }
    const parsed = normalizePhoneNumber(newPhone, (countryCode.toUpperCase() || 'IN') as CountryCode);
    if (!parsed.valid) {
      throw new Error('Please enter a valid mobile number.');
    }
    this.assertPhoneNotRegisteredAcrossAccounts(parsed.e164, countryCode, pax.id);
    pax.phone = parsed.e164;
    pax.phoneE164 = parsed.e164;
    pax.countryCode = parsed.countryCode;
    pax.mobileVerified = false;
    const useEmailOtp = this.persistenceEnabled && !isTwilioSmsEnabled();
    const otpRes = await this.requestOtp({
      target: useEmailOtp ? pax.email.toLowerCase() : parsed.e164,
      channel: useEmailOtp ? 'email' : 'sms',
      purpose: 'register_mobile',
      accountId: pax.id,
      role: 'passenger',
      bypassCooldown: true,
    });
    this.bumpSync();
    return {
      passenger: sanitizePassenger(pax),
      phone: parsed.e164,
      otpChannel: otpRes.channel,
      otpTarget: otpRes.target,
      maskedPhone: otpRes.maskedTarget,
      expiresInSeconds: otpRes.expiresInSeconds,
      resendAfterSeconds: otpRes.resendAfterSeconds,
    };
  }

  public async requestOtp(input: {
    target: string;
    channel?: 'sms' | 'email';
    purpose: OtpChallengeRecord['purpose'];
    accountId?: string;
    role?: 'passenger' | 'operator';
    countryCode?: string;
    bypassCooldown?: boolean;
  }) {
    const raw = (input.target || '').trim();
    let inferredChannel: 'sms' | 'email' =
      input.channel || (raw.includes('@') ? 'email' : 'sms');

    // When Twilio SMS OTP is disabled in runtime, automatically route SMS requests to Email OTP
    if (inferredChannel === 'sms' && this.persistenceEnabled && !isTwilioSmsEnabled()) {
      inferredChannel = 'email';
    }

    let normalizedTarget = raw.toLowerCase();
    let effectivePurpose = input.purpose;
    let effectiveAccountId = input.accountId;
    let effectiveRole = input.role;

    if (inferredChannel === 'email' && !normalizedTarget.includes('@')) {
      const region = ((input.countryCode || 'IN').toUpperCase() || 'IN') as CountryCode;
      const parsedPhone = normalizePhoneNumber(raw, region);
      const lookupPhone = parsedPhone.valid ? parsedPhone.e164 : raw;
      const matchedPax =
        (effectiveAccountId && this.passengers.find((p) => p.id === effectiveAccountId)) ||
        this.findPassengerByIdentifier(lookupPhone);
      const matchedOp =
        (effectiveAccountId && this.operators.find((o) => o.id === effectiveAccountId)) ||
        this.operators.find(
          (o) =>
            (o.phone &&
              (normalizePhoneNumber(o.phone, region).e164 === lookupPhone ||
                normalizePhoneNumber(o.phone, 'SA').e164 === lookupPhone)) ||
            o.code.toLowerCase() === normalizedTarget
        );

      if (effectivePurpose === 'operator_login_otp' && matchedOp) {
        normalizedTarget = (matchedOp.loginEmail || matchedOp.contactEmail || '').toLowerCase();
        effectiveAccountId = matchedOp.id;
        effectiveRole = 'operator';
      } else if (matchedPax && effectivePurpose !== 'operator_login_otp') {
        normalizedTarget = matchedPax.email.toLowerCase();
        effectiveAccountId = matchedPax.id;
        effectiveRole = 'passenger';
      } else if (matchedOp && (effectivePurpose === 'login_otp' || effectivePurpose === 'reset_password')) {
        normalizedTarget = (matchedOp.loginEmail || matchedOp.contactEmail || '').toLowerCase();
        effectivePurpose = effectivePurpose === 'login_otp' ? 'operator_login_otp' : effectivePurpose;
        effectiveAccountId = matchedOp.id;
        effectiveRole = 'operator';
      } else if (!normalizedTarget.includes('@')) {
        const err = new Error('No SafarGo account with a verified email was found for that mobile number.');
        (err as any).status = 404;
        throw err;
      }
    }

    if (inferredChannel === 'sms') {
      const parsed = normalizePhoneNumber(
        raw,
        ((input.countryCode || 'IN').toUpperCase() || 'IN') as CountryCode
      );
      if (!parsed.valid) {
        throw new Error('Please provide a valid mobile number for SMS verification.');
      }
      normalizedTarget = parsed.e164;
    } else if (!isValidEmailAddress(normalizedTarget)) {
      throw new Error('Please provide a valid email address.');
    }

    if (
      inferredChannel === 'sms' &&
      (effectivePurpose === 'register_mobile' || effectivePurpose === 'operator_signup')
    ) {
      this.assertPhoneNotRegisteredAcrossAccounts(
        normalizedTarget,
        input.countryCode || 'IN',
        effectiveAccountId
      );
    }

    if (inferredChannel === 'email' && effectivePurpose === 'operator_signup') {
      const existingOp = this.operators.find(
        (o) => (o.loginEmail || o.contactEmail || '').toLowerCase() === normalizedTarget
      );
      if (existingOp) {
        throw new Error(`An operator account with login ${normalizedTarget} already exists.`);
      }
    }

    if (effectivePurpose === 'login_otp' && !effectiveAccountId) {
      const matchedOp =
        inferredChannel === 'email'
          ? this.operators.find(
              (o) =>
                (o.loginEmail || o.contactEmail || '').toLowerCase() === normalizedTarget
            )
          : undefined;
      const matchedPax = this.findPassengerByIdentifier(normalizedTarget);
      if (matchedOp && !matchedPax) {
        if (matchedOp.accountStatus === 'suspended') {
          const err = new Error(SUSPENDED_ACCOUNT_MESSAGE);
          (err as any).status = 403;
          (err as any).code = 'ACCOUNT_SUSPENDED';
          throw err;
        }
        if (matchedOp.accountStatus === 'pending' || !matchedOp.verified) {
          const err = new Error(
            'Operator account is pending Admin approval. Ask Admin to approve your account first.'
          );
          (err as any).status = 403;
          throw err;
        }
        effectivePurpose = 'operator_login_otp';
        effectiveAccountId = matchedOp.id;
        effectiveRole = 'operator';
      } else if (matchedPax) {
        effectiveAccountId = matchedPax.id;
        effectiveRole = 'passenger';
      } else {
        const err = new Error('No SafarGo account found with that mobile number or email.');
        (err as any).status = 404;
        throw err;
      }
    } else if (effectivePurpose === 'operator_login_otp' && !effectiveAccountId) {
      const matchedOp =
        inferredChannel === 'email'
          ? this.operators.find(
              (o) =>
                (o.loginEmail || o.contactEmail || '').toLowerCase() === normalizedTarget ||
                o.code.toLowerCase() === normalizedTarget
            )
          : this.operators.find(
              (o) => o.phone && normalizePhoneNumber(o.phone, 'SA').e164 === normalizedTarget
            );
      if (!matchedOp) {
        const err = new Error('No SafarGo operator account found for that email or phone.');
        (err as any).status = 404;
        throw err;
      }
      if (matchedOp.accountStatus === 'suspended') {
        const err = new Error(SUSPENDED_ACCOUNT_MESSAGE);
        (err as any).status = 403;
        (err as any).code = 'ACCOUNT_SUSPENDED';
        throw err;
      }
      effectiveAccountId = matchedOp.id;
      effectiveRole = 'operator';
      if (inferredChannel === 'email') {
        normalizedTarget = (
          matchedOp.loginEmail ||
          matchedOp.contactEmail ||
          normalizedTarget
        ).toLowerCase();
      }
    }

    const now = Date.now();
    const existing = this.otpChallenges.find(
      (c) => c.target === normalizedTarget && c.purpose === effectivePurpose
    );

    if (existing) {
      if (!input.bypassCooldown && existing.resendAvailableAtMs > now) {
        const waitSec = Math.ceil((existing.resendAvailableAtMs - now) / 1000);
        const err = new Error(`Please wait ${waitSec}s before requesting another code.`);
        (err as any).status = 429;
        throw err;
      }
      if (now - existing.windowStartAtMs < 15 * 60_000) {
        if (!input.bypassCooldown && existing.sendCountWindow >= 15) {
          const err = new Error('Too many OTP requests. Please wait 15 minutes before trying again.');
          (err as any).status = 429;
          throw err;
        }
      } else {
        existing.windowStartAtMs = now;
        existing.sendCountWindow = 0;
      }
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const salt = crypto.randomBytes(8).toString('hex');
    const expiresAtMs = now + 5 * 60_000;
    const resendAvailableAtMs = now + 30_000;

    if (existing) {
      existing.codeHash = hashOtpCode(otpCode, salt);
      existing.salt = salt;
      existing.channel = inferredChannel;
      existing.attemptsLeft = 5;
      existing.sendCountWindow += 1;
      existing.resendAvailableAtMs = resendAvailableAtMs;
      existing.expiresAtMs = expiresAtMs;
      existing.verifiedAt = undefined;
      existing.resetToken = undefined;
      existing.resetTokenExpiresAtMs = undefined;
      if (effectiveAccountId) existing.accountId = effectiveAccountId;
      if (effectiveRole) existing.role = effectiveRole;
    } else {
      this.otpChallenges.unshift({
        id: `otp-${uuidv4().slice(0, 8)}`,
        target: normalizedTarget,
        channel: inferredChannel,
        purpose: effectivePurpose,
        codeHash: hashOtpCode(otpCode, salt),
        salt,
        attemptsLeft: 5,
        sendCountWindow: 1,
        windowStartAtMs: now,
        resendAvailableAtMs,
        expiresAtMs,
        accountId: effectiveAccountId,
        role: effectiveRole,
      });
    }

    this.lastTestOtpMap[`${effectivePurpose}:${normalizedTarget}`] = otpCode;

    const provider = await dispatchVerificationCode({
      channel: inferredChannel,
      target: normalizedTarget,
      purpose: effectivePurpose,
      code: otpCode,
      expiresAt: new Date(expiresAtMs).toISOString(),
      writeSandbox: this.persistenceEnabled,
    });
    const activeChallenge = this.otpChallenges.find(
      (c) => c.target === normalizedTarget && c.purpose === effectivePurpose
    );
    if (activeChallenge) {
      activeChallenge.provider = provider;
    }
    this.persist();

    return {
      ok: true,
      target: normalizedTarget,
      maskedTarget: maskTarget(normalizedTarget, inferredChannel),
      channel: inferredChannel,
      purpose: effectivePurpose,
      provider,
      expiresInSeconds: 300,
      resendAfterSeconds: 30,
    };
  }

  public async verifyOtp(input: {
    target: string;
    purpose: OtpChallengeRecord['purpose'];
    code: string;
    countryCode?: string;
  }) {
    const rawTarget = (input.target || '').trim();
    const isEmail = rawTarget.includes('@');
    let lookupTarget = rawTarget.toLowerCase();
    if (!isEmail) {
      const parsed = normalizePhoneNumber(
        rawTarget,
        ((input.countryCode || 'IN').toUpperCase() || 'IN') as CountryCode
      );
      if (parsed.valid) lookupTarget = parsed.e164;
    }

    let challenge = this.otpChallenges.find(
      (c) => c.target === lookupTarget && c.purpose === input.purpose
    );
    if (!challenge && !isEmail) {
      const paxByPhone = this.findPassengerByIdentifier(lookupTarget);
      const opByPhone = this.operators.find(
        (o) =>
          o.phone &&
          (normalizePhoneNumber(o.phone, 'IN').e164 === lookupTarget ||
            normalizePhoneNumber(o.phone, 'SA').e164 === lookupTarget)
      );
      const fallbackAccountId = paxByPhone?.id || opByPhone?.id;
      if (fallbackAccountId) {
        challenge = this.otpChallenges.find(
          (c) => c.accountId === fallbackAccountId && c.purpose === input.purpose
        );
      }
    }
    if (!challenge) {
      const err = new Error('No active verification request found. Please request a new code.');
      (err as any).status = 404;
      throw err;
    }
    if (challenge.expiresAtMs < Date.now()) {
      const err = new Error('Verification code has expired. Please request a new code.');
      (err as any).status = 410;
      throw err;
    }
    if (challenge.attemptsLeft <= 0) {
      const err = new Error('Too many invalid attempts. Please request a new verification code.');
      (err as any).status = 429;
      throw err;
    }

    const cleanCode = (input.code || '').replace(/\s+/g, '');
    let codeMatches = false;
    if (challenge.provider === 'twilio_verify') {
      if (/^\d{4,10}$/.test(cleanCode)) {
        codeMatches = await checkTwilioVerificationCode(lookupTarget, cleanCode);
      }
    } else {
      codeMatches =
        /^\d{6}$/.test(cleanCode) && verifyOtpHash(cleanCode, challenge.salt, challenge.codeHash);
    }

    if (!codeMatches) {
      challenge.attemptsLeft -= 1;
      this.persist();
      const err = new Error(
        challenge.attemptsLeft > 0
          ? `Invalid verification code. ${challenge.attemptsLeft} attempt${challenge.attemptsLeft === 1 ? '' : 's'} remaining.`
          : 'Too many invalid attempts. Please request a new code.'
      );
      (err as any).status = challenge.attemptsLeft > 0 ? 400 : 429;
      throw err;
    }

    challenge.verifiedAt = new Date().toISOString();

    if (input.purpose === 'register_mobile') {
      const pax =
        (challenge.accountId && this.passengers.find((p) => p.id === challenge.accountId)) ||
        this.findPassengerByIdentifier(lookupTarget);
      if (!pax) {
        throw new Error('Customer account not found.');
      }
      this.assertPhoneNotRegisteredAcrossAccounts(
        pax.phoneE164 || pax.phone,
        pax.countryCode || input.countryCode || 'IN',
        pax.id
      );
      pax.accountStatus = 'active';
      if (challenge.channel === 'email') {
        pax.emailVerified = true;
      } else {
        pax.mobileVerified = true;
      }
      const session = this.issueSession('passenger', pax.email, { userId: pax.id });
      this.addNotification(
        pax.id,
        'Welcome to SafarGo!',
        challenge.channel === 'email'
          ? 'Your email address is verified and your SafarGo account is active.'
          : 'Your mobile number is verified and your SafarGo account is active.',
        'loyalty'
      );
      this.bumpSync();
      return {
        verified: true,
        channel: challenge.channel,
        token: session.token,
        role: 'passenger' as const,
        passenger: sanitizePassenger(pax),
      };
    }

    if (input.purpose === 'verify_email') {
      const pax =
        (challenge.accountId && this.passengers.find((p) => p.id === challenge.accountId)) ||
        this.passengers.find((p) => p.email.toLowerCase() === lookupTarget);
      if (!pax) {
        throw new Error('Customer account not found.');
      }
      pax.emailVerified = true;
      this.bumpSync();
      return {
        verified: true,
        passenger: sanitizePassenger(pax),
      };
    }

    if (input.purpose === 'login_otp') {
      const pax =
        (challenge.accountId && this.passengers.find((p) => p.id === challenge.accountId)) ||
        this.findPassengerByIdentifier(lookupTarget);
      if (!pax) {
        throw new Error('No customer account matches that identifier.');
      }
      pax.accountStatus = 'active';
      if (challenge.channel === 'email') {
        pax.emailVerified = true;
      } else {
        pax.mobileVerified = true;
      }
      const session = this.issueSession('passenger', pax.email, { userId: pax.id });
      this.bumpSync();
      return {
        verified: true,
        token: session.token,
        role: 'passenger' as const,
        passenger: sanitizePassenger(pax),
      };
    }

    if (input.purpose === 'operator_login_otp') {
      const op =
        (challenge.accountId && this.operators.find((o) => o.id === challenge.accountId)) ||
        this.operators.find(
          (o) =>
            (o.loginEmail || o.contactEmail || '').toLowerCase() === lookupTarget ||
            (o.phone && normalizePhoneNumber(o.phone, 'SA').e164 === lookupTarget)
        );
      if (!op) {
        throw new Error('Operator account not found.');
      }
      if (op.accountStatus === 'suspended') {
        const err = new Error(SUSPENDED_ACCOUNT_MESSAGE);
        (err as any).status = 403;
        (err as any).code = 'ACCOUNT_SUSPENDED';
        throw err;
      }
      if (challenge.channel === 'sms') {
        op.mobileVerified = true;
      }
      const session = this.issueSession('operator', op.loginEmail || op.contactEmail || lookupTarget, {
        operatorId: op.id,
      });
      const mySchedules = this.schedules.filter((s) => s.operatorId === op.id);
      const myBuses = mySchedules.slice(0, 20).map((s) => this.getBusTelemetry(s.id));
      this.bumpSync();
      return {
        verified: true,
        role: 'operator' as const,
        token: session.token,
        operator: sanitizeOperator(op),
        schedules: mySchedules,
        buses: myBuses,
      };
    }

    if (input.purpose === 'operator_signup') {
      if (challenge.channel === 'sms') {
        this.assertPhoneNotRegisteredAcrossAccounts(lookupTarget, input.countryCode || 'IN');
      }
      const proofToken = `opv_${uuidv4().replace(/-/g, '')}`;
      challenge.verificationProofToken = proofToken;
      challenge.verificationProofExpiresAtMs = Date.now() + 15 * 60_000;
      this.persist();
      return {
        verified: true,
        channel: challenge.channel,
        verificationProofToken: proofToken,
        ...(challenge.channel === 'email' ? { email: lookupTarget } : { phone: lookupTarget }),
      };
    }

    // reset_password
    const resetToken = `rst_${uuidv4().replace(/-/g, '')}`;
    challenge.resetToken = resetToken;
    challenge.resetTokenExpiresAtMs = Date.now() + 10 * 60_000;
    this.persist();
    return {
      verified: true,
      resetToken,
      target: lookupTarget,
      role: challenge.role || 'passenger',
    };
  }

  public async forgotPassword(input: {
    identifier: string;
    rolePreference?: 'passenger' | 'operator';
    countryCode?: string;
    otpChannel?: 'sms' | 'email';
  }) {
    const cleanId = (input.identifier || '').trim();
    if (!cleanId) {
      throw new Error('Please enter your registered mobile number or email address.');
    }
    const lower = cleanId.toLowerCase();

    if (input.rolePreference === 'operator') {
      const op = this.operators.find(
        (o) =>
          (o.loginEmail || o.contactEmail || '').toLowerCase() === lower ||
          o.code.toLowerCase() === lower
      );
      if (!op) {
        throw new Error('No SafarGo operator account found with that email or code.');
      }
      const targetEmail = (op.loginEmail || op.contactEmail || '').toLowerCase();
      if (!targetEmail) {
        throw new Error('Operator account does not have a recovery email configured.');
      }
      const otpRes = await this.requestOtp({
        target: targetEmail,
        channel: 'email',
        purpose: 'reset_password',
        accountId: op.id,
        role: 'operator',
      });
      return { ...otpRes, role: 'operator' as const };
    }

    // Customer first, fallback operator unless passenger-only
    const pax = this.findPassengerByIdentifier(cleanId);
    if (pax) {
      const isEmail = cleanId.includes('@');
      const forceEmail = input.otpChannel === 'email' || (this.persistenceEnabled && !isTwilioSmsEnabled());
      const useEmail = isEmail || forceEmail;
      const target = useEmail ? pax.email.toLowerCase() : (pax.phoneE164 || pax.phone);
      const channel: 'sms' | 'email' = useEmail ? 'email' : 'sms';
      const otpRes = await this.requestOtp({
        target,
        channel,
        purpose: 'reset_password',
        accountId: pax.id,
        role: 'passenger',
        countryCode: input.countryCode || pax.countryCode || 'IN',
      });
      return { ...otpRes, role: 'passenger' as const };
    }

    if (!input.rolePreference) {
      const op = this.operators.find(
        (o) =>
          (o.loginEmail || o.contactEmail || '').toLowerCase() === lower ||
          o.code.toLowerCase() === lower
      );
      if (op) {
        const targetEmail = (op.loginEmail || op.contactEmail || '').toLowerCase();
        const otpRes = await this.requestOtp({
          target: targetEmail,
          channel: 'email',
          purpose: 'reset_password',
          accountId: op.id,
          role: 'operator',
        });
        return { ...otpRes, role: 'operator' as const };
      }
    }

    throw new Error('No SafarGo account found with that mobile number or email.');
  }

  public resetPassword(input: {
    target: string;
    resetToken: string;
    newPassword: string;
  }) {
    const pwErr = validateStrongPassword(input.newPassword);
    if (pwErr) throw new Error(pwErr);

    const lookupTarget = input.target.includes('@')
      ? input.target.trim().toLowerCase()
      : normalizePhoneNumber(input.target, 'IN').e164;

    const challenge = this.otpChallenges.find(
      (c) =>
        c.target === lookupTarget &&
        c.purpose === 'reset_password' &&
        c.resetToken === input.resetToken
    );
    if (!challenge || !challenge.resetTokenExpiresAtMs) {
      const err = new Error('Invalid or expired password reset session. Please verify again.');
      (err as any).status = 400;
      throw err;
    }
    if (challenge.resetTokenExpiresAtMs < Date.now()) {
      const err = new Error('Password reset token has expired. Please start over.');
      (err as any).status = 410;
      throw err;
    }

    const nextHash = hashPassword(input.newPassword);
    if (challenge.role === 'operator') {
      const op =
        this.operators.find((o) => o.id === challenge.accountId) ||
        this.operators.find(
          (o) => (o.loginEmail || o.contactEmail || '').toLowerCase() === lookupTarget
        );
      if (!op) throw new Error('Operator account not found.');
      op.passwordHash = nextHash;
      this.sessions = this.sessions.filter((s) => s.operatorId !== op.id);
    } else {
      const pax =
        this.passengers.find((p) => p.id === challenge.accountId) ||
        this.findPassengerByIdentifier(lookupTarget);
      if (!pax) throw new Error('Customer account not found.');
      pax.passwordHash = nextHash;
      pax.accountStatus = 'active';
      this.sessions = this.sessions.filter((s) => s.userId !== pax.id);
    }

    challenge.resetToken = undefined;
    challenge.resetTokenExpiresAtMs = undefined;
    this.bumpSync();
    return { ok: true, role: challenge.role || 'passenger' };
  }

  public getAuthProfile(session: AuthSession) {
    if (session.role === 'passenger' && session.userId) {
      const pax = this.getPassengerById(session.userId);
      if (!pax) throw new Error('Passenger account not found.');
      return { role: 'passenger' as const, passenger: sanitizePassenger(pax) };
    }
    if (session.role === 'operator' && session.operatorId) {
      const op = this.operators.find((o) => o.id === session.operatorId);
      if (!op) throw new Error('Operator account not found.');
      this.autoCompleteElapsedTrips();
      const mySchedules = this.schedules
        .filter((s) => s.operatorId === op.id)
        .map((s) => this.enrichOperatorSchedule(s));
      const myBuses = mySchedules
        .filter((s) => !['completed', 'cancelled', 'draft', 'expired'].includes(s.lifecycleState || ''))
        .slice(0, 20)
        .map((s) => this.getBusTelemetry(s.id));
      return {
        role: 'operator' as const,
        operator: sanitizeOperator(op),
        schedules: mySchedules,
        buses: myBuses,
      };
    }
    if (session.role === 'agent' && session.agentId) {
      const agent = this.agents.find((a) => a.id === session.agentId);
      if (!agent) throw new Error('Agent account not found.');
      return { role: 'agent' as const, agent: sanitizeAgent(agent) };
    }
    return { role: session.role, email: session.email };
  }

  public async loginPassengerWithOtp(
    identifier: string,
    password: string,
    requireSmsOtp = false,
    otpChannel?: 'sms' | 'email'
  ) {
    const cleanId = (identifier || '').trim();
    const passenger = this.findPassengerByIdentifier(cleanId);
    if (!passenger || passenger.passwordHash !== hashPassword(password)) {
      throw new Error('Invalid mobile number/email or password.');
    }
    if (passenger.accountStatus === 'suspended') {
      const err = new Error(SUSPENDED_ACCOUNT_MESSAGE);
      (err as any).status = 403;
      (err as any).code = 'ACCOUNT_SUSPENDED';
      throw err;
    }
    if (passenger.accountStatus === 'rejected') {
      throw new Error('This passenger account was rejected by Admin.');
    }
    if (passenger.accountStatus === 'pending_verification') {
      const err = new Error('Please verify your account with the OTP sent to complete registration.');
      (err as any).status = 403;
      (err as any).code = 'MOBILE_VERIFICATION_REQUIRED';
      (err as any).phone = passenger.phone;
      (err as any).email = passenger.email;
      throw err;
    }

    if (requireSmsOtp) {
      const useEmail = otpChannel === 'email' || (this.persistenceEnabled && !isTwilioSmsEnabled());
      if (useEmail && passenger.email) {
        const otpRes = await this.requestOtp({
          target: passenger.email.toLowerCase(),
          channel: 'email',
          purpose: 'login_otp',
          accountId: passenger.id,
          role: 'passenger',
          bypassCooldown: true,
        });
        return {
          verificationRequired: true,
          channel: 'email' as const,
          role: 'passenger' as const,
          purpose: 'login_otp' as const,
          target: otpRes.target,
          maskedTarget: otpRes.maskedTarget,
          phone: passenger.phone,
          expiresInSeconds: otpRes.expiresInSeconds,
          resendAfterSeconds: otpRes.resendAfterSeconds,
        };
      }
      const parsed = normalizePhoneNumber(
        passenger.phoneE164 || passenger.phone,
        ((passenger.countryCode || 'IN').toUpperCase() || 'IN') as CountryCode
      );
      if (parsed.valid) {
        const otpRes = await this.requestOtp({
          target: parsed.e164,
          channel: 'sms',
          purpose: 'login_otp',
          accountId: passenger.id,
          role: 'passenger',
          countryCode: passenger.countryCode || 'IN',
          bypassCooldown: true,
        });
        return {
          verificationRequired: true,
          channel: 'sms' as const,
          role: 'passenger' as const,
          purpose: 'login_otp' as const,
          target: otpRes.target,
          maskedTarget: otpRes.maskedTarget,
          phone: otpRes.target,
          expiresInSeconds: otpRes.expiresInSeconds,
          resendAfterSeconds: otpRes.resendAfterSeconds,
        };
      }
    }

    const session = this.issueSession('passenger', passenger.email, { userId: passenger.id });
    return { token: session.token, role: 'passenger' as const, passenger: sanitizePassenger(passenger) };
  }

  public loginPassenger(identifier: string, password: string) {
    const cleanId = (identifier || '').trim();
    const passenger = this.findPassengerByIdentifier(cleanId);
    if (!passenger || passenger.passwordHash !== hashPassword(password)) {
      throw new Error('Invalid mobile number/email or password.');
    }
    if (passenger.accountStatus === 'suspended') {
      const err = new Error(SUSPENDED_ACCOUNT_MESSAGE);
      (err as any).status = 403;
      (err as any).code = 'ACCOUNT_SUSPENDED';
      throw err;
    }
    if (passenger.accountStatus === 'rejected') {
      throw new Error('This passenger account was rejected by Admin.');
    }
    if (passenger.accountStatus === 'pending_verification') {
      const err = new Error('Please verify your mobile number with the OTP sent to complete registration.');
      (err as any).status = 403;
      (err as any).code = 'MOBILE_VERIFICATION_REQUIRED';
      (err as any).phone = passenger.phone;
      (err as any).email = passenger.email;
      throw err;
    }
    const session = this.issueSession('passenger', passenger.email, { userId: passenger.id });
    return { token: session.token, passenger: sanitizePassenger(passenger) };
  }

  public async loginUnifiedWithOtp(
    identifier: string,
    password: string,
    requireSmsOtp = false,
    otpChannel?: 'sms' | 'email'
  ) {
    const rawId = (identifier || '').trim();
    const cleanId = rawId.toLowerCase();
    const op = this.operators.find(
      (o) =>
        (o.loginEmail || o.contactEmail || '').toLowerCase() === cleanId ||
        o.code.toLowerCase() === cleanId
    );
    const pax = this.findPassengerByIdentifier(rawId);

    if (op && op.passwordHash === hashPassword(password)) {
      return this.loginOperatorWithOtp(cleanId, password, {
        requireApproved: true,
        requireSmsOtp,
        otpChannel,
      });
    }
    if (pax && pax.passwordHash === hashPassword(password)) {
      return this.loginPassengerWithOtp(rawId, password, requireSmsOtp, otpChannel);
    }
    if (op && !pax) {
      this.loginOperator(cleanId, password, { requireApproved: true });
    }
    throw new Error('Invalid mobile number/email or password.');
  }

  public loginUnified(identifier: string, password: string) {
    const rawId = (identifier || '').trim();
    const cleanId = rawId.toLowerCase();
    const op = this.operators.find(
      (o) =>
        (o.loginEmail || o.contactEmail || '').toLowerCase() === cleanId ||
        o.code.toLowerCase() === cleanId
    );
    const pax = this.findPassengerByIdentifier(rawId);

    if (op && op.passwordHash === hashPassword(password)) {
      const res = this.loginOperator(cleanId, password, { requireApproved: true });
      return { role: 'operator' as const, ...res };
    }
    if (pax && pax.passwordHash === hashPassword(password)) {
      const res = this.loginPassenger(rawId, password);
      return { role: 'passenger' as const, ...res };
    }
    if (op && !pax) {
      this.loginOperator(cleanId, password, { requireApproved: true });
    }
    throw new Error('Invalid mobile number/email or password.');
  }

  public getPassengerById(userId: string): PassengerAccount | undefined {
    return this.passengers.find((p) => p.id === userId);
  }

  public toLoyaltyAccount(passenger: PassengerAccount): LoyaltyAccount {
    return {
      userId: passenger.id,
      name: passenger.name,
      email: passenger.email,
      phone: passenger.phone,
      countryCode: passenger.countryCode,
      nationality: passenger.nationality,
      savedPassengers: passenger.savedPassengers ?? [],
      favoriteRoutes: passenger.favoriteRoutes ?? [],
      favoriteOperators: passenger.favoriteOperators ?? [],
      recentSearches: passenger.recentSearches ?? [],
      preferredCurrency: passenger.preferredCurrency || 'INR',
      themeMode: passenger.themeMode || 'light',
      mobileVerified: passenger.mobileVerified ?? true,
      emailVerified: passenger.emailVerified ?? false,
      accountStatus: passenger.accountStatus ?? 'active',
      points: passenger.points,
      lifetimePoints: passenger.lifetimePoints,
      tier: passenger.tier,
      claimedRewards: passenger.claimedRewards,
      createdAt: passenger.createdAt,
      history: passenger.history,
    };
  }

  // --- ADMIN AUTH ---
  public loginAdmin(email: string, password: string) {
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail !== ADMIN_EMAIL || password !== ADMIN_PASSWORD) {
      throw new Error('Invalid administrator credentials.');
    }
    const session = this.issueSession('admin', cleanEmail, {});
    return { token: session.token, admin: { email: cleanEmail, role: 'admin' } };
  }

  // --- AUTO-RELEASE SEAT HOLDS & REVIEW SLA SWEEP ---
  public startAutoReleaseSweep(intervalMs = 5000): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      tryRunAsBackgroundLeader(72839109, () => {
        this.releaseExpiredHolds();
        this.autoCompleteElapsedTrips();
        const slaMin = Math.max(1, Number(process.env.REVIEW_ESCALATION_SLA_MINUTES) || 15);
        const escalated = this.escalateUnrespondedReviews(slaMin);
        if (escalated.length > 0) {
          void this.dispatchReviewEscalationEmails(escalated);
        }
      }).catch((err) => {
        logger.error('background_sweep_failed', { error: (err as Error).message });
      });
    }, intervalMs);
    if (this.sweepTimer.unref) {
      this.sweepTimer.unref();
    }
  }

  public stopAutoReleaseSweep(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = undefined;
    }
  }

  public releaseExpiredHolds(nowMs = Date.now()): SeatHold[] {
    const expired: SeatHold[] = [];
    for (const hold of this.holds) {
      if (hold.status === 'active' && new Date(hold.expiresAt).getTime() <= nowMs) {
        hold.status = 'expired';
        expired.push(hold);
      }
    }
    if (expired.length > 0) {
      this.bumpSync();
    }
    return expired;
  }

  public addNotification(
    userId: string,
    title: string,
    body: string,
    type: NotificationItem['type'],
    metadata?: NotificationItem['metadata']
  ): NotificationItem {
    const item: NotificationItem = {
      id: `not-${uuidv4().slice(0, 8)}`,
      userId,
      title,
      body,
      type,
      read: false,
      metadata,
      createdAt: new Date().toISOString(),
    };
    this.notifications.unshift(item);
    return item;
  }

  public getCities(): string[] {
    const set = new Set<string>();
    CITY_DIRECTORY.forEach((c) => set.add(c.name));
    this.approvedRoutes.forEach((r) => {
      set.add(r.origin);
      set.add(r.destination);
    });
    this.schedules.forEach((s) => {
      set.add(s.origin);
      set.add(s.destination);
    });
    return Array.from(set);
  }

  public getActiveHoldsForSchedule(scheduleId: string): SeatHold[] {
    this.releaseExpiredHolds();
    return this.holds.filter(
      (h) =>
        h.status === 'active' &&
        (h.scheduleId === scheduleId || h.returnScheduleId === scheduleId)
    );
  }

  public getSeatLayout(scheduleId: string): SeatLayoutItem[] {
    this.releaseExpiredHolds();
    const schedule = this.schedules.find((s) => s.id === scheduleId);
    if (!schedule) throw new Error('Schedule not found');

    const passengerBooked = new Set(this.bookedSeatsMap[scheduleId] ?? []);
    const operatorBlocked = new Set(schedule.blockedSeats ?? []);
    const activeHolds = this.getActiveHoldsForSchedule(scheduleId);

    const heldSeats = new Map<string, SeatHold>();
    for (const hold of activeHolds) {
      const seatList =
        hold.scheduleId === scheduleId ? hold.outboundSeats : hold.returnSeats;
      for (const s of seatList) heldSeats.set(s, hold);
    }

    // Build passenger lookup map for booked seats
    const seatOwnerMap = new Map<string, { passengerName: string; pnr: string }>();
    for (const bk of this.bookings) {
      if (bk.status === 'CANCELLED' || bk.status === 'REJECTED') continue;
      if (bk.outbound.scheduleId === scheduleId) {
        for (const s of bk.outbound.seats) {
          const paxEntry = bk.outbound.seatPassengers?.find((sp) => sp.seat === s);
          seatOwnerMap.set(s, {
            passengerName: paxEntry?.name || bk.passengerName,
            pnr: bk.pnr,
          });
        }
      }
      if (bk.returnLeg?.scheduleId === scheduleId) {
        for (const s of bk.returnLeg.seats) {
          seatOwnerMap.set(s, { passengerName: bk.passengerName, pnr: bk.pnr });
        }
      }
    }

    // Determine source seat layout: schedule snapshot -> linked RegisteredBus -> legacy 9x4
    let sourceCells: BusSeatCell[] | undefined = schedule.customSeats;
    if (!sourceCells && schedule.busId) {
      const bus = this.buses.find((b) => b.id === schedule.busId);
      if (bus) sourceCells = bus.seats;
    }

    const weekendMult =
      schedule.weekendSurchargePct && schedule.weekendSurchargePct > 0
        ? 1 + schedule.weekendSurchargePct / 100
        : 1;

    if (sourceCells && sourceCells.length > 0) {
      return sourceCells
        .filter((c) => isBookableSeatCell(c.cellType) && c.seatNumber)
        .map((cell) => {
          const seatNumber = cell.seatNumber!;
          const hold = heldSeats.get(seatNumber);
          const isPaxBooked = passengerBooked.has(seatNumber);
          const isBlocked = operatorBlocked.has(seatNumber);
          const explicitPrice = schedule.seatPricing?.[seatNumber];
          const mult = cell.defaultMultiplier ?? (cell.row <= 2 ? 1.1 : 1);
          const computedPrice =
            explicitPrice !== undefined && explicitPrice > 0
              ? Math.round(explicitPrice)
              : cell.defaultPrice && cell.defaultPrice > 0
                ? Math.round(cell.defaultPrice * weekendMult)
                : Math.round(schedule.price * mult * weekendMult);

          let status: SeatLayoutItem['status'] = 'available';
          if (isPaxBooked || isBlocked) status = 'booked';
          else if (hold) status = 'reserved';

          const owner = seatOwnerMap.get(seatNumber);

          return {
            seatNumber,
            row: cell.row,
            col: cell.col,
            deck: cell.deck,
            cellType: cell.cellType,
            rowSpan: cell.rowSpan,
            colSpan: cell.colSpan,
            type: cell.seatType ?? (cell.isWindow ? 'window' : 'aisle'),
            priceMultiplier: Number((computedPrice / Math.max(1, schedule.price)).toFixed(2)),
            price: computedPrice,
            status,
            ladiesOnly: schedule.ladiesSeats?.includes(seatNumber) || undefined,
            blockedByOperator: isBlocked && !isPaxBooked ? true : undefined,
            passengerName: owner?.passengerName,
            bookingPnr: owner?.pnr,
            heldBySessionId: hold?.sessionId,
            holdExpiresAt: hold?.expiresAt,
          };
        });
    }

    const rows = 9;
    const colLetters = ['A', 'B', 'C', 'D'];
    const layout: SeatLayoutItem[] = [];

    for (let r = 1; r <= rows; r++) {
      for (let cIdx = 0; cIdx < 4; cIdx++) {
        const seatNumber = `${r}${colLetters[cIdx]}`;
        const gridCol = cIdx < 2 ? cIdx : cIdx + 1;
        const type = cIdx === 0 || cIdx === 3 ? 'window' : 'aisle';
        const hold = heldSeats.get(seatNumber);
        const isPaxBooked = passengerBooked.has(seatNumber);
        const isBlocked = operatorBlocked.has(seatNumber);
        const explicitPrice = schedule.seatPricing?.[seatNumber];
        const mult = r <= 2 ? 1.1 : 1;
        const computedPrice =
          explicitPrice !== undefined && explicitPrice > 0
            ? Math.round(explicitPrice)
            : Math.round(schedule.price * mult * weekendMult);

        let status: SeatLayoutItem['status'] = 'available';
        if (isPaxBooked || isBlocked) status = 'booked';
        else if (hold) status = 'reserved';

        const owner = seatOwnerMap.get(seatNumber);

        layout.push({
          seatNumber,
          row: r,
          col: gridCol,
          deck: 'lower',
          cellType: 'seat',
          type,
          priceMultiplier: Number((computedPrice / Math.max(1, schedule.price)).toFixed(2)),
          price: computedPrice,
          status,
          blockedByOperator: isBlocked && !isPaxBooked ? true : undefined,
          passengerName: owner?.passengerName,
          bookingPnr: owner?.pnr,
          heldBySessionId: hold?.sessionId,
          holdExpiresAt: hold?.expiresAt,
        });
      }
    }

    return layout;
  }

  public getScheduleInteriorMeta(scheduleId: string): {
    rows: number;
    cols: number;
    hasUpperDeck: boolean;
    layoutElements: BusSeatCell[];
  } {
    const schedule = this.schedules.find((s) => s.id === scheduleId);
    if (!schedule) throw new Error('Schedule not found');

    const linkedBus = schedule.busId
      ? this.buses.find((b) => b.id === schedule.busId)
      : undefined;
    const rawCells = schedule.customSeats ?? linkedBus?.seats;

    if (rawCells && rawCells.length > 0) {
      const hasUpperDeck = rawCells.some((c) => c.deck === 'upper');
      const maxRow = rawCells.reduce((m, c) => Math.max(m, c.row), 1);
      const maxCol = rawCells.reduce((m, c) => Math.max(m, c.col), 4);
      return {
        rows: linkedBus?.rows ?? maxRow,
        cols: linkedBus?.cols ?? maxCol + 1,
        hasUpperDeck,
        layoutElements: rawCells.filter((c) => !isBookableSeatCell(c.cellType)),
      };
    }

    return {
      rows: 9,
      cols: 5,
      hasUpperDeck: false,
      layoutElements: [
        { id: 'def-door', deck: 'lower', row: 0, col: 0, cellType: 'door' },
        { id: 'def-driver', deck: 'lower', row: 0, col: 4, cellType: 'driver' },
      ],
    };
  }

  public getConfirmedBookedSeatIds(scheduleId: string): string[] {
    const activeSeatSet = new Set<string>(this.bookedSeatsMap[scheduleId] ?? []);
    const activeBookings = this.bookings.filter(
      (b) =>
        b.status !== 'CANCELLED' &&
        b.status !== 'REJECTED' &&
        (b.outbound.scheduleId === scheduleId || b.returnLeg?.scheduleId === scheduleId)
    );
    if (activeBookings.length > 0) {
      for (const b of activeBookings) {
        const leg = b.outbound.scheduleId === scheduleId ? b.outbound : b.returnLeg;
        (leg?.seats ?? []).forEach((s) => activeSeatSet.add(s));
      }
    }
    return Array.from(activeSeatSet);
  }

  public enrichOperatorSchedule(s: Schedule) {
    const lifecycleState = this.computeTripLifecycleState(s);
    const passengerBookedSeats = this.getConfirmedBookedSeatIds(s.id);
    return {
      ...s,
      lifecycleState,
      availableSeats: this.getAvailableSeatCount(s.id),
      passengerBookedSeats,
      confirmedBookedCount: passengerBookedSeats.length,
      blockedSeats: s.blockedSeats ?? [],
    };
  }

  public getAvailableSeatCount(scheduleId: string): number {
    this.releaseExpiredHolds();
    const schedule = this.schedules.find((s) => s.id === scheduleId);
    if (!schedule) return 0;
    const taken = new Set<string>([
      ...(this.bookedSeatsMap[scheduleId] ?? []),
      ...(schedule.blockedSeats ?? []),
    ]);
    const activeHolds = this.getActiveHoldsForSchedule(scheduleId);
    for (const h of activeHolds) {
      const list = h.scheduleId === scheduleId ? h.outboundSeats : h.returnSeats;
      list.forEach((s) => taken.add(s));
    }
    return Math.max(0, schedule.totalSeats - taken.size);
  }

  public buildSchedulePointDetails(s: Schedule): {
    boardingPointDetails: StopPointDetail[];
    droppingPointDetails: StopPointDetail[];
  } {
    const depMs = new Date(s.departureTime).getTime();
    const origEntry = findCityEntry(s.origin);
    const destEntry = findCityEntry(s.destination);

    const bNames = Array.from(
      new Set([s.originTerminal, ...(s.boardingPoints ?? [])].filter(Boolean))
    );
    const boardingPointDetails: StopPointDetail[] = bNames.map((name, i) => {
      const custom = s.boardingPointDetails?.find((d) => d.name === name);
      if (custom) return custom;
      const offset = i * 15;
      return {
        name,
        address: `${name}, ${resolveCityCanonical(s.origin)} Main Transit Corridor`,
        landmark: i === 0 ? 'Primary Departure Bay • Gate 1' : `Pickup Zone ${i + 1} near Metro / Highway`,
        timeOffsetMinutes: offset,
        time: new Date(depMs + offset * 60_000).toISOString(),
        lat: origEntry?.lat,
        lng: origEntry?.lng,
      };
    });

    const dNames = Array.from(
      new Set([s.destinationTerminal, ...(s.droppingPoints ?? [])].filter(Boolean))
    );
    const arrMs = new Date(s.arrivalTime).getTime();
    const droppingPointDetails: StopPointDetail[] = dNames.map((name, i) => {
      const custom = s.droppingPointDetails?.find((d) => d.name === name);
      if (custom) return custom;
      const offset = i * 15;
      return {
        name,
        address: `${name}, ${resolveCityCanonical(s.destination)} Central Drop Plaza`,
        landmark: i === 0 ? 'Main Arrival Platform' : `Drop Point ${i + 1} • City Exit Road`,
        timeOffsetMinutes: offset,
        time: new Date(arrMs + offset * 60_000).toISOString(),
        lat: destEntry?.lat,
        lng: destEntry?.lng,
      };
    });

    return { boardingPointDetails, droppingPointDetails };
  }

  public computeTripLifecycleState(s: Schedule, nowMs = Date.now()): TripLifecycleState {
    if (s.status === 'cancelled' || s.tripStatus === 'cancelled') return 'cancelled';
    if (s.status === 'completed' || s.tripStatus === 'completed') return 'completed';
    if (s.tripStatus === 'draft') return 'draft';

    const depMs = new Date(s.departureTime).getTime();
    const arrMs = new Date(s.arrivalTime).getTime();
    const gps = this.telemetryProgress[s.id];
    const hasActiveGps = Boolean(gps && (gps.overrideLat !== undefined || gps.progress01 > 0));
    const bookedCount = (this.bookedSeatsMap[s.id] ?? []).length;

    if (gps && gps.progress01 >= 0.99) return 'completed';
    if (nowMs >= arrMs) {
      return bookedCount > 0 ||
        hasActiveGps ||
        s.status === 'departed' ||
        s.tripStatus === 'in_progress'
        ? 'completed'
        : 'expired';
    }
    if (
      nowMs >= depMs ||
      s.status === 'departed' ||
      s.tripStatus === 'in_progress' ||
      (hasActiveGps && nowMs >= depMs - 2 * 3_600_000)
    ) {
      if (
        nowMs > depMs + 30 * 60_000 &&
        bookedCount === 0 &&
        !hasActiveGps &&
        s.status !== 'departed' &&
        s.tripStatus !== 'in_progress'
      ) {
        return 'expired';
      }
      return 'in_progress';
    }
    if (nowMs >= depMs - 45 * 60_000) {
      return 'boarding';
    }
    return 'upcoming';
  }

  public recordAudit(
    actor: string,
    action: string,
    targetType: AdminAuditLog['targetType'],
    targetId: string,
    details: string
  ): AdminAuditLog {
    const entry: AdminAuditLog = {
      id: `aud-${uuidv4().slice(0, 8)}`,
      actor,
      action,
      targetType,
      targetId,
      details,
      createdAt: new Date().toISOString(),
    };
    this.auditLogs.unshift(entry);
    if (this.auditLogs.length > 500) this.auditLogs.length = 500;
    return entry;
  }

  public recordLedger(entry: Omit<FinancialLedgerEntry, 'id' | 'createdAt'>): FinancialLedgerEntry {
    const full: FinancialLedgerEntry = {
      id: `ldg-${uuidv4().slice(0, 8)}`,
      transactionId:
        entry.transactionId || `TXN-${uuidv4().replace(/-/g, '').slice(0, 10).toUpperCase()}`,
      ...entry,
      createdAt: new Date().toISOString(),
    };
    this.ledgerEntries.unshift(full);
    if (this.ledgerEntries.length > 10000) this.ledgerEntries.length = 10000;
    return full;
  }

  public searchSchedules(params: {
    origin?: string;
    destination?: string;
    pickupPoint?: string;
    dropPoint?: string;
    date?: string;
    minPrice?: number;
    maxPrice?: number;
    minRating?: number;
    minSeats?: number;
    busType?: string;
    stopsCount?: string;
    freeCancellation?: boolean;
    liveTrackingOnly?: boolean;
    hasDeals?: boolean;
    departureBucket?: TimeBucket;
    arrivalBucket?: TimeBucket;
    operatorId?: string;
    minAdvanceHours?: number;
    sort?:
      | 'recommended'
      | 'price_asc'
      | 'price_desc'
      | 'departure_asc'
      | 'arrival_asc'
      | 'duration_asc'
      | 'rating_desc'
      | 'seats_desc';
  }) {
    this.releaseExpiredHolds();
    const nowMs = Date.now();
    const origCanonical = params.origin ? resolveCityCanonical(params.origin).toLowerCase() : '';
    const destCanonical = params.destination
      ? resolveCityCanonical(params.destination).toLowerCase()
      : '';

    const extractSpecificSubStop = (rawVal?: string): string => {
      if (!rawVal) return '';
      const trimmed = rawVal.trim();
      if (!trimmed || /-\s*All Stops$/i.test(trimmed)) return '';
      if (trimmed.includes(' - ')) {
        return trimmed.split(' - ').slice(1).join(' - ').trim();
      }
      const smartMatch = resolveSmartLocation(trimmed, this.smartLocations);
      if (
        smartMatch &&
        normalizeLocationKey(smartMatch.name) !== normalizeLocationKey(smartMatch.city)
      ) {
        return smartMatch.name;
      }
      return '';
    };

    const reqPickupRaw =
      (params.pickupPoint && params.pickupPoint.trim()) ||
      extractSpecificSubStop(params.origin);
    const reqDropRaw =
      (params.dropPoint && params.dropPoint.trim()) ||
      extractSpecificSubStop(params.destination);

    const matchesPoint = (pointText: string, queryRaw: string): boolean => {
      const qLower = queryRaw.trim().toLowerCase();
      if (!qLower) return true;
      const pLower = (pointText || '').toLowerCase();
      if (pLower.includes(qLower) || normalizeLocationKey(pointText).includes(normalizeLocationKey(queryRaw))) {
        return true;
      }
      const querySmart = resolveSmartLocation(queryRaw, this.smartLocations);
      const pointSmart = resolveSmartLocation(pointText, this.smartLocations);
      if (querySmart && pointSmart && querySmart.id === pointSmart.id) return true;
      if (querySmart) {
        const candidates = [querySmart.name, ...querySmart.aliases];
        return candidates.some(
          (c) =>
            pLower.includes(c.toLowerCase()) ||
            normalizeLocationKey(pointText).includes(normalizeLocationKey(c))
        );
      }
      return false;
    };

    const results = this.schedules.filter((s) => {
      const lifecycle = this.computeTripLifecycleState(s, nowMs);
      if (
        lifecycle === 'cancelled' ||
        lifecycle === 'draft' ||
        lifecycle === 'completed' ||
        lifecycle === 'expired'
      ) {
        return false;
      }
      const depMs = new Date(s.departureTime).getTime();
      if (depMs < nowMs - 15 * 60_000) return false;
      if (this.platformConfig.requireRouteApproval && s.routeId) {
        const rt = this.approvedRoutes.find((r) => r.id === s.routeId);
        if (rt && rt.approvalStatus === 'rejected') return false;
      }
      if (params.minAdvanceHours !== undefined && params.minAdvanceHours > 0) {
        if ((depMs - nowMs) / 3_600_000 < params.minAdvanceHours) return false;
      }
      const op = this.operators.find((o) => o.id === s.operatorId);
      if (!op || op.accountStatus !== 'active' || !op.verified) return false;

      if (params.origin && origCanonical) {
        const sOrigNorm = resolveCityCanonical(s.origin).toLowerCase();
        const rawOrig = params.origin.replace(/\s*-\s*All Stops$/i, '').split(' - ')[0].trim().toLowerCase();
        const originMatchesCity =
          s.origin.toLowerCase().includes(rawOrig) ||
          sOrigNorm.includes(origCanonical) ||
          origCanonical.includes(sOrigNorm);
        const intermediateBoardHit =
          reqPickupRaw &&
          (s.stops ?? []).some(
            (st) => st.canBoard !== false && (matchesPoint(st.city, reqPickupRaw) || matchesPoint(st.terminal, reqPickupRaw))
          );
        if (!originMatchesCity && !intermediateBoardHit) {
          return false;
        }
      }
      if (params.destination && destCanonical) {
        const sDestNorm = resolveCityCanonical(s.destination).toLowerCase();
        const rawDest = params.destination.replace(/\s*-\s*All Stops$/i, '').split(' - ')[0].trim().toLowerCase();
        const destMatchesCity =
          s.destination.toLowerCase().includes(rawDest) ||
          sDestNorm.includes(destCanonical) ||
          destCanonical.includes(sDestNorm);
        const intermediateDropHit =
          reqDropRaw &&
          (s.stops ?? []).some(
            (st) => st.canDrop !== false && (matchesPoint(st.city, reqDropRaw) || matchesPoint(st.terminal, reqDropRaw))
          );
        if (!destMatchesCity && !intermediateDropHit) {
          return false;
        }
      }
      const orderedRouteWaypoints: string[] = [
        ...(s.boardingPoints?.length ? s.boardingPoints : [s.originTerminal]),
        ...(s.stops ?? []).map((st) => `${st.city} ${st.terminal}`),
        ...(s.droppingPoints?.length ? s.droppingPoints : [s.destinationTerminal]),
      ];

      let pickupIdx = -1;
      if (reqPickupRaw) {
        const boardingPool = [
          s.originTerminal,
          ...(s.boardingPoints ?? []),
          ...(s.stops ?? [])
            .filter((st) => st.canBoard !== false)
            .flatMap((st) => [st.city, st.terminal]),
        ];
        if (!boardingPool.some((bp) => matchesPoint(bp, reqPickupRaw))) {
          return false;
        }
        pickupIdx = orderedRouteWaypoints.findIndex((wp) => matchesPoint(wp, reqPickupRaw));
      }

      let dropIdx = -1;
      if (reqDropRaw) {
        const droppingPool = [
          s.destinationTerminal,
          ...(s.droppingPoints ?? []),
          ...(s.stops ?? [])
            .filter((st) => st.canDrop !== false)
            .flatMap((st) => [st.city, st.terminal]),
        ];
        if (!droppingPool.some((dp) => matchesPoint(dp, reqDropRaw))) {
          return false;
        }
        dropIdx = orderedRouteWaypoints.findIndex((wp, idx) => idx > pickupIdx && matchesPoint(wp, reqDropRaw));
        if (reqPickupRaw && pickupIdx >= 0 && dropIdx <= pickupIdx) {
          return false;
        }
      }
      if (params.date) {
        const depDate = new Date(s.departureTime).toISOString().slice(0, 10);
        if (depDate !== params.date) return false;
      }
      if (params.minPrice !== undefined && s.price < params.minPrice) return false;
      if (params.maxPrice !== undefined && s.price > params.maxPrice) return false;
      if (params.minRating !== undefined && op.rating < params.minRating) return false;
      if (params.minSeats !== undefined && params.minSeats > 0) {
        if (this.getAvailableSeatCount(s.id) < params.minSeats) return false;
      }
      if (params.busType && params.busType.trim() && params.busType.toLowerCase() !== 'all') {
        const bt = params.busType.trim().toLowerCase();
        const linkedBus = s.busId
        ? this.buses.find((b) => b.id === s.busId)
        : this.buses.find(
            (b) =>
              b.operatorId === s.operatorId &&
              b.registrationNumber.toLowerCase() === s.busNumber.toLowerCase()
          );
        const descriptors = [
          s.busClass,
          s.busName,
          linkedBus?.category,
          linkedBus?.acType,
          linkedBus?.coachType,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (bt === 'non-ac') {
          if (linkedBus?.acType !== 'Non-AC' && !descriptors.includes('non-ac')) return false;
        } else if (bt === 'ac') {
          if (linkedBus?.acType === 'Non-AC' || (!descriptors.includes('ac') && linkedBus?.acType !== 'AC')) {
            return false;
          }
        } else if (!descriptors.includes(bt)) {
          return false;
        }
      }
      if (params.stopsCount !== undefined && params.stopsCount !== '' && params.stopsCount !== 'any') {
        const sc = s.stops.length;
        if (params.stopsCount === '0' && sc !== 0) return false;
        if (params.stopsCount === '1' && sc !== 1) return false;
        if (params.stopsCount === '2+' && sc < 2) return false;
      }
      if (params.freeCancellation && s.freeCancellation === false) return false;
      if (params.liveTrackingOnly && s.liveTrackingEnabled === false) return false;
      if (params.hasDeals && !s.specialOfferText && !s.discountPercent && !this.promos.some((p) => p.active)) {
        return false;
      }
      if (
        params.departureBucket &&
        getTimeBucket(s.departureTime) !== params.departureBucket
      ) {
        return false;
      }
      if (
        params.arrivalBucket &&
        getTimeBucket(s.arrivalTime) !== params.arrivalBucket
      ) {
        return false;
      }
      if (params.operatorId && s.operatorId !== params.operatorId) return false;
      return true;
    });

    const enriched = results.map((s) => {
      const operator = sanitizeOperator(
        this.operators.find((o) => o.id === s.operatorId)!
      );
      const linkedBus = s.busId
        ? this.buses.find((b) => b.id === s.busId)
        : this.buses.find(
            (b) =>
              b.operatorId === s.operatorId &&
              b.registrationNumber.toLowerCase() === s.busNumber.toLowerCase()
          );
      const availableSeats = this.getAvailableSeatCount(s.id);
      const pointDetails = this.buildSchedulePointDetails(s);
      const activePromos = this.promos.filter((p) => p.active);
      return {
        ...s,
        lifecycleState: this.computeTripLifecycleState(s),
        operator,
        availableSeats,
        boardingPointDetails: pointDetails.boardingPointDetails,
        droppingPointDetails: pointDetails.droppingPointDetails,
        freeCancellation: s.freeCancellation ?? true,
        instantConfirmation: s.instantConfirmation ?? true,
        liveTrackingEnabled:
          s.liveTrackingEnabled ?? s.amenities.some((a) => a.toLowerCase().includes('gps')),
        supportedAddOns: s.supportedAddOns ?? DEFAULT_SUPPORTED_ADDONS,
        ladiesSeats: s.ladiesSeats ?? [],
        originalPrice: s.originalPrice ?? (activePromos.length ? Math.round(s.price * 1.15) : undefined),
        discountPercent: s.discountPercent ?? (activePromos.length ? activePromos[0].discountPercent : undefined),
        specialOfferText: s.specialOfferText ?? (activePromos.length ? `Use ${activePromos[0].code}` : undefined),
        busImages: linkedBus?.images ?? [],
        acType: linkedBus?.acType ?? (s.busClass.toLowerCase().includes('non-ac') ? 'Non-AC' : 'AC'),
        coachType:
          linkedBus?.coachType ??
          (s.busClass.toLowerCase().includes('semi-sleeper')
            ? 'Semi-Sleeper'
            : s.busClass.toLowerCase().includes('sleeper')
              ? 'Sleeper'
              : 'Seater'),
        stopsCount: s.stops.length,
        departureBucket: getTimeBucket(s.departureTime),
        arrivalBucket: getTimeBucket(s.arrivalTime),
      };
    });

    switch (params.sort) {
      case 'price_asc':
        enriched.sort((a, b) => a.price - b.price);
        break;
      case 'price_desc':
        enriched.sort((a, b) => b.price - a.price);
        break;
      case 'duration_asc':
        enriched.sort((a, b) => a.durationMinutes - b.durationMinutes);
        break;
      case 'rating_desc':
        enriched.sort((a, b) => b.operator.rating - a.operator.rating);
        break;
      case 'arrival_asc':
        enriched.sort(
          (a, b) =>
            new Date(a.arrivalTime).getTime() - new Date(b.arrivalTime).getTime()
        );
        break;
      case 'seats_desc':
        enriched.sort((a, b) => b.availableSeats - a.availableSeats);
        break;
      case 'recommended':
        enriched.sort((a, b) => {
          const scoreA = a.operator.rating * 20 - a.price / 100 + Math.min(10, a.availableSeats);
          const scoreB = b.operator.rating * 20 - b.price / 100 + Math.min(10, b.availableSeats);
          return scoreB - scoreA;
        });
        break;
      case 'departure_asc':
      default:
        enriched.sort(
          (a, b) =>
            new Date(a.departureTime).getTime() -
            new Date(b.departureTime).getTime()
        );
        break;
    }

    return enriched;
  }

  public createSeatHold(input: {
    sessionId: string;
    scheduleId: string;
    outboundSeats: string[];
    returnScheduleId?: string;
    returnSeats?: string[];
  }): SeatHold {
    this.releaseExpiredHolds();
    if (!input.outboundSeats.length) {
      throw new Error('Select at least one seat to hold.');
    }

    for (const existing of this.holds) {
      if (existing.sessionId === input.sessionId && existing.status === 'active') {
        existing.status = 'released';
      }
    }

    this.assertSeatsAvailable(input.scheduleId, input.outboundSeats, input.sessionId);
    if (input.returnScheduleId && input.returnSeats?.length) {
      this.assertSeatsAvailable(
        input.returnScheduleId,
        input.returnSeats,
        input.sessionId
      );
    }

    const now = new Date();
    const holdMs = Math.max(60, this.platformConfig.holdDurationSeconds || 300) * 1000;
    const expiresAt = new Date(now.getTime() + holdMs);

    const hold: SeatHold = {
      id: `hold-${uuidv4().slice(0, 8)}`,
      sessionId: input.sessionId,
      scheduleId: input.scheduleId,
      returnScheduleId: input.returnScheduleId,
      outboundSeats: [...input.outboundSeats],
      returnSeats: [...(input.returnSeats ?? [])],
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      status: 'active',
    };

    this.holds.push(hold);
    this.bumpSync();
    return hold;
  }

  public releaseHold(holdId: string): SeatHold {
    const hold = this.holds.find((h) => h.id === holdId);
    if (!hold) throw new Error('Hold not found');
    if (hold.status === 'active') {
      hold.status = 'released';
      this.bumpSync();
    }
    return hold;
  }

  private assertSeatsAvailable(
    scheduleId: string,
    seats: string[],
    sessionId: string
  ): void {
    const schedule = this.schedules.find((s) => s.id === scheduleId);
    if (!schedule) throw new Error(`Schedule ${scheduleId} not found`);
    const lifecycle = this.computeTripLifecycleState(schedule);
    if (
      lifecycle === 'cancelled' ||
      lifecycle === 'draft' ||
      lifecycle === 'expired' ||
      lifecycle === 'completed'
    ) {
      throw new Error(`This trip is ${lifecycle} and no longer open for booking.`);
    }
    if (new Set(seats).size !== seats.length) {
      throw new Error('Duplicate seats in booking request.');
    }

    const layout = this.getSeatLayout(scheduleId);
    const validSeatSet = new Set(layout.map((l) => l.seatNumber));
    const booked = new Set(this.bookedSeatsMap[scheduleId] ?? []);
    const blocked = new Set(schedule.blockedSeats ?? []);
    const activeHolds = this.getActiveHoldsForSchedule(scheduleId);

    for (const seat of seats) {
      if (!validSeatSet.has(seat)) {
        throw new Error(`Seat ${seat} does not exist on this bus.`);
      }
      if (booked.has(seat)) {
        throw new Error(`Seat ${seat} is already booked.`);
      }
      if (blocked.has(seat)) {
        throw new Error(`Seat ${seat} is blocked by the operator.`);
      }
      const conflict = activeHolds.find((h) => {
        if (h.sessionId === sessionId) return false;
        const list = h.scheduleId === scheduleId ? h.outboundSeats : h.returnSeats;
        return list.includes(seat);
      });
      if (conflict) {
        throw new Error(`Seat ${seat} is temporarily reserved by another passenger.`);
      }
    }
  }

  public calculateSeatFare(scheduleId: string, seats: string[]): number {
    const layout = this.getSeatLayout(scheduleId);
    const priceBySeat = new Map(layout.map((item) => [item.seatNumber, item.price]));
    const schedule = this.schedules.find((s) => s.id === scheduleId)!;
    return seats.reduce((sum, seat) => {
      const p = priceBySeat.get(seat);
      if (p !== undefined) return sum + p;
      const rowNum = parseInt(seat, 10) || 3;
      const mult = rowNum <= 2 ? 1.1 : 1;
      return sum + Math.round(schedule.price * mult);
    }, 0);
  }

  private buildSeatQrTickets(opts: {
    pnr: string;
    bookingId: string;
    legType: 'outbound' | 'return';
    schedule: Schedule;
    operatorName: string;
    seats: string[];
    defaultPassengerName: string;
    defaultPassengerEmail?: string;
    defaultPassengerPhone?: string;
    seatPassengers?: SeatPassengerInfo[];
    agencyName?: string;
    packageName?: string;
  }): SeatQrTicket[] {
    return opts.seats.map((seat, idx) => {
      const sp = opts.seatPassengers?.find((p) => p.seat === seat);
      const paxName = sp?.name?.trim() || opts.defaultPassengerName;
      const paxEmail = sp?.email?.trim() || opts.defaultPassengerEmail?.trim();
      const paxPhone = sp?.phone?.trim() || opts.defaultPassengerPhone?.trim();
      const ticketId = `SG-TK-${opts.pnr.replace(/^SG-/, '')}-${seat}-${crypto
        .randomBytes(3)
        .toString('hex')
        .toUpperCase()}`;
      const qrNonce = crypto.randomBytes(8).toString('hex');
      const qrSecretToken = crypto
        .createHmac('sha256', PAYMENT_SIGNING_SECRET)
        .update(`${ticketId}|${opts.schedule.id}|${seat}|${qrNonce}`)
        .digest('hex')
        .slice(0, 16);
      const journeyDate = opts.schedule.departureTime.slice(0, 10);
      return {
        ticketId,
        seat,
        passengerName: paxName,
        passengerEmail: paxEmail,
        passengerPhone: paxPhone,
        scheduleId: opts.schedule.id,
        journeyDate,
        qrSecretToken,
        checkedIn: false,
        // Minimal non-sensitive token + verification refs; personal phone/email are never embedded inside QR
        qrCodePayload: JSON.stringify({
          app: 'SafarGo',
          v: 3,
          ticketId,
          qrToken: qrSecretToken,
          seatIndex: idx + 1,
          totalSeatsInBooking: opts.seats.length,
          seat,
          pnr: opts.legType === 'return' ? `${opts.pnr}-R` : opts.pnr,
          bookingId: opts.bookingId,
          leg: opts.legType,
          scheduleId: opts.schedule.id,
          journeyDate,
          operatorId: opts.schedule.operatorId,
          busNumber: opts.schedule.busNumber,
          departure: opts.schedule.departureTime,
          ...(opts.agencyName ? { agency: opts.agencyName } : {}),
          ...(opts.packageName ? { packageName: opts.packageName } : {}),
        }),
      };
    });
  }

  public ensureBookingQrTickets(booking: Booking): Booking {
    const outSch = this.schedules.find((s) => s.id === booking.outbound.scheduleId);
    if (
      (!booking.outbound.seatQrTickets ||
        booking.outbound.seatQrTickets.length !== booking.outbound.seats.length) &&
      booking.outbound.seats.length > 0
    ) {
      booking.outbound.seatQrTickets = this.buildSeatQrTickets({
        pnr: booking.pnr,
        bookingId: booking.id,
        legType: 'outbound',
        schedule:
          outSch ??
          ({
            id: booking.outbound.scheduleId,
            busNumber: booking.outbound.busNumber,
            origin: booking.outbound.origin,
            destination: booking.outbound.destination,
            departureTime: booking.outbound.departureTime,
          } as Schedule),
        operatorName: booking.outbound.operatorName,
        seats: booking.outbound.seats,
        defaultPassengerName: booking.passengerName,
        defaultPassengerEmail: booking.passengerEmail,
        defaultPassengerPhone: booking.passengerPhone,
        seatPassengers: booking.outbound.seatPassengers,
        agencyName: booking.agentAgencyName,
        packageName: booking.packageName,
      });
    } else if (booking.outbound.seatQrTickets) {
      for (const tk of booking.outbound.seatQrTickets) {
        const sp = booking.outbound.seatPassengers?.find((p) => p.seat === tk.seat);
        if (!tk.passengerEmail) tk.passengerEmail = sp?.email?.trim() || booking.passengerEmail;
        if (!tk.passengerPhone) tk.passengerPhone = sp?.phone?.trim() || booking.passengerPhone;
      }
    }
    if (
      booking.returnLeg &&
      (!booking.returnLeg.seatQrTickets ||
        booking.returnLeg.seatQrTickets.length !== booking.returnLeg.seats.length) &&
      booking.returnLeg.seats.length > 0
    ) {
      const retSch = this.schedules.find((s) => s.id === booking.returnLeg!.scheduleId);
      booking.returnLeg.seatQrTickets = this.buildSeatQrTickets({
        pnr: booking.pnr,
        bookingId: booking.id,
        legType: 'return',
        schedule:
          retSch ??
          ({
            id: booking.returnLeg.scheduleId,
            busNumber: booking.returnLeg.busNumber,
            origin: booking.returnLeg.origin,
            destination: booking.returnLeg.destination,
            departureTime: booking.returnLeg.departureTime,
          } as Schedule),
        operatorName: booking.returnLeg.operatorName,
        seats: booking.returnLeg.seats,
        defaultPassengerName: booking.passengerName,
        defaultPassengerEmail: booking.passengerEmail,
        defaultPassengerPhone: booking.passengerPhone,
        seatPassengers: booking.returnLeg.seatPassengers,
        agencyName: booking.agentAgencyName,
        packageName: booking.packageName,
      });
    } else if (booking.returnLeg?.seatQrTickets) {
      for (const tk of booking.returnLeg.seatQrTickets) {
        const sp = booking.returnLeg.seatPassengers?.find((p) => p.seat === tk.seat);
        if (!tk.passengerEmail) tk.passengerEmail = sp?.email?.trim() || booking.passengerEmail;
        if (!tk.passengerPhone) tk.passengerPhone = sp?.phone?.trim() || booking.passengerPhone;
      }
    }
    return booking;
  }

  public createBooking(input: {
    userId: string;
    holdId?: string;
    sessionId: string;
    scheduleId: string;
    outboundSeats: string[];
    returnScheduleId?: string;
    returnSeats?: string[];
    passengerName: string;
    passengerEmail: string;
    passengerPhone: string;
    boardingPoint?: string;
    droppingPoint?: string;
    seatPassengers?: SeatPassengerInfo[];
    addOns?: SelectedAddOn[];
    taxAmount?: number;
    convenienceFee?: number;
    paymentOrderId?: string;
    nationality?: string;
    idType?: string;
    idNumber?: string;
    paymentMethod: PaymentMethod;
    promoCode?: string;
    redeemPoints?: number;
  }): Booking {
    this.releaseExpiredHolds();

    const passenger = this.getPassengerById(input.userId);
    if (!passenger) throw new Error('Passenger account not found.');
    if (passenger.accountStatus === 'suspended') {
      throw new Error('This passenger account is suspended. Contact SafarGo support.');
    }
    this.assertMandatoryCustomerDetails({
      passengerName: input.passengerName,
      passengerEmail: input.passengerEmail,
      passengerPhone: input.passengerPhone,
      seatPassengers: input.seatPassengers,
    });

    let hold: SeatHold | undefined;
    if (input.holdId) {
      hold = this.holds.find((h) => h.id === input.holdId);
      if (!hold) throw new Error('Seat reservation not found.');
      if (hold.status === 'expired') {
        throw new Error('Your 5-minute seat reservation expired. Please re-select your seats.');
      }
      if (hold.status !== 'active') {
        throw new Error('Seat reservation is no longer active.');
      }
    }

    this.assertSeatsAvailable(input.scheduleId, input.outboundSeats, input.sessionId);
    if (input.returnScheduleId && input.returnSeats?.length) {
      this.assertSeatsAvailable(
        input.returnScheduleId,
        input.returnSeats,
        input.sessionId
      );
    }

    const outSchedule = this.schedules.find((s) => s.id === input.scheduleId)!;
    const outOp = this.operators.find((o) => o.id === outSchedule.operatorId)!;
    const outFare = this.calculateSeatFare(input.scheduleId, input.outboundSeats);

    const bookingId = `bk-${uuidv4().slice(0, 8)}`;
    const pnr = `SG-${Math.floor(100000 + Math.random() * 899999)}`;

    const outboundSeatQrs = this.buildSeatQrTickets({
      pnr,
      bookingId,
      legType: 'outbound',
      schedule: outSchedule,
      operatorName: outOp.name,
      seats: input.outboundSeats,
      defaultPassengerName: input.passengerName,
      defaultPassengerEmail: input.passengerEmail,
      defaultPassengerPhone: input.passengerPhone,
      seatPassengers: input.seatPassengers,
    });

    const outboundLeg: JourneyLeg = {
      scheduleId: outSchedule.id,
      operatorId: outOp.id,
      operatorName: outOp.name,
      busName: outSchedule.busName,
      busNumber: outSchedule.busNumber,
      origin: outSchedule.origin,
      originTerminal: outSchedule.originTerminal,
      boardingPoint: input.boardingPoint || outSchedule.originTerminal,
      destination: outSchedule.destination,
      destinationTerminal: outSchedule.destinationTerminal,
      droppingPoint: input.droppingPoint || outSchedule.destinationTerminal,
      departureTime: outSchedule.departureTime,
      arrivalTime: outSchedule.arrivalTime,
      seats: [...input.outboundSeats],
      seatPassengers: input.seatPassengers,
      seatQrTickets: outboundSeatQrs,
      fare: outFare,
      qrCodePayload: outboundSeatQrs[0]?.qrCodePayload ?? JSON.stringify({
        app: 'SafarGo',
        pnr,
        bookingId,
        leg: 'outbound',
        scheduleId: outSchedule.id,
        passenger: input.passengerName,
        seats: input.outboundSeats,
        operator: outOp.name,
        route: `${outSchedule.origin} -> ${outSchedule.destination}`,
        departure: outSchedule.departureTime,
      }),
      checkedIn: false,
    };

    let returnLeg: JourneyLeg | undefined;
    let returnFare = 0;

    if (input.returnScheduleId && input.returnSeats?.length) {
      const retSchedule = this.schedules.find((s) => s.id === input.returnScheduleId)!;
      const retOp = this.operators.find((o) => o.id === retSchedule.operatorId)!;
      returnFare = this.calculateSeatFare(input.returnScheduleId, input.returnSeats);
      const returnSeatQrs = this.buildSeatQrTickets({
        pnr,
        bookingId,
        legType: 'return',
        schedule: retSchedule,
        operatorName: retOp.name,
        seats: input.returnSeats,
        defaultPassengerName: input.passengerName,
        defaultPassengerEmail: input.passengerEmail,
        defaultPassengerPhone: input.passengerPhone,
        seatPassengers: input.seatPassengers,
      });

      returnLeg = {
        scheduleId: retSchedule.id,
        operatorId: retOp.id,
        operatorName: retOp.name,
        busName: retSchedule.busName,
        busNumber: retSchedule.busNumber,
        origin: retSchedule.origin,
        originTerminal: retSchedule.originTerminal,
        destination: retSchedule.destination,
        destinationTerminal: retSchedule.destinationTerminal,
        departureTime: retSchedule.departureTime,
        arrivalTime: retSchedule.arrivalTime,
        seats: [...input.returnSeats],
        seatPassengers: input.seatPassengers,
        seatQrTickets: returnSeatQrs,
        fare: returnFare,
        qrCodePayload: returnSeatQrs[0]?.qrCodePayload ?? JSON.stringify({
          app: 'SafarGo',
          pnr: `${pnr}-R`,
          bookingId,
          leg: 'return',
          scheduleId: retSchedule.id,
          passenger: input.passengerName,
          seats: input.returnSeats,
          operator: retOp.name,
          route: `${retSchedule.origin} -> ${retSchedule.destination}`,
          departure: retSchedule.departureTime,
        }),
        checkedIn: false,
      };
    }

    const subtotal = outFare + returnFare;
    let discountAmount = 0;

    if (input.promoCode) {
      const codeUpper = input.promoCode.trim().toUpperCase();
      const promo = this.promos.find((p) => p.code === codeUpper && p.active);
      if (promo && subtotal >= promo.minSpend) {
        discountAmount += Math.min(
          promo.maxDiscount,
          Math.round((subtotal * promo.discountPercent) / 100)
        );
      } else {
        const reward = this.rewards.find((r) => r.promoCode === codeUpper);
        if (reward && passenger.claimedRewards.includes(reward.id)) {
          discountAmount += reward.discountValue;
        }
      }
    }

    const requestedPoints = Math.max(0, input.redeemPoints ?? 0);
    const usablePoints = Math.min(requestedPoints, passenger.points);
    const pointsDiscount = Math.floor(usablePoints / 50);
    const actualPointsRedeemed = pointsDiscount * 50;
    discountAmount = Math.min(subtotal, discountAmount + pointsDiscount);

    const addOnsTotal = (input.addOns ?? []).reduce((s, a) => s + a.totalPrice, 0);
    const taxAmount = input.taxAmount ?? 0;
    const convenienceFee = input.convenienceFee ?? 0;
    const totalPaid = Math.max(
      1,
      subtotal + addOnsTotal + taxAmount + convenienceFee - discountAmount
    );
    const pointsEarned = Math.max(10, Math.round(totalPaid * 0.1));

    this.bookedSeatsMap[input.scheduleId] = [
      ...(this.bookedSeatsMap[input.scheduleId] ?? []),
      ...input.outboundSeats,
    ];
    if (input.returnScheduleId && input.returnSeats?.length) {
      this.bookedSeatsMap[input.returnScheduleId] = [
        ...(this.bookedSeatsMap[input.returnScheduleId] ?? []),
        ...input.returnSeats,
      ];
    }

    if (hold) hold.status = 'converted';

    if (actualPointsRedeemed > 0) {
      passenger.points -= actualPointsRedeemed;
      passenger.history.unshift({
        id: `lh-${uuidv4().slice(0, 6)}`,
        description: `Redeemed points on booking ${pnr}`,
        pointsDelta: -actualPointsRedeemed,
        createdAt: new Date().toISOString(),
      });
    }
    passenger.points += pointsEarned;
    passenger.lifetimePoints += pointsEarned;
    passenger.tier =
      passenger.lifetimePoints >= 2500
        ? 'Platinum'
        : passenger.lifetimePoints >= 1000
          ? 'Gold'
          : 'Silver';
    passenger.history.unshift({
      id: `lh-${uuidv4().slice(0, 6)}`,
      description: `Earned points for ${outSchedule.origin} → ${outSchedule.destination} (${pnr})`,
      pointsDelta: pointsEarned,
      createdAt: new Date().toISOString(),
    });

    const nowIso = new Date().toISOString();
    const booking: Booking = {
      id: bookingId,
      pnr,
      userId: passenger.id,
      bookedByRole: 'passenger',
      passengerName: input.passengerName,
      passengerEmail: input.passengerEmail,
      passengerPhone: input.passengerPhone,
      tripType: returnLeg ? 'round-trip' : 'one-way',
      outbound: outboundLeg,
      returnLeg,
      subtotal,
      addOnsTotal,
      addOns: input.addOns,
      taxAmount,
      convenienceFee,
      discountAmount,
      promoCode: input.promoCode?.toUpperCase(),
      pointsRedeemed: actualPointsRedeemed,
      pointsEarned,
      totalPaid,
      paymentMethod: input.paymentMethod,
      paymentOrderId: input.paymentOrderId,
      paymentTransactionId: `TXN-${uuidv4().slice(0, 8).toUpperCase()}`,
      nationality: input.nationality,
      idType: input.idType,
      idNumber: input.idNumber,
      status: 'CONFIRMED',
      operatorConfirmed: true,
      refundStatus: 'none',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.bookings.unshift(booking);
    const commRate = (this.platformConfig.commissionRatePct || 10) / 100;
    const commAmt = Math.round(totalPaid * commRate);
    this.recordLedger({
      eventType: 'payment_captured',
      transactionId: booking.paymentTransactionId,
      scheduleId: outSchedule.id,
      bookingId: booking.id,
      paymentOrderId: input.paymentOrderId,
      operatorId: outOp.id,
      userId: passenger.id,
      paymentMethod: input.paymentMethod,
      actor: passenger.id,
      grossAmount: totalPaid,
      taxAmount,
      platformFee: convenienceFee,
      commissionAmount: commAmt,
      operatorNetAmount: Math.max(0, totalPaid - commAmt),
      refundAmount: 0,
      currency: outSchedule.currency || 'INR',
      status: 'reconciled',
      description: `Booking ${pnr} (${input.outboundSeats.join(', ')}) via ${input.paymentMethod}`,
    });
    this.addNotification(
      passenger.id,
      `Booking Confirmed • ${pnr}`,
      `${outboundSeatQrs.length} unique QR seat pass(es) generated for ${outSchedule.origin} → ${outSchedule.destination} (${input.outboundSeats.join(', ')}). +${pointsEarned} pts earned!`,
      'booking'
    );
    this.bumpSync();
    return booking;
  }

  public findAlternativeSchedules(
    scheduleId: string,
    preferredDate?: string
  ) {
    const baseSch = this.schedules.find((s) => s.id === scheduleId);
    if (!baseSch) return [];
    const baseOrig = baseSch.origin.split('-')[0].trim().toLowerCase();
    const baseDest = baseSch.destination.split('-')[0].trim().toLowerCase();
    const prefDay = preferredDate || baseSch.departureTime.slice(0, 10);

    const candidates = this.searchSchedules({
      origin: baseOrig,
      destination: baseDest,
      sort: 'departure_asc',
    }).filter((s) => s.id !== scheduleId && s.availableSeats > 0);

    // Prioritize matching preferredDate and include other operators too
    return candidates
      .sort((a, b) => {
        const aSameDay = a.departureTime.slice(0, 10) === prefDay ? 0 : 1;
        const bSameDay = b.departureTime.slice(0, 10) === prefDay ? 0 : 1;
        if (aSameDay !== bSameDay) return aSameDay - bSameDay;
        return (
          Math.abs(new Date(a.departureTime).getTime() - new Date(baseSch.departureTime).getTime()) -
          Math.abs(new Date(b.departureTime).getTime() - new Date(baseSch.departureTime).getTime())
        );
      })
      .slice(0, 6);
  }

  private computeCustomerCancellationPolicy(
    hoursToDeparture: number,
    totalPaid: number,
    waiveFee = false
  ): {
    freeHrs: number;
    urgentHrs: number;
    isPenaltyFree: boolean;
    feePercent: number;
    cancellationFee: number;
    refundAmount: number;
  } {
    const freeHrs = this.platformConfig.customerFreeCancelHours ?? 24;
    const urgentHrs = Math.min(freeHrs, this.platformConfig.customerUrgentCancelHours ?? 4);
    const latePct = this.platformConfig.customerLateCancelFeePct ?? 30;
    const urgentPct = this.platformConfig.customerUrgentCancelFeePct ?? 50;
    const isPenaltyFree = waiveFee || hoursToDeparture >= freeHrs;
    const feePercent = isPenaltyFree
      ? 0
      : hoursToDeparture >= urgentHrs
        ? latePct
        : urgentPct;
    const cancellationFee = Math.round((totalPaid * feePercent) / 100);
    const refundAmount = Math.max(0, totalPaid - cancellationFee);
    return {
      freeHrs,
      urgentHrs,
      isPenaltyFree,
      feePercent,
      cancellationFee,
      refundAmount,
    };
  }

  public getBookingCancellationPreview(bookingId: string, preferredDate?: string) {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found');
    const hoursToDeparture =
      (new Date(booking.outbound.departureTime).getTime() - Date.now()) / 3_600_000;
    const {
      freeHrs,
      isPenaltyFree: isPenaltyFree24h,
      feePercent,
      cancellationFee,
      refundAmount,
    } = this.computeCustomerCancellationPolicy(hoursToDeparture, booking.totalPaid);
    const alternatives = this.findAlternativeSchedules(
      booking.outbound.scheduleId,
      preferredDate
    );
    const cur =
      this.schedules.find((s) => s.id === booking.outbound.scheduleId)?.currency ||
      'INR';
    return {
      bookingId: booking.id,
      pnr: booking.pnr,
      totalPaid: booking.totalPaid,
      hoursToDeparture: Math.round(hoursToDeparture * 10) / 10,
      isPenaltyFree24h,
      feePercent,
      cancellationFee,
      refundAmount,
      policySummary: isPenaltyFree24h
        ? `${freeHrs}+ hours before departure: No extra cancellation fee (100% refund).`
        : feePercent === 0
          ? `Within ${freeHrs} hours of departure: ${cur} 0 cancellation fee configured (100% refund).`
          : `Within ${freeHrs} hours of departure: ${feePercent}% late cancellation fee (${cur} ${cancellationFee}) applies. Net refund: ${cur} ${refundAmount}.`,
      alternatives,
    };
  }

  public cancelBooking(
    bookingId: string,
    reason = 'Passenger requested cancellation',
    actingUserId?: string,
    options?: {
      category?: string;
      preferredDate?: string;
      cancelledBy?: Booking['cancelledBy'];
      waiveFee?: boolean;
    }
  ): Booking {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found');
    if (actingUserId && booking.userId !== actingUserId && booking.agentId !== actingUserId) {
      throw new Error('You do not have permission to cancel this booking.');
    }
    if (booking.status === 'CANCELLED') throw new Error('Booking is already cancelled');
    if (booking.status === 'REJECTED') throw new Error('Rejected bookings cannot be cancelled');
    if (booking.status === 'COMPLETED') throw new Error('Completed trips cannot be cancelled');
    const anyOnboarded =
      booking.status === 'ONBOARDED' ||
      Boolean(booking.outbound.checkedIn) ||
      Boolean(booking.outbound.seatQrTickets?.some((t) => t.checkedIn)) ||
      Boolean(booking.returnLeg?.checkedIn) ||
      Boolean(booking.returnLeg?.seatQrTickets?.some((t) => t.checkedIn));
    if (anyOnboarded) {
      throw new Error('Onboarded passengers cannot cancel their ticket.');
    }

    const hoursToDep =
      (new Date(booking.outbound.departureTime).getTime() - Date.now()) / 3_600_000;
    const {
      freeHrs,
      cancellationFee,
      refundAmount: rawRefundAmount,
    } = this.computeCustomerCancellationPolicy(
      hoursToDep,
      booking.totalPaid,
      Boolean(options?.waiveFee)
    );
    const refundAmount = Math.max(1, rawRefundAmount);

    this.bookedSeatsMap[booking.outbound.scheduleId] = (
      this.bookedSeatsMap[booking.outbound.scheduleId] ?? []
    ).filter((s) => !booking.outbound.seats.includes(s));

    if (booking.returnLeg) {
      this.bookedSeatsMap[booking.returnLeg.scheduleId] = (
        this.bookedSeatsMap[booking.returnLeg.scheduleId] ?? []
      ).filter((s) => !booking.returnLeg!.seats.includes(s));
    }

    const passenger = this.getPassengerById(booking.userId);
    if (passenger) {
      const deduct = Math.min(passenger.points, booking.pointsEarned);
      if (deduct > 0) {
        passenger.points -= deduct;
        passenger.history.unshift({
          id: `lh-${uuidv4().slice(0, 6)}`,
          description: `Points reversed on cancellation (${booking.pnr})`,
          pointsDelta: -deduct,
          createdAt: new Date().toISOString(),
        });
      }
    }

    const nowIso = new Date().toISOString();
    const prevRefundStatus = booking.refundStatus || 'none';
    booking.status = 'CANCELLED';
    booking.cancellationReason = (reason || 'Customer requested cancellation').trim();
    if (options?.category) booking.cancellationCategory = options.category;
    booking.cancellationFee = cancellationFee;
    booking.cancelledBy = options?.cancelledBy || (actingUserId ? 'customer' : 'operator');
    booking.cancelledAt = nowIso;
    booking.requestedRefundAmount = refundAmount;
    booking.refundAmount = refundAmount;
    booking.refundStatus = 'pending_admin';
    booking.refundHistory = [
      ...(booking.refundHistory ?? []),
      {
        id: `rfh-${uuidv4().slice(0, 8)}`,
        decision: 'requested',
        previousStatus: prevRefundStatus,
        newStatus: 'pending_admin',
        amount: refundAmount,
        reason: booking.cancellationReason,
        actor: actingUserId || booking.cancelledBy || 'system',
        createdAt: nowIso,
      },
    ];
    booking.updatedAt = nowIso;

    this.recordLedger({
      eventType: 'refund_requested',
      bookingId: booking.id,
      scheduleId: booking.outbound.scheduleId,
      operatorId: booking.outbound.operatorId,
      agentId: booking.agentId,
      userId: booking.userId,
      actor: actingUserId || booking.cancelledBy || 'customer',
      grossAmount: 0,
      taxAmount: 0,
      platformFee: cancellationFee,
      commissionAmount: 0,
      operatorNetAmount: 0,
      refundAmount,
      currency: 'INR',
      status: 'recorded',
      description: `Refund requested INR ${refundAmount} for ${booking.pnr} (${booking.cancellationReason})`,
    });

    this.recordAudit(
      actingUserId || 'system',
      'refund_requested',
      'booking',
      booking.id,
      `Cancellation refund request INR ${refundAmount} queued for Admin approval (${booking.pnr})`
    );

    const alternatives = this.findAlternativeSchedules(
      booking.outbound.scheduleId,
      options?.preferredDate
    );

    this.addNotification(
      booking.userId,
      `Cancellation Confirmed • Refund Pending Admin Approval (${booking.pnr})`,
      `${
        cancellationFee > 0
          ? `Cancelled (<24h fee INR ${cancellationFee}). Refund request of INR ${refundAmount} is pending Admin approval.`
          : `Cancelled free of charge (24h+ notice). Refund request of INR ${refundAmount} is pending Admin approval.`
      }${
        alternatives.length
          ? ` ${alternatives.length} alternative trips available for ${booking.outbound.origin} → ${booking.outbound.destination}.`
          : ''
      }`,
      'refund',
      {
        origin: booking.outbound.origin,
        destination: booking.outbound.destination,
        date: options?.preferredDate || booking.outbound.departureTime.slice(0, 10),
        alternativeScheduleIds: alternatives.map((a) => a.id),
      }
    );
    this.bumpSync();
    return booking;
  }

  public verifyQrAndCheckIn(
    qrPayloadRaw: string,
    actingOperatorId?: string,
    options?: {
      expectedScheduleId?: string;
      staffName?: string;
      enforceJourneyDate?: boolean;
      previewOnly?: boolean;
      checkInLocation?: string;
    }
  ) {
    let parsed: {
      ticketId?: string;
      qrToken?: string;
      pnr?: string;
      bookingId?: string;
      leg?: 'outbound' | 'return';
      seat?: string;
      scheduleId?: string;
      journeyDate?: string;
    } = {};

    const trimmed = (qrPayloadRaw || '').trim();
    if (trimmed.startsWith('SG-TK-')) {
      parsed = { ticketId: trimmed };
    } else {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new Error('Invalid QR ticket payload.');
      }
    }

    const booking = this.bookings.find(
      (b) =>
        (parsed.bookingId && b.id === parsed.bookingId) ||
        (parsed.pnr && (b.pnr === parsed.pnr || `${b.pnr}-R` === parsed.pnr)) ||
        (parsed.ticketId &&
          (b.outbound.seatQrTickets?.some((t) => t.ticketId === parsed.ticketId) ||
            b.returnLeg?.seatQrTickets?.some((t) => t.ticketId === parsed.ticketId)))
    );
    if (!booking) throw new Error('Ticket not found in SafarGo registry.');
    if (booking.status === 'CANCELLED' || booking.status === 'REJECTED') {
      throw new Error(`Ticket ${booking.pnr} is ${booking.status}. Boarding denied.`);
    }

    this.ensureBookingQrTickets(booking);

    let leg =
      parsed.leg === 'return' && booking.returnLeg ? booking.returnLeg : booking.outbound;
    if (
      parsed.ticketId &&
      booking.returnLeg?.seatQrTickets?.some((t) => t.ticketId === parsed.ticketId)
    ) {
      leg = booking.returnLeg;
    }

    if (actingOperatorId && leg.operatorId !== actingOperatorId) {
      throw new Error('This QR ticket belongs to a different bus operator.');
    }

    if (options?.expectedScheduleId && leg.scheduleId !== options.expectedScheduleId) {
      throw new Error(
        `Wrong bus/trip: this ticket is for ${leg.origin} → ${leg.destination} (${leg.busNumber}), not the active assigned trip.`
      );
    }

    if (options?.enforceJourneyDate && parsed.journeyDate) {
      const legDate = leg.departureTime.slice(0, 10);
      if (parsed.journeyDate !== legDate) {
        throw new Error(`Journey date mismatch (${parsed.journeyDate} vs ${legDate}).`);
      }
    }

    const lockKey = `${booking.id}:${leg.scheduleId}:${parsed.ticketId || parsed.seat || 'all'}`;
    if (!options?.previewOnly) {
      if (this.checkingInTickets.has(lockKey)) {
        throw new Error('ALREADY ONBOARDED: Check-in already in progress for this ticket.');
      }
      this.checkingInTickets.add(lockKey);
    }

    try {
      const nowIso = new Date().toISOString();
      const seatTickets = leg.seatQrTickets ?? [];
      let matchedSeatTicket: SeatQrTicket | undefined;
      const checkInLocation =
        options?.checkInLocation?.trim() || leg.boardingPoint || leg.originTerminal;

      if (parsed.ticketId || parsed.seat) {
        matchedSeatTicket = seatTickets.find(
          (t) =>
            (parsed.ticketId && t.ticketId === parsed.ticketId) ||
            (parsed.seat && t.seat === parsed.seat)
        );
        if (!matchedSeatTicket) {
          throw new Error(`Seat ${parsed.seat || parsed.ticketId} not found on this booking.`);
        }
        if (
          matchedSeatTicket.qrSecretToken &&
          parsed.qrToken &&
          parsed.qrToken !== matchedSeatTicket.qrSecretToken
        ) {
          throw new Error('QR security signature mismatch — possible tampered ticket.');
        }
        if (matchedSeatTicket.checkedIn) {
          const origTime = matchedSeatTicket.checkedInAt || nowIso;
          throw new Error(
            `ALREADY ONBOARDED: Seat ${matchedSeatTicket.seat} (${booking.pnr}) was checked in at ${new Date(
              origTime
            ).toLocaleString()}.`
          );
        }
        if (!options?.previewOnly) {
          matchedSeatTicket.checkedIn = true;
          matchedSeatTicket.checkInStatus = 'ONBOARDED';
          matchedSeatTicket.checkedInAt = nowIso;
          matchedSeatTicket.checkInLocation = checkInLocation;
          if (actingOperatorId) matchedSeatTicket.scannedByOperatorId = actingOperatorId;
          if (options?.staffName) matchedSeatTicket.scannedByStaff = options.staffName;
        }
      } else {
        if (leg.checkedIn) {
          const origTime = leg.checkedInAt || nowIso;
          throw new Error(
            `ALREADY ONBOARDED: Ticket ${booking.pnr} was checked in at ${new Date(
              origTime
            ).toLocaleString()}.`
          );
        }
        if (!options?.previewOnly) {
          seatTickets.forEach((t) => {
            if (!t.checkedIn) {
              t.checkedIn = true;
              t.checkInStatus = 'ONBOARDED';
              t.checkedInAt = nowIso;
              t.checkInLocation = checkInLocation;
              if (actingOperatorId) t.scannedByOperatorId = actingOperatorId;
              if (options?.staffName) t.scannedByStaff = options.staffName;
            }
          });
        }
      }

      const seatNum = matchedSeatTicket?.seat;
      const seatPaxMeta =
        (seatNum && leg.seatPassengers?.find((sp) => sp.seat === seatNum)) ||
        leg.seatPassengers?.[0];
      const resolvedName =
        matchedSeatTicket?.passengerName || seatPaxMeta?.name || booking.passengerName;
      const resolvedEmail =
        matchedSeatTicket?.passengerEmail?.trim() ||
        seatPaxMeta?.email?.trim() ||
        booking.passengerEmail;
      const resolvedPhone =
        matchedSeatTicket?.passengerPhone?.trim() ||
        seatPaxMeta?.phone?.trim() ||
        booking.passengerPhone;

      if (!options?.previewOnly) {
        leg.checkedIn = true;
        leg.checkedInAt = leg.checkedInAt || nowIso;
        const allOutBoarded = (booking.outbound.seatQrTickets ?? []).every((t) => t.checkedIn);
        if (allOutBoarded && (!booking.returnLeg || booking.returnLeg.checkedIn)) {
          booking.status = 'ONBOARDED';
        }
        booking.updatedAt = nowIso;
        this.addNotification(
          booking.userId,
          'You have successfully onboarded your SafarGo bus.',
          `Seat ${seatNum || leg.seats.join(', ')} (${booking.pnr}) checked in at ${checkInLocation} for ${leg.operatorName} (${leg.busNumber}).`,
          'booking'
        );
        this.bumpSync();
      }

      const boardedCount = seatTickets.filter((t) => t.checkedIn).length;
      return {
        valid: true,
        preview: Boolean(options?.previewOnly),
        checkInStatus: !options?.previewOnly
          ? ('ONBOARDED' as const)
          : matchedSeatTicket?.checkInStatus,
        pnr: booking.pnr,
        bookingId: booking.id,
        ticketId: matchedSeatTicket?.ticketId,
        seat: seatNum,
        passengerName: resolvedName,
        passengerAge: seatPaxMeta?.age ? String(seatPaxMeta.age) : undefined,
        passengerGender: seatPaxMeta?.gender,
        passengerEmail: resolvedEmail,
        passengerPhone: resolvedPhone,
        busNumber: leg.busNumber,
        boardingPoint: leg.boardingPoint || leg.originTerminal,
        droppingPoint: leg.droppingPoint || leg.destinationTerminal,
        departureTime: leg.departureTime,
        seats: seatNum ? [seatNum] : leg.seats,
        seatPassengers: leg.seatPassengers ?? [],
        boardedSeatsCount: boardedCount,
        totalSeatsCount: leg.seats.length,
        operatorName: leg.operatorName,
        route: `${leg.origin} → ${leg.destination}`,
        checkedInAt: matchedSeatTicket?.checkedInAt || leg.checkedInAt,
        checkInLocation: matchedSeatTicket?.checkInLocation || checkInLocation,
        onboardingEmailSent: matchedSeatTicket?.onboardingEmailSent,
        onboardingEmailError: matchedSeatTicket?.onboardingEmailError,
      };
    } finally {
      if (!options?.previewOnly) {
        this.checkingInTickets.delete(lockKey);
      }
    }
  }

  public recordTicketOnboardingEmailStatus(
    ticketId: string | undefined,
    sent: boolean,
    errorMsg?: string
  ): void {
    if (!ticketId) return;
    for (const bk of this.bookings) {
      const tk =
        bk.outbound.seatQrTickets?.find((t) => t.ticketId === ticketId) ||
        bk.returnLeg?.seatQrTickets?.find((t) => t.ticketId === ticketId);
      if (tk) {
        tk.onboardingEmailSent = sent;
        tk.onboardingEmailError = sent ? undefined : errorMsg || 'Email delivery failed';
        this.bumpSync();
        return;
      }
    }
  }

  public getTicketForOnboardingEmailResend(ticketId: string, operatorId: string) {
    for (const bk of this.bookings) {
      this.ensureBookingQrTickets(bk);
      const outTk = bk.outbound.seatQrTickets?.find((t) => t.ticketId === ticketId);
      const retTk = bk.returnLeg?.seatQrTickets?.find((t) => t.ticketId === ticketId);
      const tk = outTk || retTk;
      const leg = outTk ? bk.outbound : retTk ? bk.returnLeg! : null;
      if (!tk || !leg) continue;
      if (leg.operatorId !== operatorId) {
        throw new Error('This ticket belongs to a different operator.');
      }
      if (!tk.checkedIn) {
        throw new Error('Passenger has not been checked in yet.');
      }
      const sp = leg.seatPassengers?.find((p) => p.seat === tk.seat);
      const passengerEmail =
        tk.passengerEmail?.trim() || sp?.email?.trim() || bk.passengerEmail;
      return {
        bookingId: bk.id,
        pnr: bk.pnr,
        ticketId: tk.ticketId,
        seat: tk.seat,
        passengerName: tk.passengerName || sp?.name || bk.passengerName,
        passengerEmail,
        operatorName: leg.operatorName,
        busNumber: leg.busNumber,
        route: `${leg.origin} → ${leg.destination}`,
        boardingPoint: leg.boardingPoint || leg.originTerminal,
        checkedInAt: tk.checkedInAt || leg.checkedInAt || new Date().toISOString(),
        checkInLocation:
          tk.checkInLocation || leg.boardingPoint || leg.originTerminal,
      };
    }
    throw new Error('Ticket not found.');
  }

  public verifyQrBatch(
    scans: { qrPayload: string; expectedScheduleId?: string; staffName?: string }[],
    actingOperatorId?: string
  ) {
    return scans.map((item) => {
      try {
        const result = this.verifyQrAndCheckIn(item.qrPayload, actingOperatorId, {
          expectedScheduleId: item.expectedScheduleId,
          staffName: item.staffName,
        });
        return { ok: true, ...result };
      } catch (err) {
        return { ok: false, error: (err as Error).message, qrPayload: item.qrPayload };
      }
    });
  }

  public operatorConfirmOrReject(
    bookingId: string,
    decision: 'confirm' | 'reject',
    operatorId?: string
  ): Booking {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found');
    if (
      operatorId &&
      booking.outbound.operatorId !== operatorId &&
      booking.returnLeg?.operatorId !== operatorId
    ) {
      throw new Error('You do not own this booking.');
    }

    if (
      booking.status === 'CANCELLED' ||
      booking.status === 'REJECTED' ||
      booking.status === 'COMPLETED' ||
      booking.status === 'ONBOARDED' ||
      booking.outbound.checkedIn ||
      booking.outbound.seatQrTickets?.some((t) => t.checkedIn)
    ) {
      throw new Error(`Booking ${booking.pnr} (${booking.status}) cannot be modified in this state.`);
    }

    if (decision === 'confirm') {
      if (booking.status !== 'PENDING_OPERATOR') {
        throw new Error(`Booking ${booking.pnr} is already ${booking.status}.`);
      }
      booking.operatorConfirmed = true;
      booking.status = 'CONFIRMED';
      this.addNotification(
        booking.userId,
        `Operator Confirmed • ${booking.pnr}`,
        `${booking.outbound.operatorName} confirmed your boarding manifest.`,
        'booking'
      );
    } else {
      const nowIso = new Date().toISOString();
      booking.operatorConfirmed = false;
      booking.status = 'REJECTED';
      booking.cancelledBy = 'operator';
      booking.cancelledAt = nowIso;
      booking.cancellationReason = booking.cancellationReason || 'Operator rejected booking';
      booking.requestedRefundAmount = booking.totalPaid;
      booking.refundAmount = booking.totalPaid;
      booking.refundStatus = 'pending_admin';
      booking.refundHistory = [
        ...(booking.refundHistory ?? []),
        {
          id: `rfh-${uuidv4().slice(0, 8)}`,
          decision: 'requested',
          previousStatus: 'none',
          newStatus: 'pending_admin',
          amount: booking.totalPaid,
          reason: booking.cancellationReason,
          actor: operatorId || 'operator',
          createdAt: nowIso,
        },
      ];
      this.recordLedger({
        eventType: 'refund_requested',
        bookingId: booking.id,
        scheduleId: booking.outbound.scheduleId,
        operatorId: booking.outbound.operatorId,
        agentId: booking.agentId,
        userId: booking.userId,
        actor: operatorId || 'operator',
        grossAmount: 0,
        taxAmount: 0,
        platformFee: 0,
        commissionAmount: 0,
        operatorNetAmount: 0,
        refundAmount: booking.totalPaid,
        currency: 'INR',
        status: 'recorded',
        description: `Operator rejected booking ${booking.pnr}; full refund INR ${booking.totalPaid} queued`,
      });
      this.bookedSeatsMap[booking.outbound.scheduleId] = (
        this.bookedSeatsMap[booking.outbound.scheduleId] ?? []
      ).filter((s) => !booking.outbound.seats.includes(s));
      this.addNotification(
        booking.userId,
        `Booking Rejected • Refund Pending Admin Approval (${booking.pnr})`,
        `Operator could not fulfill ${booking.pnr}. Full refund request of INR ${booking.totalPaid} queued for Admin approval.`,
        'refund'
      );
    }

    booking.updatedAt = new Date().toISOString();
    this.bumpSync();
    return booking;
  }

  public addReview(input: {
    userId: string;
    operatorId: string;
    bookingId?: string;
    scheduleId?: string;
    passengerName: string;
    rating: number;
    comment?: string;
    categories?: { punctuality?: number; cleanliness?: number; comfort?: number; staff?: number };
  }): Review {
    const operator = this.operators.find((o) => o.id === input.operatorId);
    if (!operator) throw new Error('Operator not found');

    if (input.bookingId) {
      const bk = this.bookings.find((b) => b.id === input.bookingId);
      if (!bk) throw new Error('Booking not found for review.');
      if (bk.userId !== input.userId) {
        throw new Error('You can only review your own booking.');
      }
      if (
        bk.status === 'REJECTED' ||
        (bk.status === 'CANCELLED' && bk.cancelledBy !== 'operator')
      ) {
        throw new Error('Customer-cancelled or rejected bookings cannot be reviewed.');
      }
      const linkedSchedule = this.schedules.find(
        (s) => s.id === (input.scheduleId || bk.outbound.scheduleId)
      );
      const isOperatorCancelled = bk.status === 'CANCELLED' && bk.cancelledBy === 'operator';
      const isCompletedTrip =
        bk.status === 'COMPLETED' ||
        linkedSchedule?.tripStatus === 'completed' ||
        linkedSchedule?.status === 'completed';
      if (!isOperatorCancelled && !isCompletedTrip) {
        throw new Error('You can rate and review this journey only after the trip is completed.');
      }
      const existingDup = this.reviews.find((r) => r.bookingId === input.bookingId);
      if (existingDup) {
        throw new Error('A review has already been submitted for this booking.');
      }
    }

    const clampedRating = Math.min(5, Math.max(1, Math.round(input.rating)));
    const cleanComment = (input.comment ?? '').trim();
    const issueKeywords =
      /(delay|late|rude|dirty|broken|unsafe|bad|horrible|worst|issue|problem|no ac|ac not|smell|uncomfortable|scam|cancel)/i;
    const requiresAttention =
      clampedRating <= 2 ||
      clampedRating <= 3 ||
      (cleanComment.length > 0 && issueKeywords.test(cleanComment));
    const attentionReason = requiresAttention
      ? clampedRating <= 2
        ? `Urgent low rating (${clampedRating}★) — operator must respond ASAP`
        : clampedRating <= 3
          ? `Low passenger rating (${clampedRating}★)`
          : 'Passenger reported a service issue requiring review'
      : undefined;

    const review: Review = {
      id: `rev-${uuidv4().slice(0, 8)}`,
      operatorId: input.operatorId,
      bookingId: input.bookingId,
      scheduleId: input.scheduleId,
      userId: input.userId,
      passengerName: input.passengerName,
      rating: clampedRating,
      comment: cleanComment,
      categories: input.categories,
      requiresAttention,
      attentionReason,
      escalationStatus: requiresAttention ? 'needs_attention' : 'none',
      createdAt: new Date().toISOString(),
    };
    this.reviews.unshift(review);

    if (requiresAttention) {
      this.operatorAlerts.unshift({
        id: `opal-${uuidv4().slice(0, 8)}`,
        operatorId: operator.id,
        title:
          clampedRating <= 2
            ? `URGENT ${clampedRating}★ Review — Respond ASAP`
            : `Review Requires Attention (${clampedRating}★)`,
        message: `${input.passengerName}: "${cleanComment || 'Rated ' + clampedRating + ' stars'}". Please look into this ASAP and reply — otherwise SafarGo will email you an escalation notice.`,
        severity: clampedRating <= 2 ? 'urgent' : 'warning',
        reviewId: review.id,
        read: false,
        createdAt: new Date().toISOString(),
      });
    }

    const totalScore = operator.rating * operator.reviewCount + clampedRating;
    operator.reviewCount += 1;
    operator.rating = Number((totalScore / operator.reviewCount).toFixed(2));
    if (input.bookingId) {
      this.notifications.forEach((n) => {
        if (
          n.userId === input.userId &&
          n.type === 'trip_completed' &&
          n.metadata?.bookingId === input.bookingId
        ) {
          n.read = true;
          n.metadata = { ...n.metadata, reviewed: true };
        }
      });
    }
    this.bumpSync();
    return review;
  }

  public enrichBookingForClient(booking: Booking) {
    const prepared = this.ensureBookingQrTickets(booking);
    const outSch = this.schedules.find((s) => s.id === prepared.outbound.scheduleId);
    const rev = this.reviews.find((r) => r.bookingId === prepared.id);
    const tripLifecycleState = outSch
      ? this.computeTripLifecycleState(outSch)
      : prepared.status === 'COMPLETED'
        ? 'completed'
        : undefined;
    return {
      ...prepared,
      outbound: {
        ...prepared.outbound,
        arrivalTime: ensureChronologicalArrival(
          prepared.outbound.departureTime,
          prepared.outbound.arrivalTime,
          outSch?.durationMinutes
        ),
      },
      tripLifecycleState,
      isLiveTrip:
        tripLifecycleState === 'in_progress' ||
        outSch?.status === 'departed' ||
        outSch?.tripStatus === 'in_progress',
      hasReview: Boolean(rev),
      existingReview: rev
        ? {
            id: rev.id,
            rating: rev.rating,
            comment: rev.comment,
            operatorResponse: rev.operatorResponse,
            createdAt: rev.createdAt,
          }
        : undefined,
    };
  }

  public respondToReview(
    reviewId: string,
    responseText: string,
    operatorId?: string
  ): Review {
    const review = this.reviews.find((r) => r.id === reviewId);
    if (!review) throw new Error('Review not found.');
    if (operatorId && review.operatorId !== operatorId) {
      throw new Error('This review belongs to another bus operator.');
    }
    const clean = (responseText || '').trim();
    if (!clean) throw new Error('Response message is required.');

    review.operatorResponse = clean;
    review.operatorRespondedAt = new Date().toISOString();
    review.escalationStatus = 'resolved';

    // Mark related alerts read
    this.operatorAlerts
      .filter((a) => a.reviewId === review.id)
      .forEach((a) => {
        a.read = true;
      });

    this.addNotification(
      review.userId,
      'Operator Responded to Your Review',
      `Operator replied: "${clean}"`,
      'loyalty'
    );
    this.bumpSync();
    return review;
  }

  public escalateReviewByAdmin(reviewId: string, customNote?: string): Review {
    const review = this.reviews.find((r) => r.id === reviewId);
    if (!review) throw new Error('Review not found.');
    if (review.operatorResponse) {
      throw new Error('Operator has already responded to this review.');
    }
    const op = this.operators.find((o) => o.id === review.operatorId);
    review.requiresAttention = true;
    review.escalationStatus = 'escalated_by_safargo';
    review.escalatedAt = new Date().toISOString();

    this.operatorAlerts.unshift({
      id: `opal-${uuidv4().slice(0, 8)}`,
      operatorId: review.operatorId,
      title: `URGENT SAFARGO ESCALATION • Look Into Review Immediately`,
      message:
        customNote?.trim() ||
        `Unresponded ${review.rating}★ review from ${review.passengerName} ("${review.comment || 'No comment'}"). SafarGo requires your immediate response & resolution.`,
      severity: 'urgent',
      reviewId: review.id,
      read: false,
      createdAt: new Date().toISOString(),
    });
    if (op) {
      this.bumpSync();
    }
    return review;
  }

  public async dispatchReviewEscalationEmails(
    reviews: Review[],
    customNote?: string
  ): Promise<{ sentCount: number; lastProvider?: string; lastError?: string }> {
    let sentCount = 0;
    let lastProvider: string | undefined;
    let lastError: string | undefined;

    for (const r of reviews) {
      if (r.escalationEmailSentAt) continue;
      const op = this.operators.find((o) => o.id === r.operatorId);
      const targetEmail = (op?.contactEmail || op?.loginEmail || '').trim();
      if (!op || !targetEmail) continue;

      try {
        const res = await sendOperatorReviewEscalationEmail({
          to: targetEmail,
          operatorName: op.name,
          reviewId: r.id,
          passengerName: r.passengerName,
          rating: r.rating,
          comment: r.comment,
          attentionReason: r.attentionReason,
          createdAt: r.createdAt,
          escalatedAt: r.escalatedAt || new Date().toISOString(),
          customNote,
        });
        if (res.sent) {
          r.escalationEmailSentAt = new Date().toISOString();
          r.escalationEmailProvider = res.provider;
          r.escalationEmailError = undefined;
          sentCount++;
          lastProvider = res.provider;
          this.bumpSync();
        }
      } catch (err) {
        r.escalationEmailError = (err as Error).message || 'Email delivery failed';
        lastError = r.escalationEmailError;
        logger.error('operator_review_escalation_email_failed', {
          reviewId: r.id,
          operatorId: op.id,
          error: r.escalationEmailError,
        });
        this.bumpSync();
      }
    }
    return { sentCount, lastProvider, lastError };
  }

  public escalateUnrespondedReviews(slaMinutes = 15): Review[] {
    const cutoff = Date.now() - slaMinutes * 60_000;
    const escalated: Review[] = [];
    for (const r of this.reviews) {
      if (
        r.requiresAttention &&
        !r.operatorResponse &&
        r.escalationStatus === 'needs_attention' &&
        new Date(r.createdAt).getTime() <= cutoff
      ) {
        r.escalationStatus = 'escalated_by_safargo';
        r.escalatedAt = new Date().toISOString();
        this.operatorAlerts.unshift({
          id: `opal-${uuidv4().slice(0, 8)}`,
          operatorId: r.operatorId,
          title: `SLA Breach • Look Into ${r.rating}★ Review Immediately`,
          message: `Review ${r.id} exceeded ${slaMinutes}m SLA without operator reply. SafarGo has emailed you and escalated this for immediate action.`,
          severity: 'urgent',
          reviewId: r.id,
          read: false,
          createdAt: new Date().toISOString(),
        });
        escalated.push(r);
      }
    }
    if (escalated.length > 0) this.bumpSync();
    return escalated;
  }

  public claimReward(
    userId: string,
    rewardId: string
  ): { reward: RewardCatalogItem; loyalty: LoyaltyAccount } {
    const passenger = this.getPassengerById(userId);
    if (!passenger) throw new Error('Passenger account not found');
    const reward = this.rewards.find((r) => r.id === rewardId);
    if (!reward) throw new Error('Reward not found');
    if (passenger.points < reward.pointsCost) {
      throw new Error('Insufficient SafarGo points');
    }

    passenger.points -= reward.pointsCost;
    if (!passenger.claimedRewards.includes(reward.id)) {
      passenger.claimedRewards.push(reward.id);
    }
    passenger.history.unshift({
      id: `lh-${uuidv4().slice(0, 6)}`,
      description: `Claimed ${reward.title} (Code: ${reward.promoCode})`,
      pointsDelta: -reward.pointsCost,
      createdAt: new Date().toISOString(),
    });

    this.addNotification(
      passenger.id,
      `Reward Unlocked: ${reward.promoCode}`,
      `Use promo code ${reward.promoCode} at checkout for INR ${reward.discountValue} off!`,
      'loyalty'
    );
    this.bumpSync();
    return { reward, loyalty: this.toLoyaltyAccount(passenger) };
  }

  public createSupportTicket(input: {
    userId: string;
    bookingId?: string;
    subject: string;
    category: SupportTicket['category'];
    message: string;
  }): SupportTicket {
    const ticket: SupportTicket = {
      id: `tkt-${uuidv4().slice(0, 8)}`,
      userId: input.userId,
      bookingId: input.bookingId,
      subject: input.subject.trim(),
      category: input.category,
      message: input.message.trim(),
      status: 'open',
      createdAt: new Date().toISOString(),
      replies: [
        {
          sender: 'user',
          text: input.message.trim(),
          timestamp: new Date().toISOString(),
        },
      ],
    };
    this.tickets.unshift(ticket);
    this.bumpSync();
    return ticket;
  }

  // --- LIVE BUS TRACKING & REAL DEVICE GPS ---
  private ensureTelemetry(scheduleId: string, idxHint = 0) {
    if (!this.telemetryProgress[scheduleId]) {
      const initial = 0.08 + ((idxHint * 0.13) % 0.5);
      this.telemetryProgress[scheduleId] = {
        progress01: initial,
        speedKmh: 0,
        seq: 0,
        totalMovedMeters: 0,
        trail: [],
      };
    }
    return this.telemetryProgress[scheduleId];
  }

  public tickTelemetry(): void {
    this.schedules.slice(0, 40).forEach((sch, idx) => {
      const st = this.ensureTelemetry(sch.id, idx);
      if (st.overrideLat !== undefined) return;
      const step = 0.0007;
      st.progress01 = st.progress01 >= 0.985 ? 0.05 : st.progress01 + step;
      st.speedKmh = 68;
      st.seq += 1;
    });
  }

  public updateBusGps(
    scheduleId: string,
    lat: number,
    lng: number,
    speedKmh = 0,
    headingDeg?: number,
    accuracyMeters?: number
  ): LiveBusTelemetry {
    const sch = this.schedules.find((s) => s.id === scheduleId);
    if (sch) {
      const lc = this.computeTripLifecycleState(sch);
      if (lc === 'completed' || lc === 'cancelled' || lc === 'expired') {
        throw new Error('Live location tracking is closed because this trip is no longer active.');
      }
    }
    const st = this.ensureTelemetry(scheduleId);
    const nowMs = Date.now();
    const prevLat = st.overrideLat;
    const prevLng = st.overrideLng;
    const prevMs = st.lastRealGpsAtMs ?? nowMs;

    let movedMeters = 0;
    if (prevLat !== undefined && prevLng !== undefined) {
      movedMeters = haversineKm({ lat: prevLat, lng: prevLng }, { lat, lng }) * 1000;
      if (movedMeters >= 0.3) {
        st.totalMovedMeters = Math.round((st.totalMovedMeters + movedMeters) * 10) / 10;
      }
    }

    // Derive exact heading & speed from consecutive GPS points if hardware sensor reports 0
    let resolvedHeading =
      headingDeg !== undefined && !Number.isNaN(headingDeg) && headingDeg > 0
        ? Math.round(headingDeg)
        : st.overrideHeading;
    if (movedMeters >= 0.5 && prevLat !== undefined && prevLng !== undefined) {
      if (headingDeg === undefined || headingDeg <= 0) {
        resolvedHeading = computeHeadingDeg({ lat: prevLat, lng: prevLng }, { lat, lng });
      }
    }

    let resolvedSpeed = Math.max(0, Math.round(speedKmh));
    const dtSec = (nowMs - prevMs) / 1000;
    if (resolvedSpeed === 0 && movedMeters >= 0.6 && dtSec > 0.1 && dtSec < 10) {
      resolvedSpeed = Math.round((movedMeters / dtSec) * 3.6);
    }

    st.overrideLat = Number(lat.toFixed(7));
    st.overrideLng = Number(lng.toFixed(7));
    st.speedKmh = resolvedSpeed;
    st.overrideHeading = resolvedHeading;
    if (accuracyMeters !== undefined && !Number.isNaN(accuracyMeters)) {
      st.accuracyMeters = Math.round(accuracyMeters);
    }
    st.lastRealGpsAtMs = nowMs;
    st.seq += 1;

    // Record exact sub-meter GPS breadcrumb trail
    const lastTrail = st.trail[st.trail.length - 1];
    if (
      !lastTrail ||
      haversineKm(lastTrail, { lat: st.overrideLat, lng: st.overrideLng }) * 1000 >= 0.5
    ) {
      st.trail.push({ lat: st.overrideLat, lng: st.overrideLng });
      if (st.trail.length > 80) st.trail.shift();
    }

    if (this.onTelemetryPush) {
      this.onTelemetryPush(scheduleId);
    }
    return this.getBusTelemetry(scheduleId);
  }

  public clearBusGps(scheduleId: string): LiveBusTelemetry {
    const st = this.ensureTelemetry(scheduleId);
    delete st.overrideLat;
    delete st.overrideLng;
    delete st.overrideHeading;
    delete st.accuracyMeters;
    delete st.lastRealGpsAtMs;
    st.trail = [];
    st.totalMovedMeters = 0;
    if (this.onTelemetryPush) {
      this.onTelemetryPush(scheduleId);
    }
    return this.getBusTelemetry(scheduleId);
  }

  public getBusTelemetry(scheduleId: string): LiveBusTelemetry {
    const idx = this.schedules.findIndex((s) => s.id === scheduleId);
    if (idx === -1) throw new Error('Schedule not found');
    const sch = this.schedules[idx];
    const op = this.operators.find((o) => o.id === sch.operatorId)!;
    const matchedRoute = this.approvedRoutes.find(
      (r) =>
        r.origin.toLowerCase() === sch.origin.toLowerCase() &&
        r.destination.toLowerCase() === sch.destination.toLowerCase()
    );
    const origCity = findCityEntry(sch.origin);
    const destCity = findCityEntry(sch.destination);
    const geom = findCorridorGeometry(sch.origin, sch.destination, {
      originLat: matchedRoute?.originLat ?? origCity?.lat,
      originLng: matchedRoute?.originLng ?? origCity?.lng,
      destLat: matchedRoute?.destLat ?? destCity?.lat,
      destLng: matchedRoute?.destLng ?? destCity?.lng,
      distanceKm: matchedRoute?.distanceKm,
    });

    const st = this.ensureTelemetry(sch.id, idx);
    const pos = interpolateWaypoints(geom.waypoints, st.progress01);

    const isLiveDevice = st.overrideLat !== undefined && st.overrideLng !== undefined;
    const lat = st.overrideLat ?? pos.lat;
    const lng = st.overrideLng ?? pos.lng;
    const headingDeg = st.overrideHeading ?? pos.headingDeg;

    let distanceCoveredKm = Math.round(geom.distanceKm * st.progress01);
    let remainingKm = Math.max(0, geom.distanceKm - distanceCoveredKm);
    let progressPct = Math.round(st.progress01 * 100);
    let nextStop = pos.nextStop;

    if (isLiveDevice) {
      const destPoint = geom.waypoints[geom.waypoints.length - 1];
      remainingKm = Math.round(haversineKm({ lat, lng }, destPoint));
      distanceCoveredKm = Math.max(0, geom.distanceKm - remainingKm);
      progressPct = Math.min(
        100,
        Math.max(0, Math.round((distanceCoveredKm / Math.max(1, geom.distanceKm)) * 100))
      );
      let bestDist = Infinity;
      for (const wp of geom.waypoints) {
        const d = haversineKm({ lat, lng }, wp);
        if (d < bestDist) {
          bestDist = d;
          nextStop = wp.label || nextStop;
        }
      }
    }

    const effectiveSpeed = st.speedKmh > 5 ? st.speedKmh : 55;
    const etaMinutes = Math.max(1, Math.round((remainingKm / effectiveSpeed) * 60));
    const nextStopEtaMinutes = Math.max(
      1,
      Math.round(
        (etaMinutes * Math.max(0.12, 1 - pos.segProgress)) /
          Math.max(1, geom.waypoints.length - 1)
      )
    );
    const lifecycleState = this.computeTripLifecycleState(sch);
    const scheduledArrIso = ensureChronologicalArrival(
      sch.departureTime,
      sch.arrivalTime,
      sch.durationMinutes
    );
    const depMs = new Date(sch.departureTime).getTime();
    const nowMs = Date.now();
    const tripHasStarted =
      lifecycleState === 'in_progress' ||
      sch.status === 'departed' ||
      sch.tripStatus === 'in_progress' ||
      isLiveDevice;
    const computedEtaMs =
      lifecycleState === 'completed' && sch.actualCompletedAt
        ? new Date(sch.actualCompletedAt).getTime()
        : !tripHasStarted && Number.isFinite(depMs) && depMs > nowMs
          ? new Date(scheduledArrIso).getTime()
          : Math.max(nowMs + etaMinutes * 60_000, Number.isFinite(depMs) ? depMs + 60_000 : nowMs);
    const linkedBus = sch.busId ? this.buses.find((b) => b.id === sch.busId) : undefined;

    return {
      scheduleId: sch.id,
      busNumber: sch.busNumber,
      operatorId: op.id,
      operatorName: op.name,
      origin: sch.origin,
      destination: sch.destination,
      lat,
      lng,
      headingDeg,
      speedKmh: st.speedKmh,
      accuracyMeters: st.accuracyMeters,
      gpsSource: isLiveDevice ? 'live_device' : 'simulated',
      seq: st.seq,
      totalMovedMeters: st.totalMovedMeters,
      recentTrail: st.trail,
      progressPct,
      distanceCoveredKm,
      totalDistanceKm: geom.distanceKm,
      etaMinutes,
      etaIso: new Date(computedEtaMs).toISOString(),
      nextStop,
      nextStopEtaMinutes,
      status: etaMinutes <= 15 ? 'arriving_soon' : 'on_time',
      departureTime: sch.departureTime,
      arrivalTime: scheduledArrIso,
      durationMinutes: sch.durationMinutes,
      lifecycleState,
      actualStartedAt: sch.actualStartedAt,
      actualCompletedAt: sch.actualCompletedAt,
      earlyDeparture: sch.earlyDeparture,
      earlyDepartureMinutes: sch.earlyDepartureMinutes,
      earlyDepartureReason: sch.earlyDepartureReason,
      driverName: sch.assignedDriverName || linkedBus?.driverName,
      driverPhone: sch.assignedDriverPhone || linkedBus?.driverPhone,
      waypoints: geom.waypoints,
      updatedAtMs: st.lastRealGpsAtMs ?? Date.now(),
      lastRealGpsAtMs: st.lastRealGpsAtMs,
    };
  }

  public getAllLiveBuses(filterOperatorId?: string): LiveBusTelemetry[] {
    this.autoCompleteElapsedTrips();
    return this.schedules
      .filter((s) => {
        const op = this.operators.find((o) => o.id === s.operatorId);
        if (!op || op.accountStatus !== 'active') return false;
        if (filterOperatorId && s.operatorId !== filterOperatorId) return false;
        const lc = this.computeTripLifecycleState(s);
        if (lc === 'completed' || lc === 'cancelled' || lc === 'draft' || lc === 'expired') {
          return false;
        }
        return true;
      })
      .slice(0, 30)
      .map((s) => this.getBusTelemetry(s.id));
  }

  // --- BUS OPERATOR ONBOARDING, LOGIN & ISOLATED WORKSPACE ---
  public registerOperator(input: {
    name: string;
    code: string;
    fleetType: string;
    contactEmail: string;
    loginEmail?: string;
    password: string;
    phone?: string;
    countryCode?: string;
    requireSmsOtp?: boolean;
    smsVerificationToken?: string;
    requireEmailOtp?: boolean;
    emailVerificationToken?: string;
    hqCity?: string;
    taxId?: string;
    fleetSize?: number;
    amenities?: string[];
    licenseNumber: string;
    logoColor?: string;
    currency?: string;
  }) {
    const loginEmail = (input.loginEmail || input.contactEmail).trim().toLowerCase();
    if (!input.password || input.password.length < 4) {
      throw new Error('Operator password must be at least 4 characters.');
    }
    if (
      this.operators.some(
        (o) =>
          (o.loginEmail || o.contactEmail || '').toLowerCase() === loginEmail
      )
    ) {
      throw new Error(`An operator account with login ${loginEmail} already exists.`);
    }

    let formattedPhone = input.phone?.trim();
    let mobileVerified = false;
    const verificationToken = input.emailVerificationToken || input.smsVerificationToken;
    if (input.requireEmailOtp || (verificationToken && !input.smsVerificationToken)) {
      const challenge = this.otpChallenges.find(
        (c) =>
          c.purpose === 'operator_signup' &&
          c.target === loginEmail &&
          c.verificationProofToken &&
          c.verificationProofToken === verificationToken
      );
      if (!challenge || !challenge.verificationProofExpiresAtMs) {
        throw new Error('Operator email must be verified via Email OTP before creating account.');
      }
      if (challenge.verificationProofExpiresAtMs < Date.now()) {
        throw new Error('Email OTP verification expired. Please verify your email again.');
      }
      challenge.verificationProofToken = undefined;
      challenge.verificationProofExpiresAtMs = undefined;
      if (formattedPhone) {
        formattedPhone = this.assertPhoneNotRegisteredAcrossAccounts(
          formattedPhone,
          input.countryCode || 'IN'
        );
      }
    } else if (input.requireSmsOtp) {
      const parsed = normalizePhoneNumber(
        formattedPhone || '',
        ((input.countryCode || 'IN').toUpperCase() || 'IN') as CountryCode
      );
      if (!parsed.valid) {
        throw new Error('A valid dispatch mobile number is required for verification.');
      }
      const challenge = this.otpChallenges.find(
        (c) =>
          c.purpose === 'operator_signup' &&
          (c.target === parsed.e164 || c.target === loginEmail) &&
          c.verificationProofToken &&
          c.verificationProofToken === verificationToken
      );
      if (!challenge || !challenge.verificationProofExpiresAtMs) {
        throw new Error('Operator account must be verified via OTP before creating account.');
      }
      if (challenge.verificationProofExpiresAtMs < Date.now()) {
        throw new Error('OTP verification expired. Please verify again.');
      }
      challenge.verificationProofToken = undefined;
      challenge.verificationProofExpiresAtMs = undefined;
      formattedPhone = this.assertPhoneNotRegisteredAcrossAccounts(
        parsed.e164,
        input.countryCode || 'IN'
      );
      mobileVerified = challenge.channel === 'sms';
    } else if (formattedPhone) {
      formattedPhone = this.assertPhoneNotRegisteredAcrossAccounts(
        formattedPhone,
        input.countryCode || 'IN'
      );
    }

    const op: Operator = {
      id: `op-${uuidv4().slice(0, 6)}`,
      name: input.name.trim(),
      code: input.code.trim().toUpperCase().slice(0, 4),
      logoColor: input.logoColor || '#0F766E',
      rating: 5.0,
      reviewCount: 0,
      fleetType: input.fleetType.trim(),
      verified: false,
      accountStatus: 'pending',
      contactEmail: input.contactEmail.trim(),
      loginEmail,
      passwordHash: hashPassword(input.password),
      phone: formattedPhone,
      mobileVerified,
      hqCity: input.hqCity?.trim(),
      taxId: input.taxId?.trim(),
      fleetSize: input.fleetSize ?? 10,
      amenities: input.amenities ?? ['Wi-Fi', 'AC', 'Live GPS'],
      licenseNumber: input.licenseNumber.trim(),
      currency: input.currency?.trim().toUpperCase() || 'INR',
      createdAt: new Date().toISOString(),
    };
    this.operators.unshift(op);
    const session = this.issueSession('operator', loginEmail, { operatorId: op.id });
    this.bumpSync();
    return { token: session.token, operator: sanitizeOperator(op) };
  }

  public assertOperatorApproved(operatorId: string): Operator {
    const op = this.operators.find((o) => o.id === operatorId);
    if (!op) throw new Error('Operator not found');
    if (op.accountStatus === 'pending' || !op.verified) {
      throw new Error(
        'Operator account is pending Admin approval. Uploading routes, trips, and mobile GPS unlock after Admin verification.'
      );
    }
    if (op.accountStatus === 'suspended') {
      const err = new Error(SUSPENDED_ACCOUNT_MESSAGE);
      (err as any).status = 403;
      (err as any).code = 'ACCOUNT_SUSPENDED';
      throw err;
    }
    return op;
  }

  public async loginOperatorWithOtp(
    identifier: string,
    password: string,
    options?: { requireApproved?: boolean; requireSmsOtp?: boolean; otpChannel?: 'sms' | 'email' }
  ) {
    const cleanId = identifier.trim().toLowerCase();
    const op = this.operators.find(
      (o) =>
        (o.loginEmail || o.contactEmail || '').toLowerCase() === cleanId ||
        o.code.toLowerCase() === cleanId
    );
    if (!op) throw new Error('Operator account not found.');
    if (!op.passwordHash || hashPassword(password) !== op.passwordHash) {
      throw new Error('Invalid operator password.');
    }
    if (op.accountStatus === 'suspended') {
      const err = new Error(SUSPENDED_ACCOUNT_MESSAGE);
      (err as any).status = 403;
      (err as any).code = 'ACCOUNT_SUSPENDED';
      throw err;
    }
    if (op.accountStatus === 'rejected') {
      throw new Error('This operator account application was rejected by Admin.');
    }
    if (options?.requireApproved && (op.accountStatus === 'pending' || !op.verified)) {
      throw new Error(
        'Operator account is pending Admin approval. Ask Admin to approve your account first.'
      );
    }

    if (options?.requireSmsOtp) {
      const useEmail =
        options?.otpChannel === 'email' || (this.persistenceEnabled && !isTwilioSmsEnabled());
      const opEmail = (op.loginEmail || op.contactEmail || '').trim().toLowerCase();
      if (useEmail && opEmail) {
        const otpRes = await this.requestOtp({
          target: opEmail,
          channel: 'email',
          purpose: 'operator_login_otp',
          accountId: op.id,
          role: 'operator',
          bypassCooldown: true,
        });
        return {
          verificationRequired: true,
          channel: 'email' as const,
          role: 'operator' as const,
          purpose: 'operator_login_otp' as const,
          target: otpRes.target,
          maskedTarget: otpRes.maskedTarget,
          phone: op.phone || '',
          expiresInSeconds: otpRes.expiresInSeconds,
          resendAfterSeconds: otpRes.resendAfterSeconds,
        };
      }
      if (op.phone) {
        const parsed = normalizePhoneNumber(op.phone, 'IN');
        if (parsed.valid) {
          const otpRes = await this.requestOtp({
            target: parsed.e164,
            channel: 'sms',
            purpose: 'operator_login_otp',
            accountId: op.id,
            role: 'operator',
            bypassCooldown: true,
          });
          return {
            verificationRequired: true,
            channel: 'sms' as const,
            role: 'operator' as const,
            purpose: 'operator_login_otp' as const,
            target: otpRes.target,
            maskedTarget: otpRes.maskedTarget,
            phone: otpRes.target,
            expiresInSeconds: otpRes.expiresInSeconds,
            resendAfterSeconds: otpRes.resendAfterSeconds,
          };
        }
      }
    }

    const session = this.issueSession('operator', op.loginEmail || cleanId, {
      operatorId: op.id,
    });
    const mySchedules = this.schedules.filter((s) => s.operatorId === op.id);
    const myBuses = mySchedules.slice(0, 20).map((s) => this.getBusTelemetry(s.id));
    return {
      role: 'operator' as const,
      token: session.token,
      operator: sanitizeOperator(op),
      schedules: mySchedules,
      buses: myBuses,
    };
  }

  public loginOperator(
    identifier: string,
    password: string,
    options?: { requireApproved?: boolean }
  ) {
    const cleanId = identifier.trim().toLowerCase();
    const op = this.operators.find(
      (o) =>
        (o.loginEmail || o.contactEmail || '').toLowerCase() === cleanId ||
        o.code.toLowerCase() === cleanId
    );
    if (!op) throw new Error('Operator account not found.');
    if (!op.passwordHash || hashPassword(password) !== op.passwordHash) {
      throw new Error('Invalid operator password.');
    }
    if (op.accountStatus === 'suspended') {
      const err = new Error(SUSPENDED_ACCOUNT_MESSAGE);
      (err as any).status = 403;
      (err as any).code = 'ACCOUNT_SUSPENDED';
      throw err;
    }
    if (op.accountStatus === 'rejected') {
      throw new Error('This operator account application was rejected by Admin.');
    }
    if (options?.requireApproved && (op.accountStatus === 'pending' || !op.verified)) {
      throw new Error(
        'Operator account is pending Admin approval. Ask Admin to approve your account first.'
      );
    }

    const session = this.issueSession('operator', op.loginEmail || cleanId, {
      operatorId: op.id,
    });
    const mySchedules = this.schedules
      .filter((s) => s.operatorId === op.id)
      .map((s) => this.enrichOperatorSchedule(s));
    const myBuses = mySchedules
      .filter((s) => !['completed', 'cancelled', 'draft', 'expired'].includes(s.lifecycleState || ''))
      .slice(0, 20)
      .map((s) => this.getBusTelemetry(s.id));
    return {
      token: session.token,
      operator: sanitizeOperator(op),
      schedules: mySchedules,
      buses: myBuses,
    };
  }

  // --- BUS REGISTRY & VISUAL SEAT LAYOUTS ---
  public registerBus(input: {
    operatorId: string;
    busName: string;
    registrationNumber: string;
    category?: RegisteredBus['category'];
    acType?: RegisteredBus['acType'];
    coachType?: RegisteredBus['coachType'];
    layoutPreset?: string;
    hasUpperDeck?: boolean;
    rows?: number;
    cols?: number;
    upperRows?: number;
    upperCols?: number;
    amenities?: string[];
    images?: string[];
    seats?: BusSeatCell[];
  }): RegisteredBus {
    const op = this.assertOperatorApproved(input.operatorId);
    const regNo = input.registrationNumber.trim().toUpperCase();
    if (!regNo || !input.busName.trim()) {
      throw new Error('Bus name and registration number are required.');
    }
    if (
      this.buses.some(
        (b) =>
          b.operatorId === op.id &&
          b.registrationNumber.toLowerCase() === regNo.toLowerCase()
      )
    ) {
      throw new Error(`Bus with registration ${regNo} already exists in your fleet.`);
    }

    const preset = input.layoutPreset || '2+2';
    const generated =
      input.seats && input.seats.length > 0
        ? null
        : buildPresetSeatCells(preset, {
            rows: input.rows,
            hasUpperDeck: input.hasUpperDeck,
          });

    const seats = input.seats && input.seats.length > 0 ? input.seats : generated!.seats;
    const seatNums = seats
      .filter((c) => isBookableSeatCell(c.cellType))
      .map((c) => (c.seatNumber || '').trim())
      .filter(Boolean);
    if (!seatNums.length) {
      throw new Error('Bus layout must contain at least 1 numbered passenger seat.');
    }
    if (new Set(seatNums).size !== seatNums.length) {
      throw new Error('Duplicate seat numbers detected in bus layout.');
    }

    const now = new Date().toISOString();
    const bus: RegisteredBus = {
      id: `bus-${uuidv4().slice(0, 6)}`,
      operatorId: op.id,
      busName: input.busName.trim(),
      registrationNumber: regNo,
      category: input.category || 'Executive Coach',
      acType: input.acType || 'AC',
      coachType:
        input.coachType ||
        (preset.includes('Sleeper') ? 'Sleeper' : 'Seater'),
      layoutPreset: preset,
      hasUpperDeck:
        input.seats && input.seats.length > 0
          ? Boolean(input.hasUpperDeck || seats.some((s) => s.deck === 'upper'))
          : generated!.hasUpperDeck,
      rows: input.rows ?? generated?.rows ?? 9,
      cols: input.cols ?? generated?.cols ?? 5,
      upperRows: input.upperRows ?? generated?.upperRows,
      upperCols: input.upperCols ?? generated?.upperCols,
      totalSeats: seatNums.length,
      amenities: input.amenities ?? op.amenities ?? ['Wi-Fi', 'AC', 'USB-C Power', 'Live GPS'],
      images: input.images ?? [],
      seats,
      createdAt: now,
      updatedAt: now,
    };

    this.buses.unshift(bus);
    this.bumpSync();
    return bus;
  }

  public updateBus(
    busId: string,
    input: Partial<Omit<RegisteredBus, 'id' | 'operatorId' | 'createdAt'>>,
    ownerOperatorId?: string
  ): RegisteredBus {
    const bus = this.buses.find((b) => b.id === busId);
    if (!bus) throw new Error('Registered bus not found.');
    if (ownerOperatorId && bus.operatorId !== ownerOperatorId) {
      throw new Error('You do not own this bus.');
    }
    this.assertOperatorApproved(bus.operatorId);

    const nextSeats = input.seats ?? bus.seats;
    const seatNums = nextSeats
      .filter((c) => isBookableSeatCell(c.cellType))
      .map((c) => (c.seatNumber || '').trim())
      .filter(Boolean);
    if (!seatNums.length) {
      throw new Error('Bus layout must contain at least 1 numbered passenger seat.');
    }
    if (new Set(seatNums).size !== seatNums.length) {
      throw new Error('Duplicate seat numbers detected in bus layout.');
    }

    Object.assign(bus, {
      ...input,
      seats: nextSeats,
      totalSeats: seatNums.length,
      hasUpperDeck: Boolean(
        input.hasUpperDeck ?? nextSeats.some((s) => s.deck === 'upper')
      ),
      updatedAt: new Date().toISOString(),
    });
    this.bumpSync();
    return bus;
  }

  public deleteBus(busId: string, ownerOperatorId?: string): void {
    const idx = this.buses.findIndex((b) => b.id === busId);
    if (idx === -1) throw new Error('Registered bus not found.');
    if (ownerOperatorId && this.buses[idx].operatorId !== ownerOperatorId) {
      throw new Error('You do not own this bus.');
    }
    this.buses.splice(idx, 1);
    this.bumpSync();
  }

  public saveSeatTemplate(input: {
    operatorId: string;
    name: string;
    layoutPreset: string;
    hasUpperDeck: boolean;
    rows: number;
    cols: number;
    upperRows?: number;
    upperCols?: number;
    seats: BusSeatCell[];
  }): SeatTemplate {
    this.assertOperatorApproved(input.operatorId);
    const totalSeats = input.seats.filter(
      (c) => isBookableSeatCell(c.cellType) && c.seatNumber
    ).length;
    const tpl: SeatTemplate = {
      id: `tpl-${uuidv4().slice(0, 6)}`,
      operatorId: input.operatorId,
      name: input.name.trim(),
      layoutPreset: input.layoutPreset,
      hasUpperDeck: input.hasUpperDeck,
      rows: input.rows,
      cols: input.cols,
      upperRows: input.upperRows,
      upperCols: input.upperCols,
      totalSeats,
      seats: input.seats,
      createdAt: new Date().toISOString(),
    };
    this.seatTemplates.unshift(tpl);
    this.bumpSync();
    return tpl;
  }

  public deleteSeatTemplate(templateId: string, ownerOperatorId?: string): void {
    const idx = this.seatTemplates.findIndex((t) => t.id === templateId);
    if (idx === -1) throw new Error('Template not found.');
    if (ownerOperatorId && this.seatTemplates[idx].operatorId !== ownerOperatorId) {
      throw new Error('You do not own this template.');
    }
    this.seatTemplates.splice(idx, 1);
    this.bumpSync();
  }

  private assertNoBusScheduleConflict(
    operatorId: string,
    busId: string | undefined,
    busNumber: string,
    departureIso: string,
    durationMinutes: number,
    excludeScheduleId?: string
  ): void {
    const depMs = new Date(departureIso).getTime();
    const arrMs = depMs + durationMinutes * 60_000;
    const cleanNum = busNumber.trim().toLowerCase();

    const conflict = this.schedules.find((s) => {
      if (excludeScheduleId && s.id === excludeScheduleId) return false;
      if (s.operatorId !== operatorId) return false;
      if (s.status === 'cancelled' || s.tripStatus === 'cancelled') return false;
      const sameVehicle =
        (busId && s.busId && s.busId === busId) ||
        s.busNumber.trim().toLowerCase() === cleanNum;
      if (!sameVehicle) return false;
      const sStart = new Date(s.departureTime).getTime();
      const sEnd = new Date(s.arrivalTime).getTime();
      return depMs < sEnd && sStart < arrMs;
    });

    if (conflict) {
      throw new Error(
        `Scheduling conflict: Bus ${busNumber} is already assigned to ${conflict.origin} → ${conflict.destination} departing ${new Date(
          conflict.departureTime
        ).toLocaleString()}.`
      );
    }
  }

  public addApprovedRoute(input: {
    operatorId: string;
    origin: string;
    originTerminal?: string;
    destination: string;
    destinationTerminal?: string;
    originLat?: number;
    originLng?: number;
    destLat?: number;
    destLng?: number;
    distanceKm?: number;
    estimatedMinutes?: number;
    basePrice?: number;
    stops?: RouteStop[];
    boardingPoints?: string[];
    droppingPoints?: string[];
    busId?: string;
    status?: 'draft' | 'published';
    autoPublishSchedule?: boolean;
    busNumber?: string;
    busClass?: Schedule['busClass'];
    departureTime?: string;
    repeatDays?: number;
    weekdays?: number[];
    seatPricing?: Record<string, number>;
    weekendSurchargePct?: number;
  }): { route: ApprovedRoute; schedule?: Schedule; schedulesCreated: number } {
    const op = this.assertOperatorApproved(input.operatorId);

    const est = estimateRouteMetrics({
      origin: input.origin,
      destination: input.destination,
      originLat: input.originLat,
      originLng: input.originLng,
      destLat: input.destLat,
      destLng: input.destLng,
    });

    const distanceKm =
      input.distanceKm && input.distanceKm > 0 ? Math.round(input.distanceKm) : est.distanceKm;
    const estimatedMinutes =
      input.estimatedMinutes && input.estimatedMinutes > 0
        ? Math.round(input.estimatedMinutes)
        : est.estimatedMinutes;
    const basePrice =
      input.basePrice && input.basePrice > 0 ? Math.round(input.basePrice) : est.suggestedPrice;

    const originTerminal = input.originTerminal?.trim() || est.originTerminal;
    const destinationTerminal =
      input.destinationTerminal?.trim() || est.destinationTerminal;
    const boardingPoints = input.boardingPoints?.length
      ? input.boardingPoints
      : [originTerminal];
    const droppingPoints = input.droppingPoints?.length
      ? input.droppingPoints
      : [destinationTerminal];

    const requireAppr = this.platformConfig.requireRouteApproval;
    const route: ApprovedRoute = {
      id: `rt-${uuidv4().slice(0, 6)}`,
      operatorId: input.operatorId,
      origin: est.origin,
      originTerminal,
      destination: est.destination,
      destinationTerminal,
      originLat: est.originLat,
      originLng: est.originLng,
      destLat: est.destLat,
      destLng: est.destLng,
      distanceKm,
      estimatedMinutes,
      basePrice,
      stops: input.stops ?? [],
      boardingPoints,
      droppingPoints,
      busId: input.busId,
      status: input.status || (input.autoPublishSchedule === false ? 'draft' : 'published'),
      approvalStatus: requireAppr ? 'pending' : 'approved',
      approved: !requireAppr,
      createdAt: new Date().toISOString(),
    };

    let publishedSchedule: Schedule | undefined;
    let schedulesCreated = 0;
    if (input.autoPublishSchedule !== false && route.approved) {
      const days = Math.min(30, Math.max(1, Number(input.repeatDays) || 14));
      const baseDepMs = input.departureTime
        ? new Date(input.departureTime).getTime()
        : Date.now() + 90 * 60_000;
      const linkedBus = input.busId
        ? this.buses.find((b) => b.id === input.busId && b.operatorId === op.id)
        : undefined;
      const baseBus =
        linkedBus?.registrationNumber ||
        input.busNumber?.trim() ||
        `${op.code}-${Math.floor(200 + Math.random() * 799)}`;

      for (let d = 0; d < days; d++) {
        const depDate = new Date(baseDepMs + d * 86_400_000);
        if (input.weekdays && input.weekdays.length > 0 && !input.weekdays.includes(depDate.getDay())) {
          continue;
        }
        const sch = this.addSchedule({
          operatorId: input.operatorId,
          busId: linkedBus?.id,
          routeId: route.id,
          busNumber: baseBus,
          busClass: linkedBus?.category || input.busClass || 'Executive Coach',
          origin: route.origin,
          originTerminal: route.originTerminal,
          destination: route.destination,
          destinationTerminal: route.destinationTerminal,
          boardingPoints,
          droppingPoints,
          stops: route.stops,
          departureTime: depDate.toISOString(),
          durationMinutes: estimatedMinutes,
          price: basePrice,
          tripStatus: input.status === 'draft' ? 'draft' : 'published',
          seatPricing: input.seatPricing,
          weekendSurchargePct: input.weekendSurchargePct,
        });
        schedulesCreated++;
        if (!publishedSchedule) {
          publishedSchedule = sch;
          route.autoScheduleId = sch.id;
        }
      }
    }

    this.approvedRoutes.unshift(route);
    this.bumpSync();
    return { route, schedule: publishedSchedule, schedulesCreated };
  }

  public addSchedule(input: {
    operatorId: string;
    busId?: string;
    routeId?: string;
    busNumber: string;
    busClass: Schedule['busClass'];
    origin: string;
    originTerminal: string;
    destination: string;
    destinationTerminal: string;
    boardingPoints?: string[];
    droppingPoints?: string[];
    stops?: RouteStop[];
    departureTime: string;
    durationMinutes: number;
    price: number;
    totalSeats?: number;
    tripStatus?: 'draft' | 'published';
    seatPricing?: Record<string, number>;
    blockedSeats?: string[];
    weekendSurchargePct?: number;
  }): Schedule {
    const op = this.assertOperatorApproved(input.operatorId);
    const linkedBus = input.busId
      ? this.buses.find((b) => b.id === input.busId && b.operatorId === op.id)
      : this.buses.find(
          (b) =>
            b.operatorId === op.id &&
            b.registrationNumber.toLowerCase() === input.busNumber.trim().toLowerCase()
        );

    const effectiveBusNumber = linkedBus?.registrationNumber || input.busNumber.trim();
    const effectiveBusClass = linkedBus?.category || input.busClass;

    this.assertNoBusScheduleConflict(
      op.id,
      linkedBus?.id,
      effectiveBusNumber,
      input.departureTime,
      input.durationMinutes
    );

    const arrIso = new Date(
      new Date(input.departureTime).getTime() + input.durationMinutes * 60_000
    ).toISOString();

    const customSeats = linkedBus
      ? linkedBus.seats.map((c) => ({ ...c }))
      : undefined;
    const totalSeats = linkedBus
      ? linkedBus.totalSeats
      : input.totalSeats ?? 36;

    const sch: Schedule = {
      id: `sch-${uuidv4().slice(0, 6)}`,
      operatorId: op.id,
      busId: linkedBus?.id ?? input.busId,
      routeId: input.routeId,
      busNumber: effectiveBusNumber,
      busName: linkedBus?.busName || `${op.name} ${effectiveBusClass}`,
      busClass: effectiveBusClass,
      origin: input.origin,
      originTerminal: input.originTerminal,
      destination: input.destination,
      destinationTerminal: input.destinationTerminal,
      boardingPoints: input.boardingPoints?.length
        ? input.boardingPoints
        : [input.originTerminal],
      droppingPoints: input.droppingPoints?.length
        ? input.droppingPoints
        : [input.destinationTerminal],
      departureTime: input.departureTime,
      arrivalTime: arrIso,
      durationMinutes: input.durationMinutes,
      price: input.price,
      currency: op.currency || 'INR',
      totalSeats,
      amenities:
        linkedBus?.amenities ??
        op.amenities ??
        ['Wi-Fi', 'AC', 'USB-C Power', 'Live GPS'],
      cancellationPolicy: 'Free up to 24h (90% refund), 70% up to 4h before departure.',
      stops: input.stops ?? [],
      status: 'scheduled',
      tripStatus: input.tripStatus ?? 'published',
      seatPricing: input.seatPricing ? { ...input.seatPricing } : undefined,
      blockedSeats: input.blockedSeats ? [...new Set(input.blockedSeats)] : [],
      customSeats,
      weekendSurchargePct: input.weekendSurchargePct,
    };
    this.schedules.unshift(sch);
    this.bookedSeatsMap[sch.id] = [];
    this.bumpSync();
    return sch;
  }

  private assertScheduleEditable(sch: Schedule): void {
    if (sch.status === 'completed' || sch.tripStatus === 'completed') {
      throw new Error('Completed trips are read-only and cannot be edited or modified.');
    }
  }

  public updateSchedule(
    scheduleId: string,
    input: {
      busId?: string;
      origin?: string;
      originTerminal?: string;
      destination?: string;
      destinationTerminal?: string;
      boardingPoints?: string[];
      droppingPoints?: string[];
      stops?: RouteStop[];
      departureTime?: string;
      durationMinutes?: number;
      price?: number;
      tripStatus?: 'draft' | 'published' | 'in_progress' | 'completed' | 'cancelled';
      status?: Schedule['status'];
      seatPricing?: Record<string, number>;
      blockedSeats?: string[];
      weekendSurchargePct?: number;
    },
    ownerOperatorId?: string
  ): Schedule {
    const sch = this.schedules.find((s) => s.id === scheduleId);
    if (!sch) throw new Error('Schedule not found');
    if (ownerOperatorId && sch.operatorId !== ownerOperatorId) {
      throw new Error('You do not own this schedule.');
    }
    this.assertOperatorApproved(sch.operatorId);
    this.assertScheduleEditable(sch);

    const confirmedBooked = this.bookedSeatsMap[scheduleId] ?? [];

    let nextBus: RegisteredBus | undefined;
    if (input.busId && input.busId !== sch.busId) {
      nextBus = this.buses.find(
        (b) => b.id === input.busId && b.operatorId === sch.operatorId
      );
      if (!nextBus) throw new Error('Selected bus not found in your fleet.');
      const nextSeatSet = new Set(
        nextBus.seats
          .filter((c) => isBookableSeatCell(c.cellType) && c.seatNumber)
          .map((c) => c.seatNumber!)
      );
      const missingBooked = confirmedBooked.filter((s) => !nextSeatSet.has(s));
      if (missingBooked.length > 0) {
        throw new Error(
          `Cannot assign bus ${nextBus.registrationNumber}: confirmed passenger seat(s) ${missingBooked.join(
            ', '
          )} do not exist on this bus layout.`
        );
      }
    }

    const nextDep = input.departureTime ?? sch.departureTime;
    const nextDur = input.durationMinutes ?? sch.durationMinutes;
    const nextBusNumber = nextBus?.registrationNumber ?? sch.busNumber;
    const nextBusId = nextBus?.id ?? sch.busId;

    if (input.departureTime || input.durationMinutes || input.busId) {
      this.assertNoBusScheduleConflict(
        sch.operatorId,
        nextBusId,
        nextBusNumber,
        nextDep,
        nextDur,
        sch.id
      );
    }

    if (nextBus) {
      sch.busId = nextBus.id;
      sch.busNumber = nextBus.registrationNumber;
      sch.busName = nextBus.busName;
      sch.busClass = nextBus.category;
      sch.totalSeats = nextBus.totalSeats;
      sch.amenities = nextBus.amenities;
      sch.customSeats = nextBus.seats.map((c) => ({ ...c }));
    }

    if (input.origin !== undefined) sch.origin = input.origin;
    if (input.originTerminal !== undefined) sch.originTerminal = input.originTerminal;
    if (input.destination !== undefined) sch.destination = input.destination;
    if (input.destinationTerminal !== undefined) sch.destinationTerminal = input.destinationTerminal;
    if (input.boardingPoints !== undefined) sch.boardingPoints = input.boardingPoints;
    if (input.droppingPoints !== undefined) sch.droppingPoints = input.droppingPoints;
    if (input.stops !== undefined) sch.stops = input.stops;
    if (input.departureTime !== undefined || input.durationMinutes !== undefined) {
      sch.departureTime = nextDep;
      sch.durationMinutes = nextDur;
      sch.arrivalTime = new Date(
        new Date(nextDep).getTime() + nextDur * 60_000
      ).toISOString();
    }
    if (input.price !== undefined && input.price > 0) sch.price = Math.round(input.price);
    if (input.tripStatus !== undefined) {
      sch.tripStatus = input.tripStatus;
      if (input.tripStatus === 'published') {
        if (sch.status === 'cancelled') sch.status = 'scheduled';
        if (sch.routeId) {
          const linkedRoute = this.approvedRoutes.find((r) => r.id === sch.routeId);
          if (linkedRoute && linkedRoute.status === 'draft') {
            linkedRoute.status = 'published';
          }
        }
      }
    }
    if (input.status !== undefined) sch.status = input.status;
    if (input.seatPricing !== undefined) sch.seatPricing = { ...input.seatPricing };
    if (input.weekendSurchargePct !== undefined) {
      sch.weekendSurchargePct = input.weekendSurchargePct;
    }
    if (input.blockedSeats !== undefined) {
      const bookedSet = new Set(confirmedBooked);
      sch.blockedSeats = [...new Set(input.blockedSeats)].filter((s) => !bookedSet.has(s));
    }

    this.bumpSync();
    return sch;
  }

  public startLiveTrip(
    scheduleId: string,
    ownerOperatorId?: string,
    options?: { earlyDepartureReason?: string; startedBy?: string }
  ): Schedule {
    const sch = this.schedules.find((s) => s.id === scheduleId);
    if (!sch) throw new Error('Schedule not found');
    if (ownerOperatorId && sch.operatorId !== ownerOperatorId) {
      throw new Error('You do not own this schedule.');
    }
    this.assertOperatorApproved(sch.operatorId);
    if (sch.status === 'cancelled' || sch.tripStatus === 'cancelled') {
      throw new Error('Cancelled trips cannot be started.');
    }
    if (sch.status === 'completed' || sch.tripStatus === 'completed') {
      throw new Error('Completed trips cannot be restarted.');
    }
    if (sch.status === 'departed' && sch.tripStatus === 'in_progress') {
      return { ...sch, lifecycleState: this.computeTripLifecycleState(sch) };
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const scheduledDepMs = new Date(sch.departureTime).getTime();
    const isEarlyDeparture = Number.isFinite(scheduledDepMs) && nowMs < scheduledDepMs;
    const cleanReason = (options?.earlyDepartureReason || '').trim();
    if (isEarlyDeparture && cleanReason.length < 3) {
      throw new Error(
        'Early departure reason is required when starting a trip before its scheduled departure time.'
      );
    }

    const op = this.operators.find((o) => o.id === sch.operatorId);
    sch.status = 'departed';
    sch.tripStatus = 'in_progress';
    sch.actualStartedAt = sch.actualStartedAt || nowIso;
    if (isEarlyDeparture) {
      sch.earlyDeparture = true;
      sch.earlyDepartureMinutes = Math.max(1, Math.round((scheduledDepMs - nowMs) / 60_000));
      sch.earlyDepartureReason = cleanReason;
      sch.earlyDepartureBy = options?.startedBy || op?.name || ownerOperatorId || 'operator';
    } else {
      sch.earlyDeparture = false;
      sch.earlyDepartureMinutes = 0;
      sch.earlyDepartureReason = undefined;
    }

    const tel = this.ensureTelemetry(sch.id);
    if (tel.progress01 <= 0) tel.progress01 = 0.05;
    if (tel.speedKmh <= 0) tel.speedKmh = 58;
    tel.seq += 1;

    const affectedBookings = this.bookings.filter(
      (b) =>
        (b.outbound.scheduleId === sch.id || b.returnLeg?.scheduleId === sch.id) &&
        b.status !== 'CANCELLED' &&
        b.status !== 'REJECTED'
    );
    const notifiedUsers = new Set<string>();
    for (const bk of affectedBookings) {
      if (notifiedUsers.has(bk.userId)) continue;
      notifiedUsers.add(bk.userId);
      this.addNotification(
        bk.userId,
        `Trip Live • ${sch.origin} → ${sch.destination}`,
        `${op?.name || 'Your bus'} (${sch.busNumber}) has started its live journey${isEarlyDeparture ? ' (early departure)' : ''}. Tap to track live bus location & ETA.`,
        'trip_live',
        { bookingId: bk.id, scheduleId: sch.id }
      );
    }

    this.recordAudit(
      ownerOperatorId || 'operator',
      isEarlyDeparture ? 'schedule_start_live_early' : 'schedule_start_live',
      'schedule',
      sch.id,
      `Started live trip for ${sch.busNumber} (${sch.origin} -> ${sch.destination})${
        isEarlyDeparture
          ? ` — STARTED EARLY by ${sch.earlyDepartureMinutes} min. Reason: ${cleanReason}`
          : ''
      }`
    );
    this.bumpSync();
    return { ...sch, lifecycleState: this.computeTripLifecycleState(sch) };
  }

  public completeTrip(
    scheduleId: string,
    ownerOperatorId?: string,
    actor = 'operator'
  ): { schedule: Schedule; updatedBookings: number } {
    const sch = this.schedules.find((s) => s.id === scheduleId);
    if (!sch) throw new Error('Schedule not found');
    if (ownerOperatorId && sch.operatorId !== ownerOperatorId) {
      throw new Error('You do not own this schedule.');
    }
    if (actor !== 'system_auto_arrival') {
      this.assertOperatorApproved(sch.operatorId);
    }
    if (sch.status === 'cancelled' || sch.tripStatus === 'cancelled') {
      throw new Error('Cancelled trips cannot be marked completed.');
    }

    const alreadyCompleted =
      sch.status === 'completed' && sch.tripStatus === 'completed';
    const nowIso = new Date().toISOString();
    sch.status = 'completed';
    sch.tripStatus = 'completed';
    sch.actualCompletedAt = sch.actualCompletedAt || nowIso;

    const tel = this.ensureTelemetry(sch.id);
    delete tel.overrideLat;
    delete tel.overrideLng;
    delete tel.overrideHeading;
    delete tel.accuracyMeters;
    delete tel.lastRealGpsAtMs;
    tel.progress01 = 1;
    tel.speedKmh = 0;
    tel.seq += 1;
    if (this.onTelemetryPush) {
      this.onTelemetryPush(sch.id);
    }

    const op = this.operators.find((o) => o.id === sch.operatorId);
    let updatedBookings = 0;
    const notifiedUsers = new Set<string>();
    for (const bk of this.bookings) {
      const touchesTrip =
        bk.outbound.scheduleId === sch.id || bk.returnLeg?.scheduleId === sch.id;
      if (!touchesTrip) continue;
      if (bk.status === 'CANCELLED' || bk.status === 'REJECTED') continue;
      if (bk.status !== 'COMPLETED') {
        bk.status = 'COMPLETED';
        updatedBookings++;
      }
      if (!alreadyCompleted && !notifiedUsers.has(bk.userId)) {
        notifiedUsers.add(bk.userId);
        this.addNotification(
          bk.userId,
          `Ride Completed • Rate ${op?.name || 'Operator'}`,
          `Your journey ${sch.origin} → ${sch.destination} (${bk.pnr}) is complete! Please share your star rating & review.`,
          'trip_completed',
          { bookingId: bk.id, scheduleId: sch.id }
        );
      }
    }

    if (!alreadyCompleted || updatedBookings > 0) {
      this.recordAudit(
        ownerOperatorId || actor,
        'schedule_complete_trip',
        'schedule',
        sch.id,
        `Trip completed for ${sch.busNumber} (${sch.origin} -> ${sch.destination}); updatedBookings=${updatedBookings}`
      );
      this.bumpSync();
    }
    return {
      schedule: { ...sch, lifecycleState: this.computeTripLifecycleState(sch) },
      updatedBookings,
    };
  }

  public autoCompleteElapsedTrips(nowMs = Date.now()): number {
    let completedCount = 0;
    for (const sch of this.schedules) {
      if (
        sch.status === 'cancelled' ||
        sch.tripStatus === 'cancelled' ||
        sch.tripStatus === 'draft' ||
        (sch.status === 'completed' && sch.tripStatus === 'completed')
      ) {
        continue;
      }
      const arrMs = new Date(sch.arrivalTime).getTime();
      const bookedCount = (this.bookedSeatsMap[sch.id] ?? []).length;
      const gps = this.telemetryProgress[sch.id];
      const hasActiveGps = Boolean(gps && (gps.overrideLat !== undefined || gps.progress01 > 0));
      if (
        Number.isFinite(arrMs) &&
        nowMs >= arrMs &&
        (bookedCount > 0 ||
          hasActiveGps ||
          sch.status === 'departed' ||
          sch.tripStatus === 'in_progress')
      ) {
        this.completeTrip(sch.id, undefined, 'system_auto_arrival');
        completedCount++;
      }
    }
    return completedCount;
  }

  public updateScheduleSeatPrices(
    scheduleId: string,
    seatPricing: Record<string, number>,
    ownerOperatorId?: string,
    weekendSurchargePct?: number
  ): Schedule {
    const sch = this.schedules.find((s) => s.id === scheduleId);
    if (!sch) throw new Error('Schedule not found');
    if (ownerOperatorId && sch.operatorId !== ownerOperatorId) {
      throw new Error('You do not own this schedule.');
    }
    this.assertOperatorApproved(sch.operatorId);
    this.assertScheduleEditable(sch);
    const cleaned: Record<string, number> = { ...(sch.seatPricing ?? {}) };
    for (const [seat, raw] of Object.entries(seatPricing)) {
      const num = Math.round(Number(raw));
      if (!Number.isNaN(num) && num > 0) {
        cleaned[seat] = num;
      }
    }
    sch.seatPricing = cleaned;
    if (weekendSurchargePct !== undefined) {
      sch.weekendSurchargePct = weekendSurchargePct;
    }
    this.bumpSync();
    return sch;
  }

  public updateSchedulePrice(
    scheduleId: string,
    price: number,
    ownerOperatorId?: string
  ): Schedule {
    const sch = this.schedules.find((s) => s.id === scheduleId);
    if (!sch) throw new Error('Schedule not found');
    if (ownerOperatorId && sch.operatorId !== ownerOperatorId) {
      throw new Error('You do not own this schedule.');
    }
    this.assertOperatorApproved(sch.operatorId);
    this.assertScheduleEditable(sch);
    if (price <= 0) throw new Error('Price must be positive');
    sch.price = Math.round(price);
    this.bumpSync();
    return sch;
  }

  public updateSeatAvailability(
    scheduleId: string,
    blockedSeats: string[],
    ownerOperatorId?: string
  ): Schedule {
    const sch = this.schedules.find((s) => s.id === scheduleId);
    if (!sch) throw new Error('Schedule not found');
    if (ownerOperatorId && sch.operatorId !== ownerOperatorId) {
      throw new Error('You do not own this schedule.');
    }
    this.assertOperatorApproved(sch.operatorId);
    this.assertScheduleEditable(sch);
    const confirmedBooked = new Set(this.bookedSeatsMap[scheduleId] ?? []);
    sch.blockedSeats = [...new Set(blockedSeats)]
      .map((s) => s.trim().toUpperCase())
      .filter((s) => s && !confirmedBooked.has(s));
    this.bumpSync();
    return sch;
  }

  public getScheduleManifest(scheduleId: string, ownerOperatorId?: string) {
    const sch = this.schedules.find((s) => s.id === scheduleId);
    if (!sch) throw new Error('Schedule not found');
    if (ownerOperatorId && sch.operatorId !== ownerOperatorId) {
      throw new Error('You do not own this schedule.');
    }
    const passengers = this.bookings
      .filter(
        (b) =>
          b.outbound.scheduleId === scheduleId ||
          b.returnLeg?.scheduleId === scheduleId
      )
      .map((b) => {
        this.ensureBookingQrTickets(b);
        const leg =
          b.outbound.scheduleId === scheduleId ? b.outbound : b.returnLeg!;
        return {
          bookingId: b.id,
          pnr: b.pnr,
          bookedByRole: b.bookedByRole || 'passenger',
          agentAgencyName: b.agentAgencyName,
          packageName: b.packageName,
          wholeBusCharter: b.wholeBusCharter,
          passengerName: b.passengerName,
          passengerPhone: b.passengerPhone,
          passengerEmail: b.passengerEmail,
          seats: leg.seats,
          seatPassengers: leg.seatPassengers,
          seatQrTickets: leg.seatQrTickets ?? [],
          boardingPoint: leg.boardingPoint || leg.originTerminal,
          droppingPoint: leg.droppingPoint || leg.destinationTerminal,
          fare: leg.fare,
          totalPaid: b.totalPaid,
          paymentMethod: b.paymentMethod,
          paymentTransactionId: b.paymentTransactionId,
          status: b.status,
          cancellationReason: b.cancellationReason,
          cancellationCategory: b.cancellationCategory,
          cancellationFee: b.cancellationFee,
          refundAmount: b.refundAmount,
          refundStatus: b.refundStatus,
          operatorConfirmed: b.operatorConfirmed,
          checkedIn: leg.checkedIn,
          checkedInAt: leg.checkedInAt,
          createdAt: b.createdAt,
        };
      });
    const activeBookings = this.bookings.filter(
      (b) =>
        b.status !== 'CANCELLED' &&
        b.status !== 'REJECTED' &&
        (b.outbound.scheduleId === scheduleId || b.returnLeg?.scheduleId === scheduleId)
    );
    const seatRoster = activeBookings.flatMap((b) => {
      this.ensureBookingQrTickets(b);
      const leg = b.outbound.scheduleId === scheduleId ? b.outbound : b.returnLeg!;
      const boardingPoint = leg.boardingPoint || leg.originTerminal;
      const droppingPoint = leg.droppingPoint || leg.destinationTerminal;
      return (leg.seatQrTickets ?? []).map((tk) => {
        const sp = leg.seatPassengers?.find((p) => p.seat === tk.seat);
        return {
          ticketId: tk.ticketId,
          bookingId: b.id,
          pnr: b.pnr,
          seat: tk.seat,
          passengerName: tk.passengerName || sp?.name || b.passengerName,
          age: sp?.age,
          gender: sp?.gender,
          passengerEmail: tk.passengerEmail || sp?.email || b.passengerEmail,
          passengerPhone: tk.passengerPhone || sp?.phone || b.passengerPhone,
          boardingPoint,
          droppingPoint,
          checkedIn: Boolean(tk.checkedIn),
          checkInStatus: tk.checkInStatus || (tk.checkedIn ? ('ONBOARDED' as const) : undefined),
          checkedInAt: tk.checkedInAt,
          checkInLocation: tk.checkInLocation,
          scannedByStaff: tk.scannedByStaff,
          onboardingEmailSent: tk.onboardingEmailSent,
          onboardingEmailError: tk.onboardingEmailError,
        };
      });
    });

    const bookedOnly = this.bookedSeatsMap[scheduleId] ?? [];
    const blockedOnly = sch.blockedSeats ?? [];
    return {
      schedule: sch,
      stops: sch.stops ?? [],
      boardingPoints: sch.boardingPoints?.length ? sch.boardingPoints : [sch.originTerminal],
      droppingPoints: sch.droppingPoints?.length ? sch.droppingPoints : [sch.destinationTerminal],
      availableSeats: this.getAvailableSeatCount(scheduleId),
      bookedSeats: Array.from(new Set([...bookedOnly, ...blockedOnly])),
      passengerBookedSeats: bookedOnly,
      blockedSeats: blockedOnly,
      totalBookedPassengers: seatRoster.length,
      yetToOnboard: seatRoster.filter((r) => !r.checkedIn),
      onboardedPassengers: seatRoster.filter((r) => r.checkedIn),
      passengers,
    };
  }

  public getOperatorSettlements(operatorId?: string) {
    const nowMs = Date.now();
    return this.operators
      .filter((o) => !operatorId || o.id === operatorId)
      .map((op) => {
        const opAllBookings = this.bookings.filter(
          (b) => b.outbound.operatorId === op.id || b.returnLeg?.operatorId === op.id
        );
        const activeBookings = opAllBookings.filter(
          (b) => b.status !== 'CANCELLED' && b.status !== 'REJECTED'
        );
        const activeGross = activeBookings.reduce((sum, b) => sum + b.totalPaid, 0);
        const rejectedRetainedGross = opAllBookings
          .filter(
            (b) =>
              (b.status === 'CANCELLED' || b.status === 'REJECTED') &&
              b.refundStatus === 'rejected'
          )
          .reduce((s, b) => s + b.totalPaid, 0);
        const partialRetainedGross = opAllBookings
          .filter(
            (b) =>
              (b.status === 'CANCELLED' || b.status === 'REJECTED') &&
              b.refundStatus === 'refunded' &&
              b.totalPaid > (b.refundAmount ?? 0)
          )
          .reduce((s, b) => s + (b.totalPaid - (b.refundAmount ?? 0)), 0);
        const grossSales = activeGross + rejectedRetainedGross + partialRetainedGross;
        const refundDeductions = opAllBookings.reduce(
          (sum, b) => sum + (b.refundStatus === 'refunded' ? (b.refundAmount ?? 0) : 0),
          0
        );
        const commissionRatePct = Math.round(this.commissionRate * 100);
        const commission = Math.round(grossSales * this.commissionRate);
        const opLiabilities = this.operatorLiabilities.filter(
          (l) => l.operatorId === op.id
        );
        const otherCharges = opLiabilities.reduce((s, l) => s + l.penaltyAmount, 0);
        const manualAdjustments = this.ledgerEntries
          .filter((l) => l.operatorId === op.id && l.eventType === 'manual_adjustment')
          .reduce((s, l) => s + (l.operatorNetAmount || 0), 0);
        const netSettlement = Math.max(
          0,
          grossSales - commission - otherCharges + manualAdjustments
        );

        const opSettlements = this.settlements.filter((s) => s.operatorId === op.id);
        const alreadyPaid = opSettlements
          .filter((s) => s.status === 'paid')
          .reduce((sum, s) => sum + s.amountPaid, 0);
        const pendingPayoutAmount = opSettlements
          .filter((s) => s.status === 'pending' || s.status === 'processing')
          .reduce((sum, s) => sum + s.amountPaid, 0);
        const remainingPayable = Math.max(0, netSettlement - alreadyPaid);

        const completedSettlement = activeBookings
          .filter(
            (b) =>
              b.outbound.checkedIn ||
              new Date(b.outbound.departureTime).getTime() < nowMs
          )
          .reduce(
            (sum, b) =>
              sum + Math.max(0, b.totalPaid - Math.round(b.totalPaid * this.commissionRate)),
            0
          );
        const pendingSettlement = Math.max(0, netSettlement - alreadyPaid);

        const opSchedules = this.schedules.filter((s) => s.operatorId === op.id);
        const tripBreakdown = opSchedules.map((s) => {
          const tripBookings = opAllBookings.filter(
            (b) => b.outbound.scheduleId === s.id || b.returnLeg?.scheduleId === s.id
          );
          const tripActive = tripBookings.filter(
            (b) => b.status !== 'CANCELLED' && b.status !== 'REJECTED'
          );
          const tripGross = tripActive.reduce((sum, b) => {
            const leg =
              b.outbound.scheduleId === s.id ? b.outbound.fare : b.returnLeg?.fare ?? 0;
            return sum + leg;
          }, 0);
          const tripRefunds = tripBookings.reduce(
            (sum, b) => sum + (b.refundAmount ?? 0),
            0
          );
          const tripCommission = Math.round(tripGross * this.commissionRate);
          const seatsSold = tripActive.reduce((sum, b) => {
            const leg = b.outbound.scheduleId === s.id ? b.outbound : b.returnLeg;
            return sum + (leg?.seats.length ?? 0);
          }, 0);
          return {
            scheduleId: s.id,
            busNumber: s.busNumber,
            route: `${s.origin} → ${s.destination}`,
            departureTime: s.departureTime,
            currency: s.currency || op.currency || 'INR',
            bookingsCount: tripActive.length,
            seatsSold,
            grossSales: tripGross,
            commissionDeducted: tripCommission,
            refundDeductions: tripRefunds,
            netPayout: Math.max(0, tripGross - tripCommission),
          };
        });

        return {
          operatorId: op.id,
          operatorName: op.name,
          currency: op.currency || 'INR',
          bookingCount: activeBookings.length,
          grossSales,
          commissionRatePct,
          commissionDeducted: commission,
          otherCharges,
          liabilityRecords: opLiabilities,
          refundDeductions,
          netSettlement,
          alreadyPaid,
          remainingPayable,
          pendingPayoutAmount,
          pendingSettlement,
          completedSettlement,
          settlementStatus: remainingPayable <= 0 ? 'settled' : 'ready_for_payout',
          tripBreakdown,
        };
      });
  }

  // --- OPERATOR TRIP CANCELLATION WITH 24H LOW-OCCUPANCY & LIABILITY RULES ---
  public cancelScheduleByOperator(
    scheduleId: string,
    reason: string,
    operatorId?: string
  ) {
    const sch = this.schedules.find((s) => s.id === scheduleId);
    if (!sch) throw new Error('Schedule not found.');
    if (operatorId && sch.operatorId !== operatorId) {
      throw new Error('You do not own this schedule.');
    }
    this.assertOperatorApproved(sch.operatorId);
    if (sch.status === 'cancelled' || sch.tripStatus === 'cancelled') {
      throw new Error('This trip is already cancelled.');
    }

    const op = this.operators.find((o) => o.id === sch.operatorId)!;
    const bookedCount = (this.bookedSeatsMap[scheduleId] ?? []).length;
    const occupancyPct = Math.round((bookedCount / Math.max(1, sch.totalSeats)) * 100);

    // Check low occupancy ("few seats booked"): allow <= 45% occupancy or <= 8 seats booked
    if (bookedCount > 8 && occupancyPct > 45) {
      throw new Error(
        `Low-occupancy trip cancellation only allowed when few seats are booked (currently ${bookedCount}/${sch.totalSeats} seats, ${occupancyPct}%).`
      );
    }

    const hoursToDep =
      (new Date(sch.departureTime).getTime() - Date.now()) / 3_600_000;
    const cutoff = this.platformConfig.operatorCutoffHours || 24;
    const isLateInside24h =
      this.platformConfig.operatorCancelRuleMode === 'within_24h_of_departure'
        ? hoursToDep <= 0
        : hoursToDep < cutoff;
    const nowIso = new Date().toISOString();

    sch.status = 'cancelled';
    sch.tripStatus = 'cancelled';
    sch.cancelledReason = (reason || 'Low seat occupancy').trim();
    sch.cancelledAt = nowIso;
    sch.lateCancellationLiability = isLateInside24h && bookedCount > 0;

    // Find affected bookings on this trip
    const affectedBookings = this.bookings.filter(
      (b) =>
        (b.outbound.scheduleId === scheduleId || b.returnLeg?.scheduleId === scheduleId) &&
        b.status !== 'CANCELLED' &&
        b.status !== 'REJECTED'
    );

    const alternatives = this.findAlternativeSchedules(scheduleId);
    let totalRefunded = 0;

    for (const bk of affectedBookings) {
      this.bookedSeatsMap[bk.outbound.scheduleId] = (
        this.bookedSeatsMap[bk.outbound.scheduleId] ?? []
      ).filter((s) => !bk.outbound.seats.includes(s));

      if (bk.returnLeg) {
        this.bookedSeatsMap[bk.returnLeg.scheduleId] = (
          this.bookedSeatsMap[bk.returnLeg.scheduleId] ?? []
        ).filter((s) => !bk.returnLeg!.seats.includes(s));
      }

      bk.status = 'CANCELLED';
      bk.cancelledBy = 'operator';
      bk.cancelledAt = nowIso;
      bk.cancellationReason = `Operator cancelled trip (${sch.cancelledReason})`;
      bk.cancellationFee = 0;
      bk.requestedRefundAmount = bk.totalPaid;
      bk.refundAmount = bk.totalPaid;
      bk.refundStatus = 'pending_admin';
      bk.refundHistory = [
        ...(bk.refundHistory ?? []),
        {
          id: `rfh-${uuidv4().slice(0, 8)}`,
          decision: 'requested',
          previousStatus: bk.refundStatus || 'none',
          newStatus: 'pending_admin',
          amount: bk.totalPaid,
          reason: bk.cancellationReason,
          actor: operatorId || 'operator',
          createdAt: nowIso,
        },
      ];
      bk.updatedAt = nowIso;
      totalRefunded += bk.totalPaid;
      this.recordLedger({
        eventType: 'refund_requested',
        bookingId: bk.id,
        scheduleId: sch.id,
        operatorId: op.id,
        agentId: bk.agentId,
        userId: bk.userId,
        actor: operatorId || 'operator',
        grossAmount: 0,
        taxAmount: 0,
        platformFee: 0,
        commissionAmount: 0,
        operatorNetAmount: 0,
        refundAmount: bk.totalPaid,
        currency: sch.currency || op.currency || 'INR',
        status: 'recorded',
        description: `Trip cancellation refund requested INR ${bk.totalPaid} for ${bk.pnr}`,
      });

      const altText = alternatives.length
        ? `${alternatives.length} alternative trip(s) from ${alternatives[0].operator.name} & other operators are ready to book.`
        : 'Search other available departures in the app.';

      this.addNotification(
        bk.userId,
        `Trip Cancelled by ${op.name} • ${bk.pnr}`,
        `Your trip ${sch.origin} → ${sch.destination} was cancelled (${sch.cancelledReason}). 100% refund request (INR ${bk.totalPaid}) queued for Admin approval. ${altText}`,
        'trip_cancelled',
        {
          scheduleId: sch.id,
          origin: sch.origin,
          destination: sch.destination,
          date: sch.departureTime.slice(0, 10),
          alternativeScheduleIds: alternatives.map((a) => a.id),
        }
      );
    }

    // If operator failed to cancel at least 24hrs before departure AND customers had bookings, operator is liable
    const penaltyPct = (this.platformConfig.lateOperatorPenaltyPct ?? 25) / 100;
    const penaltyAmount =
      isLateInside24h && affectedBookings.length > 0
        ? Math.max(50 * affectedBookings.length, Math.round(totalRefunded * penaltyPct))
        : 0;
    if (penaltyAmount > 0) {
      this.recordLedger({
        eventType: 'operator_penalty',
        scheduleId: sch.id,
        operatorId: op.id,
        actor: operatorId || 'system',
        grossAmount: 0,
        taxAmount: 0,
        platformFee: penaltyAmount,
        commissionAmount: 0,
        operatorNetAmount: -penaltyAmount,
        refundAmount: 0,
        currency: sch.currency || op.currency || 'INR',
        status: 'reconciled',
        description: `Late cancellation penalty applied for ${sch.id} (${sch.cancelledReason}). ${affectedBookings.length} booking(s) affected. Penalty: ${penaltyAmount}`,
      });
    }

    let liabilityRecord: OperatorLiabilityRecord | null = null;
    if (affectedBookings.length > 0) {
      liabilityRecord = {
        id: `liab-${uuidv4().slice(0, 8)}`,
        operatorId: op.id,
        scheduleId: sch.id,
        route: `${sch.origin} → ${sch.destination}`,
        departureTime: sch.departureTime,
        cancelledAt: nowIso,
        hoursBeforeDeparture: Math.round(hoursToDep * 10) / 10,
        reason: sch.cancelledReason,
        affectedBookingsCount: affectedBookings.length,
        affectedBookingIds: affectedBookings.map((b) => b.id),
        totalRefundedToCustomers: totalRefunded,
        penaltyAmount,
        liableForCustomerBookings: isLateInside24h,
        currency: sch.currency || op.currency || 'INR',
      };
      if (isLateInside24h) {
        this.operatorLiabilities.unshift(liabilityRecord);
        this.operatorAlerts.unshift({
          id: `opal-${uuidv4().slice(0, 8)}`,
          operatorId: op.id,
          title: 'Late Trip Cancellation Liability Applied',
          message: `Trip ${sch.origin} → ${sch.destination} was cancelled inside 24h (${Math.round(
            hoursToDep
          )}h before departure). Operator is liable for ${affectedBookings.length} customer booking(s) (Penalty: ${sch.currency} ${penaltyAmount}).`,
          severity: 'urgent',
          read: false,
          createdAt: nowIso,
        });
      }
    }

    this.bumpSync();
    return {
      schedule: sch,
      cancelledBookingsCount: affectedBookings.length,
      totalRefundedToCustomers: totalRefunded,
      penaltyFree24h: !isLateInside24h,
      operatorLiable: isLateInside24h && affectedBookings.length > 0,
      penaltyAmount,
      liabilityRecord,
      alternatives,
    };
  }

  // --- TRAVEL AGENCY / AGENT DASHBOARD METHODS ---
  public registerAgent(input: {
    agencyName: string;
    agencyCode: string;
    contactName: string;
    email: string;
    phone: string;
    licenseNumber: string;
    password: string;
  }) {
    const cleanEmail = (input.email || '').trim().toLowerCase();
    if (!input.agencyName?.trim() || !cleanEmail || !input.password || input.password.length < 4) {
      throw new Error('Agency name, email, and password (min 4 chars) are required.');
    }
    if (this.agents.some((a) => a.email.toLowerCase() === cleanEmail)) {
      throw new Error(`An agent account with ${cleanEmail} already exists.`);
    }
    const cleanPhone = (input.phone || '').trim();
    if (cleanPhone) {
      this.assertPhoneNotRegisteredAcrossAccounts(cleanPhone, 'IN');
    }
    const agent: TravelAgent = {
      id: `agt-${uuidv4().slice(0, 6)}`,
      agencyName: input.agencyName.trim(),
      agencyCode: (input.agencyCode || 'AGT').trim().toUpperCase().slice(0, 6),
      contactName: (input.contactName || input.agencyName).trim(),
      email: cleanEmail,
      phone: (input.phone || '').trim(),
      licenseNumber: (input.licenseNumber || 'KSA-AGT-PENDING').trim(),
      accountStatus: 'active',
      verified: true,
      passwordHash: hashPassword(input.password),
      createdAt: new Date().toISOString(),
    };
    this.agents.unshift(agent);
    const session = this.issueSession('agent', cleanEmail, { agentId: agent.id });
    this.bumpSync();
    return { token: session.token, agent: sanitizeAgent(agent) };
  }

  public loginAgent(identifier: string, password: string) {
    const clean = (identifier || '').trim().toLowerCase();
    const agent = this.agents.find(
      (a) => a.email.toLowerCase() === clean || a.agencyCode.toLowerCase() === clean
    );
    if (!agent || !agent.passwordHash || agent.passwordHash !== hashPassword(password)) {
      throw new Error('Invalid travel agent credentials.');
    }
    if (agent.accountStatus === 'suspended') {
      throw new Error('This travel agency account has been suspended by Admin.');
    }
    const session = this.issueSession('agent', agent.email, { agentId: agent.id });
    return { token: session.token, agent: sanitizeAgent(agent) };
  }

  public updateAgentStatus(
    agentId: string,
    accountStatus: 'active' | 'pending' | 'suspended'
  ): TravelAgent {
    const agent = this.agents.find((a) => a.id === agentId);
    if (!agent) throw new Error('Agent account not found.');
    agent.accountStatus = accountStatus;
    agent.verified = accountStatus === 'active';
    this.bumpSync();
    return agent;
  }

  public createAgentBooking(input: {
    agentId: string;
    scheduleId: string;
    seats?: string[];
    bookWholeBus?: boolean;
    packageName?: string;
    passengerPhone?: string;
    boardingPoint?: string;
    droppingPoint?: string;
    seatPassengers?: SeatPassengerInfo[];
    paymentMethod?: PaymentMethod;
  }): Booking {
    const agent = this.agents.find((a) => a.id === input.agentId);
    if (!agent) throw new Error('Travel agent account not found.');
    if (agent.accountStatus === 'suspended') {
      throw new Error('Agent account is suspended.');
    }

    const schedule = this.schedules.find((s) => s.id === input.scheduleId);
    if (!schedule) throw new Error('Schedule not found.');
    if (schedule.status === 'cancelled' || schedule.tripStatus === 'cancelled' || schedule.tripStatus === 'draft') {
      throw new Error('This schedule is not open for agency booking.');
    }

    // Enforce configurable advance hours (default 72h = 3 days) for travel agents
    const reqAdvance = this.platformConfig.agentMinAdvanceHours ?? 72;
    const hoursToDep =
      (new Date(schedule.departureTime).getTime() - Date.now()) / 3_600_000;
    if (hoursToDep < reqAdvance) {
      throw new Error(
        `Agents must book at least 3 days (72 hours) in advance to give bus operators time to arrange. This departure is in ${Math.max(
          0,
          Math.round(hoursToDep)
        )} hours.`
      );
    }

    const layout = this.getSeatLayout(schedule.id);
    let targetSeats: string[] = [];

    if (input.bookWholeBus) {
      const alreadyBooked = this.bookedSeatsMap[schedule.id] ?? [];
      if (alreadyBooked.length > 0) {
        throw new Error(
          `Cannot charter whole bus: ${alreadyBooked.length} seat(s) are already booked by other passengers.`
        );
      }
      targetSeats = layout
        .filter((s) => s.status === 'available')
        .map((s) => s.seatNumber);
      if (targetSeats.length === 0) {
        throw new Error('No seats available on this bus for charter.');
      }
    } else {
      targetSeats = Array.isArray(input.seats) ? input.seats : [];
      if (!targetSeats.length) {
        throw new Error('Select at least one seat or enable Whole Bus Charter.');
      }
    }

    this.assertSeatsAvailable(schedule.id, targetSeats, `agent-${agent.id}`);

    const op = this.operators.find((o) => o.id === schedule.operatorId)!;
    const fare = this.calculateSeatFare(schedule.id, targetSeats);
    const bookingId = `bk-agt-${uuidv4().slice(0, 7)}`;
    const pnr = `SGA-${Math.floor(100000 + Math.random() * 899999)}`;

    const normalizedSeatPassengers = targetSeats.map((seat, i) => {
      const provided = input.seatPassengers?.find((sp) => sp.seat === seat);
      return {
        seat,
        name: provided?.name?.trim() || `${input.packageName || agent.agencyName} Guest ${i + 1}`,
        age: provided?.age,
        gender: provided?.gender,
      };
    });

    const seatQrTickets = this.buildSeatQrTickets({
      pnr,
      bookingId,
      legType: 'outbound',
      schedule,
      operatorName: op.name,
      seats: targetSeats,
      defaultPassengerName: `${agent.agencyName} Group`,
      seatPassengers: normalizedSeatPassengers,
      agencyName: agent.agencyName,
      packageName: input.packageName?.trim() || `${agent.agencyName} Group Package`,
    });

    const nowIso = new Date().toISOString();
    const booking: Booking = {
      id: bookingId,
      pnr,
      userId: agent.id,
      bookedByRole: 'agent',
      agentId: agent.id,
      agentAgencyName: agent.agencyName,
      packageName: input.packageName?.trim() || `${agent.agencyName} Tour Package`,
      wholeBusCharter: Boolean(input.bookWholeBus),
      passengerName: `${agent.agencyName} (${targetSeats.length} Pax)`,
      passengerEmail: agent.email,
      passengerPhone: input.passengerPhone || agent.phone,
      tripType: 'one-way',
      outbound: {
        scheduleId: schedule.id,
        operatorId: op.id,
        operatorName: op.name,
        busName: schedule.busName,
        busNumber: schedule.busNumber,
        origin: schedule.origin,
        originTerminal: schedule.originTerminal,
        boardingPoint: input.boardingPoint || schedule.originTerminal,
        destination: schedule.destination,
        destinationTerminal: schedule.destinationTerminal,
        droppingPoint: input.droppingPoint || schedule.destinationTerminal,
        departureTime: schedule.departureTime,
        arrivalTime: schedule.arrivalTime,
        seats: targetSeats,
        seatPassengers: normalizedSeatPassengers,
        seatQrTickets,
        fare,
        qrCodePayload: seatQrTickets[0].qrCodePayload,
        checkedIn: false,
      },
      subtotal: fare,
      discountAmount: 0,
      pointsRedeemed: 0,
      pointsEarned: 0,
      totalPaid: fare,
      paymentMethod: input.paymentMethod || 'card',
      paymentTransactionId: `AGT-${uuidv4().slice(0, 8).toUpperCase()}`,
      status: 'CONFIRMED',
      operatorConfirmed: true,
      refundStatus: 'none',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.bookedSeatsMap[schedule.id] = [
      ...(this.bookedSeatsMap[schedule.id] ?? []),
      ...targetSeats,
    ];
    this.bookings.unshift(booking);
    this.recordLedger({
      eventType: 'payment_captured',
      transactionId: booking.paymentTransactionId,
      scheduleId: schedule.id,
      bookingId: booking.id,
      operatorId: op.id,
      agentId: agent.id,
      userId: agent.id,
      paymentMethod: booking.paymentMethod,
      actor: agent.id,
      grossAmount: fare,
      taxAmount: 0,
      platformFee: 0,
      commissionAmount: Math.round(fare * ((this.platformConfig.commissionRatePct || 10) / 100)),
      operatorNetAmount: Math.round(fare * (1 - (this.platformConfig.commissionRatePct || 10) / 100)),
      refundAmount: 0,
      currency: schedule.currency || 'INR',
      status: 'reconciled',
      description: `Agency Charter/Bulk ${pnr} (${targetSeats.length} seats) by ${agent.agencyName}`,
    });
    this.operatorAlerts.unshift({
      id: `opal-${uuidv4().slice(0, 8)}`,
      operatorId: op.id,
      title: input.bookWholeBus
        ? `Whole Bus Chartered by ${agent.agencyName}`
        : `Agency Group Booking (${targetSeats.length} seats)`,
      message: `${agent.agencyName} booked ${targetSeats.length} seat(s) (${pnr}) on ${schedule.origin} → ${schedule.destination}.`,
      severity: 'info',
      read: false,
      createdAt: nowIso,
    });
    this.bumpSync();
    return booking;
  }

  // --- PUSH NOTIFICATIONS: ABANDONED SEARCH + ANNIVERSARIES / EVENTS / PROMOS ---
  public recordAbandonedSearchAndNotify(input: {
    userId?: string;
    origin?: string;
    destination: string;
    date?: string;
    searchId?: string;
  }) {
    const destClean = (input.destination || '').trim();
    if (!destClean) return { matchingTrips: [], notification: null };
    const origClean = (input.origin || '').trim();
    const dateClean = (input.date || '').trim();

    if (input.userId) {
      // Never send recommendation if customer already booked a ticket on this route/date
      const destCity = resolveCityCanonical(destClean).toLowerCase();
      const origCity = origClean ? resolveCityCanonical(origClean).toLowerCase() : '';
      const hasBookingForSearch = this.bookings.some((b) => {
        if (b.userId !== input.userId) return false;
        if (b.status === 'CANCELLED' || b.status === 'REJECTED') return false;
        const bkDest = resolveCityCanonical(b.outbound.destination || '').toLowerCase();
        const bkOrig = resolveCityCanonical(b.outbound.origin || '').toLowerCase();
        if (bkDest !== destCity) return false;
        if (origCity && bkOrig !== origCity) return false;
        if (dateClean && b.outbound.departureTime?.slice(0, 10) !== dateClean) return false;
        return true;
      });
      if (hasBookingForSearch) {
        return { matchingTrips: [], notification: null, skippedReason: 'already_booked' as const };
      }

      const routeKey = `${input.userId}:${origCity || 'any'}:${destCity}:${dateClean || 'any'}`;
      const prevLog = this.abandonedSearchLog.get(routeKey);
      const twelveHoursMs = 12 * 3_600_000;
      const nowMs = Date.now();
      const sameSearchAlreadySent = Boolean(
        input.searchId &&
          (prevLog?.searchId === input.searchId ||
            this.notifications.some(
              (n) =>
                n.userId === input.userId &&
                n.type === 'abandoned_search' &&
                n.metadata?.searchId === input.searchId
            ))
      );
      if (sameSearchAlreadySent || (prevLog && nowMs - prevLog.sentAtMs < twelveHoursMs)) {
        return { matchingTrips: [], notification: null, skippedReason: 'already_notified' as const };
      }
    }

    const matchingTrips = this.searchSchedules({
      origin: input.origin,
      destination: destClean,
      date: input.date,
    });

    const fallbackTrips =
      matchingTrips.length > 0
        ? matchingTrips
        : this.searchSchedules({
            destination: destClean,
          });

    const bookable = fallbackTrips.filter((t) => (t.availableSeats ?? 0) > 0);
    const pool = bookable.length > 0 ? bookable : fallbackTrips;
    if (!pool.length) {
      return { matchingTrips: [], notification: null };
    }

    // Balance lowest price (55%) + highest operator rating (45%) to pick ONE best bus
    const prices = pool.map((t) => t.price);
    const ratings = pool.map((t) => t.operator?.rating ?? 4.0);
    const minP = Math.min(...prices);
    const maxP = Math.max(...prices);
    const minR = Math.min(...ratings);
    const maxR = Math.max(...ratings);

    const scored = [...pool].sort((a, b) => {
      const aPriceNorm = maxP > minP ? 1 - (a.price - minP) / (maxP - minP) : 1;
      const bPriceNorm = maxP > minP ? 1 - (b.price - minP) / (maxP - minP) : 1;
      const aRatingNorm =
        maxR > minR
          ? ((a.operator?.rating ?? 4.0) - minR) / (maxR - minR)
          : (a.operator?.rating ?? 4.0) / 5;
      const bRatingNorm =
        maxR > minR
          ? ((b.operator?.rating ?? 4.0) - minR) / (maxR - minR)
          : (b.operator?.rating ?? 4.0) / 5;
      const scoreA = 0.55 * aPriceNorm + 0.45 * aRatingNorm;
      const scoreB = 0.55 * bPriceNorm + 0.45 * bRatingNorm;
      if (Math.abs(scoreB - scoreA) > 0.001) return scoreB - scoreA;
      return a.price - b.price;
    });

    const bestTrip = scored[0];
    const depTimeLabel = new Date(bestTrip.departureTime).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    const ratingVal = Number(bestTrip.operator?.rating ?? 4.5).toFixed(1);
    const title = `Best Bus Pick to ${destClean} • ${bestTrip.currency || 'INR'} ${bestTrip.price}`;
    const body = `${bestTrip.operator.name} (${ratingVal}★ • ${bestTrip.busClass}) departs at ${depTimeLabel} from ${bestTrip.currency || 'INR'} ${bestTrip.price}. Tap to finish booking!`;

    let notification: NotificationItem | null = null;
    if (input.userId) {
      const destCity = resolveCityCanonical(destClean).toLowerCase();
      const origCity = origClean ? resolveCityCanonical(origClean).toLowerCase() : '';
      const routeKey = `${input.userId}:${origCity || 'any'}:${destCity}:${dateClean || 'any'}`;
      this.abandonedSearchLog.set(routeKey, {
        sentAtMs: Date.now(),
        searchId: input.searchId,
        scheduleId: bestTrip.id,
      });
      notification = this.addNotification(input.userId, title, body, 'abandoned_search', {
        origin: input.origin,
        destination: destClean,
        date: input.date,
        searchId: input.searchId,
        alternativeScheduleIds: [bestTrip.id],
      });
      this.bumpSync();
    }

    return {
      title,
      body,
      bestTrip,
      matchingTrips: [bestTrip],
      notification,
    };
  }

  public broadcastAdminNotification(input: {
    category: 'anniversary' | 'event' | 'promo';
    title: string;
    body: string;
    userIds?: string[];
  }) {
    const targets = input.userIds?.length
      ? this.passengers.filter((p) => input.userIds!.includes(p.id))
      : this.passengers.filter((p) => p.accountStatus !== 'pending_verification');

    const sent: NotificationItem[] = [];
    for (const pax of targets) {
      sent.push(
        this.addNotification(pax.id, input.title.trim(), input.body.trim(), input.category)
      );
    }
    this.bumpSync();
    return { sentCount: sent.length, notifications: sent };
  }

  public checkAndSendAccountAnniversaries(userId: string): NotificationItem | null {
    const pax = this.getPassengerById(userId);
    if (!pax) return null;
    const created = new Date(pax.createdAt);
    const now = new Date();
    const isAnniversaryDay =
      created.getUTCMonth() === now.getUTCMonth() &&
      created.getUTCDate() === now.getUTCDate() &&
      now.getUTCFullYear() > created.getUTCFullYear();
    const isWelcomeMilestone = !this.notifications.some(
      (n) => n.userId === userId && n.type === 'anniversary'
    );

    if (isAnniversaryDay) {
      const years = now.getUTCFullYear() - created.getUTCFullYear();
      const item = this.addNotification(
        userId,
        `Happy ${years}-Year SafarGo Anniversary!`,
        `Celebrate with INR 150 bonus travel points & priority seat selection across Indian corridors.`,
        'anniversary'
      );
      this.bumpSync();
      return item;
    }
    if (isWelcomeMilestone && pax.lifetimePoints >= 0) {
      // Only send anniversary automatically on actual anniversary date; admin triggers campaigns anytime
      return null;
    }
    return null;
  }

  // --- ADMIN DASHBOARD METHODS ---
  public updateOperatorStatus(
    operatorId: string,
    accountStatus: 'active' | 'pending' | 'suspended' | 'rejected',
    actor = 'super_admin',
    reason?: string
  ): Operator {
    const op = this.operators.find((o) => o.id === operatorId);
    if (!op) throw new Error('Operator not found');
    const prev = op.accountStatus || 'pending';
    if (prev === accountStatus) {
      throw new Error(
        `Operator ${op.name} is already ${accountStatus === 'active' ? 'APPROVED' : accountStatus.toUpperCase()}.`
      );
    }
    const nowIso = new Date().toISOString();
    op.accountStatus = accountStatus;
    op.verified = accountStatus === 'active';
    if (accountStatus === 'rejected') {
      op.rejectionReason = reason?.trim() || 'Rejected by platform administrator.';
    } else if (accountStatus === 'active') {
      op.rejectionReason = undefined;
    }
    if (accountStatus === 'suspended' || accountStatus === 'rejected') {
      this.sessions = this.sessions.filter((s) => s.operatorId !== op.id);
    }
    const actionLabel =
      accountStatus === 'active'
        ? prev === 'suspended'
          ? 'unsuspended'
          : 'approved'
        : accountStatus === 'rejected'
          ? 'rejected'
          : accountStatus === 'suspended'
            ? 'suspended'
            : 'pending';
    op.suspensionHistory = [
      {
        id: `ach-${uuidv4().slice(0, 8)}`,
        previousStatus: prev,
        newStatus: accountStatus,
        action: actionLabel,
        reason: reason?.trim() || `Admin marked operator ${actionLabel}`,
        actor,
        createdAt: nowIso,
      },
      ...(op.suspensionHistory ?? []),
    ];
    this.recordAudit(
      actor,
      `operator_status_${accountStatus}`,
      'operator',
      op.id,
      `Operator ${op.name} status changed from ${prev} to ${accountStatus}${reason ? ` (${reason})` : ''}`
    );
    this.bumpSync();
    return op;
  }

  public updatePassengerStatus(
    passengerId: string,
    accountStatus: 'active' | 'suspended' | 'rejected',
    actor = 'super_admin',
    reason?: string
  ) {
    const pax = this.passengers.find((p) => p.id === passengerId);
    if (!pax) throw new Error('Passenger not found');
    const prev = pax.accountStatus || 'active';
    const nowIso = new Date().toISOString();
    pax.accountStatus = accountStatus;
    if (accountStatus === 'suspended' || accountStatus === 'rejected') {
      this.sessions = this.sessions.filter((s) => s.userId !== pax.id);
    }
    const actionLabel =
      accountStatus === 'active'
        ? 'unsuspended'
        : accountStatus === 'rejected'
          ? 'rejected'
          : 'suspended';
    pax.suspensionHistory = [
      {
        id: `ach-${uuidv4().slice(0, 8)}`,
        previousStatus: prev,
        newStatus: accountStatus,
        action: actionLabel,
        reason: reason?.trim() || `Admin marked customer ${actionLabel}`,
        actor,
        createdAt: nowIso,
      },
      ...(pax.suspensionHistory ?? []),
    ];
    this.recordAudit(
      actor,
      `passenger_status_${accountStatus}`,
      'passenger',
      pax.id,
      `Customer ${pax.name} (${pax.email}) marked ${accountStatus}${reason ? ` (${reason})` : ''}`
    );
    this.bumpSync();
    return this.toLoyaltyAccount(pax);
  }

  public setRouteApproval(
    routeId: string,
    approvalStatus: 'approved' | 'pending' | 'rejected',
    actor = 'super_admin'
  ): ApprovedRoute {
    const rt = this.approvedRoutes.find((r) => r.id === routeId);
    if (!rt) throw new Error('Route not found');
    rt.approvalStatus = approvalStatus;
    rt.approved = approvalStatus === 'approved';
    this.recordAudit(
      actor,
      `route_${approvalStatus}`,
      'route',
      rt.id,
      `Route ${rt.origin} -> ${rt.destination} set to ${approvalStatus}`
    );
    this.bumpSync();
    return rt;
  }

  public adminInterveneSchedule(
    scheduleId: string,
    action: 'cancel' | 'publish' | 'draft',
    reason = 'Admin intervention',
    actor = 'super_admin'
  ) {
    const sch = this.schedules.find((s) => s.id === scheduleId);
    if (!sch) throw new Error('Schedule not found');
    if (action !== 'cancel') {
      this.assertScheduleEditable(sch);
    }
    if (action === 'cancel') {
      this.cancelScheduleByOperator(scheduleId, reason, undefined);
    } else if (action === 'publish') {
      sch.status = 'scheduled';
      sch.tripStatus = 'published';
    } else {
      sch.tripStatus = 'draft';
    }
    this.recordAudit(
      actor,
      `schedule_${action}`,
      'schedule',
      sch.id,
      `Schedule ${sch.origin} -> ${sch.destination} (${action}): ${reason}`
    );
    this.bumpSync();
    return { ...sch, lifecycleState: this.computeTripLifecycleState(sch) };
  }

  public getPlatformConfig(): PlatformConfig {
    return { ...this.platformConfig };
  }

  public updatePlatformConfig(
    patch: Partial<PlatformConfig>,
    actor = 'super_admin'
  ): PlatformConfig {
    if (patch.holdDurationSeconds !== undefined) {
      this.platformConfig.holdDurationSeconds = Math.max(
        60,
        Math.min(1800, Number(patch.holdDurationSeconds))
      );
    }
    if (patch.customerFreeCancelHours !== undefined) {
      this.platformConfig.customerFreeCancelHours = Math.max(
        1,
        Math.min(168, Number(patch.customerFreeCancelHours))
      );
    }
    if (patch.customerLateCancelFeePct !== undefined) {
      this.platformConfig.customerLateCancelFeePct = Math.max(
        0,
        Math.min(100, Number(patch.customerLateCancelFeePct))
      );
    }
    if (patch.customerUrgentCancelHours !== undefined) {
      this.platformConfig.customerUrgentCancelHours = Math.max(
        0,
        Math.min(72, Number(patch.customerUrgentCancelHours))
      );
    }
    if (patch.customerUrgentCancelFeePct !== undefined) {
      this.platformConfig.customerUrgentCancelFeePct = Math.max(
        0,
        Math.min(100, Number(patch.customerUrgentCancelFeePct))
      );
    }
    if (patch.operatorCutoffHours !== undefined) {
      this.platformConfig.operatorCutoffHours = Math.max(
        1,
        Math.min(168, Number(patch.operatorCutoffHours))
      );
    }
    if (
      patch.operatorCancelRuleMode === 'at_least_24h_before' ||
      patch.operatorCancelRuleMode === 'within_24h_of_departure'
    ) {
      this.platformConfig.operatorCancelRuleMode = patch.operatorCancelRuleMode;
    }
    if (patch.lateOperatorPenaltyPct !== undefined) {
      this.platformConfig.lateOperatorPenaltyPct = Math.max(
        0,
        Math.min(100, Number(patch.lateOperatorPenaltyPct))
      );
    }
    if (patch.agentMinAdvanceHours !== undefined) {
      this.platformConfig.agentMinAdvanceHours = Math.max(
        0,
        Math.min(720, Number(patch.agentMinAdvanceHours))
      );
    }
    if (patch.agentCommissionPct !== undefined) {
      this.platformConfig.agentCommissionPct = Math.max(
        0,
        Math.min(40, Number(patch.agentCommissionPct))
      );
    }
    if (patch.commissionRatePct !== undefined) {
      const pct = Math.max(1, Math.min(35, Number(patch.commissionRatePct)));
      this.platformConfig.commissionRatePct = pct;
      this.commissionRate = pct / 100;
    }
    if (patch.taxPercent !== undefined) {
      this.platformConfig.taxPercent = Math.max(0, Math.min(30, Number(patch.taxPercent)));
    }
    if (patch.requireRouteApproval !== undefined) {
      this.platformConfig.requireRouteApproval = Boolean(patch.requireRouteApproval);
    }
    if (patch.loyaltyEarnPer100 !== undefined) {
      this.platformConfig.loyaltyEarnPer100 = Math.max(0, Number(patch.loyaltyEarnPer100));
    }
    if (patch.loyaltyPointsPerCurrencyUnit !== undefined) {
      this.platformConfig.loyaltyPointsPerCurrencyUnit = Math.max(
        1,
        Number(patch.loyaltyPointsPerCurrencyUnit)
      );
    }

    this.recordAudit(
      actor,
      'update_platform_config',
      'config',
      'global',
      `Updated config: commission=${this.platformConfig.commissionRatePct}%, hold=${this.platformConfig.holdDurationSeconds}s, cancel=${this.platformConfig.customerFreeCancelHours}h (${this.platformConfig.customerLateCancelFeePct}% late / ${this.platformConfig.customerUrgentCancelFeePct}% <${this.platformConfig.customerUrgentCancelHours}h), agentAdvance=${this.platformConfig.agentMinAdvanceHours}h`
    );
    this.bumpSync();
    return { ...this.platformConfig };
  }

  public getFinancialLedger() {
    return this.ledgerEntries;
  }

  public addManualLedgerAdjustment(input: {
    operatorId?: string;
    amount: number;
    description: string;
    actor?: string;
  }) {
    const entry = this.recordLedger({
      eventType: 'manual_adjustment',
      operatorId: input.operatorId,
      grossAmount: 0,
      taxAmount: 0,
      platformFee: 0,
      commissionAmount: 0,
      operatorNetAmount: input.amount,
      refundAmount: 0,
      currency: 'INR',
      status: 'reconciled',
      description: input.description,
    });
    this.recordAudit(
      input.actor || 'super_admin',
      'manual_ledger_adjustment',
      'ledger',
      entry.id,
      `${input.description} (net delta INR ${input.amount})`
    );
    this.bumpSync();
    return entry;
  }

  public getAuditLogs() {
    return this.auditLogs;
  }

  public getAdminPassengers() {
    return this.passengers.map((p) => {
      const paxBookings = this.bookings.filter((b) => b.userId === p.id);
      const totalSpent = paxBookings
        .filter((b) => b.status !== 'CANCELLED' && b.status !== 'REJECTED')
        .reduce((sum, b) => sum + b.totalPaid, 0);
      return {
        id: p.id,
        name: p.name,
        email: p.email,
        phone: p.phone,
        accountStatus: p.accountStatus || 'active',
        mobileVerified: Boolean(p.mobileVerified),
        emailVerified: Boolean(p.emailVerified),
        createdAt: p.createdAt,
        totalBookings: paxBookings.length,
        totalSpent,
        loyaltyPoints: p.points,
        tier: p.tier,
      };
    });
  }

  public getPaymentReconciliation() {
    return this.bookings.map((b) => ({
      bookingId: b.id,
      pnr: b.pnr,
      transactionId: b.paymentTransactionId,
      paymentMethod: b.paymentMethod,
      passengerName: b.passengerName,
      operatorName: b.outbound.operatorName,
      grossAmount: b.totalPaid,
      commissionAmount: Math.round(b.totalPaid * this.commissionRate),
      refundAmount: b.refundAmount ?? 0,
      netCleared:
        b.status === 'CANCELLED' || b.status === 'REJECTED'
          ? b.totalPaid - (b.refundAmount ?? 0)
          : b.totalPaid,
      reconciledStatus:
        b.refundStatus === 'refunded'
          ? 'refunded_reconciled'
          : b.refundStatus === 'pending_admin' || b.refundStatus === 'processing'
            ? 'refund_pending_admin'
            : b.refundStatus === 'rejected'
              ? 'refund_rejected'
              : 'matched_settled',
      createdAt: b.createdAt,
    }));
  }

  public decideRefund(
    bookingId: string,
    decision: 'approve' | 'reject' | 'reopen',
    note?: string,
    actor = 'super_admin',
    options?: { simulateFailure?: boolean }
  ): Booking {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found.');
    if (booking.status !== 'CANCELLED' && booking.status !== 'REJECTED') {
      throw new Error('Only cancelled or rejected bookings can be processed for refund.');
    }

    const alreadyIssuedLedger = this.ledgerEntries.some(
      (e) =>
        e.bookingId === booking.id &&
        e.eventType === 'refund_issued' &&
        e.status === 'reconciled'
    );
    if (booking.refundStatus === 'refunded' || alreadyIssuedLedger) {
      throw new Error(
        `Refund for ${booking.pnr} is already approved and issued. Duplicate refunds are strictly blocked.`
      );
    }

    const prevStatus = booking.refundStatus || 'none';
    const eligibleAmount =
      booking.requestedRefundAmount && booking.requestedRefundAmount > 0
        ? booking.requestedRefundAmount
        : booking.refundAmount && booking.refundAmount > 0
          ? booking.refundAmount
          : Math.max(0, booking.totalPaid - (booking.cancellationFee ?? 0));

    if (!booking.requestedRefundAmount && eligibleAmount > 0) {
      booking.requestedRefundAmount = eligibleAmount;
    }

    const nowIso = new Date().toISOString();

    if (decision === 'reopen') {
      if (prevStatus !== 'rejected' && prevStatus !== 'failed') {
        throw new Error(
          `Only rejected or failed refunds can be reopened (current status: ${prevStatus}).`
        );
      }
      booking.refundStatus = 'pending_admin';
      booking.refundAmount = eligibleAmount;
      booking.refundFailureReason = undefined;
      booking.updatedAt = nowIso;
      const reasonText = note?.trim() || 'Refund decision reopened by Admin for re-evaluation.';
      booking.refundHistory = [
        ...(booking.refundHistory ?? []),
        {
          id: `rfh-${uuidv4().slice(0, 8)}`,
          decision: 'reopened',
          previousStatus: prevStatus,
          newStatus: 'pending_admin',
          amount: eligibleAmount,
          reason: reasonText,
          actor,
          createdAt: nowIso,
        },
      ];
      this.recordLedger({
        eventType: 'refund_reopened',
        bookingId: booking.id,
        scheduleId: booking.outbound.scheduleId,
        operatorId: booking.outbound.operatorId,
        agentId: booking.agentId,
        userId: booking.userId,
        actor,
        grossAmount: 0,
        taxAmount: 0,
        platformFee: 0,
        commissionAmount: 0,
        operatorNetAmount: 0,
        refundAmount: eligibleAmount,
        currency: 'INR',
        status: 'recorded',
        description: `Admin reopened previously ${prevStatus} refund for ${booking.pnr}: ${reasonText}`,
      });
      this.recordAudit(
        actor,
        'refund_reopened',
        'booking',
        booking.id,
        `Reopened refund for ${booking.pnr} (INR ${eligibleAmount}): ${reasonText}`
      );
      this.addNotification(
        booking.userId,
        `Refund Reopened • ${booking.pnr}`,
        `SafarGo Admin reopened your refund review for ${booking.pnr} (INR ${eligibleAmount}).`,
        'refund'
      );
      this.bumpSync();
      return booking;
    }

    if (decision === 'reject') {
      if (prevStatus === 'rejected') {
        throw new Error(`Refund request for ${booking.pnr} is already rejected.`);
      }
      const cleanNote = note?.trim() || 'Declined by platform administrator.';
      booking.refundStatus = 'rejected';
      booking.refundRejectedReason = cleanNote;
      booking.refundAmount = 0;
      booking.updatedAt = nowIso;
      booking.refundHistory = [
        ...(booking.refundHistory ?? []),
        {
          id: `rfh-${uuidv4().slice(0, 8)}`,
          decision: 'rejected',
          previousStatus: prevStatus,
          newStatus: 'rejected',
          amount: eligibleAmount,
          reason: cleanNote,
          actor,
          createdAt: nowIso,
        },
      ];
      this.recordLedger({
        eventType: 'refund_rejected',
        bookingId: booking.id,
        scheduleId: booking.outbound.scheduleId,
        operatorId: booking.outbound.operatorId,
        agentId: booking.agentId,
        userId: booking.userId,
        actor,
        grossAmount: 0,
        taxAmount: 0,
        platformFee: 0,
        commissionAmount: 0,
        operatorNetAmount: 0,
        refundAmount: eligibleAmount,
        currency: 'INR',
        status: 'recorded',
        description: `Admin rejected refund INR ${eligibleAmount} for ${booking.pnr}: ${cleanNote}`,
      });
      this.recordAudit(
        actor,
        'refund_rejected',
        'booking',
        booking.id,
        `Declined refund request for ${booking.pnr}: ${cleanNote}`
      );
      this.addNotification(
        booking.userId,
        `Refund Request Declined • ${booking.pnr}`,
        `SafarGo Admin declined the refund request for ${booking.pnr}: ${cleanNote}`,
        'refund'
      );
      this.bumpSync();
      return booking;
    }

    // decision === 'approve' (allowed from pending_admin, failed, OR directly from rejected!)
    const amount = eligibleAmount;
    if (amount <= 0) {
      throw new Error(`No eligible refund amount found for ${booking.pnr}.`);
    }
    const origOrder = booking.paymentOrderId
      ? this.paymentOrders.find((p) => p.orderId === booking.paymentOrderId)
      : undefined;
    if (origOrder && origOrder.status === 'failed') {
      throw new Error(
        `Original payment order ${origOrder.orderId} failed; cannot issue refund without captured payment.`
      );
    }

    if (options?.simulateFailure) {
      const failReason = note?.trim() || 'Payment gateway refund API temporary timeout.';
      booking.refundStatus = 'failed';
      booking.refundAmount = amount;
      booking.refundFailureReason = failReason;
      booking.updatedAt = nowIso;
      booking.refundHistory = [
        ...(booking.refundHistory ?? []),
        {
          id: `rfh-${uuidv4().slice(0, 8)}`,
          decision: 'failed',
          previousStatus: prevStatus,
          newStatus: 'failed',
          amount,
          reason: failReason,
          actor,
          createdAt: nowIso,
        },
      ];
      this.recordLedger({
        eventType: 'refund_failed',
        bookingId: booking.id,
        scheduleId: booking.outbound.scheduleId,
        operatorId: booking.outbound.operatorId,
        agentId: booking.agentId,
        userId: booking.userId,
        actor,
        grossAmount: 0,
        taxAmount: 0,
        platformFee: 0,
        commissionAmount: 0,
        operatorNetAmount: 0,
        refundAmount: amount,
        currency: 'INR',
        status: 'failed',
        description: `Refund payout failed for ${booking.pnr}: ${failReason}`,
      });
      this.bumpSync();
      return booking;
    }

    const commReversed = Math.round(amount * this.commissionRate);
    const opDeduction = Math.max(0, amount - commReversed);
    const refundTxnId = `RFD-${uuidv4().replace(/-/g, '').slice(0, 10).toUpperCase()}`;

    booking.refundStatus = 'refunded';
    booking.refundAmount = amount;
    booking.refundApprovedAt = nowIso;
    booking.refundApprovedBy = actor;
    booking.refundTransactionId = refundTxnId;
    booking.refundFailureReason = undefined;
    booking.refundRejectedReason = undefined;
    booking.updatedAt = nowIso;
    booking.refundHistory = [
      ...(booking.refundHistory ?? []),
      {
        id: `rfh-${uuidv4().slice(0, 8)}`,
        decision: 'approved',
        previousStatus: prevStatus,
        newStatus: 'refunded',
        amount,
        reason:
          note?.trim() ||
          (prevStatus === 'rejected'
            ? 'Previously rejected refund approved by Admin.'
            : 'Approved by Admin'),
        actor,
        transactionId: refundTxnId,
        createdAt: nowIso,
      },
    ];

    this.recordLedger({
      eventType: 'refund_issued',
      transactionId: refundTxnId,
      scheduleId: booking.outbound.scheduleId,
      bookingId: booking.id,
      paymentOrderId: booking.paymentOrderId,
      operatorId: booking.outbound.operatorId,
      agentId: booking.agentId,
      userId: booking.userId,
      paymentMethod: booking.paymentMethod,
      actor,
      grossAmount: 0,
      taxAmount: 0,
      platformFee: booking.cancellationFee ?? 0,
      commissionAmount: -commReversed,
      operatorNetAmount: -opDeduction,
      refundAmount: amount,
      currency: 'INR',
      status: 'reconciled',
      description: `Admin approved & issued refund INR ${amount} (${refundTxnId}) for ${booking.pnr}`,
    });

    this.recordAudit(
      actor,
      prevStatus === 'rejected' ? 'refund_reopened_and_approved' : 'refund_approved',
      'booking',
      booking.id,
      `Approved and processed refund INR ${amount} (${refundTxnId}) for booking ${booking.pnr}`
    );

    this.addNotification(
      booking.userId,
      `Refund Approved & Processed • ${booking.pnr}`,
      `Your refund of INR ${amount} (${refundTxnId}) for ${booking.pnr} has been approved by SafarGo Admin and processed.`,
      'refund'
    );

    this.bumpSync();
    return booking;
  }

  public retryRefundProcessing(bookingId: string, note?: string, actor = 'super_admin'): Booking {
    const booking = this.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found.');
    if (booking.refundStatus !== 'failed') {
      throw new Error('Only failed refund transactions can be retried.');
    }
    return this.decideRefund(
      bookingId,
      'approve',
      note?.trim() || 'Admin retried previously failed refund payout.',
      actor
    );
  }

  public replyComplaint(
    ticketId: string,
    replyText: string,
    status: SupportTicket['status'] = 'resolved'
  ): SupportTicket {
    const ticket = this.tickets.find((t) => t.id === ticketId);
    if (!ticket) throw new Error('Ticket not found');
    ticket.replies.push({
      sender: 'support',
      text: replyText.trim(),
      timestamp: new Date().toISOString(),
    });
    ticket.status = status;
    this.bumpSync();
    return ticket;
  }

  public createPromo(input: PromoCampaign): PromoCampaign {
    const clean: PromoCampaign = {
      ...input,
      code: input.code.trim().toUpperCase(),
      active: true,
    };
    this.promos.unshift(clean);
    this.bumpSync();
    return clean;
  }

  public togglePromo(code: string): PromoCampaign {
    const promo = this.promos.find(
      (p) => p.code.toUpperCase() === code.trim().toUpperCase()
    );
    if (!promo) throw new Error('Promo not found');
    promo.active = !promo.active;
    this.bumpSync();
    return promo;
  }

  public getRevenueReport() {
    const validBookings = this.bookings.filter(
      (b) => b.status !== 'CANCELLED' && b.status !== 'REJECTED'
    );
    const cancelledBookings = this.bookings.filter(
      (b) => b.status === 'CANCELLED' || b.status === 'REJECTED'
    );
    const grossRevenue = validBookings.reduce((s, b) => s + b.totalPaid, 0);
    const totalRefunds = cancelledBookings
      .filter((b) => b.refundStatus === 'refunded')
      .reduce((s, b) => s + (b.refundAmount ?? 0), 0);
    const totalCommission = Math.round(grossRevenue * this.commissionRate);
    const netOperatorPayout = grossRevenue - totalCommission;

    const totalOperatorPenalties = this.operatorLiabilities.reduce(
      (s, l) => s + l.penaltyAmount,
      0
    );

    const agentBookings = validBookings.filter((b) => b.bookedByRole === 'agent');
    const agentRevenue = agentBookings.reduce((s, b) => s + b.totalPaid, 0);
    const totalTaxes = validBookings.reduce((s, b) => s + (b.taxAmount ?? 0), 0);
    const totalPlatformFees = validBookings.reduce(
      (s, b) => s + (b.convenienceFee ?? 0),
      0
    );

    const failedPayments = this.paymentOrders.filter((p) => p.status === 'failed').length;
    const pendingPayments = this.paymentOrders.filter((p) => p.status === 'pending').length;

    const lifecycleCounts: Record<string, number> = {
      draft: 0,
      upcoming: 0,
      boarding: 0,
      in_progress: 0,
      completed: 0,
      cancelled: 0,
      expired: 0,
    };
    this.schedules.forEach((s) => {
      const st = this.computeTripLifecycleState(s);
      lifecycleCounts[st] = (lifecycleCounts[st] || 0) + 1;
    });

    const dailyRevenueMap = new Map<string, number>();
    for (const b of validBookings) {
      const day = b.createdAt.slice(0, 10);
      dailyRevenueMap.set(day, (dailyRevenueMap.get(day) || 0) + b.totalPaid);
    }
    const dailyRevenue = Array.from(dailyRevenueMap.entries())
      .map(([date, amount]) => ({ date, amount }))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14);

    return {
      totalBookings: this.bookings.length,
      confirmedBookings: validBookings.length,
      cancelledBookings: cancelledBookings.length,
      grossRevenue,
      totalRefunds,
      totalTaxes,
      totalPlatformFees,
      agentBookingsCount: agentBookings.length,
      agentRevenue,
      failedPayments,
      pendingPayments,
      commissionRatePct: Math.round(this.commissionRate * 100),
      totalCommission,
      totalOperatorPenalties,
      netOperatorPayout: Math.max(0, netOperatorPayout - totalOperatorPenalties),
      totalCustomers: this.passengers.length,
      totalOperators: this.operators.length,
      pendingOperators: this.operators.filter((o) => o.accountStatus === 'pending' || !o.verified).length,
      suspendedOperators: this.operators.filter((o) => o.accountStatus === 'suspended').length,
      activeOperators: this.operators.filter((o) => o.accountStatus === 'active').length,
      totalAgencies: this.agents.length,
      activeAgents: this.agents.filter((a) => a.accountStatus === 'active').length,
      totalBuses: this.buses.length,
      totalRoutes: this.approvedRoutes.length,
      totalTrips: this.schedules.length,
      lifecycleCounts,
      dailyRevenue,
      openComplaints: this.tickets.filter((t) => t.status !== 'resolved').length,
      unrespondedAttentionReviews: this.reviews.filter(
        (r) => r.requiresAttention && !r.operatorResponse
      ).length,
      escalatedReviews: this.reviews.filter(
        (r) => r.escalationStatus === 'escalated_by_safargo'
      ).length,
      settlements: this.getOperatorSettlements(),
      operatorLiabilities: this.operatorLiabilities,
    };
  }

  // --- COUPONS VALIDATION ---
  public validateCoupon(code: string, subtotal: number, userId?: string) {
    const clean = (code || '').trim().toUpperCase();
    if (!clean) {
      throw new Error('Enter a coupon code.');
    }
    const promo = this.promos.find((p) => p.code.toUpperCase() === clean);
    if (promo) {
      if (!promo.active) {
        throw new Error('Invalid or Expired Coupon Code');
      }
      if (subtotal < promo.minSpend) {
        throw new Error(
          `Minimum ticket spend of INR ${promo.minSpend} required to apply ${clean}.`
        );
      }
      const discountAmount = Math.min(
        promo.maxDiscount,
        Math.round((subtotal * promo.discountPercent) / 100)
      );
      if (discountAmount <= 0) {
        throw new Error('Invalid or Expired Coupon Code');
      }
      return {
        valid: true,
        code: clean,
        title: promo.title,
        description: promo.description,
        discountAmount,
      };
    }

    const reward = this.rewards.find((r) => r.promoCode.toUpperCase() === clean);
    if (reward) {
      if (userId) {
        const pax = this.getPassengerById(userId);
        if (!pax || !pax.claimedRewards.includes(reward.id)) {
          throw new Error(`Redeem ${reward.pointsCost} loyalty points in Rewards first to unlock ${clean}.`);
        }
      }
      const discountAmount = Math.min(subtotal, reward.discountValue);
      if (discountAmount <= 0) {
        throw new Error('Invalid or Expired Coupon Code');
      }
      return {
        valid: true,
        code: clean,
        title: reward.title,
        description: reward.description,
        discountAmount,
      };
    }

    throw new Error('Invalid or Expired Coupon Code');
  }

  // --- ATOMIC PAYMENT ORDERS & IDEMPOTENT GATEWAY VERIFICATION ---
  private signPaymentOrder(orderId: string, amount: number, currency: string, userId: string): string {
    return crypto
      .createHmac('sha256', PAYMENT_SIGNING_SECRET)
      .update(`${orderId}:${amount}:${currency}:${userId}`)
      .digest('hex');
  }

  public createPaymentOrder(input: {
    userId: string;
    idempotencyKey?: string;
    holdId?: string;
    sessionId: string;
    scheduleId: string;
    outboundSeats: string[];
    returnScheduleId?: string;
    returnSeats?: string[];
    boardingPoint?: string;
    droppingPoint?: string;
    returnBoardingPoint?: string;
    returnDroppingPoint?: string;
    seatPassengers?: SeatPassengerInfo[];
    selectedAddOnIds?: string[];
    passengerName: string;
    passengerEmail: string;
    passengerPhone: string;
    nationality?: string;
    idType?: string;
    idNumber?: string;
    specialInstructions?: string;
    paymentMethod: PaymentMethod;
    promoCode?: string;
    redeemPoints?: number;
  }): PaymentOrder {
    this.releaseExpiredHolds();

    const idempotencyKey =
      input.idempotencyKey?.trim() ||
      `idem_${input.userId}_${input.scheduleId}_${input.outboundSeats.join('_')}_${input.sessionId}`;

    // Idempotent check: return existing open/succeeded order for identical key & same pricing options
    const normalizedPromoReq = input.promoCode?.trim().toUpperCase() || '';
    const existing = this.paymentOrders.find(
      (o) =>
        o.userId === input.userId &&
        o.idempotencyKey === idempotencyKey &&
        o.status !== 'failed' &&
        (o.status === 'succeeded' ||
          ((o.promoCode || '') === normalizedPromoReq &&
            Boolean(o.redeemPoints) === Boolean(input.redeemPoints)))
    );
    if (existing) {
      return existing;
    }

    const passenger = this.getPassengerById(input.userId);
    if (!passenger) throw new Error('Passenger account not found.');
    if (passenger.accountStatus === 'suspended') {
      throw new Error('This passenger account is suspended. Contact SafarGo support.');
    }
    this.assertMandatoryCustomerDetails({
      passengerName: input.passengerName,
      passengerEmail: input.passengerEmail,
      passengerPhone: input.passengerPhone,
      seatPassengers: input.seatPassengers,
    });

    if (input.holdId) {
      const hold = this.holds.find((h) => h.id === input.holdId);
      if (!hold) throw new Error('Seat hold not found.');
      if (hold.status === 'expired') {
        throw new Error('Your seat reservation expired. Please re-select your seats.');
      }
      if (hold.status !== 'active') {
        throw new Error('Seat reservation is no longer active.');
      }
    }

    this.assertSeatsAvailable(input.scheduleId, input.outboundSeats, input.sessionId);
    if (input.returnScheduleId && input.returnSeats?.length) {
      this.assertSeatsAvailable(
        input.returnScheduleId,
        input.returnSeats,
        input.sessionId
      );
    }

    const outSchedule = this.schedules.find((s) => s.id === input.scheduleId)!;
    const outFare = this.calculateSeatFare(input.scheduleId, input.outboundSeats);
    const retFare =
      input.returnScheduleId && input.returnSeats?.length
        ? this.calculateSeatFare(input.returnScheduleId, input.returnSeats)
        : 0;
    const seatFareTotal = outFare + retFare;

    const totalSeatCount =
      input.outboundSeats.length + (input.returnSeats?.length ?? 0);
    const catalogAddOns = outSchedule.supportedAddOns ?? DEFAULT_SUPPORTED_ADDONS;
    const addOns: SelectedAddOn[] = (input.selectedAddOnIds ?? [])
      .filter((id) => id !== 'addon-insurance')
      .map((id) => catalogAddOns.find((a) => a.id === id))
      .filter((a): a is BookingAddOnOption => Boolean(a))
      .map((a) => {
        const qty = a.perSeat ? totalSeatCount : 1;
        return {
          id: a.id,
          title: a.title,
          price: a.price,
          quantity: qty,
          totalPrice: a.price * qty,
        };
      });
    const addOnsTotal = addOns.reduce((sum, a) => sum + a.totalPrice, 0);

    let discountAmount = 0;
    let appliedPromo: string | undefined;
    if (input.promoCode?.trim()) {
      const validated = this.validateCoupon(
        input.promoCode.trim(),
        seatFareTotal,
        passenger.id
      );
      discountAmount += validated.discountAmount;
      appliedPromo = validated.code;
    }

    const requestedPoints = Math.max(0, input.redeemPoints ?? 0);
    const usablePoints = Math.min(requestedPoints, passenger.points);
    const pointsDiscount = Math.floor(usablePoints / 50);
    const actualPointsRedeemed = pointsDiscount * 50;
    discountAmount = Math.min(seatFareTotal, discountAmount + pointsDiscount);

    const taxableAmount = Math.max(0, seatFareTotal + addOnsTotal - discountAmount);
    const taxAmount = Math.round(taxableAmount * 0.05); // 5% GST
    const convenienceFee = Math.max(15, 10 * totalSeatCount);
    const amount = Math.max(1, taxableAmount + taxAmount + convenienceFee);
    const currency = outSchedule.currency || 'INR';

    const orderId = `ord_${uuidv4().replace(/-/g, '').slice(0, 14)}`;
    const signature = this.signPaymentOrder(orderId, amount, currency, passenger.id);
    const nowIso = new Date().toISOString();

    const order: PaymentOrder = {
      orderId,
      userId: passenger.id,
      idempotencyKey,
      holdId: input.holdId,
      sessionId: input.sessionId,
      scheduleId: input.scheduleId,
      outboundSeats: [...input.outboundSeats],
      returnScheduleId: input.returnScheduleId,
      returnSeats: input.returnSeats ? [...input.returnSeats] : undefined,
      boardingPoint: input.boardingPoint,
      droppingPoint: input.droppingPoint,
      returnBoardingPoint: input.returnBoardingPoint,
      returnDroppingPoint: input.returnDroppingPoint,
      seatPassengers: input.seatPassengers,
      addOns,
      passengerName: input.passengerName,
      passengerEmail: input.passengerEmail,
      passengerPhone: input.passengerPhone,
      nationality: input.nationality,
      idType: input.idType,
      idNumber: input.idNumber,
      specialInstructions: input.specialInstructions,
      promoCode: appliedPromo,
      redeemPoints: actualPointsRedeemed,
      seatFareTotal,
      addOnsTotal,
      taxAmount,
      convenienceFee,
      discountAmount,
      amount,
      currency,
      paymentMethod: input.paymentMethod,
      signature,
      status: 'created',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.paymentOrders.unshift(order);
    this.bumpSync();
    return order;
  }

  public getPaymentOrder(orderId: string, userId?: string): PaymentOrder {
    const order = this.paymentOrders.find((o) => o.orderId === orderId);
    if (!order) throw new Error('Payment order not found.');
    if (userId && order.userId !== userId) {
      throw new Error('Unauthorized payment order access.');
    }
    return order;
  }

  public verifyPaymentOrder(input: {
    orderId: string;
    signature: string;
    userId: string;
    outcome?: 'succeeded' | 'failed' | 'pending';
    failureReason?: string;
  }) {
    const order = this.paymentOrders.find((o) => o.orderId === input.orderId);
    if (!order) throw new Error('Payment order not found.');
    if (order.userId !== input.userId) {
      throw new Error('Unauthorized payment verification.');
    }

    const expectedSig = this.signPaymentOrder(
      order.orderId,
      order.amount,
      order.currency,
      order.userId
    );
    if (input.signature !== expectedSig) {
      throw new Error('Invalid payment verification signature.');
    }

    // Strict idempotency for duplicate payment callbacks
    if (order.status === 'succeeded' && order.bookingId) {
      const existingBooking = this.bookings.find((b) => b.id === order.bookingId);
      if (existingBooking) {
        const pax = this.getPassengerById(order.userId)!;
        return {
          duplicateCallback: true,
          order,
          booking: existingBooking,
          loyalty: this.toLoyaltyAccount(pax),
        };
      }
    }

    const outcome = input.outcome || 'succeeded';
    order.updatedAt = new Date().toISOString();

    if (outcome === 'failed') {
      order.status = 'failed';
      order.failureReason =
        input.failureReason || 'Payment authorization declined by issuing bank.';
      if (order.holdId) {
        const hold = this.holds.find((h) => h.id === order.holdId);
        if (hold && hold.status === 'active') {
          hold.status = 'released';
        }
      }
      this.recordLedger({
        eventType: 'payment_failed',
        paymentOrderId: order.orderId,
        userId: order.userId,
        grossAmount: order.amount,
        taxAmount: order.taxAmount,
        platformFee: order.convenienceFee,
        commissionAmount: 0,
        operatorNetAmount: 0,
        refundAmount: 0,
        currency: order.currency,
        status: 'failed',
        description: `Failed order ${order.orderId}: ${order.failureReason}`,
      });
      this.bumpSync();
      return {
        duplicateCallback: false,
        order,
        booking: null,
      };
    }

    if (outcome === 'pending') {
      order.status = 'pending';
      this.bumpSync();
      return {
        duplicateCallback: false,
        order,
        booking: null,
      };
    }

    // Succeeded -> atomically create booking on backend & bind to payment order
    const booking = this.createBooking({
      userId: order.userId,
      holdId: order.holdId,
      sessionId: order.sessionId,
      scheduleId: order.scheduleId,
      outboundSeats: order.outboundSeats,
      returnScheduleId: order.returnScheduleId,
      returnSeats: order.returnSeats,
      passengerName: order.passengerName,
      passengerEmail: order.passengerEmail,
      passengerPhone: order.passengerPhone,
      boardingPoint: order.boardingPoint,
      droppingPoint: order.droppingPoint,
      seatPassengers: order.seatPassengers,
      addOns: order.addOns,
      taxAmount: order.taxAmount,
      convenienceFee: order.convenienceFee,
      paymentOrderId: order.orderId,
      nationality: order.nationality,
      idType: order.idType,
      idNumber: order.idNumber,
      paymentMethod: order.paymentMethod,
      promoCode: order.promoCode,
      redeemPoints: order.redeemPoints,
    });

    order.status = 'succeeded';
    order.bookingId = booking.id;
    order.updatedAt = new Date().toISOString();
    this.bumpSync();

    const passenger = this.getPassengerById(order.userId)!;
    return {
      duplicateCallback: false,
      order,
      booking,
      loyalty: this.toLoyaltyAccount(passenger),
    };
  }

  // --- CUSTOMER PROFILE, SAVED TRAVELERS & FAVORITES ---
  public updatePassengerProfile(
    userId: string,
    patch: {
      name?: string;
      nationality?: string;
      preferredCurrency?: string;
      themeMode?: 'light' | 'dark';
      savedPassengers?: SavedPassengerProfile[];
      favoriteRoutes?: { origin: string; destination: string }[];
      favoriteOperators?: string[];
      recentSearches?: { origin: string; destination: string; date: string; searchedAt: string }[];
    }
  ): LoyaltyAccount {
    const pax = this.getPassengerById(userId);
    if (!pax) throw new Error('Passenger account not found.');
    if (patch.name && patch.name.trim().length >= 2) pax.name = patch.name.trim();
    if (patch.nationality !== undefined) pax.nationality = patch.nationality;
    if (patch.preferredCurrency !== undefined) pax.preferredCurrency = patch.preferredCurrency;
    if (patch.themeMode !== undefined) pax.themeMode = patch.themeMode;
    if (Array.isArray(patch.savedPassengers)) pax.savedPassengers = patch.savedPassengers.slice(0, 15);
    if (Array.isArray(patch.favoriteRoutes)) pax.favoriteRoutes = patch.favoriteRoutes.slice(0, 15);
    if (Array.isArray(patch.favoriteOperators)) {
      pax.favoriteOperators = Array.from(new Set(patch.favoriteOperators)).slice(0, 20);
    }
    if (Array.isArray(patch.recentSearches)) pax.recentSearches = patch.recentSearches.slice(0, 10);
    this.bumpSync();
    return this.toLoyaltyAccount(pax);
  }

  public getAdminCatalog() {
    return {
      buses: this.buses.map((b) => ({
        ...b,
        operatorName: this.operators.find((o) => o.id === b.operatorId)?.name || b.operatorId,
      })),
      routes: this.approvedRoutes.map((r) => ({
        ...r,
        operatorName: this.operators.find((o) => o.id === r.operatorId)?.name || r.operatorId,
      })),
      schedules: this.schedules.map((s) => ({
        ...s,
        lifecycleState: this.computeTripLifecycleState(s),
        operatorName: this.operators.find((o) => o.id === s.operatorId)?.name || s.operatorId,
        availableSeats: this.getAvailableSeatCount(s.id),
      })),
      paymentOrders: this.paymentOrders,
      platformConfig: this.platformConfig,
      ledgerEntries: this.ledgerEntries,
      auditLogs: this.auditLogs,
    };
  }

  // --- SMART LOCATION & POPULAR PICKUP / DROPPING ENGINE ---
  public getSmartLocationSuggestions(input: {
    q?: string;
    city?: string;
    role?: 'pickup' | 'dropping' | 'all';
    country?: string;
  }) {
    const qRaw = (input.q || '').trim();
    const qLower = qRaw.toLowerCase();
    const qKey = normalizeLocationKey(qRaw);
    const role = input.role || 'all';
    const countryFilter = (input.country || '').trim().toLowerCase();
    const matchesCountry = (c?: string) => {
      if (!countryFilter || countryFilter === 'all') return true;
      return (c || 'India').toLowerCase() === countryFilter;
    };

    const activePool = this.smartLocations.filter((l) => {
      if (!l.active) return false;
      if (!matchesCountry(l.country)) return false;
      if (role === 'pickup' && !l.boardingEligible) return false;
      if (role === 'dropping' && !l.droppingEligible) return false;
      return true;
    });

    // Build deduplicated list of all available cities from SMART LOCATIONS + CITY DIRECTORY
    const dirCities = buildCityLevelSummaries('').filter((c) => matchesCountry(c.country));
    const cityMetaMap = new Map<
      string,
      { name: string; city: string; state: string; country: string; isCityLevel: true }
    >();
    for (const c of dirCities) {
      cityMetaMap.set(c.city.toLowerCase(), {
        name: c.name,
        city: c.city,
        state: c.state,
        country: c.country,
        isCityLevel: true,
      });
    }
    for (const loc of this.smartLocations) {
      if (!loc.active) continue;
      if (!matchesCountry(loc.country)) continue;
      const key = loc.city.toLowerCase();
      if (!cityMetaMap.has(key)) {
        cityMetaMap.set(key, {
          name: `${loc.city} - All Stops`,
          city: loc.city,
          state: loc.state,
          country: loc.country,
          isCityLevel: true,
        });
      }
    }
    const allCities = Array.from(cityMetaMap.values());

    // Identify target city: explicit city param OR canonical city match OR location match
    let matchedCity = input.city ? resolveCityCanonical(input.city) : '';
    const qCityClean = qRaw.replace(/\s*-\s*All Stops$/i, '').split(' - ')[0].trim();
    const qCityCanon = resolveCityCanonical(qCityClean);

    if (!matchedCity && qRaw) {
      const exactCity = allCities.find(
        (c) =>
          c.city.toLowerCase() === qCityCanon.toLowerCase() ||
          c.city.toLowerCase() === qCityClean.toLowerCase() ||
          c.city.toLowerCase().startsWith(qCityCanon.toLowerCase()) ||
          c.city.toLowerCase().startsWith(qLower)
      );
      if (exactCity) {
        matchedCity = exactCity.city;
      } else {
        const locHit = activePool.find(
          (l) =>
            normalizeLocationKey(l.name).includes(qKey) ||
            l.aliases.some((a) => normalizeLocationKey(a).includes(qKey))
        );
        if (locHit) matchedCity = locHit.city;
      }
    }

    const cityOption = matchedCity ? cityMetaMap.get(matchedCity.toLowerCase()) ?? null : null;

    // Matching cities when searching across cities
    const matchingCities = !qRaw
      ? allCities.slice(0, 12)
      : allCities.filter(
          (c) =>
            c.city.toLowerCase().includes(qLower) ||
            c.city.toLowerCase().includes(qCityCanon.toLowerCase()) ||
            c.state.toLowerCase().includes(qLower)
        );

    // Filter inside matchedCity: if query IS the city name / "All Stops" / empty, show ALL popular stops in that city immediately!
    const queryIsJustCityName =
      !qRaw ||
      /-\s*All Stops$/i.test(qRaw) ||
      (matchedCity &&
        (normalizeLocationKey(qCityClean) === normalizeLocationKey(matchedCity) ||
          normalizeLocationKey(qCityCanon) === normalizeLocationKey(matchedCity) ||
          matchedCity.toLowerCase().startsWith(qLower)));

    const subQueryRaw = qRaw.includes(' - ') ? qRaw.split(' - ').slice(1).join(' - ').trim() : qRaw;
    const subQueryKey = normalizeLocationKey(subQueryRaw);

    const cityLocations = matchedCity
      ? activePool
          .filter((l) => l.city.toLowerCase() === matchedCity.toLowerCase())
          .sort((a, b) => (a.popularityRank ?? 99) - (b.popularityRank ?? 99))
      : [];

    const filteredCityLocs = queryIsJustCityName
      ? cityLocations
      : cityLocations.filter(
          (l) =>
            normalizeLocationKey(l.name).includes(subQueryKey) ||
            l.aliases.some((a) => normalizeLocationKey(a).includes(subQueryKey)) ||
            normalizeLocationKey(l.landmark).includes(subQueryKey)
        );

    // Also find cross-city specific point matches if user typed a point directly without picking a city (e.g. "Lakdi ka pool" or "Gachibowli")
    const crossMatches =
      !matchedCity && qKey.length >= 2
        ? activePool.filter(
            (l) =>
              normalizeLocationKey(l.name).includes(qKey) ||
              l.aliases.some((a) => normalizeLocationKey(a).includes(qKey))
          )
        : [];

    const popularLocations = (filteredCityLocs.length ? filteredCityLocs : crossMatches).filter(
      (l) => l.isPopular
    );
    const otherLocations = (filteredCityLocs.length ? filteredCityLocs : crossMatches).filter(
      (l) => !l.isPopular
    );

    return {
      query: qRaw,
      matchedCity: matchedCity || null,
      cityOption,
      matchingCities,
      popularLocations,
      otherLocations,
    };
  }

  public getCorridorSuggestions(originRaw: string, destinationRaw: string) {
    const origCity = resolveCityCanonical(originRaw || '');
    const destCity = resolveCityCanonical(destinationRaw || '');
    const activePool = this.smartLocations.filter((l) => l.active);

    const suggestedPickups = activePool
      .filter((l) => l.boardingEligible && l.city.toLowerCase() === origCity.toLowerCase())
      .sort((a, b) => (a.popularityRank ?? 99) - (b.popularityRank ?? 99));

    const suggestedDroppings = activePool
      .filter((l) => l.droppingEligible && l.city.toLowerCase() === destCity.toLowerCase())
      .sort((a, b) => (a.popularityRank ?? 99) - (b.popularityRank ?? 99));

    const corridorKey = `${origCity.toLowerCase()}->${destCity.toLowerCase()}`;
    const intermediateNames = CORRIDOR_INTERMEDIATES[corridorKey] || [];
    const suggestedIntermediateStops = intermediateNames.length
      ? intermediateNames
          .map((name) =>
            activePool.find(
              (l) =>
                normalizeLocationKey(l.name) === normalizeLocationKey(name) ||
                normalizeLocationKey(l.city) === normalizeLocationKey(name)
            )
          )
          .filter((x): x is SmartLocation => Boolean(x))
      : activePool.filter((l) => l.stationType === 'intermediate');

    return {
      originCity: origCity,
      destinationCity: destCity,
      suggestedPickups,
      suggestedIntermediateStops,
      suggestedDroppings,
    };
  }

  public getAdminLocations() {
    const usageCountMap: Record<string, number> = {};
    const routeRefs = this.approvedRoutes.flatMap((r) => [
      r.originTerminal,
      r.destinationTerminal,
      ...(r.boardingPoints ?? []),
      ...(r.droppingPoints ?? []),
      ...(r.stops ?? []).map((st) => st.terminal || st.city),
    ]);
    const schRefs = this.schedules.flatMap((s) => [
      s.originTerminal,
      s.destinationTerminal,
      ...(s.boardingPoints ?? []),
      ...(s.droppingPoints ?? []),
      ...(s.stops ?? []).map((st) => st.terminal || st.city),
    ]);
    const allRefs = [...routeRefs, ...schRefs].filter(Boolean);

    for (const loc of this.smartLocations) {
      const candidates = [loc.name, ...loc.aliases].map((x) => normalizeLocationKey(x));
      let count = 0;
      for (const ref of allRefs) {
        const refKey = normalizeLocationKey(ref);
        if (candidates.some((c) => refKey.includes(c) || c === refKey)) {
          count++;
        }
      }
      usageCountMap[loc.id] = count;
    }

    const cities = Array.from(new Set(this.smartLocations.map((l) => l.city))).sort();
    return {
      cities,
      locations: this.smartLocations.map((l) => ({
        ...l,
        usageCount: usageCountMap[l.id] || 0,
      })),
    };
  }

  public createAdminLocation(input: Partial<SmartLocation>, actor = 'super_admin'): SmartLocation {
    if (!input.name?.trim() || !input.city?.trim()) {
      throw new Error('Location name and city are required.');
    }
    const cleanCity = resolveCityCanonical(input.city.trim());
    const cleanName = input.name.trim();
    const dup = this.smartLocations.find(
      (l) =>
        l.city.toLowerCase() === cleanCity.toLowerCase() &&
        (normalizeLocationKey(l.name) === normalizeLocationKey(cleanName) ||
          l.aliases.some((a) => normalizeLocationKey(a) === normalizeLocationKey(cleanName)))
    );
    if (dup) {
      throw new Error(
        `A location matching "${cleanName}" already exists in ${cleanCity} (${dup.name}). Use Merge instead.`
      );
    }

    const loc: SmartLocation = {
      id: `loc-${uuidv4().slice(0, 8)}`,
      name: cleanName,
      city: cleanCity,
      state: input.state?.trim() || '',
      country: input.country?.trim() || 'India',
      address: input.address?.trim() || `${cleanName}, ${cleanCity}`,
      landmark: input.landmark?.trim() || '',
      lat: Number(input.lat ?? 17.385),
      lng: Number(input.lng ?? 78.4867),
      category: input.category || 'pickup_point',
      stationType: input.stationType || 'city_point',
      isPopular: Boolean(input.isPopular ?? true),
      active: input.active !== false,
      aliases: Array.isArray(input.aliases)
        ? input.aliases.map((a) => a.trim()).filter(Boolean)
        : [],
      boardingEligible: input.boardingEligible !== false,
      droppingEligible: input.droppingEligible !== false,
      popularityRank: Number(input.popularityRank ?? 50),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.smartLocations.push(loc);
    this.recordAudit(
      actor,
      'create_smart_location',
      'config',
      loc.id,
      `Created location ${loc.name} (${loc.city}, popular=${loc.isPopular})`
    );
    this.bumpSync();
    return loc;
  }

  public updateAdminLocation(
    id: string,
    patch: Partial<SmartLocation>,
    actor = 'super_admin'
  ): SmartLocation {
    const loc = this.smartLocations.find((l) => l.id === id);
    if (!loc) throw new Error('Location not found.');
    if (patch.name !== undefined && patch.name.trim()) loc.name = patch.name.trim();
    if (patch.city !== undefined && patch.city.trim()) loc.city = resolveCityCanonical(patch.city.trim());
    if (patch.state !== undefined) loc.state = patch.state.trim();
    if (patch.country !== undefined) loc.country = patch.country.trim();
    if (patch.address !== undefined) loc.address = patch.address.trim();
    if (patch.landmark !== undefined) loc.landmark = patch.landmark.trim();
    if (patch.lat !== undefined) loc.lat = Number(patch.lat);
    if (patch.lng !== undefined) loc.lng = Number(patch.lng);
    if (patch.category !== undefined) loc.category = patch.category;
    if (patch.stationType !== undefined) loc.stationType = patch.stationType;
    if (patch.isPopular !== undefined) loc.isPopular = Boolean(patch.isPopular);
    if (patch.active !== undefined) loc.active = Boolean(patch.active);
    if (patch.boardingEligible !== undefined) loc.boardingEligible = Boolean(patch.boardingEligible);
    if (patch.droppingEligible !== undefined) loc.droppingEligible = Boolean(patch.droppingEligible);
    if (patch.popularityRank !== undefined) loc.popularityRank = Number(patch.popularityRank);
    if (Array.isArray(patch.aliases)) {
      loc.aliases = Array.from(new Set(patch.aliases.map((a) => a.trim()).filter(Boolean)));
    }
    loc.updatedAt = new Date().toISOString();
    this.recordAudit(
      actor,
      'update_smart_location',
      'config',
      loc.id,
      `Updated ${loc.name} (${loc.city}, active=${loc.active}, popular=${loc.isPopular})`
    );
    this.bumpSync();
    return loc;
  }

  public mergeAdminLocations(sourceId: string, targetId: string, actor = 'super_admin') {
    if (sourceId === targetId) throw new Error('Source and target location cannot be identical.');
    const src = this.smartLocations.find((l) => l.id === sourceId);
    const tgt = this.smartLocations.find((l) => l.id === targetId);
    if (!src || !tgt) throw new Error('Location not found for merge.');

    const mergedAliases = new Map<string, string>();
    [...tgt.aliases, src.name, ...src.aliases].forEach((a) => {
      const k = normalizeLocationKey(a);
      if (k && k !== normalizeLocationKey(tgt.name) && !mergedAliases.has(k)) {
        mergedAliases.set(k, a);
      }
    });
    tgt.aliases = Array.from(mergedAliases.values());
    tgt.updatedAt = new Date().toISOString();

    const rewriteList = (list?: string[]) =>
      list?.map((p) => (normalizeLocationKey(p) === normalizeLocationKey(src.name) ? tgt.name : p));

    for (const r of this.approvedRoutes) {
      if (normalizeLocationKey(r.originTerminal) === normalizeLocationKey(src.name)) r.originTerminal = tgt.name;
      if (normalizeLocationKey(r.destinationTerminal) === normalizeLocationKey(src.name)) r.destinationTerminal = tgt.name;
      r.boardingPoints = rewriteList(r.boardingPoints);
      r.droppingPoints = rewriteList(r.droppingPoints);
    }
    for (const s of this.schedules) {
      if (normalizeLocationKey(s.originTerminal) === normalizeLocationKey(src.name)) s.originTerminal = tgt.name;
      if (normalizeLocationKey(s.destinationTerminal) === normalizeLocationKey(src.name)) s.destinationTerminal = tgt.name;
      s.boardingPoints = rewriteList(s.boardingPoints);
      s.droppingPoints = rewriteList(s.droppingPoints);
    }

    this.smartLocations = this.smartLocations.filter((l) => l.id !== sourceId);
    this.recordAudit(
      actor,
      'merge_smart_locations',
      'config',
      tgt.id,
      `Merged duplicate "${src.name}" (${src.id}) into canonical "${tgt.name}"`
    );
    this.bumpSync();
    return tgt;
  }

  // =====================================================================
  // ENTERPRISE FINANCIAL OVERVIEW, ACCOUNT DETAIL, SETTLEMENTS & HISTORY
  // =====================================================================

  private resolveDateWindow(params?: {
    range?: string;
    startDate?: string;
    endDate?: string;
  }): { startMs: number; endMs: number; label: string } {
    const now = new Date();
    const startOfDay = (d: Date) =>
      new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
    const endOfDay = (d: Date) =>
      new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
    const range = (params?.range || 'all').toLowerCase();

    if (range === 'today') {
      return { startMs: startOfDay(now), endMs: endOfDay(now), label: 'Today' };
    }
    if (range === 'yesterday') {
      const y = new Date(now);
      y.setDate(now.getDate() - 1);
      return { startMs: startOfDay(y), endMs: endOfDay(y), label: 'Yesterday' };
    }
    if (range === '7d' || range === 'last_7_days') {
      const s = new Date(now);
      s.setDate(now.getDate() - 6);
      return { startMs: startOfDay(s), endMs: endOfDay(now), label: 'Last 7 Days' };
    }
    if (range === '30d' || range === 'last_30_days') {
      const s = new Date(now);
      s.setDate(now.getDate() - 29);
      return { startMs: startOfDay(s), endMs: endOfDay(now), label: 'Last 30 Days' };
    }
    if (range === 'this_month') {
      const s = new Date(now.getFullYear(), now.getMonth(), 1);
      return { startMs: startOfDay(s), endMs: endOfDay(now), label: 'This Month' };
    }
    if (range === 'prev_month' || range === 'previous_month') {
      const s = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const e = new Date(now.getFullYear(), now.getMonth(), 0);
      return { startMs: startOfDay(s), endMs: endOfDay(e), label: 'Previous Month' };
    }
    if (range === 'custom' && (params?.startDate || params?.endDate)) {
      const sMs = params.startDate ? startOfDay(new Date(params.startDate)) : 0;
      const eMs = params.endDate ? endOfDay(new Date(params.endDate)) : Number.MAX_SAFE_INTEGER;
      return {
        startMs: Number.isNaN(sMs) ? 0 : sMs,
        endMs: Number.isNaN(eMs) ? Number.MAX_SAFE_INTEGER : eMs,
        label: `${params.startDate || '...'} to ${params.endDate || '...'}`,
      };
    }
    return { startMs: 0, endMs: Number.MAX_SAFE_INTEGER, label: 'All Time' };
  }

  private inWindow(iso?: string, window?: { startMs: number; endMs: number }): boolean {
    if (!window) return true;
    if (!iso) return false;
    const ms = new Date(iso).getTime();
    if (Number.isNaN(ms)) return false;
    return ms >= window.startMs && ms <= window.endMs;
  }

  public getAdminFinancialOverview(filters?: {
    range?: string;
    startDate?: string;
    endDate?: string;
  }) {
    const window = this.resolveDateWindow(filters);
    const rangeBookings = this.bookings.filter((b) => this.inWindow(b.createdAt, window));
    const rangePaymentOrders = this.paymentOrders.filter((p) =>
      this.inWindow(p.createdAt, window)
    );
    const rangeSettlements = this.settlements.filter((s) =>
      this.inWindow(s.paidAt || s.createdAt, window)
    );

    const activeBookings = rangeBookings.filter(
      (b) => b.status !== 'CANCELLED' && b.status !== 'REJECTED'
    );
    const cancelledOrRejected = rangeBookings.filter(
      (b) => b.status === 'CANCELLED' || b.status === 'REJECTED'
    );

    // 1. Total Money Received (captured payments from all confirmed/formerly-confirmed bookings)
    const totalMoneyReceived = rangeBookings.reduce((sum, b) => sum + b.totalPaid, 0);

    // 2. Failed Payments
    const failedOrders = rangePaymentOrders.filter((o) => o.status === 'failed');
    const totalFailedPayments = failedOrders.reduce((sum, o) => sum + o.amount, 0);

    // 3. Refunds (Issued, Pending, Rejected) - check timestamp when refunded/cancelled in range
    const issuedRefundBookings = this.bookings.filter(
      (b) =>
        b.refundStatus === 'refunded' &&
        this.inWindow(b.refundApprovedAt || b.cancelledAt || b.createdAt, window)
    );
    const totalRefundsIssued = issuedRefundBookings.reduce(
      (sum, b) => sum + (b.refundAmount ?? 0),
      0
    );

    const pendingRefundBookings = this.bookings.filter(
      (b) =>
        (b.status === 'CANCELLED' || b.status === 'REJECTED') &&
        (b.refundStatus === 'pending_admin' ||
          b.refundStatus === 'processing' ||
          b.refundStatus === 'failed') &&
        this.inWindow(b.cancelledAt || b.createdAt, window)
    );
    const totalRefundsPending = pendingRefundBookings.reduce(
      (sum, b) => sum + (b.requestedRefundAmount ?? b.refundAmount ?? 0),
      0
    );

    const rejectedRefundBookings = this.bookings.filter(
      (b) =>
        (b.status === 'CANCELLED' || b.status === 'REJECTED') &&
        b.refundStatus === 'rejected' &&
        this.inWindow(b.cancelledAt || b.createdAt, window)
    );
    const totalRefundsRejected = rejectedRefundBookings.reduce(
      (sum, b) =>
        sum +
        (b.requestedRefundAmount ?? Math.max(0, b.totalPaid - (b.cancellationFee ?? 0))),
      0
    );

    // 4. Gross Booking Revenue (active bookings + non-refunded retained amounts on rejected/partial cancellations)
    const retainedOnRejected = cancelledOrRejected
      .filter((b) => b.refundStatus === 'rejected')
      .reduce((sum, b) => sum + b.totalPaid, 0);
    const retainedOnPartialRefund = cancelledOrRejected
      .filter((b) => b.refundStatus === 'refunded' && b.totalPaid > (b.refundAmount ?? 0))
      .reduce((sum, b) => sum + (b.totalPaid - (b.refundAmount ?? 0)), 0);
    const totalGrossBookingRevenue =
      activeBookings.reduce((sum, b) => sum + b.totalPaid, 0) +
      retainedOnRejected +
      retainedOnPartialRefund;

    // 5. Platform Commission & Operator Earnings (reconciled with ledger)
    const totalPlatformCommission = Math.round(totalGrossBookingRevenue * this.commissionRate);
    const rangePenalties = this.operatorLiabilities
      .filter((l) => this.inWindow(l.cancelledAt, window))
      .reduce((sum, l) => sum + l.penaltyAmount, 0);
    const rangeAdjustments = this.ledgerEntries
      .filter(
        (l) =>
          l.eventType === 'manual_adjustment' &&
          l.status === 'reconciled' &&
          this.inWindow(l.createdAt, window)
      )
      .reduce((sum, l) => sum + (l.operatorNetAmount || 0), 0);
    const totalOperatorEarnings = Math.max(
      0,
      totalGrossBookingRevenue - totalPlatformCommission - rangePenalties + rangeAdjustments
    );

    // 6. Paid & Outstanding Operator Payments
    const totalPaidToOperators = rangeSettlements
      .filter((s) => s.status === 'paid')
      .reduce((sum, s) => sum + s.amountPaid, 0);
    const totalPendingOperatorSettlements = rangeSettlements
      .filter((s) => s.status === 'pending' || s.status === 'processing')
      .reduce((sum, s) => sum + s.amountPaid, 0);
    const totalFailedOperatorSettlements = rangeSettlements
      .filter((s) => s.status === 'failed')
      .reduce((sum, s) => sum + s.amountPaid, 0);
    const totalOutstandingOperatorPayments = Math.max(
      0,
      totalOperatorEarnings - totalPaidToOperators
    );

    const taxCollected = activeBookings.reduce((s, b) => s + (b.taxAmount ?? 0), 0);
    const convenienceFees = activeBookings.reduce((s, b) => s + (b.convenienceFee ?? 0), 0);

    // Operator-by-operator financial position (All-time or filtered by window)
    const allSettlementSummaries = this.getOperatorSettlements();
    const operatorBalances = this.operators.map((op) => {
      const opSum = allSettlementSummaries.find((s) => s.operatorId === op.id);
      const opRangeBookings = rangeBookings.filter(
        (b) =>
          b.outbound.operatorId === op.id &&
          b.status !== 'CANCELLED' &&
          b.status !== 'REJECTED'
      );
      const opRejectedRetained = rangeBookings
        .filter(
          (b) =>
            b.outbound.operatorId === op.id &&
            (b.status === 'CANCELLED' || b.status === 'REJECTED') &&
            b.refundStatus === 'rejected'
        )
        .reduce((s, b) => s + b.totalPaid, 0);
      const opPartialRetained = rangeBookings
        .filter(
          (b) =>
            b.outbound.operatorId === op.id &&
            (b.status === 'CANCELLED' || b.status === 'REJECTED') &&
            b.refundStatus === 'refunded' &&
            b.totalPaid > (b.refundAmount ?? 0)
        )
        .reduce((s, b) => s + (b.totalPaid - (b.refundAmount ?? 0)), 0);
      const opRangeGross =
        opRangeBookings.reduce((s, b) => s + b.totalPaid, 0) +
        opRejectedRetained +
        opPartialRetained;
      const opRangeComm = Math.round(opRangeGross * this.commissionRate);
      const opRangePaid = rangeSettlements
        .filter((s) => s.operatorId === op.id && s.status === 'paid')
        .reduce((s, x) => s + x.amountPaid, 0);
      const opRangePenalties = this.operatorLiabilities
        .filter((l) => l.operatorId === op.id && this.inWindow(l.cancelledAt, window))
        .reduce((s, l) => s + l.penaltyAmount, 0);
      const opRangeAdj = this.ledgerEntries
        .filter(
          (l) =>
            l.operatorId === op.id &&
            l.eventType === 'manual_adjustment' &&
            l.status === 'reconciled' &&
            this.inWindow(l.createdAt, window)
        )
        .reduce((s, l) => s + (l.operatorNetAmount || 0), 0);
      const opRangeEarnings = Math.max(0, opRangeGross - opRangeComm - opRangePenalties + opRangeAdj);
      return {
        operatorId: op.id,
        operatorName: op.name,
        code: op.code,
        accountStatus: op.accountStatus || 'pending',
        currency: op.currency || 'INR',
        bookingsCount: opRangeBookings.length,
        grossSales: opRangeGross,
        commission: opRangeComm,
        penalties: opRangePenalties,
        refundDeductions: rangeBookings
          .filter((b) => b.outbound.operatorId === op.id && b.refundStatus === 'refunded')
          .reduce((s, b) => s + (b.refundAmount ?? 0), 0),
        operatorEarnings: opRangeEarnings,
        paidOut: opRangePaid,
        outstandingBalance: Math.max(0, opRangeEarnings - opRangePaid),
        allTimeNetEarnings: opSum?.netSettlement ?? 0,
        allTimePaidOut: opSum?.alreadyPaid ?? 0,
        allTimeOutstanding: opSum?.remainingPayable ?? 0,
      };
    });

    return {
      filter: {
        range: filters?.range || 'all',
        label: window.label,
        startIso: new Date(window.startMs).toISOString(),
        endIso:
          window.endMs === Number.MAX_SAFE_INTEGER
            ? new Date().toISOString()
            : new Date(window.endMs).toISOString(),
      },
      metrics: {
        totalGrossBookingRevenue,
        totalPlatformCommission,
        commissionRatePct: Math.round(this.commissionRate * 100),
        totalOperatorEarnings,
        totalRefundsIssued,
        totalRefundsIssuedCount: issuedRefundBookings.length,
        totalRefundsPending,
        totalRefundsPendingCount: pendingRefundBookings.length,
        totalRefundsRejected,
        totalRefundsRejectedCount: rejectedRefundBookings.length,
        totalPaidToOperators,
        totalPendingOperatorSettlements,
        totalFailedOperatorSettlements,
        totalOutstandingOperatorPayments,
        totalMoneyReceived,
        totalMoneyReceivedCount: rangeBookings.length,
        totalFailedPayments,
        totalFailedPaymentsCount: failedOrders.length,
        taxCollected,
        convenienceFees,
        penaltiesApplied: rangePenalties,
        manualAdjustments: rangeAdjustments,
      },
      explanations: {
        totalGrossBookingRevenue:
          'Active confirmed ticket sales plus any retained non-refunded cancellation fees in this period.',
        totalPlatformCommission:
          'SafarGo commission earned on net gross booking revenue after refunds.',
        totalOperatorEarnings:
          'Net revenue payable to bus operators (Gross Booking Revenue minus Platform Commission & penalties).',
        totalRefundsIssued:
          'Actual refund payouts approved by Admin and released to customers.',
        totalRefundsPending:
          'Cancelled/rejected booking refund requests currently awaiting Admin review or processing.',
        totalRefundsRejected:
          'Cancelled booking refund claims formally declined by Admin.',
        totalPaidToOperators:
          'Completed operator settlement disbursements paid out by SafarGo.',
        totalOutstandingOperatorPayments:
          'Unpaid operator earnings balance still owed to bus operators (Earnings minus Paid).',
        totalMoneyReceived:
          'Total gross cash captured from customers and agencies before any refunds.',
        totalFailedPayments:
          'Total value of payment checkout attempts that failed authorization.',
      },
      failedPaymentOrders: failedOrders.slice(0, 50),
      operatorBalances,
      recentSettlements: rangeSettlements.slice(0, 30),
    };
  }

  public getAdminLedgerFiltered(filters?: {
    range?: string;
    startDate?: string;
    endDate?: string;
    eventType?: string;
    operatorId?: string;
    bookingId?: string;
    limit?: number;
  }) {
    const window = this.resolveDateWindow(filters);
    let rows = this.ledgerEntries.filter((l) => this.inWindow(l.createdAt, window));
    if (filters?.eventType && filters.eventType !== 'all') {
      rows = rows.filter((l) => l.eventType === filters.eventType);
    }
    if (filters?.operatorId) {
      rows = rows.filter((l) => l.operatorId === filters.operatorId);
    }
    if (filters?.bookingId) {
      rows = rows.filter((l) => l.bookingId === filters.bookingId);
    }
    const limit = Math.min(500, Math.max(1, filters?.limit ?? 200));
    return rows.slice(0, limit);
  }

  public createOperatorSettlementPayout(input: {
    operatorId: string;
    amountPaid?: number;
    paymentMethod?: OperatorSettlementPayout['paymentMethod'];
    transactionReference?: string;
    notes?: string;
    status?: 'paid' | 'pending' | 'failed';
    failureReason?: string;
    actor?: string;
  }): OperatorSettlementPayout {
    const op = this.operators.find((o) => o.id === input.operatorId);
    if (!op) throw new Error('Operator not found.');
    const summary = this.getOperatorSettlements().find((s) => s.operatorId === op.id);
    if (!summary) throw new Error('Operator financial summary not found.');

    const outstanding = summary.remainingPayable ?? summary.netSettlement;
    const payAmount =
      input.amountPaid !== undefined ? Math.round(Number(input.amountPaid)) : outstanding;
    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      throw new Error('Settlement payout amount must be greater than zero.');
    }
    if (payAmount > outstanding) {
      throw new Error(
        `Payout (${payAmount}) exceeds operator remaining payable balance (${outstanding}). Use manual ledger adjustment for bonuses.`
      );
    }

    const nowIso = new Date().toISOString();
    const status = input.status || 'paid';
    const ref =
      input.transactionReference?.trim() ||
      `STL-${uuidv4().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const settlementId = `stl-${uuidv4().slice(0, 8)}`;
    const actor = input.actor || 'super_admin';
    const opBookings = this.bookings.filter((b) => b.outbound.operatorId === op.id);
    const opTrips = this.schedules.filter((s) => s.operatorId === op.id);

    const remainingAfter = status === 'paid' ? Math.max(0, outstanding - payAmount) : outstanding;

    const record: OperatorSettlementPayout = {
      id: settlementId,
      settlementRef: ref,
      operatorId: op.id,
      operatorName: op.name,
      grossAmount: summary.grossSales,
      commissionAmount: summary.commissionDeducted,
      refundDeductions: summary.refundDeductions,
      penaltyDeductions: summary.otherCharges,
      netPayableAmount: outstanding,
      amountPaid: payAmount,
      remainingBalanceAfter: remainingAfter,
      currency: op.currency || 'INR',
      paymentMethod: input.paymentMethod || 'bank_transfer',
      transactionReference: ref,
      status,
      failureReason: status === 'failed' ? input.failureReason || 'Bank transfer rejected' : undefined,
      tripIds: opTrips.map((t) => t.id),
      bookingIds: opBookings.map((b) => b.id),
      notes: input.notes?.trim(),
      createdBy: actor,
      paidAt: status === 'paid' ? nowIso : undefined,
      history: [
        {
          id: `sth-${uuidv4().slice(0, 8)}`,
          status,
          amount: payAmount,
          reference: ref,
          reason:
            status === 'failed'
              ? input.failureReason || 'Bank transfer rejected'
              : input.notes?.trim() || 'Settlement payout recorded by Admin',
          actor,
          createdAt: nowIso,
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.settlements.unshift(record);
    this.recordLedger({
      eventType: status === 'paid' ? 'settlement_payout' : status === 'failed' ? 'settlement_failed' : 'settlement_created',
      transactionId: ref,
      settlementId: record.id,
      operatorId: op.id,
      paymentMethod: record.paymentMethod,
      actor,
      grossAmount: 0,
      taxAmount: 0,
      platformFee: 0,
      commissionAmount: 0,
      operatorNetAmount: 0,
      refundAmount: 0,
      currency: record.currency,
      status: status === 'paid' ? 'reconciled' : status === 'failed' ? 'failed' : 'recorded',
      description:
        status === 'paid'
          ? `Operator settlement paid ${record.currency} ${payAmount} to ${op.name} (${ref})`
          : status === 'failed'
            ? `Operator settlement FAILED ${record.currency} ${payAmount} for ${op.name}: ${record.failureReason}`
            : `Operator settlement queued ${record.currency} ${payAmount} for ${op.name} (${ref})`,
    });

    this.recordAudit(
      actor,
      `operator_settlement_${status}`,
      'settlement',
      record.id,
      `Recorded ${status} payout ${record.currency} ${payAmount} for ${op.name} (${ref})`
    );

    this.operatorAlerts.unshift({
      id: `opal-${uuidv4().slice(0, 8)}`,
      operatorId: op.id,
      title: status === 'paid' ? `Settlement Paid • ${ref}` : `Settlement ${status.toUpperCase()}`,
      message:
        status === 'paid'
          ? `${record.currency} ${payAmount} transferred via ${record.paymentMethod.toUpperCase()} (Ref: ${ref}). Remaining payable: ${record.currency} ${remainingAfter}.`
          : `Settlement ${ref} for ${record.currency} ${payAmount} is marked ${status}.`,
      severity: status === 'failed' ? 'warning' : 'info',
      read: false,
      createdAt: nowIso,
    });

    this.bumpSync();
    return record;
  }

  public retryOperatorSettlementPayout(
    settlementId: string,
    input?: { transactionReference?: string; notes?: string; actor?: string }
  ): OperatorSettlementPayout {
    const stl = this.settlements.find((s) => s.id === settlementId);
    if (!stl) throw new Error('Settlement record not found.');
    if (stl.status === 'paid') {
      throw new Error(`Settlement ${stl.settlementRef} is already paid.`);
    }
    const summary = this.getOperatorSettlements().find((s) => s.operatorId === stl.operatorId);
    const outstanding = summary?.remainingPayable ?? stl.amountPaid;
    if (stl.amountPaid > outstanding) {
      throw new Error(
        `Cannot pay ${stl.amountPaid}: operator remaining payable balance is now ${outstanding}.`
      );
    }

    const nowIso = new Date().toISOString();
    const actor = input?.actor || 'super_admin';
    const newRef = input?.transactionReference?.trim() || `${stl.settlementRef}-R1`;

    stl.status = 'paid';
    stl.transactionReference = newRef;
    stl.failureReason = undefined;
    stl.paidAt = nowIso;
    stl.remainingBalanceAfter = Math.max(0, outstanding - stl.amountPaid);
    stl.updatedAt = nowIso;
    stl.history.unshift({
      id: `sth-${uuidv4().slice(0, 8)}`,
      status: 'paid',
      amount: stl.amountPaid,
      reference: newRef,
      reason: input?.notes?.trim() || 'Retried & settled by Admin',
      actor,
      createdAt: nowIso,
    });

    this.recordLedger({
      eventType: 'settlement_retry',
      transactionId: newRef,
      settlementId: stl.id,
      operatorId: stl.operatorId,
      paymentMethod: stl.paymentMethod,
      actor,
      grossAmount: 0,
      taxAmount: 0,
      platformFee: 0,
      commissionAmount: 0,
      operatorNetAmount: 0,
      refundAmount: 0,
      currency: stl.currency,
      status: 'reconciled',
      description: `Admin retried & paid settlement ${stl.settlementRef} -> ${newRef} (${stl.currency} ${stl.amountPaid})`,
    });

    this.recordAudit(
      actor,
      'operator_settlement_retried',
      'settlement',
      stl.id,
      `Retried & settled ${stl.settlementRef} for ${stl.operatorName} (${stl.currency} ${stl.amountPaid})`
    );
    this.bumpSync();
    return stl;
  }

  public getAdminSettlements(operatorId?: string) {
    return operatorId
      ? this.settlements.filter((s) => s.operatorId === operatorId)
      : this.settlements;
  }

  public getAdminAccountsDirectory(filters?: {
    role?: 'all' | 'customer' | 'operator' | 'agent' | 'admin' | 'driver';
    status?: 'all' | 'pending' | 'approved' | 'suspended' | 'rejected';
    q?: string;
  }) {
    const q = (filters?.q || '').trim().toLowerCase();
    const statusFilter = (filters?.status || 'all').toLowerCase();
    const roleFilter = (filters?.role || 'all').toLowerCase();

    const normStatus = (st?: string, verified?: boolean) => {
      if (st === 'suspended') return 'suspended';
      if (st === 'rejected') return 'rejected';
      if (st === 'pending' || st === 'pending_verification' || verified === false) return 'pending';
      return 'approved';
    };

    const customers = this.passengers.map((p) => {
      const paxBookings = this.bookings.filter((b) => b.userId === p.id);
      const totalSpent = paxBookings
        .filter((b) => b.status !== 'CANCELLED' && b.status !== 'REJECTED')
        .reduce((s, b) => s + b.totalPaid, 0);
      return {
        role: 'customer' as const,
        id: p.id,
        name: p.name,
        email: p.email,
        phone: p.phone,
        status: normStatus(p.accountStatus, p.mobileVerified),
        rawStatus: p.accountStatus || 'active',
        verified: Boolean(p.mobileVerified || p.emailVerified),
        createdAt: p.createdAt || '',
        subtitle: `${paxBookings.length} booking(s) • INR ${totalSpent} spent`,
      };
    });

    const stlSummaries = this.getOperatorSettlements();
    const operators = this.operators.map((op) => {
      const sum = stlSummaries.find((s) => s.operatorId === op.id);
      return {
        role: 'operator' as const,
        id: op.id,
        name: op.name,
        email: op.loginEmail || op.contactEmail || '',
        phone: op.phone || '',
        status: normStatus(op.accountStatus, op.verified),
        rawStatus: op.accountStatus || 'pending',
        verified: Boolean(op.verified),
        createdAt: op.createdAt || '',
        subtitle: `${op.code} • Sales ${op.currency || 'INR'} ${sum?.grossSales ?? 0} • Due ${op.currency || 'INR'} ${sum?.remainingPayable ?? 0}`,
      };
    });

    const agents = this.agents.map((ag) => {
      const agBookings = this.bookings.filter((b) => b.agentId === ag.id);
      return {
        role: 'agent' as const,
        id: ag.id,
        name: ag.agencyName,
        email: ag.email,
        phone: ag.phone,
        status: normStatus(ag.accountStatus, ag.verified),
        rawStatus: ag.accountStatus,
        verified: ag.verified,
        createdAt: ag.createdAt,
        subtitle: `${ag.agencyCode} • ${agBookings.length} booking(s)`,
      };
    });

    const admins = [
      {
        role: 'admin' as const,
        id: 'admin-super',
        name: 'SafarGo Super Admin',
        email: 'admin@safargo.app',
        phone: '+918000000001',
        status: 'approved' as const,
        rawStatus: 'active',
        verified: true,
        createdAt: '2025-01-01T00:00:00.000Z',
        subtitle: 'Platform Root Controller • Full Access',
      },
    ];

    const driverMap = new Map<
      string,
      {
        role: 'driver';
        id: string;
        name: string;
        email: string;
        phone: string;
        status: 'approved';
        rawStatus: string;
        verified: boolean;
        createdAt: string;
        subtitle: string;
      }
    >();
    this.schedules.forEach((sch) => {
      const dName = (sch.assignedDriverName || '').trim();
      const dPhone = (sch.assignedDriverPhone || '').trim();
      if (!dName && !dPhone) return;
      const key = `${dName.toLowerCase()}|${dPhone}`;
      if (!driverMap.has(key)) {
        driverMap.set(key, {
          role: 'driver',
          id: `drv-${Buffer.from(key).toString('hex').slice(0, 8)}`,
          name: dName || 'Assigned Driver',
          email: '',
          phone: dPhone || 'N/A',
          status: 'approved',
          rawStatus: 'active',
          verified: true,
          createdAt: sch.departureTime,
          subtitle: `Bus ${sch.busNumber} • ${sch.origin} -> ${sch.destination}`,
        });
      }
    });
    const drivers = Array.from(driverMap.values());

    const combined = [...operators, ...customers, ...agents, ...admins, ...drivers];
    const filtered = combined.filter((acc) => {
      if (roleFilter !== 'all' && acc.role !== roleFilter) return false;
      if (statusFilter !== 'all' && acc.status !== statusFilter) return false;
      if (q) {
        const hay = `${acc.id} ${acc.name} ${acc.email} ${acc.phone} ${acc.subtitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return {
      counts: {
        all: combined.length,
        customers: customers.length,
        operators: operators.length,
        agents: agents.length,
        admins: admins.length,
        drivers: drivers.length,
        pending: combined.filter((c) => c.status === 'pending').length,
        approved: combined.filter((c) => c.status === 'approved').length,
        suspended: combined.filter((c) => c.status === 'suspended').length,
        rejected: combined.filter((c) => c.status === 'rejected').length,
      },
      accounts: filtered,
    };
  }

  public getAdminCustomerDetail(userId: string) {
    const pax = this.passengers.find((p) => p.id === userId);
    if (!pax) throw new Error('Customer account not found.');

    const bookings = this.bookings.filter((b) => b.userId === pax.id);
    const payments = this.paymentOrders.filter((p) => p.userId === pax.id);
    const refunds = bookings.filter((b) => b.refundStatus && b.refundStatus !== 'none');
    const cancelledBookings = bookings.filter(
      (b) => b.status === 'CANCELLED' || b.status === 'REJECTED'
    );
    const nowMs = Date.now();
    const completedJourneys = bookings.filter(
      (b) =>
        b.status === 'CONFIRMED' &&
        (b.outbound.checkedIn ||
          b.outbound.seatQrTickets?.some((t) => t.checkedIn) ||
          new Date(b.outbound.arrivalTime).getTime() < nowMs)
    );
    const onboardingHistory = bookings.flatMap((b) =>
      (b.outbound.seatQrTickets ?? [])
        .filter((t) => t.checkedIn)
        .map((t) => ({
          ticketId: t.ticketId,
          bookingId: b.id,
          pnr: b.pnr,
          seat: t.seat,
          passengerName: t.passengerName,
          route: `${b.outbound.origin} → ${b.outbound.destination}`,
          boardingPoint: b.outbound.boardingPoint,
          checkedInAt: t.checkedInAt,
          location: t.checkInLocation || b.outbound.boardingPoint,
          checkedInBy: t.scannedByStaff || t.scannedByOperatorId,
        }))
    );
    const complaints = this.tickets.filter((t) => t.userId === pax.id);
    const reviews = this.reviews.filter((r) => r.userId === pax.id);
    const ledgerTransactions = this.ledgerEntries.filter((l) => l.userId === pax.id);
    const activityHistory = this.auditLogs.filter((a) => a.targetId === pax.id);

    const allSeats = bookings.flatMap((b) =>
      (b.outbound.seatQrTickets ?? []).map((t) => ({
        bookingId: b.id,
        pnr: b.pnr,
        seat: t.seat,
        passengerName: t.passengerName,
        ticketId: t.ticketId,
        checkedIn: t.checkedIn,
        bookingStatus: b.status,
      }))
    );

    return {
      account: {
        ...sanitizePassenger(pax),
        status: pax.accountStatus || 'active',
        mobileVerified: Boolean(pax.mobileVerified),
        emailVerified: Boolean(pax.emailVerified),
        suspensionHistory: pax.suspensionHistory ?? [],
        adminNotes: pax.adminNotes ?? [],
      },
      summary: {
        totalBookings: bookings.length,
        confirmedBookings: bookings.filter((b) => b.status === 'CONFIRMED').length,
        cancelledBookings: cancelledBookings.length,
        completedJourneys: completedJourneys.length,
        totalSeatsBooked: allSeats.length,
        totalPaid: bookings.reduce((s, b) => s + b.totalPaid, 0),
        totalRefunded: refunds
          .filter((r) => r.refundStatus === 'refunded')
          .reduce((s, r) => s + (r.refundAmount ?? 0), 0),
        loyaltyPoints: pax.points,
        loyaltyTier: pax.tier,
      },
      bookings,
      bookedSeats: allSeats,
      payments,
      refunds,
      cancelledBookings,
      completedJourneys,
      onboardingHistory,
      complaints,
      reviews,
      ledgerTransactions,
      activityHistory,
    };
  }

  public getAdminOperatorDetail(operatorId: string) {
    const op = this.operators.find((o) => o.id === operatorId);
    if (!op) throw new Error('Operator account not found.');

    const buses = this.buses.filter((b) => b.operatorId === op.id);
    const routes = this.approvedRoutes.filter((r) => r.operatorId === op.id);
    const trips = this.getOperatorTripHistory(op.id);
    const bookings = this.bookings.filter((b) => b.outbound.operatorId === op.id);
    const settlementSummary =
      this.getOperatorSettlements().find((s) => s.operatorId === op.id) || null;
    const settlementPayouts = this.settlements.filter((s) => s.operatorId === op.id);
    const paymentHistory = this.getOperatorPaymentHistory(op.id);
    const reviews = this.reviews.filter((r) => r.operatorId === op.id);
    const opBookingIds = new Set(bookings.map((b) => b.id));
    const complaints = this.tickets.filter((t) => t.bookingId && opBookingIds.has(t.bookingId));
    const passengers = bookings.flatMap((b) =>
      (b.outbound.seatQrTickets ?? []).map((t) => ({
        bookingId: b.id,
        pnr: b.pnr,
        scheduleId: b.outbound.scheduleId,
        route: `${b.outbound.origin} → ${b.outbound.destination}`,
        seat: t.seat,
        passengerName: t.passengerName,
        passengerPhone: t.passengerPhone || b.passengerPhone,
        passengerEmail: t.passengerEmail || b.passengerEmail,
        boardingPoint: b.outbound.boardingPoint,
        droppingPoint: b.outbound.droppingPoint,
        checkedIn: t.checkedIn,
        checkedInAt: t.checkedInAt,
        checkedInLocation: t.checkInLocation,
        bookingStatus: b.status,
      }))
    );
    const onboardingRecords = passengers.filter((p) => p.checkedIn);
    const activityHistory = this.auditLogs.filter(
      (a) => a.targetId === op.id || a.actor === op.id || a.actor === op.loginEmail
    );

    return {
      account: {
        ...sanitizeOperator(op),
        status: op.accountStatus || 'pending',
        kycDocuments: op.kycDocuments ?? [
          {
            type: 'Transport Operating License',
            reference: op.licenseNumber || 'N/A',
            verified: op.verified,
          },
          {
            type: 'Tax / GSTIN Registration',
            reference: op.taxId || 'N/A',
            verified: op.verified,
          },
        ],
        suspensionHistory: op.suspensionHistory ?? [],
        adminNotes: op.adminNotes ?? [],
      },
      financials: {
        grossSales: settlementSummary?.grossSales ?? 0,
        commissionRatePct: settlementSummary?.commissionRatePct ?? Math.round(this.commissionRate * 100),
        platformCommission: settlementSummary?.commissionDeducted ?? 0,
        operatorEarnings: settlementSummary?.netSettlement ?? 0,
        refundDeductions: settlementSummary?.refundDeductions ?? 0,
        penalties: settlementSummary?.otherCharges ?? 0,
        totalPaidOut: settlementSummary?.alreadyPaid ?? 0,
        pendingPayouts: settlementSummary?.pendingPayoutAmount ?? 0,
        outstandingBalance: settlementSummary?.remainingPayable ?? 0,
        currency: op.currency || 'INR',
      },
      buses,
      routes,
      trips: trips.trips,
      tripCounts: trips.counts,
      pastTrips: trips.trips.filter((t) => t.category === 'completed' || t.category === 'expired'),
      cancelledTrips: trips.trips.filter((t) => t.category === 'cancelled'),
      bookings,
      passengers,
      onboardingRecords,
      settlementPayouts,
      paymentHistory,
      liabilities: this.operatorLiabilities.filter((l) => l.operatorId === op.id),
      reviews,
      complaints,
      activityHistory,
    };
  }

  public addAdminAccountNote(
    role: 'customer' | 'operator' | 'agent',
    id: string,
    note: string,
    actor = 'super_admin'
  ) {
    const clean = (note || '').trim();
    if (!clean) throw new Error('Note text cannot be empty.');
    const rec: AdminAccountNote = {
      id: `note-${uuidv4().slice(0, 8)}`,
      note: clean,
      actor,
      createdAt: new Date().toISOString(),
    };
    if (role === 'customer') {
      const pax = this.passengers.find((p) => p.id === id);
      if (!pax) throw new Error('Customer not found.');
      pax.adminNotes = [rec, ...(pax.adminNotes ?? [])];
    } else if (role === 'operator') {
      const op = this.operators.find((o) => o.id === id);
      if (!op) throw new Error('Operator not found.');
      op.adminNotes = [rec, ...(op.adminNotes ?? [])];
    } else {
      const ag = this.agents.find((a) => a.id === id);
      if (!ag) throw new Error('Agent not found.');
      ag.adminNotes = [rec, ...(ag.adminNotes ?? [])];
    }
    this.recordAudit(actor, 'admin_note_added', role === 'customer' ? 'passenger' : role, id, clean);
    this.bumpSync();
    return rec;
  }

  public setAccountStatusByAdmin(
    role: 'customer' | 'operator' | 'agent',
    id: string,
    action: 'approve' | 'reject' | 'suspend' | 'unsuspend',
    reason?: string,
    actor = 'super_admin'
  ) {
    if (role === 'operator') {
      const targetStatus =
        action === 'approve' || action === 'unsuspend'
          ? 'active'
          : action === 'reject'
            ? 'rejected'
            : 'suspended';
      return sanitizeOperator(this.updateOperatorStatus(id, targetStatus, actor, reason));
    }
    if (role === 'customer') {
      const targetStatus =
        action === 'approve' || action === 'unsuspend'
          ? 'active'
          : action === 'reject'
            ? 'rejected'
            : 'suspended';
      return this.updatePassengerStatus(id, targetStatus, actor, reason);
    }
    const ag = this.agents.find((a) => a.id === id);
    if (!ag) throw new Error('Agent account not found.');
    const prev = ag.accountStatus;
    const next =
      action === 'approve' || action === 'unsuspend'
        ? 'active'
        : action === 'reject'
          ? 'rejected'
          : 'suspended';
    ag.accountStatus = next;
    ag.verified = next === 'active';
    if (next === 'suspended' || next === 'rejected') {
      this.sessions = this.sessions.filter((s) => s.agentId !== ag.id);
    }
    ag.suspensionHistory = [
      {
        id: `ach-${uuidv4().slice(0, 8)}`,
        previousStatus: prev,
        newStatus: next,
        action:
          action === 'approve'
            ? 'approved'
            : action === 'unsuspend'
              ? 'unsuspended'
              : action === 'reject'
                ? 'rejected'
                : 'suspended',
        reason: reason?.trim() || `Admin marked agency ${action}`,
        actor,
        createdAt: new Date().toISOString(),
      },
      ...(ag.suspensionHistory ?? []),
    ];
    this.recordAudit(
      actor,
      `agent_status_${next}`,
      'agent',
      ag.id,
      `Agency ${ag.agencyName} changed ${prev} -> ${next}${reason ? ` (${reason})` : ''}`
    );
    this.bumpSync();
    return sanitizeAgent(ag);
  }

  public getOperatorFinancialOverview(operatorId: string) {
    const op = this.operators.find((o) => o.id === operatorId);
    if (!op) throw new Error('Operator not found.');
    const settlement = this.getOperatorSettlements().find((s) => s.operatorId === op.id);
    const opBookings = this.bookings.filter((b) => b.outbound.operatorId === op.id);
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const monthStr = now.toISOString().slice(0, 7);

    const confirmedBookings = opBookings.filter(
      (b) => b.status === 'CONFIRMED' || b.status === 'PENDING_OPERATOR'
    );
    const cancelledBookings = opBookings.filter(
      (b) => b.status === 'CANCELLED' || b.status === 'REJECTED'
    );
    const bookingsToday = opBookings.filter((b) => b.createdAt.slice(0, 10) === todayStr).length;
    const bookingsThisMonth = opBookings.filter((b) => b.createdAt.slice(0, 7) === monthStr).length;
    const trips = this.getOperatorTripHistory(op.id);
    const totalPassengers = confirmedBookings.reduce(
      (sum, b) => sum + (b.outbound.seats.length || 0),
      0
    );

    const grossTicketSales = settlement?.grossSales ?? 0;
    const safarGoCommission = settlement?.commissionDeducted ?? 0;
    const commissionRatePct =
      settlement?.commissionRatePct ?? Math.round(this.commissionRate * 100);
    const refundDeductions = settlement?.refundDeductions ?? 0;
    const penalties = settlement?.otherCharges ?? 0;
    const operatorNetEarnings = settlement?.netSettlement ?? 0;
    const alreadyPaid = settlement?.alreadyPaid ?? 0;
    const remainingPayable = settlement?.remainingPayable ?? 0;
    const opSettlements = this.settlements.filter((s) => s.operatorId === op.id);
    const pendingSettlements = opSettlements.filter(
      (s) => s.status === 'pending' || s.status === 'processing'
    );

    return {
      operatorId: op.id,
      operatorName: op.name,
      currency: op.currency || 'INR',
      bookingSummary: {
        bookingsToday,
        bookingsThisMonth,
        confirmedBookings: confirmedBookings.length,
        cancelledBookings: cancelledBookings.length,
        completedTrips: trips.counts.completed,
        totalTrips: trips.counts.all,
        totalPassengers,
      },
      moneySummary: {
        grossTicketSales,
        commissionRatePct,
        safarGoCommission,
        refundDeductions,
        penalties,
        operatorNetEarnings,
        alreadyPaid,
        remainingPayable,
        pendingSettlementsCount: pendingSettlements.length,
        pendingSettlementsAmount: pendingSettlements.reduce((s, x) => s + x.amountPaid, 0),
      },
      calculationExample: {
        headline: 'How SafarGo calculates your net earnings & payable balance',
        grossTicketSales,
        commissionRatePct,
        commissionDeducted: safarGoCommission,
        earningsAfterCommission: Math.max(0, grossTicketSales - safarGoCommission),
        refundDeductions,
        penalties,
        operatorNetEarnings,
        alreadyPaid,
        remainingPayable,
      },
      settlements: opSettlements,
    };
  }

  public getOperatorPaymentHistory(
    operatorId: string,
    filters?: { from?: string; to?: string; scheduleId?: string; status?: string }
  ) {
    const op = this.operators.find((o) => o.id === operatorId);
    if (!op) throw new Error('Operator not found.');

    type OpHistoryRow = {
      id: string;
      transactionId: string;
      settlementId?: string;
      dateTime: string;
      eventType: string;
      tripId?: string;
      tripLabel: string;
      bookingId?: string;
      pnr?: string;
      grossAmount: number;
      commissionAmount: number;
      refundAmount: number;
      netOperatorAmount: number;
      amountPaid: number;
      paymentMethod?: string;
      paymentReference?: string;
      status: string;
      remainingBalanceAfter: number;
      settlementDate?: string;
      description: string;
    };

    const rawRows: OpHistoryRow[] = [];

    // 1. Booking / Refund / Penalty / Adjustment ledger entries for this operator
    const opLedger = this.ledgerEntries.filter(
      (l) =>
        l.operatorId === op.id &&
        l.eventType !== 'settlement_created' &&
        l.eventType !== 'settlement_payout' &&
        l.eventType !== 'settlement_failed' &&
        l.eventType !== 'settlement_retry' &&
        l.eventType !== 'refund_requested' &&
        l.eventType !== 'refund_rejected' &&
        l.eventType !== 'refund_reopened'
    );

    opLedger.forEach((l) => {
      const bk = l.bookingId ? this.bookings.find((b) => b.id === l.bookingId) : undefined;
      const schId = l.scheduleId || bk?.outbound.scheduleId;
      const sch = schId ? this.schedules.find((s) => s.id === schId) : undefined;
      rawRows.push({
        id: l.id,
        transactionId: l.transactionId || l.id,
        settlementId: l.settlementId,
        dateTime: l.createdAt,
        eventType: l.eventType,
        tripId: schId,
        tripLabel: sch
          ? `${sch.busNumber} • ${sch.origin} → ${sch.destination}`
          : bk
            ? `${bk.outbound.busNumber} • ${bk.outbound.origin} → ${bk.outbound.destination}`
            : 'Platform / Account Event',
        bookingId: l.bookingId,
        pnr: bk?.pnr,
        grossAmount: l.grossAmount,
        commissionAmount: l.commissionAmount,
        refundAmount: l.refundAmount,
        netOperatorAmount: l.operatorNetAmount,
        amountPaid: 0,
        paymentMethod: l.paymentMethod || bk?.paymentMethod,
        paymentReference: bk?.paymentTransactionId,
        status: l.status,
        remainingBalanceAfter: 0,
        description: l.description,
      });
    });

    // 2. Settlement payouts (pending, paid, failed)
    const opStl = this.settlements.filter((s) => s.operatorId === op.id);
    opStl.forEach((s) => {
      rawRows.push({
        id: s.id,
        transactionId: s.transactionReference,
        settlementId: s.id,
        dateTime: s.paidAt || s.createdAt,
        eventType: 'settlement_payout',
        tripLabel: `${s.tripIds.length} trip(s) settled`,
        grossAmount: s.grossAmount,
        commissionAmount: s.commissionAmount,
        refundAmount: s.refundDeductions,
        netOperatorAmount: 0,
        amountPaid: s.status === 'paid' ? s.amountPaid : 0,
        paymentMethod: s.paymentMethod,
        paymentReference: s.transactionReference,
        status: s.status,
        remainingBalanceAfter: s.remainingBalanceAfter,
        settlementDate: s.paidAt || s.createdAt,
        description:
          s.status === 'paid'
            ? `Payout ${s.currency} ${s.amountPaid} (${s.paymentMethod.toUpperCase()} • ${s.transactionReference})`
            : s.status === 'failed'
              ? `Payout FAILED (${s.currency} ${s.amountPaid}): ${s.failureReason || 'Bank rejected'}`
              : `Settlement queued (${s.currency} ${s.amountPaid})`,
      });
    });

    // Sort chronologically ascending to compute exact running balance after every transaction
    rawRows.sort((a, b) => new Date(a.dateTime).getTime() - new Date(b.dateTime).getTime());
    let runningBalance = 0;
    for (const r of rawRows) {
      if (r.eventType === 'settlement_payout') {
        if (r.status === 'paid') {
          runningBalance = Math.max(0, runningBalance - r.amountPaid);
        }
        r.remainingBalanceAfter = runningBalance;
      } else if (r.status === 'reconciled') {
        runningBalance = Math.max(0, runningBalance + r.netOperatorAmount);
        r.remainingBalanceAfter = runningBalance;
      } else {
        r.remainingBalanceAfter = runningBalance;
      }
    }

    // Apply optional UI filters after computing true historical running balance
    let filtered = [...rawRows].reverse();
    if (filters?.from) {
      const fromMs = new Date(filters.from).getTime();
      if (!Number.isNaN(fromMs)) {
        filtered = filtered.filter((r) => new Date(r.dateTime).getTime() >= fromMs);
      }
    }
    if (filters?.to) {
      const toDate = new Date(filters.to);
      toDate.setHours(23, 59, 59, 999);
      const toMs = toDate.getTime();
      if (!Number.isNaN(toMs)) {
        filtered = filtered.filter((r) => new Date(r.dateTime).getTime() <= toMs);
      }
    }
    if (filters?.scheduleId && filters.scheduleId !== 'all') {
      filtered = filtered.filter((r) => r.tripId === filters.scheduleId);
    }
    if (filters?.status && filters.status !== 'all') {
      filtered = filtered.filter((r) => r.status === filters.status);
    }

    return filtered;
  }

  public getOperatorTripHistory(operatorId: string, categoryFilter?: string) {
    const op = this.operators.find((o) => o.id === operatorId);
    if (!op) throw new Error('Operator not found.');
    const nowMs = Date.now();
    const opSchedules = this.schedules
      .filter((s) => s.operatorId === op.id)
      .sort((a, b) => new Date(b.departureTime).getTime() - new Date(a.departureTime).getTime());

    const mapped = opSchedules.map((sch) => {
      const lifecycle = this.computeTripLifecycleState(sch);
      const depMs = new Date(sch.departureTime).getTime();
      const arrMs = new Date(sch.arrivalTime).getTime();
      let category: 'upcoming' | 'ongoing' | 'completed' | 'cancelled' | 'expired' | 'draft' =
        'upcoming';
      if (sch.status === 'cancelled' || sch.tripStatus === 'cancelled' || lifecycle === 'cancelled') {
        category = 'cancelled';
      } else if (sch.tripStatus === 'draft') {
        category = 'draft';
      } else if (lifecycle === 'in_progress' || lifecycle === 'boarding') {
        category = 'ongoing';
      } else if (lifecycle === 'completed') {
        category = 'completed';
      } else if (lifecycle === 'expired' || (arrMs < nowMs && depMs < nowMs)) {
        category = 'expired';
      }

      const tripBookings = this.bookings.filter(
        (b) => b.outbound.scheduleId === sch.id || b.returnLeg?.scheduleId === sch.id
      );
      const activeBookings = tripBookings.filter(
        (b) => b.status !== 'CANCELLED' && b.status !== 'REJECTED'
      );
      const cancelledBookings = tripBookings.filter(
        (b) => b.status === 'CANCELLED' || b.status === 'REJECTED'
      );
      const totalSeats = sch.totalSeats || 36;
      const bookedSeats = activeBookings.reduce((sum, b) => {
        const leg = b.outbound.scheduleId === sch.id ? b.outbound : b.returnLeg;
        return sum + (leg?.seats.length ?? 0);
      }, 0);
      const cancelledSeats = cancelledBookings.reduce((sum, b) => {
        const leg = b.outbound.scheduleId === sch.id ? b.outbound : b.returnLeg;
        return sum + (leg?.seats.length ?? 0);
      }, 0);
      const onboardedPassengers = activeBookings.reduce((sum, b) => {
        const leg = b.outbound.scheduleId === sch.id ? b.outbound : b.returnLeg;
        return (
          sum +
          (leg?.seatQrTickets?.filter((t) => t.checkedIn).length ?? (leg?.checkedIn ? leg.seats.length : 0))
        );
      }, 0);
      const absentPassengers =
        category === 'completed' || category === 'expired'
          ? Math.max(0, bookedSeats - onboardedPassengers)
          : 0;

      const grossRevenue = activeBookings.reduce((sum, b) => sum + b.totalPaid, 0);
      const commission = Math.round(grossRevenue * this.commissionRate);
      const refundsIssued = cancelledBookings
        .filter((b) => b.refundStatus === 'refunded')
        .reduce((sum, b) => sum + (b.refundAmount ?? 0), 0);
      const netEarnings = Math.max(0, grossRevenue - commission);
      const paidSettlements = this.settlements.filter(
        (s) => s.operatorId === op.id && s.status === 'paid' && s.tripIds.includes(sch.id)
      );
      const settlementStatus =
        grossRevenue === 0
          ? 'no_revenue'
          : paidSettlements.length > 0
            ? 'settled'
            : 'pending_settlement';

      return {
        schedule: sch,
        category,
        lifecycle,
        totalSeats,
        bookedSeats,
        cancelledSeats,
        onboardedPassengers,
        yetToOnboard: Math.max(0, bookedSeats - onboardedPassengers),
        absentPassengers,
        grossRevenue,
        commission,
        refundsIssued,
        netEarnings,
        settlementStatus,
        currency: sch.currency || op.currency || 'INR',
      };
    });

    const counts = {
      all: mapped.length,
      upcoming: mapped.filter((t) => t.category === 'upcoming').length,
      ongoing: mapped.filter((t) => t.category === 'ongoing').length,
      completed: mapped.filter((t) => t.category === 'completed').length,
      cancelled: mapped.filter((t) => t.category === 'cancelled').length,
      expired: mapped.filter((t) => t.category === 'expired').length,
      draft: mapped.filter((t) => t.category === 'draft').length,
    };

    const filtered =
      categoryFilter && categoryFilter !== 'all'
        ? mapped.filter((t) => t.category === categoryFilter)
        : mapped;

    return { counts, trips: filtered };
  }

  public getOperatorTripDetail(operatorId: string, scheduleId: string) {
    const op = this.operators.find((o) => o.id === operatorId);
    if (!op) throw new Error('Operator not found.');
    const summary = this.getOperatorTripHistory(op.id).trips.find(
      (t) => t.schedule.id === scheduleId
    );
    if (!summary) throw new Error('Trip not found for this operator.');

    const tripBookings = this.bookings.filter(
      (b) => b.outbound.scheduleId === scheduleId || b.returnLeg?.scheduleId === scheduleId
    );
    const passengers = tripBookings.flatMap((b) => {
      const leg = b.outbound.scheduleId === scheduleId ? b.outbound : b.returnLeg!;
      return (leg.seatQrTickets ?? []).map((t) => ({
        bookingId: b.id,
        pnr: b.pnr,
        bookingStatus: b.status,
        refundStatus: b.refundStatus,
        refundAmount: b.refundAmount,
        seat: t.seat,
        passengerName: t.passengerName,
        passengerPhone: t.passengerPhone || b.passengerPhone,
        passengerEmail: t.passengerEmail || b.passengerEmail,
        boardingPoint: leg.boardingPoint,
        droppingPoint: leg.droppingPoint,
        checkedIn: t.checkedIn,
        checkedInAt: t.checkedInAt,
        checkedInLocation: t.checkInLocation,
        absent:
          b.status === 'CONFIRMED' &&
          !t.checkedIn &&
          (summary.category === 'completed' || summary.category === 'expired'),
      }));
    });

    const activityHistory: { timestamp: string; event: string; details: string }[] = [
      {
        timestamp: summary.schedule.departureTime,
        event: 'Scheduled Departure',
        details: `${summary.schedule.busNumber} • ${summary.schedule.origin} → ${summary.schedule.destination}`,
      },
      ...tripBookings.map((b) => ({
        timestamp: b.createdAt,
        event: b.status === 'CANCELLED' ? `Cancelled (${b.pnr})` : `Booked (${b.pnr})`,
        details: `${b.passengerName} • Seats ${b.outbound.seats.join(', ')} • ${summary.currency} ${b.totalPaid}`,
      })),
      ...passengers
        .filter((p) => p.checkedIn && p.checkedInAt)
        .map((p) => ({
          timestamp: p.checkedInAt!,
          event: `Boarded • Seat ${p.seat}`,
          details: `${p.passengerName} checked in at ${p.checkedInLocation || p.boardingPoint}`,
        })),
      ...this.auditLogs
        .filter((a) => a.targetId === scheduleId)
        .map((a) => ({
          timestamp: a.createdAt,
          event: a.action,
          details: a.details,
        })),
    ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    return {
      ...summary,
      passengers,
      activityHistory,
    };
  }

  public getLiveTripsMonitor(filterOperatorId?: string) {
    this.autoCompleteElapsedTrips();
    const nowMs = Date.now();
    return this.schedules
      .filter((s) => {
        if (filterOperatorId && s.operatorId !== filterOperatorId) return false;
        if (s.status === 'cancelled' || s.tripStatus === 'cancelled') return false;
        if (s.status === 'completed' || s.tripStatus === 'completed') return false;
        if (s.tripStatus === 'draft') return false;
        const lifecycle = this.computeTripLifecycleState(s, nowMs);
        return lifecycle === 'in_progress' || s.status === 'departed' || s.tripStatus === 'in_progress';
      })
      .map((s) => {
        const op = this.operators.find((o) => o.id === s.operatorId);
        const linkedBus = s.busId ? this.buses.find((b) => b.id === s.busId) : undefined;
        const tel = this.getBusTelemetry(s.id);
        const tripBookings = this.bookings.filter(
          (b) =>
            (b.outbound.scheduleId === s.id || b.returnLeg?.scheduleId === s.id) &&
            b.status !== 'CANCELLED' &&
            b.status !== 'REJECTED'
        );
        const totalBookedPassengers = tripBookings.reduce((sum, b) => {
          const leg = b.outbound.scheduleId === s.id ? b.outbound : b.returnLeg;
          return sum + (leg?.seats.length ?? 0);
        }, 0);
        const onboardedPassengers = tripBookings.reduce((sum, b) => {
          const leg = b.outbound.scheduleId === s.id ? b.outbound : b.returnLeg;
          return (
            sum +
            (leg?.seatQrTickets?.filter((t) => t.checkedIn).length ??
              (leg?.checkedIn ? leg.seats.length : 0))
          );
        }, 0);
        const hasFreshLiveGps =
          tel.gpsSource === 'live_device' &&
          Boolean(tel.lastRealGpsAtMs && nowMs - tel.lastRealGpsAtMs < 5 * 60_000);

        return {
          tripId: s.id,
          scheduleId: s.id,
          operatorId: s.operatorId,
          operatorName: op?.name || 'SafarGo Operator',
          operatorCode: op?.code || '',
          busNumber: s.busNumber,
          busName: s.busName,
          busClass: s.busClass,
          driverName: s.assignedDriverName || linkedBus?.driverName || 'Assigned Captain',
          driverPhone: s.assignedDriverPhone || linkedBus?.driverPhone || op?.phone || '',
          origin: s.origin,
          destination: s.destination,
          scheduledDeparture: s.departureTime,
          scheduledArrival: tel.arrivalTime || s.arrivalTime,
          actualStartedAt: s.actualStartedAt,
          lifecycleState: 'in_progress' as const,
          onboardedPassengers,
          totalBookedPassengers,
          totalSeats: s.totalSeats,
          gpsStatus: hasFreshLiveGps ? ('LIVE' as const) : ('LOCATION UNAVAILABLE' as const),
          gpsSource: tel.gpsSource,
          lat: hasFreshLiveGps ? tel.lat : null,
          lng: hasFreshLiveGps ? tel.lng : null,
          speedKmh: hasFreshLiveGps ? tel.speedKmh : 0,
          lastGpsAt: tel.lastRealGpsAtMs ? new Date(tel.lastRealGpsAtMs).toISOString() : null,
          etaMinutes: tel.etaMinutes,
          etaIso: tel.etaIso,
          progressPct: tel.progressPct,
          distanceCoveredKm: tel.distanceCoveredKm,
          totalDistanceKm: tel.totalDistanceKm,
          earlyDeparture: Boolean(s.earlyDeparture),
          earlyDepartureMinutes: s.earlyDepartureMinutes ?? 0,
          earlyDepartureReason: s.earlyDepartureReason || '',
          earlyDepartureBy: s.earlyDepartureBy || '',
          waypoints: tel.waypoints,
        };
      });
  }
}

export const store = new SafarGoStore({ enablePersistence: true });
