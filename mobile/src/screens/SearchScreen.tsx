import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CalendarModal } from '../components/CalendarModal';
import { CheckoutModal } from '../components/CheckoutModal';
import { LanguageModal } from '../components/LanguageModal';
import { NotificationsModal } from '../components/NotificationsModal';
import { QrTicketModal } from '../components/QrTicketModal';
import { SeatMapModal } from '../components/SeatMapModal';
import { SkeletonLoader } from '../components/SkeletonLoader';
import { useApp } from '../context/AppContext';
import { safargoApi } from '../services/api';
import { triggerLocalPush } from '../services/notifications';
import { COLORS, SHADOW } from '../theme';
import { Booking, Schedule, SeatHold, TimeBucket } from '../types';
import { formatDuration, formatIsoDisplay, formatTime, getDateOptions } from '../utils/format';

const TIME_WINDOWS: {
  id: TimeBucket;
  short: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  { id: 'night', short: '12–6 AM', label: '12 AM – 6 AM', icon: 'moon-outline' },
  { id: 'morning', short: '6 AM–12 PM', label: '6 AM – 12 PM', icon: 'sunny-outline' },
  { id: 'afternoon', short: '12–6 PM', label: '12 PM – 6 PM', icon: 'partly-sunny-outline' },
  { id: 'evening', short: '6 PM–12 AM', label: '6 PM – 12 AM', icon: 'cloudy-night-outline' },
];

