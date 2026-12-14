import { toFriendlyErrorMessage, type ErrorContextType } from './utils/errors';

function resolveApiBase(): string {
  const rawEnv = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
  if (rawEnv) {
    return rawEnv.endsWith('/api') ? rawEnv : `${rawEnv}/api`;
  }
  if (import.meta.env.DEV) {
    return 'http://localhost:4000/api';
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/api`;
  }
  return '/api';
}

function resolveWsUrl(apiBase: string): string {
  const rawWs = (import.meta.env.VITE_WS_URL || '').trim();
  if (rawWs) return rawWs;
  if (apiBase.startsWith('http://') || apiBase.startsWith('https://')) {
    return apiBase.replace(/^http/, 'ws').replace(/\/api$/, '/ws/tracking');
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin.replace(/^http/, 'ws')}/ws/tracking`;
  }
  return '/ws/tracking';
}

export const API_BASE = resolveApiBase();
export const WS_URL = resolveWsUrl(API_BASE);

const OP_TOKEN_KEY = 'safargo_operator_token';
const OP_REMEMBER_EMAIL_KEY = 'safargo_operator_remember_email';
const ADMIN_TOKEN_KEY = 'safargo_admin_token';
const AGENT_TOKEN_KEY = 'safargo_agent_token';
const CUSTOMER_TOKEN_KEY = 'safargo_web_customer_token';

export function getCustomerToken(): string | null {
  return localStorage.getItem(CUSTOMER_TOKEN_KEY);
}

export function setCustomerToken(token: string | null): void {
  if (token) localStorage.setItem(CUSTOMER_TOKEN_KEY, token);
  else localStorage.removeItem(CUSTOMER_TOKEN_KEY);
}

export function getAgentToken(): string | null {
  return localStorage.getItem(AGENT_TOKEN_KEY);
}

export function setAgentToken(token: string | null): void {
  if (token) localStorage.setItem(AGENT_TOKEN_KEY, token);
  else localStorage.removeItem(AGENT_TOKEN_KEY);
}

export function getOperatorToken(): string | null {
  return localStorage.getItem(OP_TOKEN_KEY) || sessionStorage.getItem(OP_TOKEN_KEY);
}

export function setOperatorToken(token: string | null, rememberMe = true): void {
  localStorage.removeItem(OP_TOKEN_KEY);
  sessionStorage.removeItem(OP_TOKEN_KEY);
  if (token) {
    if (rememberMe) localStorage.setItem(OP_TOKEN_KEY, token);
    else sessionStorage.setItem(OP_TOKEN_KEY, token);
  }
}

export function getRememberedOperatorEmail(): string {
  return localStorage.getItem(OP_REMEMBER_EMAIL_KEY) || '';
}

export function setRememberedOperatorEmail(email: string | null): void {
  if (email && email.trim()) localStorage.setItem(OP_REMEMBER_EMAIL_KEY, email.trim());
  else localStorage.removeItem(OP_REMEMBER_EMAIL_KEY);
}

export function getAdminToken(): string | null {
  return localStorage.getItem(ADMIN_TOKEN_KEY);
}

export function setAdminToken(token: string | null): void {
  if (token) localStorage.setItem(ADMIN_TOKEN_KEY, token);
  else localStorage.removeItem(ADMIN_TOKEN_KEY);
}

async function req<T>(
  path: string,
  options?: RequestInit & { token?: string | null; errorContext?: ErrorContextType }
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) ?? {}),
  };
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const inferContext = (): ErrorContextType =>
    options?.errorContext ||
    (path.includes('/payments')
      ? 'payment'
      : path.includes('/bookings')
        ? 'booking'
        : path.includes('/tracking')
          ? 'gps'
          : path.includes('/auth')
            ? 'auth'
            : 'general');

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
    });
    const raw = await res.text();
    let data: any = {};
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = {};
      }
    }
    if (!res.ok) {
      const err = new Error(
        toFriendlyErrorMessage(data?.error || '', inferContext(), res.status, data?.code)
      ) as Error & {
        status?: number;
        code?: string;
      };
      err.status = res.status;
      err.code = data?.code;
      throw err;
    }
    return data as T;
  } catch (err: any) {
    if (err?.status !== undefined) throw err;
    throw new Error(toFriendlyErrorMessage(err, inferContext()));
  }
}

export interface GeoPoint {
  lat: number;
  lng: number;
  label?: string;
}

export interface LiveBusTelemetry {
  scheduleId: string;
  busNumber: string;
  operatorId: string;
  operatorName: string;
  origin: string;
  destination: string;
  lat: number;
  lng: number;
  headingDeg: number;
  speedKmh: number;
  accuracyMeters?: number;
  gpsSource: 'live_device' | 'simulated' | 'unavailable';
  lastRealGpsAtMs?: number | null;
  driverName?: string;
  driverPhone?: string;
  seq?: number;
  totalMovedMeters?: number;
  recentTrail?: GeoPoint[];
  progressPct: number;
  distanceCoveredKm: number;
  totalDistanceKm: number;
  etaMinutes: number;
  etaIso: string;
  nextStop: string;
  nextStopEtaMinutes: number;
  status: 'on_time' | 'boarding' | 'arriving_soon';
  departureTime?: string;
  arrivalTime?: string;
  durationMinutes?: number;
  lifecycleState?: string;
  actualStartedAt?: string;
  actualCompletedAt?: string;
  earlyDeparture?: boolean;
  earlyDepartureMinutes?: number;
  earlyDepartureReason?: string;
  waypoints: GeoPoint[];
  updatedAtMs: number;
}

export type BusCellType =
  | 'seat'
  | 'sleeper_single'
  | 'sleeper_double'
  | 'semi_sleeper'
  | 'driver'
  | 'door'
  | 'emergency_exit'
  | 'aisle'
  | 'space';

