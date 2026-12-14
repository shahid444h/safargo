import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import {
  LANGUAGES,
  LanguageCode,
  TRANSLATIONS,
} from '../i18n/translations';
import { getApiBaseUrl, safargoApi, setApiAuthToken } from '../services/api';
import {
  initPushNotifications,
  SafarGoNotificationPayload,
  triggerLocalPush,
} from '../services/notifications';
import { toFriendlyErrorMessage } from '../utils/errors';
import {
  Booking,
  LiveBusTelemetry,
  LoyaltyAccount,
  NotificationItem,
  Operator,
  PendingBookingFlow,
  PromoCampaign,
  RewardCatalogItem,
  Schedule,
  SeatHold,
} from '../types';

const AUTH_STORAGE_KEY = 'safargo_customer_auth_v1';
const PENDING_NOTIF_INTENT_KEY = 'safargo_pending_notif_intent_v1';

interface AppContextValue {
  sessionId: string;
  authRole: 'passenger' | 'operator' | null;
  authToken: string | null;
  language: LanguageCode;
  setLanguage: (lang: LanguageCode) => void;
  t: (typeof TRANSLATIONS)['en'];
  isRtl: boolean;
  cities: string[];
  appCountry: 'IN' | 'SA';
  appCountryName: 'India' | 'Saudi Arabia';
  appCurrency: 'INR' | 'SAR';
  setAppCountry: (c: 'IN' | 'SA') => void;
  operators: Operator[];
  promos: PromoCampaign[];
  rewards: RewardCatalogItem[];
  cancellationPolicy: {
    customerFreeCancelHours: number;
    customerLateCancelFeePct: number;
    customerUrgentCancelHours: number;
    customerUrgentCancelFeePct: number;
  };
  loyalty: LoyaltyAccount | null;
  bookings: Booking[];
  notifications: NotificationItem[];
  unreadCount: number;
  activeHold: SeatHold | null;
  setActiveHold: (hold: SeatHold | null) => void;
  syncVersion: number;
  backendConnected: boolean;
  backendError: string | null;
  accountSuspendedMessage: string | null;
  clearSuspendedMessage: () => void;
  apiBaseUrl: string;
  refreshSync: () => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  markNotificationRead: (notificationId: string) => Promise<void>;
  activeTab: 'explore' | 'track' | 'trips' | 'rewards' | 'support';
  setActiveTab: (tab: 'explore' | 'track' | 'trips' | 'rewards' | 'support') => void;
  trackedScheduleId: string | null;
  openLiveTracking: (scheduleId: string) => void;
  reviewBookingTarget: { bookingId: string; ts: number } | null;
  openReviewForBooking: (bookingId: string) => void;
  clearReviewBookingTarget: () => void;
  explorePreset: { origin?: string; destination?: string; date?: string; schedule?: Schedule; ts: number } | null;
  openExploreWithRoute: (origin?: string, destination?: string, date?: string, schedule?: Schedule) => void;
  setActiveSearchContext: (ctx: {
    origin?: string;
    destination?: string;
    date?: string;
    searchId?: string;
    resultsViewedAtMs?: number;
    inProgress: boolean;
  }) => void;
  markSearchBooked: (searchId?: string, origin?: string, destination?: string, date?: string) => void;
  loggedInOperator: Operator | null;
  operatorBuses: LiveBusTelemetry[];
  guestBrowsing: boolean;
  authPromptVisible: boolean;
  authStartMode: 'welcome' | 'login' | 'register' | 'email_verify';
  openAuthPrompt: (mode?: 'welcome' | 'login' | 'register' | 'email_verify') => void;
  enterGuestExplore: () => void;
  closeAuthPrompt: () => void;
  registerBackHandler: (fn: () => boolean) => () => void;
  handleScreenBack: () => boolean;
  pendingBookingFlow: PendingBookingFlow | null;
  setPendingBookingFlow: (flow: PendingBookingFlow | null) => void;
  completeAuthSession: (payload: {
    role: 'passenger' | 'operator';
    token: string;
    passenger?: LoyaltyAccount;
    operator?: Operator;
    buses?: LiveBusTelemetry[];
    rememberMe?: boolean;
  }) => Promise<void>;
  updateLoyaltyProfile: (passenger: LoyaltyAccount) => void;
  registerPassenger: (payload: {
    name: string;
    email: string;
    phone: string;
    password: string;
    countryCode?: string;
    requireOtp?: boolean;
    otpChannel?: 'sms' | 'email';
  }) => Promise<{ verificationRequired?: boolean }>;
  loginPassenger: (identifier: string, password: string, rememberMe?: boolean) => Promise<void>;
  loginOperator: (identifier: string, password: string) => Promise<void>;
  loginUnified: (
    identifier: string,
    password: string,
    rememberMe?: boolean,
    requireSmsOtp?: boolean,
    otpChannel?: 'sms' | 'email'
  ) => Promise<{
    verificationRequired?: boolean;
    channel?: 'sms' | 'email';
    role?: 'passenger' | 'operator';
    purpose?: 'login_otp' | 'operator_login_otp';
    target?: string;
    maskedTarget?: string;
    resendAfterSeconds?: number;
  }>;
  logout: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const sessionId = useRef(
    `mob-${Math.random().toString(36).slice(2, 10)}`
  ).current;