export const SearchScreen: React.FC = () => {
  const {
    sessionId,
    authRole,
    authToken,
    loyalty,
    cities,
    appCountry,
    appCountryName,
    setAppCountry,
    operators,
    t,
    unreadCount,
    backendConnected,
    backendError,
    apiBaseUrl,
    syncVersion,
    setActiveHold,
    refreshSync,
    openLiveTracking,
    openAuthPrompt,
    pendingBookingFlow,
    setPendingBookingFlow,
    explorePreset,
    setActiveSearchContext,
    registerBackHandler,
    logout,
  } = useApp();

  const dateOptions = useMemo(() => getDateOptions(5), []);

  const [tripType, setTripType] = useState<'one-way' | 'round-trip'>('one-way');
  const [origin, setOrigin] = useState('Hyderabad - All Stops');
  const [destination, setDestination] = useState('Bengaluru - All Stops');
  const [date, setDate] = useState(dateOptions[0].isoDate);
  const [returnDate, setReturnDate] = useState(dateOptions[1].isoDate);

  // Filters: location, pickup/drop points, price, departure/arrival timing, seats required, bus type, stops, operator, rating, policies, sort
  const [pickupPoint, setPickupPoint] = useState('');
  const [dropPoint, setDropPoint] = useState('');
  const [minSeats, setMinSeats] = useState<number>(1);
  const [busType, setBusType] = useState<string>('all');
  const [stopsCount, setStopsCount] = useState<string>('any');
  const [maxPrice, setMaxPrice] = useState<number | undefined>();
  const [departureBucket, setDepartureBucket] = useState<TimeBucket | undefined>();
  const [arrivalBucket, setArrivalBucket] = useState<TimeBucket | undefined>();
  const [operatorId, setOperatorId] = useState<string | undefined>();
  const [minRating, setMinRating] = useState<number | undefined>();
  const [freeCancellation, setFreeCancellation] = useState<boolean>(false);
  const [liveTrackingOnly, setLiveTrackingOnly] = useState<boolean>(false);
  const [hasDeals, setHasDeals] = useState<boolean>(false);
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>([]);
  const [sort, setSort] = useState<string>('recommended');
  const [expandedCardPointsId, setExpandedCardPointsId] = useState<string | null>(null);
  const [corridorPickups, setCorridorPickups] = useState<string[]>([]);
  const [corridorDrops, setCorridorDrops] = useState<string[]>([]);

  const searchSessionSeqRef = useRef(0);
  const resultsViewedAtRef = useRef<number | undefined>(undefined);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [returnSchedules, setReturnSchedules] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [resultsScreenVisible, setResultsScreenVisible] = useState(false);

  // Modals
  const [cityPickerFor, setCityPickerFor] = useState<'origin' | 'destination' | null>(null);
  const [citySearch, setCitySearch] = useState('');
  const [citySearchLoading, setCitySearchLoading] = useState(false);
  const [areaResults, setAreaResults] = useState<
    {
      name: string;
      area?: string;
      city?: string;
      state?: string;
      country?: string;
      defaultTerminal: string;
      isCityLevel?: boolean;
      isPopular?: boolean;
      category?: string;
    }[]
  >([]);
  const cityCacheRef = useRef<
    Record<
      string,
      {
        name: string;
        area?: string;
        city?: string;
        state?: string;
        country?: string;
        defaultTerminal: string;
        isCityLevel?: boolean;
        isPopular?: boolean;
        category?: string;
      }[]
    >
  >({});
  const cityReqSeqRef = useRef(0);
  const [calendarFor, setCalendarFor] = useState<'date' | 'returnDate' | null>(null);
  const [routeInfoItem, setRouteInfoItem] = useState<Schedule | null>(null);
  const [filterVisible, setFilterVisible] = useState(false);
  const [langVisible, setLangVisible] = useState(false);
  const [notifVisible, setNotifVisible] = useState(false);

  // Booking Flow State
  const [selectedOutbound, setSelectedOutbound] = useState<Schedule | null>(null);
  const [outboundSeats, setOutboundSeats] = useState<string[]>([]);
  const [outboundFare, setOutboundFare] = useState(0);
  const [outboundBoardingPoint, setOutboundBoardingPoint] = useState<string | undefined>();
  const [outboundDroppingPoint, setOutboundDroppingPoint] = useState<string | undefined>();
  const [seatModalStep, setSeatModalStep] = useState<'outbound' | 'return' | null>(null);
  const [returnListVisible, setReturnListVisible] = useState(false);
  const [selectedReturn, setSelectedReturn] = useState<Schedule | null>(null);
  const [returnSeats, setReturnSeats] = useState<string[]>([]);
  const [returnFare, setReturnFare] = useState(0);
  const [returnBoardingPoint, setReturnBoardingPoint] = useState<string | undefined>();
  const [returnDroppingPoint, setReturnDroppingPoint] = useState<string | undefined>();

  const [checkoutHold, setCheckoutHold] = useState<SeatHold | null>(null);
  const [checkoutVisible, setCheckoutVisible] = useState(false);
  const [confirmedBooking, setConfirmedBooking] = useState<Booking | null>(null);

  // Android Hardware Back Navigation Stack for Search & Booking Modals
  useEffect(() => {
    return registerBackHandler(() => {
      if (confirmedBooking !== null) {
        setConfirmedBooking(null);
        return true;
      }
      if (langVisible) {
        setLangVisible(false);
        return true;
      }
      if (notifVisible) {
        setNotifVisible(false);
        return true;
      }
      if (routeInfoItem !== null) {
        setRouteInfoItem(null);
        return true;
      }
      if (calendarFor !== null) {
        setCalendarFor(null);
        return true;
      }
      if (checkoutVisible) {
        setCheckoutVisible(false);
        return true;
      }
      if (seatModalStep !== null) {
        setSeatModalStep(null);
        return true;
      }
      if (returnListVisible) {
        setReturnListVisible(false);
        return true;
      }
      if (filterVisible) {
        setFilterVisible(false);
        return true;
      }
      if (cityPickerFor !== null) {
        setCityPickerFor(null);
        setCitySearch('');
        return true;
      }
      if (resultsScreenVisible) {
        setResultsScreenVisible(false);
        return true;
      }
      return false;
    });
  }, [
    registerBackHandler,
    confirmedBooking,
    langVisible,
    notifVisible,
    routeInfoItem,
    calendarFor,
    checkoutVisible,
    seatModalStep,
    returnListVisible,
    filterVisible,
    cityPickerFor,
    resultsScreenVisible,
  ]);

  const fetchBuses = useCallback(async () => {
    setLoading(true);
    setSearchError('');
    try {
      const res = await safargoApi.searchSchedules({
        origin,
        destination,
        pickupPoint: pickupPoint.trim() || undefined,
        dropPoint: dropPoint.trim() || undefined,
        date,
        minSeats: minSeats > 1 ? minSeats : undefined,
        busType: busType !== 'all' ? busType : undefined,
        stopsCount: stopsCount !== 'any' ? stopsCount : undefined,
        maxPrice,
        departureBucket,
        arrivalBucket,
        operatorId,
        minRating,
        freeCancellation,
        liveTrackingOnly,
        hasDeals,
        sort,
      });
      setSchedules(res.schedules);
      searchSessionSeqRef.current += 1;
      resultsViewedAtRef.current = Date.now();
    } catch (e: any) {
      setSearchError(e?.message || 'Unable to load buses. Please retry.');
    } finally {
      setLoading(false);
    }
  }, [
    origin,
    destination,
    pickupPoint,
    dropPoint,
    date,
    minSeats,
    busType,
    stopsCount,
    maxPrice,
    departureBucket,
    arrivalBucket,
    operatorId,
    minRating,
    freeCancellation,
    liveTrackingOnly,
    hasDeals,
    sort,
  ]);

  useEffect(() => {
    if (!explorePreset) return;
    if (explorePreset.origin) setOrigin(explorePreset.origin);
    if (explorePreset.destination) setDestination(explorePreset.destination);
    if (explorePreset.date) setDate(explorePreset.date);
    if (explorePreset.schedule) {
      setResultsScreenVisible(true);
      setSelectedOutbound(explorePreset.schedule);
      setSeatModalStep('outbound');
    }
  }, [explorePreset]);

  useEffect(() => {
    setActiveSearchContext({
      origin,
      destination,
      date,
      searchId: `mob-srch-${origin.trim().toLowerCase()}-${destination.trim().toLowerCase()}-${date}-${searchSessionSeqRef.current}`,
      resultsViewedAtMs: resultsScreenVisible && schedules.length > 0 ? resultsViewedAtRef.current : undefined,
      inProgress: resultsScreenVisible && schedules.length > 0 && Boolean(destination.trim()) && !confirmedBooking,
    });
  }, [origin, destination, date, resultsScreenVisible, schedules.length, confirmedBooking, setActiveSearchContext]);

  useEffect(() => {
    let active = true;
    safargoApi
      .getCorridorSuggestions(origin, destination)
      .then((res) => {
        if (!active) return;
        setCorridorPickups((res.suggestedPickups || []).map((p: any) => p.name));
        setCorridorDrops((res.suggestedDroppings || []).map((d: any) => d.name));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [origin, destination]);

  const knownBoardingPoints = useMemo(() => {
    const set = new Set<string>(corridorPickups);
    schedules.forEach((s) => {
      if (s.originTerminal) set.add(s.originTerminal);
      s.boardingPoints?.forEach((p) => set.add(p));
    });
    return Array.from(set).slice(0, 16);
  }, [corridorPickups, schedules]);

  const knownDroppingPoints = useMemo(() => {
    const set = new Set<string>(corridorDrops);
    schedules.forEach((s) => {
      if (s.destinationTerminal) set.add(s.destinationTerminal);
      s.droppingPoints?.forEach((p) => set.add(p));
    });
    return Array.from(set).slice(0, 16);
  }, [corridorDrops, schedules]);

  const filteredSchedules = useMemo(() => {
    if (!selectedAmenities.length) return schedules;
    return schedules.filter((item) =>
      selectedAmenities.every((am) =>
        item.amenities.some((a) => a.toLowerCase().includes(am.toLowerCase())) ||
        (am === 'Live Tracking' && item.liveTrackingAvailable)
      )
    );
  }, [schedules, selectedAmenities]);

  useEffect(() => {
    fetchBuses();
  }, [fetchBuses, syncVersion]);

  useEffect(() => {
    if (cityPickerFor === null) return;
    let active = true;
    const raw = citySearch.trim();
    const key = raw.toLowerCase();
    const roleParam = cityPickerFor === 'destination' ? 'dropping' : 'pickup';
    const currentCityHint =
      !raw && (cityPickerFor === 'origin' ? origin : destination)
        ? (cityPickerFor === 'origin' ? origin : destination).replace(/\s*-\s*All Stops$/i, '').split(' - ')[0].trim()
        : undefined;
    const cacheKey = `${roleParam}:${currentCityHint || ''}:${key}`;
    const reqId = ++cityReqSeqRef.current;

    // 1. Instant 0ms response from cache or local/known cities as user types every letter
    const cached = cityCacheRef.current[cacheKey];
    if (cached) {
      setAreaResults(cached);
      setCitySearchLoading(false);
      return;
    }

    const citySeen = new Set<string>();
    const instantLocal = cities
      .map((c) => c.replace(/\s*-\s*All Stops$/i, '').split('-')[0].split(',')[0].trim())
      .filter((cityOnly) => {
        const lower = cityOnly.toLowerCase();
        if (!cityOnly || citySeen.has(lower)) return false;
        if (key && !lower.includes(key)) return false;
        citySeen.add(lower);
        return true;
      })
      .map((cityOnly) => ({
        name: `${cityOnly} - All Stops`,
        city: cityOnly,
        defaultTerminal: `All ${cityOnly} Stops`,
        isCityLevel: true as const,
      }));
    if (!raw && areaResults.length === 0) {
      setAreaResults(instantLocal);
    }

    // Query centralized backend smart locations so both City-All Stops & Popular pickups appear immediately
    setCitySearchLoading(true);
    const timer = setTimeout(() => {
      safargoApi
        .getLocationSuggestions({
          q: raw,
          city: raw ? undefined : currentCityHint,
          role: roleParam,
          country: appCountryName,
        })
        .then((res) => {
          if (!active || reqId !== cityReqSeqRef.current) return;
          const cityItems = (res.cityOption ? [res.cityOption, ...res.matchingCities.filter((m) => m.city !== res.cityOption!.city)] : res.matchingCities)
            .slice(0, 6)
            .map((c) => ({
              name: c.name,
              city: c.city,
              state: c.state,
              country: c.country,
              defaultTerminal: `Search all eligible stops in ${c.city}`,
              isCityLevel: true as const,
            }));
          const popItems = [...res.popularLocations, ...res.otherLocations].map((l) => ({
            name: `${l.city} - ${l.name}`,
            area: l.name,
            city: l.city,
            state: l.state,
            country: l.country,
            defaultTerminal: `${l.landmark || l.address}`,
            isCityLevel: false as const,
            isPopular: Boolean(l.isPopular),
            category: l.category,
          }));
          const combined = [...cityItems, ...popItems];
          cityCacheRef.current[cacheKey] = combined;
          setAreaResults(combined);
        })
        .catch(() => {
          if (!active || reqId !== cityReqSeqRef.current) return;
          setAreaResults(instantLocal);
        })
        .finally(() => {
          if (active && reqId === cityReqSeqRef.current) {
            setCitySearchLoading(false);
          }
        });
    }, raw.length === 0 ? 0 : 45);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cityPickerFor, citySearch, cities, origin, destination, appCountryName]);

  const swapCities = () => {
    setOrigin(destination);
    setDestination(origin);
    setPickupPoint(dropPoint);
    setDropPoint(pickupPoint);
  };

  const lockSeatsAndProceed = useCallback(
    async (
      outSch: Schedule,
      outSeats: string[],
      retSch: Schedule | null,
      retSeats: string[],
      overrides?: {
        outFare?: number;
        outBoarding?: string;
        outDropping?: string;
        retFare?: number;
        retBoarding?: string;
        retDropping?: string;
      }
    ) => {
      if (!authToken || !authRole) {
        setPendingBookingFlow({
          outboundSchedule: outSch,
          outboundSeats: outSeats,
          outboundFare: overrides?.outFare ?? outboundFare,
          outboundBoardingPoint: overrides?.outBoarding ?? outboundBoardingPoint,
          outboundDroppingPoint: overrides?.outDropping ?? outboundDroppingPoint,
          returnSchedule: retSch,
          returnSeats: retSeats,
          returnFare: overrides?.retFare ?? returnFare,
          returnBoardingPoint: overrides?.retBoarding ?? returnBoardingPoint,
          returnDroppingPoint: overrides?.retDropping ?? returnDroppingPoint,
        });
        openAuthPrompt('login');
        return;
      }
      try {
        const res = await safargoApi.createHold({
          sessionId,
          scheduleId: outSch.id,
          outboundSeats: outSeats,
          returnScheduleId: retSch?.id,
          returnSeats: retSeats.length ? retSeats : undefined,
        });
        setCheckoutHold(res.hold);
        setActiveHold(res.hold);
        setCheckoutVisible(true);
        triggerLocalPush(
          'Seats Held for 5 Minutes',
          'Complete payment within 5 minutes before your seats auto-release.',
          240
        );
        await fetchBuses();
      } catch (err) {
        Alert.alert('Seat Unavailable', (err as Error).message);
        await fetchBuses();
      }
    },
    [
      authToken,
      authRole,
      sessionId,
      outboundFare,
      outboundBoardingPoint,
      outboundDroppingPoint,
      returnFare,
      returnBoardingPoint,
      returnDroppingPoint,
      setPendingBookingFlow,
      openAuthPrompt,
      setActiveHold,
      fetchBuses,
    ]
  );

  // Resume interrupted checkout seamlessly once customer authenticates
  useEffect(() => {
    if (!authToken || authRole !== 'passenger' || !pendingBookingFlow) return;
    const flow = pendingBookingFlow;
    setPendingBookingFlow(null);
    setSelectedOutbound(flow.outboundSchedule);
    setOutboundSeats(flow.outboundSeats);
    setOutboundFare(flow.outboundFare);
    setOutboundBoardingPoint(flow.outboundBoardingPoint);
    setOutboundDroppingPoint(flow.outboundDroppingPoint);
    setSelectedReturn(flow.returnSchedule);
    setReturnSeats(flow.returnSeats);
    setReturnFare(flow.returnFare);
    setReturnBoardingPoint(flow.returnBoardingPoint);
    setReturnDroppingPoint(flow.returnDroppingPoint);
    lockSeatsAndProceed(
      flow.outboundSchedule,
      flow.outboundSeats,
      flow.returnSchedule,
      flow.returnSeats,
      {
        outFare: flow.outboundFare,
        outBoarding: flow.outboundBoardingPoint,
        outDropping: flow.outboundDroppingPoint,
        retFare: flow.returnFare,
        retBoarding: flow.returnBoardingPoint,
        retDropping: flow.returnDroppingPoint,
      }
    );
  }, [authToken, authRole, pendingBookingFlow, setPendingBookingFlow, lockSeatsAndProceed]);

  const handleOutboundSeatsConfirmed = async (
    seats: string[],
    fare: number,
    boardingPoint?: string,
    droppingPoint?: string
  ) => {
    if (!selectedOutbound) return;
    setOutboundSeats(seats);
    setOutboundFare(fare);
    setOutboundBoardingPoint(boardingPoint);
    setOutboundDroppingPoint(droppingPoint);
    setSeatModalStep(null);

    if (tripType === 'round-trip') {
      try {
        const retRes = await safargoApi.searchSchedules({
          origin: destination,
          destination: origin,
          date: returnDate,
          sort: 'departure_asc',
        });
        setReturnSchedules(retRes.schedules);
        setReturnListVisible(true);
      } catch (err) {
        Alert.alert('Return Search Error', (err as Error).message);
      }
    } else {
      setSelectedReturn(null);
      setReturnSeats([]);
      setReturnFare(0);
      setReturnBoardingPoint(undefined);
      setReturnDroppingPoint(undefined);
      await lockSeatsAndProceed(selectedOutbound, seats, null, [], {
        outFare: fare,
        outBoarding: boardingPoint,
        outDropping: droppingPoint,
      });
    }
  };

  const handleReturnSeatsConfirmed = async (
    seats: string[],
    fare: number,
    boardingPoint?: string,
    droppingPoint?: string
  ) => {
    if (!selectedOutbound || !selectedReturn) return;
    setReturnSeats(seats);
    setReturnFare(fare);
    setReturnBoardingPoint(boardingPoint);
    setReturnDroppingPoint(droppingPoint);
    setSeatModalStep(null);
    await lockSeatsAndProceed(selectedOutbound, outboundSeats, selectedReturn, seats, {
      retFare: fare,
      retBoarding: boardingPoint,
      retDropping: droppingPoint,
    });
  };

  const handleCancelHold = async () => {
    setCheckoutVisible(false);
    if (checkoutHold) {
      try {
        await safargoApi.releaseHold(checkoutHold.id);
      } catch {
        // ignore if already expired
      }
      setCheckoutHold(null);
      setActiveHold(null);
      fetchBuses();
    }
  };

  const activeFilterCount =
    (pickupPoint.trim() ? 1 : 0) +
    (dropPoint.trim() ? 1 : 0) +
    (minSeats > 1 ? 1 : 0) +
    (busType !== 'all' ? 1 : 0) +
    (stopsCount !== 'any' ? 1 : 0) +
    (maxPrice ? 1 : 0) +
    (departureBucket ? 1 : 0) +
    (arrivalBucket ? 1 : 0) +
    (operatorId ? 1 : 0) +
    (minRating ? 1 : 0) +
    (freeCancellation ? 1 : 0) +
    (liveTrackingOnly ? 1 : 0) +
    (hasDeals ? 1 : 0) +
    selectedAmenities.length;

  const handleNavigateToResults = () => {
    const oClean = origin.replace(/\s*-\s*All Stops$/i, '').split('-')[0].trim().toLowerCase();
    const dClean = destination.replace(/\s*-\s*All Stops$/i, '').split('-')[0].trim().toLowerCase();
    if (!oClean || !dClean) {
      Alert.alert('Missing City', 'Please select both source and destination cities.');
      return;
    }
    if (oClean === dClean) {
      Alert.alert('Invalid Search', 'Source and destination cities cannot be the same.');
      return;
    }
    setResultsScreenVisible(true);
    fetchBuses();
  };

  return (
    <View style={styles.container}>
      {!resultsScreenVisible ? (
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Top Hero Header */}
        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <View>
              <Text style={styles.brand}>SafarGo</Text>
              <Text style={styles.tagline}>{t.tagline}</Text>
            </View>
            <View style={styles.heroActions}>
              <TouchableOpacity
                style={[styles.iconPill, { width: 'auto', paddingHorizontal: 10, gap: 4, flexDirection: 'row' }]}
                onPress={() => {
                  const next = appCountry === 'IN' ? 'SA' : 'IN';
                  cityCacheRef.current = {};
                  setAppCountry(next);
                  setOrigin(next === 'SA' ? 'Riyadh - All Stops' : 'Hyderabad - All Stops');
                  setDestination(next === 'SA' ? 'Jeddah - All Stops' : 'Bengaluru - All Stops');
                }}
              >
                <Text style={{ fontSize: 13 }}>{appCountry === 'SA' ? '🇸🇦' : '🇮🇳'}</Text>
                <Text style={{ color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' }}>
                  {appCountry === 'SA' ? 'SA' : 'IN'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.iconPill}
                onPress={() => setLangVisible(true)}
              >
                <Ionicons name="globe-outline" size={18} color="#FFFFFF" />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.iconPill}
                onPress={() => setNotifVisible(true)}
              >
                <Ionicons name="notifications-outline" size={18} color="#FFFFFF" />
                {unreadCount > 0 && (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{unreadCount}</Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.syncRow}>
            <View
              style={[
                styles.syncDot,
                { backgroundColor: backendConnected ? '#34D399' : '#F87171' },
              ]}
            />
            <Text style={styles.syncText}>
              {backendConnected ? t.liveSynced : 'Service Temporarily Unavailable'}
            </Text>
            {!authRole ? (
              <TouchableOpacity
                style={[styles.iconPill, { marginLeft: 'auto', paddingHorizontal: 10, width: 'auto' }]}
                onPress={() => openAuthPrompt('login')}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' }}>
                  Sign In
                </Text>
              </TouchableOpacity>
            ) : loyalty && !loyalty.emailVerified ? (
              <TouchableOpacity
                style={[styles.iconPill, { marginLeft: 'auto', paddingHorizontal: 10, width: 'auto', backgroundColor: 'rgba(245,158,11,0.3)' }]}
                onPress={() => openAuthPrompt('email_verify')}
              >
                <Text style={{ color: '#FEF3C7', fontSize: 11, fontWeight: '800' }}>
                  Verify Email
                </Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.iconPill, { marginLeft: 'auto', paddingHorizontal: 10, width: 'auto' }]}
                onPress={logout}
              >
                <Ionicons name="log-out-outline" size={14} color="#FFFFFF" />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {!backendConnected && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>
              {backendError || 'Unable to connect right now. Please check your internet connection and tap Retry.'}
            </Text>
            <TouchableOpacity onPress={() => { refreshSync(); fetchBuses(); }}>
              <Text style={styles.retryLink}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Search Card */}
        <View style={styles.searchCard}>
          <View style={styles.tripToggle}>
            {(['one-way', 'round-trip'] as const).map((mode) => (
              <TouchableOpacity
                key={mode}
                style={[styles.tripBtn, tripType === mode && styles.tripBtnActive]}
                onPress={() => setTripType(mode)}
              >
                <Text
                  style={[
                    styles.tripBtnText,
                    tripType === mode && styles.tripBtnTextActive,
                  ]}
                >
                  {mode === 'one-way' ? t.oneWay : t.roundTrip}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={styles.routeBox}>
            <TouchableOpacity
              style={styles.cityField}
              onPress={() => setCityPickerFor('origin')}
            >
              <Text style={styles.fieldLabel}>{t.from}</Text>
              <Text style={styles.cityValue}>{origin}</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.swapBtn} onPress={swapCities}>
              <Ionicons name="swap-vertical" size={19} color="#FFFFFF" />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cityField}
              onPress={() => setCityPickerFor('destination')}
            >
              <Text style={styles.fieldLabel}>{t.to}</Text>
              <Text style={styles.cityValue}>{destination}</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.dateHeaderRow}>
            <Text style={styles.subLabel}>{t.date}</Text>
            <TouchableOpacity
              style={styles.calendarTriggerBtn}
              onPress={() => setCalendarFor('date')}
            >
              <Ionicons name="calendar-outline" size={14} color={COLORS.primary} />
              <Text style={styles.calendarTriggerText}>Full Calendar</Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={styles.calendarDisplayBtn}
            onPress={() => setCalendarFor('date')}
          >
            <Ionicons name="calendar" size={18} color={COLORS.primary} />
            <Text style={styles.calendarDisplayText}>{formatIsoDisplay(date)}</Text>
            <Ionicons name="chevron-down" size={16} color={COLORS.textMuted} />
          </TouchableOpacity>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.dateRow}>
            {dateOptions.map((d) => {
              const active = d.isoDate === date;
              return (
                <TouchableOpacity
                  key={d.isoDate}
                  style={[styles.dateChip, active && styles.dateChipActive]}
                  onPress={() => {
                    setDate(d.isoDate);
                    if (returnDate < d.isoDate) setReturnDate(d.isoDate);
                  }}
                >
                  <Text style={[styles.dateLabel, active && { color: '#FFFFFF' }]}>
                    {d.label}
                  </Text>
                  <Text style={[styles.dateSub, active && { color: '#CCFBF1' }]}>
                    {d.sub}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {tripType === 'round-trip' && (
            <>
              <View style={[styles.dateHeaderRow, { marginTop: 10 }]}>
                <Text style={styles.subLabel}>{t.returnDate}</Text>
                <TouchableOpacity
                  style={styles.calendarTriggerBtn}
                  onPress={() => setCalendarFor('returnDate')}
                >
                  <Ionicons name="calendar-outline" size={14} color={COLORS.primary} />
                  <Text style={styles.calendarTriggerText}>Calendar</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={styles.calendarDisplayBtn}
                onPress={() => setCalendarFor('returnDate')}
              >
                <Ionicons name="calendar" size={18} color={COLORS.primary} />
                <Text style={styles.calendarDisplayText}>{formatIsoDisplay(returnDate)}</Text>
                <Ionicons name="chevron-down" size={16} color={COLORS.textMuted} />
              </TouchableOpacity>
            </>
          )}

          {/* Explicit Journey Timing Prompt (12–6 AM, 6 AM–12 PM, 12–6 PM, 6 PM–12 AM) */}
          <Text style={[styles.subLabel, { marginTop: 10 }]}>
            Preferred Journey Time (Departure Window)
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.timeSlotRow}>
            <TouchableOpacity
              style={[styles.timeChip, !departureBucket && styles.timeChipActive]}
              onPress={() => setDepartureBucket(undefined)}
            >
              <Ionicons
                name="time-outline"
                size={14}
                color={!departureBucket ? '#FFFFFF' : COLORS.primary}
              />
              <Text style={[styles.timeChipText, !departureBucket && { color: '#FFFFFF' }]}>
                Any Time
              </Text>
            </TouchableOpacity>
            {TIME_WINDOWS.map((tw) => {
              const active = departureBucket === tw.id;
              return (
                <TouchableOpacity
                  key={tw.id}
                  style={[styles.timeChip, active && styles.timeChipActive]}
                  onPress={() => setDepartureBucket(active ? undefined : tw.id)}
                >
                  <Ionicons
                    name={tw.icon}
                    size={14}
                    color={active ? '#FFFFFF' : COLORS.primary}
                  />
                  <Text style={[styles.timeChipText, active && { color: '#FFFFFF' }]}>
                    {tw.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Seats Required Stepper */}
          <View style={styles.seatsReqRow}>
            <Text style={styles.subLabel}>Passengers / Seats Required</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <TouchableOpacity
                style={styles.stepperBtn}
                onPress={() => setMinSeats((s) => Math.max(1, s - 1))}
              >
                <Ionicons name="remove" size={16} color={COLORS.navy} />
              </TouchableOpacity>
              <Text style={styles.stepperVal}>{minSeats}</Text>
              <TouchableOpacity
                style={styles.stepperBtn}
                onPress={() => setMinSeats((s) => Math.min(10, s + 1))}
              >
                <Ionicons name="add" size={16} color={COLORS.navy} />
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.searchActions}>
            <TouchableOpacity style={styles.searchBtn} onPress={handleNavigateToResults}>
              <Ionicons name="search" size={18} color="#FFFFFF" />
              <Text style={styles.searchBtnText}>{t.searchBuses}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.filterBtn}
              onPress={() => setFilterVisible(true)}
            >
              <Ionicons name="options-outline" size={18} color={COLORS.primary} />
              <Text style={styles.filterBtnText}>
                {t.filters}
                {activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Quick Corridor Shortcuts */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.quickCorridors}
        >
          {(appCountry === 'SA'
            ? [
                { o: 'Riyadh - All Stops', d: 'Jeddah - All Stops', label: 'Riyadh → Jeddah' },
                { o: 'Riyadh - All Stops', d: 'Dammam - All Stops', label: 'Riyadh → Dammam' },
                { o: 'Jeddah - All Stops', d: 'Makkah - All Stops', label: 'Jeddah → Makkah' },
                { o: 'Makkah - All Stops', d: 'Madinah - All Stops', label: 'Makkah → Madinah' },
              ]
            : [
                { o: 'Hyderabad - All Stops', d: 'Bengaluru - All Stops', label: 'Hyderabad → Bengaluru' },
                { o: 'Hyderabad - All Stops', d: 'Vijayawada - All Stops', label: 'Hyderabad → Vijayawada' },
                { o: 'Bengaluru - All Stops', d: 'Chennai - All Stops', label: 'Bengaluru → Chennai' },
                { o: 'Mumbai - All Stops', d: 'Pune - All Stops', label: 'Mumbai → Pune' },
                { o: 'New Delhi - All Stops', d: 'Jaipur - All Stops', label: 'Delhi → Jaipur' },
              ]
          ).map((c) => (
            <TouchableOpacity
              key={`${c.o}-${c.d}`}
              style={[
                styles.corridorPill,
                origin === c.o && destination === c.d && styles.corridorPillActive,
              ]}
              onPress={() => {
                setOrigin(c.o);
                setDestination(c.d);
                setResultsScreenVisible(true);
              }}
            >
              <Text
                style={[
                  styles.corridorText,
                  origin === c.o && destination === c.d && { color: '#FFFFFF' },
                ]}
              >
                {c.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <View style={styles.emptyCard}>
          <Ionicons name="bus-outline" size={30} color={COLORS.primary} />
          <Text style={styles.emptyTitle}>City-Level Live Search Ready</Text>
          <Text style={styles.emptySub}>
            Select source city, destination city &amp; travel date above, then tap Search Live Buses to view buses on the results screen.
          </Text>
        </View>
      </ScrollView>
      ) : (
      <View style={styles.container}>
        <View style={[styles.hero, { paddingTop: 18, paddingBottom: 14 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <TouchableOpacity
              style={[styles.iconPill, { flexDirection: 'row', width: 'auto', paddingHorizontal: 12, gap: 4 }]}
              onPress={() => setResultsScreenVisible(false)}
            >
              <Ionicons name="arrow-back" size={16} color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 }}>Back</Text>
            </TouchableOpacity>
            <View style={{ flex: 1 }}>
              <Text style={[styles.opName, { color: '#FFFFFF' }]} numberOfLines={1}>
                {origin.replace(/\s*-\s*All Stops$/i, '')} → {destination.replace(/\s*-\s*All Stops$/i, '')}
              </Text>
              <Text style={{ color: '#CBD5E1', fontSize: 11.5 }}>
                {formatIsoDisplay(date)} • {filteredSchedules.length} buses found
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.iconPill, { width: 'auto', paddingHorizontal: 10 }]}
              onPress={() => setResultsScreenVisible(false)}
            >
              <Text style={{ color: '#99F6E4', fontSize: 12, fontWeight: '700' }}>Modify</Text>
            </TouchableOpacity>
          </View>
        </View>

        <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: 12 }]}>
          {checkoutHold && !checkoutVisible && selectedOutbound && (
            <TouchableOpacity
              style={{
                marginHorizontal: 16,
                marginBottom: 10,
                padding: 12,
                borderRadius: 14,
                backgroundColor: '#FFFBEB',
                borderWidth: 1,
                borderColor: '#FCD34D',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
              onPress={() => setCheckoutVisible(true)}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#92400E' }}>
                  Pending Checkout Saved • Seats {outboundSeats.join(', ')}
                </Text>
                <Text style={{ fontSize: 11.5, color: '#B45309' }}>
                  Tap to resume payment without re-entering passenger details
                </Text>
              </View>
              <Text style={{ fontSize: 12, fontWeight: '800', color: COLORS.primaryDark }}>
                Resume →
              </Text>
            </TouchableOpacity>
          )}
          <View style={styles.resultsHeader}>
            <Text style={styles.resultsTitle}>
              {filteredSchedules.length} Operators Available
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <TouchableOpacity onPress={() => setFilterVisible(true)}>
                <Text style={styles.sortPill}>
                  Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() =>
                  setSort((prev) =>
                    prev === 'recommended'
                      ? 'price_asc'
                      : prev === 'price_asc'
                      ? 'rating_desc'
                      : prev === 'rating_desc'
                      ? 'departure_asc'
                      : 'recommended'
                  )
                }
              >
                <Text style={styles.sortPill}>
                  {sort === 'price_asc'
                    ? 'Lowest Fare'
                    : sort === 'rating_desc'
                    ? 'Top Rated'
                    : sort === 'departure_asc'
                    ? 'Earliest'
                    : 'Recommended'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {activeFilterCount > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ paddingHorizontal: 16, marginBottom: 8 }}
            >
              {pickupPoint ? (
                <TouchableOpacity style={styles.activeChipPill} onPress={() => setPickupPoint('')}>
                  <Text style={styles.activeChipText}>Pickup: {pickupPoint} ✕</Text>
                </TouchableOpacity>
              ) : null}
              {dropPoint ? (
                <TouchableOpacity style={styles.activeChipPill} onPress={() => setDropPoint('')}>
                  <Text style={styles.activeChipText}>Drop: {dropPoint} ✕</Text>
                </TouchableOpacity>
              ) : null}
              {busType !== 'all' ? (
                <TouchableOpacity style={styles.activeChipPill} onPress={() => setBusType('all')}>
                  <Text style={styles.activeChipText}>{busType} ✕</Text>
                </TouchableOpacity>
              ) : null}
              {maxPrice ? (
                <TouchableOpacity style={styles.activeChipPill} onPress={() => setMaxPrice(undefined)}>
                  <Text style={styles.activeChipText}>≤ ₹{maxPrice} ✕</Text>
                </TouchableOpacity>
              ) : null}
              {minRating ? (
                <TouchableOpacity style={styles.activeChipPill} onPress={() => setMinRating(undefined)}>
                  <Text style={styles.activeChipText}>{minRating}+ ★ ✕</Text>
                </TouchableOpacity>
              ) : null}
              {selectedAmenities.map((am) => (
                <TouchableOpacity
                  key={am}
                  style={styles.activeChipPill}
                  onPress={() => setSelectedAmenities((p) => p.filter((x) => x !== am))}
                >
                  <Text style={styles.activeChipText}>{am} ✕</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                style={[styles.activeChipPill, { backgroundColor: COLORS.dangerLight, borderColor: '#FCA5A5' }]}
                onPress={() => {
                  setPickupPoint('');
                  setDropPoint('');
                  setMinSeats(1);
                  setBusType('all');
                  setStopsCount('any');
                  setMaxPrice(undefined);
                  setDepartureBucket(undefined);
                  setArrivalBucket(undefined);
                  setOperatorId(undefined);
                  setMinRating(undefined);
                  setFreeCancellation(false);
                  setLiveTrackingOnly(false);
                  setHasDeals(false);
                  setSelectedAmenities([]);
                }}
              >
                <Text style={{ color: COLORS.danger, fontSize: 11.5, fontWeight: '700' }}>
                  Clear All ({activeFilterCount}) ✕
                </Text>
              </TouchableOpacity>
            </ScrollView>
          )}

          {/* Quick Timing Filter Strip */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.quickTimingStrip}
          >
            {TIME_WINDOWS.map((tw) => {
              const active = departureBucket === tw.id;
              return (
                <TouchableOpacity
                  key={tw.id}
                  style={[styles.timingPill, active && styles.timingPillActive]}
                  onPress={() => setDepartureBucket(active ? undefined : tw.id)}
                >
                  <Ionicons
                    name={tw.icon}
                    size={13}
                    color={active ? '#FFFFFF' : COLORS.primaryDark}
                  />
                  <Text style={[styles.timingPillText, active && { color: '#FFFFFF' }]}>
                    {tw.short}
                  </Text>
                </TouchableOpacity>
              );
            })}
            {departureBucket && (
              <TouchableOpacity
                style={[styles.timingPill, { borderColor: COLORS.danger }]}
                onPress={() => setDepartureBucket(undefined)}
              >
                <Text style={[styles.timingPillText, { color: COLORS.danger }]}>Clear Time ✕</Text>
              </TouchableOpacity>
            )}
          </ScrollView>

          {loading ? (
            <SkeletonLoader count={3} style={{ marginVertical: 14 }} />
          ) : searchError ? (
            <View style={styles.emptyCard}>
              <Ionicons name="alert-circle-outline" size={34} color={COLORS.danger} />
              <Text style={styles.emptyTitle}>Could not load live buses</Text>
              <Text style={styles.emptySub}>{searchError}</Text>
              <TouchableOpacity style={[styles.searchBtn, { marginTop: 10 }]} onPress={fetchBuses}>
                <Text style={styles.searchBtnText}>Retry Search</Text>
              </TouchableOpacity>
            </View>
          ) : filteredSchedules.length === 0 ? (
            <View style={styles.emptyCard}>
              <Ionicons name="bus-outline" size={34} color={COLORS.textMuted} />
              <Text style={styles.emptyTitle}>No departures match these filters</Text>
              <Text style={styles.emptySub}>
                Try modifying your journey date or clearing filters.
              </Text>
              <TouchableOpacity
                style={[styles.filterBtn, { marginTop: 10 }]}
                onPress={() => setResultsScreenVisible(false)}
              >
                <Text style={styles.filterBtnText}>Modify Search</Text>
              </TouchableOpacity>
            </View>
          ) : (
            filteredSchedules.map((item) => {
              const showPts = expandedCardPointsId === item.id;
              return (
              <View key={item.id} style={styles.busCard}>
                <View style={styles.busTop}>
                  <View style={styles.opRow}>
                    <View
                      style={[
                        styles.opBadge,
                        { backgroundColor: item.operator.logoColor },
                      ]}
                    >
                      <Text style={styles.opCode}>{item.operator.code}</Text>
                    </View>
                    <View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                        <Text style={styles.opName}>{item.operator.name}</Text>
                        {item.operator.verified && (
                          <Ionicons name="shield-checkmark" size={14} color={COLORS.primary} />
                        )}
                      </View>
                      <Text style={styles.busClass}>
                        {item.busClass} • {item.busNumber}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.ratingPill}>
                    <Ionicons name="star" size={13} color="#F59E0B" />
                    <Text style={styles.ratingText}>
                      {item.operator.rating} ({item.operator.reviewCount || 12})
                    </Text>
                  </View>
                </View>

                {item.busImages && item.busImages.length > 0 && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={{ height: 78, flexGrow: 0, marginTop: 10, marginBottom: 4 }}
                    contentContainerStyle={{ gap: 8, alignItems: 'center' }}
                  >
                    {item.busImages.slice(0, 4).map((uri, imgIdx) => (
                      <Image
                        key={imgIdx}
                        source={{ uri }}
                        style={{
                          width: 120,
                          height: 74,
                          borderRadius: 10,
                          backgroundColor: '#E2E8F0',
                        }}
                        resizeMode="cover"
                      />
                    ))}
                  </ScrollView>
                )}

                <View style={styles.timeRow}>
                  <View>
                    <Text style={styles.timeBig}>{formatTime(item.departureTime)}</Text>
                    <Text style={styles.terminalText}>{item.originTerminal}</Text>
                  </View>
                  <View style={styles.durationWrap}>
                    <Text style={styles.durationText}>
                      {formatDuration(item.durationMinutes)}
                    </Text>
                    <View style={styles.durationLine} />
                    <Text style={styles.stopsText}>
                      {item.stops.length} stop{item.stops.length === 1 ? '' : 's'}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.timeBig}>{formatTime(item.arrivalTime)}</Text>
                    <Text style={styles.terminalText}>{item.destinationTerminal}</Text>
                  </View>
                </View>

                <View style={styles.amenitiesRow}>
                  {item.freeCancellation !== false && (
                    <View style={[styles.amenityTag, { backgroundColor: '#DCFCE7' }]}>
                      <Text style={[styles.amenityText, { color: '#166534' }]}>Free Cancel</Text>
                    </View>
                  )}
                  <View style={[styles.amenityTag, { backgroundColor: '#E0F2FE' }]}>
                    <Text style={[styles.amenityText, { color: '#0369A1' }]}>Live GPS</Text>
                  </View>
                  {item.amenities.slice(0, 3).map((a) => (
                    <View key={a} style={styles.amenityTag}>
                      <Text style={styles.amenityText}>{a}</Text>
                    </View>
                  ))}
                </View>

                <TouchableOpacity
                  onPress={() => setExpandedCardPointsId(showPts ? null : item.id)}
                  style={{ marginBottom: 8 }}
                >
                  <Text style={{ fontSize: 11.5, color: COLORS.primary, fontWeight: '700' }}>
                    {showPts ? '▲ Hide' : '▼ View'} {(item.boardingPoints?.length || 1)} pickup & {(item.droppingPoints?.length || 1)} dropping points
                  </Text>
                </TouchableOpacity>
                {showPts && (
                  <View style={{ backgroundColor: COLORS.bg, padding: 10, borderRadius: 10, marginBottom: 10 }}>
                    <Text style={{ fontSize: 11.5, color: COLORS.text, marginBottom: 4 }}>
                      <Text style={{ fontWeight: '800' }}>Pickup: </Text>
                      {(item.boardingPoints && item.boardingPoints.length ? item.boardingPoints : [item.originTerminal]).join(', ')}
                    </Text>
                    <Text style={{ fontSize: 11.5, color: COLORS.text }}>
                      <Text style={{ fontWeight: '800' }}>Drop-off: </Text>
                      {(item.droppingPoints && item.droppingPoints.length ? item.droppingPoints : [item.destinationTerminal]).join(', ')}
                    </Text>
                  </View>
                )}

                <View style={styles.busFooter}>
                  <View>
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                      <Text style={styles.priceText}>
                        {item.currency || 'INR'} {item.price}
                      </Text>
                      {item.originalPrice && item.originalPrice > item.price && (
                        <Text style={{ fontSize: 12, color: COLORS.textMuted, textDecorationLine: 'line-through' }}>
                          {item.originalPrice}
                        </Text>
                      )}
                    </View>
                    <Text
                      style={[
                        styles.availText,
                        item.availableSeats <= 8 && { color: COLORS.danger },
                      ]}
                    >
                      {item.availableSeats}/{item.totalSeats} {t.seatsLeft}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    <TouchableOpacity
                      style={[styles.bookBtn, { backgroundColor: COLORS.bg, paddingHorizontal: 10 }]}
                      onPress={() => setRouteInfoItem(item)}
                    >
                      <Text style={[styles.bookBtnText, { color: COLORS.text }]}>
                        Stops
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.bookBtn, { backgroundColor: COLORS.primaryLight, paddingHorizontal: 10 }]}
                      onPress={() => openLiveTracking(item.id)}
                    >
                      <Text style={[styles.bookBtnText, { color: COLORS.primaryDark }]}>
                        Live ETA
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.bookBtn}
                      onPress={() => {
                        setSelectedOutbound(item);
                        setSeatModalStep('outbound');
                      }}
                    >
                      <Text style={styles.bookBtnText}>{t.selectSeats}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
              );
            })
          )}
        </ScrollView>
      </View>
      )}

      {/* City Picker Modal (Live Autocomplete) */}
      <Modal
        visible={cityPickerFor !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setCityPickerFor(null);
          setCitySearch('');
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { maxHeight: '75%' }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                Select {cityPickerFor === 'origin' ? t.from : t.to}
              </Text>
              <TouchableOpacity
                onPress={() => {
                  setCityPickerFor(null);
                  setCitySearch('');
                }}
              >
                <Ionicons name="close" size={22} color={COLORS.text} />
              </TouchableOpacity>
            </View>
            <View style={styles.cityInputWrap}>
              <Ionicons name="search" size={16} color={COLORS.textMuted} />
              <TextInput
                style={styles.citySearchInputInner}
                value={citySearch}
                onChangeText={setCitySearch}
                placeholder="Type any city, district, or village..."
                placeholderTextColor="#64748B"
                autoFocus
              />
              {citySearchLoading ? (
                <ActivityIndicator size="small" color={COLORS.primary} />
              ) : citySearch.length > 0 ? (
                <TouchableOpacity onPress={() => setCitySearch('')} hitSlop={8}>
                  <Ionicons name="close-circle" size={18} color={COLORS.textMuted} />
                </TouchableOpacity>
              ) : null}
            </View>

            {citySearchLoading && (
              <View style={styles.cityLoadingBar}>
                <ActivityIndicator size="small" color={COLORS.primary} />
                <Text style={styles.cityLoadingText}>
                  Searching worldwide places for "{citySearch.trim() || 'top hubs'}"...
                </Text>
              </View>
            )}

            <ScrollView keyboardShouldPersistTaps="handled">
              {areaResults.length === 0 && citySearchLoading ? (
                <View style={styles.cityEmptyBox}>
                  <ActivityIndicator size="large" color={COLORS.primary} />
                  <Text style={styles.cityEmptyTitle}>Fetching matching locations...</Text>
                  <Text style={styles.cityEmptySub}>
                    Checking Indian hubs &amp; worldwide stops
                  </Text>
                </View>
              ) : areaResults.length === 0 ? (
                <View style={styles.cityEmptyBox}>
                  <Ionicons name="location-outline" size={28} color={COLORS.textMuted} />
                  <Text style={styles.cityEmptyTitle}>No matching places found</Text>
                  <Text style={styles.cityEmptySub}>
                    Try another city name, district, or town spelling.
                  </Text>
                </View>
              ) : (
                areaResults.map((c, idx) => {
                  const prevIsCity = idx > 0 && areaResults[idx - 1].isCityLevel;
                  const showCityHeader = idx === 0 && c.isCityLevel;
                  const showPopularHeader =
                    !c.isCityLevel && (idx === 0 || prevIsCity);
                  return (
                    <View key={`${c.name}-${c.country || ''}-${idx}`}>
                      {showCityHeader && (
                        <Text style={styles.citySectionHeader}>
                          CITY-WIDE SEARCH (ALL ELIGIBLE STOPS)
                        </Text>
                      )}
                      {showPopularHeader && (
                        <Text style={[styles.citySectionHeader, { color: COLORS.navy, marginTop: 8 }]}>
                          POPULAR {cityPickerFor === 'destination' ? 'DROPPING' : 'PICKUP'} LOCATIONS
                        </Text>
                      )}
                      <TouchableOpacity
                        style={[
                          styles.cityOption,
                          c.isCityLevel && {
                            backgroundColor: '#F0FDFA',
                            borderRadius: 10,
                            paddingHorizontal: 10,
                          },
                        ]}
                        onPress={() => {
                          const cleanPicked = c.name.replace(/\s*-\s*All Stops$/i, '').split(' - ')[0].trim().toLowerCase();
                          const cleanOther = (cityPickerFor === 'origin' ? destination : origin)
                            .replace(/\s*-\s*All Stops$/i, '')
                            .split(' - ')[0]
                            .trim()
                            .toLowerCase();
                          if (cleanPicked && cleanPicked === cleanOther) {
                            Alert.alert('Invalid Route', 'Source and destination cities cannot be the same.');
                            return;
                          }
                          if (cityPickerFor === 'origin') {
                            setOrigin(c.name);
                            setPickupPoint(c.area || '');
                          } else {
                            setDestination(c.name);
                            setDropPoint(c.area || '');
                          }
                          setCityPickerFor(null);
                          setCitySearch('');
                        }}
                      >
                        <Ionicons
                          name={c.isCityLevel ? 'business-outline' : 'location-outline'}
                          size={18}
                          color={COLORS.primary}
                        />
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <Text style={[styles.cityOptionText, c.isCityLevel && { fontWeight: '800', color: COLORS.primaryDark }]}>
                              {c.isCityLevel ? c.name : c.area || c.name}
                            </Text>
                            {c.category && !c.isCityLevel && (
                              <Text style={styles.categoryTinyBadge}>
                                {c.category.replace(/_/g, ' ')}
                              </Text>
                            )}
                          </View>
                          <Text style={{ fontSize: 11, color: COLORS.textMuted }}>
                            {[c.city, c.state, c.country].filter(Boolean).join(', ')}
                          </Text>
                          <Text style={{ fontSize: 10.5, color: COLORS.primary }}>
                            {c.defaultTerminal}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    </View>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Filters Modal */}
      <Modal
        visible={filterVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setFilterVisible(false)}
      >
        <View style={styles.modalOverlayBottom}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setFilterVisible(false)} />
          <View style={styles.filterSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{t.filters}</Text>
              <TouchableOpacity
                onPress={() => {
                  setPickupPoint('');
                  setDropPoint('');
                  setMinSeats(1);
                  setBusType('all');
                  setStopsCount('any');
                  setMaxPrice(undefined);
                  setDepartureBucket(undefined);
                  setArrivalBucket(undefined);
                  setOperatorId(undefined);
                  setMinRating(undefined);
                  setFreeCancellation(false);
                  setLiveTrackingOnly(false);
                  setHasDeals(false);
                  setSelectedAmenities([]);
                  setSort('recommended');
                }}
              >
                <Text style={{ color: COLORS.danger, fontWeight: '700' }}>
                  {t.clearFilters}
                </Text>
              </TouchableOpacity>
            </View>

            <ScrollView>
              <Text style={styles.filterGroup}>Specific Pickup Point ({origin})</Text>
              <TextInput
                style={styles.filterTextInput}
                placeholder="Type boarding terminal or area..."
                placeholderTextColor="#64748B"
                value={pickupPoint}
                onChangeText={setPickupPoint}
              />
              {knownBoardingPoints.length > 0 && (
                <View style={styles.chipWrap}>
                  {knownBoardingPoints.map((pt) => (
                    <TouchableOpacity
                      key={pt}
                      style={[
                        styles.filterChip,
                        pickupPoint === pt && styles.filterChipActive,
                      ]}
                      onPress={() => setPickupPoint((prev) => (prev === pt ? '' : pt))}
                    >
                      <Text
                        style={[
                          styles.filterChipText,
                          pickupPoint === pt && { color: '#FFFFFF' },
                        ]}
                      >
                        {pt}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              <Text style={styles.filterGroup}>Specific Drop-off Point ({destination})</Text>
              <TextInput
                style={styles.filterTextInput}
                placeholder="Type drop-off terminal or area..."
                placeholderTextColor="#64748B"
                value={dropPoint}
                onChangeText={setDropPoint}
              />
              {knownDroppingPoints.length > 0 && (
                <View style={styles.chipWrap}>
                  {knownDroppingPoints.map((pt) => (
                    <TouchableOpacity
                      key={pt}
                      style={[
                        styles.filterChip,
                        dropPoint === pt && styles.filterChipActive,
                      ]}
                      onPress={() => setDropPoint((prev) => (prev === pt ? '' : pt))}
                    >
                      <Text
                        style={[
                          styles.filterChipText,
                          dropPoint === pt && { color: '#FFFFFF' },
                        ]}
                      >
                        {pt}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              <Text style={styles.filterGroup}>Number of Seats Required</Text>
              <View style={styles.chipWrap}>
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <TouchableOpacity
                    key={n}
                    style={[
                      styles.filterChip,
                      minSeats === n && styles.filterChipActive,
                    ]}
                    onPress={() => setMinSeats(n)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        minSeats === n && { color: '#FFFFFF' },
                      ]}
                    >
                      {n} {n === 1 ? 'Seat' : 'Seats'}+
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.filterGroup}>Bus Type &amp; Coach Class</Text>
              <View style={styles.chipWrap}>
                {[
                  { id: 'all', label: 'All Types' },
                  { id: 'AC Sleeper', label: 'AC Sleeper' },
                  { id: 'Executive Coach', label: 'Executive Coach' },
                  { id: 'Luxury Express', label: 'Luxury Express' },
                  { id: 'Semi-Sleeper', label: 'Semi-Sleeper' },
                  { id: 'AC', label: 'AC Only' },
                  { id: 'Non-AC', label: 'Non-AC' },
                ].map((bt) => (
                  <TouchableOpacity
                    key={bt.id}
                    style={[
                      styles.filterChip,
                      busType === bt.id && styles.filterChipActive,
                    ]}
                    onPress={() => setBusType(bt.id)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        busType === bt.id && { color: '#FFFFFF' },
                      ]}
                    >
                      {bt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.filterGroup}>Number of Stops</Text>
              <View style={styles.chipWrap}>
                {[
                  { id: 'any', label: 'Any Stops' },
                  { id: '0', label: 'Non-Stop (0)' },
                  { id: '1', label: '1 Stop' },
                  { id: '2+', label: '2+ Stops' },
                ].map((st) => (
                  <TouchableOpacity
                    key={st.id}
                    style={[
                      styles.filterChip,
                      stopsCount === st.id && styles.filterChipActive,
                    ]}
                    onPress={() => setStopsCount(st.id)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        stopsCount === st.id && { color: '#FFFFFF' },
                      ]}
                    >
                      {st.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.filterGroup}>{t.priceRange}</Text>
              <View style={styles.chipWrap}>
                {[
                  { label: 'Any', val: undefined },
                  { label: 'Under INR 500', val: 500 },
                  { label: 'Under INR 1000', val: 1000 },
                  { label: 'Under INR 1800', val: 1800 },
                ].map((p) => (
                  <TouchableOpacity
                    key={p.label}
                    style={[
                      styles.filterChip,
                      maxPrice === p.val && styles.filterChipActive,
                    ]}
                    onPress={() => setMaxPrice(p.val)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        maxPrice === p.val && { color: '#FFFFFF' },
                      ]}
                    >
                      {p.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.filterGroup}>{t.departureTime}</Text>
              <View style={styles.chipWrap}>
                {TIME_WINDOWS.map((b) => (
                  <TouchableOpacity
                    key={b.id}
                    style={[
                      styles.filterChip,
                      departureBucket === b.id && styles.filterChipActive,
                    ]}
                    onPress={() =>
                      setDepartureBucket((prev) => (prev === b.id ? undefined : b.id))
                    }
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        departureBucket === b.id && { color: '#FFFFFF' },
                      ]}
                    >
                      {b.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.filterGroup}>{t.arrivalTime}</Text>
              <View style={styles.chipWrap}>
                {TIME_WINDOWS.map((b) => (
                  <TouchableOpacity
                    key={b.id}
                    style={[
                      styles.filterChip,
                      arrivalBucket === b.id && styles.filterChipActive,
                    ]}
                    onPress={() =>
                      setArrivalBucket((prev) => (prev === b.id ? undefined : b.id))
                    }
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        arrivalBucket === b.id && { color: '#FFFFFF' },
                      ]}
                    >
                      {b.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.filterGroup}>Operator</Text>
              <View style={styles.chipWrap}>
                {operators.map((op) => (
                  <TouchableOpacity
                    key={op.id}
                    style={[
                      styles.filterChip,
                      operatorId === op.id && styles.filterChipActive,
                    ]}
                    onPress={() =>
                      setOperatorId((prev) => (prev === op.id ? undefined : op.id))
                    }
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        operatorId === op.id && { color: '#FFFFFF' },
                      ]}
                    >
                      {op.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.filterGroup}>Bus Amenities</Text>
              <View style={styles.chipWrap}>
                {[
                  'Wi-Fi',
                  'Charging Point',
                  'Toilet',
                  'Water Bottle',
                  'Blankets',
                  'Reading Light',
                  'Live Tracking',
                ].map((am) => {
                  const active = selectedAmenities.includes(am);
                  return (
                    <TouchableOpacity
                      key={am}
                      style={[styles.filterChip, active && styles.filterChipActive]}
                      onPress={() =>
                        setSelectedAmenities((prev) =>
                          prev.includes(am) ? prev.filter((x) => x !== am) : [...prev, am]
                        )
                      }
                    >
                      <Text style={[styles.filterChipText, active && { color: '#FFFFFF' }]}>
                        {am}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.filterGroup}>Ratings, Offers & Policies</Text>
              <View style={styles.chipWrap}>
                {[
                  { label: '4.5+ Rated', active: minRating === 4.5, onPress: () => setMinRating(minRating === 4.5 ? undefined : 4.5) },
                  { label: '4.0+ Rated', active: minRating === 4.0, onPress: () => setMinRating(minRating === 4.0 ? undefined : 4.0) },
                  { label: 'Free Cancellation', active: freeCancellation, onPress: () => setFreeCancellation(!freeCancellation) },
                  { label: 'Live GPS Tracking', active: liveTrackingOnly, onPress: () => setLiveTrackingOnly(!liveTrackingOnly) },
                  { label: 'Deals & Discounts', active: hasDeals, onPress: () => setHasDeals(!hasDeals) },
                ].map((opt) => (
                  <TouchableOpacity
                    key={opt.label}
                    style={[styles.filterChip, opt.active && styles.filterChipActive]}
                    onPress={opt.onPress}
                  >
                    <Text style={[styles.filterChipText, opt.active && { color: '#FFFFFF' }]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.filterGroup}>{t.sortBy}</Text>
              <View style={styles.chipWrap}>
                {[
                  { id: 'recommended', label: 'Recommended' },
                  { id: 'departure_asc', label: 'Earliest Departure' },
                  { id: 'price_asc', label: 'Lowest Price' },
                  { id: 'duration_asc', label: 'Fastest' },
                  { id: 'rating_desc', label: 'Highest Rated' },
                  { id: 'seats_desc', label: 'Most Seats' },
                ].map((s) => (
                  <TouchableOpacity
                    key={s.id}
                    style={[
                      styles.filterChip,
                      sort === s.id && styles.filterChipActive,
                    ]}
                    onPress={() => setSort(s.id)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        sort === s.id && { color: '#FFFFFF' },
                      ]}
                    >
                      {s.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>

            <TouchableOpacity
              style={styles.applyFiltersBtn}
              onPress={() => {
                setFilterVisible(false);
                fetchBuses();
              }}
            >
              <Text style={styles.applyFiltersText}>Apply Filters</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Return Bus Picker Modal (Round-Trip) */}
      <Modal
        visible={returnListVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setReturnListVisible(false)}
      >
        <View style={styles.modalOverlayBottom}>
          <View style={styles.filterSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {t.selectReturnBus}: {destination} → {origin}
              </Text>
              <TouchableOpacity onPress={() => setReturnListVisible(false)}>
                <Ionicons name="close" size={22} color={COLORS.text} />
              </TouchableOpacity>
            </View>
            <ScrollView>
              {returnSchedules.map((rs) => (
                <TouchableOpacity
                  key={rs.id}
                  style={styles.returnItem}
                  onPress={() => {
                    setReturnListVisible(false);
                    setSelectedReturn(rs);
                    setSeatModalStep('return');
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.opName}>{rs.operator.name}</Text>
                    <Text style={styles.busClass}>
                      {formatTime(rs.departureTime)} → {formatTime(rs.arrivalTime)} •{' '}
                      {rs.busClass}
                    </Text>
                    <Text style={styles.availText}>
                      {rs.availableSeats} {t.seatsLeft}
                    </Text>
                  </View>
                  <Text style={styles.priceText}>{rs.currency || 'INR'} {rs.price}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Outbound & Return Seat Map Modals */}
      <SeatMapModal
        visible={seatModalStep === 'outbound'}
        schedule={selectedOutbound}
        initialBoardingPoint={pickupPoint}
        initialDroppingPoint={dropPoint}
        ctaLabel={tripType === 'round-trip' ? t.selectReturnBus : t.checkout}
        onClose={() => setSeatModalStep(null)}
        onConfirmSeats={handleOutboundSeatsConfirmed}
      />

      <SeatMapModal
        visible={seatModalStep === 'return'}
        schedule={selectedReturn}
        initialBoardingPoint={dropPoint}
        initialDroppingPoint={pickupPoint}
        titleOverride={`Return: ${destination} → ${origin}`}
        ctaLabel={t.checkout}
        onClose={() => setSeatModalStep(null)}
        onConfirmSeats={handleReturnSeatsConfirmed}
      />

      <CheckoutModal
        visible={checkoutVisible}
        hold={checkoutHold}
        outboundSchedule={selectedOutbound}
        outboundSeats={outboundSeats}
        outboundFare={outboundFare}
        outboundBoardingPoint={outboundBoardingPoint}
        outboundDroppingPoint={outboundDroppingPoint}
        returnSchedule={selectedReturn}
        returnSeats={returnSeats}
        returnFare={returnFare}
        returnBoardingPoint={returnBoardingPoint}
        returnDroppingPoint={returnDroppingPoint}
        onDismiss={() => setCheckoutVisible(false)}
        onCancelHold={handleCancelHold}
        onSuccess={(bk) => {
          setCheckoutVisible(false);
          setCheckoutHold(null);
          setConfirmedBooking(bk);
          fetchBuses();
        }}
      />

      <CalendarModal
        visible={calendarFor !== null}
        title={calendarFor === 'returnDate' ? 'Select Return Date' : 'Select Departure Date'}
        selectedDate={calendarFor === 'returnDate' ? returnDate : date}
        minDate={calendarFor === 'returnDate' ? date : undefined}
        onSelectDate={(iso) => {
          if (calendarFor === 'returnDate') {
            setReturnDate(iso);
          } else {
            setDate(iso);
            if (returnDate < iso) setReturnDate(iso);
          }
        }}
        onClose={() => setCalendarFor(null)}
      />

      {/* Route Stops & Cancellation Policy Info Modal */}
      <Modal
        visible={routeInfoItem !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setRouteInfoItem(null)}
      >
        <View style={styles.modalOverlayBottom}>
          <View style={styles.filterSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {routeInfoItem
                  ? `${routeInfoItem.operator.name} • Route Details`
                  : 'Route Details'}
              </Text>
              <TouchableOpacity onPress={() => setRouteInfoItem(null)}>
                <Ionicons name="close" size={22} color={COLORS.text} />
              </TouchableOpacity>
            </View>
            {routeInfoItem && (
              <ScrollView>
                <Text style={styles.filterGroup}>
                  {routeInfoItem.origin} ({routeInfoItem.originTerminal}) →{' '}
                  {routeInfoItem.destination} ({routeInfoItem.destinationTerminal})
                </Text>
                <Text style={{ fontSize: 12, color: COLORS.textMuted, marginBottom: 10 }}>
                  Bus {routeInfoItem.busNumber} • {routeInfoItem.busClass} •{' '}
                  {formatDuration(routeInfoItem.durationMinutes)}
                </Text>

                <Text style={styles.filterGroup}>Boarding, Stops & Drop-off</Text>
                <View style={styles.stopListBox}>
                  <View style={styles.stopRow}>
                    <Ionicons name="radio-button-on" size={14} color={COLORS.primary} />
                    <Text style={styles.stopText}>
                      Boarding: {routeInfoItem.originTerminal} ({formatTime(routeInfoItem.departureTime)})
                    </Text>
                  </View>
                  {routeInfoItem.stops.map((st, idx) => (
                    <View key={`${st.city}-${idx}`} style={styles.stopRow}>
                      <Ionicons name="ellipse-outline" size={12} color={COLORS.textMuted} />
                      <Text style={styles.stopText}>
                        Stop: {st.city} ({st.terminal}) • +{st.timeOffsetMinutes}m
                      </Text>
                    </View>
                  ))}
                  <View style={styles.stopRow}>
                    <Ionicons name="flag" size={14} color={COLORS.accent} />
                    <Text style={styles.stopText}>
                      Drop-off: {routeInfoItem.destinationTerminal} ({formatTime(routeInfoItem.arrivalTime)})
                    </Text>
                  </View>
                </View>

                <Text style={styles.filterGroup}>Amenities</Text>
                <View style={styles.chipWrap}>
                  {routeInfoItem.amenities.map((am) => (
                    <View key={am} style={styles.amenityTag}>
                      <Text style={styles.amenityText}>{am}</Text>
                    </View>
                  ))}
                </View>

                <Text style={styles.filterGroup}>Cancellation & Refund Policy</Text>
                <Text style={{ fontSize: 13, color: COLORS.textMuted, lineHeight: 19 }}>
                  {routeInfoItem.cancellationPolicy ||
                    'Free cancellation up to 6 hours before departure; 80% refund up to 2 hours before departure.'}
                </Text>

                <TouchableOpacity
                  style={styles.applyFiltersBtn}
                  onPress={() => {
                    const target = routeInfoItem;
                    setRouteInfoItem(null);
                    setSelectedOutbound(target);
                    setSeatModalStep('outbound');
                  }}
                >
                  <Text style={styles.applyFiltersText}>{t.selectSeats}</Text>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      <QrTicketModal
        visible={confirmedBooking !== null}
        booking={confirmedBooking}
        onClose={() => setConfirmedBooking(null)}
      />

      <LanguageModal visible={langVisible} onClose={() => setLangVisible(false)} />
      <NotificationsModal
        visible={notifVisible}
        onClose={() => setNotifVisible(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { paddingBottom: 30 },
  hero: {
    backgroundColor: '#06101E',
    paddingTop: 18,
    paddingHorizontal: 18,
    paddingBottom: 34,
    borderBottomLeftRadius: 30,
    borderBottomRightRadius: 30,
  },
  heroTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brand: { fontSize: 27, fontWeight: '900', color: '#FFFFFF', letterSpacing: -0.4 },
  tagline: { fontSize: 12.5, color: '#5EEAD4', marginTop: 2, fontWeight: '600' },
  heroActions: { flexDirection: 'row', gap: 10 },
  iconPill: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    backgroundColor: COLORS.amber,
    borderRadius: 9,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: { fontSize: 10, fontWeight: '800', color: '#FFFFFF' },
  syncRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12 },
  syncDot: { width: 8, height: 8, borderRadius: 4 },
  syncText: { fontSize: 11.5, color: '#CBD5E1', fontWeight: '600' },
  errorBanner: {
    marginHorizontal: 16,
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: COLORS.dangerLight,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  errorText: { flex: 1, fontSize: 12, color: '#991B1B' },
  retryLink: { fontSize: 12, fontWeight: '800', color: COLORS.danger },
  searchCard: {
    backgroundColor: '#FFFFFF',
    marginHorizontal: 16,
    marginTop: -20,
    borderRadius: 24,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#06101E',
    shadowOpacity: 0.14,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  tripToggle: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    padding: 4,
    marginBottom: 14,
  },
  tripBtn: { flex: 1, paddingVertical: 9, borderRadius: 11, alignItems: 'center' },
  tripBtnActive: { backgroundColor: '#06101E', ...SHADOW },
  tripBtnText: { fontSize: 13, fontWeight: '600', color: COLORS.textMuted },
  tripBtnTextActive: { color: '#FFFFFF', fontWeight: '800' },
  routeBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
  },
  cityField: { paddingVertical: 5 },
  fieldLabel: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.5, color: COLORS.primaryDark, textTransform: 'uppercase' },
  cityValue: { fontSize: 17.5, fontWeight: '800', color: '#0F172A', marginTop: 2 },
  swapBtn: {
    position: 'absolute',
    right: 12,
    top: '36%',
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#0D9488',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    shadowColor: '#0D9488',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 4,
  },
  subLabel: { fontSize: 12, fontWeight: '700', color: COLORS.textMuted, marginBottom: 6 },
  dateRow: { flexDirection: 'row', marginBottom: 8 },
  dateChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
    alignItems: 'center',
  },
  dateChipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  dateLabel: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  dateSub: { fontSize: 11, color: COLORS.textMuted },
  searchActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
  searchBtn: {
    flex: 1,
    backgroundColor: COLORS.primary,
    borderRadius: 14,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  searchBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  filterBtn: {
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  filterBtnText: { color: COLORS.primary, fontWeight: '700', fontSize: 13 },
  resultsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 14,
    marginBottom: 10,
  },
  quickCorridors: {
    flexDirection: 'row',
    marginTop: 14,
    paddingHorizontal: 16,
  },
  corridorPill: {
    backgroundColor: COLORS.card,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
  },
  corridorPillActive: {
    backgroundColor: COLORS.primaryDark,
    borderColor: COLORS.primaryDark,
  },
  corridorText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  resultsTitle: { fontSize: 14, fontWeight: '700', color: COLORS.text },
  sortPill: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.primary,
    backgroundColor: COLORS.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  busCard: {
    backgroundColor: COLORS.card,
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 18,
    padding: 16,
    ...SHADOW,
  },
  busTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  opRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  opBadge: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  opCode: { color: '#FFFFFF', fontWeight: '800', fontSize: 12 },
  opName: { fontSize: 15, fontWeight: '700', color: COLORS.text },
  busClass: { fontSize: 12, color: COLORS.textMuted },
  ratingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.amberLight,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
  },
  ratingText: { fontSize: 12, fontWeight: '700', color: '#92400E' },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  timeBig: { fontSize: 18, fontWeight: '800', color: COLORS.text },
  terminalText: { fontSize: 11, color: COLORS.textMuted, maxWidth: 115 },
  durationWrap: { flex: 1, alignItems: 'center', paddingHorizontal: 8 },
  durationText: { fontSize: 11, fontWeight: '600', color: COLORS.textMuted },
  durationLine: {
    width: '100%',
    height: 2,
    backgroundColor: COLORS.border,
    marginVertical: 4,
  },
  stopsText: { fontSize: 10, color: COLORS.textMuted },
  amenitiesRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
  amenityTag: {
    backgroundColor: COLORS.bg,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  amenityText: { fontSize: 11, color: COLORS.textMuted, fontWeight: '600' },
  busFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 12,
  },
  priceText: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  availText: { fontSize: 12, fontWeight: '600', color: COLORS.accent },
  bookBtn: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 12,
  },
  bookBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  emptyCard: {
    backgroundColor: COLORS.card,
    margin: 16,
    padding: 24,
    borderRadius: 18,
    alignItems: 'center',
  },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: COLORS.text, marginTop: 8 },
  emptySub: {
    fontSize: 12,
    color: COLORS.textMuted,
    textAlign: 'center',
    marginTop: 4,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.5)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: { backgroundColor: COLORS.card, borderRadius: 20, padding: 16 },
  modalOverlayBottom: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.5)',
    justifyContent: 'flex-end',
  },
  filterSheet: {
    backgroundColor: COLORS.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 18,
    maxHeight: '84%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: { fontSize: 17, fontWeight: '700', color: COLORS.text },
  citySearchInput: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: 8,
  },
  cityOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  cityOptionText: { fontSize: 15, fontWeight: '600', color: COLORS.text },
  filterGroup: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.text,
    marginTop: 12,
    marginBottom: 8,
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  filterChipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  filterChipText: { fontSize: 12, fontWeight: '600', color: COLORS.text },
  applyFiltersBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 16,
  },
  applyFiltersText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  returnItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 10,
  },
  dateHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
  },
  calendarTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: COLORS.primaryLight,
  },
  calendarTriggerText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.primaryDark,
  },
  calendarDisplayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 6,
    marginBottom: 8,
  },
  calendarDisplayText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
  },
  stopListBox: {
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  stopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stopText: {
    fontSize: 13,
    color: COLORS.text,
    fontWeight: '600',
  },
  timeSlotRow: {
    flexDirection: 'row',
    marginBottom: 10,
  },
  timeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
  },
  timeChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  timeChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
  quickTimingStrip: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  timingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.card,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
  },
  timingPillActive: {
    backgroundColor: COLORS.navy,
    borderColor: COLORS.navy,
  },
  timingPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.primaryDark,
  },
  cityInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.bg,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  citySearchInputInner: {
    flex: 1,
    fontSize: 14,
    color: COLORS.text,
    paddingVertical: 2,
  },
  cityLoadingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.primaryLight,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  cityLoadingText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.primaryDark,
    flex: 1,
  },
  cityEmptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 34,
    gap: 6,
  },
  cityEmptyTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
  },
  cityEmptySub: {
    fontSize: 12,
    color: COLORS.textMuted,
    textAlign: 'center',
  },
  seatsReqRow: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  stepperBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperVal: {
    fontSize: 15,
    fontWeight: '800',
    color: COLORS.navy,
    minWidth: 20,
    textAlign: 'center',
  },
  filterTextInput: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    backgroundColor: COLORS.bg,
    marginBottom: 8,
  },
  citySectionHeader: {
    fontSize: 10.5,
    fontWeight: '800',
    color: COLORS.primaryDark,
    letterSpacing: 0.4,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  categoryTinyBadge: {
    fontSize: 9.5,
    fontWeight: '700',
    color: COLORS.primaryDark,
    backgroundColor: '#CCFBF1',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    textTransform: 'capitalize',
  },
  activeChipPill: {
    backgroundColor: COLORS.primaryLight,
    borderWidth: 1,
    borderColor: COLORS.primary,
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginRight: 7,
  },
  activeChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.primaryDark,
  },
});
