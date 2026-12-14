import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { LiveBusMap } from '../components/LiveBusMap';
import { useApp } from '../context/AppContext';
import {
  ensureReachableApiBase,
  getWsTrackingUrl,
  safargoApi,
} from '../services/api';
import { COLORS, SHADOW } from '../theme';
import { LiveBusTelemetry, Review, Schedule } from '../types';
import {
  formatDateTime,
  formatDistance,
  formatDuration,
  formatEarlyDuration,
  formatShortDate,
  formatTime,
  haversineKm,
} from '../utils/format';

interface Props {
  initialScheduleId?: string | null;
  operatorOnly?: boolean;
}

export const LiveTrackScreen: React.FC<Props> = ({
  initialScheduleId,
  operatorOnly = false,
}) => {
  const { bookings, loggedInOperator, operatorBuses, apiBaseUrl, refreshSync, registerBackHandler } = useApp();

  const mode = operatorOnly ? 'operator' : 'passenger';
  const [fleet, setFleet] = useState<LiveBusTelemetry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialScheduleId || null
  );
  const [initialLoading, setInitialLoading] = useState(true);
  const [fleetError, setFleetError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  // Customer real GPS state (for distance & travel time to pickup point)
  const [customerLocation, setCustomerLocation] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [customerGpsDenied, setCustomerGpsDenied] = useState(false);
  const customerGpsRef = useRef<Location.LocationSubscription | null>(null);

  // Operator Hardware GPS Broadcasting State
  const [broadcasting, setBroadcasting] = useState(false);
  const [packetsSent, setPacketsSent] = useState(0);
  const [lastFix, setLastFix] = useState<{
    lat: number;
    lng: number;
    speedKmh: number;
    headingDeg: number;
    accuracyMeters: number;
  } | null>(null);
  const gpsSubRef = useRef<Location.LocationSubscription | null>(null);

  // Operator Trip List & Detailed Trip-Specific Check-In Roster State
  const [operatorTab, setOperatorTab] = useState<'trips' | 'gps' | 'reviews'>('trips');
  const [operatorSchedules, setOperatorSchedules] = useState<Schedule[]>([]);
  const [operatorReviews, setOperatorReviews] = useState<Review[]>([]);
  const [reviewDrafts, setReviewDrafts] = useState<Record<string, string>>({});
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);
  const [lifecycleBusyId, setLifecycleBusyId] = useState<string | null>(null);
  const [earlyModalTrip, setEarlyModalTrip] = useState<Schedule | null>(null);
  const [earlyReasonText, setEarlyReasonText] = useState('');
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [tripManifest, setTripManifest] = useState<
    Awaited<ReturnType<typeof safargoApi.getOperatorManifest>> | null
  >(null);
  const [loadingManifest, setLoadingManifest] = useState(false);

  // Driver Boarding Seat QR Verification State (Operator-Only Camera + 2-Step Preview/Board)
  const [qrInput, setQrInput] = useState('');
  const [qrScanning, setQrScanning] = useState(false);
  const [scannerModalOpen, setScannerModalOpen] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [scannedPaxPreview, setScannedPaxPreview] = useState<{
    rawPayload: string;
    pnr: string;
    ticketId?: string;
    seat: string;
    passengerName: string;
    passengerAge?: string;
    passengerGender?: string;
    busNumber?: string;
    route: string;
    boardingPoint?: string;
    droppingPoint?: string;
  } | null>(null);
  const [scanErrorBanner, setScanErrorBanner] = useState<string>('');
  const [boardedResultCard, setBoardedResultCard] = useState<{
    pnr: string;
    bookingId?: string;
    ticketId?: string;
    seat?: string;
    seats?: string[];
    passengerName: string;
    passengerEmail?: string;
    passengerPhone?: string;
    busNumber?: string;
    operatorName: string;
    route: string;
    boardingPoint?: string;
    checkedInAt: string;
    checkInLocation?: string;
    boardedSeatsCount?: number;
    totalSeatsCount?: number;
    emailNotificationSent?: boolean;
    emailError?: string;
  } | null>(null);
  const [resendingEmail, setResendingEmail] = useState(false);
  const cameraScanLockRef = useRef<number>(0);
  const [lastScannedPass, setLastScannedPass] = useState<{
    seat?: string;
    ticketId?: string;
    passengerName: string;
    pnr: string;
    progress: string;
    emailNotice?: string;
  } | null>(null);

  useEffect(() => {
    return registerBackHandler(() => {
      if (scannerModalOpen) {
        setScannerModalOpen(false);
        return true;
      }
      if (earlyModalTrip) {
        setEarlyModalTrip(null);
        return true;
      }
      if (operatorOnly && selectedTripId) {
        setSelectedTripId(null);
        return true;
      }
      return false;
    });
  }, [registerBackHandler, scannerModalOpen, earlyModalTrip, operatorOnly, selectedTripId]);

  useEffect(() => {
    if (initialScheduleId) setSelectedId(initialScheduleId);
  }, [initialScheduleId]);

  const loadFleet = useCallback(async () => {
    setInitialLoading(true);
    setFleetError(null);
    try {
      const [liveRes, meRes] = await Promise.all([
        safargoApi.getLiveBuses(),
        operatorOnly ? safargoApi.getMe().catch(() => null) : Promise.resolve(null),
      ]);
      const combined = [...liveRes.buses];
      if (meRes && meRes.role === 'operator') {
        if (Array.isArray(meRes.schedules)) {
          setOperatorSchedules(meRes.schedules);
        }
        if (Array.isArray((meRes as any).reviews)) {
          setOperatorReviews((meRes as any).reviews);
        }
        if (Array.isArray(meRes.buses)) {
          meRes.buses.forEach((ob) => {
            if (!combined.some((b) => b.scheduleId === ob.scheduleId)) {
              combined.unshift(ob);
            }
          });
        }
      }
      setFleet(combined);
      setSelectedId((prev) => prev || combined[0]?.scheduleId || null);
    } catch (err) {
      setFleetError((err as Error).message || `Cannot reach SafarGo API (${apiBaseUrl})`);
    } finally {
      setInitialLoading(false);
    }
  }, [operatorOnly, apiBaseUrl]);

  useEffect(() => {
    loadFleet();
  }, [loadFleet]);

  const loadTripManifest = useCallback(async (scheduleId: string) => {
    setLoadingManifest(true);
    try {
      const m = await safargoApi.getOperatorManifest(scheduleId);
      setTripManifest(m);
    } catch (err) {
      Alert.alert('Manifest Error', (err as Error).message);
    } finally {
      setLoadingManifest(false);
    }
  }, []);

  useEffect(() => {
    if (operatorOnly && selectedTripId) {
      loadTripManifest(selectedTripId);
    } else if (!selectedTripId) {
      setTripManifest(null);
    }
  }, [operatorOnly, selectedTripId, loadTripManifest]);

  // Watch Customer's real GPS when viewing Passenger Live Radar
  const startCustomerGps = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setCustomerGpsDenied(true);
        return;
      }
      setCustomerGpsDenied(false);
      const curr = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      setCustomerLocation({
        lat: curr.coords.latitude,
        lng: curr.coords.longitude,
      });
      customerGpsRef.current?.remove();
      customerGpsRef.current = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.High,
          timeInterval: 1000,
          distanceInterval: 1,
        },
        (loc) => {
          setCustomerLocation({
            lat: loc.coords.latitude,
            lng: loc.coords.longitude,
          });
        }
      );
    } catch {
      // ignore if unavailable
    }
  };

  useEffect(() => {
    if (!operatorOnly) {
      startCustomerGps();
    }
    return () => {
      customerGpsRef.current?.remove();
    };
  }, [operatorOnly]);

  // Real-time WebSocket stream (auto-resolves reachable backend IP)
  useEffect(() => {
    let closed = false;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = async () => {
      try {
        await ensureReachableApiBase();
        if (closed) return;
        const ws = new WebSocket(getWsTrackingUrl());
        wsRef.current = ws;

        ws.onopen = () => {
          if (closed) return;
          setWsConnected(true);
          ws.send(JSON.stringify({ type: 'ping', clientTs: Date.now() }));
          pingTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ping', clientTs: Date.now() }));
            }
          }, 2000);
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data));
            if (msg.type === 'pong' && msg.clientTs) {
              setLatencyMs(Math.max(1, Date.now() - Number(msg.clientTs)));
            } else if (msg.type === 'driver_ack' && msg.clientTs) {
              setLatencyMs(Math.max(1, Date.now() - Number(msg.clientTs)));
            } else if (msg.type === 'fleet' && Array.isArray(msg.buses)) {
              setFleet(msg.buses);
              setSelectedId((prev) => prev || msg.buses[0]?.scheduleId || null);
            } else if (msg.type === 'telemetry' && msg.bus) {
              setFleet((prev) => {
                const rest = prev.filter((b) => b.scheduleId !== msg.bus.scheduleId);
                return [msg.bus, ...rest];
              });
            }
          } catch {
            // ignore
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          if (pingTimer) clearInterval(pingTimer);
          if (!closed) reconnectTimer = setTimeout(connect, 2000);
        };

        ws.onerror = () => setWsConnected(false);
      } catch {
        setWsConnected(false);
      }
    };

    connect();
    return () => {
      closed = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, []);

  useEffect(() => {
    return () => {
      gpsSubRef.current?.remove();
    };
  }, []);

  const bookedIds = useMemo(
    () =>
      new Set(
        bookings
          .filter((b) => b.status !== 'CANCELLED')
          .map((b) => b.outbound.scheduleId)
      ),
    [bookings]
  );

  const visibleFleet = useMemo(() => {
    const isActiveTelemetryBus = (b: LiveBusTelemetry) => {
      const lc = (b.lifecycleState || '').toLowerCase();
      if (lc === 'completed' || lc === 'cancelled' || lc === 'draft' || lc === 'expired') {
        return false;
      }
      const matchedSch = operatorSchedules.find((s) => s.id === b.scheduleId);
      if (matchedSch) {
        const sLc = (
          (matchedSch as any).lifecycleState ||
          matchedSch.status ||
          (matchedSch as any).tripStatus ||
          ''
        ).toLowerCase();
        if (sLc === 'completed' || sLc === 'cancelled' || sLc === 'draft' || sLc === 'expired') {
          return false;
        }
      }
      return true;
    };

    if (mode === 'operator' && loggedInOperator) {
      const merged = [...fleet];
      operatorBuses.forEach((ob) => {
        if (!merged.some((m) => m.scheduleId === ob.scheduleId)) {
          merged.unshift(ob);
        }
      });
      const mine = merged.filter((b) => b.operatorId === loggedInOperator.id && isActiveTelemetryBus(b));
      return mine.length > 0 ? mine : operatorBuses.filter(isActiveTelemetryBus);
    }
    return fleet.filter(isActiveTelemetryBus);
  }, [mode, loggedInOperator, fleet, operatorBuses, operatorSchedules]);

  const selectedBus = useMemo(
    () =>
      visibleFleet.find((b) => b.scheduleId === selectedId) ||
      visibleFleet[0] ||
      null,
    [visibleFleet, selectedId]
  );

  // Exact Pickup Point Calculations (Customer -> Pickup, Bus -> Pickup)
  const pickupMetrics = useMemo(() => {
    if (!selectedBus || !selectedBus.waypoints.length) return null;
    const pickup = selectedBus.waypoints[0];
    const isLiveGps = selectedBus.gpsSource === 'live_device';

    let busToPickupKm: number | null = null;
    let busToPickupMins: number | null = null;
    if (isLiveGps) {
      busToPickupKm = haversineKm(
        { lat: selectedBus.lat, lng: selectedBus.lng },
        pickup
      );
      const busSpeed = selectedBus.speedKmh > 10 ? selectedBus.speedKmh : 40;
      busToPickupMins =
        busToPickupKm < 0.25
          ? 0
          : Math.max(1, Math.round((busToPickupKm / busSpeed) * 60));
    }

    let userToPickupKm: number | null = null;
    let userDriveMins: number | null = null;
    let userWalkMins: number | null = null;
    let catchStatus: 'plenty' | 'leave_now' | 'at_pickup' | 'gps_off' = isLiveGps
      ? 'plenty'
      : 'gps_off';

    if (customerLocation) {
      userToPickupKm = haversineKm(customerLocation, pickup);
      // City cab/bike speed ~24 km/h (with road factor 1.25x); walk ~4.8 km/h
      const roadKm = userToPickupKm * 1.25;
      userDriveMins =
        userToPickupKm < 0.1 ? 0 : Math.max(1, Math.round((roadKm / 24) * 60));
      userWalkMins =
        userToPickupKm < 0.08 ? 0 : Math.max(1, Math.round((roadKm / 4.8) * 60));

      if (isLiveGps && busToPickupMins !== null) {
        if (busToPickupMins <= 2) {
          catchStatus = 'at_pickup';
        } else if (userDriveMins + 5 <= busToPickupMins) {
          catchStatus = 'plenty';
        } else {
          catchStatus = 'leave_now';
        }
      }
    }

    let busToPickupIso: string | null = null;
    if (busToPickupMins !== null) {
      busToPickupIso = new Date(Date.now() + busToPickupMins * 60_000).toISOString();
    }

    return {
      pickupLabel: pickup.label || `${selectedBus.origin} Pickup`,
      isLiveGps,
      busToPickupKm,
      busToPickupMins,
      busToPickupIso,
      userToPickupKm,
      userDriveMins,
      userWalkMins,
      catchStatus,
    };
  }, [selectedBus, customerLocation]);

  const passedStopIndex = useMemo(() => {
    if (!selectedBus) return 0;
    return Math.floor(
      (selectedBus.progressPct / 100) * Math.max(1, selectedBus.waypoints.length - 1)
    );
  }, [selectedBus]);

  const sendGpsFix = async (
    scheduleId: string,
    coords: Location.LocationObjectCoords
  ) => {
    const speedKmh = Math.max(0, Math.round((coords.speed ?? 0) * 3.6));
    const headingDeg =
      coords.heading !== null && coords.heading >= 0
        ? Math.round(coords.heading)
        : 0;
    const accuracyMeters = Math.round(coords.accuracy ?? 10);

    setLastFix({
      lat: coords.latitude,
      lng: coords.longitude,
      speedKmh,
      headingDeg,
      accuracyMeters,
    });
    setPacketsSent((c) => c + 1);

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'driver_gps',
          scheduleId,
          lat: coords.latitude,
          lng: coords.longitude,
          speedKmh,
          headingDeg,
          accuracyMeters,
          clientTs: Date.now(),
        })
      );
    } else {
      await safargoApi
        .pushDriverGps(scheduleId, {
          lat: coords.latitude,
          lng: coords.longitude,
          speedKmh,
          headingDeg,
          accuracyMeters,
        })
        .catch(() => {});
    }
  };

  const startOperatorGps = async (targetScheduleId?: string) => {
    const activeScheduleId = targetScheduleId || selectedBus?.scheduleId;
    if (!activeScheduleId) return;
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert(
        'Location Permission Required',
        'Please allow location access so SafarGo Operator Mode can broadcast your real device GPS.'
      );
      return;
    }

    const enabled = await Location.hasServicesEnabledAsync();
    if (!enabled) {
      Alert.alert('GPS Disabled', 'Please turn on Location/GPS on your phone.');
      return;
    }

    setPacketsSent(0);
    setBroadcasting(true);

    try {
      const current = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.BestForNavigation,
      });
      await sendGpsFix(activeScheduleId, current.coords);

      gpsSubRef.current?.remove();
      gpsSubRef.current = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: 250,
          distanceInterval: 0,
        },
        (loc) => {
          sendGpsFix(activeScheduleId, loc.coords);
        }
      );
    } catch (err) {
      setBroadcasting(false);
      Alert.alert('GPS Error', (err as Error).message);
    }
  };

  const executeStartLiveTrip = async (trip: Schedule, reason?: string) => {
    setLifecycleBusyId(trip.id);
    try {
      await safargoApi.startOperatorTrip(
        trip.id,
        reason ? { earlyDepartureReason: reason } : undefined
      );
      setSelectedId(trip.id);
      setEarlyModalTrip(null);
      setEarlyReasonText('');
      await Promise.all([
        loadFleet(),
        refreshSync(),
        selectedTripId === trip.id ? loadTripManifest(trip.id) : Promise.resolve(),
      ]);
      // Automatically begin broadcasting real hardware GPS when operator starts Live Trip
      startOperatorGps(trip.id).catch(() => {});
      Alert.alert(
        'Live Trip Started',
        `${trip.busNumber} is now LIVE across customer & admin portals.`
      );
    } catch (e) {
      Alert.alert('Could Not Start Trip', (e as Error).message);
    } finally {
      setLifecycleBusyId(null);
    }
  };

  const handleRequestStartLive = (trip: Schedule) => {
    const depMs = new Date(trip.departureTime).getTime();
    if (Number.isFinite(depMs) && Date.now() < depMs) {
      setEarlyReasonText('');
      setEarlyModalTrip(trip);
      return;
    }
    executeStartLiveTrip(trip);
  };

  const stopOperatorGps = async () => {
    gpsSubRef.current?.remove();
    gpsSubRef.current = null;
    setBroadcasting(false);
    if (!selectedBus) return;

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'driver_gps_stop',
          scheduleId: selectedBus.scheduleId,
        })
      );
    } else {
      await safargoApi.stopDriverGps(selectedBus.scheduleId).catch(() => {});
    }
  };

  const showRadarSection = mode === 'passenger' || operatorTab === 'gps';

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.body}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>
            {mode === 'operator' ? 'Operator Fleet Console' : 'Live Bus Radar'}
          </Text>
          <Text style={styles.sub}>
            {mode === 'operator'
              ? 'Trip Dispatch, Boarding Check-In & Fleet Operations'
              : 'Real street map, bus location, pickup distance & ETA'}
          </Text>
        </View>
        {showRadarSection && (
          <View style={styles.wsBadge}>
            <View
              style={[
                styles.wsDot,
                { backgroundColor: wsConnected ? COLORS.accent : COLORS.amber },
              ]}
            />
            <Text style={styles.wsText}>
              {wsConnected ? 'Live' : 'Connecting'}
            </Text>
          </View>
        )}
      </View>

      {/* Operator Console Controls (Only in Operator Session) */}
      {mode === 'operator' && loggedInOperator && (
        <View style={styles.operatorCard}>
          <View style={styles.opHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.opTitle}>
                {loggedInOperator.name} ({loggedInOperator.code})
              </Text>
              <Text style={styles.opSub}>
                {visibleFleet.length} active trip(s) in dispatch • {operatorSchedules.length} total scheduled
              </Text>
            </View>
          </View>

          {/* Operator Mode Switch: Clean Mobile Segmented Bar */}
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 12, marginBottom: 14, backgroundColor: '#F1F5F9', padding: 4, borderRadius: 14 }}>
            <TouchableOpacity
              style={{
                flex: 1,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                paddingVertical: 10,
                paddingHorizontal: 6,
                borderRadius: 11,
                backgroundColor: operatorTab === 'trips' ? '#06101E' : 'transparent',
              }}
              onPress={() => setOperatorTab('trips')}
            >
              <Ionicons
                name="list-outline"
                size={15}
                color={operatorTab === 'trips' ? '#FFFFFF' : '#334155'}
              />
              <Text
                numberOfLines={1}
                style={{ fontSize: 12, fontWeight: '800', color: operatorTab === 'trips' ? '#FFFFFF' : '#334155' }}
              >
                Trips ({operatorSchedules.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={{
                flex: 1,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                paddingVertical: 10,
                paddingHorizontal: 6,
                borderRadius: 11,
                backgroundColor: operatorTab === 'gps' ? COLORS.primary : 'transparent',
              }}
              onPress={() => setOperatorTab('gps')}
            >
              <Ionicons
                name="navigate-outline"
                size={15}
                color={operatorTab === 'gps' ? '#FFFFFF' : '#334155'}
              />
              <Text
                numberOfLines={1}
                style={{ fontSize: 12, fontWeight: '800', color: operatorTab === 'gps' ? '#FFFFFF' : '#334155' }}
              >
                Live GPS ({visibleFleet.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={{
                flex: 1,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                paddingVertical: 10,
                paddingHorizontal: 6,
                borderRadius: 11,
                backgroundColor:
                  operatorTab === 'reviews'
                    ? '#DC2626'
                    : operatorReviews.some((r) => r.requiresAttention && !r.operatorResponse)
                      ? '#FEE2E2'
                      : 'transparent',
              }}
              onPress={() => setOperatorTab('reviews')}
            >
              <Ionicons
                name="star-outline"
                size={15}
                color={
                  operatorTab === 'reviews'
                    ? '#FFFFFF'
                    : operatorReviews.some((r) => r.requiresAttention && !r.operatorResponse)
                      ? '#DC2626'
                      : '#334155'
                }
              />
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 12,
                  fontWeight: '800',
                  color:
                    operatorTab === 'reviews'
                      ? '#FFFFFF'
                      : operatorReviews.some((r) => r.requiresAttention && !r.operatorResponse)
                        ? '#DC2626'
                        : '#334155',
                }}
              >
                Reviews ({operatorReviews.filter((r) => r.requiresAttention && !r.operatorResponse).length})
              </Text>
            </TouchableOpacity>
          </View>

          {operatorTab === 'trips' && !selectedTripId && (
            <View>
              <Text style={{ fontSize: 13, fontWeight: '800', color: COLORS.navy, marginBottom: 8 }}>
                Select a Trip to Manage Status, Passengers &amp; QR Check-In
              </Text>
              {operatorSchedules.length === 0 ? (
                <Text style={{ fontSize: 12.5, color: COLORS.textMuted }}>
                  No trips scheduled under this operator account yet.
                </Text>
              ) : (
                operatorSchedules.map((trip) => {
                  const isDraft = (trip as any).tripStatus === 'draft';
                  const isCompleted =
                    trip.status === 'completed' ||
                    (trip as any).tripStatus === 'completed' ||
                    (trip as any).lifecycleState === 'completed';
                  const isCancelled =
                    trip.status === 'cancelled' || (trip as any).tripStatus === 'cancelled';
                  const isLive =
                    !isCompleted &&
                    !isCancelled &&
                    (trip.status === 'departed' ||
                      (trip as any).tripStatus === 'in_progress' ||
                      (trip as any).lifecycleState === 'in_progress');
                  const isOnboarding =
                    !isCompleted &&
                    !isCancelled &&
                    !isLive &&
                    (trip as any).lifecycleState === 'boarding';
                  const bookedCnt =
                    typeof (trip as any).confirmedBookedCount === 'number'
                      ? (trip as any).confirmedBookedCount
                      : Array.isArray((trip as any).passengerBookedSeats)
                        ? (trip as any).passengerBookedSeats.length
                        : 0;
                  const earlyDurationLabel = trip.earlyDeparture
                    ? formatEarlyDuration(
                        trip.earlyDepartureMinutes,
                        trip.departureTime,
                        trip.actualStartedAt
                      )
                    : '';
                  return (
                    <View
                      key={trip.id}
                      style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: 16,
                        padding: 14,
                        marginBottom: 12,
                        borderWidth: 1,
                        borderLeftWidth: 4,
                        borderColor: '#E2E8F0',
                        borderLeftColor: isCancelled
                          ? '#EF4444'
                          : isCompleted
                            ? '#3B82F6'
                            : isLive
                              ? '#0D9488'
                              : isOnboarding
                                ? '#D97706'
                                : '#10B981',
                      }}
                    >
                      <TouchableOpacity
                        onPress={() => {
                          setSelectedTripId(trip.id);
                          if (!isCompleted && !isCancelled && !isDraft) {
                            setSelectedId(trip.id);
                          }
                        }}
                      >
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                          <Text style={{ fontSize: 15, fontWeight: '800', color: '#06101E', flex: 1 }}>
                            {trip.busNumber} • {trip.busClass}
                          </Text>
                          <View
                            style={{
                              paddingHorizontal: 10,
                              paddingVertical: 4,
                              borderRadius: 99,
                              backgroundColor: isCancelled
                                ? '#FEE2E2'
                                : isCompleted
                                  ? '#EFF6FF'
                                  : isLive
                                    ? '#CCFBF1'
                                    : isOnboarding
                                      ? '#FEF3C7'
                                      : isDraft
                                        ? '#F1F5F9'
                                        : '#DCFCE7',
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 10.5,
                                fontWeight: '800',
                                color: isCancelled
                                  ? '#991B1B'
                                  : isCompleted
                                    ? '#1D4ED8'
                                    : isLive
                                      ? '#0F766E'
                                      : isOnboarding
                                        ? '#B45309'
                                        : isDraft
                                          ? '#475569'
                                          : '#166534',
                              }}
                            >
                              {isCancelled
                                ? 'CANCELLED'
                                : isCompleted
                                  ? 'COMPLETED'
                                  : isLive
                                    ? 'LIVE'
                                    : isOnboarding
                                      ? 'ONBOARDING'
                                      : isDraft
                                        ? 'DRAFT'
                                        : 'SCHEDULED'}
                            </Text>
                          </View>
                        </View>
                        <Text style={{ fontSize: 14, fontWeight: '800', color: '#0F766E' }}>
                          {trip.origin} → {trip.destination}
                        </Text>
                        <Text style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
                          Scheduled: {formatShortDate(trip.departureTime)} • {formatTime(trip.departureTime)} → {formatTime(trip.arrivalTime)}
                        </Text>
                        {trip.actualStartedAt && (
                          <Text style={{ fontSize: 11.5, color: '#334155', marginTop: 2 }}>
                            Started: {formatDateTime(trip.actualStartedAt)}
                            {isCompleted && trip.actualCompletedAt
                              ? ` • Completed: ${formatDateTime(trip.actualCompletedAt)}`
                              : ''}
                          </Text>
                        )}
                        {trip.earlyDeparture && (
                          <View style={{ backgroundColor: '#FFFBEB', borderColor: '#FDE68A', borderWidth: 1, borderRadius: 10, padding: 8, marginTop: 6 }}>
                            <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#B45309' }}>
                              Departed {earlyDurationLabel}
                            </Text>
                            {trip.earlyDepartureReason ? (
                              <Text style={{ fontSize: 11, color: '#78350F', marginTop: 2 }}>
                                Reason: {trip.earlyDepartureReason}
                              </Text>
                            ) : null}
                          </View>
                        )}
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#F1F5F9' }}>
                          <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#06101E' }}>
                            {bookedCnt} booked / {trip.totalSeats} seats
                          </Text>
                          <Text style={{ fontSize: 12, fontWeight: '800', color: COLORS.primary }}>
                            {isCompleted || isCancelled
                              ? 'View Historical Summary →'
                              : 'Passengers & QR Check-In →'}
                          </Text>
                        </View>
                      </TouchableOpacity>

                      {!isDraft && !isCancelled && !isCompleted && (
                        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: COLORS.border }}>
                          {!isLive && (
                            <TouchableOpacity
                              disabled={lifecycleBusyId === trip.id}
                              style={{
                                flex: 1,
                                backgroundColor: COLORS.primary,
                                paddingVertical: 8,
                                borderRadius: 10,
                                alignItems: 'center',
                              }}
                              onPress={() => handleRequestStartLive(trip)}
                            >
                              <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 12 }}>
                                Start Live Trip
                              </Text>
                            </TouchableOpacity>
                          )}
                          <TouchableOpacity
                            disabled={lifecycleBusyId === trip.id}
                            style={{
                              flex: 1,
                              backgroundColor: COLORS.navy,
                              paddingVertical: 8,
                              borderRadius: 10,
                              alignItems: 'center',
                            }}
                            onPress={async () => {
                              setLifecycleBusyId(trip.id);
                              try {
                                await stopOperatorGps().catch(() => {});
                                const res = await safargoApi.completeOperatorTrip(trip.id);
                                await Promise.all([loadFleet(), refreshSync()]);
                                Alert.alert(
                                  'Trip Completed',
                                  `${trip.busNumber} marked Completed everywhere (${res.updatedBookings} booking(s) updated & passengers prompted to rate).`
                                );
                              } catch (e) {
                                Alert.alert('Could Not Complete Trip', (e as Error).message);
                              } finally {
                                setLifecycleBusyId(null);
                              }
                            }}
                          >
                            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 12 }}>
                              Trip Completed
                            </Text>
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  );
                })
              )}
            </View>
          )}

          {operatorTab === 'trips' && selectedTripId && (
            <View>
              <TouchableOpacity
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}
                onPress={() => setSelectedTripId(null)}
              >
                <Ionicons name="arrow-back" size={16} color={COLORS.primaryDark} />
                <Text style={{ fontSize: 12.5, fontWeight: '800', color: COLORS.primaryDark }}>
                  Back to All Operator Trips
                </Text>
              </TouchableOpacity>

              {loadingManifest && !tripManifest ? (
                <ActivityIndicator color={COLORS.primary} style={{ marginVertical: 20 }} />
              ) : tripManifest ? (
                <View>
                  <View style={{ backgroundColor: '#F0FDFA', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#99F6E4', marginBottom: 10 }}>
                    <Text style={{ fontSize: 15, fontWeight: '800', color: COLORS.navy }}>
                      {tripManifest.schedule.busNumber} • {tripManifest.schedule.origin} → {tripManifest.schedule.destination}
                    </Text>
                    <Text style={{ fontSize: 12, color: COLORS.textMuted, marginTop: 3 }}>
                      {formatShortDate(tripManifest.schedule.departureTime)} at {formatTime(tripManifest.schedule.departureTime)}
                    </Text>
                    <Text style={{ fontSize: 11.5, color: COLORS.text, marginTop: 6 }}>
                      <Text style={{ fontWeight: '800' }}>Route &amp; Stops: </Text>
                      {tripManifest.schedule.origin}
                      {(tripManifest.stops || []).map((st) => ` → ${st.city} (${st.terminal})`).join('')}
                      {' → '}
                      {tripManifest.schedule.destination}
                    </Text>
                    <Text style={{ fontSize: 11.5, color: COLORS.text, marginTop: 4 }}>
                      <Text style={{ fontWeight: '800' }}>Boarding: </Text>
                      {(tripManifest.boardingPoints || []).join(', ')}
                    </Text>
                    <Text style={{ fontSize: 11.5, color: COLORS.text, marginTop: 2 }}>
                      <Text style={{ fontWeight: '800' }}>Dropping: </Text>
                      {(tripManifest.droppingPoints || []).join(', ')}
                    </Text>

                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                      <View style={{ flex: 1, backgroundColor: '#FFFFFF', borderRadius: 10, padding: 8, alignItems: 'center' }}>
                        <Text style={{ fontSize: 10.5, color: COLORS.textMuted }}>Total Booked</Text>
                        <Text style={{ fontSize: 16, fontWeight: '800', color: COLORS.navy }}>
                          {tripManifest.totalBookedPassengers}
                        </Text>
                      </View>
                      <View style={{ flex: 1, backgroundColor: '#FFFBEB', borderRadius: 10, padding: 8, alignItems: 'center' }}>
                        <Text style={{ fontSize: 10.5, color: '#92400E' }}>Yet to Onboard</Text>
                        <Text style={{ fontSize: 16, fontWeight: '800', color: '#D97706' }}>
                          {tripManifest.yetToOnboard.length}
                        </Text>
                      </View>
                      <View style={{ flex: 1, backgroundColor: '#DCFCE7', borderRadius: 10, padding: 8, alignItems: 'center' }}>
                        <Text style={{ fontSize: 10.5, color: '#166534' }}>Onboarded</Text>
                        <Text style={{ fontSize: 16, fontWeight: '800', color: '#16A34A' }}>
                          {tripManifest.onboardedPassengers.length}
                        </Text>
                      </View>
                    </View>
                  </View>

                  {(() => {
                    const mSch = tripManifest.schedule as any;
                    const isComp =
                      mSch.status === 'completed' ||
                      mSch.tripStatus === 'completed' ||
                      mSch.lifecycleState === 'completed';
                    const isCanc =
                      mSch.status === 'cancelled' ||
                      mSch.tripStatus === 'cancelled' ||
                      mSch.lifecycleState === 'cancelled';
                    if (isComp) {
                      return (
                        <View style={{ backgroundColor: '#EFF6FF', borderColor: '#BFDBFE', borderWidth: 1, borderRadius: 14, padding: 13, marginBottom: 12 }}>
                          <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#1E3A8A' }}>
                            Trip Completed — Live GPS &amp; Active Boarding Closed
                          </Text>
                          <Text style={{ fontSize: 12, color: '#1E40AF', marginTop: 3 }}>
                            Scheduled: {formatDateTime(mSch.departureTime)}
                            {mSch.actualCompletedAt ? ` • Completed: ${formatDateTime(mSch.actualCompletedAt)}` : ''}
                          </Text>
                          {mSch.earlyDeparture && (
                            <Text style={{ fontSize: 11.5, color: '#92400E', marginTop: 4, fontWeight: '700' }}>
                              Departed {formatEarlyDuration(mSch.earlyDepartureMinutes, mSch.departureTime, mSch.actualStartedAt)}
                              {mSch.earlyDepartureReason ? ` • Reason: ${mSch.earlyDepartureReason}` : ''}
                            </Text>
                          )}
                        </View>
                      );
                    }
                    if (isCanc) {
                      return (
                        <View style={{ backgroundColor: '#FEF2F2', borderColor: '#FECACA', borderWidth: 1, borderRadius: 14, padding: 13, marginBottom: 12 }}>
                          <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#991B1B' }}>
                            Trip Cancelled — Active Operations Disabled
                          </Text>
                        </View>
                      );
                    }
                    return (
                      <TouchableOpacity
                        style={[styles.broadcastBtn, { backgroundColor: COLORS.navy, marginBottom: 12 }]}
                        onPress={async () => {
                          setScanErrorBanner('');
                          setScannedPaxPreview(null);
                          setBoardedResultCard(null);
                          if (!cameraPermission?.granted) {
                            await requestCameraPermission();
                          }
                          setScannerModalOpen(true);
                        }}
                      >
                        <Ionicons name="qr-code-outline" size={20} color="#FFFFFF" />
                        <Text style={styles.broadcastBtnText}>Scan Passenger QR</Text>
                      </TouchableOpacity>
                    );
                  })()}

                  {tripManifest.schedule.status !== 'completed' &&
                    (tripManifest.schedule as any).tripStatus !== 'completed' &&
                    tripManifest.schedule.lifecycleState !== 'completed' &&
                    tripManifest.schedule.status !== 'cancelled' && (
                      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                        {tripManifest.schedule.status !== 'departed' && (
                          <TouchableOpacity
                            style={[styles.broadcastBtn, { flex: 1, marginTop: 0, backgroundColor: COLORS.primary }]}
                            onPress={() => handleRequestStartLive(tripManifest.schedule)}
                          >
                            <Ionicons name="radio-outline" size={18} color="#FFFFFF" />
                            <Text style={styles.broadcastBtnText}>Live Trip</Text>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={[styles.broadcastBtn, { flex: 1, marginTop: 0, backgroundColor: '#1E293B' }]}
                          onPress={async () => {
                            try {
                              await stopOperatorGps().catch(() => {});
                              const res = await safargoApi.completeOperatorTrip(tripManifest.schedule.id);
                              await Promise.all([loadFleet(), refreshSync(), loadTripManifest(tripManifest.schedule.id)]);
                              Alert.alert(
                                'Trip Completed',
                                `Updated ${res.updatedBookings} booking(s) & notified passengers to rate.`
                              );
                            } catch (e) {
                              Alert.alert('Error', (e as Error).message);
                            }
                          }}
                        >
                          <Ionicons name="checkmark-done-outline" size={18} color="#FFFFFF" />
                          <Text style={styles.broadcastBtnText}>Trip Completed</Text>
                        </TouchableOpacity>
                      </View>
                    )}

                  {/* Yet to Onboard Passengers */}
                  <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#92400E', marginBottom: 6 }}>
                    Yet to Onboard ({tripManifest.yetToOnboard.length})
                  </Text>
                  {tripManifest.yetToOnboard.length === 0 ? (
                    <Text style={{ fontSize: 12, color: COLORS.textMuted, marginBottom: 12 }}>
                      No passengers awaiting boarding on this trip.
                    </Text>
                  ) : (
                    tripManifest.yetToOnboard.map((r) => {
                      const rawPhone = String(r.passengerPhone || '').trim();
                      const telPhone = rawPhone.replace(/[^\d+]/g, '');
                      return (
                        <View
                          key={r.ticketId}
                          style={{
                            backgroundColor: '#FFFBEB',
                            borderColor: '#FDE68A',
                            borderWidth: 1,
                            borderRadius: 12,
                            padding: 10,
                            marginBottom: 8,
                          }}
                        >
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                            <View style={{ flex: 1 }}>
                              <Text style={{ fontSize: 13.5, fontWeight: '800', color: COLORS.navy }}>
                                Seat {r.seat} • {r.passengerName}
                              </Text>
                              <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#B45309' }}>
                                {r.pnr}
                              </Text>
                            </View>
                            {telPhone ? (
                              <TouchableOpacity
                                style={{
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  gap: 5,
                                  backgroundColor: '#16A34A',
                                  paddingHorizontal: 12,
                                  paddingVertical: 7,
                                  borderRadius: 10,
                                }}
                                onPress={async () => {
                                  const url = `tel:${telPhone}`;
                                  try {
                                    const can = await Linking.canOpenURL(url);
                                    if (can) {
                                      await Linking.openURL(url);
                                    } else {
                                      Alert.alert('Passenger Phone', rawPhone);
                                    }
                                  } catch {
                                    Alert.alert('Passenger Phone', rawPhone);
                                  }
                                }}
                              >
                                <Ionicons name="call" size={14} color="#FFFFFF" />
                                <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 12 }}>
                                  Call
                                </Text>
                              </TouchableOpacity>
                            ) : null}
                          </View>
                          <Text style={{ fontSize: 11.5, color: COLORS.textMuted, marginTop: 4 }}>
                            Board: {r.boardingPoint} → Drop: {r.droppingPoint}
                          </Text>
                          <Text style={{ fontSize: 10.5, color: COLORS.textMuted, marginTop: 2 }}>
                            Booking ID: {r.bookingId}{rawPhone ? ` • ${rawPhone}` : ''}
                          </Text>
                        </View>
                      );
                    })
                  )}

                  {/* Onboarded Passengers */}
                  <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#166534', marginTop: 8, marginBottom: 6 }}>
                    Onboarded Passengers ({tripManifest.onboardedPassengers.length})
                  </Text>
                  {tripManifest.onboardedPassengers.length === 0 ? (
                    <Text style={{ fontSize: 12, color: COLORS.textMuted, marginBottom: 8 }}>
                      No passengers onboarded yet. Tap Scan Passenger QR above.
                    </Text>
                  ) : (
                    tripManifest.onboardedPassengers.map((r) => (
                      <View
                        key={r.ticketId}
                        style={{
                          backgroundColor: '#F0FDF4',
                          borderColor: '#86EFAC',
                          borderWidth: 1,
                          borderRadius: 12,
                          padding: 10,
                          marginBottom: 8,
                        }}
                      >
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                          <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#166534' }}>
                            ✓ Seat {r.seat} • {r.passengerName}
                          </Text>
                          <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#15803D' }}>
                            {r.pnr}
                          </Text>
                        </View>
                        <Text style={{ fontSize: 11.5, color: COLORS.textMuted, marginTop: 2 }}>
                          Board: {r.boardingPoint} → Drop: {r.droppingPoint}
                        </Text>
                        <Text style={{ fontSize: 10.5, color: '#166534' }}>
                          Booking ID: {r.bookingId} • Boarded{' '}
                          {r.checkedInAt ? formatTime(r.checkedInAt) : 'Verified'}
                        </Text>
                      </View>
                    ))
                  )}
                </View>
              ) : null}
            </View>
          )}

          {operatorTab === 'reviews' && (
            <View>
              <Text style={{ fontSize: 13.5, fontWeight: '800', color: COLORS.navy, marginBottom: 8 }}>
                Passenger Reviews &amp; 1★/2★ Escalation SLA ({operatorReviews.length})
              </Text>
              {operatorReviews.length === 0 ? (
                <Text style={{ fontSize: 12.5, color: COLORS.textMuted }}>
                  No passenger reviews submitted for your fleet yet.
                </Text>
              ) : (
                operatorReviews.map((rev) => {
                  const needsReply = Boolean(rev.requiresAttention && !rev.operatorResponse);
                  const escalated = rev.escalationStatus === 'escalated_by_safargo' && !rev.operatorResponse;
                  return (
                    <View
                      key={rev.id}
                      style={{
                        backgroundColor: escalated ? '#FEF2F2' : needsReply ? '#FFFBEB' : COLORS.bg,
                        borderColor: escalated ? '#EF4444' : needsReply ? '#F59E0B' : COLORS.border,
                        borderWidth: 1,
                        borderRadius: 14,
                        padding: 12,
                        marginBottom: 10,
                      }}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ fontWeight: '800', fontSize: 13.5, color: COLORS.navy }}>
                          {rev.passengerName} • {'★'.repeat(rev.rating)} ({rev.rating}/5)
                        </Text>
                        <Text
                          style={{
                            fontSize: 10,
                            fontWeight: '800',
                            color: escalated ? '#B91C1C' : needsReply ? '#92400E' : '#166534',
                          }}
                        >
                          {escalated ? 'SAFARGO ESCALATED' : needsReply ? 'RESPOND ASAP' : 'RESOLVED'}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 12.5, color: COLORS.text, marginTop: 4 }}>
                        {rev.comment || '(Star rating without comment)'}
                      </Text>
                      {rev.attentionReason && (
                        <Text style={{ fontSize: 11, color: '#B45309', marginTop: 3 }}>
                          {rev.attentionReason}
                        </Text>
                      )}
                      {rev.operatorResponse ? (
                        <View style={{ marginTop: 8, padding: 8, backgroundColor: '#DCFCE7', borderRadius: 8 }}>
                          <Text style={{ fontSize: 12, color: '#166534', fontWeight: '700' }}>
                            Your Reply: {rev.operatorResponse}
                          </Text>
                        </View>
                      ) : (
                        <View style={{ marginTop: 8 }}>
                          <TextInput
                            placeholder="Write official operator response..."
                            placeholderTextColor="#64748B"
                            value={reviewDrafts[rev.id] ?? ''}
                            onChangeText={(txt) =>
                              setReviewDrafts((prev) => ({ ...prev, [rev.id]: txt }))
                            }
                            style={{
                              backgroundColor: '#FFFFFF',
                              color: '#0F172A',
                              borderWidth: 1,
                              borderColor: COLORS.border,
                              borderRadius: 10,
                              paddingHorizontal: 10,
                              paddingVertical: 8,
                              fontSize: 12.5,
                              marginBottom: 6,
                            }}
                          />
                          <TouchableOpacity
                            disabled={reviewBusyId === rev.id}
                            style={[styles.broadcastBtn, { marginTop: 0, paddingVertical: 8, backgroundColor: COLORS.navy }]}
                            onPress={async () => {
                              const msg = (reviewDrafts[rev.id] || '').trim();
                              if (!msg) {
                                Alert.alert('Reply Required', 'Please write your official response first.');
                                return;
                              }
                              setReviewBusyId(rev.id);
                              try {
                                await safargoApi.respondOperatorReview(rev.id, msg);
                                setReviewDrafts((p) => ({ ...p, [rev.id]: '' }));
                                await loadFleet();
                                Alert.alert('Response Sent', 'Your response has been published to the customer.');
                              } catch (e) {
                                Alert.alert('Error', (e as Error).message);
                              } finally {
                                setReviewBusyId(null);
                              }
                            }}
                          >
                            <Text style={[styles.broadcastBtnText, { fontSize: 12 }]}>
                              {reviewBusyId === rev.id ? 'Sending...' : 'Respond ASAP'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  );
                })
              )}
            </View>
          )}

          {operatorTab === 'gps' && (
            <>
              {broadcasting && lastFix && (
                <View style={styles.liveFixBox}>
                  <Text style={styles.fixLine}>
                    LIVE TRACKING BROADCAST • Accurate Location Synced
                  </Text>
                  <Text style={styles.fixMeta}>
                    Speed: {lastFix.speedKmh} km/h • Packets: {packetsSent}
                  </Text>
                </View>
              )}

              {selectedBus && !['completed', 'cancelled', 'draft', 'expired'].includes(selectedBus.lifecycleState || '') ? (
                <TouchableOpacity
                  style={[
                    styles.broadcastBtn,
                    { backgroundColor: broadcasting ? COLORS.danger : COLORS.primary },
                  ]}
                  onPress={broadcasting ? () => stopOperatorGps() : () => startOperatorGps()}
                >
                  <Ionicons
                    name={
                      broadcasting ? 'stop-circle-outline' : 'navigate-circle-outline'
                    }
                    size={20}
                    color="#FFFFFF"
                  />
                  <Text style={styles.broadcastBtnText}>
                    {broadcasting
                      ? `Stop Live GPS (${selectedBus.busNumber})`
                      : `Turn On Live GPS for ${selectedBus.busNumber}`}
                  </Text>
                </TouchableOpacity>
              ) : (
                <View style={{ backgroundColor: '#F8FAFC', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#E2E8F0' }}>
                  <Text style={{ fontWeight: '800', fontSize: 13.5, color: '#0F172A' }}>
                    No Active Trips Requiring Live GPS
                  </Text>
                  <Text style={{ fontSize: 12, color: '#64748B', marginTop: 3 }}>
                    Completed and cancelled trips stop live location sharing automatically. Start an upcoming Scheduled trip in Trips to enable live GPS.
                  </Text>
                </View>
              )}
            </>
          )}

          <View style={styles.qrScannerBox}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="qr-code" size={16} color={COLORS.primaryDark} />
                <Text style={{ fontSize: 13, fontWeight: '800', color: COLORS.navy }}>
                  Passenger Check-in / Scan QR
                </Text>
              </View>
            </View>

            <TouchableOpacity
              style={[styles.broadcastBtn, { backgroundColor: COLORS.navy, marginBottom: 10 }]}
              onPress={async () => {
                setScanErrorBanner('');
                setScannedPaxPreview(null);
                setBoardedResultCard(null);
                if (!cameraPermission?.granted) {
                  await requestCameraPermission();
                }
                setScannerModalOpen(true);
              }}
            >
              <Ionicons name="camera-outline" size={20} color="#FFFFFF" />
              <Text style={styles.broadcastBtnText}>Passenger Check-in / Scan QR</Text>
            </TouchableOpacity>

            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                style={[styles.qrScannerInput, { color: '#0F172A' }]}
                placeholder="Enter Ticket ID (SG-TK-...)"
                placeholderTextColor="#64748B"
                value={qrInput}
                onChangeText={setQrInput}
                autoCapitalize="none"
              />
              <TouchableOpacity
                style={styles.qrVerifyBtn}
                disabled={qrScanning || !qrInput.trim()}
                onPress={async () => {
                  const targetTripId = selectedTripId || selectedBus?.scheduleId;
                  const locText =
                    tripManifest?.schedule.originTerminal ||
                    selectedBus?.origin ||
                    'Boarding Gate';
                  setQrScanning(true);
                  setScanErrorBanner('');
                  setBoardedResultCard(null);
                  try {
                    const res = await safargoApi.verifyOperatorQr(qrInput.trim(), {
                      expectedScheduleId: targetTripId,
                      staffName: loggedInOperator.name,
                      checkInLocation: locText,
                      preview: false,
                    });
                    setLastScannedPass({
                      seat: res.seat,
                      ticketId: res.ticketId,
                      passengerName: res.passengerName,
                      pnr: res.pnr,
                      progress: `${res.boardedSeatsCount ?? 1}/${res.totalSeatsCount ?? 1}`,
                      emailNotice: res.emailNotificationSent
                        ? `Email sent to ${res.passengerEmail || 'passenger'}`
                        : 'Onboarding email pending/failed',
                    });
                    setBoardedResultCard(res);
                    setQrInput('');
                    if (selectedTripId) {
                      await loadTripManifest(selectedTripId);
                    }
                    await loadFleet();
                    setScannerModalOpen(true);
                  } catch (err) {
                    const msg = (err as Error).message || 'QR verification failed.';
                    setScanErrorBanner(msg);
                    setScannerModalOpen(true);
                  } finally {
                    setQrScanning(false);
                  }
                }}
              >
                {qrScanning ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 12 }}>Check In</Text>
                )}
              </TouchableOpacity>
            </View>
            {lastScannedPass && (
              <Text style={{ fontSize: 11.5, color: '#166534', fontWeight: '700', marginTop: 6 }}>
                ✓ Boarded Seat {lastScannedPass.seat || 'All'} • {lastScannedPass.passengerName} (
                {lastScannedPass.pnr}) [{lastScannedPass.progress} seats checked in]
                {lastScannedPass.emailNotice ? ` • ${lastScannedPass.emailNotice}` : ''}
              </Text>
            )}
          </View>

          {/* Operator-Only Camera QR Scanner & Passenger Check-In Confirmation Modal */}
          <Modal
            visible={scannerModalOpen}
            animationType="slide"
            onRequestClose={() => setScannerModalOpen(false)}
          >
            <View style={{ flex: 1, backgroundColor: '#0F172A', paddingTop: 46, paddingHorizontal: 16 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <View>
                  <Text style={{ color: '#FFFFFF', fontSize: 18, fontWeight: '800' }}>
                    Passenger Check-in / Scan QR
                  </Text>
                  <Text style={{ color: '#99F6E4', fontSize: 12 }}>
                    {selectedBus ? `${selectedBus.busNumber} • ${selectedBus.origin} → ${selectedBus.destination}` : loggedInOperator.name}
                  </Text>
                </View>
                <TouchableOpacity
                  style={{ backgroundColor: 'rgba(255,255,255,0.16)', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 }}
                  onPress={() => setScannerModalOpen(false)}
                >
                  <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>Close</Text>
                </TouchableOpacity>
              </View>

              {!boardedResultCard && !scanErrorBanner && (
                <View style={{ height: 310, borderRadius: 18, overflow: 'hidden', borderWidth: 2, borderColor: '#10B981', marginBottom: 14, backgroundColor: '#1E293B', justifyContent: 'center', alignItems: 'center' }}>
                  {cameraPermission?.granted ? (
                    <CameraView
                      style={StyleSheet.absoluteFill}
                      facing="back"
                      barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                      onBarcodeScanned={async (scanResult) => {
                        const now = Date.now();
                        if (qrScanning || now - cameraScanLockRef.current < 2500) return;
                        cameraScanLockRef.current = now;
                        const codeData = (scanResult?.data || '').trim();
                        if (!codeData) return;
                        const targetTripId = selectedTripId || selectedBus?.scheduleId;
                        const locText =
                          tripManifest?.schedule.originTerminal ||
                          (selectedBus ? `${selectedBus.origin} Boarding Gate` : 'Boarding Gate');
                        setQrScanning(true);
                        setScanErrorBanner('');
                        setBoardedResultCard(null);
                        try {
                          const res = await safargoApi.verifyOperatorQr(codeData, {
                            expectedScheduleId: targetTripId,
                            staffName: loggedInOperator.name,
                            checkInLocation: locText,
                            preview: false,
                          });
                          setLastScannedPass({
                            seat: res.seat,
                            ticketId: res.ticketId,
                            passengerName: res.passengerName,
                            pnr: res.pnr,
                            progress: `${res.boardedSeatsCount ?? 1}/${res.totalSeatsCount ?? 1}`,
                            emailNotice: res.emailNotificationSent
                              ? `Email sent to ${res.passengerEmail || 'passenger'}`
                              : 'Email delivery failed — tap Retry Email',
                          });
                          // Setting boardedResultCard immediately closes/hides <CameraView>
                          setBoardedResultCard(res);
                          setScannedPaxPreview(null);
                          setQrInput('');
                          if (selectedTripId) {
                            await loadTripManifest(selectedTripId);
                          }
                          await loadFleet();
                        } catch (err) {
                          setScanErrorBanner((err as Error).message || 'Invalid or already scanned QR code.');
                        } finally {
                          setQrScanning(false);
                        }
                      }}
                    />
                  ) : (
                    <View style={{ alignItems: 'center', padding: 20 }}>
                      <Ionicons name="camera-outline" size={40} color="#34D399" />
                      <Text style={{ color: '#FFFFFF', fontWeight: '700', marginTop: 8, textAlign: 'center' }}>
                        Camera permission is required to scan ticket QR codes
                      </Text>
                      <TouchableOpacity
                        style={[styles.broadcastBtn, { marginTop: 12, paddingHorizontal: 18 }]}
                        onPress={requestCameraPermission}
                      >
                        <Text style={styles.broadcastBtnText}>Allow Camera</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              )}

              {scanErrorBanner ? (
                <View style={{ backgroundColor: '#FEE2E2', borderRadius: 16, padding: 16, marginBottom: 14, borderWidth: 1.5, borderColor: '#EF4444' }}>
                  <Text style={{ color: '#991B1B', fontWeight: '900', fontSize: 15, marginBottom: 4 }}>
                    {scanErrorBanner.toUpperCase().includes('ALREADY ONBOARDED')
                      ? 'ALREADY ONBOARDED'
                      : 'CHECK-IN REJECTED'}
                  </Text>
                  <Text style={{ color: '#7F1D1D', fontWeight: '700', fontSize: 13, marginBottom: 12 }}>
                    {scanErrorBanner}
                  </Text>
                  <TouchableOpacity
                    style={[styles.broadcastBtn, { marginTop: 0 }]}
                    onPress={() => {
                      cameraScanLockRef.current = 0;
                      setScanErrorBanner('');
                      setBoardedResultCard(null);
                    }}
                  >
                    <Text style={styles.broadcastBtnText}>Scan Next Passenger</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {boardedResultCard && (
                <View style={{ backgroundColor: '#ECFDF5', borderRadius: 18, padding: 16, marginBottom: 14, borderWidth: 2, borderColor: '#16A34A' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                    <Ionicons name="checkmark-circle" size={26} color="#15803D" />
                    <View>
                      <Text style={{ fontSize: 16, fontWeight: '900', color: '#14532D' }}>
                        SUCCESSFULLY ONBOARDED
                      </Text>
                      <Text style={{ fontSize: 12, color: '#166534' }}>
                        Status saved & moved to Onboarded Passengers
                      </Text>
                    </View>
                  </View>
                  <Text style={{ fontSize: 14, fontWeight: '800', color: COLORS.navy, marginBottom: 4 }}>
                    Passenger: {boardedResultCard.passengerName}
                  </Text>
                  <Text style={{ fontSize: 14, fontWeight: '800', color: COLORS.primaryDark, marginBottom: 4 }}>
                    Seat: {boardedResultCard.seat || boardedResultCard.seats?.join(', ')}  |  Booking ID: {boardedResultCard.bookingId || boardedResultCard.pnr} ({boardedResultCard.pnr})
                  </Text>
                  <Text style={{ fontSize: 12.5, color: COLORS.text, marginBottom: 3 }}>
                    Trip: {boardedResultCard.busNumber} • {boardedResultCard.route}
                  </Text>
                  <Text style={{ fontSize: 12.5, color: COLORS.text, marginBottom: 3 }}>
                    Boarding Point: {boardedResultCard.boardingPoint || 'Terminal'}
                  </Text>
                  <Text style={{ fontSize: 12.5, color: COLORS.text, marginBottom: 3 }}>
                    Check-in Time: {new Date(boardedResultCard.checkedInAt).toLocaleString()}
                  </Text>
                  <Text style={{ fontSize: 12.5, color: COLORS.text, marginBottom: 8 }}>
                    Check-in Location: {boardedResultCard.checkInLocation || boardedResultCard.boardingPoint || 'Boarding Gate'}
                  </Text>
                  <View style={{ backgroundColor: boardedResultCard.emailNotificationSent ? '#DCFCE7' : '#FEF3C7', padding: 10, borderRadius: 10, marginBottom: 12 }}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: boardedResultCard.emailNotificationSent ? '#166534' : '#92400E' }}>
                      {boardedResultCard.emailNotificationSent
                        ? `Confirmation email sent to ${boardedResultCard.passengerEmail || 'passenger'}`
                        : `Email failed for ${boardedResultCard.passengerEmail || 'passenger'}: ${boardedResultCard.emailError || 'Relay error'}`}
                    </Text>
                    {!boardedResultCard.emailNotificationSent && boardedResultCard.ticketId && (
                      <TouchableOpacity
                        style={{ marginTop: 6, backgroundColor: '#FFFFFF', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8, alignSelf: 'flex-start', borderWidth: 1, borderColor: '#F59E0B' }}
                        disabled={resendingEmail}
                        onPress={async () => {
                          if (!boardedResultCard.ticketId) return;
                          setResendingEmail(true);
                          try {
                            const r = await safargoApi.resendOnboardingEmail(boardedResultCard.ticketId);
                            setBoardedResultCard((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    emailNotificationSent: r.sent,
                                    emailError: r.sent ? undefined : 'Retry failed',
                                  }
                                : prev
                            );
                            Alert.alert('Email Sent', `Confirmation delivered to ${r.passengerEmail}`);
                          } catch (e) {
                            Alert.alert('Retry Failed', (e as Error).message);
                          } finally {
                            setResendingEmail(false);
                          }
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '800', color: '#92400E' }}>
                          {resendingEmail ? 'Retrying Email...' : 'Retry Confirmation Email'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <TouchableOpacity
                      style={[styles.broadcastBtn, { flex: 1, marginTop: 0 }]}
                      onPress={() => {
                        cameraScanLockRef.current = 0;
                        setBoardedResultCard(null);
                        setScanErrorBanner('');
                      }}
                    >
                      <Text style={styles.broadcastBtnText}>Scan Next Passenger</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={{ justifyContent: 'center', paddingHorizontal: 16, borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, backgroundColor: '#FFFFFF' }}
                      onPress={() => setScannerModalOpen(false)}
                    >
                      <Text style={{ fontWeight: '800', color: COLORS.navy }}>Done</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  style={[styles.qrScannerInput, { backgroundColor: '#FFFFFF', color: '#0F172A' }]}
                  placeholder="Manual fallback: paste Ticket ID (SG-TK-...)"
                  placeholderTextColor="#64748B"
                  value={qrInput}
                  onChangeText={setQrInput}
                  autoCapitalize="none"
                />
                <TouchableOpacity
                  style={[styles.qrVerifyBtn, { backgroundColor: COLORS.primary }]}
                  disabled={qrScanning || !qrInput.trim()}
                  onPress={async () => {
                    const targetTripId = selectedTripId || selectedBus?.scheduleId;
                    const locText =
                      tripManifest?.schedule.originTerminal ||
                      (selectedBus ? `${selectedBus.origin} Boarding Gate` : 'Boarding Gate');
                    setQrScanning(true);
                    setScanErrorBanner('');
                    setBoardedResultCard(null);
                    try {
                      const res = await safargoApi.verifyOperatorQr(qrInput.trim(), {
                        expectedScheduleId: targetTripId,
                        staffName: loggedInOperator.name,
                        checkInLocation: locText,
                        preview: false,
                      });
                      setLastScannedPass({
                        seat: res.seat,
                        ticketId: res.ticketId,
                        passengerName: res.passengerName,
                        pnr: res.pnr,
                        progress: `${res.boardedSeatsCount ?? 1}/${res.totalSeatsCount ?? 1}`,
                        emailNotice: res.emailNotificationSent
                          ? `Email sent to ${res.passengerEmail || 'passenger'}`
                          : 'Email delivery failed — tap Retry Email',
                      });
                      setBoardedResultCard(res);
                      setQrInput('');
                      if (selectedTripId) {
                        await loadTripManifest(selectedTripId);
                      }
                      await loadFleet();
                    } catch (err) {
                      setScanErrorBanner((err as Error).message);
                    } finally {
                      setQrScanning(false);
                    }
                  }}
                >
                  <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 12 }}>Check In</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        </View>
      )}

      {showRadarSection && (
      <>
      {/* Bus Selector Chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.busChips}
      >
        {visibleFleet.map((b) => {
          const active = selectedBus?.scheduleId === b.scheduleId;
          const isMine = bookedIds.has(b.scheduleId);
          return (
            <TouchableOpacity
              key={b.scheduleId}
              style={[styles.busChip, active && styles.busChipActive]}
              onPress={() => {
                if (broadcasting) {
                  Alert.alert(
                    'Stop Broadcast First',
                    'Stop active GPS broadcast before switching buses.'
                  );
                  return;
                }
                setSelectedId(b.scheduleId);
              }}
            >
              <Text style={[styles.chipTitle, active && { color: '#FFFFFF' }]}>
                {b.gpsSource === 'live_device'
                  ? '● LIVE • '
                  : isMine
                    ? '★ My Bus • '
                    : ''}
                {b.busNumber}
              </Text>
              <Text style={[styles.chipSub, active && { color: '#CCFBF1' }]}>
                {b.origin} → {b.destination}
              </Text>
            </TouchableOpacity>
          );
        })}
        {/* Early Trip Departure Reason Confirmation Modal */}
      <Modal
        visible={earlyModalTrip !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEarlyModalTrip(null)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: '#FFFFFF', borderRadius: 18, padding: 18, gap: 10 }}>
            <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A' }}>
              Early Trip Departure
            </Text>
            <Text style={{ fontSize: 13, color: '#475569', lineHeight: 19 }}>
              You are starting this trip before its scheduled departure time. Please provide a reason.
            </Text>
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: '#CBD5E1',
                borderRadius: 12,
                padding: 12,
                color: '#0F172A',
                backgroundColor: '#F8FAFC',
                minHeight: 74,
                textAlignVertical: 'top',
                fontSize: 13.5,
              }}
              multiline
              placeholder="Enter reason for early departure"
              placeholderTextColor="#64748B"
              value={earlyReasonText}
              onChangeText={setEarlyReasonText}
            />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 11, borderRadius: 12, borderWidth: 1, borderColor: '#CBD5E1', alignItems: 'center' }}
                onPress={() => setEarlyModalTrip(null)}
              >
                <Text style={{ color: '#334155', fontWeight: '700' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={!earlyReasonText.trim() || Boolean(lifecycleBusyId)}
                style={{
                  flex: 1.4,
                  paddingVertical: 11,
                  borderRadius: 12,
                  backgroundColor: !earlyReasonText.trim() ? '#94A3B8' : COLORS.primary,
                  alignItems: 'center',
                }}
                onPress={() => {
                  if (earlyModalTrip && earlyReasonText.trim()) {
                    executeStartLiveTrip(earlyModalTrip, earlyReasonText.trim());
                  }
                }}
              >
                <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>Confirm and Start Trip</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>

      {initialLoading && !selectedBus ? (
        <View style={styles.loaderBox}>
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.loaderText}>
            Loading your fleet &amp; active trips...
          </Text>
        </View>
      ) : fleetError && !selectedBus ? (
        <View style={styles.emptyFleetCard}>
          <Ionicons name="cloud-offline-outline" size={38} color={COLORS.danger} />
          <Text style={styles.emptyFleetTitle}>Service Temporarily Unavailable</Text>
          <Text style={styles.emptyFleetSub}>
            {fleetError || 'We are having trouble connecting right now. Please try again shortly.'}
          </Text>
          <TouchableOpacity style={styles.refreshFleetBtn} onPress={loadFleet}>
            <Ionicons name="refresh" size={16} color="#FFFFFF" />
            <Text style={styles.refreshFleetText}>Retry Connection</Text>
          </TouchableOpacity>
        </View>
      ) : !selectedBus ? (
        <View style={styles.emptyFleetCard}>
          <Ionicons name="bus-outline" size={40} color={COLORS.primary} />
          <Text style={styles.emptyFleetTitle}>
            {mode === 'operator'
              ? `No Trips Scheduled (${loggedInOperator?.name || 'Your Fleet'})`
              : 'No Trips Scheduled Right Now'}
          </Text>
          <Text style={styles.emptyFleetSub}>
            {mode === 'operator'
              ? 'Publish a route or departure trip from the SafarGo Web Operator Portal first. Your scheduled buses will appear right here for Live GPS tracking.'
              : 'Published trips and live coaches will appear here as soon as an operator schedules a departure.'}
          </Text>
          <TouchableOpacity style={styles.refreshFleetBtn} onPress={loadFleet}>
            <Ionicons name="refresh" size={16} color="#FFFFFF" />
            <Text style={styles.refreshFleetText}>
              {mode === 'operator' ? 'Refresh My Trips' : 'Refresh Live Radar'}
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          <LiveBusMap
            bus={selectedBus}
            customerLocation={mode === 'passenger' ? customerLocation : null}
            latencyMs={latencyMs}
            wsConnected={wsConnected}
            height={330}
          />

          {/* Map Legend */}
          <View style={styles.legendCard}>
            <Text style={styles.legendItem}>🚌 Bus ({selectedBus.busNumber})</Text>
            <Text style={styles.legendItem}>📍 Pickup Point</Text>
            {mode === 'passenger' && <Text style={styles.legendItem}>🔵 You</Text>}
            <Text style={styles.legendItem}>🏁 Drop</Text>
          </View>

          {/* Customer-to-Pickup Distance, Drive/Walk Time & Bus-to-Pickup Card */}
          {mode === 'passenger' && pickupMetrics && (
            <View style={styles.pickupCard}>
              <View style={styles.pickupHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pickupEyebrow}>BOARDING / PICKUP POINT</Text>
                  <Text style={styles.pickupTitle}>{pickupMetrics.pickupLabel}</Text>
                </View>
                {!customerLocation && (
                  <TouchableOpacity
                    style={styles.enableGpsBtn}
                    onPress={startCustomerGps}
                  >
                    <Ionicons name="locate" size={14} color="#FFFFFF" />
                    <Text style={styles.enableGpsText}>
                      {customerGpsDenied ? 'Retry GPS' : 'Use My GPS'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              {(pickupMetrics.catchStatus === 'gps_off' ||
                (customerLocation && pickupMetrics.catchStatus)) && (
                <View
                  style={[
                    styles.catchBanner,
                    {
                      backgroundColor:
                        pickupMetrics.catchStatus === 'gps_off'
                          ? '#F1F5F9'
                          : pickupMetrics.catchStatus === 'plenty'
                            ? '#DCFCE7'
                            : pickupMetrics.catchStatus === 'leave_now'
                              ? COLORS.amberLight
                              : COLORS.dangerLight,
                    },
                  ]}
                >
                  <Ionicons
                    name={
                      pickupMetrics.catchStatus === 'gps_off'
                        ? 'radio-outline'
                        : pickupMetrics.catchStatus === 'plenty'
                          ? 'checkmark-circle'
                          : 'alert-circle'
                    }
                    size={18}
                    color={
                      pickupMetrics.catchStatus === 'gps_off'
                        ? COLORS.textMuted
                        : pickupMetrics.catchStatus === 'plenty'
                          ? '#166534'
                          : pickupMetrics.catchStatus === 'leave_now'
                            ? '#92400E'
                            : COLORS.danger
                    }
                  />
                  <Text
                    style={[
                      styles.catchText,
                      {
                        color:
                          pickupMetrics.catchStatus === 'gps_off'
                            ? COLORS.text
                            : pickupMetrics.catchStatus === 'plenty'
                              ? '#166534'
                              : pickupMetrics.catchStatus === 'leave_now'
                                ? '#92400E'
                                : '#991B1B',
                      },
                    ]}
                  >
                    {pickupMetrics.catchStatus === 'gps_off'
                      ? 'Driver location not available yet — operator has not turned on live GPS / trip not started.'
                      : pickupMetrics.catchStatus === 'at_pickup'
                        ? 'Bus is at or near your pickup point! Head to the boarding bay now.'
                        : pickupMetrics.catchStatus === 'plenty' &&
                            pickupMetrics.busToPickupMins !== null
                          ? `On track! You can reach pickup ~${formatDuration(
                              Math.max(
                                0,
                                pickupMetrics.busToPickupMins - (pickupMetrics.userDriveMins ?? 0)
                              )
                            )} before the bus.`
                          : `Leave now! Your drive is ~${formatDuration(
                              pickupMetrics.userDriveMins ?? 0
                            )} and bus arrives at pickup in ~${formatDuration(
                              pickupMetrics.busToPickupMins ?? 0
                            )}.`}
                  </Text>
                </View>
              )}

              <View style={styles.pickupGrid}>
                <View style={styles.pickupBox}>
                  <Text style={styles.pickupBoxLabel}>YOUR DISTANCE TO PICKUP</Text>
                  <Text style={styles.pickupBoxVal}>
                    {pickupMetrics.userToPickupKm !== null
                      ? formatDistance(pickupMetrics.userToPickupKm)
                      : 'GPS Off'}
                  </Text>
                  <Text style={styles.pickupBoxSub}>
                    {pickupMetrics.userDriveMins !== null && pickupMetrics.userWalkMins !== null
                      ? `${formatDuration(pickupMetrics.userDriveMins)} drive • ${formatDuration(pickupMetrics.userWalkMins)} walk`
                      : 'Tap "Use My GPS" above'}
                  </Text>
                </View>

                <View style={styles.pickupBox}>
                  <Text style={styles.pickupBoxLabel}>BUS TO YOUR PICKUP</Text>
                  <Text
                    style={[
                      styles.pickupBoxVal,
                      !pickupMetrics.isLiveGps && { fontSize: 14, color: COLORS.textMuted },
                    ]}
                  >
                    {pickupMetrics.isLiveGps && pickupMetrics.busToPickupKm !== null
                      ? formatDistance(pickupMetrics.busToPickupKm)
                      : 'Location Unavailable'}
                  </Text>
                  <Text style={styles.pickupBoxSub}>
                    {!pickupMetrics.isLiveGps || pickupMetrics.busToPickupMins === null
                      ? 'Location unavailable until departure'
                      : pickupMetrics.busToPickupMins === 0
                        ? 'At pickup point now'
                        : `Arrives in ~${formatDuration(pickupMetrics.busToPickupMins)} (${formatTime(
                            pickupMetrics.busToPickupIso!
                          )})`}
                  </Text>
                </View>
              </View>
            </View>
          )}

          {/* Destination ETA, Start/End Schedule & Live Speed Card */}
          <View style={styles.etaCard}>
            <View style={styles.etaTop}>
              <View style={{ flex: 1 }}>
                <Text style={styles.etaLabel}>
                  {selectedBus.gpsSource === 'live_device'
                    ? 'LIVE BUS LOCATION • ESTIMATED REMAINING'
                    : 'TRIP SCHEDULED • LIVE LOCATION PENDING'}
                </Text>
                <Text style={styles.etaBig}>
                  {selectedBus.gpsSource === 'live_device' ? (
                    <>
                      {formatDuration(selectedBus.etaMinutes)}{' '}
                      <Text style={styles.etaClock}>
                        ({formatTime(selectedBus.etaIso)})
                      </Text>
                    </>
                  ) : (
                    <Text style={{ fontSize: 16, color: COLORS.textMuted }}>
                      Est. {formatDuration(selectedBus.durationMinutes ?? selectedBus.etaMinutes)} journey
                    </Text>
                  )}
                </Text>
              </View>
              <View
                style={[
                  styles.statusTag,
                  selectedBus.gpsSource !== 'live_device' && {
                    backgroundColor: COLORS.amberLight,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.statusTagText,
                    selectedBus.gpsSource !== 'live_device' && { color: '#92400E' },
                  ]}
                >
                  {selectedBus.gpsSource === 'live_device' ? 'REAL BUS GPS' : 'GPS OFF'}
                </Text>
              </View>
            </View>

            {/* Separate Columns: Bus to Pickup ETA vs Trip ETA */}
            <View style={styles.tripScheduleGrid}>
              <View style={styles.tripScheduleBox}>
                <Text style={styles.tripSchedLbl}>BUS TO PICKUP ETA</Text>
                <Text style={styles.etaColMain}>
                  {selectedBus.gpsSource === 'live_device' &&
                  pickupMetrics?.busToPickupMins !== null &&
                  pickupMetrics?.busToPickupMins !== undefined
                    ? pickupMetrics.busToPickupMins === 0
                      ? 'At Pickup'
                      : formatDuration(pickupMetrics.busToPickupMins)
                    : 'GPS Off'}
                </Text>
                <Text style={styles.tripSchedSub}>
                  {selectedBus.gpsSource === 'live_device' &&
                  pickupMetrics?.busToPickupKm !== null &&
                  pickupMetrics?.busToPickupKm !== undefined &&
                  pickupMetrics.busToPickupIso
                    ? `${formatDistance(pickupMetrics.busToPickupKm)} • ${formatDateTime(
                        pickupMetrics.busToPickupIso
                      )}`
                    : 'Driver GPS not active'}
                </Text>
              </View>

              <View style={styles.tripScheduleBox}>
                <Text style={styles.tripSchedLbl}>TRIP ETA (TO DROP)</Text>
                <Text style={styles.etaColMain}>
                  {selectedBus.gpsSource === 'live_device'
                    ? formatDuration(selectedBus.etaMinutes)
                    : formatDuration(selectedBus.durationMinutes ?? selectedBus.etaMinutes)}
                </Text>
                <Text style={styles.tripSchedSub}>
                  {selectedBus.gpsSource === 'live_device'
                    ? `${Math.max(
                        0,
                        selectedBus.totalDistanceKm - selectedBus.distanceCoveredKm
                      )} km left • ${formatDateTime(selectedBus.etaIso)}`
                    : `${selectedBus.totalDistanceKm} km total • Scheduled`}
                </Text>
              </View>
            </View>

            {/* Driver, Early Departure & Chronological Trip Times */}
            {(selectedBus.driverName || selectedBus.earlyDepartureReason) && (
              <View style={{ backgroundColor: '#F8FAFC', borderRadius: 12, padding: 10, marginTop: 10, borderWidth: 1, borderColor: '#E2E8F0', gap: 4 }}>
                {selectedBus.driverName && (
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#0F172A' }}>
                    Driver: {selectedBus.driverName}{selectedBus.driverPhone ? ` (${selectedBus.driverPhone})` : ''}
                  </Text>
                )}
                {selectedBus.earlyDeparture && (
                  <View style={{ gap: 2 }}>
                    <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#B45309' }}>
                      Departed {formatEarlyDuration(selectedBus.earlyDepartureMinutes, selectedBus.departureTime, selectedBus.actualStartedAt)}
                    </Text>
                    {selectedBus.earlyDepartureReason ? (
                      <Text style={{ fontSize: 11, color: '#78350F' }}>
                        Reason: {selectedBus.earlyDepartureReason}
                      </Text>
                    ) : null}
                  </View>
                )}
              </View>
            )}

            {/* Estimated Trip Start Date/Time & End Date/Time */}
            <View style={styles.tripScheduleGrid}>
              <View style={styles.tripScheduleBox}>
                <Text style={styles.tripSchedLbl}>
                  {selectedBus.actualStartedAt ? 'ACTUAL TRIP START' : 'EST. TRIP START'}
                </Text>
                <Text style={styles.tripSchedVal}>
                  {formatDateTime(selectedBus.actualStartedAt || selectedBus.departureTime)}
                </Text>
              </View>
              <View style={styles.tripScheduleBox}>
                <Text style={styles.tripSchedLbl}>
                  {selectedBus.gpsSource === 'live_device'
                    ? 'EST. TRIP END (LIVE ETA)'
                    : 'EST. TRIP END'}
                </Text>
                <Text style={styles.tripSchedVal}>
                  {formatDateTime(
                    selectedBus.gpsSource === 'live_device'
                      ? selectedBus.etaIso
                      : selectedBus.arrivalTime || selectedBus.etaIso
                  )}
                </Text>
              </View>
            </View>

            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width:
                      selectedBus.gpsSource === 'live_device'
                        ? `${selectedBus.progressPct}%`
                        : '0%',
                  },
                ]}
              />
            </View>

            <View style={styles.metricsRow}>
              <View style={styles.metricBox}>
                <Ionicons name="speedometer-outline" size={18} color={COLORS.primary} />
                <Text style={styles.metricVal}>
                  {selectedBus.gpsSource === 'live_device'
                    ? `${selectedBus.speedKmh} km/h`
                    : '-- km/h'}
                </Text>
                <Text style={styles.metricLbl}>
                  {selectedBus.gpsSource === 'live_device' ? 'Bus Speed' : 'Location Pending'}
                </Text>
              </View>
              <View style={styles.metricBox}>
                <Ionicons name="flag-outline" size={18} color={COLORS.primary} />
                <Text style={styles.metricVal} numberOfLines={1}>
                  {selectedBus.gpsSource === 'live_device'
                    ? selectedBus.nextStop.split('(')[0].trim()
                    : 'Scheduled'}
                </Text>
                <Text style={styles.metricLbl}>
                  {selectedBus.gpsSource === 'live_device'
                    ? `Nearest Stop (${formatDuration(selectedBus.nextStopEtaMinutes)})`
                    : 'Awaiting Departure'}
                </Text>
              </View>
              <View style={styles.metricBox}>
                <Ionicons name="navigate-outline" size={18} color={COLORS.primary} />
                <Text style={styles.metricVal}>
                  {selectedBus.gpsSource === 'live_device'
                    ? `${Math.round(selectedBus.totalMovedMeters ?? 0)} m`
                    : `${selectedBus.totalDistanceKm} km`}
                </Text>
                <Text style={styles.metricLbl}>
                  {selectedBus.gpsSource === 'live_device'
                    ? 'Distance Traveled'
                    : 'Planned Route'}
                </Text>
              </View>
            </View>
          </View>

          {/* Route Waypoints Timeline */}
          <View style={styles.timelineCard}>
            <Text style={styles.timelineTitle}>
              Route Stops • {selectedBus.operatorName}
            </Text>
            {selectedBus.waypoints.map((wp, idx) => {
              const passed = idx <= passedStopIndex;
              const isNext = idx === passedStopIndex + 1;
              return (
                <View key={idx} style={styles.stopRow}>
                  <View style={styles.railCol}>
                    <View
                      style={[
                        styles.stopDot,
                        passed && styles.stopDotPassed,
                        isNext && styles.stopDotNext,
                      ]}
                    />
                    {idx < selectedBus.waypoints.length - 1 && (
                      <View
                        style={[
                          styles.railLine,
                          passed && { backgroundColor: COLORS.accent },
                        ]}
                      />
                    )}
                  </View>
                  <View style={styles.stopInfo}>
                    <Text
                      style={[
                        styles.stopName,
                        isNext && { color: COLORS.primary, fontWeight: '800' },
                      ]}
                    >
                      {wp.label || `Stop ${idx + 1}`}
                    </Text>
                    <Text style={styles.stopCoords}>
                      {idx === 0
                        ? 'Pickup Terminal'
                        : idx === selectedBus.waypoints.length - 1
                          ? 'Final Drop Terminal'
                          : passed
                            ? 'Passed'
                            : 'Scheduled Stop'}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>

          {mode === 'passenger' && (
            <View style={styles.safetyActionsRow}>
              <TouchableOpacity
                style={styles.shareTripBtn}
                onPress={async () => {
                  try {
                    await Share.share({
                      message:
                        selectedBus.gpsSource === 'live_device'
                          ? [
                              `SafarGo Live Trip Update`,
                              `${selectedBus.operatorName} (${selectedBus.busNumber})`,
                              `Route: ${selectedBus.origin} -> ${selectedBus.destination}`,
                              `ETA: ${selectedBus.etaMinutes} min (${formatTime(selectedBus.etaIso)}) • Speed: ${selectedBus.speedKmh} km/h`,
                              `Live Location: https://maps.google.com/?q=${selectedBus.lat.toFixed(6)},${selectedBus.lng.toFixed(6)}`,
                            ].join('\n')
                          : [
                              `SafarGo Scheduled Trip`,
                              `${selectedBus.operatorName} (${selectedBus.busNumber})`,
                              `Route: ${selectedBus.origin} -> ${selectedBus.destination}`,
                              `Status: Driver GPS not active yet (trip not started).`,
                            ].join('\n'),
                    });
                  } catch {
                    // share cancelled
                  }
                }}
              >
                <Ionicons name="share-social-outline" size={18} color="#FFFFFF" />
                <Text style={styles.safetyBtnText}>Share Live Trip</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.sosBtn}
                onPress={() => {
                  Alert.alert(
                    'Safety & SOS Assistance',
                    `Bus ${selectedBus.busNumber} (${selectedBus.lat.toFixed(4)}, ${selectedBus.lng.toFixed(4)})`,
                    [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Call Emergency 112',
                        style: 'destructive',
                        onPress: () => Linking.openURL('tel:112').catch(() => {}),
                      },
                      {
                        text: 'Share SOS Location',
                        onPress: () =>
                          Share.share({
                            message: `URGENT SafarGo Trip SOS! Bus ${selectedBus.busNumber} (${selectedBus.operatorName}) is at https://maps.google.com/?q=${selectedBus.lat.toFixed(6)},${selectedBus.lng.toFixed(6)}`,
                          }).catch(() => {}),
                      },
                    ]
                  );
                }}
              >
                <Ionicons name="shield-checkmark-outline" size={18} color="#FFFFFF" />
                <Text style={styles.safetyBtnText}>SOS / Help</Text>
              </TouchableOpacity>
            </View>
          )}
        </>
      )}
      </>
      )}
      {/* Early Trip Departure Reason Confirmation Modal */}
      <Modal
        visible={earlyModalTrip !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEarlyModalTrip(null)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: '#FFFFFF', borderRadius: 18, padding: 18, gap: 10 }}>
            <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A' }}>
              Early Trip Departure
            </Text>
            <Text style={{ fontSize: 13, color: '#475569', lineHeight: 19 }}>
              You are starting this trip before its scheduled departure time. Please provide a reason.
            </Text>
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: '#CBD5E1',
                borderRadius: 12,
                padding: 12,
                color: '#0F172A',
                backgroundColor: '#F8FAFC',
                minHeight: 74,
                textAlignVertical: 'top',
                fontSize: 13.5,
              }}
              multiline
              placeholder="Enter reason for early departure"
              placeholderTextColor="#64748B"
              value={earlyReasonText}
              onChangeText={setEarlyReasonText}
            />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 11, borderRadius: 12, borderWidth: 1, borderColor: '#CBD5E1', alignItems: 'center' }}
                onPress={() => setEarlyModalTrip(null)}
              >
                <Text style={{ color: '#334155', fontWeight: '700' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={!earlyReasonText.trim() || Boolean(lifecycleBusyId)}
                style={{
                  flex: 1.4,
                  paddingVertical: 11,
                  borderRadius: 12,
                  backgroundColor: !earlyReasonText.trim() ? '#94A3B8' : COLORS.primary,
                  alignItems: 'center',
                }}
                onPress={() => {
                  if (earlyModalTrip && earlyReasonText.trim()) {
                    executeStartLiveTrip(earlyModalTrip, earlyReasonText.trim());
                  }
                }}
              >
                <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>Confirm and Start Trip</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  body: { padding: 16, paddingBottom: 32, gap: 12 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  sub: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  wsBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.card,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  wsDot: { width: 8, height: 8, borderRadius: 4 },
  wsText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  busChips: { flexDirection: 'row', marginVertical: 2 },
  busChip: {
    backgroundColor: COLORS.card,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
  },
  busChipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipTitle: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  chipSub: { fontSize: 11, color: COLORS.textMuted, marginTop: 2 },
  operatorCard: {
    backgroundColor: COLORS.card,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    gap: 10,
    ...SHADOW,
  },
  opHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  opTitle: { fontSize: 15, fontWeight: '800', color: COLORS.text },
  opSub: { fontSize: 12, color: COLORS.textMuted, marginTop: 3 },
  liveFixBox: {
    backgroundColor: '#F0FDFA',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#99F6E4',
  },
  fixLine: { fontSize: 12.5, fontWeight: '800', color: COLORS.primaryDark },
  fixMeta: { fontSize: 11.5, color: COLORS.textMuted, marginTop: 3 },
  broadcastBtn: {
    borderRadius: 14,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  broadcastBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  loaderBox: { padding: 40, alignItems: 'center' },
  loaderText: { marginTop: 10, color: COLORS.textMuted, fontWeight: '600' },
  emptyFleetCard: {
    backgroundColor: COLORS.card,
    borderRadius: 18,
    padding: 24,
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW,
  },
  emptyFleetTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.text,
    textAlign: 'center',
  },
  emptyFleetSub: {
    fontSize: 13,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 19,
  },
  refreshFleetBtn: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: COLORS.primary,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 12,
  },
  refreshFleetText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' },
  tripScheduleGrid: {
    flexDirection: 'row',
    gap: 8,
    marginVertical: 4,
  },
  tripScheduleBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  tripSchedLbl: {
    fontSize: 9.5,
    fontWeight: '800',
    color: COLORS.primaryDark,
    letterSpacing: 0.4,
  },
  tripSchedVal: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.text,
    marginTop: 3,
    lineHeight: 16,
  },
  etaColMain: {
    fontSize: 15.5,
    fontWeight: '800',
    color: COLORS.navy,
    marginTop: 3,
  },
  tripSchedSub: {
    fontSize: 10.5,
    color: COLORS.textMuted,
    marginTop: 3,
    lineHeight: 14,
  },
  legendCard: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    backgroundColor: COLORS.card,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  legendItem: { fontSize: 11, fontWeight: '700', color: COLORS.text },
  pickupCard: {
    backgroundColor: COLORS.card,
    borderRadius: 18,
    padding: 16,
    gap: 12,
    borderWidth: 1.5,
    borderColor: '#BFDBFE',
    ...SHADOW,
  },
  pickupHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  pickupEyebrow: { fontSize: 10.5, fontWeight: '800', color: '#2563EB' },
  pickupTitle: { fontSize: 15, fontWeight: '800', color: COLORS.text, marginTop: 2 },
  enableGpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#2563EB',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  enableGpsText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '700' },
  catchBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 12,
  },
  catchText: { flex: 1, fontSize: 12.5, fontWeight: '700', lineHeight: 17 },
  pickupGrid: { flexDirection: 'row', gap: 10 },
  pickupBox: {
    flex: 1,
    backgroundColor: COLORS.bg,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  pickupBoxLabel: { fontSize: 10, fontWeight: '800', color: COLORS.textMuted },
  pickupBoxVal: { fontSize: 20, fontWeight: '800', color: COLORS.text, marginTop: 4 },
  pickupBoxSub: { fontSize: 11, color: COLORS.primaryDark, fontWeight: '600', marginTop: 3 },
  etaCard: {
    backgroundColor: COLORS.card,
    borderRadius: 18,
    padding: 16,
    ...SHADOW,
  },
  etaTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  etaLabel: { fontSize: 11, fontWeight: '700', color: COLORS.textMuted },
  etaBig: { fontSize: 24, fontWeight: '800', color: COLORS.text, marginTop: 2 },
  etaClock: { fontSize: 15, fontWeight: '600', color: COLORS.primary },
  statusTag: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  statusTagText: { fontSize: 11, fontWeight: '800', color: '#166534' },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.bg,
    marginVertical: 14,
    overflow: 'hidden',
  },
  progressFill: { height: 8, backgroundColor: COLORS.accent, borderRadius: 4 },
  metricsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  metricBox: {
    flex: 1,
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    padding: 10,
    alignItems: 'center',
  },
  metricVal: { fontSize: 13, fontWeight: '800', color: COLORS.text, marginTop: 4 },
  metricLbl: {
    fontSize: 10.5,
    color: COLORS.textMuted,
    marginTop: 2,
    textAlign: 'center',
  },
  timelineCard: {
    backgroundColor: COLORS.card,
    borderRadius: 18,
    padding: 16,
    ...SHADOW,
  },
  timelineTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.text,
    marginBottom: 14,
  },
  stopRow: { flexDirection: 'row', minHeight: 46 },
  railCol: { width: 22, alignItems: 'center' },
  stopDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: COLORS.border,
    marginTop: 3,
  },
  stopDotPassed: { backgroundColor: COLORS.accent },
  stopDotNext: {
    backgroundColor: COLORS.primary,
    borderWidth: 3,
    borderColor: COLORS.primaryLight,
    width: 14,
    height: 14,
    borderRadius: 7,
  },
  railLine: {
    width: 2.5,
    flex: 1,
    backgroundColor: COLORS.border,
    marginVertical: 2,
  },
  stopInfo: { flex: 1, paddingLeft: 8, paddingBottom: 12 },
  stopName: { fontSize: 13.5, fontWeight: '700', color: COLORS.text },
  stopCoords: { fontSize: 11.5, color: COLORS.textMuted, marginTop: 2 },
  safetyActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  shareTripBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.primary,
    borderRadius: 14,
    paddingVertical: 13,
  },
  sosBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.danger,
    borderRadius: 14,
    paddingVertical: 13,
  },
  safetyBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },
  qrScannerBox: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  qrScannerInput: {
    flex: 1,
    backgroundColor: COLORS.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12,
    color: COLORS.text,
  },
  qrVerifyBtn: {
    backgroundColor: COLORS.navy,
    borderRadius: 10,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