  const [authRole, setAuthRole] = useState<'passenger' | 'operator' | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [language, setLanguageState] = useState<LanguageCode>('en');
  const [appCountry, setAppCountryState] = useState<'IN' | 'SA'>('IN');
  const appCountryName: 'India' | 'Saudi Arabia' = appCountry === 'SA' ? 'Saudi Arabia' : 'India';
  const appCurrency: 'INR' | 'SAR' = appCountry === 'SA' ? 'SAR' : 'INR';
  const setAppCountry = useCallback((next: 'IN' | 'SA') => {
    setAppCountryState(next);
    AsyncStorage.setItem('safargo_mobile_country_v1', next).catch(() => {});
  }, []);
  useEffect(() => {
    AsyncStorage.getItem('safargo_mobile_country_v1')
      .then((val) => {
        if (val === 'IN' || val === 'SA') setAppCountryState(val);
      })
      .catch(() => {});
  }, []);
  const [cities, setCities] = useState<string[]>([
    'Hyderabad',
    'Bengaluru',
    'Vijayawada',
    'Mumbai',
    'Pune',
    'Chennai',
    'Delhi',
    'Visakhapatnam',
  ]);
  const [operators, setOperators] = useState<Operator[]>([]);
  const [promos, setPromos] = useState<PromoCampaign[]>([]);
  const [rewards, setRewards] = useState<RewardCatalogItem[]>([]);
  const [cancellationPolicy, setCancellationPolicy] = useState({
    customerFreeCancelHours: 24,
    customerLateCancelFeePct: 30,
    customerUrgentCancelHours: 4,
    customerUrgentCancelFeePct: 50,
  });
  const [loyalty, setLoyalty] = useState<LoyaltyAccount | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [activeHold, setActiveHold] = useState<SeatHold | null>(null);
  const [syncVersion, setSyncVersion] = useState(0);
  const [backendConnected, setBackendConnected] = useState(false);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [accountSuspendedMessage, setAccountSuspendedMessage] = useState<string | null>(null);
  const clearSuspendedMessage = useCallback(() => setAccountSuspendedMessage(null), []);
  const [activeTab, setActiveTab] = useState<
    'explore' | 'track' | 'trips' | 'rewards' | 'support'
  >('explore');
  const [trackedScheduleId, setTrackedScheduleId] = useState<string | null>(null);
  const [reviewBookingTarget, setReviewBookingTarget] = useState<{
    bookingId: string;
    ts: number;
  } | null>(null);
  const [explorePreset, setExplorePreset] = useState<{
    origin?: string;
    destination?: string;
    date?: string;
    schedule?: Schedule;
    ts: number;
  } | null>(null);
  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const firstSyncDoneRef = useRef(false);
  const activeSearchRef = useRef<{
    origin?: string;
    destination?: string;
    date?: string;
    searchId?: string;
    resultsViewedAtMs?: number;
    inProgress: boolean;
  }>({ inProgress: false });
  const sentSearchKeysRef = useRef<Set<string>>(new Set());
  const bookedSearchKeysRef = useRef<Set<string>>(new Set());
  const lastAbandonedPushAtRef = useRef(0);
  const [loggedInOperator, setLoggedInOperator] = useState<Operator | null>(null);
  const [operatorBuses, setOperatorBuses] = useState<LiveBusTelemetry[]>([]);
  const [guestBrowsing, setGuestBrowsing] = useState(false);
  const [authPromptVisible, setAuthPromptVisible] = useState(false);
  const [authStartMode, setAuthStartMode] = useState<
    'welcome' | 'login' | 'register' | 'email_verify'
  >('welcome');
  const [pendingBookingFlow, setPendingBookingFlow] =
    useState<PendingBookingFlow | null>(null);
  const pendingIntentRef = useRef<SafarGoNotificationPayload | null>(null);
  const backHandlersRef = useRef<Array<() => boolean>>([]);

