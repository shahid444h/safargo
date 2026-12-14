import Constants from 'expo-constants';
import { NativeModules, Platform } from 'react-native';
import { ErrorContextType, toFriendlyErrorMessage } from '../utils/errors';
import {
  Booking,
  LoyaltyAccount,
  NotificationItem,
  Operator,
  PaymentMethod,
  PromoCampaign,
  Review,
  RewardCatalogItem,
  Schedule,
  SeatHold,
  SeatLayoutItem,
  SupportTicket,
  TimeBucket,
  LiveBusTelemetry,
} from '../types';

function extractHost(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/^https?:\/\//, '').split('/')[0].split(':')[0];
  if (
    !cleaned ||
    cleaned === 'localhost' ||
    cleaned === '127.0.0.1' ||
    cleaned.endsWith('.exp.direct')
  ) {
    return null;
  }
  return cleaned;
}

function normalizeConfiguredApiUrl(raw?: string | null): string | null {
  const clean = (raw || '').trim().replace(/\/+$/, '');
  if (!clean) return null;
  return clean.endsWith('/api') ? clean : `${clean}/api`;
}

function getCandidateUrls(): string[] {
  const configured = normalizeConfiguredApiUrl(
    process.env.EXPO_PUBLIC_API_URL || (Constants.expoConfig?.extra as any)?.apiUrl
  );
  if (configured) {
    return [configured];
  }

  const candidates: string[] = [];
  const scriptUrl: string | undefined = NativeModules.SourceCode?.scriptURL;
  const debuggerHost: string | undefined =
    (Constants as any).expoGoConfig?.debuggerHost ??
    (Constants as any).manifest2?.extra?.expoGo?.debuggerHost;

  const hosts = [
    extractHost(Constants.expoConfig?.hostUri),
    extractHost(debuggerHost),
    extractHost(scriptUrl),
  ];
  for (const h of hosts) {
    if (h) {
      const url = `http://${h}:4000/api`;
      if (!candidates.includes(url)) candidates.push(url);
    }
  }
  if (Platform.OS === 'android') {
    candidates.push('http://10.0.2.2:4000/api');
  }
  candidates.push('http://localhost:4000/api');
  return candidates;
}

let activeApiBase = getCandidateUrls()[0];
let probedOnce = Boolean(
  normalizeConfiguredApiUrl(
    process.env.EXPO_PUBLIC_API_URL || (Constants.expoConfig?.extra as any)?.apiUrl
  )
);

export function getApiBaseUrl(): string {
  return activeApiBase;
}

export function getWsTrackingUrl(): string {
  const explicitWs = (process.env.EXPO_PUBLIC_WS_URL || '').trim();
  if (explicitWs) return explicitWs;
  return activeApiBase.replace(/^http/, 'ws').replace(/\/api$/, '/ws/tracking');
}

export const API_BASE_URL = activeApiBase;
export const WS_TRACKING_URL = getWsTrackingUrl();

export async function ensureReachableApiBase(): Promise<string> {
  if (probedOnce) return activeApiBase;
  const candidates = getCandidateUrls();
  for (const url of candidates) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 1600);
      const res = await fetch(`${url}/health`, { signal: ctrl.signal });
      clearTimeout(t);
      if (res.ok) {
        activeApiBase = url;
        probedOnce = true;
        return url;
      }
    } catch {
      // try next candidate
    }
  }
  return activeApiBase;
}

let currentAuthToken: string | null = null;
export function setApiAuthToken(token: string | null): void {
  currentAuthToken = token;
}

