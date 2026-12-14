import {
  ArrowDown,
  ArrowUp,
  Bell,
  Bus,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  DollarSign,
  Download,
  Edit3,
  Eye,
  FileText,
  Grid,
  HelpCircle,
  Lock,
  LogOut,
  MapPin,
  Menu,
  Navigation,
  PanelLeftClose,
  PanelLeftOpen,
  Phone,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
  TicketCheck,
  Trash2,
  TrendingUp,
  User,
  XCircle,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type AreaSuggestion,
  type LiveBusTelemetry,
  type RegisteredBus,
  type RouteStop,
  type SeatTemplate,
  type SmartLocationItem,
  getOperatorToken,
  setOperatorToken,
  webApi,
} from '../api';
import { BusDesigner } from './BusDesigner';
import { LiveFleetMap } from './LiveFleetMap';
import { OperatorAuthScreen } from './OperatorAuthScreen';
import { OperatorQrScannerModal } from './OperatorQrScannerModal';
import { RouteMapPreview } from './RouteMapPreview';
import { TripSeatManager } from './TripSeatManager';
import { TripWizardModal } from './TripWizardModal';
import { formatEarlyDuration } from '../utils/errors';

type OpSection =
  | 'overview'
  | 'buses'
  | 'routes'
  | 'schedules'
  | 'live-trips'
  | 'bookings'
  | 'settlements'
  | 'reviews'
  | 'profile'
  | 'help';

const WEEKDAYS = [
  { d: 0, label: 'Sun' },
  { d: 1, label: 'Mon' },
  { d: 2, label: 'Tue' },
  { d: 3, label: 'Wed' },
  { d: 4, label: 'Thu' },
  { d: 5, label: 'Fri' },
  { d: 6, label: 'Sat' },
];