  const registerBackHandler = useCallback((fn: () => boolean) => {
    backHandlersRef.current.push(fn);
    return () => {
      backHandlersRef.current = backHandlersRef.current.filter((item) => item !== fn);
    };
  }, []);

  const handleScreenBack = useCallback(() => {
    for (let i = backHandlersRef.current.length - 1; i >= 0; i -= 1) {
      try {
        if (backHandlersRef.current[i]?.()) return true;
      } catch {
        // ignore handler error
      }
    }
    return false;
  }, []);

  const openAuthPrompt = useCallback(
    (mode: 'welcome' | 'login' | 'register' | 'email_verify' = 'login') => {
      setAuthStartMode(mode);
      setAuthPromptVisible(true);
    },
    []
  );

  const enterGuestExplore = useCallback(() => {
    setGuestBrowsing(true);
    setAuthPromptVisible(false);
    setActiveTab('explore');
  }, []);

  const closeAuthPrompt = useCallback(() => {
    setAuthPromptVisible(false);
  }, []);

  const updateLoyaltyProfile = useCallback((passenger: LoyaltyAccount) => {
    setLoyalty((prev) => (prev ? { ...prev, ...passenger } : passenger));
  }, []);

  const completeAuthSession = useCallback(
    async (payload: {
      role: 'passenger' | 'operator';
      token: string;
      passenger?: LoyaltyAccount;
      operator?: Operator;
      buses?: LiveBusTelemetry[];
      rememberMe?: boolean;
    }) => {
      setApiAuthToken(payload.token);
      setAuthToken(payload.token);
      setAuthRole(payload.role);
      setAuthPromptVisible(false);
      setGuestBrowsing(false);

      if (payload.rememberMe !== false) {
        try {
          await AsyncStorage.setItem(
            AUTH_STORAGE_KEY,
            JSON.stringify({ token: payload.token, role: payload.role })
          );
        } catch {
          // non-fatal
        }
      } else {
        try {
          await AsyncStorage.removeItem(AUTH_STORAGE_KEY);
        } catch {
          // non-fatal
        }
      }

      if (payload.role === 'operator' && payload.operator) {
        setLoggedInOperator(payload.operator);
        setOperatorBuses(payload.buses ?? []);
        setActiveTab('track');
      } else if (payload.passenger) {
        setLoyalty(payload.passenger);
        setActiveTab('explore');
      }
    },
    []
  );

  const openLiveTracking = useCallback((scheduleId: string) => {
    setTrackedScheduleId(scheduleId);
    setActiveTab('track');
  }, []);

  const openReviewForBooking = useCallback((bookingId: string) => {
    setReviewBookingTarget({ bookingId, ts: Date.now() });
    setActiveTab('trips');
  }, []);

  const clearReviewBookingTarget = useCallback(() => {
    setReviewBookingTarget(null);
  }, []);

  const openExploreWithRoute = useCallback(
    (origin?: string, destination?: string, date?: string, schedule?: Schedule) => {
      setExplorePreset({ origin, destination, date, schedule, ts: Date.now() });
      setActiveTab('explore');
    },
    []
  );

