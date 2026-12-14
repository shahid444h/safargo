import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getCustomerToken, setCustomerToken, webApi } from '../../api';
import { translateCustomer, type SupportedLang } from './i18n';

export type CustomerRoute =
  | 'home'
  | 'results'
  | 'seats'
  | 'boarding'
  | 'passengers'
  | 'addons'
  | 'checkout'
  | 'payment'
  | 'confirmation'
  | 'my-bookings'
  | 'live-track';

export interface PassengerEntryDraft {
  seat: string;
  name: string;
  age: string;
  gender: 'M' | 'F' | 'Other';
  email: string;
  phone: string;
}

export interface BookingDraftState {
  tripType: 'one-way' | 'round-trip';
  searchFrom: string;
  searchTo: string;
  searchDate: string;
  returnDate: string;
  passengersCount: number;
  selectingLeg: 'outbound' | 'return';
  schedule: any | null;
  seatLayout: any[];
  interiorMeta: { rows?: number; cols?: number; hasUpperDeck?: boolean; layoutElements?: any[] } | null;
  selectedSeats: string[];
  returnSchedule: any | null;
  returnSeatLayout: any[];
  returnInteriorMeta: { rows?: number; cols?: number; hasUpperDeck?: boolean; layoutElements?: any[] } | null;
  returnSelectedSeats: string[];
  hold: any | null;
  boardingPoint: string;
  droppingPoint: string;
  returnBoardingPoint: string;
  returnDroppingPoint: string;
  seatPassengers: PassengerEntryDraft[];
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  contactCountryCode: string;
  nationality: string;
  idType: string;
  idNumber: string;
  selectedAddOnIds: string[];
  specialInstructions: string;
  coupon: { code: string; discountAmount: number; title: string } | null;
  redeemPoints: boolean;
  paymentMethod: 'card' | 'upi' | 'wallet';
  paymentOrder: any | null;
  confirmedBooking: any | null;
}

const DRAFT_KEY = 'safargo_web_booking_draft_v1';
const RECENT_KEY = 'safargo_web_recent_searches_v1';

const CURRENCY_RATES: Record<string, { symbol: string; mult: number }> = {
  INR: { symbol: '₹', mult: 1 },
  SAR: { symbol: 'SAR ', mult: 0.045 },
  AED: { symbol: 'AED ', mult: 0.044 },
  USD: { symbol: '$', mult: 0.012 },
  EUR: { symbol: '€', mult: 0.011 },
};

const EMPTY_DRAFT: BookingDraftState = {
  tripType: 'one-way',
  searchFrom: 'Hyderabad - All Stops',
  searchTo: 'Bengaluru - All Stops',
  searchDate: new Date().toISOString().slice(0, 10),
  returnDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
  passengersCount: 1,
  selectingLeg: 'outbound',
  schedule: null,
  seatLayout: [],
  interiorMeta: null,
  selectedSeats: [],
  returnSchedule: null,
  returnSeatLayout: [],
  returnInteriorMeta: null,
  returnSelectedSeats: [],
  hold: null,
  boardingPoint: '',
  droppingPoint: '',
  returnBoardingPoint: '',
  returnDroppingPoint: '',
  seatPassengers: [],
  contactName: '',
  contactEmail: '',
  contactPhone: '',
  contactCountryCode: '+91',
  nationality: 'Indian',
  idType: 'Aadhaar / Passport (Optional)',
  idNumber: '',
  selectedAddOnIds: [],
  specialInstructions: '',
  coupon: null,
  redeemPoints: false,
  paymentMethod: 'upi',
  paymentOrder: null,
  confirmedBooking: null,
};

function loadInitialDraft(): BookingDraftState {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return EMPTY_DRAFT;
    return { ...EMPTY_DRAFT, ...JSON.parse(raw) };
  } catch {
    return EMPTY_DRAFT;
  }
}

function parseRouteFromLocation(): { route: CustomerRoute; params: URLSearchParams } {
  const path = window.location.pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  if (path.startsWith('/search-results')) return { route: 'results', params };
  if (path.startsWith('/booking/seats')) return { route: 'seats', params };
  if (path.startsWith('/booking/boarding-dropping')) return { route: 'boarding', params };
  if (path.startsWith('/booking/passengers')) return { route: 'passengers', params };
  if (path.startsWith('/booking/addons')) return { route: 'addons', params };
  if (path.startsWith('/booking/checkout')) return { route: 'checkout', params };
  if (path.startsWith('/booking/payment')) return { route: 'payment', params };
  if (path.startsWith('/booking/confirmation')) return { route: 'confirmation', params };
  if (path.startsWith('/my-bookings')) return { route: 'my-bookings', params };
  if (path.startsWith('/live-track')) return { route: 'live-track', params };
  return { route: 'home', params };
}

