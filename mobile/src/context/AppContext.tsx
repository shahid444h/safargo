import AsyncStorage from '@react-native-async-storage/async-storage';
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
import { initPushNotifications, triggerLocalPush } from '../services/notifications';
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
  apiBaseUrl: string;
  refreshSync: () => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  activeTab: 'explore' | 'track' | 'trips' | 'rewards' | 'support';
  setActiveTab: (tab: 'explore' | 'track' | 'trips' | 'rewards' | 'support') => void;
  trackedScheduleId: string | null;
  openLiveTracking: (scheduleId: string) => void;
  explorePreset: { origin?: string; destination?: string; date?: string; schedule?: Schedule; ts: number } | null;
  openExploreWithRoute: (origin?: string, destination?: string, date?: string, schedule?: Schedule) => void;
  setActiveSearchContext: (ctx: {
    origin?: string;
    destination?: string;
    date?: string;
    inProgress: boolean;
  }) => void;
  loggedInOperator: Operator | null;
  operatorBuses: LiveBusTelemetry[];
  guestBrowsing: boolean;
  authPromptVisible: boolean;
  authStartMode: 'welcome' | 'login' | 'register' | 'email_verify';
  openAuthPrompt: (mode?: 'welcome' | 'login' | 'register' | 'email_verify') => void;
  enterGuestExplore: () => void;
  closeAuthPrompt: () => void;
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
  const [activeTab, setActiveTab] = useState<
    'explore' | 'track' | 'trips' | 'rewards' | 'support'
  >('explore');
  const [trackedScheduleId, setTrackedScheduleId] = useState<string | null>(null);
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
    inProgress: boolean;
  }>({ inProgress: false });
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

  const openExploreWithRoute = useCallback(
    (origin?: string, destination?: string, date?: string, schedule?: Schedule) => {
      setExplorePreset({ origin, destination, date, schedule, ts: Date.now() });
      setActiveTab('explore');
    },
    []
  );

  const setActiveSearchContext = useCallback(
    (ctx: { origin?: string; destination?: string; date?: string; inProgress: boolean }) => {
      activeSearchRef.current = ctx;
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
                triggerLocalPush(n.title, n.body, 1);
              }
            }
          }
        }
      }
    } catch (err) {
      setBackendConnected(false);
      setBackendError((err as Error).message || 'Cannot reach SafarGo API');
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
      } catch {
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

  // Abandoned-search background push notification (when user exits/backgrounds mid-search)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' || nextState === 'inactive') {
        const search = activeSearchRef.current;
        if (
          search.inProgress &&
          search.destination &&
          Date.now() - lastAbandonedPushAtRef.current > 15_000
        ) {
          lastAbandonedPushAtRef.current = Date.now();
          safargoApi
            .recordAbandonedSearch({
              origin: search.origin,
              destination: search.destination,
              date: search.date,
            })
            .then((res) => {
              if (res.title && res.body) {
                triggerLocalPush(res.title, res.body, 3);
              }
            })
            .catch(() => {
              triggerLocalPush(
                `Buses to ${search.destination} waiting for you`,
                'Return to SafarGo to finish selecting your seat before fares increase.',
                3
              );
            });
        }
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
      apiBaseUrl: getApiBaseUrl(),
      refreshSync,
      markAllNotificationsRead,
      activeTab,
      setActiveTab,
      trackedScheduleId,
      openLiveTracking,
      explorePreset,
      openExploreWithRoute,
      setActiveSearchContext,
      loggedInOperator,
      operatorBuses,
      guestBrowsing,
      authPromptVisible,
      authStartMode,
      openAuthPrompt,
      enterGuestExplore,
      closeAuthPrompt,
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
      refreshSync,
      markAllNotificationsRead,
      activeTab,
      trackedScheduleId,
      openLiveTracking,
      explorePreset,
      openExploreWithRoute,
      setActiveSearchContext,
      loggedInOperator,
      operatorBuses,
      guestBrowsing,
      authPromptVisible,
      authStartMode,
      openAuthPrompt,
      enterGuestExplore,
      closeAuthPrompt,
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