  const setActiveSearchContext = useCallback(
    (ctx: {
      origin?: string;
      destination?: string;
      date?: string;
      searchId?: string;
      resultsViewedAtMs?: number;
      inProgress: boolean;
    }) => {
      activeSearchRef.current = ctx;
    },
    []
  );

  const markSearchBooked = useCallback(
    (searchId?: string, origin?: string, destination?: string, date?: string) => {
      if (searchId) bookedSearchKeysRef.current.add(`sid:${searchId}`);
      const rk = `route:${String(origin || '').trim().toLowerCase()}|${String(destination || '').trim().toLowerCase()}|${String(date || '').trim()}`;
      if (destination) bookedSearchKeysRef.current.add(rk);
      activeSearchRef.current = { inProgress: false };
    },
    []
  );

  const refreshSync = useCallback(async () => {
    try {
      const meta = await safargoApi.getMeta();
      setCities(meta.cities);
      setOperators(meta.operators);
      setPromos(meta.promos);
      setRewards(meta.rewards);
      if (meta.cancellationPolicy) setCancellationPolicy(meta.cancellationPolicy);
      setBackendConnected(true);
      setBackendError(null);

      if (authRole === 'passenger' && authToken) {
        const synced = await safargoApi.syncState(sessionId);
        setSyncVersion(synced.syncVersion);
        setActiveHold(synced.activeHold);
        setBookings(synced.bookings);
        setLoyalty(synced.loyalty);
        setNotifications(synced.notifications);
        setUnreadCount(synced.unreadCount);

        // Fire OS local push notification whenever new campaign / trip_cancelled / alert arrives
        if (!firstSyncDoneRef.current) {
          synced.notifications.forEach((n) => seenNotifIdsRef.current.add(n.id));
          firstSyncDoneRef.current = true;
        } else {
          for (const n of synced.notifications) {
            if (!seenNotifIdsRef.current.has(n.id)) {
              seenNotifIdsRef.current.add(n.id);
              if (!n.read) {
                triggerLocalPush(n.title, n.body, 1, {
                  type: n.type,
                  notificationId: n.id,
                  bookingId: n.metadata?.bookingId,
                  scheduleId: n.metadata?.scheduleId,
                  origin: n.metadata?.origin,
                  destination: n.metadata?.destination,
                  date: n.metadata?.date,
                });
              }
            }
          }
        }
      }
    } catch (err) {
      const apiErr = err as Error & { status?: number; code?: string };
      if (
        apiErr.code === 'ACCOUNT_SUSPENDED' ||
        (apiErr.status === 403 && /suspend/i.test(apiErr.message || ''))
      ) {
        setBackendConnected(true);
        setBackendError(null);
        setAccountSuspendedMessage(
          apiErr.message ||
            'Account Suspended. Your account has been suspended. Please contact the administrator for assistance.'
        );
        setApiAuthToken(null);
        setAuthToken(null);
        setAuthRole(null);
        setLoyalty(null);
        setBookings([]);
        setNotifications([]);
        setUnreadCount(0);
        setLoggedInOperator(null);
        AsyncStorage.removeItem(AUTH_STORAGE_KEY).catch(() => {});
        return;
      }
      setBackendConnected(false);
      setBackendError(toFriendlyErrorMessage(apiErr, 'general', apiErr.status, apiErr.code));
    }
  }, [sessionId, authRole, authToken]);

  const registerPassenger = useCallback(
    async (payload: {
      name: string;
      email: string;
      phone: string;
      password: string;
      countryCode?: string;
      requireOtp?: boolean;
      otpChannel?: 'sms' | 'email';
    }) => {
      const res = await safargoApi.registerPassenger(payload);
      if (res.token) {
        await completeAuthSession({
          role: 'passenger',
          token: res.token,
          passenger: res.passenger,
          rememberMe: true,
        });
      }
      return { verificationRequired: res.verificationRequired };
    },
    [completeAuthSession]
  );