export const OperatorDashboard: React.FC = () => {
  const [token, setTokenState] = useState<string | null>(getOperatorToken());

  // Operator Isolated Workspace State
  const [operator, setOperator] = useState<any | null>(null);
  const [routes, setRoutes] = useState<any[]>([]);
  const [registeredBuses, setRegisteredBuses] = useState<RegisteredBus[]>([]);
  const [seatTemplates, setSeatTemplates] = useState<SeatTemplate[]>([]);
  const [schedules, setSchedules] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [settlement, setSettlement] = useState<any | null>(null);
  const [liveBuses, setLiveBuses] = useState<LiveBusTelemetry[]>([]);
  const [reviews, setReviews] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [liabilities, setLiabilities] = useState<any[]>([]);
  const [unrespondedAttentionCount, setUnrespondedAttentionCount] = useState(0);
  const [reviewReplyDraft, setReviewReplyDraft] = useState<Record<string, string>>({});
  const [cancelTripTarget, setCancelTripTarget] = useState<any | null>(null);
  const [cancelTripReason, setCancelTripReason] = useState('Low seat occupancy (< 25% booked)');
  const [cancelTripLoading, setCancelTripLoading] = useState(false);
  const [qrScanInput, setQrScanInput] = useState('');
  const [offlineQrQueue, setOfflineQrQueue] = useState<
    { qrPayload: string; expectedScheduleId?: string; scannedAt: string }[]
  >(() => {
    try {
      const raw = localStorage.getItem('safargo_offline_qr_queue');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [qrStaffName, setQrStaffName] = useState('Captain');

  const [section, setSection] = useState<OpSection>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const [showNotifs, setShowNotifs] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [expandedBookingId, setExpandedBookingId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  // Fleet Radar Selected Focus
  const [radarScheduleId, setRadarScheduleId] = useState<string>('');

  // Trip Modals (11-Step Wizard & Seat Pricing Studio)
  const [wizardOpen, setWizardOpen] = useState(false);
  const [editingTrip, setEditingTrip] = useState<any | null>(null);
  const [wizardPreRouteId, setWizardPreRouteId] = useState<string | null>(null);
  const [wizardPreBusId, setWizardPreBusId] = useState<string | null>(null);
  const [seatManagerTrip, setSeatManagerTrip] = useState<any | null>(null);
  const [qrScannerOpen, setQrScannerOpen] = useState(false);

  // Manifest & Bookings Controls
  const [manifestScheduleId, setManifestScheduleId] = useState<string>('');
  const [manifest, setManifest] = useState<any | null>(null);
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingStatusFilter, setBookingStatusFilter] = useState('ALL');
  const [tripSearch, setTripSearch] = useState('');
  const [tripStatusFilter, setTripStatusFilter] = useState<
    'all' | 'upcoming' | 'ongoing' | 'completed' | 'cancelled' | 'expired' | 'draft' | 'published'
  >('all');
  const [financialOverview, setFinancialOverview] = useState<any | null>(null);
  const [paymentHistory, setPaymentHistory] = useState<any[]>([]);
  const [tripHistoryData, setTripHistoryData] = useState<{ counts: any; trips: any[] } | null>(null);
  const [liveTripsMonitor, setLiveTripsMonitor] = useState<any[]>([]);
  const [earlyModalTrip, setEarlyModalTrip] = useState<any | null>(null);
  const [earlyReasonText, setEarlyReasonText] = useState('');
  const [earlySubmitting, setEarlySubmitting] = useState(false);
  const [payFrom, setPayFrom] = useState('');
  const [payTo, setPayTo] = useState('');
  const [payScheduleId, setPayScheduleId] = useState('all');
  const [payStatusFilter, setPayStatusFilter] = useState('all');
  const [selectedPayTxn, setSelectedPayTxn] = useState<any | null>(null);
  const [selectedTripDetail, setSelectedTripDetail] = useState<any | null>(null);

  // Routes & Area Auto-KM State
  const [originQuery, setOriginQuery] = useState('Hyderabad - Gachibowli');
  const [destQuery, setDestQuery] = useState('Bengaluru - Majestic');
  const [originMatches, setOriginMatches] = useState<AreaSuggestion[]>([]);
  const [destMatches, setDestMatches] = useState<AreaSuggestion[]>([]);
  const [showOriginDrop, setShowOriginDrop] = useState(false);
  const [showDestDrop, setShowDestDrop] = useState(false);
  const [routeCoords, setRouteCoords] = useState<{
    originLat?: number;
    originLng?: number;
    destLat?: number;
    destLng?: number;
  }>({});
  const [routeBusQuery, setRouteBusQuery] = useState('');
  const [selectedRouteBusId, setSelectedRouteBusId] = useState<string>('');
  const [showBusDrop, setShowBusDrop] = useState(false);
  const [routeStops, setRouteStops] = useState<RouteStop[]>([]);
  const [stopDraft, setStopDraft] = useState({ city: '', terminal: '', mins: '90' });
  const [extraBoarding, setExtraBoarding] = useState<string[]>([]);
  const [extraDropping, setExtraDropping] = useState<string[]>([]);
  const [boardingInput, setBoardingInput] = useState('');
  const [droppingInput, setDroppingInput] = useState('');
  const [corridorSugg, setCorridorSugg] = useState<{
    suggestedPickups: SmartLocationItem[];
    suggestedIntermediateStops: SmartLocationItem[];
    suggestedDroppings: SmartLocationItem[];
  }>({ suggestedPickups: [], suggestedIntermediateStops: [], suggestedDroppings: [] });
  const [suggestedRefFare, setSuggestedRefFare] = useState('235');
  const [routeRecurrenceMode, setRouteRecurrenceMode] = useState<'daily' | 'weekdays' | 'single'>('daily');
  const [routeWeekdays, setRouteWeekdays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);

  const [routeForm, setRouteForm] = useState({
    originTerminal: 'Gachibowli ORR Circle',
    destinationTerminal: 'Kempegowda Bus Station (Majestic)',
    distanceKm: '575',
    estimatedMinutes: '495',
    basePrice: '1040',
    busNumber: '',
    busClass: 'Executive Coach',
    departureLocal: new Date(Date.now() + 90 * 60_000).toISOString().slice(0, 16),
    repeatDays: '14',
    autoPublishSchedule: true,
  });

  // Quick Trip Inline Drafts
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [seatBlockDraft, setSeatBlockDraft] = useState<Record<string, string>>({});
  const [publishingTripId, setPublishingTripId] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setNotice(msg);
  }, []);

  const tripCategoryMap = useMemo(() => {
    const map = new Map<string, any>();
    (tripHistoryData?.trips ?? []).forEach((t: any) => {
      if (t?.schedule?.id) map.set(t.schedule.id, t);
    });
    return map;
  }, [tripHistoryData]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const loadMyAccount = useCallback(async () => {
    if (!getOperatorToken()) return;
    setLoadingWorkspace(true);
    try {
      const data = await webApi.getOperatorMe();
      setOperator(data.operator);
      setRoutes(data.routes);
      setRegisteredBuses(data.registeredBuses ?? []);
      setSeatTemplates(data.seatTemplates ?? []);
      setSchedules(data.schedules);
      setBookings(data.bookings);
      setSettlement(data.settlement);
      setFinancialOverview(data.financialOverview ?? null);
      setPaymentHistory(data.paymentHistory ?? []);
      setTripHistoryData(data.tripHistory ?? null);
      setLiveBuses(data.buses ?? []);
      setReviews(data.reviews ?? []);
      setAlerts(data.alerts ?? []);
      setLiabilities(data.liabilities ?? []);
      setUnrespondedAttentionCount(data.unrespondedAttentionCount ?? 0);

      if (data.registeredBuses?.length && !selectedRouteBusId) {
        const first = data.registeredBuses[0];
        setSelectedRouteBusId(first.id);
        setRouteBusQuery(`${first.busName} (${first.registrationNumber})`);
      }
      if (data.schedules?.length && !manifestScheduleId) {
        setManifestScheduleId(data.schedules[0].id);
      }
      webApi
        .getOperatorLiveTrips()
        .then((lt) => setLiveTripsMonitor(lt.liveTrips || []))
        .catch(() => {});
    } catch (err) {
      const apiErr = err as Error & { status?: number; code?: string };
      if (
        apiErr?.code === 'ACCOUNT_SUSPENDED' ||
        (apiErr?.status === 403 && /suspend/i.test(apiErr?.message || ''))
      ) {
        setNotice(
          apiErr.message ||
            'Account Suspended. Your account has been suspended. Please contact the administrator for assistance.'
        );
      }
      setOperatorToken(null);
      setTokenState(null);
      setOperator(null);
    } finally {
      setLoadingWorkspace(false);
    }
  }, [manifestScheduleId, selectedRouteBusId]);

  useEffect(() => {
    loadMyAccount();
  }, [loadMyAccount, token]);

  useEffect(() => {
    if (!token || section !== 'live-trips') return;
    const refreshLive = () => {
      webApi
        .getOperatorLiveTrips()
        .then((res) => setLiveTripsMonitor(res.liveTrips || []))
        .catch(() => {});
    };
    refreshLive();
    const id = window.setInterval(refreshLive, 5000);
    return () => window.clearInterval(id);
  }, [token, section]);

  const executeStartLiveTrip = async (s: any, reason?: string) => {
    setEarlySubmitting(true);
    try {
      await webApi.startOperatorTrip(s.id, reason);
      setEarlyModalTrip(null);
      setEarlyReasonText('');
      showToast(`Live Trip started for ${s.busNumber}! Passengers & Admin notified.`);
      await loadMyAccount();
    } catch (err) {
      showToast((err as Error).message || 'Could not start live trip.');
    } finally {
      setEarlySubmitting(false);
    }
  };

  const handleRequestStartLive = (s: any) => {
    const depMs = new Date(s.departureTime).getTime();
    if (Number.isFinite(depMs) && Date.now() < depMs) {
      setEarlyReasonText('');
      setEarlyModalTrip(s);
      return;
    }
    executeStartLiveTrip(s);
  };

  useEffect(() => {
    if (!manifestScheduleId || section !== 'bookings') return;
    webApi
      .getManifest(manifestScheduleId)
      .then(setManifest)
      .catch(() => {});
  }, [manifestScheduleId, section, schedules.length, bookings.length]);

  const currency = settlement?.currency || operator?.currency || 'INR';
  const commissionRatePct = settlement?.commissionRatePct ?? 10;

  const selectedRouteBus = useMemo(
    () => registeredBuses.find((b) => b.id === selectedRouteBusId) || null,
    [registeredBuses, selectedRouteBusId]
  );

  const runAutoEstimate = useCallback(
    async (
      orig: string,
      dest: string,
      coords?: {
        originLat?: number;
        originLng?: number;
        destLat?: number;
        destLng?: number;
      }
    ) => {
      if (
        !orig.trim() ||
        !dest.trim() ||
        orig.trim().toLowerCase() === dest.trim().toLowerCase()
      ) {
        return;
      }
      try {
        const res = await webApi.estimateRoute({
          origin: orig,
          destination: dest,
          ...(coords ?? routeCoords),
        });
        const e = res.estimate;
        setSuggestedRefFare(String(e.suggestedPrice));
        setRouteForm((prev) => ({
          ...prev,
          originTerminal: e.originTerminal,
          destinationTerminal: e.destinationTerminal,
          distanceKm: String(e.distanceKm),
          estimatedMinutes: String(e.estimatedMinutes),
          basePrice: prev.basePrice || String(e.suggestedPrice),
        }));
      } catch {
        // ignore
      }
    },
    [routeCoords]
  );

  useEffect(() => {
    if (operator?.accountStatus === 'active') {
      runAutoEstimate(originQuery, destQuery);
    }
  }, [originQuery, destQuery, runAutoEstimate, operator?.accountStatus]);

  const globalHits = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q) return [];
    const hits: { label: string; sub: string; action: () => void }[] = [];
    registeredBuses
      .filter((b) => `${b.busName} ${b.registrationNumber}`.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((b) =>
        hits.push({
          label: `Bus: ${b.busName}`,
          sub: `${b.registrationNumber} • ${b.totalSeats} seats`,
          action: () => {
            setSection('buses');
            setGlobalQuery('');
          },
        })
      );
    schedules
      .filter((s) => `${s.busNumber} ${s.origin} ${s.destination}`.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((s) =>
        hits.push({
          label: `Trip: ${s.origin} → ${s.destination}`,
          sub: `${s.busNumber} • ${new Date(s.departureTime).toLocaleDateString()}`,
          action: () => {
            setSection('schedules');
            setTripSearch(s.busNumber);
            setGlobalQuery('');
          },
        })
      );
    bookings
      .filter((b) => `${b.pnr} ${b.passengerName} ${b.passengerPhone}`.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((b) =>
        hits.push({
          label: `PNR ${b.pnr}: ${b.passengerName}`,
          sub: `${b.outbound.origin} → ${b.outbound.destination}`,
          action: () => {
            setSection('bookings');
            setBookingSearch(b.pnr);
            setGlobalQuery('');
          },
        })
      );
    return hits.slice(0, 8);
  }, [globalQuery, registeredBuses, schedules, bookings]);

  const handleCitySearch = async (q: string, side: 'origin' | 'dest') => {
    if (side === 'origin') {
      setOriginQuery(q);
      setShowOriginDrop(true);
    } else {
      setDestQuery(q);
      setShowDestDrop(true);
    }
    try {
      const res = await webApi.searchCities(q, 'area');
      if (side === 'origin') setOriginMatches(res.cities);
      else setDestMatches(res.cities);
    } catch {
      // ignore
    }
  };

  const selectArea = (item: AreaSuggestion, side: 'origin' | 'dest') => {
    const nextCoords =
      side === 'origin'
        ? { ...routeCoords, originLat: item.lat, originLng: item.lng }
        : { ...routeCoords, destLat: item.lat, destLng: item.lng };
    setRouteCoords(nextCoords);

    if (side === 'origin') {
      setOriginQuery(item.name);
      setShowOriginDrop(false);
      runAutoEstimate(item.name, destQuery, nextCoords);
    } else {
      setDestQuery(item.name);
      setShowDestDrop(false);
      runAutoEstimate(originQuery, item.name, nextCoords);
    }
  };

  useEffect(() => {
    const o = originQuery.trim();
    const d = destQuery.trim();
    if (!o && !d) return;
    let active = true;
    const timer = setTimeout(() => {
      webApi
        .getCorridorSuggestions(o, d)
        .then((res) => {
          if (active) setCorridorSugg(res);
        })
        .catch(() => {});
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [originQuery, destQuery]);

  const handleSignOut = () => {
    const activeTok = getOperatorToken();
    if (activeTok) {
      webApi.logoutSession(activeTok).catch(() => {});
    }
    setOperatorToken(null);
    setTokenState(null);
    setOperator(null);
    setRoutes([]);
    setRegisteredBuses([]);
    setSchedules([]);
    setBookings([]);
    setSettlement(null);
  };

  // --- AUTH GATE: FIRST SCREEN IS ALWAYS SIGNUP / LOGIN ---
  if (!token || !operator) {
    return (
      <OperatorAuthScreen
        onAuthenticated={(newTok, op) => {
          setTokenState(newTok);
          setOperator(op);
        }}
      />
    );
  }

  const isApproved =
    operator.accountStatus === 'active' && operator.verified === true;

  // --- PROTECTED KYC PENDING LOCK SCREEN ---
  if (!isApproved) {
    return (
      <div className="auth-screen">
        <div className="auth-card" style={{ maxWidth: 680 }}>
          <div className="toolbar-line">
            <div className="brand-wrap" style={{ borderBottom: 'none', paddingBottom: 0 }}>
              <img
              src="/safargo-logo.png"
              alt="SafarGo"
              style={{ width: 38, height: 38, borderRadius: 10, objectFit: 'cover', flexShrink: 0 }}
            />
              <div>
                <h2 style={{ margin: 0 }}>{operator.name}</h2>
                <span className="muted">
                  Account: {operator.loginEmail} • License: {operator.licenseNumber}
                </span>
              </div>
            </div>
            <button className="btn-outline" onClick={handleSignOut}>
              <LogOut size={14} /> Sign Out
            </button>
          </div>

          <div className="lock-gate">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <ShieldAlert size={28} color="#B45309" />
              <div>
                <h3 style={{ margin: 0, color: '#78350F' }}>
                  Account Status: {(operator.accountStatus || 'pending').toUpperCase()}
                </h3>
                <p className="muted" style={{ color: '#92400E' }}>
                  {operator.accountStatus === 'suspended'
                    ? 'Your operator account has been suspended by the platform administrator.'
                    : 'Your company application is under verification. Bus registration, routes, trips, and Mobile GPS will unlock automatically once approved.'}
                </p>
              </div>
            </div>

            <div className="lock-steps">
              <div className="lock-step">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={16} color="#10B981" />
                  <strong>1. Account Created</strong>
                </div>
                <p className="muted">
                  {operator.name} ({operator.code})
                </p>
              </div>
              <div className="lock-step">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Lock size={16} color="#D97706" />
                  <strong>2. Approval Pending</strong>
                </div>
                <p className="muted">Under review by SafarGo verification team</p>
              </div>
              <div className="lock-step">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Lock size={16} color="#64748B" />
                  <strong>3. Protected Workspace</strong>
                </div>
                <p className="muted">Fleet, Routes, Trips &amp; GPS locked</p>
              </div>
            </div>

            <button className="btn-primary" onClick={loadMyAccount}>
              <RefreshCw size={14} /> Check Approval Status
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- APPROVED OPERATOR ACTIONS ---
  const submitRouteWorkflow = async (saveAsDraft: boolean) => {
    try {
      const boardingPoints = [routeForm.originTerminal, ...extraBoarding].filter(Boolean);
      const droppingPoints = [routeForm.destinationTerminal, ...extraDropping].filter(Boolean);
      const shouldPublishTrips = !saveAsDraft && routeForm.autoPublishSchedule;
      const daysCount =
        routeRecurrenceMode === 'single' ? 1 : Number(routeForm.repeatDays) || 14;

      const res = await webApi.addRoute({
        origin: originQuery,
        originTerminal: routeForm.originTerminal,
        destination: destQuery,
        destinationTerminal: routeForm.destinationTerminal,
        originLat: routeCoords.originLat,
        originLng: routeCoords.originLng,
        destLat: routeCoords.destLat,
        destLng: routeCoords.destLng,
        distanceKm: Number(routeForm.distanceKm),
        estimatedMinutes: Number(routeForm.estimatedMinutes),
        basePrice: Number(routeForm.basePrice),
        stops: routeStops,
        boardingPoints,
        droppingPoints,
        busId: selectedRouteBus?.id,
        status: saveAsDraft ? 'draft' : 'published',
        autoPublishSchedule: shouldPublishTrips,
        busNumber:
          selectedRouteBus?.registrationNumber ||
          routeForm.busNumber ||
          `${operator.code}-${Math.floor(100 + Math.random() * 899)}`,
        busClass: selectedRouteBus?.category || routeForm.busClass,
        departureTime: routeForm.departureLocal
          ? new Date(routeForm.departureLocal).toISOString()
          : undefined,
        repeatDays: daysCount,
        weekdays: routeRecurrenceMode === 'weekdays' ? routeWeekdays : undefined,
      });

      showToast(
        saveAsDraft
          ? `Route ${res.route.origin} → ${res.route.destination} saved as draft.`
          : res.schedule
            ? `Route uploaded & published ${res.schedulesCreated ?? 1} trip(s) live for ${res.schedule.busNumber}!`
            : `Route ${res.route.origin} → ${res.route.destination} saved cleanly.`
      );
      await loadMyAccount();
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const exportManifestCsv = () => {
    if (!manifest) return;
    const rows = [
      ['PNR', 'Passenger Name', 'Phone', 'Seats', 'Boarding', 'Dropping', 'Status', 'Checked In'],
      ...manifest.passengers.map((p: any) => [
        p.pnr,
        p.passengerName,
        p.passengerPhone,
        (p.seats || []).join('; '),
        p.boardingPoint || manifest.schedule.originTerminal,
        p.droppingPoint || manifest.schedule.destinationTerminal,
        p.status,
        p.checkedIn ? 'Yes' : 'Pending',
      ]),
    ];
    const csv = rows
      .map((r: string[]) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `manifest-${manifest.schedule.busNumber}-${manifest.schedule.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const navGroups: {
    group: string;
    items: { id: OpSection; label: string; icon: React.ReactNode; badge?: number }[];
  }[] = [
    {
      group: 'Operations',
      items: [
        { id: 'overview', label: 'Control Dashboard', icon: <Navigation size={17} /> },
        {
          id: 'buses',
          label: 'Fleet & Buses',
          icon: <Grid size={17} />,
          badge: registeredBuses.length || undefined,
        },
        { id: 'routes', label: 'Routes & Stops', icon: <MapPin size={17} /> },
        {
          id: 'schedules',
          label: 'Trips & Inventory',
          icon: <Bus size={17} />,
          badge: schedules.length || undefined,
        },
        {
          id: 'live-trips',
          label: 'Live Dispatch',
          icon: <Navigation size={17} />,
          badge: liveTripsMonitor.length || undefined,
        },
      ],
    },
    {
      group: 'Passengers & Boarding',
      items: [
        {
          id: 'bookings',
          label: 'Bookings & Check-In',
          icon: <TicketCheck size={17} />,
          badge: bookings.filter((b) => b.status === 'PENDING_OPERATOR').length || undefined,
        },
      ],
    },
    {
      group: 'Finance & Quality',
      items: [
        { id: 'settlements', label: 'Earnings & Payouts', icon: <DollarSign size={17} /> },
        {
          id: 'reviews',
          label: 'Passenger Reviews',
          icon: <Star size={17} />,
          badge: unrespondedAttentionCount || undefined,
        },
        { id: 'profile', label: 'Company & KYC', icon: <User size={17} /> },
        { id: 'help', label: 'Support Desk', icon: <HelpCircle size={17} /> },
      ],
    },
  ];

  const allNavItems = navGroups.flatMap((g) =>
    g.items.map((item) => ({ ...item, group: g.group }))
  );
  const currentNavMeta = allNavItems.find((n) => n.id === section) || allNavItems[0];

  const pendingApprovals = bookings.filter((b) => b.status === 'PENDING_OPERATOR');
  const recentBookings = bookings.slice(0, 5);
  const upcomingTrips = [...schedules]
    .filter((s) => s.status !== 'cancelled' && s.tripStatus !== 'draft')
    .sort(
      (a, b) =>
        new Date(a.departureTime).getTime() - new Date(b.departureTime).getTime()
    )
    .slice(0, 5);

  const routePreviewPoints = [
    ...(routeCoords.originLat && routeCoords.originLng
      ? [
          {
            lat: routeCoords.originLat,
            lng: routeCoords.originLng,
            label: originQuery,
            role: 'origin' as const,
          },
        ]
      : []),
    ...(routeCoords.destLat && routeCoords.destLng
      ? [
          {
            lat: routeCoords.destLat,
            lng: routeCoords.destLng,
            label: destQuery,
            role: 'destination' as const,
          },
        ]
      : []),
  ];

  const filteredTrips = schedules.filter((s) => {
    const hist = tripCategoryMap.get(s.id);
    const cat = hist?.category || (s.tripStatus === 'draft' ? 'draft' : 'upcoming');
    const statusMatch =
      tripStatusFilter === 'all' ||
      (tripStatusFilter === 'published' && s.tripStatus !== 'draft' && s.status !== 'cancelled') ||
      (tripStatusFilter === 'draft' && s.tripStatus === 'draft') ||
      cat === tripStatusFilter;
    const q = tripSearch.trim().toLowerCase();
    const textMatch =
      !q ||
      `${s.busNumber} ${s.busName} ${s.origin} ${s.destination}`
        .toLowerCase()
        .includes(q);
    return statusMatch && textMatch;
  });

  const filteredBookings = bookings.filter((b) => {
    const statusOk =
      bookingStatusFilter === 'ALL' || b.status === bookingStatusFilter;
    const q = bookingSearch.trim().toLowerCase();
    const textOk =
      !q ||
      `${b.pnr} ${b.passengerName} ${b.passengerPhone} ${b.outbound.origin} ${b.outbound.destination}`
        .toLowerCase()
        .includes(q);
    return statusOk && textOk;
  });

  return (
    <div className="saas-layout">
      {notice && (
        <div className="toast-banner">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice('')}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#94A3B8',
              cursor: 'pointer',
              fontWeight: 700,
            }}
          >
            ✕
          </button>
        </div>
      )}

      {mobileMenuOpen && (
        <div
          className="mobile-backdrop"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      <aside
        className={`sidebar ${sidebarCollapsed ? 'collapsed' : ''} ${
          mobileMenuOpen ? 'mobile-open' : ''
        }`}
      >
        <div className="sidebar-head">
          <div className="brand-wrap">
            <img
              src="/safargo-logo.png"
              alt="SafarGo"
              style={{ width: 38, height: 38, borderRadius: 10, objectFit: 'cover', flexShrink: 0 }}
            />
            {!sidebarCollapsed && (
              <div style={{ minWidth: 0 }}>
                <h1>{operator.name}</h1>
                <span>SafarGo Operator Suite</span>
              </div>
            )}
          </div>
          <button
            type="button"
            className="collapse-btn"
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => {
              setSidebarCollapsed((v) => !v);
              setMobileMenuOpen(false);
            }}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>
        </div>

        <div className="nav-scroll">
          {navGroups.map((grp) => (
            <div key={grp.group}>
              {!sidebarCollapsed && <div className="nav-group-label">{grp.group}</div>}
              <nav className="nav-list">
                {grp.items.map((item) => (
                  <button
                    key={item.id}
                    title={item.label}
                    className={`nav-item ${section === item.id ? 'active' : ''}`}
                    onClick={() => {
                      setSection(item.id);
                      setMobileMenuOpen(false);
                    }}
                  >
                    <span className="nav-left">
                      {item.icon}
                      {!sidebarCollapsed && <span>{item.label}</span>}
                    </span>
                    {!sidebarCollapsed && item.badge ? (
                      <span className="nav-badge">{item.badge}</span>
                    ) : null}
                  </button>
                ))}
              </nav>
            </div>
          ))}
        </div>

        {!sidebarCollapsed && (
          <div className="sidebar-profile">
            <div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {operator.loginEmail}
            </div>
            <div style={{ color: '#94A3B8', marginTop: 2 }}>
              License: {operator.licenseNumber}
            </div>
            <div
              style={{
                marginTop: 10,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span className="pill green">VERIFIED</span>
              <button
                onClick={handleSignOut}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#F87171',
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontSize: 12,
                }}
              >
                Sign Out
              </button>
            </div>
          </div>
        )}
      </aside>

      <div className="content-area">
        <header className="topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button
              type="button"
              className="icon-pill-btn mobile-nav-trigger"
              onClick={() => setMobileMenuOpen((v) => !v)}
              title="Menu"
            >
              <Menu size={18} />
            </button>
            <div className="topbar-left">
              <div className="breadcrumb-row">
                <span>SafarGo Operator</span>
                <ChevronRight size={12} />
                <span>{currentNavMeta.group}</span>
                <ChevronRight size={12} />
                <span style={{ color: 'var(--primary-dark)' }}>{currentNavMeta.label}</span>
              </div>
              <h2>{currentNavMeta.label}</h2>
            </div>
          </div>

          <div className="topbar-right">
            <div className="global-search-box">
              <Search size={14} className="global-search-icon" />
              <input
                placeholder="Search buses, routes, PNR..."
                value={globalQuery}
                onChange={(e) => setGlobalQuery(e.target.value)}
              />
              {globalHits.length > 0 && (
                <div className="global-search-drop">
                  {globalHits.map((h, i) => (
                    <button
                      type="button"
                      key={i}
                      className="auto-item"
                      onClick={h.action}
                    >
                      <strong>{h.label}</strong>
                      <div className="muted">{h.sub}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              className="btn-outline"
              style={{ borderColor: '#0F766E', color: '#0F766E', fontWeight: 700 }}
              onClick={() => setQrScannerOpen(true)}
            >
              <QrCode size={14} /> Passenger Check-in / Scan QR
            </button>

            <button
              type="button"
              className="btn-outline"
              onClick={() => setSection('buses')}
            >
              <Plus size={14} /> Add Bus
            </button>

            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                setEditingTrip(null);
                setWizardPreRouteId(null);
                setWizardPreBusId(null);
                setWizardOpen(true);
              }}
            >
              <Plus size={14} /> Create Trip
            </button>

            <button
              type="button"
              className="icon-pill-btn"
              onClick={loadMyAccount}
              disabled={loadingWorkspace}
              title={loadingWorkspace ? 'Syncing Live Data...' : 'Sync Live Data'}
            >
              <RefreshCw size={16} className={loadingWorkspace ? 'spin' : ''} />
            </button>

            <div className="popover-menu">
              <button
                type="button"
                className="icon-pill-btn"
                title="Notifications"
                onClick={() => {
                  setShowNotifs((v) => !v);
                  setShowProfileMenu(false);
                }}
              >
                <Bell size={16} />
                {(pendingApprovals.length > 0 || recentBookings.length > 0) && (
                  <span className="notif-dot" />
                )}
              </button>
              {showNotifs && (
                <div className="popover-panel">
                  <div className="toolbar-line" style={{ marginBottom: 8 }}>
                    <strong style={{ fontSize: 13 }}>Operational Alerts</strong>
                    <span className="pill">{currency}</span>
                  </div>
                  <div className="mini-list">
                    {pendingApprovals.length > 0 && (
                      <div className="mini-item">
                        <strong>{pendingApprovals.length} pending booking(s)</strong> require operator confirmation.
                      </div>
                    )}
                    {recentBookings.slice(0, 3).map((bk) => (
                      <div key={bk.id} className="mini-item">
                        <strong>{bk.pnr}</strong> • {bk.passengerName} ({bk.outbound.seats.join(', ')})
                        <div className="muted">
                          {currency} {bk.totalPaid} • {bk.status}
                        </div>
                      </div>
                    ))}
                    {recentBookings.length === 0 && pendingApprovals.length === 0 && (
                      <p className="muted">No operational alerts yet.</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="popover-menu">
              <button
                type="button"
                className="icon-pill-btn"
                title="Operator Profile"
                onClick={() => {
                  setShowProfileMenu((v) => !v);
                  setShowNotifs(false);
                }}
              >
                <User size={16} />
              </button>
              {showProfileMenu && (
                <div className="popover-panel" style={{ width: 250 }}>
                  <strong style={{ fontSize: 13.5 }}>{operator.name}</strong>
                  <div className="muted">{operator.loginEmail}</div>
                  <div className="muted" style={{ marginBottom: 10 }}>
                    {operator.hqCity || 'Hyderabad'} • Currency {currency}
                  </div>
                  <button
                    type="button"
                    className="btn-sm red"
                    style={{ width: '100%', justifyContent: 'center' }}
                    onClick={handleSignOut}
                  >
                    <LogOut size={12} /> Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="main-container">
          <div className="dash-stack">
            {unrespondedAttentionCount > 0 && (
              <div
                className="card"
                style={{
                  borderColor: '#EF4444',
                  background: '#FEF2F2',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '12px 18px',
                }}
              >
                <div style={{ fontSize: 13.5, color: '#991B1B', fontWeight: 700 }}>
                  ⚠️ Urgent Action Required: {unrespondedAttentionCount} low-rating (1★/2★) or flagged passenger review(s) await your response ASAP — SafarGo emails escalations automatically if left unresponded.
                </div>
                <button
                  type="button"
                  className="btn-sm red"
                  onClick={() => setSection('reviews')}
                >
                  Respond Now →
                </button>
              </div>
            )}

            {/* 1. DASHBOARD & QUICK START */}
            {section === 'overview' && (
              <div className="dash-stack anim-in">
                <div className="exec-command-banner">
                  <div style={{ flex: '1 1 360px' }}>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        background: 'rgba(94, 234, 212, 0.14)',
                        border: '1px solid rgba(94, 234, 212, 0.3)',
                        borderRadius: 99,
                        padding: '4px 12px',
                        fontSize: 11,
                        fontWeight: 800,
                        color: '#5EEAD4',
                        letterSpacing: '0.04em',
                      }}
                    >
                      FLEET COMMAND CENTER • {operator.code}
                    </div>
                    <h3 style={{ margin: '10px 0 4px', fontSize: 22, fontWeight: 800, color: '#FFFFFF' }}>
                      {operator.name} Operations Overview
                    </h3>
                    <p style={{ margin: 0, fontSize: 13, color: '#CBD5E1' }}>
                      Manage live dispatches, inspect seat occupancy, scan passenger passes, and track settlements in real time.
                    </p>
                    <div className="exec-stat-strip">
                      <div className="exec-stat-tile">
                        <span>Today Departures</span>
                        <strong>{schedules.filter((s) => s.departureTime?.slice(0, 10) === new Date().toISOString().slice(0, 10)).length}</strong>
                      </div>
                      <div className="exec-stat-tile">
                        <span>Live Active</span>
                        <strong>{liveTripsMonitor.length}</strong>
                      </div>
                      <div className="exec-stat-tile">
                        <span>Completed</span>
                        <strong>{schedules.filter((s) => s.lifecycleState === 'completed' || s.status === 'completed').length}</strong>
                      </div>
                      <div className="exec-stat-tile">
                        <span>Total Fleet</span>
                        <strong>{registeredBuses.length}</strong>
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gap: 10, minWidth: 220 }}>
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ justifyContent: 'center', padding: '12px 18px', fontSize: 13.5 }}
                      onClick={() => {
                        setEditingTrip(null);
                        setWizardOpen(true);
                      }}
                    >
                      <Plus size={15} /> Launch Guided Trip Wizard
                    </button>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn-glass"
                        style={{ flex: 1 }}
                        onClick={() => setSection('buses')}
                      >
                        Fleet ({registeredBuses.length})
                      </button>
                      <button
                        type="button"
                        className="btn-glass"
                        style={{ flex: 1 }}
                        onClick={() => setSection('routes')}
                      >
                        Routes ({routes.length})
                      </button>
                    </div>
                  </div>
                </div>

                {/* Quick Dispatch & Live Operations Command Bar */}
                <div className="quick-dispatch-grid">
                  <button
                    type="button"
                    className="quick-dispatch-tile"
                    onClick={() => setSection('live-trips')}
                  >
                    <div className="quick-dispatch-icon">
                      <Navigation size={18} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: 13 }}>Start / Track Live Trips</div>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {liveTripsMonitor.length} live trip(s) in progress
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="quick-dispatch-tile"
                    onClick={() => setSection('bookings')}
                  >
                    <div className="quick-dispatch-icon" style={{ background: '#e0f2fe', color: '#0369a1' }}>
                      <QrCode size={18} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: 13 }}>Passenger Check-in &amp; QR</div>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        Scan passes &amp; open manifests
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="quick-dispatch-tile"
                    onClick={() => setSection('schedules')}
                  >
                    <div className="quick-dispatch-icon" style={{ background: '#fef3c7', color: '#92400e' }}>
                      <Bus size={18} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: 13 }}>Manage Schedules &amp; Seats</div>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {schedules.length} total trips • {upcomingTrips.length} published
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="quick-dispatch-tile"
                    onClick={() => setSection('settlements')}
                  >
                    <div className="quick-dispatch-icon" style={{ background: '#dcfce7', color: '#166534' }}>
                      <DollarSign size={18} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: 13 }}>Earnings &amp; Statements</div>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        Download PDF / CSV payout ledger
                      </div>
                    </div>
                  </button>
                </div>

                {settlement && (
                  <div className="kpi-grid">
                    <div className="kpi card">
                      <div className="kpi-head">
                        <span>My Active Routes</span>
                        <div className="kpi-icon-box">
                          <MapPin size={17} />
                        </div>
                      </div>
                      <strong className="num">{routes.length}</strong>
                      <div className="muted">{registeredBuses.length} registered buses</div>
                    </div>
                    <div className="kpi card">
                      <div className="kpi-head">
                        <span>My Active Trips</span>
                        <div className="kpi-icon-box">
                          <Bus size={17} />
                        </div>
                      </div>
                      <strong className="num">{schedules.length}</strong>
                      <div className="muted">
                        {upcomingTrips.length} published upcoming
                      </div>
                    </div>
                    <div className="kpi card">
                      <div className="kpi-head">
                        <span>Gross Ticket Sales</span>
                        <div className="kpi-icon-box">
                          <TrendingUp size={17} />
                        </div>
                      </div>
                      <strong className="num">
                        {currency} {settlement.grossSales}
                      </strong>
                      <div className="muted">
                        {settlement.bookingCount} confirmed bookings
                      </div>
                    </div>
                    <div className="kpi card accent">
                      <div className="kpi-head">
                        <span>Net Settlement</span>
                        <div className="kpi-icon-box">
                          <DollarSign size={17} />
                        </div>
                      </div>
                      <strong className="num">
                        {currency} {settlement.netSettlement}
                      </strong>
                      <div className="muted" style={{ color: '#99F6E4' }}>
                        After {commissionRatePct}% platform fee
                      </div>
                    </div>
                  </div>
                )}

                {/* Analytics Chart + Activity Feed */}
                <div className="overview-split">
                  <div className="card">
                    <div className="toolbar-line">
                      <div>
                        <h3>Trip Revenue Performance</h3>
                        <p className="muted">
                          Live gross sales vs net operator earnings across scheduled departures ({currency})
                        </p>
                      </div>
                      <span className="pill teal">{currency} Live Ledger</span>
                    </div>

                    {!settlement?.tripBreakdown?.length ? (
                      <div className="empty-box" style={{ marginTop: 14 }}>
                        <TrendingUp size={22} color="#64748B" />
                        <div>
                          <strong>No trip revenue data yet</strong>
                          <p className="muted">
                            Publish your first trip in the Guided Trip Planner to track per-trip seat sales and revenue trends.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="svg-chart-wrap">
                        {(() => {
                          const chartRows = settlement.tripBreakdown.slice(0, 6);
                          const maxVal = Math.max(
                            1,
                            ...chartRows.map((r: any) => Number(r.grossSales) || 0)
                          );
                          const w = Math.max(460, chartRows.length * 86);
                          return (
                            <svg width={w} height={190} viewBox={`0 0 ${w} 190`}>
                              {chartRows.map((r: any, idx: number) => {
                                const x = 18 + idx * 82;
                                const gH = Math.round(((r.grossSales || 0) / maxVal) * 110);
                                const nH = Math.round(((r.netPayout || 0) / maxVal) * 110);
                                return (
                                  <g key={r.scheduleId}>
                                    <rect
                                      x={x}
                                      y={135 - gH}
                                      width={24}
                                      height={Math.max(4, gH)}
                                      rx={6}
                                      fill="#CBD5E1"
                                    />
                                    <rect
                                      x={x + 28}
                                      y={135 - nH}
                                      width={24}
                                      height={Math.max(4, nH)}
                                      rx={6}
                                      fill="#0F766E"
                                    />
                                    <text
                                      x={x + 26}
                                      y={155}
                                      textAnchor="middle"
                                      fontSize={10.5}
                                      fontWeight={700}
                                      fill="#334155"
                                    >
                                      {r.busNumber}
                                    </text>
                                    <text
                                      x={x + 26}
                                      y={170}
                                      textAnchor="middle"
                                      fontSize={10}
                                      fill="#64748B"
                                    >
                                      {currency} {r.netPayout}
                                    </text>
                                  </g>
                                );
                              })}
                            </svg>
                          );
                        })()}
                        <div className="chip-row" style={{ marginTop: 4 }}>
                          <span className="pill">Grey: Gross Sales</span>
                          <span className="pill teal">Teal: Net Operator Payout</span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="card">
                    <div className="toolbar-line" style={{ marginBottom: 10 }}>
                      <div>
                        <h3>Upcoming Departures &amp; Activity</h3>
                        <p className="muted">Next live schedules &amp; latest bookings</p>
                      </div>
                      <button
                        className="btn-outline"
                        onClick={() => setSection('bookings')}
                      >
                        View All
                      </button>
                    </div>
                    <div className="mini-list">
                      {upcomingTrips.slice(0, 3).map((t) => (
                        <div key={t.id} className="mini-item toolbar-line">
                          <div>
                            <strong>
                              {t.busNumber} • {t.origin} → {t.destination}
                            </strong>
                            <div className="muted">
                              {new Date(t.departureTime).toLocaleString()}
                            </div>
                          </div>
                          <span className="pill green num">
                            {t.availableSeats}/{t.totalSeats} left
                          </span>
                        </div>
                      ))}
                      {recentBookings.slice(0, 2).map((bk) => (
                        <div key={bk.id} className="mini-item toolbar-line">
                          <div>
                            <strong>
                              {bk.pnr} • {bk.passengerName}
                            </strong>
                            <div className="muted">
                              Seats {bk.outbound.seats.join(', ')} • {bk.status}
                            </div>
                          </div>
                          <strong>
                            {currency} {bk.totalPaid}
                          </strong>
                        </div>
                      ))}
                      {upcomingTrips.length === 0 && recentBookings.length === 0 && (
                        <p className="muted">
                          No departures or bookings yet. Register a bus and create your first trip.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Registered Fleet Vehicles + Current Status */}
                <div className="card">
                  <div className="toolbar-line">
                    <div>
                      <h3>My Registered Buses &amp; Live Trip Status</h3>
                      <p className="muted">
                        Click a vehicle or active trip to inspect its planned route and real GPS telemetry on the map below.
                      </p>
                    </div>
                    <button className="btn-outline" onClick={() => setSection('buses')}>
                      <Grid size={13} /> Manage Buses &amp; Layouts
                    </button>
                  </div>

                  {registeredBuses.length === 0 ? (
                    <div className="empty-box" style={{ marginTop: 10 }}>
                      <Bus size={22} color="#64748B" />
                      <div>
                        <strong>No registered buses yet</strong>
                        <p className="muted">
                          Register your buses once with custom seat layouts, decks, and amenities in My Buses &amp; Seat Layouts.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <table className="data-table" style={{ marginTop: 10 }}>
                      <thead>
                        <tr>
                          <th>Bus Name &amp; Plate</th>
                          <th>Category &amp; Layout</th>
                          <th>Capacity</th>
                          <th>Current / Upcoming Trip</th>
                          <th>GPS Status</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {registeredBuses.map((bus) => {
                          const assignedTrip = schedules.find(
                            (s) =>
                              (s.busId === bus.id || s.busNumber === bus.registrationNumber) &&
                              s.status !== 'cancelled' &&
                              s.tripStatus !== 'draft'
                          );
                          const liveInfo = assignedTrip
                            ? liveBuses.find((lb) => lb.scheduleId === assignedTrip.id)
                            : undefined;
                          const isLiveGps = liveInfo?.gpsSource === 'live_device';

                          return (
                            <tr key={bus.id}>
                              <td>
                                <strong>{bus.busName}</strong>
                                <div className="muted">{bus.registrationNumber}</div>
                              </td>
                              <td>
                                {bus.category} • {bus.acType} {bus.coachType}
                                <div className="muted">
                                  {bus.layoutPreset}
                                  {bus.hasUpperDeck ? ' (2 Decks)' : ''}
                                </div>
                              </td>
                              <td>
                                <span className="pill">{bus.totalSeats} seats</span>
                              </td>
                              <td>
                                {assignedTrip ? (
                                  <div>
                                    <strong>
                                      {assignedTrip.origin} → {assignedTrip.destination}
                                    </strong>
                                    <div className="muted">
                                      {new Date(assignedTrip.departureTime).toLocaleString()}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="muted">Standby / No trip assigned</span>
                                )}
                              </td>
                              <td>
                                <span
                                  className={`pill ${
                                    isLiveGps ? 'green' : assignedTrip ? 'amber' : ''
                                  }`}
                                >
                                  {isLiveGps
                                    ? 'LIVE'
                                    : assignedTrip
                                      ? 'LOCATION PENDING'
                                      : 'IDLE'}
                                </span>
                              </td>
                              <td>
                                {assignedTrip ? (
                                  <button
                                    className="btn-outline"
                                    onClick={() => setRadarScheduleId(assignedTrip.id)}
                                  >
                                    Show on Map
                                  </button>
                                ) : (
                                  <button
                                    className="btn-outline"
                                    onClick={() => {
                                      setWizardPreBusId(bus.id);
                                      setEditingTrip(null);
                                      setWizardOpen(true);
                                    }}
                                  >
                                    Assign Trip
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                <LiveFleetMap
                  filterOperatorId={operator.id}
                  selectedScheduleId={radarScheduleId}
                />
              </div>
            )}

            {/* 1B. MY BUSES & VISUAL SEAT DESIGNER */}
            {section === 'buses' && (
              <BusDesigner
                operator={operator}
                buses={registeredBuses}
                seatTemplates={seatTemplates}
                currency={currency}
                onRefresh={loadMyAccount}
                onNotice={showToast}
              />
            )}

            {/* 2. ROUTES & AREA AUTO-KM (ADVANCED SPLIT STUDIO) */}
            {section === 'routes' && (
              <div className="dash-stack anim-in">
                <div className="route-studio-grid">
                  <div className="card form-card">
                    <div className="toolbar-line">
                      <div>
                        <h3>Route Planner &amp; Area Auto-KM</h3>
                        <p className="muted">
                          Worldwide autocomplete, automatic road KM &amp; travel time, multi-stop planner, bus seat-capacity binding, and recurring schedules.
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => setSection('buses')}
                      >
                        <Plus size={13} /> Add New Bus Config
                      </button>
                    </div>

                  {/* Step 1: Registered Bus Selection (Autocomplete) */}
                  <div className="auto-wrap">
                    <label className="mini-label">
                      Assigned Vehicle (Select Registered Bus)
                    </label>
                    <input
                      placeholder="Type bus name or plate # to select from registered fleet..."
                      value={routeBusQuery}
                      onFocus={() => setShowBusDrop(true)}
                      onChange={(e) => {
                        setRouteBusQuery(e.target.value);
                        setShowBusDrop(true);
                      }}
                    />
                    {showBusDrop && registeredBuses.length > 0 && (
                      <div className="auto-drop">
                        {registeredBuses
                          .filter(
                            (b) =>
                              !routeBusQuery.trim() ||
                              `${b.busName} ${b.registrationNumber} ${b.category}`
                                .toLowerCase()
                                .includes(routeBusQuery.toLowerCase())
                          )
                          .map((b) => (
                            <button
                              type="button"
                              key={b.id}
                              className="auto-item"
                              onClick={() => {
                                setSelectedRouteBusId(b.id);
                                setRouteBusQuery(`${b.busName} (${b.registrationNumber})`);
                                setRouteForm((p) => ({
                                  ...p,
                                  busNumber: b.registrationNumber,
                                  busClass: b.category,
                                }));
                                setShowBusDrop(false);
                              }}
                            >
                              <strong>{b.busName}</strong> ({b.registrationNumber}) —{' '}
                              {b.category} • <strong>{b.totalSeats} seats</strong> (
                              {b.layoutPreset})
                            </button>
                          ))}
                      </div>
                    )}
                    {selectedRouteBus && (
                      <div className="capacity-readout" style={{ marginTop: 8 }}>
                        <Bus size={15} color="#0F766E" />
                        <span>
                          Loaded Layout: <strong>{selectedRouteBus.busName}</strong> •{' '}
                          <strong>{selectedRouteBus.totalSeats} seats</strong> •{' '}
                          {selectedRouteBus.layoutPreset}
                          {selectedRouteBus.hasUpperDeck ? ' (Lower + Upper Deck)' : ''}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Step 2: Origin & Destination Worldwide Autocomplete */}
                  <div className="row-2">
                    <div className="auto-wrap">
                      <label className="mini-label">Origin / Pickup Area</label>
                      <input
                        placeholder="Search any area or city worldwide..."
                        value={originQuery}
                        onFocus={() => handleCitySearch(originQuery, 'origin')}
                        onChange={(e) => handleCitySearch(e.target.value, 'origin')}
                        required
                      />
                      {showOriginDrop && originMatches.length > 0 && (
                        <div className="auto-drop">
                          {originMatches.map((c, idx) => (
                            <button
                              type="button"
                              key={`${c.name}-${idx}`}
                              className="auto-item"
                              onClick={() => selectArea(c, 'origin')}
                            >
                              <strong>{c.name}</strong>
                              {c.state ? `, ${c.state}` : ''}
                              {c.country ? ` (${c.country})` : ''} — {c.defaultTerminal}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="auto-wrap">
                      <label className="mini-label">Destination / Drop Area</label>
                      <input
                        placeholder="Search any area or city worldwide..."
                        value={destQuery}
                        onFocus={() => handleCitySearch(destQuery, 'dest')}
                        onChange={(e) => handleCitySearch(e.target.value, 'dest')}
                        required
                      />
                      {showDestDrop && destMatches.length > 0 && (
                        <div className="auto-drop">
                          {destMatches.map((c, idx) => (
                            <button
                              type="button"
                              key={`${c.name}-${idx}`}
                              className="auto-item"
                              onClick={() => selectArea(c, 'dest')}
                            >
                              <strong>{c.name}</strong>
                              {c.state ? `, ${c.state}` : ''}
                              {c.country ? ` (${c.country})` : ''} — {c.defaultTerminal}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Pickup & Drop Locations (Primary + Additional) */}
                  <div className="row-2">
                    <div>
                      <label className="mini-label">Main Pickup Terminal</label>
                      <input
                        placeholder="Pickup Terminal"
                        value={routeForm.originTerminal}
                        onChange={(e) =>
                          setRouteForm({ ...routeForm, originTerminal: e.target.value })
                        }
                      />
                      <div className="chip-row" style={{ marginTop: 6 }}>
                        {extraBoarding.map((pt, i) => (
                          <span key={i} className="pill">
                            {pt}{' '}
                            <button
                              type="button"
                              className="inline-x"
                              onClick={() =>
                                setExtraBoarding((p) => p.filter((_, idx) => idx !== i))
                              }
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                      <div className="inline-edit" style={{ marginTop: 6 }}>
                        <input
                          placeholder="Add additional pickup point..."
                          value={boardingInput}
                          onChange={(e) => setBoardingInput(e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (boardingInput.trim()) {
                              setExtraBoarding((p) => [...p, boardingInput.trim()]);
                              setBoardingInput('');
                            }
                          }}
                        >
                          + Pickup
                        </button>
                      </div>
                      {corridorSugg.suggestedPickups.length > 0 && (
                        <div style={{ marginTop: 8 }}>
                          <span className="muted" style={{ fontSize: 11, display: 'block', marginBottom: 4 }}>
                            Smart pickup suggestions for {originQuery || 'origin'}:
                          </span>
                          <div className="chip-row">
                            {corridorSugg.suggestedPickups.slice(0, 12).map((loc) => {
                              const already =
                                extraBoarding.some((b) => b.toLowerCase() === loc.name.toLowerCase()) ||
                                routeForm.originTerminal.toLowerCase() === loc.name.toLowerCase();
                              return (
                                <button
                                  key={loc.id}
                                  type="button"
                                  className="btn-xs"
                                  style={{
                                    background: already ? '#CCFBF1' : '#F8FAFC',
                                    color: '#0F172A',
                                    borderColor: already ? '#0F766E' : '#CBD5E1',
                                  }}
                                  disabled={already}
                                  title={loc.landmark || loc.address}
                                  onClick={() =>
                                    setExtraBoarding((p) => (p.includes(loc.name) ? p : [...p, loc.name]))
                                  }
                                >
                                  {already ? '✓ ' : '+ '}
                                  {loc.name}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="mini-label">Main Drop Terminal</label>
                      <input
                        placeholder="Drop Terminal"
                        value={routeForm.destinationTerminal}
                        onChange={(e) =>
                          setRouteForm({
                            ...routeForm,
                            destinationTerminal: e.target.value,
                          })
                        }
                      />
                      <div className="chip-row" style={{ marginTop: 6 }}>
                        {extraDropping.map((pt, i) => (
                          <span key={i} className="pill">
                            {pt}{' '}
                            <button
                              type="button"
                              className="inline-x"
                              onClick={() =>
                                setExtraDropping((p) => p.filter((_, idx) => idx !== i))
                              }
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                      <div className="inline-edit" style={{ marginTop: 6 }}>
                        <input
                          placeholder="Add additional drop point..."
                          value={droppingInput}
                          onChange={(e) => setDroppingInput(e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (droppingInput.trim()) {
                              setExtraDropping((p) => [...p, droppingInput.trim()]);
                              setDroppingInput('');
                            }
                          }}
                        >
                          + Drop
                        </button>
                      </div>
                      {corridorSugg.suggestedDroppings.length > 0 && (
                        <div style={{ marginTop: 8 }}>
                          <span className="muted" style={{ fontSize: 11, display: 'block', marginBottom: 4 }}>
                            Smart dropping suggestions for {destQuery || 'destination'}:
                          </span>
                          <div className="chip-row">
                            {corridorSugg.suggestedDroppings.slice(0, 12).map((loc) => {
                              const already =
                                extraDropping.some((d) => d.toLowerCase() === loc.name.toLowerCase()) ||
                                routeForm.destinationTerminal.toLowerCase() === loc.name.toLowerCase();
                              return (
                                <button
                                  key={loc.id}
                                  type="button"
                                  className="btn-xs"
                                  style={{
                                    background: already ? '#CCFBF1' : '#F8FAFC',
                                    color: '#0F172A',
                                    borderColor: already ? '#0F766E' : '#CBD5E1',
                                  }}
                                  disabled={already}
                                  title={loc.landmark || loc.address}
                                  onClick={() =>
                                    setExtraDropping((p) => (p.includes(loc.name) ? p : [...p, loc.name]))
                                  }
                                >
                                  {already ? '✓ ' : '+ '}
                                  {loc.name}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Intermediate Stops (Add, Remove, Reorder) */}
                  <div className="stat-box">
                    <span className="stat-label">
                      Intermediate Stops ({routeStops.length}) — Add &amp; Reorder
                    </span>
                    {corridorSugg.suggestedIntermediateStops.length > 0 && (
                      <div style={{ marginTop: 6 }}>
                        <span className="muted" style={{ fontSize: 11, display: 'block', marginBottom: 4 }}>
                          Suggested corridor intermediate stops ({originQuery} → {destQuery}):
                        </span>
                        <div className="chip-row">
                          {corridorSugg.suggestedIntermediateStops.map((loc) => {
                            const already = routeStops.some(
                              (s) => s.terminal.toLowerCase() === loc.name.toLowerCase() || s.city.toLowerCase() === loc.city.toLowerCase()
                            );
                            return (
                              <button
                                key={loc.id}
                                type="button"
                                className="btn-xs"
                                disabled={already}
                                onClick={() =>
                                  setRouteStops((p) => [
                                    ...p,
                                    {
                                      city: loc.city,
                                      terminal: loc.name,
                                      timeOffsetMinutes: (p.length + 1) * 90,
                                      canBoard: loc.boardingEligible,
                                      canDrop: loc.droppingEligible,
                                      address: loc.address,
                                      landmark: loc.landmark,
                                    },
                                  ])
                                }
                              >
                                {already ? '✓ ' : '+ '}
                                {loc.city} ({loc.name})
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <div className="inline-edit" style={{ marginTop: 6 }}>
                      <input
                        placeholder="Stop City/Area"
                        value={stopDraft.city}
                        onChange={(e) => setStopDraft({ ...stopDraft, city: e.target.value })}
                      />
                      <input
                        placeholder="Stop Station/Terminal"
                        value={stopDraft.terminal}
                        onChange={(e) =>
                          setStopDraft({ ...stopDraft, terminal: e.target.value })
                        }
                      />
                      <input
                        type="number"
                        placeholder="+mins"
                        style={{ width: 90 }}
                        value={stopDraft.mins}
                        onChange={(e) => setStopDraft({ ...stopDraft, mins: e.target.value })}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!stopDraft.city.trim()) return;
                          setRouteStops((p) => [
                            ...p,
                            {
                              city: stopDraft.city.trim(),
                              terminal:
                                stopDraft.terminal.trim() ||
                                `${stopDraft.city.trim()} Stop`,
                              timeOffsetMinutes: Number(stopDraft.mins) || 60,
                            },
                          ]);
                          setStopDraft({ city: '', terminal: '', mins: '90' });
                        }}
                      >
                        Add Stop
                      </button>
                    </div>
                    {routeStops.length > 0 && (
                      <div className="mini-list" style={{ marginTop: 8 }}>
                        {routeStops.map((st, idx) => (
                          <div key={idx} className="mini-item toolbar-line">
                            <span>
                              <strong>{idx + 1}. {st.city}</strong> ({st.terminal}) • +
                              {st.timeOffsetMinutes} min
                            </span>
                            <div className="action-cell">
                              <button
                                type="button"
                                className="btn-outline"
                                disabled={idx === 0}
                                onClick={() =>
                                  setRouteStops((p) => {
                                    const arr = [...p];
                                    [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
                                    return arr;
                                  })
                                }
                              >
                                <ArrowUp size={12} />
                              </button>
                              <button
                                type="button"
                                className="btn-outline"
                                disabled={idx === routeStops.length - 1}
                                onClick={() =>
                                  setRouteStops((p) => {
                                    const arr = [...p];
                                    [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
                                    return arr;
                                  })
                                }
                              >
                                <ArrowDown size={12} />
                              </button>
                              <button
                                type="button"
                                className="btn-sm red"
                                onClick={() =>
                                  setRouteStops((p) => p.filter((_, i) => i !== idx))
                                }
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="three-col">
                    <div>
                      <label className="mini-label">
                        Default Trip Ticket Fare ({currency})
                      </label>
                      <input
                        placeholder={`Fare (${currency})`}
                        type="number"
                        value={routeForm.basePrice}
                        onChange={(e) =>
                          setRouteForm({ ...routeForm, basePrice: e.target.value })
                        }
                      />
                    </div>
                    <div>
                      <label className="mini-label">First Departure Date &amp; Time</label>
                      <input
                        type="datetime-local"
                        value={routeForm.departureLocal}
                        onChange={(e) =>
                          setRouteForm({ ...routeForm, departureLocal: e.target.value })
                        }
                      />
                    </div>
                    <div>
                      <label className="mini-label">Schedule Recurrence Mode</label>
                      <select
                        value={routeRecurrenceMode}
                        onChange={(e) => setRouteRecurrenceMode(e.target.value as any)}
                      >
                        <option value="daily">Daily Recurrence</option>
                        <option value="weekdays">Selected Weekdays</option>
                        <option value="single">Single Date Only</option>
                      </select>
                    </div>
                  </div>

                  {routeRecurrenceMode !== 'single' && (
                    <div className="row-2">
                      <div>
                        <label className="mini-label">Recurrence Window</label>
                        <select
                          value={routeForm.repeatDays}
                          onChange={(e) =>
                            setRouteForm({ ...routeForm, repeatDays: e.target.value })
                          }
                        >
                          <option value="7">Next 7 Days</option>
                          <option value="14">Next 14 Days</option>
                          <option value="30">Next 30 Days</option>
                        </select>
                      </div>
                      {routeRecurrenceMode === 'weekdays' && (
                        <div>
                          <label className="mini-label">Operating Weekdays</label>
                          <div className="chip-row">
                            {WEEKDAYS.map((w) => {
                              const on = routeWeekdays.includes(w.d);
                              return (
                                <button
                                  type="button"
                                  key={w.d}
                                  className={`chip ${on ? 'active' : ''}`}
                                  onClick={() =>
                                    setRouteWeekdays((p) =>
                                      on ? p.filter((x) => x !== w.d) : [...p, w.d]
                                    )
                                  }
                                >
                                  {w.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <label className="check-line">
                    <input
                      type="checkbox"
                      checked={routeForm.autoPublishSchedule}
                      onChange={(e) =>
                        setRouteForm({
                          ...routeForm,
                          autoPublishSchedule: e.target.checked,
                        })
                      }
                      style={{ width: 'auto' }}
                    />
                    <span>Immediately publish scheduled trips to SafarGo Passenger App</span>
                  </label>

                  <div className="toolbar-right">
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() => submitRouteWorkflow(true)}
                    >
                      Save Route Draft Only
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => submitRouteWorkflow(false)}
                    >
                      Save Route &amp; Publish Live
                    </button>
                  </div>
                </div>

                {/* Sticky Right Column: Route Telemetry & Corridor Map */}
                <div className="dash-stack sticky-col">
                  <div className="card form-card">
                    <h3>Live Corridor Telemetry &amp; Map</h3>
                    <div className="auto-metrics">
                      <div>
                        <span>Distance</span>
                        <strong>{routeForm.distanceKm} km</strong>
                      </div>
                      <div>
                        <span>Duration</span>
                        <strong>{routeForm.estimatedMinutes} min</strong>
                      </div>
                      <div>
                        <span>Ref Fare</span>
                        <strong>
                          {currency} {suggestedRefFare}
                        </strong>
                      </div>
                    </div>
                    {routePreviewPoints.length > 0 ? (
                      <RouteMapPreview points={routePreviewPoints} height={290} />
                    ) : (
                      <div className="empty-box">
                        <MapPin size={20} color="#64748B" />
                        <span className="muted">
                          Select origin &amp; destination suggestions to plot the live corridor map.
                        </span>
                      </div>
                    )}
                    <div className="mini-item">
                      <strong>Corridor Summary:</strong> {originQuery} → {destQuery}
                      <div className="muted">
                        Pickup: {routeForm.originTerminal} • Drop:{' '}
                        {routeForm.destinationTerminal}
                      </div>
                      <div className="muted">
                        Stops: {routeStops.length} • Selected Bus:{' '}
                        {selectedRouteBus
                          ? `${selectedRouteBus.busName} (${selectedRouteBus.totalSeats} seats)`
                          : 'Auto'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

                {/* Saved Routes Table (Route vs Trip Separation) */}
                <div className="card">
                  <h3>Saved Company Routes ({routes.length})</h3>
                  <p className="muted">
                    Routes store corridor, terminals &amp; stops cleanly. Schedule multiple trips or buses on any route below.
                  </p>
                  {routes.length === 0 ? (
                    <p className="muted">No saved routes yet.</p>
                  ) : (
                    <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Corridor &amp; Terminals</th>
                          <th>Stops</th>
                          <th>Distance / Time</th>
                          <th>Ref Fare</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {routes.map((r) => (
                          <tr key={r.id}>
                            <td>
                              <strong>
                                {r.origin} → {r.destination}
                              </strong>
                              <div className="muted">
                                {r.originTerminal} → {r.destinationTerminal}
                              </div>
                            </td>
                            <td>
                              {r.stops?.length ? `${r.stops.length} stop(s)` : 'Direct'}
                            </td>
                            <td>
                              {r.distanceKm} km • {r.estimatedMinutes} min
                            </td>
                            <td>
                              {currency} {r.basePrice}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn-outline"
                                onClick={() => {
                                  setWizardPreRouteId(r.id);
                                  setEditingTrip(null);
                                  setWizardOpen(true);
                                }}
                              >
                                <Calendar size={12} /> Schedule Trip
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 3. MY TRIPS, FARES & SEATS */}
            {section === 'schedules' && (
              <div className="card">
                <div className="toolbar">
                  <div>
                    <h3>My Trips, Seat Pricing &amp; Inventory ({filteredTrips.length})</h3>
                    <p className="muted">
                      Launch the guided Trip Wizard, customize seat-by-seat prices, visually block/unblock seats, or edit departures.
                    </p>
                  </div>
                  <div className="toolbar-right">
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() => setSection('buses')}
                    >
                      <Grid size={13} /> Manage Buses &amp; Seat Layouts
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => {
                        setEditingTrip(null);
                        setWizardPreRouteId(null);
                        setWizardOpen(true);
                      }}
                    >
                      <Plus size={14} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                      Create Trip (11-Step Wizard)
                    </button>
                  </div>
                </div>

                {/* Search & Status Filters */}
                <div className="toolbar" style={{ marginTop: 12, marginBottom: 12 }}>
                  <div className="inline-edit" style={{ maxWidth: 340, flex: 1 }}>
                    <Search size={15} color="#64748B" />
                    <input
                      placeholder="Filter trips by bus, origin, or destination..."
                      value={tripSearch}
                      onChange={(e) => setTripSearch(e.target.value)}
                    />
                  </div>
                  <div className="chip-row">
                    {(
                      [
                        { id: 'all', label: `All (${tripHistoryData?.counts?.all ?? schedules.length})` },
                        { id: 'upcoming', label: `Upcoming (${tripHistoryData?.counts?.upcoming ?? 0})` },
                        { id: 'ongoing', label: `Ongoing (${tripHistoryData?.counts?.ongoing ?? 0})` },
                        { id: 'completed', label: `Completed (${tripHistoryData?.counts?.completed ?? 0})` },
                        { id: 'cancelled', label: `Cancelled (${tripHistoryData?.counts?.cancelled ?? 0})` },
                        { id: 'expired', label: `Expired (${tripHistoryData?.counts?.expired ?? 0})` },
                        { id: 'draft', label: `Drafts (${tripHistoryData?.counts?.draft ?? 0})` },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        className={`chip ${tripStatusFilter === st.id ? 'active' : ''}`}
                        onClick={() => setTripStatusFilter(st.id)}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredTrips.length === 0 ? (
                  <div className="empty-box">
                    <Bus size={24} color="#64748B" />
                    <div>
                      <strong>No trips match these filters</strong>
                      <p className="muted">
                        Click "Create Trip" above to schedule a registered bus on a route with custom seat prices.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Vehicle &amp; Route</th>
                        <th>Departure</th>
                        <th>Seats (Avail/Total)</th>
                        <th>Base Fare ({currency})</th>
                        <th>Block Seats</th>
                        <th>Seat Pricing / Trip Controls</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredTrips.map((s) => {
                        const isDraft = s.tripStatus === 'draft';
                        const isCompleted =
                          s.lifecycleState === 'completed' ||
                          s.status === 'completed' ||
                          s.tripStatus === 'completed';
                        const seatPrices = s.seatPricing ? Object.values(s.seatPricing) as number[] : [];
                        const priceMin = seatPrices.length ? Math.min(...seatPrices) : s.price;
                        const priceMax = seatPrices.length ? Math.max(...seatPrices) : s.price;

                        return (
                          <tr key={s.id}>
                            <td
                              style={{ cursor: 'pointer' }}
                              onClick={() => {
                                setManifestScheduleId(s.id);
                                setSection('bookings');
                              }}
                              title="Open trip passenger list & QR check-in"
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <strong style={{ color: '#0F766E', textDecoration: 'underline' }}>
                                  {s.busNumber}
                                </strong>
                                <span
                                  className={`pill ${
                                    s.status === 'cancelled' || s.tripStatus === 'cancelled'
                                      ? 'red'
                                      : isCompleted
                                      ? 'navy'
                                      : s.lifecycleState === 'in_progress' || s.status === 'departed'
                                      ? 'teal'
                                      : isDraft
                                      ? 'amber'
                                      : 'green'
                                  }`}
                                >
                                  {s.status === 'cancelled' || s.tripStatus === 'cancelled'
                                    ? 'CANCELLED'
                                    : isCompleted
                                    ? 'COMPLETED'
                                    : s.lifecycleState === 'in_progress' || s.status === 'departed'
                                    ? 'LIVE'
                                    : s.lifecycleState === 'boarding'
                                    ? 'ONBOARDING'
                                    : isDraft
                                    ? 'DRAFT'
                                    : 'SCHEDULED'}
                                </span>
                              </div>
                              <div className="muted">
                                {s.busClass} • {s.origin} → {s.destination}
                              </div>
                              {s.stops?.length > 0 && (
                                <div className="muted" style={{ fontSize: 11 }}>
                                  {s.stops.length} stop(s)
                                </div>
                              )}
                              {s.earlyDeparture && (
                                <div style={{ fontSize: 11, color: '#B45309', fontWeight: 700, marginTop: 3 }}>
                                  <div>
                                    Departed {formatEarlyDuration(s.earlyDepartureMinutes, s.departureTime, s.actualStartedAt)}
                                  </div>
                                  {s.earlyDepartureReason && (
                                    <div style={{ color: '#78350F', fontWeight: 600 }}>
                                      Reason: {s.earlyDepartureReason}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td>
                              {new Date(s.departureTime).toLocaleString()}
                              <div className="muted">
                                Range: {currency} {priceMin}
                                {priceMax !== priceMin ? ` – ${priceMax}` : ''}
                              </div>
                            </td>
                            <td>
                              {(() => {
                                const sold =
                                  typeof s.confirmedBookedCount === 'number'
                                    ? s.confirmedBookedCount
                                    : Array.isArray(s.passengerBookedSeats)
                                    ? s.passengerBookedSeats.length
                                    : 0;
                                const pct = Math.min(
                                  100,
                                  Math.round((sold / Math.max(1, s.totalSeats || 36)) * 100)
                                );
                                return (
                                  <div style={{ minWidth: 120 }}>
                                    <span className="pill num">
                                      {sold} booked / {s.totalSeats} seats
                                    </span>
                                    <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                                      {s.availableSeats ?? 0} open
                                    </div>
                                    <div className="occ-track">
                                      <div className="occ-fill" style={{ width: `${pct}%` }} />
                                    </div>
                                  </div>
                                );
                              })()}
                            </td>
                            <td>
                              {isCompleted ? (
                                <span className="muted">{currency} {s.price} (Locked)</span>
                              ) : (
                                <div className="inline-edit">
                                  <input
                                    type="number"
                                    style={{ width: 82 }}
                                    placeholder={String(s.price)}
                                    value={priceDrafts[s.id] ?? ''}
                                    onChange={(e) =>
                                      setPriceDrafts({
                                        ...priceDrafts,
                                        [s.id]: e.target.value,
                                      })
                                    }
                                  />
                                  <button
                                    onClick={async () => {
                                      try {
                                        const val = Number(priceDrafts[s.id] || s.price);
                                        await webApi.updatePrice(s.id, val);
                                        showToast(
                                          `Updated base fare for ${s.busNumber} to ${currency} ${val}.`
                                        );
                                        loadMyAccount();
                                      } catch (err) {
                                        showToast((err as Error).message);
                                      }
                                    }}
                                  >
                                    Save
                                  </button>
                                </div>
                              )}
                            </td>
                            <td>
                              {isCompleted ? (
                                <span className="muted">Locked</span>
                              ) : (
                                <div className="inline-edit">
                                  <input
                                    placeholder="e.g. 1A,1B"
                                    style={{ width: 100 }}
                                    value={
                                      seatBlockDraft[s.id] ??
                                      (s.blockedSeats ? s.blockedSeats.join(',') : '')
                                    }
                                    onChange={(e) =>
                                      setSeatBlockDraft({
                                        ...seatBlockDraft,
                                        [s.id]: e.target.value,
                                      })
                                    }
                                  />
                                  <button
                                    onClick={async () => {
                                      try {
                                        const list = (seatBlockDraft[s.id] || '')
                                          .split(',')
                                          .map((x) => x.trim().toUpperCase())
                                          .filter(Boolean);
                                        await webApi.updateSeats(s.id, list);
                                        showToast(`Updated blocked seats for ${s.busNumber}.`);
                                        loadMyAccount();
                                      } catch (err) {
                                        showToast((err as Error).message);
                                      }
                                    }}
                                  >
                                    Apply
                                  </button>
                                </div>
                              )}
                            </td>
                            <td className="action-cell">
                              <button
                                type="button"
                                className="btn-outline"
                                onClick={async () => {
                                  try {
                                    const d = await webApi.getOperatorTripDetail(s.id);
                                    setSelectedTripDetail(d);
                                  } catch (err) {
                                    showToast((err as Error).message);
                                  }
                                }}
                              >
                                <Eye size={12} /> Trip Details
                              </button>
                              {!isCompleted && (
                                <>
                                  <button
                                    className="btn-primary"
                                    style={{ padding: '6px 10px', fontSize: 11.5 }}
                                    onClick={() => setSeatManagerTrip(s)}
                                  >
                                    Seats &amp; Pricing
                                  </button>
                                  <button
                                    className="btn-outline"
                                    onClick={() => {
                                      setEditingTrip(s);
                                      setWizardOpen(true);
                                    }}
                                  >
                                    <Edit3 size={12} /> Edit
                                  </button>
                                </>
                              )}
                              <button
                                className="btn-outline"
                                onClick={() => {
                                  setManifestScheduleId(s.id);
                                  setSection('bookings');
                                }}
                              >
                                <ClipboardList size={12} /> Check-In / Manifest
                              </button>
                              {!isCompleted && (
                                <button
                                  type="button"
                                  className="btn-sm green"
                                  disabled={publishingTripId === s.id}
                                  onClick={async () => {
                                    setPublishingTripId(s.id);
                                    try {
                                      await webApi.updateSchedule(s.id, {
                                        tripStatus: 'published',
                                        status: 'scheduled',
                                      });
                                      const isPast = new Date(s.departureTime).getTime() <= Date.now();
                                      showToast(
                                        isPast
                                          ? `Trip ${s.busNumber} marked Published! Note: its departure (${new Date(s.departureTime).toLocaleString()}) is in the past — click Edit if you want a future date in customer search.`
                                          : `Published trip ${s.busNumber} live to SafarGo Customer App!`
                                      );
                                      await loadMyAccount();
                                    } catch (err) {
                                      showToast((err as Error).message || 'Failed to publish trip.');
                                    } finally {
                                      setPublishingTripId(null);
                                    }
                                  }}
                                >
                                  {publishingTripId === s.id
                                    ? 'Publishing...'
                                    : isDraft || s.status === 'cancelled'
                                    ? 'Publish'
                                    : 'Publish Live'}
                                </button>
                              )}
                              {!isDraft &&
                                s.status !== 'cancelled' &&
                                s.tripStatus !== 'cancelled' &&
                                !isCompleted && (
                                  <>
                                    {s.lifecycleState !== 'in_progress' && s.status !== 'departed' && (
                                      <button
                                        type="button"
                                        className="btn-sm"
                                        style={{ background: '#0F766E', color: '#fff', border: 'none' }}
                                        onClick={() => handleRequestStartLive(s)}
                                      >
                                        Live Trip
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      className="btn-sm"
                                      style={{ background: '#1E293B', color: '#fff', border: 'none' }}
                                      onClick={async () => {
                                        try {
                                          const res = await webApi.completeOperatorTrip(s.id);
                                          showToast(
                                            `Trip ${s.busNumber} marked Completed! Updated ${res.updatedBookings} booking(s) & prompted passengers to review.`
                                          );
                                          await loadMyAccount();
                                        } catch (err) {
                                          showToast((err as Error).message || 'Could not complete trip.');
                                        }
                                      }}
                                    >
                                      Trip Completed
                                    </button>
                                  </>
                                )}
                              {!isDraft &&
                                s.status !== 'cancelled' &&
                                s.tripStatus !== 'cancelled' &&
                                !isCompleted && (
                                <button
                                  type="button"
                                  className="btn-outline"
                                  style={{ padding: '5px 8px', fontSize: 11 }}
                                  onClick={async () => {
                                    await webApi.updateSchedule(s.id, { tripStatus: 'draft' });
                                    showToast(`Moved trip ${s.busNumber} back to Drafts.`);
                                    loadMyAccount();
                                  }}
                                >
                                  Move to Draft
                                </button>
                              )}
                              {s.status !== 'cancelled' &&
                                s.tripStatus !== 'cancelled' &&
                                !isCompleted && (
                                <button
                                  className="btn-sm red"
                                  onClick={() => {
                                    setCancelTripTarget(s);
                                    setCancelTripReason('Low seat occupancy');
                                  }}
                                >
                                  <XCircle size={12} /> Cancel Trip
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  </div>
                )}
              </div>
            )}

            {/* LIVE TRIPS MONITORING SECTION (Operator's own active departures) */}
            {section === 'live-trips' && (
              <div className="dash-stack">
                <div className="card">
                  <div className="toolbar">
                    <div>
                      <h3>Active Live Trips Monitoring ({liveTripsMonitor.length})</h3>
                      <p className="muted">
                        Real-time view of trips currently LIVE. Completed trips are automatically removed.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() =>
                        webApi
                          .getOperatorLiveTrips()
                          .then((res) => setLiveTripsMonitor(res.liveTrips || []))
                          .catch(() => {})
                      }
                    >
                      <RefreshCw size={14} /> Refresh Live Feed
                    </button>
                  </div>

                  {liveTripsMonitor.length === 0 ? (
                    <div className="empty-box">
                      <Bus size={24} color="#64748B" />
                      <div>
                        <strong>No Active Live Trips</strong>
                        <p className="muted">
                          Click &ldquo;Live Trip&rdquo; on a scheduled departure in 4. My Trips to begin live operations.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Trip &amp; Vehicle</th>
                            <th>Route &amp; Driver</th>
                            <th>Departure (Sched / Actual)</th>
                            <th>Passengers</th>
                            <th>GPS Signal</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {liveTripsMonitor.map((lt) => (
                            <tr key={lt.scheduleId}>
                              <td>
                                <strong>{lt.busNumber}</strong>
                                <div className="muted">{lt.busName}</div>
                                <code style={{ fontSize: 11 }}>{lt.scheduleId}</code>
                              </td>
                              <td>
                                <strong>
                                  {lt.origin} → {lt.destination}
                                </strong>
                                <div className="muted">
                                  Driver: {lt.driverName || 'Assigned Crew'}
                                  {lt.driverPhone ? ` (${lt.driverPhone})` : ''}
                                </div>
                              </td>
                              <td>
                                <div>Sched: {new Date(lt.scheduledDeparture).toLocaleString()}</div>
                                {lt.actualStartedAt && (
                                  <div className="muted">
                                    Actual: {new Date(lt.actualStartedAt).toLocaleString()}
                                  </div>
                                )}
                                {lt.earlyDeparture && (
                                  <div style={{ marginTop: 4 }}>
                                    <span className="pill amber">
                                      Departed {formatEarlyDuration(lt.earlyDepartureMinutes, lt.scheduledDeparture, lt.actualStartedAt)}
                                    </span>
                                    {lt.earlyDepartureReason && (
                                      <div style={{ fontSize: 11.5, color: '#92400E', marginTop: 2 }}>
                                        Reason: {lt.earlyDepartureReason}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td>
                                <strong>
                                  {lt.onboardedCount}/{lt.totalBookedCount}
                                </strong>{' '}
                                onboarded
                              </td>
                              <td>
                                <span
                                  className={`pill ${lt.gpsStatus === 'LIVE' ? 'green' : 'amber'}`}
                                >
                                  {lt.gpsStatus === 'LIVE' ? 'LIVE GPS' : 'LOCATION UNAVAILABLE'}
                                </span>
                                {lt.lastRealGpsAtMs && (
                                  <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>
                                    Updated: {new Date(lt.lastRealGpsAtMs).toLocaleTimeString()}
                                  </div>
                                )}
                              </td>
                              <td className="action-cell">
                                <button
                                  type="button"
                                  className="btn-outline"
                                  onClick={() => setRadarScheduleId(lt.scheduleId)}
                                >
                                  Focus Map
                                </button>
                                <button
                                  type="button"
                                  className="btn-sm"
                                  style={{ background: '#1E293B', color: '#fff', border: 'none' }}
                                  onClick={async () => {
                                    try {
                                      const res = await webApi.completeOperatorTrip(lt.scheduleId);
                                      showToast(
                                        `Trip ${lt.busNumber} marked Completed (${res.updatedBookings} booking(s) updated).`
                                      );
                                      await loadMyAccount();
                                    } catch (err) {
                                      showToast((err as Error).message);
                                    }
                                  }}
                                >
                                  Trip Completed
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {liveTripsMonitor.length > 0 && (
                  <div className="card">
                    <LiveFleetMap
                      filterOperatorId={operator?.id}
                      selectedScheduleId={radarScheduleId || liveTripsMonitor[0]?.scheduleId}
                    />
                  </div>
                )}
              </div>
            )}

            {/* 4. BOOKINGS & PASSENGER MANIFEST */}
            {section === 'bookings' && (
              <>
                <div className="card">
                  <div className="toolbar">
                    <h3>My Company Bookings &amp; Cancellations ({filteredBookings.length})</h3>
                    <div className="toolbar-right">
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => setQrScannerOpen(true)}
                      >
                        <QrCode size={14} /> Passenger Check-in / Scan QR
                      </button>
                      <input
                        placeholder="Search PNR, passenger, phone..."
                        value={bookingSearch}
                        onChange={(e) => setBookingSearch(e.target.value)}
                        style={{ width: 220 }}
                      />
                      <select
                        value={bookingStatusFilter}
                        onChange={(e) => setBookingStatusFilter(e.target.value)}
                        style={{ width: 170 }}
                      >
                        <option value="ALL">All Statuses</option>
                        <option value="CONFIRMED">Confirmed</option>
                        <option value="PENDING_OPERATOR">Pending Approval</option>
                        <option value="CANCELLED">Cancelled</option>
                        <option value="REJECTED">Rejected</option>
                      </select>
                    </div>
                  </div>

                  {filteredBookings.length === 0 ? (
                    <p className="muted" style={{ marginTop: 12 }}>
                      No bookings match these filters.
                    </p>
                  ) : (
                    <table className="data-table" style={{ marginTop: 12 }}>
                      <thead>
                        <tr>
                          <th>PNR &amp; Timestamp</th>
                          <th>Passenger &amp; Contact</th>
                          <th>Route, Seats &amp; Boarding/Drop</th>
                          <th>Payment &amp; Refunds</th>
                          <th>Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredBookings.map((b) => {
                          const isExpanded = expandedBookingId === b.id;
                          return (
                            <React.Fragment key={b.id}>
                              <tr>
                                <td>
                                  <button
                                    type="button"
                                    className="btn-outline"
                                    style={{ padding: '4px 8px', marginRight: 6 }}
                                    onClick={() =>
                                      setExpandedBookingId(isExpanded ? null : b.id)
                                    }
                                    title="Toggle booking details"
                                  >
                                    {isExpanded ? (
                                      <ChevronDown size={13} />
                                    ) : (
                                      <ChevronRight size={13} />
                                    )}
                                  </button>
                                  <strong className="mono">{b.pnr}</strong>
                                  <div className="muted">
                                    {new Date(b.createdAt).toLocaleString()}
                                  </div>
                                </td>
                                <td>
                                  <strong>{b.passengerName}</strong>
                                  <div className="muted">{b.passengerPhone}</div>
                                  {b.bookedByRole === 'agent' && (
                                    <span className="pill teal" style={{ marginTop: 3 }}>
                                      Agency: {b.agentAgencyName || b.packageName}
                                    </span>
                                  )}
                                  {b.passengerEmail && (
                                    <div className="muted">{b.passengerEmail}</div>
                                  )}
                                </td>
                                <td>
                                  <strong>
                                    {b.outbound.origin} → {b.outbound.destination}
                                  </strong>{' '}
                                  <span className="pill teal">
                                    {b.outbound.seats.join(', ')}
                                  </span>
                                  <div className="muted">
                                    Pickup: {b.outbound.boardingPoint || b.outbound.originTerminal}
                                  </div>
                                  <div className="muted">
                                    Drop: {b.outbound.droppingPoint || b.outbound.destinationTerminal}
                                  </div>
                                </td>
                                <td>
                                  <strong className="num">
                                    {currency} {b.totalPaid}
                                  </strong>
                                  <div className="muted">
                                    {String(b.paymentMethod || '').toUpperCase()} • {b.paymentTransactionId}
                                  </div>
                                  {(b.refundAmount ?? 0) > 0 && (
                                    <div style={{ color: '#B45309', fontSize: 11, fontWeight: 700 }}>
                                      Refund: {currency} {b.refundAmount} ({b.refundStatus})
                                    </div>
                                  )}
                                </td>
                                <td>
                                  <span
                                    className={`pill ${
                                      b.status === 'CONFIRMED'
                                        ? 'green'
                                        : b.status === 'PENDING_OPERATOR'
                                          ? 'amber'
                                          : 'red'
                                    }`}
                                  >
                                    {b.status}
                                  </span>
                                  {b.cancellationReason && (
                                    <div
                                      style={{
                                        fontSize: 11,
                                        color: '#991B1B',
                                        marginTop: 4,
                                        maxWidth: 210,
                                      }}
                                    >
                                      Reason: {b.cancellationReason}
                                    </div>
                                  )}
                                </td>
                                <td className="action-cell">
                                  {b.status === 'PENDING_OPERATOR' && (
                                    <>
                                      <button
                                        className="btn-sm green"
                                        onClick={async () => {
                                          await webApi.decideBooking(b.id, 'confirm');
                                          showToast(`Confirmed ${b.pnr}.`);
                                          loadMyAccount();
                                        }}
                                      >
                                        Confirm
                                      </button>
                                      <button
                                        className="btn-sm amber"
                                        onClick={async () => {
                                          if (!window.confirm(`Reject and refund booking ${b.pnr}?`)) {
                                            return;
                                          }
                                          await webApi.decideBooking(b.id, 'reject');
                                          showToast(`Rejected ${b.pnr}. Refund queued for Admin approval.`);
                                          loadMyAccount();
                                        }}
                                      >
                                        Reject
                                      </button>
                                    </>
                                  )}
                                  {b.status !== 'CANCELLED' &&
                                    b.status !== 'REJECTED' &&
                                    b.status !== 'COMPLETED' &&
                                    b.status !== 'ONBOARDED' &&
                                    !b.outbound?.checkedIn &&
                                    !b.outbound?.seatQrTickets?.some((t: any) => t.checkedIn) && (
                                    <button
                                      className="btn-sm red"
                                      onClick={async () => {
                                        if (!window.confirm(`Cancel & refund booking ${b.pnr}?`)) {
                                          return;
                                        }
                                        await webApi.cancelBookingOperator(b.id);
                                        showToast(`Cancelled ${b.pnr}. Refund queued for Admin approval.`);
                                        loadMyAccount();
                                      }}
                                    >
                                      Cancel &amp; Refund
                                    </button>
                                  )}
                                </td>
                              </tr>
                              {isExpanded && (
                                <tr className="expand-row">
                                  <td colSpan={6}>
                                    <div className="expand-detail-grid">
                                      <div>
                                        <span className="stat-label">Seat Passenger List</span>
                                        {b.outbound.seatPassengers?.length ? (
                                          b.outbound.seatPassengers.map((sp: any) => (
                                            <div key={sp.seat} className="muted">
                                              <strong>{sp.seat}</strong>: {sp.name}
                                              {sp.age ? `, ${sp.age}y` : ''}
                                              {sp.gender ? ` (${sp.gender})` : ''}
                                            </div>
                                          ))
                                        ) : (
                                          <div className="muted">{b.passengerName}</div>
                                        )}
                                      </div>
                                      <div>
                                        <span className="stat-label">Bus &amp; Check-In</span>
                                        <div className="muted">
                                          Bus {b.outbound.busNumber} • Checked In:{' '}
                                          {b.outbound.checkedIn ? 'Yes' : 'Pending'}
                                        </div>
                                      </div>
                                      <div>
                                        <span className="stat-label">Pricing &amp; Promo</span>
                                        <div className="muted">
                                          Subtotal {currency} {b.subtotal} • Discount {currency}{' '}
                                          {b.discountAmount}
                                        </div>
                                      </div>
                                      {b.cancellationReason && (
                                        <div>
                                          <span className="stat-label">Cancellation Note</span>
                                          <div className="muted">{b.cancellationReason}</div>
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Trip-Specific Passenger Manifest (Single Authoritative Section) */}
                <div className="card">
                  <div className="toolbar">
                    <div>
                      <h3>Trip Passenger Manifest</h3>
                      <p className="muted">
                        Select a trip to inspect boarding list, seat allocations, CSV export &amp; print view.
                      </p>
                    </div>
                    <div className="toolbar-right no-print">
                      <select
                        value={manifestScheduleId}
                        onChange={(e) => setManifestScheduleId(e.target.value)}
                        style={{ minWidth: 260 }}
                      >
                        <option value="">Select Trip...</option>
                        {schedules.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.busNumber} • {s.origin} → {s.destination} (
                            {new Date(s.departureTime).toLocaleDateString()})
                          </option>
                        ))}
                      </select>
                      {manifest && (
                        <>
                          <button className="btn-outline" onClick={exportManifestCsv}>
                            <Download size={13} /> Export CSV
                          </button>
                          <button className="btn-outline" onClick={() => window.print()}>
                            <Printer size={13} /> Print Manifest
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {!manifest ? (
                    <div style={{ marginTop: 14 }}>
                      <p className="muted" style={{ marginBottom: 10 }}>
                        Click any trip below to open its Detailed Trip Check-in &amp; Passenger Lists:
                      </p>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
                        {schedules.map((s) => {
                          const lc = (s.lifecycleState || s.status || s.tripStatus || '').toLowerCase();
                          const isComp = lc === 'completed';
                          const isCanc = lc === 'cancelled';
                          const isLive = lc === 'in_progress' || s.status === 'departed';
                          const isDrft = s.tripStatus === 'draft';
                          const bookedCount =
                            typeof s.confirmedBookedCount === 'number'
                              ? s.confirmedBookedCount
                              : Array.isArray(s.passengerBookedSeats)
                              ? s.passengerBookedSeats.length
                              : 0;
                          return (
                            <button
                              key={s.id}
                              type="button"
                              className="stat-box"
                              style={{ textAlign: 'left', cursor: 'pointer', background: '#FFFFFF', border: '1px solid #CBD5E1' }}
                              onClick={() => setManifestScheduleId(s.id)}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                                <strong style={{ color: '#0F172A' }}>{s.busNumber}</strong>
                                <span
                                  className={`pill ${
                                    isCanc
                                      ? 'red'
                                      : isComp
                                      ? 'indigo'
                                      : isLive
                                      ? 'teal'
                                      : isDrft
                                      ? 'amber'
                                      : 'green'
                                  }`}
                                >
                                  {isCanc
                                    ? 'CANCELLED'
                                    : isComp
                                    ? 'COMPLETED'
                                    : isLive
                                    ? 'LIVE'
                                    : isDrft
                                    ? 'DRAFT'
                                    : 'SCHEDULED'}
                                </span>
                              </div>
                              <div style={{ fontWeight: 700, fontSize: 13.5, color: '#0F766E' }}>
                                {s.origin} → {s.destination}
                              </div>
                              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                                {new Date(s.departureTime).toLocaleDateString()} •{' '}
                                {new Date(s.departureTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </div>
                              <div style={{ fontSize: 11.5, color: '#475569', marginTop: 6 }}>
                                {bookedCount} booked / {s.totalSeats} seats →{' '}
                                {isComp || isCanc ? 'View Historical Roster' : 'Open Check-In'}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Detailed Trip Header, Stops, Points & Trip-Locked Scan Passenger QR CTA */}
                      <div
                        style={{
                          marginTop: 14,
                          padding: 16,
                          borderRadius: 14,
                          background: '#F0FDFA',
                          border: '1px solid #99F6E4',
                        }}
                      >
                        <div className="toolbar-line" style={{ marginBottom: 10 }}>
                          <div>
                            <button
                              type="button"
                              className="btn-outline"
                              style={{ marginBottom: 8, padding: '4px 10px', fontSize: 11.5 }}
                              onClick={() => {
                                setManifestScheduleId('');
                                setManifest(null);
                              }}
                            >
                              ← Back to All Trips
                            </button>
                            <h4 style={{ margin: 0, fontSize: 17 }}>
                              {manifest.schedule?.busNumber} • {manifest.schedule?.origin} →{' '}
                              {manifest.schedule?.destination}
                            </h4>
                            <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                              Departure:{' '}
                              {manifest.schedule?.departureTime
                                ? new Date(manifest.schedule.departureTime).toLocaleString()
                                : 'N/A'}{' '}
                              • Status:{' '}
                              <strong>
                                {(() => {
                                  const ms = manifest.schedule || {};
                                  const st = (ms.lifecycleState || ms.status || ms.tripStatus || '').toLowerCase();
                                  if (st === 'cancelled') return 'CANCELLED';
                                  if (st === 'completed') return 'COMPLETED';
                                  if (st === 'in_progress' || ms.status === 'departed') return 'LIVE';
                                  if (ms.tripStatus === 'draft') return 'DRAFT';
                                  return 'SCHEDULED';
                                })()}
                              </strong>
                            </div>
                          </div>
                          {!['completed', 'cancelled'].includes(
                            (
                              manifest.schedule?.lifecycleState ||
                              manifest.schedule?.status ||
                              manifest.schedule?.tripStatus ||
                              ''
                            ).toLowerCase()
                          ) && (
                            <button
                              type="button"
                              className="btn-primary"
                              style={{ padding: '10px 18px', fontSize: 14 }}
                              onClick={() => setQrScannerOpen(true)}
                            >
                              <QrCode size={17} /> Scan Passenger QR
                            </button>
                          )}
                        </div>

                        {/* Route & Intermediate Stops + Boarding / Dropping Points */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, fontSize: 12.5 }}>
                          <div>
                            <span className="stat-label">Complete Route &amp; Intermediate Stops</span>
                            <div style={{ marginTop: 4 }}>
                              {manifest.schedule?.origin}
                              {(manifest.stops || manifest.schedule?.stops || []).map(
                                (st: any, idx: number) => (
                                  <span key={idx}> → {st.city} ({st.terminal})</span>
                                )
                              )}{' '}
                              → {manifest.schedule?.destination}
                            </div>
                          </div>
                          <div>
                            <span className="stat-label">Boarding Points</span>
                            <div style={{ marginTop: 4 }}>
                              {(manifest.boardingPoints || manifest.schedule?.boardingPoints || [manifest.schedule?.originTerminal])
                                .filter(Boolean)
                                .join(', ')}
                            </div>
                          </div>
                          <div>
                            <span className="stat-label">Dropping Points</span>
                            <div style={{ marginTop: 4 }}>
                              {(manifest.droppingPoints || manifest.schedule?.droppingPoints || [manifest.schedule?.destinationTerminal])
                                .filter(Boolean)
                                .join(', ')}
                            </div>
                          </div>
                        </div>

                        <div className="kpi-grid" style={{ marginTop: 12, marginBottom: 0 }}>
                          <div className="kpi-card">
                            <span>Total Booked Passengers</span>
                            <strong>{manifest.totalBookedPassengers ?? manifest.passengers.length}</strong>
                          </div>
                          <div className="kpi-card">
                            <span>Yet to Onboard</span>
                            <strong style={{ color: '#D97706' }}>
                              {(manifest.yetToOnboard || []).length}
                            </strong>
                          </div>
                          <div className="kpi-card">
                            <span>Onboarded Passengers</span>
                            <strong style={{ color: '#059669' }}>
                              {(manifest.onboardedPassengers || []).length}
                            </strong>
                          </div>
                        </div>
                      </div>

                      <div className="inline-edit no-print" style={{ marginTop: 12, marginBottom: 8 }}>
                        <QrCode size={16} color="var(--primary)" />
                        <input
                          style={{ width: 130 }}
                          placeholder="Captain / Staff"
                          value={qrStaffName}
                          onChange={(e) => setQrStaffName(e.target.value)}
                        />
                        <input
                          style={{ minWidth: 240, flex: 1 }}
                          placeholder="Scan QR or enter Ticket ID (SG-TK-...)"
                          value={qrScanInput}
                          onChange={(e) => setQrScanInput(e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            if (!qrScanInput.trim()) return;
                            try {
                              const r = await webApi.verifyOperatorQr(qrScanInput.trim(), {
                                expectedScheduleId: manifestScheduleId || undefined,
                                staffName: qrStaffName.trim() || 'Bus Captain',
                                enforceJourneyDate: false,
                              });
                              showToast(
                                `Boarded Seat ${r.seat || r.seats.join(', ')} • ${r.passengerName} (${r.pnr}) [${r.boardedSeatsCount ?? 1}/${r.totalSeatsCount ?? 1}]`
                              );
                              setQrScanInput('');
                              if (manifestScheduleId) {
                                webApi.getManifest(manifestScheduleId).then(setManifest);
                              }
                              loadMyAccount();
                            } catch (err) {
                              const msg = (err as Error).message;
                              if (/fetch|network/i.test(msg)) {
                                const nextQ = [
                                  ...offlineQrQueue,
                                  {
                                    qrPayload: qrScanInput.trim(),
                                    expectedScheduleId: manifestScheduleId || undefined,
                                    scannedAt: new Date().toISOString(),
                                  },
                                ];
                                setOfflineQrQueue(nextQ);
                                localStorage.setItem('safargo_offline_qr_queue', JSON.stringify(nextQ));
                                setQrScanInput('');
                                showToast('Offline detected: QR queued securely for batch sync.');
                              } else {
                                showToast(`QR Scan Rejected: ${msg}`);
                              }
                            }
                          }}
                        >
                          Verify &amp; Board Seat
                        </button>
                        {offlineQrQueue.length > 0 && (
                          <button
                            type="button"
                            className="btn-outline"
                            onClick={async () => {
                              try {
                                const res = await webApi.verifyOperatorQrBatch(
                                  offlineQrQueue.map((q) => ({
                                    qrPayload: q.qrPayload,
                                    expectedScheduleId: q.expectedScheduleId,
                                    staffName: qrStaffName.trim() || 'Bus Captain',
                                  }))
                                );
                                const okCnt = res.results.filter((x) => x.ok).length;
                                setOfflineQrQueue([]);
                                localStorage.removeItem('safargo_offline_qr_queue');
                                showToast(`Synced offline scans: ${okCnt}/${res.results.length} boarded.`);
                                loadMyAccount();
                              } catch (err) {
                                showToast(`Sync failed: ${(err as Error).message}`);
                              }
                            }}
                          >
                            Sync Offline ({offlineQrQueue.length})
                          </button>
                        )}
                      </div>
                      <div className="chip-row" style={{ marginTop: 10, marginBottom: 10 }}>
                        <span className="pill">
                          Passenger Booked:{' '}
                          {(manifest.passengerBookedSeats ?? manifest.bookedSeats).length}
                        </span>
                        <span className="pill amber">
                          Operator Blocked: {(manifest.blockedSeats ?? []).length}
                        </span>
                        <span className="pill green">
                          Available: {manifest.availableSeats}
                        </span>
                      </div>
                      {/* Separated Live Check-In Rosters: Yet to Onboard & Onboarded Passengers */}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: 14, marginTop: 12 }}>
                        <div style={{ border: '1px solid #FDE68A', borderRadius: 12, padding: 12, background: '#FFFBEB' }}>
                          <h4 style={{ margin: '0 0 8px', color: '#92400E' }}>
                            Yet to Onboard ({(manifest.yetToOnboard || []).length})
                          </h4>
                          {(manifest.yetToOnboard || []).length === 0 ? (
                            <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>
                              No passengers awaiting onboarding.
                            </p>
                          ) : (
                            <div className="table-wrap">
                            <table className="data-table">
                              <thead>
                                <tr>
                                  <th>Seat</th>
                                  <th>Passenger</th>
                                  <th>Boarding / Drop</th>
                                  <th>Booking ID / PNR</th>
                                  <th>Call</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(manifest.yetToOnboard || []).map((r: any) => {
                                  const rawPhone = String(r.passengerPhone || '').trim();
                                  const telPhone = rawPhone.replace(/[^\d+]/g, '');
                                  return (
                                    <tr key={r.ticketId}>
                                      <td><strong>{r.seat}</strong></td>
                                      <td>
                                        <strong>{r.passengerName}</strong>
                                        {(r.age || r.gender) && (
                                          <div className="muted" style={{ fontSize: 11 }}>
                                            {r.age ? `${r.age}y` : ''}{r.gender ? ` • ${r.gender}` : ''}
                                          </div>
                                        )}
                                        {rawPhone && (
                                          <div className="muted mono" style={{ fontSize: 11 }}>
                                            {rawPhone}
                                          </div>
                                        )}
                                      </td>
                                      <td style={{ fontSize: 11.5 }}>
                                        <div>{r.boardingPoint}</div>
                                        <div className="muted">→ {r.droppingPoint}</div>
                                      </td>
                                      <td style={{ fontSize: 11.5 }}>
                                        <strong>{r.pnr}</strong>
                                        <div className="muted">{r.bookingId}</div>
                                      </td>
                                      <td>
                                        {telPhone ? (
                                          <a
                                            href={`tel:${telPhone}`}
                                            className="btn-sm green"
                                            style={{ textDecoration: 'none', whiteSpace: 'nowrap' }}
                                            title={`Call ${r.passengerName} (${rawPhone})`}
                                          >
                                            <Phone size={12} /> Call
                                          </a>
                                        ) : (
                                          <span className="muted" style={{ fontSize: 11 }}>
                                            No phone
                                          </span>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                            </div>
                          )}
                        </div>

                        <div style={{ border: '1px solid #86EFAC', borderRadius: 12, padding: 12, background: '#F0FDF4' }}>
                          <h4 style={{ margin: '0 0 8px', color: '#166534' }}>
                            Onboarded Passengers ({(manifest.onboardedPassengers || []).length})
                          </h4>
                          {(manifest.onboardedPassengers || []).length === 0 ? (
                            <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>
                              No passengers checked in yet. Click Scan Passenger QR above.
                            </p>
                          ) : (
                            <table className="data-table">
                              <thead>
                                <tr>
                                  <th>Seat</th>
                                  <th>Passenger</th>
                                  <th>Boarding / Drop</th>
                                  <th>Booking ID / Checked-In</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(manifest.onboardedPassengers || []).map((r: any) => (
                                  <tr key={r.ticketId}>
                                    <td><strong>{r.seat}</strong></td>
                                    <td><strong>{r.passengerName}</strong></td>
                                    <td style={{ fontSize: 11.5 }}>
                                      <div>{r.boardingPoint}</div>
                                      <div className="muted">→ {r.droppingPoint}</div>
                                    </td>
                                    <td style={{ fontSize: 11.5 }}>
                                      <strong>{r.pnr}</strong> ({r.bookingId})
                                      <div className="muted">
                                        ✓ ONBOARDED • {r.checkedInAt ? new Date(r.checkedInAt).toLocaleTimeString() : 'Boarded'}
                                        {r.checkInLocation ? ` • ${r.checkInLocation}` : ''}
                                      </div>
                                      {r.passengerEmail && (
                                        <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                          <span className="muted" style={{ fontSize: 10.5 }}>
                                            {r.passengerEmail}
                                            {r.onboardingEmailSent === false ? ' (email failed)' : r.onboardingEmailSent ? ' ✓ notified' : ''}
                                          </span>
                                          {r.onboardingEmailSent === false && (
                                            <button
                                              type="button"
                                              className="btn-outline"
                                              style={{ padding: '2px 7px', fontSize: 10 }}
                                              onClick={() => {
                                                webApi
                                                  .resendOnboardingEmail(r.ticketId)
                                                  .then((res) => {
                                                    showToast(`Confirmation email sent to ${res.passengerEmail}`);
                                                    if (manifestScheduleId) {
                                                      webApi.getManifest(manifestScheduleId).then(setManifest).catch(() => {});
                                                    }
                                                  })
                                                  .catch((e) => showToast((e as Error).message));
                                              }}
                                            >
                                              Retry Email
                                            </button>
                                          )}
                                        </div>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>
                      </div>

                      {manifest.passengers.length === 0 ? (
                        <p className="muted" style={{ marginTop: 12 }}>No passengers booked on this trip yet.</p>
                      ) : (
                        <table className="data-table" style={{ marginTop: 14 }}>
                          <thead>
                            <tr>
                              <th>Seats</th>
                              <th>Passenger</th>
                              <th>PNR / Booking ID</th>
                              <th>Contact</th>
                              <th>Boarding Point</th>
                              <th>Dropping Point</th>
                              <th>Status / Check-In</th>
                            </tr>
                          </thead>
                          <tbody>
                            {manifest.passengers.map((p: any) => (
                              <tr key={p.bookingId}>
                                <td>
                                  <strong>{p.seats.join(', ')}</strong>
                                </td>
                                <td>
                                  <strong>{p.passengerName}</strong>
                                  {p.seatPassengers?.length ? (
                                    <div className="muted" style={{ fontSize: 11 }}>
                                      {p.seatPassengers
                                        .map((sp: any) => `${sp.seat}: ${sp.name}`)
                                        .join(', ')}
                                    </div>
                                  ) : null}
                                </td>
                                <td>
                                  <strong>{p.pnr}</strong>
                                  <div className="muted">{p.bookingId}</div>
                                </td>
                                <td>{p.passengerPhone}</td>
                                <td>{p.boardingPoint}</td>
                                <td>{p.droppingPoint}</td>
                                <td>
                                  <span className="pill">{p.status}</span>{' '}
                                  <span
                                    className={`pill ${p.checkedIn ? 'green' : ''}`}
                                  >
                                    {p.checkedIn ? 'Boarded' : 'Pending'}
                                  </span>
                                  {Array.isArray(p.seatQrTickets) && p.seatQrTickets.length > 0 && (
                                    <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                      {p.seatQrTickets.map((tk: any) => (
                                        <span
                                          key={tk.ticketId}
                                          className={`pill ${tk.checkedIn ? 'green' : 'amber'}`}
                                          title={tk.ticketId}
                                          style={{ fontSize: 10 }}
                                        >
                                          {tk.seat}: {tk.checkedIn ? '✓ QR Boarded' : tk.ticketId.slice(-6)}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </>
                  )}
                </div>
              </>
            )}

            {/* 5. SIMPLE BUSINESS OWNER FINANCIALS, PAYMENT HISTORY & SETTLEMENTS */}
            {section === 'settlements' && settlement && (
              <>
                <div className="card">
                  <div className="toolbar-line" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <div>
                      <h3 style={{ margin: 0 }}>Operator Financial Overview &amp; Payout Account</h3>
                      <p className="muted" style={{ margin: '2px 0 0' }}>
                        Simple, transparent view of your bookings, SafarGo commission ({commissionRatePct}%), refunds, net earnings, payouts received, and remaining balance in {currency}.
                      </p>
                    </div>
                    <div className="inline-edit" style={{ maxWidth: 240 }}>
                      <label className="mini-label" style={{ marginBottom: 0 }}>
                        Currency:
                      </label>
                      <select
                        value={currency}
                        onChange={async (e) => {
                          await webApi.updateOperatorProfile({ currency: e.target.value });
                          showToast(`Updated currency to ${e.target.value}.`);
                          loadMyAccount();
                        }}
                      >
                        <option value="INR">INR (Indian Rupee)</option>
                        <option value="SAR">SAR (Saudi Riyal)</option>
                        <option value="AED">AED (UAE Dirham)</option>
                        <option value="USD">USD (US Dollar)</option>
                        <option value="EUR">EUR (Euro)</option>
                      </select>
                    </div>
                  </div>

                  {/* A. Booking Summary */}
                  <h4 style={{ marginTop: 16, marginBottom: 8 }}>Booking Summary</h4>
                  <div className="kpi-grid">
                    <div className="kpi card">
                      <span>Bookings Today</span>
                      <strong>{financialOverview?.bookingSummary?.bookingsToday ?? 0}</strong>
                    </div>
                    <div className="kpi card">
                      <span>Bookings This Month</span>
                      <strong>{financialOverview?.bookingSummary?.bookingsThisMonth ?? 0}</strong>
                    </div>
                    <div className="kpi card">
                      <span>Confirmed Bookings</span>
                      <strong>{financialOverview?.bookingSummary?.confirmedBookings ?? settlement.bookingCount}</strong>
                    </div>
                    <div className="kpi card">
                      <span>Cancelled Bookings</span>
                      <strong>{financialOverview?.bookingSummary?.cancelledBookings ?? 0}</strong>
                    </div>
                    <div className="kpi card">
                      <span>Completed Trips</span>
                      <strong>{financialOverview?.bookingSummary?.completedTrips ?? 0}</strong>
                    </div>
                    <div className="kpi card">
                      <span>Total Passengers</span>
                      <strong>{financialOverview?.bookingSummary?.totalPassengers ?? 0}</strong>
                    </div>
                  </div>

                  {/* B. Money Summary */}
                  <h4 style={{ marginTop: 18, marginBottom: 8 }}>Money Summary</h4>
                  <div className="kpi-grid">
                    <div className="kpi card">
                      <span>Total Gross Ticket Sales</span>
                      <strong>
                        {currency} {financialOverview?.moneySummary?.grossTicketSales ?? settlement.grossSales}
                      </strong>
                    </div>
                    <div className="kpi card">
                      <span>SafarGo Commission ({commissionRatePct}%)</span>
                      <strong style={{ color: '#991B1B' }}>
                        - {currency} {financialOverview?.moneySummary?.safarGoCommission ?? settlement.commissionDeducted}
                      </strong>
                    </div>
                    <div className="kpi card">
                      <span>Refunds &amp; Penalties</span>
                      <strong>
                        {currency} {(financialOverview?.moneySummary?.refundDeductions ?? settlement.refundDeductions ?? 0) + (financialOverview?.moneySummary?.penalties ?? settlement.otherCharges ?? 0)}
                      </strong>
                    </div>
                    <div className="kpi card accent">
                      <span>Operator Net Earnings</span>
                      <strong>
                        {currency} {financialOverview?.moneySummary?.operatorNetEarnings ?? settlement.netSettlement}
                      </strong>
                    </div>
                    <div className="kpi card">
                      <span>Already Paid by SafarGo</span>
                      <strong style={{ color: '#065F46' }}>
                        {currency} {financialOverview?.moneySummary?.alreadyPaid ?? settlement.alreadyPaid ?? 0}
                      </strong>
                    </div>
                    <div className="kpi card">
                      <span>Remaining Payable Balance</span>
                      <strong style={{ color: '#0F766E' }}>
                        {currency} {financialOverview?.moneySummary?.remainingPayable ?? settlement.remainingPayable ?? settlement.netSettlement}
                      </strong>
                      <div className="muted" style={{ fontSize: 11 }}>
                        Pending Settlements: {financialOverview?.moneySummary?.pendingSettlementsCount ?? 0} ({currency}{' '}
                        {financialOverview?.moneySummary?.pendingSettlementsAmount ?? 0})
                      </div>
                    </div>
                  </div>

                  {/* C. Clear Visual Calculation Breakdown */}
                  {financialOverview?.calculationExample && (
                    <div
                      style={{
                        marginTop: 16,
                        padding: 14,
                        borderRadius: 10,
                        background: '#F0FDFA',
                        border: '1px solid #99F6E4',
                      }}
                    >
                      <strong style={{ color: '#0F766E' }}>
                        How Your Earnings Are Calculated (Live Account Formula)
                      </strong>
                      <div style={{ marginTop: 6, fontSize: 13.5, color: '#0F172A' }}>
                        Gross Ticket Sales (<strong>{currency} {financialOverview.calculationExample.grossTicketSales}</strong>)
                        {' − '}SafarGo Commission {commissionRatePct}% (<strong>{currency} {financialOverview.calculationExample.commissionDeducted}</strong>)
                        {' − '}Penalties (<strong>{currency} {financialOverview.calculationExample.penalties}</strong>)
                        {' = '}<strong>Your Net Earnings: {currency} {financialOverview.calculationExample.operatorNetEarnings}</strong>
                        <br />
                        Net Earnings (<strong>{currency} {financialOverview.calculationExample.operatorNetEarnings}</strong>)
                        {' − '}Already Paid (<strong>{currency} {financialOverview.calculationExample.alreadyPaid}</strong>)
                        {' = '}<strong>Remaining Payable: {currency} {financialOverview.calculationExample.remainingPayable}</strong>
                      </div>
                    </div>
                  )}
                </div>

                {/* D. COMPLETE PAYMENT & SETTLEMENT HISTORY + DOWNLOADABLE STATEMENTS */}
                <div className="card">
                  <div className="toolbar-line" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <div>
                      <h3 style={{ margin: 0 }}>Complete Payment &amp; Settlement History</h3>
                      <p className="muted" style={{ margin: '2px 0 0' }}>
                        Full chronological ledger of bookings, refunds, and payouts since account creation. Filter or export official CSV / PDF statements.
                      </p>
                    </div>
                    <div className="action-cell">
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={async () => {
                          try {
                            await webApi.downloadOperatorStatement('csv', {
                              from: payFrom || undefined,
                              to: payTo || undefined,
                              scheduleId: payScheduleId !== 'all' ? payScheduleId : undefined,
                              status: payStatusFilter !== 'all' ? payStatusFilter : undefined,
                            });
                            showToast('Downloaded CSV Payment Statement.');
                          } catch (err) {
                            showToast((err as Error).message);
                          }
                        }}
                      >
                        <Download size={13} /> Download CSV
                      </button>
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={async () => {
                          try {
                            await webApi.downloadOperatorStatement('pdf', {
                              from: payFrom || undefined,
                              to: payTo || undefined,
                              scheduleId: payScheduleId !== 'all' ? payScheduleId : undefined,
                              status: payStatusFilter !== 'all' ? payStatusFilter : undefined,
                            });
                            showToast('Downloaded Official PDF Statement.');
                          } catch (err) {
                            showToast((err as Error).message);
                          }
                        }}
                      >
                        <FileText size={13} /> Download PDF Statement
                      </button>
                    </div>
                  </div>

                  {/* Filter Bar */}
                  <div className="inline-edit" style={{ marginTop: 12, marginBottom: 12, flexWrap: 'wrap' }}>
                    <label style={{ fontSize: 12 }}>From:</label>
                    <input type="date" value={payFrom} onChange={(e) => setPayFrom(e.target.value)} />
                    <label style={{ fontSize: 12 }}>To:</label>
                    <input type="date" value={payTo} onChange={(e) => setPayTo(e.target.value)} />
                    <select value={payScheduleId} onChange={(e) => setPayScheduleId(e.target.value)}>
                      <option value="all">All Trips</option>
                      {schedules.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.busNumber} • {s.origin} → {s.destination}
                        </option>
                      ))}
                    </select>
                    <select value={payStatusFilter} onChange={(e) => setPayStatusFilter(e.target.value)}>
                      <option value="all">All Statuses</option>
                      <option value="reconciled">Reconciled</option>
                      <option value="paid">Paid Payouts</option>
                      <option value="pending">Pending</option>
                      <option value="failed">Failed</option>
                    </select>
                  </div>

                  {(() => {
                    const filteredPay = paymentHistory.filter((r) => {
                      if (payScheduleId !== 'all' && r.tripId !== payScheduleId) return false;
                      if (payStatusFilter !== 'all' && r.status !== payStatusFilter) return false;
                      if (payFrom && new Date(r.dateTime) < new Date(payFrom)) return false;
                      if (payTo) {
                        const endD = new Date(payTo);
                        endD.setHours(23, 59, 59, 999);
                        if (new Date(r.dateTime) > endD) return false;
                      }
                      return true;
                    });
                    if (filteredPay.length === 0) {
                      return <p className="muted">No payment or settlement entries match these filters.</p>;
                    }
                    return (
                      <div className="table-wrap">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>Date &amp; Txn ID</th>
                              <th>Trip / Event</th>
                              <th>Gross</th>
                              <th>Comm.</th>
                              <th>Refund</th>
                              <th>Net Earn</th>
                              <th>Paid Out</th>
                              <th>Balance After</th>
                              <th>Status</th>
                              <th>Detail</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredPay.map((row: any) => (
                              <tr key={row.id}>
                                <td>
                                  <code>{row.transactionId}</code>
                                  <div className="muted" style={{ fontSize: 11 }}>
                                    {new Date(row.dateTime).toLocaleString()}
                                  </div>
                                </td>
                                <td>
                                  <strong>{row.eventType}</strong>
                                  <div className="muted" style={{ fontSize: 11 }}>
                                    {row.tripLabel} {row.pnr ? `• ${row.pnr}` : ''}
                                  </div>
                                </td>
                                <td>{currency} {row.grossAmount}</td>
                                <td>{currency} {row.commissionAmount}</td>
                                <td>{currency} {row.refundAmount}</td>
                                <td>
                                  <strong style={{ color: row.netOperatorAmount >= 0 ? '#0F766E' : '#991B1B' }}>
                                    {row.netOperatorAmount >= 0 ? '+' : ''}
                                    {currency} {row.netOperatorAmount}
                                  </strong>
                                </td>
                                <td style={{ color: '#065F46' }}>
                                  {row.amountPaid > 0 ? `${currency} ${row.amountPaid}` : '—'}
                                </td>
                                <td><strong>{currency} {row.remainingBalanceAfter}</strong></td>
                                <td>
                                  <span
                                    className={`pill ${
                                      row.status === 'paid' || row.status === 'reconciled'
                                        ? 'green'
                                        : row.status === 'failed'
                                          ? 'red'
                                          : 'amber'
                                    }`}
                                  >
                                    {row.status.toUpperCase()}
                                  </span>
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    className="btn-xs"
                                    onClick={() => setSelectedPayTxn(row)}
                                  >
                                    View
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}
                </div>

                <div className="card">
                  <div className="toolbar-line" style={{ marginBottom: 10 }}>
                    <div>
                      <h3>Payout &amp; Commission Allocation</h3>
                      <p className="muted">
                        Visual split of gross ticket sales into operator net payout vs platform commission ({commissionRatePct}%)
                      </p>
                    </div>
                    <span className="pill green">
                      {100 - commissionRatePct}% Operator Share
                    </span>
                  </div>
                  <div className="occ-track" style={{ height: 14 }}>
                    <div
                      className="occ-fill"
                      style={{
                        width: `${100 - commissionRatePct}%`,
                      }}
                    />
                  </div>
                  <div className="toolbar-line" style={{ marginTop: 8 }}>
                    <span className="muted">
                      Net Payout: <strong>{currency} {settlement.netSettlement}</strong>
                    </span>
                    <span className="muted">
                      Admin Commission: <strong>{currency} {settlement.commissionDeducted}</strong>
                    </span>
                  </div>
                </div>

                <div className="card">
                  <h3>Per-Trip Financial Breakdown</h3>
                  {!settlement.tripBreakdown?.length ? (
                    <p className="muted">No trips recorded yet.</p>
                  ) : (
                    <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Bus &amp; Route</th>
                          <th>Departure</th>
                          <th>Bookings / Seats Sold</th>
                          <th>Gross Revenue</th>
                          <th>Commission ({commissionRatePct}%)</th>
                          <th>Refunds</th>
                          <th>Net Payout</th>
                        </tr>
                      </thead>
                      <tbody>
                        {settlement.tripBreakdown.map((row: any) => (
                          <tr key={row.scheduleId}>
                            <td>
                              <strong>{row.busNumber}</strong>
                              <div className="muted">{row.route}</div>
                            </td>
                            <td>{new Date(row.departureTime).toLocaleString()}</td>
                            <td>
                              {row.bookingsCount} booking(s) • {row.seatsSold} seat(s)
                            </td>
                            <td>
                              {currency} {row.grossSales}
                            </td>
                            <td>
                              - {currency} {row.commissionDeducted}
                            </td>
                            <td>
                              {currency} {row.refundDeductions}
                            </td>
                            <td>
                              <strong>
                                {currency} {row.netPayout}
                              </strong>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  )}
                </div>

                {liabilities.length > 0 && (
                  <div className="card">
                    <h3>Operator Late-Cancellation Liabilities &amp; Penalties</h3>
                    <p className="muted" style={{ marginBottom: 10 }}>
                      Trips cancelled inside 24 hours of departure make the operator liable for affected bookings and penalty deductions.
                    </p>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Route &amp; Departure</th>
                          <th>Cancelled Window</th>
                          <th>Bookings Impacted</th>
                          <th>Customer Refunded</th>
                          <th>Operator Penalty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {liabilities.map((l: any) => (
                          <tr key={l.id}>
                            <td>
                              <strong>{l.route}</strong>
                              <div className="muted">{new Date(l.departureTime).toLocaleString()}</div>
                            </td>
                            <td>
                              <span className="pill red">{l.hoursBeforeDeparture}h before dep.</span>
                            </td>
                            <td>{l.affectedBookingsCount} booking(s)</td>
                            <td>
                              {l.currency} {l.totalRefundedToCustomers}
                            </td>
                            <td>
                              <strong style={{ color: '#DC2626' }}>
                                - {l.currency} {l.penaltyAmount}
                              </strong>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {/* 6. REVIEWS & SAFARGO SLA ESCALATIONS */}
            {section === 'reviews' && (
              <>
                {alerts.filter((a) => !a.read).length > 0 && (
                  <div className="card" style={{ borderColor: '#FCA5A5', background: '#FEF2F2' }}>
                    <div className="toolbar-line">
                      <div>
                        <h3 style={{ color: '#991B1B' }}>
                          SafarGo Urgent Alerts ({alerts.filter((a) => !a.read).length})
                        </h3>
                        <p className="muted" style={{ color: '#7F1D1D' }}>
                          Address unresponded customer reviews and late-cancellation notices immediately.
                        </p>
                      </div>
                    </div>
                    <div className="mini-list" style={{ marginTop: 10 }}>
                      {alerts
                        .filter((a) => !a.read)
                        .map((a) => (
                          <div
                            key={a.id}
                            className="mini-item"
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 12,
                              background: '#FFFFFF',
                            }}
                          >
                            <div>
                              <strong style={{ color: a.severity === 'urgent' ? '#991B1B' : '#0F172A' }}>
                                {a.title}
                              </strong>
                              <div className="muted">{a.message}</div>
                            </div>
                            <button
                              className="btn-outline"
                              onClick={async () => {
                                await webApi.markOperatorAlertRead(a.id);
                                loadMyAccount();
                              }}
                            >
                              Acknowledge
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                <div className="card">
                  <div className="toolbar">
                    <div>
                      <h3>Passenger Reviews &amp; Response SLA ({reviews.length})</h3>
                      <p className="muted">
                        Reviews ≤ 3★ or containing service issues require an immediate official operator response. If unresponded, SafarGo escalates them automatically.
                      </p>
                    </div>
                    <div className="chip-row">
                      <span className="pill amber">
                        Needs Attention: {unrespondedAttentionCount}
                      </span>
                      <span className="pill red">
                        SafarGo Escalated:{' '}
                        {reviews.filter((r) => r.escalationStatus === 'escalated_by_safargo').length}
                      </span>
                    </div>
                  </div>

                  {reviews.length === 0 ? (
                    <p className="muted" style={{ marginTop: 10 }}>
                      No passenger reviews received yet for your fleet.
                    </p>
                  ) : (
                    <div className="dash-stack" style={{ marginTop: 14 }}>
                      {reviews.map((rev: any) => (
                        <div
                          key={rev.id}
                          style={{
                            border: '1px solid var(--border)',
                            borderColor:
                              rev.escalationStatus === 'escalated_by_safargo'
                                ? '#EF4444'
                                : rev.requiresAttention && !rev.operatorResponse
                                  ? '#F59E0B'
                                  : 'var(--border)',
                            borderRadius: 14,
                            padding: 14,
                            background:
                              rev.escalationStatus === 'escalated_by_safargo'
                                ? '#FEF2F2'
                                : '#FFFFFF',
                          }}
                        >
                          <div className="toolbar-line">
                            <div>
                              <strong>{rev.passengerName}</strong> •{' '}
                              <span style={{ color: '#D97706', fontWeight: 800 }}>
                                {'★'.repeat(rev.rating)} ({rev.rating}/5)
                              </span>
                              <div className="muted">
                                {new Date(rev.createdAt).toLocaleString()}
                              </div>
                            </div>
                            <div>
                              {rev.escalationStatus === 'escalated_by_safargo' && !rev.operatorResponse ? (
                                <span className="pill red">SAFARGO ESCALATED • REPLY ASAP</span>
                              ) : rev.requiresAttention && !rev.operatorResponse ? (
                                <span className="pill amber">REQUIRES ATTENTION</span>
                              ) : rev.operatorResponse ? (
                                <span className="pill green">RESPONDED</span>
                              ) : (
                                <span className="pill">STANDARD REVIEW</span>
                              )}
                            </div>
                          </div>

                          <p style={{ marginTop: 8, fontSize: 13.5, color: 'var(--text)' }}>
                            {rev.comment || <em>(Passenger submitted star rating with no comment)</em>}
                          </p>
                          {rev.attentionReason && (
                            <div style={{ fontSize: 11.5, color: '#B45309', marginTop: 4 }}>
                              Flag: {rev.attentionReason}
                            </div>
                          )}

                          {rev.operatorResponse ? (
                            <div
                              style={{
                                marginTop: 10,
                                padding: 10,
                                borderRadius: 10,
                                background: '#F0FDF4',
                                border: '1px solid #BBF7D0',
                                fontSize: 12.5,
                              }}
                            >
                              <strong style={{ color: '#166534' }}>Your Official Response:</strong>{' '}
                              {rev.operatorResponse}
                            </div>
                          ) : (
                            <div className="inline-edit" style={{ marginTop: 10 }}>
                              <input
                                style={{ flex: 1 }}
                                placeholder="Write your official response & resolution for this passenger..."
                                value={reviewReplyDraft[rev.id] || ''}
                                onChange={(e) =>
                                  setReviewReplyDraft({
                                    ...reviewReplyDraft,
                                    [rev.id]: e.target.value,
                                  })
                                }
                              />
                              <button
                                className="btn-primary"
                                onClick={async () => {
                                  const txt = (reviewReplyDraft[rev.id] || '').trim();
                                  if (!txt) return;
                                  await webApi.respondOperatorReview(rev.id, txt);
                                  showToast('Review response sent & SLA resolved.');
                                  setReviewReplyDraft({ ...reviewReplyDraft, [rev.id]: '' });
                                  loadMyAccount();
                                }}
                              >
                                Respond Now
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* 8. COMPANY PROFILE */}
            {section === 'profile' && (
              <div className="dash-stack anim-in">
                <div className="card">
                  <h3>Company Profile &amp; Verification</h3>
                  <div className="grid-2" style={{ marginTop: 12 }}>
                    <div className="mini-item">
                      <strong>Company Name:</strong> {operator.name} ({operator.code})
                      <div className="muted">License: {operator.licenseNumber || 'Verified Operator'}</div>
                      <div className="muted">HQ City: {operator.hqCity || 'Hyderabad'}</div>
                    </div>
                    <div className="mini-item">
                      <strong>Account Status:</strong>{' '}
                      <span className={`pill ${operator.verified ? 'green' : 'amber'}`}>
                        {operator.verified ? 'VERIFIED & ACTIVE' : operator.accountStatus}
                      </span>
                      <div className="muted" style={{ marginTop: 6 }}>
                        Login Email: {operator.loginEmail} • Contact: {operator.contactEmail}
                      </div>
                      <div className="muted">
                        Fleet Currency: <strong>{currency}</strong>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 9. HELP & SUPPORT */}
            {section === 'help' && (
              <div className="dash-stack anim-in">
                <div className="card">
                  <h3>Quick Operator Handbook — Simple Step-by-Step Guide</h3>
                  <div className="grid-2" style={{ marginTop: 12 }}>
                    <div className="mini-item">
                      <strong>Step 1 — Register Your Buses Once</strong>
                      <div className="muted">
                        Open <em>My Buses</em>, choose AC/Non-AC &amp; Sleeper/Seater, customize your seats in the visual layout editor, and save. You never have to redraw seats again.
                      </div>
                    </div>
                    <div className="mini-item">
                      <strong>Step 2 — Add Your Approved Routes</strong>
                      <div className="muted">
                        Open <em>My Routes</em> to configure origin, destination, intermediate stops, and boarding/dropping bays with automatic KM calculation.
                      </div>
                    </div>
                    <div className="mini-item">
                      <strong>Step 3 — Launch a Trip via Guided Wizard</strong>
                      <div className="muted">
                        Click <em>Create Trip</em> in the top bar. Pick Bus, Pick Route, pick Date &amp; Price per seat, Preview &amp; Publish immediately to passengers.
                      </div>
                    </div>
                    <div className="mini-item">
                      <strong>Step 4 — Board Passengers via QR Scanner</strong>
                      <div className="muted">
                        On <em>Bookings &amp; Passengers</em>, select your active trip and scan each passenger’s unique seat QR. Offline scans queue automatically for sync.
                      </div>
                    </div>
                  </div>
                  <div style={{ marginTop: 14, padding: 12, borderRadius: 10, background: '#f8fafc', border: '1px solid var(--border)', fontSize: 13 }}>
                    <strong>Cancellation &amp; SLA Policy:</strong> Cancel low-occupancy trips at least{' '}
                    <strong>24 hours</strong> before departure to avoid customer-booking liability penalties. Respond to customer low-rating reviews within <strong>30 minutes</strong> to prevent SafarGo escalation.
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Low-Occupancy Operator Trip Cancellation Modal (24h Advance Policy) */}
      {cancelTripTarget && (
        <div
          className="modal-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div className="card" style={{ maxWidth: 520, width: '100%', padding: 24 }}>
            <div className="toolbar-line">
              <h3>Cancel Low-Occupancy Trip • {cancelTripTarget.busNumber}</h3>
              <button className="btn-outline" onClick={() => setCancelTripTarget(null)}>
                ✕
              </button>
            </div>
            <p className="muted" style={{ marginTop: 6 }}>
              {cancelTripTarget.origin} → {cancelTripTarget.destination} (Departs{' '}
              {new Date(cancelTripTarget.departureTime).toLocaleString()})
            </p>

            {(() => {
              const bookedCount = (cancelTripTarget.passengerBookedSeats ?? []).length;
              const hoursLeft =
                (new Date(cancelTripTarget.departureTime).getTime() - Date.now()) / 3_600_000;
              const isPenaltyFree = hoursLeft >= 24 || bookedCount === 0;
              return (
                <div
                  className="notice"
                  style={{
                    marginTop: 12,
                    background: isPenaltyFree ? '#DCFCE7' : '#FEF2F2',
                    borderColor: isPenaltyFree ? '#86EFAC' : '#FCA5A5',
                    color: isPenaltyFree ? '#166534' : '#991B1B',
                  }}
                >
                  <strong>
                    Booked Seats: {bookedCount}/{cancelTripTarget.totalSeats} • Time to Departure:{' '}
                    {Math.max(0, Math.round(hoursLeft))}h
                  </strong>
                  <div style={{ marginTop: 4, fontSize: 12.5 }}>
                    {hoursLeft >= 24
                      ? '24+ hours before departure: Penalty-free trip cancellation. Affected customers will be refunded 100% and prompted to book alternative trips.'
                      : 'WARNING: Under 24 hours before departure! Operator will be marked LIABLE for customer bookings and a late-cancellation penalty will apply.'}
                  </div>
                </div>
              );
            })()}

            <label className="mini-label" style={{ marginTop: 12 }}>
              Reason for Trip Cancellation
            </label>
            <input
              value={cancelTripReason}
              onChange={(e) => setCancelTripReason(e.target.value)}
              placeholder="e.g. Low occupancy — consolidating passengers onto next coach"
            />

            <div className="action-cell" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
              <button
                className="btn-outline"
                onClick={() => setCancelTripTarget(null)}
                disabled={cancelTripLoading}
              >
                Keep Trip
              </button>
              <button
                className="btn-sm red"
                disabled={cancelTripLoading}
                onClick={async () => {
                  setCancelTripLoading(true);
                  try {
                    const res = await webApi.cancelScheduleOperator(
                      cancelTripTarget.id,
                      cancelTripReason || 'Low seat occupancy'
                    );
                    showToast(
                      `Trip cancelled. ${res.cancelledBookingsCount} booking(s) refunded (${
                        res.operatorLiable
                          ? `Operator Liable • Penalty ${currency} ${res.penaltyAmount}`
                          : 'Penalty-Free 24h+'
                      }).`
                    );
                    setCancelTripTarget(null);
                    loadMyAccount();
                  } catch (err) {
                    showToast((err as Error).message);
                  } finally {
                    setCancelTripLoading(false);
                  }
                }}
              >
                {cancelTripLoading ? 'Cancelling...' : 'Confirm Cancel Trip & Alert Customers'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 11-Step Trip Creation / Editing Wizard Modal */}
      {wizardOpen && (
        <TripWizardModal
          operator={operator}
          buses={registeredBuses}
          routes={routes}
          commissionRatePct={commissionRatePct}
          currency={currency}
          editingSchedule={editingTrip}
          preselectedRouteId={wizardPreRouteId}
          preselectedBusId={wizardPreBusId}
          onClose={() => {
            setWizardOpen(false);
            setEditingTrip(null);
            setWizardPreRouteId(null);
            setWizardPreBusId(null);
          }}
          onOpenBusDesigner={() => setSection('buses')}
          onSaved={loadMyAccount}
          onNotice={showToast}
        />
      )}

      {/* Visual Seat Pricing & Blocking Studio Modal */}
      {seatManagerTrip && (
        <TripSeatManager
          schedule={seatManagerTrip}
          currency={currency}
          onClose={() => setSeatManagerTrip(null)}
          onSaved={loadMyAccount}
          onNotice={showToast}
        />
      )}

      {/* Operator-Only Passenger Camera Check-In / QR Scanner */}
      <OperatorQrScannerModal
        open={qrScannerOpen}
        schedules={schedules}
        initialScheduleId={manifestScheduleId || undefined}
        defaultStaffName={operator?.name || qrStaffName}
        onClose={() => setQrScannerOpen(false)}
        onBoarded={(scannedSchId) => {
          const targetId = scannedSchId || manifestScheduleId;
          if (targetId) {
            webApi.getManifest(targetId).then(setManifest).catch(() => {});
          }
          loadMyAccount();
        }}
      />

      {/* TRANSACTION / SETTLEMENT BREAKDOWN MODAL */}
      {selectedPayTxn && (
        <div
          className="modal-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.6)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setSelectedPayTxn(null)}
        >
          <div className="card" style={{ width: '100%', maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="toolbar-line">
              <h3 style={{ margin: 0 }}>Transaction &amp; Settlement Breakdown</h3>
              <button type="button" className="btn-xs" onClick={() => setSelectedPayTxn(null)}>
                Close
              </button>
            </div>
            <div style={{ marginTop: 12, display: 'grid', gap: 6, fontSize: 13.5 }}>
              <div><strong>Transaction ID:</strong> <code>{selectedPayTxn.transactionId}</code></div>
              {selectedPayTxn.settlementId && (
                <div><strong>Settlement ID:</strong> <code>{selectedPayTxn.settlementId}</code></div>
              )}
              <div><strong>Date &amp; Time:</strong> {new Date(selectedPayTxn.dateTime).toLocaleString()}</div>
              <div><strong>Trip:</strong> {selectedPayTxn.tripLabel}</div>
              {selectedPayTxn.pnr && <div><strong>Booking PNR:</strong> {selectedPayTxn.pnr}</div>}
              <div><strong>Gross Amount:</strong> {currency} {selectedPayTxn.grossAmount}</div>
              <div><strong>SafarGo Commission:</strong> {currency} {selectedPayTxn.commissionAmount}</div>
              <div><strong>Refund Deduction:</strong> {currency} {selectedPayTxn.refundAmount}</div>
              <div><strong>Net Operator Earnings:</strong> {currency} {selectedPayTxn.netOperatorAmount}</div>
              <div><strong>Amount Paid:</strong> {currency} {selectedPayTxn.amountPaid}</div>
              <div><strong>Method / Ref:</strong> {selectedPayTxn.paymentMethod || 'N/A'} / {selectedPayTxn.paymentReference || 'N/A'}</div>
              <div><strong>Remaining Balance After Transaction:</strong> <strong>{currency} {selectedPayTxn.remainingBalanceAfter}</strong></div>
              <div><strong>Status:</strong> <span className="pill">{selectedPayTxn.status}</span></div>
              <div className="muted" style={{ marginTop: 6 }}>{selectedPayTxn.description}</div>
            </div>
          </div>
        </div>
      )}

      {/* COMPLETE TRIP HISTORY & FINANCIAL DETAIL MODAL */}
      {selectedTripDetail && (
        <div
          className="modal-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.65)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setSelectedTripDetail(null)}
        >
          <div
            className="card"
            style={{ width: '100%', maxWidth: 860, maxHeight: '90vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="toolbar-line">
              <div>
                <h3 style={{ margin: 0 }}>
                  Trip Report • {selectedTripDetail.schedule.busNumber} ({selectedTripDetail.schedule.origin} → {selectedTripDetail.schedule.destination})
                </h3>
                <div className="muted" style={{ fontSize: 12 }}>
                  Trip ID: <code>{selectedTripDetail.schedule.id}</code> • Status:{' '}
                  <strong>{selectedTripDetail.category.toUpperCase()}</strong> • Departure:{' '}
                  {new Date(selectedTripDetail.schedule.departureTime).toLocaleString()}
                </div>
              </div>
              <button type="button" className="btn-xs" onClick={() => setSelectedTripDetail(null)}>
                Close
              </button>
            </div>

            <div className="kpi-grid" style={{ marginTop: 12 }}>
              <div className="kpi card">
                <span>Seats (Booked / Cancelled / Total)</span>
                <strong>
                  {selectedTripDetail.bookedSeats} / {selectedTripDetail.cancelledSeats} / {selectedTripDetail.totalSeats}
                </strong>
              </div>
              <div className="kpi card">
                <span>Boarding (Onboarded / Absent)</span>
                <strong>
                  {selectedTripDetail.onboardedPassengers} / {selectedTripDetail.absentPassengers}
                </strong>
              </div>
              <div className="kpi card">
                <span>Gross / Commission / Refunds</span>
                <strong>
                  {selectedTripDetail.currency} {selectedTripDetail.grossRevenue} / -{selectedTripDetail.commission} / {selectedTripDetail.refundsIssued}
                </strong>
              </div>
              <div className="kpi card accent">
                <span>Net Trip Earnings</span>
                <strong>{selectedTripDetail.currency} {selectedTripDetail.netEarnings}</strong>
                <div className="muted" style={{ fontSize: 11 }}>Settlement: {selectedTripDetail.settlementStatus}</div>
              </div>
            </div>

            <h4 style={{ marginTop: 14 }}>Passenger Attendance &amp; Booking Roster ({selectedTripDetail.passengers?.length || 0})</h4>
            {(selectedTripDetail.passengers ?? []).length === 0 ? (
              <p className="muted">No passengers booked on this trip.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>PNR</th>
                      <th>Seat</th>
                      <th>Passenger</th>
                      <th>Boarding / Drop</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedTripDetail.passengers.map((p: any, idx: number) => (
                      <tr key={`${p.bookingId}-${p.seat}-${idx}`}>
                        <td><code>{p.pnr}</code></td>
                        <td><strong>{p.seat}</strong></td>
                        <td>
                          {p.passengerName}
                          <div className="muted" style={{ fontSize: 11 }}>{p.passengerPhone}</div>
                        </td>
                        <td>{p.boardingPoint} → {p.droppingPoint}</td>
                        <td>
                          {p.bookingStatus === 'CANCELLED' ? (
                            <span className="pill red">CANCELLED ({p.refundStatus})</span>
                          ) : p.checkedIn ? (
                            <span className="pill green">ONBOARDED</span>
                          ) : p.absent ? (
                            <span className="pill amber">ABSENT</span>
                          ) : (
                            <span className="pill">YET TO ONBOARD</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h4 style={{ marginTop: 14 }}>Trip Activity Log</h4>
            {(selectedTripDetail.activityHistory ?? []).map((a: any, i: number) => (
              <div key={i} className="complaint-box">
                <strong>{a.event}</strong> • {new Date(a.timestamp).toLocaleString()}
                <div className="muted">{a.details}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Mandatory Early Trip Departure Reason Confirmation Modal */}
      {earlyModalTrip && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!earlySubmitting) setEarlyModalTrip(null);
          }}
        >
          <div className="modal-panel" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Early Trip Departure</h3>
            <p className="muted" style={{ marginTop: 4 }}>
              You are starting trip <strong>{earlyModalTrip.busNumber}</strong> ({earlyModalTrip.origin} →{' '}
              {earlyModalTrip.destination}) before its scheduled departure time (
              {new Date(earlyModalTrip.departureTime).toLocaleString()}). Please provide a reason.
            </p>
            <label className="mini-label" style={{ display: 'block', marginTop: 10 }}>
              Reason for Early Departure *
            </label>
            <textarea
              rows={3}
              placeholder="Enter reason for early departure"
              value={earlyReasonText}
              onChange={(e) => setEarlyReasonText(e.target.value)}
              style={{ width: '100%', marginTop: 6 }}
            />
            <div className="action-cell" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
              <button
                type="button"
                className="btn-outline"
                disabled={earlySubmitting}
                onClick={() => setEarlyModalTrip(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={earlySubmitting || !earlyReasonText.trim()}
                onClick={() => executeStartLiveTrip(earlyModalTrip, earlyReasonText.trim())}
              >
                {earlySubmitting ? 'Starting Trip...' : 'Confirm and Start Trip'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