const ROUTE_TO_PATH: Record<CustomerRoute, string> = {
  home: '/',
  results: '/search-results',
  seats: '/booking/seats',
  boarding: '/booking/boarding-dropping',
  passengers: '/booking/passengers',
  addons: '/booking/addons',
  checkout: '/booking/checkout',
  payment: '/booking/payment',
  confirmation: '/booking/confirmation',
  'my-bookings': '/my-bookings',
  'live-track': '/live-track',
};

interface CustomerContextValue {
  sessionId: string;
  route: CustomerRoute;
  urlParams: URLSearchParams;
  navigate: (to: CustomerRoute, query?: Record<string, string>) => void;
  draft: BookingDraftState;
  updateDraft: (patch: Partial<BookingDraftState>) => void;
  resetBookingFlow: () => void;
  holdSecondsLeft: number;
  customerToken: string | null;
  customerProfile: any | null;
  bookings: any[];
  notifications: any[];
  unreadCount: number;
  promos: any[];
  rewards: any[];
  operators: any[];
  authModalOpen: boolean;
  setAuthModalOpen: (v: boolean) => void;
  loginCustomerSession: (token: string, profile: any) => Promise<void>;
  logoutCustomer: () => void;
  refreshCustomerData: () => Promise<void>;
  recentSearches: { from: string; to: string; date: string }[];
  pushRecentSearch: (from: string, to: string, date: string) => void;
  country: 'IN' | 'SA';
  countryName: 'India' | 'Saudi Arabia';
  setCountry: (c: 'IN' | 'SA') => void;
  currency: string;
  setCurrency: (cur: string) => void;
  formatPrice: (amount: number, sourceCurrency?: string) => string;
  darkMode: boolean;
  setDarkMode: (v: boolean) => void;
  language: SupportedLang;
  setLanguage: (l: SupportedLang) => void;
  tr: (key: string) => string;
  toast: string;
  showToast: (msg: string) => void;
  accountSuspendedMessage: string | null;
  clearSuspendedMessage: () => void;
}

const CustomerContext = createContext<CustomerContextValue | undefined>(undefined);