async function request<T>(
  path: string,
  options?: RequestInit & { errorContext?: ErrorContextType }
): Promise<T> {
  await ensureReachableApiBase();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) ?? {}),
  };
  if (currentAuthToken) {
    headers.Authorization = `Bearer ${currentAuthToken}`;
  }
  const ctrl = new AbortController();
  const timeoutId = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const res = await fetch(`${activeApiBase}${path}`, {
      ...options,
      headers,
      signal: options?.signal ?? ctrl.signal,
    });
    const rawText = await res.text();
    let data: any = {};
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = {};
      }
    }
    if (!res.ok) {
      const friendly = toFriendlyErrorMessage(
        data?.error || '',
        options?.errorContext ||
          (path.includes('/payments')
            ? 'payment'
            : path.includes('/bookings')
              ? 'booking'
              : path.includes('/tracking')
                ? 'gps'
                : path.includes('/auth')
                  ? 'auth'
                  : 'general'),
        res.status,
        data?.code
      );
      const err = new Error(friendly) as Error & {
        status?: number;
        code?: string;
        phone?: string;
        email?: string;
      };
      err.status = res.status;
      err.code = data?.code;
      err.phone = data?.phone;
      err.email = data?.email;
      throw err;
    }
    return data as T;
  } catch (err: any) {
    if (err?.status !== undefined) throw err;
    const context: ErrorContextType =
      options?.errorContext ||
      (path.includes('/payments')
        ? 'payment'
        : path.includes('/bookings')
          ? 'booking'
          : path.includes('/tracking')
            ? 'gps'
            : 'general');
    throw new Error(toFriendlyErrorMessage(err, context));
  } finally {
    clearTimeout(timeoutId);
  }
}