  const loginPassenger = useCallback(
    async (identifier: string, password: string, rememberMe = true) => {
      const res = await safargoApi.loginPassenger(identifier, password);
      await completeAuthSession({
        role: 'passenger',
        token: res.token,
        passenger: res.passenger,
        rememberMe,
      });
    },
    [completeAuthSession]
  );

  const loginOperator = useCallback(
    async (identifier: string, password: string) => {
      const res = await safargoApi.operatorLogin(identifier, password);
      await completeAuthSession({
        role: 'operator',
        token: res.token,
        operator: res.operator,
        buses: res.buses,
        rememberMe: true,
      });
    },
    [completeAuthSession]
  );

  const loginUnified = useCallback(
    async (
      identifier: string,
      password: string,
      rememberMe = true,
      requireSmsOtp = false,
      otpChannel: 'sms' | 'email' = 'email'
    ) => {
      const res = await safargoApi.unifiedLogin(
        identifier,
        password,
        requireSmsOtp,
        otpChannel
      );
      if ('verificationRequired' in res && res.verificationRequired) {
        return {
          verificationRequired: true,
          channel: res.channel,
          role: res.role,
          purpose: res.purpose,
          target: res.target,
          maskedTarget: res.maskedTarget,
          resendAfterSeconds: res.resendAfterSeconds,
        };
      }
      if (res.role === 'operator') {
        await completeAuthSession({
          role: 'operator',
          token: res.token,
          operator: res.operator,
          buses: res.buses,
          rememberMe,
        });
      } else {
        await completeAuthSession({
          role: 'passenger',
          token: res.token,
          passenger: res.passenger,
          rememberMe,
        });
      }
      return { verificationRequired: false };
    },
    [completeAuthSession]
  );

  const logout = useCallback(async () => {
    try {
      await safargoApi.logout();
    } catch {
      // ignore
    }
    try {
      await AsyncStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // ignore
    }
    setApiAuthToken(null);
    setAuthToken(null);
    setAuthRole(null);
    setGuestBrowsing(false);
    setAuthPromptVisible(false);
    setAuthStartMode('welcome');
    setLoyalty(null);
    setBookings([]);
    setNotifications([]);
    setUnreadCount(0);
    setLoggedInOperator(null);
    setOperatorBuses([]);
  }, []);