export const CustomerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const sessionId = useRef(
    (() => {
      const existing = sessionStorage.getItem('safargo_web_sess');
      if (existing) return existing;
      const next = `web-${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem('safargo_web_sess', next);
      return next;
    })()
  ).current;

  const [{ route, params }, setLoc] = useState(parseRouteFromLocation);
  const [draft, setDraft] = useState<BookingDraftState>(loadInitialDraft);
  const [holdSecondsLeft, setHoldSecondsLeft] = useState(0);

  const [customerToken, setTokenState] = useState<string | null>(getCustomerToken());
  const [customerProfile, setCustomerProfile] = useState<any | null>(null);
  const [bookings, setBookings] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [promos, setPromos] = useState<any[]>([]);
  const [rewards, setRewards] = useState<any[]>([]);
  const [operators, setOperators] = useState<any[]>([]);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [accountSuspendedMessage, setAccountSuspendedMessage] = useState<string | null>(null);
  const clearSuspendedMessage = useCallback(() => setAccountSuspendedMessage(null), []);

  const [country, setCountryState] = useState<'IN' | 'SA'>(() => {
    try {
      const saved = localStorage.getItem('safargo_web_country_v1');
      return saved === 'SA' ? 'SA' : 'IN';
    } catch {
      return 'IN';
    }
  });
  const countryName: 'India' | 'Saudi Arabia' = country === 'SA' ? 'Saudi Arabia' : 'India';
  const [currency, setCurrency] = useState(() => (country === 'SA' ? 'SAR' : 'INR'));
  const setCountry = useCallback((next: 'IN' | 'SA') => {
    setCountryState(next);
    try {
      localStorage.setItem('safargo_web_country_v1', next);
    } catch {
      // ignore
    }
    setCurrency(next === 'SA' ? 'SAR' : 'INR');
    setDraft((prev) => ({
      ...prev,
      searchFrom: next === 'SA' ? 'Riyadh - All Stops' : 'Hyderabad - All Stops',
      searchTo: next === 'SA' ? 'Jeddah - All Stops' : 'Bengaluru - All Stops',
      contactCountryCode: next === 'SA' ? '+966' : '+91',
      nationality: next === 'SA' ? 'Saudi' : 'Indian',
    }));
  }, []);
  const [darkMode, setDarkMode] = useState(false);
  const [language, setLanguage] = useState<SupportedLang>(() => {
    try {
      const saved = localStorage.getItem('safargo_web_lang');
      return saved === 'hi' || saved === 'ar' ? saved : 'en';
    } catch {
      return 'en';
    }
  });
  const setPersistedLanguage = useCallback((l: SupportedLang) => {
    setLanguage(l);
    try {
      localStorage.setItem('safargo_web_lang', l);
    } catch {
      // ignore
    }
  }, []);
  const tr = useCallback((key: string) => translateCustomer(language, key), [language]);
  const [toast, setToast] = useState('');

  const [recentSearches, setRecentSearches] = useState<
    { from: string; to: string; date: string }[]
  >(() => {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const showToast = useCallback((msg: string) => setToast(msg), []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(''), 5500);
    return () => clearTimeout(id);
  }, [toast]);

  // Persist booking draft cleanly across browser refresh
  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // non-fatal
    }
  }, [draft]);

  // Real browser History popstate navigation
  useEffect(() => {
    const onPop = () => setLoc(parseRouteFromLocation());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to: CustomerRoute, query?: Record<string, string>) => {
    const base = ROUTE_TO_PATH[to] || '/book';
    const qs = query ? new URLSearchParams(query).toString() : '';
    const nextUrl = qs ? `${base}?${qs}` : base;
    window.history.pushState({}, '', nextUrl);
    setLoc(parseRouteFromLocation());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const updateDraft = useCallback((patch: Partial<BookingDraftState>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetBookingFlow = useCallback(() => {
    setDraft((prev) => ({
      ...EMPTY_DRAFT,
      searchFrom: prev.searchFrom,
      searchTo: prev.searchTo,
      searchDate: prev.searchDate,
      contactName: prev.contactName,
      contactEmail: prev.contactEmail,
      contactPhone: prev.contactPhone,
    }));
  }, []);

  // Mandatory step guard: never let user land on later step without earlier required state
  useEffect(() => {
    if (route === 'seats' && !draft.schedule) {
      navigate('results', {
        from: draft.searchFrom,
        to: draft.searchTo,
        date: draft.searchDate,
      });
    } else if (route === 'boarding' && (!draft.schedule || draft.selectedSeats.length === 0)) {
      navigate(draft.schedule ? 'seats' : 'home');
    } else if (
      route === 'passengers' &&
      (!draft.schedule || !draft.boardingPoint || !draft.droppingPoint)
    ) {
      navigate(draft.schedule ? 'boarding' : 'home');
    } else if (
      (route === 'addons' || route === 'checkout' || route === 'payment') &&
      (!draft.schedule ||
        draft.selectedSeats.length === 0 ||
        !draft.boardingPoint ||
        !draft.droppingPoint ||
        draft.seatPassengers.length === 0 ||
        !draft.seatPassengers.every(
          (sp) =>
            sp.name.trim().length >= 2 &&
            /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((sp.email || '').trim()) &&
            (sp.phone || '').replace(/\D/g, '').length >= 8
        ))
    ) {
      if (!draft.schedule) navigate('home');
      else if (draft.selectedSeats.length === 0) navigate('seats');
      else if (!draft.boardingPoint || !draft.droppingPoint) navigate('boarding');
      else navigate('passengers');
    } else if (route === 'confirmation' && !draft.confirmedBooking) {
      navigate('my-bookings');
    }
  }, [route, draft, navigate]);

  // Preserve reviewBookingId deep link across logged-out auth flow
  useEffect(() => {
    const revId = params.get('reviewBookingId');
    if (revId && !customerToken) {
      try {
        sessionStorage.setItem('safargo_pending_web_review_id', revId);
      } catch {
        // ignore
      }
      setAuthModalOpen(true);
    }
  }, [params, customerToken]);

  // Countdown tick for 5-min seat hold
  useEffect(() => {
    if (!draft.hold?.expiresAt) {
      setHoldSecondsLeft(0);
      return;
    }
    const calc = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(draft.hold.expiresAt).getTime() - Date.now()) / 1000)
      );
      setHoldSecondsLeft(diff);
      if (diff === 0 && draft.hold) {
        setDraft((prev) => ({ ...prev, hold: null }));
        if (['boarding', 'passengers', 'addons', 'checkout', 'payment'].includes(route)) {
          showToast('Your 5-minute seat hold expired and seats were released. Returning to Seat Selection.');
          navigate('seats');
        }
      }
    };
    calc();
    const t = setInterval(calc, 1000);
    return () => clearInterval(t);
  }, [draft.hold, route, navigate, showToast]);

  const refreshCustomerData = useCallback(async () => {
    try {
      const meta = await webApi.getPublicMeta();
      setPromos(meta.promos);
      setRewards(meta.rewards);
      setOperators(meta.operators);
    } catch {
      // ignore meta error
    }

    const tok = getCustomerToken();
    if (!tok) {
      setCustomerProfile(null);
      setBookings([]);
      setNotifications([]);
      setUnreadCount(0);
      return;
    }

    try {
      const sync = await webApi.getCustomerSync(sessionId);
      setCustomerProfile(sync.loyalty);
      setBookings(sync.bookings);
      setNotifications(sync.notifications);
      setUnreadCount(sync.unreadCount);
      setDraft((prev) => ({
        ...prev,
        contactName: prev.contactName || sync.loyalty?.name || '',
        contactEmail: prev.contactEmail || sync.loyalty?.email || '',
        contactPhone: prev.contactPhone || sync.loyalty?.phone || '',
      }));
    } catch (err) {
      const apiErr = err as Error & { status?: number; code?: string };
      if (
        apiErr?.code === 'ACCOUNT_SUSPENDED' ||
        (apiErr?.status === 403 && /suspend/i.test(apiErr?.message || ''))
      ) {
        setAccountSuspendedMessage(
          apiErr.message ||
            'Account Suspended. Your account has been suspended. Please contact the administrator for assistance.'
        );
      }
      setCustomerToken(null);
      setTokenState(null);
      setCustomerProfile(null);
    }
  }, [sessionId]);

  useEffect(() => {
    refreshCustomerData();
  }, [refreshCustomerData, customerToken]);

  const loginCustomerSession = useCallback(
    async (token: string, profile: any) => {
      setCustomerToken(token);
      setTokenState(token);
      setCustomerProfile(profile);
      setAuthModalOpen(false);
      await refreshCustomerData();
      showToast(`Signed in as ${profile?.name || 'Passenger'}`);
      try {
        const pendingReviewId = sessionStorage.getItem('safargo_pending_web_review_id');
        if (pendingReviewId) {
          sessionStorage.removeItem('safargo_pending_web_review_id');
          navigate('my-bookings', { reviewBookingId: pendingReviewId });
        }
      } catch {
        // ignore
      }
    },
    [refreshCustomerData, showToast, navigate]
  );

  const logoutCustomer = useCallback(() => {
    setCustomerToken(null);
    setTokenState(null);
    setCustomerProfile(null);
    setBookings([]);
    showToast('Signed out of customer account.');
  }, [showToast]);

  const pushRecentSearch = useCallback((from: string, to: string, date: string) => {
    setRecentSearches((prev) => {
      const next = [
        { from, to, date },
        ...prev.filter((x) => !(x.from === from && x.to === to && x.date === date)),
      ].slice(0, 5);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const formatPrice = useCallback(
    (amount: number, sourceCurrency = 'INR') => {
      const target = CURRENCY_RATES[currency] || CURRENCY_RATES.INR;
      const src = CURRENCY_RATES[sourceCurrency] || CURRENCY_RATES.INR;
      const inInr = amount / src.mult;
      const converted = Math.round(inInr * target.mult);
      return `${target.symbol}${converted.toLocaleString()}`;
    },
    [currency]
  );

  const value = useMemo<CustomerContextValue>(
    () => ({
      sessionId,
      route,
      urlParams: params,
      navigate,
      draft,
      updateDraft,
      resetBookingFlow,
      holdSecondsLeft,
      customerToken,
      customerProfile,
      bookings,
      notifications,
      unreadCount,
      promos,
      rewards,
      operators,
      authModalOpen,
      setAuthModalOpen,
      loginCustomerSession,
      logoutCustomer,
      refreshCustomerData,
      recentSearches,
      pushRecentSearch,
      country,
      countryName,
      setCountry,
      currency,
      setCurrency,
      formatPrice,
      darkMode,
      setDarkMode,
      language,
      setLanguage: setPersistedLanguage,
      tr,
      toast,
      showToast,
      accountSuspendedMessage,
      clearSuspendedMessage,
    }),
    [
      sessionId,
      route,
      params,
      navigate,
      draft,
      updateDraft,
      resetBookingFlow,
      holdSecondsLeft,
      customerToken,
      customerProfile,
      bookings,
      notifications,
      unreadCount,
      promos,
      rewards,
      operators,
      authModalOpen,
      loginCustomerSession,
      logoutCustomer,
      refreshCustomerData,
      recentSearches,
      pushRecentSearch,
      country,
      countryName,
      setCountry,
      currency,
      formatPrice,
      darkMode,
      language,
      setPersistedLanguage,
      tr,
      toast,
      showToast,
      accountSuspendedMessage,
      clearSuspendedMessage,
    ]
  );

  return <CustomerContext.Provider value={value}>{children}</CustomerContext.Provider>;
};

export function useCustomer() {
  const ctx = useContext(CustomerContext);
  if (!ctx) throw new Error('useCustomer must be used inside CustomerProvider');
  return ctx;
}