export const safargoApi = {
  getMeta: () =>
    request<{
      cities: string[];
      operators: Operator[];
      promos: PromoCampaign[];
      rewards: RewardCatalogItem[];
      cancellationPolicy?: {
        customerFreeCancelHours: number;
        customerLateCancelFeePct: number;
        customerUrgentCancelHours: number;
        customerUrgentCancelFeePct: number;
      };
    }>('/meta'),

  searchSchedules: (params: {
    origin?: string;
    destination?: string;
    pickupPoint?: string;
    dropPoint?: string;
    date?: string;
    minPrice?: number;
    maxPrice?: number;
    minSeats?: number;
    busType?: string;
    stopsCount?: string;
    departureBucket?: TimeBucket;
    arrivalBucket?: TimeBucket;
    operatorId?: string;
    minRating?: number;
    freeCancellation?: boolean;
    liveTrackingOnly?: boolean;
    hasDeals?: boolean;
    sort?: string;
  }) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== false) {
        query.append(k, String(v));
      }
    });
    return request<{ syncVersion: number; count: number; schedules: Schedule[] }>(
      `/schedules?${query.toString()}`
    );
  },

  getSeats: (scheduleId: string, sessionId: string) =>
    request<{
      schedule: Schedule;
      operator: Operator;
      availableCount: number;
      syncVersion: number;
      rows?: number;
      cols?: number;
      hasUpperDeck?: boolean;
      layoutElements?: import('../types').BusInteriorElement[];
      seats: SeatLayoutItem[];
    }>(`/schedules/${scheduleId}/seats?sessionId=${encodeURIComponent(sessionId)}`),

  createHold: (payload: {
    sessionId: string;
    scheduleId: string;
    outboundSeats: string[];
    returnScheduleId?: string;
    returnSeats?: string[];
  }) =>
    request<{ hold: SeatHold; syncVersion: number }>('/holds', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  releaseHold: (holdId: string) =>
    request<{ hold: SeatHold; syncVersion: number }>(`/holds/${holdId}`, {
      method: 'DELETE',
    }),

  createBooking: (payload: {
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
    seatPassengers?: {
      seat: string;
      name: string;
      age?: string;
      gender?: string;
      email?: string;
      phone?: string;
    }[];
    paymentMethod: PaymentMethod;
    promoCode?: string;
    redeemPoints?: number;
  }) =>
    request<{ booking: Booking; loyalty: LoyaltyAccount; syncVersion: number }>(
      '/bookings',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  validateCoupon: (code: string, subtotal: number) =>
    request<{
      valid: boolean;
      code: string;
      title: string;
      description: string;
      discountAmount: number;
    }>('/coupons/validate', {
      method: 'POST',
      body: JSON.stringify({ code, subtotal }),
    }),

  createPaymentOrder: (payload: any) =>
    request<{ order: any; syncVersion: number }>('/payments/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyPaymentOrder: (payload: {
    orderId: string;
    signature: string;
    outcome?: 'succeeded' | 'failed' | 'pending';
    failureReason?: string;
  }) =>
    request<{
      duplicateCallback: boolean;
      order: any;
      booking: Booking | null;
      loyalty?: LoyaltyAccount;
      syncVersion: number;
    }>('/payments/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getBookings: () =>
    request<{ syncVersion: number; bookings: Booking[] }>('/bookings'),

  getCancellationPreview: (bookingId: string, preferredDate?: string) =>
    request<{
      bookingId: string;
      pnr: string;
      totalPaid: number;
      hoursToDeparture: number;
      isPenaltyFree24h: boolean;
      feePercent: number;
      cancellationFee: number;
      refundAmount: number;
      policySummary: string;
      alternatives: Schedule[];
    }>(
      `/bookings/${bookingId}/cancellation-preview${
        preferredDate ? `?preferredDate=${encodeURIComponent(preferredDate)}` : ''
      }`
    ),

  cancelBooking: (
    bookingId: string,
    payload: { reason: string; category?: string; preferredDate?: string }
  ) =>
    request<{
      booking: Booking;
      alternatives: Schedule[];
      loyalty: LoyaltyAccount;
      syncVersion: number;
    }>(`/bookings/${bookingId}/cancel`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getBookingPdfUrl: (
    bookingId: string,
    ticketId?: string,
    seat?: string,
    leg?: 'outbound' | 'return'
  ) => {
    const params = new URLSearchParams();
    params.set('token', currentAuthToken || '');
    if (ticketId) params.set('ticketId', ticketId);
    if (seat) params.set('seat', seat);
    if (leg) params.set('leg', leg);
    return ticketId
      ? `${activeApiBase}/bookings/${encodeURIComponent(bookingId)}/tickets/${encodeURIComponent(
          ticketId
        )}/ticket.pdf?${params.toString()}`
      : `${activeApiBase}/bookings/${encodeURIComponent(bookingId)}/ticket.pdf?${params.toString()}`;
  },

  verifyOperatorQrBatch: (
    scans: { qrPayload: string; expectedScheduleId?: string; staffName?: string }[]
  ) =>
    request<{ results: any[]; syncVersion: number }>('/operator/verify-qr/batch', {
      method: 'POST',
      body: JSON.stringify({ scans }),
    }),

  getOperatorManifest: (scheduleId: string) =>
    request<{
      schedule: Schedule;
      stops: { city: string; terminal: string; timeOffsetMinutes: number }[];
      boardingPoints: string[];
      droppingPoints: string[];
      availableSeats: number;
      totalBookedPassengers: number;
      yetToOnboard: {
        ticketId: string;
        bookingId: string;
        pnr: string;
        seat: string;
        passengerName: string;
        age?: string;
        gender?: string;
        passengerPhone: string;
        boardingPoint: string;
        droppingPoint: string;
        checkedIn: boolean;
      }[];
      onboardedPassengers: {
        ticketId: string;
        bookingId: string;
        pnr: string;
        seat: string;
        passengerName: string;
        age?: string;
        gender?: string;
        passengerEmail?: string;
        passengerPhone: string;
        boardingPoint: string;
        droppingPoint: string;
        checkedIn: boolean;
        checkInStatus?: 'ONBOARDED';
        checkedInAt?: string;
        checkInLocation?: string;
        onboardingEmailSent?: boolean;
        onboardingEmailError?: string;
      }[];
      passengers: any[];
    }>(`/operator/schedules/${encodeURIComponent(scheduleId)}/manifest`),

  startOperatorTrip: (scheduleId: string, options?: { earlyDepartureReason?: string }) =>
    request<{ schedule: Schedule; syncVersion: number }>(
      `/operator/schedules/${encodeURIComponent(scheduleId)}/start-live`,
      {
        method: 'POST',
        body: JSON.stringify(options || {}),
      }
    ),

  getOperatorLiveTrips: () =>
    request<{
      liveTrips: {
        scheduleId: string;
        operatorId: string;
        operatorName: string;
        busNumber: string;
        busName: string;
        driverName?: string;
        driverPhone?: string;
        origin: string;
        destination: string;
        scheduledDeparture: string;
        actualStartedAt?: string;
        earlyDeparture: boolean;
        earlyDepartureMinutes: number;
        earlyDepartureReason?: string;
        onboardedCount: number;
        totalBookedCount: number;
        gpsStatus: 'LIVE' | 'LOCATION_UNAVAILABLE';
        lastRealGpsAtMs?: number | null;
        telemetry: LiveBusTelemetry;
      }[];
      serverTime: string;
    }>('/operator/live-trips'),

  completeOperatorTrip: (scheduleId: string) =>
    request<{ schedule: Schedule; updatedBookings: number; syncVersion: number }>(
      `/operator/schedules/${encodeURIComponent(scheduleId)}/complete`,
      { method: 'POST' }
    ),

  respondOperatorReview: (reviewId: string, response: string) =>
    request<{ review: Review; syncVersion: number }>(
      `/operator/reviews/${encodeURIComponent(reviewId)}/respond`,
      {
        method: 'POST',
        body: JSON.stringify({ response }),
      }
    ),

  verifyOperatorQr: (
    qrPayload: string,
    options?: {
      expectedScheduleId?: string;
      staffName?: string;
      enforceJourneyDate?: boolean;
      preview?: boolean;
      checkInLocation?: string;
    }
  ) =>
    request<{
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
      boardedSeatsCount?: number;
      totalSeatsCount?: number;
      operatorName: string;
      route: string;
      checkedInAt: string;
      checkInLocation?: string;
      emailNotificationSent?: boolean;
      emailError?: string;
      onboardingMessage?: string;
    }>('/operator/verify-qr', {
      method: 'POST',
      body: JSON.stringify({ qrPayload, ...options }),
    }),

  resendOnboardingEmail: (ticketId: string) =>
    request<{
      sent: boolean;
      provider: string;
      passengerEmail: string;
      subject: string;
      syncVersion: number;
    }>(`/operator/tickets/${encodeURIComponent(ticketId)}/resend-onboarding-email`, {
      method: 'POST',
    }),

  recordAbandonedSearch: (payload: {
    origin?: string;
    destination: string;
    date?: string;
    searchId?: string;
  }) =>
    request<{
      title?: string;
      body?: string;
      matchingTrips: Schedule[];
      notification: NotificationItem | null;
    }>('/notifications/abandoned-search', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getLoyalty: () =>
    request<{
      loyalty: LoyaltyAccount;
      rewards: RewardCatalogItem[];
      promos: PromoCampaign[];
    }>('/loyalty'),

  claimReward: (rewardId: string) =>
    request<{ reward: RewardCatalogItem; loyalty: LoyaltyAccount }>(
      '/loyalty/claim',
      {
        method: 'POST',
        body: JSON.stringify({ rewardId }),
      }
    ),

  getReviews: (operatorId?: string) =>
    request<{ reviews: Review[]; operators: Operator[] }>(
      operatorId ? `/reviews?operatorId=${operatorId}` : '/reviews'
    ),

  addReview: (payload: {
    operatorId: string;
    bookingId?: string;
    scheduleId?: string;
    passengerName: string;
    rating: number;
    comment?: string;
  }) =>
    request<{ review: Review; operators: Operator[]; syncVersion: number }>(
      '/reviews',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  getNotifications: () =>
    request<{ notifications: NotificationItem[]; unreadCount: number }>(
      '/notifications'
    ),

  markNotificationsRead: () =>
    request<{ ok: boolean }>('/notifications/read-all', { method: 'POST' }),

  markNotificationRead: (notificationId: string) =>
    request<{ ok: boolean; notification: NotificationItem }>(
      `/notifications/${encodeURIComponent(notificationId)}/read`,
      { method: 'POST' }
    ),

  getTickets: () => request<{ tickets: SupportTicket[] }>('/support/tickets'),

  createTicket: (payload: {
    bookingId?: string;
    subject: string;
    category: SupportTicket['category'];
    message: string;
  }) =>
    request<{ ticket: SupportTicket; syncVersion: number }>('/support/tickets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  syncState: (sessionId: string) =>
    request<{
      syncVersion: number;
      activeHold: SeatHold | null;
      bookings: Booking[];
      loyalty: LoyaltyAccount;
      notifications: NotificationItem[];
      unreadCount: number;
    }>(`/sync?sessionId=${encodeURIComponent(sessionId)}`),

  getLiveBuses: () =>
    request<{ buses: LiveBusTelemetry[]; serverTimeMs: number }>('/tracking'),

  getLiveBus: (scheduleId: string) =>
    request<{ telemetry: LiveBusTelemetry; serverTimeMs: number }>(`/tracking/${scheduleId}`),

  pushDriverGps: (
    scheduleId: string,
    payload: {
      lat: number;
      lng: number;
      speedKmh: number;
      headingDeg?: number;
      accuracyMeters?: number;
    }
  ) =>
    request<{ telemetry: LiveBusTelemetry }>(`/tracking/${scheduleId}/gps`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  stopDriverGps: (scheduleId: string) =>
    request<{ telemetry: LiveBusTelemetry }>(`/tracking/${scheduleId}/gps`, {
      method: 'DELETE',
    }),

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
    return request<{
      query: string;
      matchedCity: string | null;
      cityOption: { name: string; city: string; state: string; country: string; isCityLevel: true } | null;
      matchingCities: { name: string; city: string; state: string; country: string; isCityLevel: true }[];
      popularLocations: any[];
      otherLocations: any[];
    }>(`/locations/suggestions?${qs.toString()}`);
  },

  getCorridorSuggestions: (origin: string, destination: string) =>
    request<{
      originCity: string;
      destinationCity: string;
      suggestedPickups: any[];
      suggestedIntermediateStops: any[];
      suggestedDroppings: any[];
    }>(
      `/locations/corridor-suggestions?origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`
    ),

  searchCities: (q: string, mode: 'city' | 'area' = 'city') =>
    request<{
      cities: {
        name: string;
        area?: string;
        city?: string;
        state?: string;
        country: string;
        lat: number;
        lng: number;
        defaultTerminal: string;
        isCityLevel?: boolean;
        source?: string;
      }[];
    }>(`/cities?q=${encodeURIComponent(q)}&mode=${mode}`),

  registerPassenger: (payload: {
    name: string;
    email: string;
    phone: string;
    password: string;
    countryCode?: string;
    requireOtp?: boolean;
    otpChannel?: 'sms' | 'email';
  }) =>
    request<{
      token?: string;
      verificationRequired?: boolean;
      otpChannel?: 'sms' | 'email';
      otpTarget?: string;
      maskedTarget?: string;
      phone?: string;
      email?: string;
      maskedPhone?: string;
      maskedEmail?: string;
      expiresInSeconds?: number;
      resendAfterSeconds?: number;
      passenger: LoyaltyAccount & { id?: string };
    }>('/auth/passenger/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePendingPhone: (email: string, phone: string, countryCode: string) =>
    request<{
      passenger: LoyaltyAccount & { id?: string };
      phone: string;
      otpChannel?: 'sms' | 'email';
      otpTarget?: string;
      maskedPhone: string;
      expiresInSeconds: number;
      resendAfterSeconds: number;
    }>('/auth/passenger/pending-phone', {
      method: 'PATCH',
      body: JSON.stringify({ email, phone, countryCode }),
    }),

  sendOtp: (payload: {
    target: string;
    channel?: 'sms' | 'email';
    purpose:
      | 'register_mobile'
      | 'login_otp'
      | 'verify_email'
      | 'reset_password'
      | 'operator_login_otp';
    countryCode?: string;
  }) =>
    request<{
      ok: boolean;
      target: string;
      maskedTarget: string;
      channel: 'sms' | 'email';
      purpose?: 'register_mobile' | 'login_otp' | 'verify_email' | 'reset_password' | 'operator_login_otp';
      expiresInSeconds: number;
      resendAfterSeconds: number;
    }>('/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyOtp: (payload: {
    target: string;
    purpose:
      | 'register_mobile'
      | 'login_otp'
      | 'verify_email'
      | 'reset_password'
      | 'operator_login_otp';
    code: string;
    countryCode?: string;
  }) =>
    request<{
      verified: boolean;
      token?: string;
      role?: 'passenger' | 'operator';
      resetToken?: string;
      target?: string;
      passenger?: LoyaltyAccount & { id?: string };
      operator?: Operator;
      schedules?: Schedule[];
      buses?: LiveBusTelemetry[];
    }>('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  sendEmailVerification: (email?: string) =>
    request<{
      ok: boolean;
      target: string;
      maskedTarget: string;
      expiresInSeconds: number;
      resendAfterSeconds: number;
    }>('/auth/email/send', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  verifyEmailCode: (email: string, code: string) =>
    request<{
      verified: boolean;
      passenger: LoyaltyAccount & { id?: string };
    }>('/auth/email/verify', {
      method: 'POST',
      body: JSON.stringify({ email, code }),
    }),

  forgotPassword: (
    identifier: string,
    countryCode?: string,
    otpChannel: 'sms' | 'email' = 'email'
  ) =>
    request<{
      ok: boolean;
      target: string;
      maskedTarget: string;
      channel: 'sms' | 'email';
      role: 'passenger' | 'operator';
      expiresInSeconds: number;
      resendAfterSeconds: number;
    }>('/auth/password/forgot', {
      method: 'POST',
      body: JSON.stringify({ identifier, countryCode, otpChannel }),
    }),

  resetPassword: (target: string, resetToken: string, newPassword: string) =>
    request<{ ok: boolean; role: 'passenger' | 'operator' }>('/auth/password/reset', {
      method: 'POST',
      body: JSON.stringify({ target, resetToken, newPassword }),
    }),

  getMe: () =>
    request<
      | { role: 'passenger'; passenger: LoyaltyAccount & { id?: string } }
      | { role: 'operator'; operator: Operator; schedules: Schedule[]; buses: LiveBusTelemetry[] }
    >('/auth/me'),

  loginPassenger: (identifier: string, password: string) =>
    request<{ token: string; passenger: LoyaltyAccount & { id?: string } }>(
      '/auth/passenger/login',
      {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      }
    ),

  unifiedLogin: (
    identifier: string,
    password: string,
    requireSmsOtp = false,
    otpChannel: 'sms' | 'email' = 'email'
  ) =>
    request<
      | {
          verificationRequired: true;
          channel?: 'sms' | 'email';
          role: 'passenger' | 'operator';
          purpose: 'login_otp' | 'operator_login_otp';
          target: string;
          maskedTarget: string;
          phone: string;
          expiresInSeconds: number;
          resendAfterSeconds: number;
        }
      | {
          verificationRequired?: false;
          role: 'passenger';
          token: string;
          passenger: LoyaltyAccount & { id?: string };
        }
      | {
          verificationRequired?: false;
          role: 'operator';
          token: string;
          operator: Operator;
          schedules: Schedule[];
          buses: LiveBusTelemetry[];
        }
    >('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password, requireSmsOtp, otpChannel }),
    }),

  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),

  operatorLogin: (identifier: string, password: string) =>
    request<{
      token: string;
      operator: Operator;
      schedules: Schedule[];
      buses: LiveBusTelemetry[];
    }>('/operator/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password, requireApproved: true }),
    }),
};