export type SeatType =
  | 'standard'
  | 'window'
  | 'aisle'
  | 'recliner'
  | 'sleeper'
  | 'upper_berth'
  | 'lower_berth';

export interface BusSeatCell {
  id: string;
  deck: 'lower' | 'upper';
  row: number;
  col: number;
  rowSpan?: number;
  colSpan?: number;
  cellType: BusCellType;
  seatNumber?: string;
  seatType?: SeatType;
  defaultPrice?: number;
  defaultMultiplier?: number;
  isWindow?: boolean;
}

export interface RegisteredBus {
  id: string;
  operatorId: string;
  busName: string;
  registrationNumber: string;
  category: 'AC Sleeper' | 'Executive Coach' | 'Luxury Express' | 'Semi-Sleeper' | 'Standard AC';
  acType: 'AC' | 'Non-AC';
  coachType: 'Seater' | 'Sleeper' | 'Semi-Sleeper' | 'Seater+Sleeper';
  layoutPreset: string;
  hasUpperDeck: boolean;
  rows: number;
  cols: number;
  upperRows?: number;
  upperCols?: number;
  totalSeats: number;
  amenities: string[];
  images: string[];
  seats: BusSeatCell[];
  createdAt: string;
  updatedAt: string;
}

export interface SeatTemplate {
  id: string;
  operatorId: string;
  name: string;
  layoutPreset: string;
  hasUpperDeck: boolean;
  rows: number;
  cols: number;
  upperRows?: number;
  upperCols?: number;
  totalSeats: number;
  seats: BusSeatCell[];
  createdAt: string;
}

export interface SeatLayoutItem {
  seatNumber: string;
  row: number;
  col: number;
  deck?: 'lower' | 'upper';
  cellType?: BusCellType;
  rowSpan?: number;
  colSpan?: number;
  type: SeatType;
  priceMultiplier: number;
  price: number;
  status: 'available' | 'reserved' | 'booked';
  blockedByOperator?: boolean;
  passengerName?: string;
  bookingPnr?: string;
  heldBySessionId?: string;
  holdExpiresAt?: string;
  ladiesOnly?: boolean;
}

export interface RouteStop {
  city: string;
  terminal: string;
  timeOffsetMinutes: number;
  lat?: number;
  lng?: number;
  arrivalTime?: string;
  departureTime?: string;
  canBoard?: boolean;
  canDrop?: boolean;
  address?: string;
  landmark?: string;
}

export interface AreaSuggestion {
  name: string;
  area?: string;
  city?: string;
  state?: string;
  country: string;
  lat: number;
  lng: number;
  defaultTerminal: string;
  isCityLevel?: boolean;
}

export interface SmartLocationItem {
  id: string;
  name: string;
  city: string;
  state: string;
  country: string;
  address: string;
  landmark: string;
  lat: number;
  lng: number;
  category: string;
  stationType: string;
  isPopular: boolean;
  active: boolean;
  aliases: string[];
  boardingEligible: boolean;
  droppingEligible: boolean;
  usageCount?: number;
}