  const setLanguage = useCallback((lang: LanguageCode) => {
    setLanguageState(lang);
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    try {
      await safargoApi.markNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  }, []);

  const markNotificationRead = useCallback(async (notificationId: string) => {
    try {
      await safargoApi.markNotificationRead(notificationId);
      setNotifications((prev) => {
        const next = prev.map((n) => (n.id === notificationId ? { ...n, read: true } : n));
        setUnreadCount(next.filter((n) => !n.read).length);
        return next;
      });
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    // Hydrate remembered customer/operator session cleanly on app start
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(AUTH_STORAGE_KEY);
        if (!raw) return;
        const saved = JSON.parse(raw) as { token?: string };
        if (!saved?.token) return;
        setApiAuthToken(saved.token);
        const me = await safargoApi.getMe();
        if (me.role === 'operator') {
          await completeAuthSession({
            role: 'operator',
            token: saved.token,
            operator: me.operator,
            buses: me.buses,
            rememberMe: true,
          });
        } else if (me.role === 'passenger') {
          await completeAuthSession({
            role: 'passenger',
            token: saved.token,
            passenger: me.passenger,
            rememberMe: true,
          });
        }
      } catch (err) {
        const apiErr = err as Error & { status?: number; code?: string };
        if (
          apiErr.code === 'ACCOUNT_SUSPENDED' ||
          (apiErr.status === 403 && /suspend/i.test(apiErr.message || ''))
        ) {
          setAccountSuspendedMessage(
            apiErr.message ||
              'Account Suspended. Your account has been suspended. Please contact the administrator for assistance.'
          );
        }
        setApiAuthToken(null);
        try {
          await AsyncStorage.removeItem(AUTH_STORAGE_KEY);
        } catch {
          // ignore
        }
      }
    })();
  }, [completeAuthSession]);

  useEffect(() => {
    initPushNotifications();
    refreshSync();
    const timer = setInterval(() => {
      refreshSync();
    }, 4000);
    return () => clearInterval(timer);
  }, [refreshSync]);

  // Execute or queue deep-link notification navigation (supports closed, background, open, other page, logged out, and already reviewed states)
  const dispatchNotificationIntent = useCallback(
    (payload: SafarGoNotificationPayload | null | undefined, currentRole: 'passenger' | 'operator' | null) => {
      if (!payload) return;
      if (payload.notificationId && currentRole === 'passenger') {
        safargoApi.markNotificationRead(payload.notificationId).catch(() => {});
      }

      if (payload.type === 'trip_completed' && payload.bookingId) {
        if (currentRole !== 'passenger') {
          pendingIntentRef.current = payload;
          AsyncStorage.setItem(PENDING_NOTIF_INTENT_KEY, JSON.stringify(payload)).catch(() => {});
          openAuthPrompt('login');
          return;
        }
        pendingIntentRef.current = null;
        AsyncStorage.removeItem(PENDING_NOTIF_INTENT_KEY).catch(() => {});
        openReviewForBooking(payload.bookingId);
        return;
      }

      if (payload.type === 'trip_live' && payload.scheduleId) {
        if (currentRole !== 'passenger') {
          pendingIntentRef.current = payload;
          AsyncStorage.setItem(PENDING_NOTIF_INTENT_KEY, JSON.stringify(payload)).catch(() => {});
          openAuthPrompt('login');
          return;
        }
        pendingIntentRef.current = null;
        AsyncStorage.removeItem(PENDING_NOTIF_INTENT_KEY).catch(() => {});
        openLiveTracking(payload.scheduleId);
        return;
      }

      if (payload.destination) {
        pendingIntentRef.current = null;
        AsyncStorage.removeItem(PENDING_NOTIF_INTENT_KEY).catch(() => {});
        openExploreWithRoute(payload.origin, payload.destination, payload.date);
      }
    },
    [openAuthPrompt, openExploreWithRoute, openLiveTracking, openReviewForBooking]
  );

  // Listen for notification taps from background / foreground and cold start from closed app
  useEffect(() => {
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        const data = response?.notification?.request?.content?.data as
          | SafarGoNotificationPayload
          | undefined;
        if (data && (data.type || data.destination)) {
          pendingIntentRef.current = data;
          AsyncStorage.setItem(PENDING_NOTIF_INTENT_KEY, JSON.stringify(data)).catch(() => {});
        }
      })
      .catch(() => {});

    AsyncStorage.getItem(PENDING_NOTIF_INTENT_KEY)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw) as SafarGoNotificationPayload;
        if (parsed && (parsed.type || parsed.destination)) {
          pendingIntentRef.current = parsed;
        }
      })
      .catch(() => {});

    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response?.notification?.request?.content?.data as
        | SafarGoNotificationPayload
        | undefined;
      if (data && (data.type || data.destination)) {
        dispatchNotificationIntent(data, authRole);
      }
    });
    return () => sub.remove();
  }, [authRole, dispatchNotificationIntent]);

  // Resume pending notification navigation immediately once user signs in & bookings sync
  useEffect(() => {
    if (authRole === 'passenger' && authToken && pendingIntentRef.current) {
      const intent = pendingIntentRef.current;
      if (intent.type === 'trip_completed' && bookings.length === 0) {
        return;
      }
      dispatchNotificationIntent(intent, authRole);
    }
  }, [authRole, authToken, bookings.length, dispatchNotificationIntent]);

  // Abandoned-search background push notification (when user exits/backgrounds mid-search)
  // Deduped strictly per search session / route+date; never sends if user already booked or just started browsing
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' || nextState === 'inactive') {
        const search = activeSearchRef.current;
        if (!search.inProgress || !search.destination) return;
        const viewedDuration = search.resultsViewedAtMs
          ? Date.now() - search.resultsViewedAtMs
          : 0;
        if (viewedDuration < 5000) return;

        const sidKey = search.searchId ? `sid:${search.searchId}` : '';
        const routeKey = `route:${String(search.origin || '').trim().toLowerCase()}|${String(
          search.destination || ''
        )
          .trim()
          .toLowerCase()}|${String(search.date || '').trim()}`;

        if (
          (sidKey && (bookedSearchKeysRef.current.has(sidKey) || sentSearchKeysRef.current.has(sidKey))) ||
          bookedSearchKeysRef.current.has(routeKey) ||
          sentSearchKeysRef.current.has(routeKey)
        ) {
          return;
        }
        if (Date.now() - lastAbandonedPushAtRef.current < 15_000) return;

        lastAbandonedPushAtRef.current = Date.now();
        safargoApi
          .recordAbandonedSearch({
            origin: search.origin,
            destination: search.destination,
            date: search.date,
            searchId: search.searchId,
          })
          .then((res) => {
            if (sidKey) sentSearchKeysRef.current.add(sidKey);
            sentSearchKeysRef.current.add(routeKey);
            if (res.notification && res.title && res.body) {
              triggerLocalPush(res.title, res.body, 3, {
                type: 'abandoned_search',
                notificationId: res.notification.id,
                origin: search.origin,
                destination: search.destination,
                date: search.date,
              });
            }
          })
          .catch(() => {
            // Never emit fake local recommendation notifications on backend error
          });
      }
    });
    return () => sub.remove();
  }, []);

  const isRtl = useMemo(
    () => LANGUAGES.find((l) => l.code === language)?.rtl ?? false,
    [language]
  );

  const value = useMemo<AppContextValue>(
    () => ({
      sessionId,
      authRole,
      authToken,
      language,
      setLanguage,
      t: TRANSLATIONS[language],
      isRtl,
      cities,
      appCountry,
      appCountryName,
      appCurrency,
      setAppCountry,
      operators,
      promos,
      rewards,
      cancellationPolicy,
      loyalty,
      bookings,
      notifications,
      unreadCount,
      activeHold,
      setActiveHold,
      syncVersion,
      backendConnected,
      backendError,
      accountSuspendedMessage,
      clearSuspendedMessage,
      apiBaseUrl: getApiBaseUrl(),
      refreshSync,
      markAllNotificationsRead,
      markNotificationRead,
      activeTab,
      setActiveTab,
      trackedScheduleId,
      openLiveTracking,
      reviewBookingTarget,
      openReviewForBooking,
      clearReviewBookingTarget,
      explorePreset,
      openExploreWithRoute,
      setActiveSearchContext,
      markSearchBooked,
      loggedInOperator,
      operatorBuses,
      guestBrowsing,
      authPromptVisible,
      authStartMode,
      openAuthPrompt,
      enterGuestExplore,
      closeAuthPrompt,
      registerBackHandler,
      handleScreenBack,
      pendingBookingFlow,
      setPendingBookingFlow,
      completeAuthSession,
      updateLoyaltyProfile,
      registerPassenger,
      loginPassenger,
      loginOperator,
      loginUnified,
      logout,
    }),
    [
      sessionId,
      authRole,
      authToken,
      language,
      setLanguage,
      isRtl,
      cities,
      appCountry,
      appCountryName,
      appCurrency,
      setAppCountry,
      operators,
      promos,
      rewards,
      cancellationPolicy,
      loyalty,
      bookings,
      notifications,
      unreadCount,
      activeHold,
      syncVersion,
      backendConnected,
      backendError,
      accountSuspendedMessage,
      clearSuspendedMessage,
      refreshSync,
      markAllNotificationsRead,
      markNotificationRead,
      activeTab,
      trackedScheduleId,
      openLiveTracking,
      reviewBookingTarget,
      openReviewForBooking,
      clearReviewBookingTarget,
      explorePreset,
      openExploreWithRoute,
      setActiveSearchContext,
      markSearchBooked,
      loggedInOperator,
      operatorBuses,
      guestBrowsing,
      authPromptVisible,
      authStartMode,
      openAuthPrompt,
      enterGuestExplore,
      closeAuthPrompt,
      registerBackHandler,
      handleScreenBack,
      pendingBookingFlow,
      completeAuthSession,
      updateLoyaltyProfile,
      registerPassenger,
      loginPassenger,
      loginOperator,
      loginUnified,
      logout,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