export const webApi = {
  searchCities: (q: string, mode: 'city' | 'area' = 'city', country?: string) =>
    req<{ cities: AreaSuggestion[] }>(
      `/cities?q=${encodeURIComponent(q)}&mode=${mode}${country ? `&country=${encodeURIComponent(country)}` : ''}`
    ),

  getLocationSuggestions: (params: {
    q?: string;
    city?: string;
    role?: 'pickup' | 'dropping' | 'all';
    country?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.q !== undefined) qs.append('q', params.q);
    if (params.city) qs.append('city', params.city);
    if (params.role) qs.append('role', params.role);
    if (params.country) qs.append('country', params.country);
    return req<{
      query: string;
      matchedCity: string | null;
      cityOption: { name: string; city: string; state: string; country: string; isCityLevel: true } | null;
      matchingCities: { name: string; city: string; state: string; country: string; isCityLevel: true }[];
      popularLocations: SmartLocationItem[];
      otherLocations: SmartLocationItem[];
    }>(`/locations/suggestions?${qs.toString()}`);
  },

  getCorridorSuggestions: (origin: string, destination: string) =>
    req<{
      originCity: string;
      destinationCity: string;
      suggestedPickups: SmartLocationItem[];
      suggestedIntermediateStops: SmartLocationItem[];
      suggestedDroppings: SmartLocationItem[];
    }>(
      `/locations/corridor-suggestions?origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`
    ),

  estimateRoute: (params: {
    origin: string;
    destination: string;
    originLat?: number;
    originLng?: number;
    destLat?: number;
    destLng?: number;
  }) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') query.append(k, String(v));
    });
    return req<{
      estimate: {
        origin: string;
        destination: string;
        originTerminal: string;
        destinationTerminal: string;
        originLat?: number;
        originLng?: number;
        destLat?: number;
        destLng?: number;
        distanceKm: number;
        estimatedMinutes: number;
        suggestedPrice: number;
      };
    }>(`/routes/estimate?${query.toString()}`);
  },

  getTracking: () => req<{ buses: LiveBusTelemetry[] }>('/tracking'),

  // Operator Auth & Isolated Workspace APIs
  registerOperator: (body: any) =>
    req<{ token: string; operator: any }>('/operator/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  loginOperator: (
    identifier: string,
    password: string,
    requireSmsOtp = true,
    otpChannel: 'sms' | 'email' = 'email'
  ) =>
    req<
      | {
          verificationRequired: true;
          channel?: 'sms' | 'email';
          role: 'operator';
          purpose: 'operator_login_otp';
          target: string;
          maskedTarget: string;
          expiresInSeconds: number;
          resendAfterSeconds: number;
        }
      | {
          verificationRequired?: false;
          token: string;
          operator: any;
          schedules: any[];
          buses: LiveBusTelemetry[];
        }
    >('/operator/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier,
        password,
        requireApproved: false,
        requireSmsOtp,
        otpChannel,
      }),
    }),

  logoutSession: (token: string | null) =>
    req<{ ok: boolean }>('/auth/logout', {
      method: 'POST',
      token,
    }),

  forgotOperatorPassword: (identifier: string) =>
    req<{
      ok: boolean;
      target: string;
      maskedTarget: string;
      channel: 'sms' | 'email';
      expiresInSeconds: number;
      resendAfterSeconds: number;
    }>('/auth/password/forgot', {
      method: 'POST',
      body: JSON.stringify({ identifier, rolePreference: 'operator' }),
    }),

  verifyPasswordResetOtp: (target: string, code: string) =>
    req<{ verified: boolean; resetToken: string; target: string }>('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ target, purpose: 'reset_password', code }),
    }),

  resetOperatorPassword: (target: string, resetToken: string, newPassword: string) =>
    req<{ ok: boolean; role: string }>('/auth/password/reset', {
      method: 'POST',
      body: JSON.stringify({ target, resetToken, newPassword }),
    }),

  sendSmsOtp: (
    target: string,
    purpose:
      | 'operator_signup'
      | 'operator_login_otp'
      | 'register_mobile'
      | 'login_otp'
      | 'reset_password',
    countryCode = 'IN',
    channel: 'sms' | 'email' = 'sms'
  ) =>
    req<{
      ok: boolean;
      target: string;
      maskedTarget: string;
      channel: 'sms' | 'email';
      expiresInSeconds: number;
      resendAfterSeconds: number;
    }>('/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({
        target,
        channel,
        purpose,
        countryCode: channel === 'sms' ? countryCode : undefined,
      }),
    }),

  verifySmsOtp: (
    target: string,
    purpose:
      | 'operator_signup'
      | 'operator_login_otp'
      | 'register_mobile'
      | 'login_otp'
      | 'reset_password',
    code: string,
    countryCode = 'IN'
  ) =>
    req<{
      verified: boolean;
      verificationProofToken?: string;
      token?: string;
      operator?: any;
      phone?: string;
    }>('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ target, purpose, code, countryCode }),
    }),

  getOperatorMe: () =>
    req<{
      operator: any;
      routes: any[];
      registeredBuses: RegisteredBus[];
      seatTemplates: SeatTemplate[];
      schedules: any[];
      bookings: any[];
      settlement: any;
      buses: LiveBusTelemetry[];
      reviews?: any[];
      alerts?: any[];
      liabilities?: any[];
      unrespondedAttentionCount?: number;
      financialOverview?: any;
      paymentHistory?: any[];
      tripHistory?: { counts: any; trips: any[] };
    }>('/operator/me', { token: getOperatorToken() }),

  getOperatorFinancialSummary: () =>
    req<any>('/operator/financials/summary', { token: getOperatorToken() }),

  getOperatorPaymentHistory: (filters?: {
    from?: string;
    to?: string;
    scheduleId?: string;
    status?: string;
  }) => {
    const qs = new URLSearchParams();
    if (filters?.from) qs.set('from', filters.from);
    if (filters?.to) qs.set('to', filters.to);
    if (filters?.scheduleId) qs.set('scheduleId', filters.scheduleId);
    if (filters?.status) qs.set('status', filters.status);
    const qStr = qs.toString();
    return req<{ payments: any[] }>(
      `/operator/financials/payments${qStr ? `?${qStr}` : ''}`,
      { token: getOperatorToken() }
    );
  },

  downloadOperatorStatement: async (
    format: 'csv' | 'pdf',
    filters?: { from?: string; to?: string; scheduleId?: string; status?: string }
  ) => {
    const qs = new URLSearchParams();
    if (filters?.from) qs.set('from', filters.from);
    if (filters?.to) qs.set('to', filters.to);
    if (filters?.scheduleId) qs.set('scheduleId', filters.scheduleId);
    if (filters?.status) qs.set('status', filters.status);
    const qStr = qs.toString();
    const res = await fetch(
      `${API_BASE}/operator/financials/statement.${format}${qStr ? `?${qStr}` : ''}`,
      {
        headers: {
          Authorization: `Bearer ${getOperatorToken() || ''}`,
        },
      }
    );
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Failed to download ${format.toUpperCase()} statement`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SafarGo-Payment-Statement-${new Date().toISOString().slice(0, 10)}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  getOperatorTripHistory: (status?: string) =>
    req<{ counts: any; trips: any[] }>(
      `/operator/trips/history${status ? `?status=${encodeURIComponent(status)}` : ''}`,
      { token: getOperatorToken() }
    ),

  getOperatorTripDetail: (scheduleId: string) =>
    req<any>(`/operator/trips/${encodeURIComponent(scheduleId)}/history-detail`, {
      token: getOperatorToken(),
    }),

  updateOperatorProfile: (body: { currency?: string }) =>
    req<{ operator: any; syncVersion: number }>('/operator/profile', {
      method: 'PATCH',
      token: getOperatorToken(),
      body: JSON.stringify(body),
    }),

  getRegisteredBuses: () =>
    req<{ buses: RegisteredBus[]; seatTemplates: SeatTemplate[] }>('/operator/buses', {
      token: getOperatorToken(),
    }),

  registerBus: (body: Partial<RegisteredBus>) =>
    req<{ bus: RegisteredBus; syncVersion: number }>('/operator/buses', {
      method: 'POST',
      token: getOperatorToken(),
      body: JSON.stringify(body),
    }),

  updateBus: (busId: string, body: Partial<RegisteredBus>) =>
    req<{ bus: RegisteredBus; syncVersion: number }>(`/operator/buses/${busId}`, {
      method: 'PATCH',
      token: getOperatorToken(),
      body: JSON.stringify(body),
    }),

  deleteBus: (busId: string) =>
    req<{ ok: boolean }>(`/operator/buses/${busId}`, {
      method: 'DELETE',
      token: getOperatorToken(),
    }),

  saveSeatTemplate: (body: Omit<SeatTemplate, 'id' | 'operatorId' | 'createdAt'>) =>
    req<{ template: SeatTemplate; syncVersion: number }>('/operator/seat-templates', {
      method: 'POST',
      token: getOperatorToken(),
      body: JSON.stringify(body),
    }),

  deleteSeatTemplate: (templateId: string) =>
    req<{ ok: boolean }>(`/operator/seat-templates/${templateId}`, {
      method: 'DELETE',
      token: getOperatorToken(),
    }),

  addRoute: (body: any) =>
    req<{ route: any; schedule?: any; schedulesCreated?: number }>('/operator/routes', {
      method: 'POST',
      token: getOperatorToken(),
      body: JSON.stringify(body),
    }),

  addSchedule: (body: any) =>
    req<{
      schedule: any;
      schedules?: any[];
      schedulesCreated?: number;
    }>('/operator/schedules', {
      method: 'POST',
      token: getOperatorToken(),
      body: JSON.stringify(body),
    }),

  updateSchedule: (scheduleId: string, body: any) =>
    req<{ schedule: any; syncVersion: number }>(`/operator/schedules/${scheduleId}`, {
      method: 'PATCH',
      token: getOperatorToken(),
      body: JSON.stringify(body),
    }),

  startOperatorTrip: (scheduleId: string, earlyDepartureReason?: string) =>
    req<{ schedule: any; syncVersion: number }>(`/operator/schedules/${scheduleId}/start-live`, {
      method: 'POST',
      token: getOperatorToken(),
      body: JSON.stringify(earlyDepartureReason ? { earlyDepartureReason } : {}),
    }),

  getOperatorLiveTrips: () =>
    req<{ liveTrips: any[]; serverTime: string }>('/operator/live-trips', {
      token: getOperatorToken(),
    }),

  getAdminLiveTrips: () =>
    req<{ liveTrips: any[]; serverTime: string }>('/admin/live-trips', {
      token: getAdminToken(),
    }),

  completeOperatorTrip: (scheduleId: string) =>
    req<{ schedule: any; updatedBookings: number; syncVersion: number }>(
      `/operator/schedules/${scheduleId}/complete`,
      {
        method: 'POST',
        token: getOperatorToken(),
      }
    ),

  getScheduleSeatMap: (scheduleId: string) =>
    req<{
      schedule: any;
      seats: SeatLayoutItem[];
      availableSeats: number;
      passengerBookedSeats: string[];
      blockedSeats: string[];
    }>(`/operator/schedules/${scheduleId}/seat-map`, {
      token: getOperatorToken(),
    }),

  updateScheduleSeatPrices: (
    scheduleId: string,
    seatPricing: Record<string, number>,
    weekendSurchargePct?: number
  ) =>
    req<{ schedule: any; seats: SeatLayoutItem[]; syncVersion: number }>(
      `/operator/schedules/${scheduleId}/seat-pricing`,
      {
        method: 'PATCH',
        token: getOperatorToken(),
        body: JSON.stringify({ seatPricing, weekendSurchargePct }),
      }
    ),

  updatePrice: (scheduleId: string, price: number) =>
    req<{ schedule: any }>(`/operator/schedules/${scheduleId}/price`, {
      method: 'PATCH',
      token: getOperatorToken(),
      body: JSON.stringify({ price }),
    }),

  updateSeats: (scheduleId: string, blockedSeats: string[]) =>
    req<{ schedule: any; availableSeats: number; bookedSeats: string[] }>(
      `/operator/schedules/${scheduleId}/seats`,
      {
        method: 'PATCH',
        token: getOperatorToken(),
        body: JSON.stringify({ blockedSeats }),
      }
    ),

  getManifest: (scheduleId: string) =>
    req<{
      schedule: any;
      availableSeats: number;
      bookedSeats: string[];
      passengers: any[];
    }>(`/operator/schedules/${scheduleId}/manifest`, {
      token: getOperatorToken(),
    }),

  decideBooking: (bookingId: string, decision: 'confirm' | 'reject') =>
    req<{ booking: any }>(`/operator/bookings/${bookingId}/decision`, {
      method: 'POST',
      token: getOperatorToken(),
      body: JSON.stringify({ decision }),
    }),

  cancelBookingOperator: (bookingId: string, reason?: string) =>
    req<{ booking: any }>(`/operator/bookings/${bookingId}/cancel`, {
      method: 'POST',
      token: getOperatorToken(),
      body: JSON.stringify({ reason }),
    }),

  verifyOperatorQr: (
    qrPayload: string,
    opts?: {
      expectedScheduleId?: string;
      staffName?: string;
      enforceJourneyDate?: boolean;
      preview?: boolean;
      checkInLocation?: string;
    }
  ) =>
    req<{
      valid: boolean;
      preview?: boolean;
      checkInStatus?: 'ONBOARDED';
      pnr: string;
      bookingId?: string;
      ticketId?: string;
      seat?: string;
      passengerName: string;
      passengerAge?: string;
      passengerGender?: string;
      passengerEmail?: string;
      passengerPhone?: string;
      busNumber?: string;
      boardingPoint?: string;
      droppingPoint?: string;
      departureTime?: string;
      seats: string[];
      seatPassengers?: {
        seat: string;
        name: string;
        age?: string;
        gender?: string;
        email?: string;
        phone?: string;
      }[];
      boardedSeatsCount?: number;
      totalSeatsCount?: number;
      operatorName: string;
      route: string;
      checkedInAt: string;
      checkInLocation?: string;
      emailNotificationSent?: boolean;
      emailProvider?: string;
      emailError?: string;
      onboardingMessage?: string;
    }>('/operator/verify-qr', {
      method: 'POST',
      token: getOperatorToken(),
      body: JSON.stringify({ qrPayload, ...opts }),
    }),

  resendOnboardingEmail: (ticketId: string) =>
    req<{
      sent: boolean;
      provider: string;
      passengerEmail: string;
      subject: string;
      syncVersion: number;
    }>(`/operator/tickets/${encodeURIComponent(ticketId)}/resend-onboarding-email`, {
      method: 'POST',
      token: getOperatorToken(),
    }),

  verifyOperatorQrBatch: (
    scans: { qrPayload: string; expectedScheduleId?: string; staffName?: string }[]
  ) =>
    req<{ results: any[]; syncVersion: number }>('/operator/verify-qr/batch', {
      method: 'POST',
      token: getOperatorToken(),
      body: JSON.stringify({ scans }),
    }),

  cancelScheduleOperator: (scheduleId: string, reason: string) =>
    req<{
      schedule: any;
      cancelledBookingsCount: number;
      totalRefundedToCustomers: number;
      penaltyFree24h: boolean;
      operatorLiable: boolean;
      penaltyAmount: number;
      alternatives: any[];
    }>(`/operator/schedules/${scheduleId}/cancel`, {
      method: 'POST',
      token: getOperatorToken(),
      body: JSON.stringify({ reason }),
    }),

  respondOperatorReview: (reviewId: string, response: string) =>
    req<{ review: any }>(`/operator/reviews/${reviewId}/respond`, {
      method: 'POST',
      token: getOperatorToken(),
      body: JSON.stringify({ response }),
    }),

  markOperatorAlertRead: (alertId: string) =>
    req<{ ok: boolean }>(`/operator/alerts/${alertId}/read`, {
      method: 'POST',
      token: getOperatorToken(),
    }),

  // Admin Auth & Governance APIs
  loginAdmin: (email: string, password: string) =>
    req<{ token: string; admin: { email: string } }>('/admin/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  getAdminOperators: () =>
    req<{ operators: any[] }>('/admin/operators', { token: getAdminToken() }),

  setOperatorStatus: (
    id: string,
    accountStatus: 'active' | 'pending' | 'suspended' | 'rejected',
    reason?: string
  ) =>
    req<{ operator: any }>(`/admin/operators/${id}`, {
      method: 'PATCH',
      token: getAdminToken(),
      body: JSON.stringify({ accountStatus, reason }),
    }),

  getAdminPassengers: () =>
    req<{ passengers: any[] }>('/admin/passengers', { token: getAdminToken() }),

  getAdminBookings: () =>
    req<{ bookings: any[] }>('/admin/bookings', { token: getAdminToken() }),

  getReconciliation: () =>
    req<{ records: any[] }>('/admin/reconciliation', { token: getAdminToken() }),

  getRefunds: () =>
    req<{ refunds: any[]; pendingCount?: number }>('/admin/refunds', { token: getAdminToken() }),

  decideAdminRefund: (
    bookingId: string,
    decision: 'approve' | 'reject' | 'reopen',
    reason?: string,
    simulateFailure?: boolean
  ) =>
    req<{ booking: any; syncVersion: number }>(
      `/admin/refunds/${encodeURIComponent(bookingId)}/decision`,
      {
        method: 'POST',
        token: getAdminToken(),
        body: JSON.stringify({ decision, reason, simulateFailure }),
      }
    ),

  retryAdminRefund: (bookingId: string, reason?: string) =>
    req<{ booking: any; syncVersion: number }>(
      `/admin/refunds/${encodeURIComponent(bookingId)}/retry`,
      {
        method: 'POST',
        token: getAdminToken(),
        body: JSON.stringify({ reason }),
      }
    ),

  getCommissions: () =>
    req<{ commissionRatePct: number; settlements: any[] }>('/admin/commissions', {
      token: getAdminToken(),
    }),

  setCommissionRate: (commissionRatePct: number) =>
    req<{ commissionRatePct: number; settlements: any[] }>(
      '/admin/commissions/rate',
      {
        method: 'PATCH',
        token: getAdminToken(),
        body: JSON.stringify({ commissionRatePct }),
      }
    ),

  getComplaints: () =>
    req<{ complaints: any[] }>('/admin/complaints', { token: getAdminToken() }),

  replyComplaint: (id: string, replyText: string, status = 'resolved') =>
    req<{ ticket: any }>(`/admin/complaints/${id}/reply`, {
      method: 'POST',
      token: getAdminToken(),
      body: JSON.stringify({ replyText, status }),
    }),

  getPromos: () =>
    req<{ promos: any[] }>('/admin/promos', { token: getAdminToken() }),

  createPromo: (body: any) =>
    req<{ promo: any }>('/admin/promos', {
      method: 'POST',
      token: getAdminToken(),
      body: JSON.stringify(body),
    }),

  togglePromo: (code: string) =>
    req<{ promo: any }>(`/admin/promos/${code}/toggle`, {
      method: 'PATCH',
      token: getAdminToken(),
    }),

  getRevenueReport: () =>
    req<{ report: any }>('/admin/revenue', { token: getAdminToken() }),

  getAdminAgents: () =>
    req<{ agents: any[] }>('/admin/agents', { token: getAdminToken() }),

  setAgentStatus: (id: string, accountStatus: 'active' | 'pending' | 'suspended') =>
    req<{ agent: any }>(`/admin/agents/${id}`, {
      method: 'PATCH',
      token: getAdminToken(),
      body: JSON.stringify({ accountStatus }),
    }),

  getAdminReviews: () =>
    req<{ reviews: any[] }>('/admin/reviews', { token: getAdminToken() }),

  escalateAdminReview: (reviewId: string, note?: string) =>
    req<{
      review: any;
      emailNotification?: { sent: boolean; provider: string; to?: string; error?: string };
      syncVersion: number;
    }>(`/admin/reviews/${reviewId}/escalate`, {
      method: 'POST',
      token: getAdminToken(),
      body: JSON.stringify({ note }),
    }),

  getAdminLiabilities: () =>
    req<{ liabilities: any[] }>('/admin/liabilities', { token: getAdminToken() }),

  broadcastPushCampaign: (body: {
    category: 'anniversary' | 'event' | 'promo';
    title: string;
    body: string;
    userIds?: string[];
  }) =>
    req<{ sentCount: number }>('/admin/notifications/broadcast', {
      method: 'POST',
      token: getAdminToken(),
      body: JSON.stringify(body),
    }),

  // Travel Agent / Agency Dashboard APIs
  registerAgent: (body: {
    agencyName: string;
    agencyCode: string;
    contactName: string;
    email: string;
    phone: string;
    licenseNumber: string;
    password: string;
  }) =>
    req<{ token: string; agent: any }>('/agent/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  loginAgent: (identifier: string, password: string) =>
    req<{ token: string; agent: any }>('/agent/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    }),

  getAgentMe: () =>
    req<{
      agent: any;
      schedules: any[];
      bookings: any[];
      minAdvanceHoursRequired: number;
    }>('/agent/me', { token: getAgentToken() }),

  getAgentScheduleSeats: (scheduleId: string) =>
    req<{
      schedule: any;
      operator: any;
      availableCount: number;
      hoursToDeparture: number;
      agentEligible3Days: boolean;
      seats: SeatLayoutItem[];
      rows?: number;
      cols?: number;
      hasUpperDeck?: boolean;
    }>(`/agent/schedules/${scheduleId}/seats`, { token: getAgentToken() }),

  createAgentBooking: (body: {
    scheduleId: string;
    seats?: string[];
    bookWholeBus?: boolean;
    packageName?: string;
    passengerPhone?: string;
    boardingPoint?: string;
    droppingPoint?: string;
    seatPassengers?: { seat: string; name: string }[];
    paymentMethod?: string;
  }) =>
    req<{ booking: any; syncVersion: number }>('/agent/bookings', {
      method: 'POST',
      token: getAgentToken(),
      body: JSON.stringify(body),
    }),

  cancelAgentBooking: (bookingId: string, reason?: string) =>
    req<{ booking: any }>(`/agent/bookings/${bookingId}/cancel`, {
      method: 'POST',
      token: getAgentToken(),
      body: JSON.stringify({ reason }),
    }),

  // Enterprise Customer Web Booking APIs
  getPublicMeta: () =>
    req<{ cities: string[]; operators: any[]; promos: any[]; rewards: any[] }>('/meta'),

  searchCustomerSchedules: (params: Record<string, string | number | boolean | undefined>) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== false) query.append(k, String(v));
    });
    return req<{ syncVersion: number; count: number; schedules: any[] }>(
      `/schedules?${query.toString()}`
    );
  },

  getCustomerScheduleSeats: (scheduleId: string, sessionId: string) =>
    req<{
      schedule: any;
      operator: any;
      availableCount: number;
      syncVersion: number;
      rows?: number;
      cols?: number;
      hasUpperDeck?: boolean;
      layoutElements?: any[];
      seats: SeatLayoutItem[];
    }>(`/schedules/${scheduleId}/seats?sessionId=${encodeURIComponent(sessionId)}`),

  createCustomerHold: (body: {
    sessionId: string;
    scheduleId: string;
    outboundSeats: string[];
    returnScheduleId?: string;
    returnSeats?: string[];
  }) =>
    req<{ hold: any; syncVersion: number }>('/holds', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  releaseCustomerHold: (holdId: string) =>
    req<{ hold: any }>(`/holds/${holdId}`, { method: 'DELETE' }),

  registerCustomer: (body: {
    name: string;
    email: string;
    phone: string;
    password: string;
    countryCode?: string;
  }) =>
    req<{ token: string; passenger: any }>('/auth/passenger/register', {
      method: 'POST',
      body: JSON.stringify({ ...body, requireOtp: false }),
    }),

  loginCustomer: (identifier: string, password: string) =>
    req<{ token: string; passenger: any; role?: string }>('/auth/passenger/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password, requireSmsOtp: false }),
    }),

  getCustomerProfile: () =>
    req<{ profile: any }>('/profile', { token: getCustomerToken() }),

  updateCustomerProfile: (body: any) =>
    req<{ profile: any; syncVersion: number }>('/profile', {
      method: 'PUT',
      token: getCustomerToken(),
      body: JSON.stringify(body),
    }),

  validateCoupon: (code: string, subtotal: number) =>
    req<{ valid: boolean; code: string; title: string; description: string; discountAmount: number }>(
      '/coupons/validate',
      {
        method: 'POST',
        token: getCustomerToken(),
        body: JSON.stringify({ code, subtotal }),
      }
    ),

  createPaymentOrder: (body: any) =>
    req<{ order: any; syncVersion: number }>('/payments/orders', {
      method: 'POST',
      token: getCustomerToken(),
      body: JSON.stringify(body),
    }),

  getPaymentOrder: (orderId: string) =>
    req<{ order: any; booking: any | null }>(`/payments/orders/${orderId}`, {
      token: getCustomerToken(),
    }),

  verifyPaymentOrder: (body: {
    orderId: string;
    signature: string;
    outcome?: 'succeeded' | 'failed' | 'pending';
    failureReason?: string;
  }) =>
    req<{
      duplicateCallback: boolean;
      order: any;
      booking: any | null;
      loyalty?: any;
      syncVersion: number;
    }>('/payments/verify', {
      method: 'POST',
      token: getCustomerToken(),
      body: JSON.stringify(body),
    }),

  getCustomerSync: (sessionId: string) =>
    req<{
      syncVersion: number;
      activeHold: any;
      bookings: any[];
      loyalty: any;
      notifications: any[];
      unreadCount: number;
    }>(`/sync?sessionId=${encodeURIComponent(sessionId)}`, { token: getCustomerToken() }),

  getCustomerCancellationPreview: (bookingId: string, preferredDate?: string) =>
    req<any>(
      `/bookings/${bookingId}/cancellation-preview${
        preferredDate ? `?preferredDate=${encodeURIComponent(preferredDate)}` : ''
      }`,
      { token: getCustomerToken() }
    ),

  cancelCustomerBooking: (
    bookingId: string,
    payload: { reason: string; category?: string; preferredDate?: string }
  ) =>
    req<{ booking: any; alternatives: any[]; loyalty: any }>(`/bookings/${bookingId}/cancel`, {
      method: 'POST',
      token: getCustomerToken(),
      body: JSON.stringify(payload),
    }),

  addCustomerReview: (body: {
    operatorId: string;
    bookingId?: string;
    scheduleId?: string;
    passengerName: string;
    rating: number;
    comment?: string;
    categories?: { punctuality?: number; cleanliness?: number; comfort?: number; staff?: number };
  }) =>
    req<{ review: any }>('/reviews', {
      method: 'POST',
      token: getCustomerToken(),
      body: JSON.stringify(body),
    }),

  downloadBookingTicketPdf: async (
    bookingId: string,
    opts?: {
      ticketId?: string;
      seat?: string;
      leg?: 'outbound' | 'return';
      tokenOverride?: string | null;
    }
  ): Promise<Blob> => {
    const tok =
      opts?.tokenOverride ??
      getCustomerToken() ??
      getOperatorToken() ??
      getAgentToken() ??
      getAdminToken();
    const params = new URLSearchParams();
    if (opts?.ticketId) params.set('ticketId', opts.ticketId);
    if (opts?.seat) params.set('seat', opts.seat);
    if (opts?.leg) params.set('leg', opts.leg);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const path = opts?.ticketId
      ? `${API_BASE}/bookings/${encodeURIComponent(bookingId)}/tickets/${encodeURIComponent(opts.ticketId)}/ticket.pdf`
      : `${API_BASE}/bookings/${encodeURIComponent(bookingId)}/ticket.pdf${qs}`;
    const res = await fetch(path, {
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) {
      let msg = '';
      try {
        const j = await res.json();
        if (j?.error) msg = String(j.error);
      } catch {
        // ignore
      }
      throw new Error(toFriendlyErrorMessage(msg, 'pdf', res.status));
    }
    return res.blob();
  },

  recordAbandonedSearch: (body: {
    origin?: string;
    destination: string;
    date?: string;
    searchId?: string;
  }) =>
    req<{ title?: string; body?: string; matchingTrips: any[]; notification: any }>(
      '/notifications/abandoned-search',
      {
        method: 'POST',
        token: getCustomerToken(),
        body: JSON.stringify(body),
      }
    ),

  getCustomerSupportTickets: () =>
    req<{ tickets: any[] }>('/support/tickets', { token: getCustomerToken() }),

  createCustomerSupportTicket: (body: {
    bookingId?: string;
    subject: string;
    category: string;
    message: string;
  }) =>
    req<{ ticket: any }>('/support/tickets', {
      method: 'POST',
      token: getCustomerToken(),
      body: JSON.stringify(body),
    }),

  markCustomerNotificationsRead: () =>
    req<{ ok: boolean }>('/notifications/read-all', {
      method: 'POST',
      token: getCustomerToken(),
    }),

  markCustomerNotificationRead: (notificationId: string) =>
    req<{ ok: boolean; notification: any }>(
      `/notifications/${encodeURIComponent(notificationId)}/read`,
      {
        method: 'POST',
        token: getCustomerToken(),
      }
    ),

  // Admin Catalog & Policy Management
  getAdminCatalog: () =>
    req<{
      buses: any[];
      routes: any[];
      schedules: any[];
      paymentOrders: any[];
      platformConfig?: any;
      ledgerEntries?: any[];
      auditLogs?: any[];
    }>('/admin/catalog', { token: getAdminToken() }),

  updateAdminSchedulePolicy: (scheduleId: string, body: any) =>
    req<{ schedule: any }>(`/admin/schedules/${scheduleId}/policy`, {
      method: 'PATCH',
      token: getAdminToken(),
      body: JSON.stringify(body),
    }),

  updateAdminPassengerStatus: (passengerId: string, accountStatus: 'active' | 'suspended') =>
    req<{ customer: any }>(`/admin/passengers/${passengerId}/status`, {
      method: 'PATCH',
      token: getAdminToken(),
      body: JSON.stringify({ accountStatus }),
    }),

  updateAdminRouteApproval: (
    routeId: string,
    approvalStatus: 'approved' | 'pending' | 'rejected'
  ) =>
    req<{ route: any }>(`/admin/routes/${routeId}/approval`, {
      method: 'PATCH',
      token: getAdminToken(),
      body: JSON.stringify({ approvalStatus }),
    }),

  interveneAdminSchedule: (
    scheduleId: string,
    action: 'cancel' | 'publish' | 'draft',
    reason: string
  ) =>
    req<{ schedule: any }>(`/admin/schedules/${scheduleId}/intervene`, {
      method: 'POST',
      token: getAdminToken(),
      body: JSON.stringify({ action, reason }),
    }),

  getAdminConfig: () => req<{ config: any }>('/admin/config', { token: getAdminToken() }),

  updateAdminConfig: (patch: any) =>
    req<{ config: any }>('/admin/config', {
      method: 'PUT',
      token: getAdminToken(),
      body: JSON.stringify(patch),
    }),

  getAdminLedger: () => req<{ entries: any[] }>('/admin/ledger', { token: getAdminToken() }),

  addAdminLedgerAdjustment: (body: {
    operatorId?: string;
    amount: number;
    description: string;
  }) =>
    req<{ entry: any }>('/admin/ledger', {
      method: 'POST',
      token: getAdminToken(),
      body: JSON.stringify(body),
    }),

  getAdminAuditLogs: () => req<{ logs: any[] }>('/admin/audit-logs', { token: getAdminToken() }),

  getAdminLocations: () =>
    req<{ cities: string[]; locations: SmartLocationItem[] }>('/admin/locations', {
      token: getAdminToken(),
    }),

  createAdminLocation: (body: Partial<SmartLocationItem>) =>
    req<{ location: SmartLocationItem }>('/admin/locations', {
      method: 'POST',
      token: getAdminToken(),
      body: JSON.stringify(body),
    }),

  updateAdminLocation: (id: string, patch: Partial<SmartLocationItem>) =>
    req<{ location: SmartLocationItem }>(`/admin/locations/${id}`, {
      method: 'PATCH',
      token: getAdminToken(),
      body: JSON.stringify(patch),
    }),

  mergeAdminLocations: (sourceId: string, targetId: string) =>
    req<{ location: SmartLocationItem }>('/admin/locations/merge', {
      method: 'POST',
      token: getAdminToken(),
      body: JSON.stringify({ sourceId, targetId }),
    }),

  getAdminFinancialOverview: (filters?: {
    range?: string;
    startDate?: string;
    endDate?: string;
  }) => {
    const qs = new URLSearchParams();
    if (filters?.range) qs.set('range', filters.range);
    if (filters?.startDate) qs.set('startDate', filters.startDate);
    if (filters?.endDate) qs.set('endDate', filters.endDate);
    const qStr = qs.toString();
    return req<any>(`/admin/financials/overview${qStr ? `?${qStr}` : ''}`, {
      token: getAdminToken(),
    });
  },

  getAdminLedgerFiltered: (filters?: {
    range?: string;
    startDate?: string;
    endDate?: string;
    eventType?: string;
    operatorId?: string;
  }) => {
    const qs = new URLSearchParams();
    if (filters?.range) qs.set('range', filters.range);
    if (filters?.startDate) qs.set('startDate', filters.startDate);
    if (filters?.endDate) qs.set('endDate', filters.endDate);
    if (filters?.eventType) qs.set('eventType', filters.eventType);
    if (filters?.operatorId) qs.set('operatorId', filters.operatorId);
    const qStr = qs.toString();
    return req<{ entries: any[] }>(`/admin/financials/ledger${qStr ? `?${qStr}` : ''}`, {
      token: getAdminToken(),
    });
  },

  getAdminSettlements: (operatorId?: string) =>
    req<{ settlements: any[]; operatorBalances: any[] }>(
      `/admin/financials/settlements${operatorId ? `?operatorId=${encodeURIComponent(operatorId)}` : ''}`,
      { token: getAdminToken() }
    ),

  createAdminSettlement: (body: {
    operatorId: string;
    amountPaid?: number;
    paymentMethod?: string;
    transactionReference?: string;
    notes?: string;
    status?: 'paid' | 'pending' | 'failed';
    failureReason?: string;
  }) =>
    req<{ settlement: any; syncVersion: number }>('/admin/financials/settlements', {
      method: 'POST',
      token: getAdminToken(),
      body: JSON.stringify(body),
    }),

  retryAdminSettlement: (
    settlementId: string,
    body?: { transactionReference?: string; notes?: string }
  ) =>
    req<{ settlement: any; syncVersion: number }>(
      `/admin/financials/settlements/${encodeURIComponent(settlementId)}/retry`,
      {
        method: 'POST',
        token: getAdminToken(),
        body: JSON.stringify(body ?? {}),
      }
    ),

  getAdminAccountsDirectory: (filters?: {
    role?: string;
    status?: string;
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (filters?.role) qs.set('role', filters.role);
    if (filters?.status) qs.set('status', filters.status);
    if (filters?.q) qs.set('q', filters.q);
    const qStr = qs.toString();
    return req<{ counts: any; accounts: any[] }>(
      `/admin/accounts${qStr ? `?${qStr}` : ''}`,
      { token: getAdminToken() }
    );
  },

  getAdminAccountDetail: (role: 'customer' | 'operator' | 'agent', id: string) =>
    req<{ role: string; detail: any }>(
      `/admin/accounts/${encodeURIComponent(role)}/${encodeURIComponent(id)}`,
      { token: getAdminToken() }
    ),

  setAdminAccountStatus: (
    role: 'customer' | 'operator' | 'agent',
    id: string,
    action: 'approve' | 'reject' | 'suspend' | 'unsuspend',
    reason?: string
  ) =>
    req<{ account: any; syncVersion: number }>(
      `/admin/accounts/${encodeURIComponent(role)}/${encodeURIComponent(id)}/status`,
      {
        method: 'POST',
        token: getAdminToken(),
        body: JSON.stringify({ action, reason }),
      }
    ),

  addAdminAccountNote: (
    role: 'customer' | 'operator' | 'agent',
    id: string,
    note: string
  ) =>
    req<{ note: any; syncVersion: number }>(
      `/admin/accounts/${encodeURIComponent(role)}/${encodeURIComponent(id)}/notes`,
      {
        method: 'POST',
        token: getAdminToken(),
        body: JSON.stringify({ note }),
      }
    ),
};
