import {
  ArrowDown,
  ArrowUp,
  Bus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Layers,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import {
  type AreaSuggestion,
  type BusSeatCell,
  type RegisteredBus,
  type RouteStop,
  type SmartLocationItem,
  webApi,
} from '../api';
import { RouteMapPreview } from './RouteMapPreview';

interface Props {
  operator: any;
  buses: RegisteredBus[];
  routes: any[];
  commissionRatePct: number;
  currency: string;
  editingSchedule?: any | null;
  preselectedRouteId?: string | null;
  preselectedBusId?: string | null;
  onClose: () => void;
  onOpenBusDesigner: () => void;
  onSaved: () => Promise<void>;
  onNotice: (msg: string) => void;
}

const WEEKDAY_LABELS = [
  { d: 0, label: 'Sun' },
  { d: 1, label: 'Mon' },
  { d: 2, label: 'Tue' },
  { d: 3, label: 'Wed' },
  { d: 4, label: 'Thu' },
  { d: 5, label: 'Fri' },
  { d: 6, label: 'Sat' },
];

const STEPS = [
  { n: 1, label: '1. Select Bus' },
  { n: 2, label: '2. Route' },
  { n: 3, label: '3. Boarding & Stops' },
  { n: 4, label: '4. Distance & ETA' },
  { n: 5, label: '5. Departure Time' },
  { n: 6, label: '6. Recurrence' },
  { n: 7, label: '7. Bus Seat Layout' },
  { n: 8, label: '8. Seat Pricing' },
  { n: 9, label: '9. Commission & Earnings' },
  { n: 10, label: '10. Preview' },
  { n: 11, label: '11. Publish / Draft' },
];

const BOOKABLE_TYPES = new Set([
  'seat',
  'sleeper_single',
  'sleeper_double',
  'semi_sleeper',
]);

export const TripWizardModal: React.FC<Props> = ({
  operator,
  buses,
  routes,
  commissionRatePct,
  currency,
  editingSchedule,
  preselectedRouteId,
  preselectedBusId,
  onClose,
  onOpenBusDesigner,
  onSaved,
  onNotice,
}) => {
  const isEdit = Boolean(editingSchedule);
  const [step, setStep] = useState<number>(isEdit ? 1 : 1);
  const [submitting, setSubmitting] = useState(false);

  // Step 1: Bus
  const [selectedBusId, setSelectedBusId] = useState<string>(
    editingSchedule?.busId || preselectedBusId || buses[0]?.id || ''
  );
  const [busSearch, setBusSearch] = useState('');

  // Step 2: Route
  const [routeMode, setRouteMode] = useState<'existing' | 'new'>(
    !isEdit && (preselectedRouteId || routes.length > 0) ? 'existing' : 'new'
  );
  const [selectedRouteId, setSelectedRouteId] = useState<string>(
    editingSchedule?.routeId || preselectedRouteId || routes[0]?.id || ''
  );
  const [origin, setOrigin] = useState(editingSchedule?.origin || 'Hyderabad - Gachibowli');
  const [destination, setDestination] = useState(
    editingSchedule?.destination || 'Bengaluru - Majestic'
  );
  const [originMatches, setOriginMatches] = useState<AreaSuggestion[]>([]);
  const [destMatches, setDestMatches] = useState<AreaSuggestion[]>([]);
  const [showOrigDrop, setShowOrigDrop] = useState(false);
  const [showDestDrop, setShowDestDrop] = useState(false);
  const [coords, setCoords] = useState<{
    originLat?: number;
    originLng?: number;
    destLat?: number;
    destLng?: number;
  }>({});

  // Step 3: Boarding, Dropping & Intermediate Stops
  const [originTerminal, setOriginTerminal] = useState(
    editingSchedule?.originTerminal || 'Gachibowli ORR Circle'
  );
  const [destinationTerminal, setDestinationTerminal] = useState(
    editingSchedule?.destinationTerminal || 'Kempegowda Bus Station (Majestic)'
  );
  const [boardingPoints, setBoardingPoints] = useState<string[]>(
    editingSchedule?.boardingPoints?.length
      ? editingSchedule.boardingPoints
      : [editingSchedule?.originTerminal || 'Gachibowli ORR Circle']
  );
  const [droppingPoints, setDroppingPoints] = useState<string[]>(
    editingSchedule?.droppingPoints?.length
      ? editingSchedule.droppingPoints
      : [editingSchedule?.destinationTerminal || 'Kempegowda Bus Station (Majestic)']
  );
  const [newBoarding, setNewBoarding] = useState('');
  const [newDropping, setNewDropping] = useState('');
  const [stops, setStops] = useState<RouteStop[]>(editingSchedule?.stops ?? []);
  const [stopDraft, setStopDraft] = useState({
    city: '',
    terminal: '',
    mins: '120',
    arrivalTime: '',
    departureTime: '',
    canBoard: true,
    canDrop: true,
    lat: '',
    lng: '',
  });
  const [corridorSugg, setCorridorSugg] = useState<{
    originCity: string;
    destinationCity: string;
    suggestedPickups: SmartLocationItem[];
    suggestedIntermediateStops: SmartLocationItem[];
    suggestedDroppings: SmartLocationItem[];
  }>({
    originCity: '',
    destinationCity: '',
    suggestedPickups: [],
    suggestedIntermediateStops: [],
    suggestedDroppings: [],
  });
  const [mapPickMode, setMapPickMode] = useState(false);

  useEffect(() => {
    let active = true;
    webApi
      .getCorridorSuggestions(origin, destination)
      .then((res) => {
        if (active) setCorridorSugg(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [origin, destination]);

  // Step 4: Distance & Duration & Reference Fare
  const [distanceKm, setDistanceKm] = useState('575');
  const [durationMinutes, setDurationMinutes] = useState(
    String(editingSchedule?.durationMinutes ?? 495)
  );
  const [suggestedFare, setSuggestedFare] = useState(
    String(editingSchedule?.price ?? 1040)
  );
  const [baseFare, setBaseFare] = useState(String(editingSchedule?.price ?? 1040));

  // Step 5 & 6: Departure & Recurrence (preserve local wall-clock for datetime-local input)
  const toLocalDateTimeInput = (dt: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(
      dt.getHours()
    )}:${pad(dt.getMinutes())}`;
  };
  const [departureLocal, setDepartureLocal] = useState(
    editingSchedule?.departureTime
      ? toLocalDateTimeInput(new Date(editingSchedule.departureTime))
      : toLocalDateTimeInput(new Date(Date.now() + 2 * 3_600_000))
  );
  const [repeatMode, setRepeatMode] = useState<'single' | 'daily' | 'weekdays'>('single');
  const [repeatDays, setRepeatDays] = useState('7');
  const [weekdays, setWeekdays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);

  // Step 7 & 8: Seat Layout & Individual Seat Pricing
  const [deckView, setDeckView] = useState<'lower' | 'upper'>('lower');
  const [seatPricing, setSeatPricing] = useState<Record<string, number>>(
    editingSchedule?.seatPricing ?? {}
  );
  const [selectedSeats, setSelectedSeats] = useState<string[]>([]);
  const [seatPriceInput, setSeatPriceInput] = useState('');
  const [weekendPct, setWeekendPct] = useState<number>(
    editingSchedule?.weekendSurchargePct ?? 0
  );

  const selectedBus = useMemo(
    () => buses.find((b) => b.id === selectedBusId) || buses[0] || null,
    [buses, selectedBusId]
  );

  const selectedRoute = useMemo(
    () => routes.find((r) => r.id === selectedRouteId) || null,
    [routes, selectedRouteId]
  );

  // Sync route selection -> form
  useEffect(() => {
    if (isEdit || routeMode !== 'existing' || !selectedRoute) return;
    setOrigin(selectedRoute.origin);
    setDestination(selectedRoute.destination);
    setOriginTerminal(selectedRoute.originTerminal);
    setDestinationTerminal(selectedRoute.destinationTerminal);
    setDistanceKm(String(selectedRoute.distanceKm));
    setDurationMinutes(String(selectedRoute.estimatedMinutes));
    setSuggestedFare(String(selectedRoute.basePrice));
    setBaseFare(String(selectedRoute.basePrice));
    if (selectedRoute.stops?.length) setStops(selectedRoute.stops);
    if (selectedRoute.boardingPoints?.length) setBoardingPoints(selectedRoute.boardingPoints);
    else setBoardingPoints([selectedRoute.originTerminal]);
    if (selectedRoute.droppingPoints?.length) setDroppingPoints(selectedRoute.droppingPoints);
    else setDroppingPoints([selectedRoute.destinationTerminal]);
  }, [isEdit, routeMode, selectedRoute]);

  // Compute seats from selectedBus or editingSchedule
  const activeSeats: BusSeatCell[] = useMemo(() => {
    const raw: BusSeatCell[] =
      selectedBus?.seats ?? editingSchedule?.customSeats ?? [];
    if (raw.length > 0) return raw.filter((c) => BOOKABLE_TYPES.has(c.cellType) && c.seatNumber);
    const fallback: BusSeatCell[] = [];
    const letters = ['A', 'B', 'C', 'D'];
    for (let r = 1; r <= 9; r++) {
      for (let ci = 0; ci < 4; ci++) {
        fallback.push({
          id: `fb-${r}-${ci}`,
          deck: 'lower',
          row: r,
          col: ci < 2 ? ci : ci + 1,
          cellType: 'seat',
          seatNumber: `${r}${letters[ci]}`,
          seatType: ci === 0 || ci === 3 ? 'window' : 'aisle',
          defaultMultiplier: r <= 2 ? 1.1 : 1,
        });
      }
    }
    return fallback;
  }, [selectedBus, editingSchedule]);

  // Initialize seat pricing map whenever baseFare or bus changes (only fill unedited seats if not edit)
  useEffect(() => {
    if (isEdit && Object.keys(seatPricing).length > 0) return;
    const base = Math.max(1, Math.round(Number(baseFare) || 150));
    const next: Record<string, number> = {};
    activeSeats.forEach((cell) => {
      const sn = cell.seatNumber!;
      next[sn] =
        seatPricing[sn] ??
        cell.defaultPrice ??
        Math.round(base * (cell.defaultMultiplier ?? (cell.row <= 2 ? 1.1 : 1)));
    });
    setSeatPricing(next);
  }, [selectedBusId, activeSeats.length]);

  const runEstimate = async (orig: string, dest: string, cOverride?: typeof coords) => {
    if (!orig.trim() || !dest.trim() || orig.toLowerCase() === dest.toLowerCase()) return;
    try {
      const res = await webApi.estimateRoute({
        origin: orig,
        destination: dest,
        ...(cOverride ?? coords),
      });
      const e = res.estimate;
      setOriginTerminal(e.originTerminal);
      setDestinationTerminal(e.destinationTerminal);
      setDistanceKm(String(e.distanceKm));
      setDurationMinutes(String(e.estimatedMinutes));
      setSuggestedFare(String(e.suggestedPrice));
      setBaseFare(String(e.suggestedPrice));
    } catch {
      // ignore
    }
  };

  const handleCitySearch = async (q: string, side: 'origin' | 'dest') => {
    if (side === 'origin') {
      setOrigin(q);
      setShowOrigDrop(true);
    } else {
      setDestination(q);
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

  const pickArea = (item: AreaSuggestion, side: 'origin' | 'dest') => {
    const nc =
      side === 'origin'
        ? { ...coords, originLat: item.lat, originLng: item.lng }
        : { ...coords, destLat: item.lat, destLng: item.lng };
    setCoords(nc);
    if (side === 'origin') {
      setOrigin(item.name);
      setOriginTerminal(item.defaultTerminal);
      setBoardingPoints([item.defaultTerminal]);
      setShowOrigDrop(false);
      runEstimate(item.name, destination, nc);
    } else {
      setDestination(item.name);
      setDestinationTerminal(item.defaultTerminal);
      setDroppingPoints([item.defaultTerminal]);
      setShowDestDrop(false);
      runEstimate(origin, item.name, nc);
    }
  };

  const hasUpperDeck = useMemo(
    () => activeSeats.some((c) => c.deck === 'upper'),
    [activeSeats]
  );

  const deckSeats = useMemo(
    () => activeSeats.filter((c) => c.deck === deckView),
    [activeSeats, deckView]
  );

  const priceStats = useMemo(() => {
    const prices = activeSeats.map(
      (c) => seatPricing[c.seatNumber!] ?? (Number(baseFare) || 150)
    );
    const grossFullLoad = prices.reduce((a, b) => a + b, 0);
    const commissionAmt = Math.round((grossFullLoad * commissionRatePct) / 100);
    const netFullLoad = grossFullLoad - commissionAmt;
    return {
      min: prices.length ? Math.min(...prices) : 0,
      max: prices.length ? Math.max(...prices) : 0,
      grossFullLoad,
      commissionAmt,
      netFullLoad,
    };
  }, [activeSeats, seatPricing, baseFare, commissionRatePct]);

  const handleSubmit = async (tripStatus: 'published' | 'draft') => {
    setSubmitting(true);
    try {
      const depIso = new Date(departureLocal).toISOString();
      const baseNum = Math.max(1, Number(baseFare) || 100);

      if (isEdit && editingSchedule) {
        await webApi.updateSchedule(editingSchedule.id, {
          busId: selectedBus?.id,
          origin,
          originTerminal,
          destination,
          destinationTerminal,
          boardingPoints,
          droppingPoints,
          stops,
          departureTime: depIso,
          durationMinutes: Number(durationMinutes) || 180,
          price: baseNum,
          tripStatus,
          seatPricing,
          weekendSurchargePct: weekendPct,
        });
        onNotice(
          `Updated trip ${selectedBus?.registrationNumber || editingSchedule.busNumber} (${tripStatus}).`
        );
      } else {
        let routeIdToUse = routeMode === 'existing' ? selectedRoute?.id : undefined;
        if (routeMode === 'new') {
          const rRes = await webApi.addRoute({
            origin,
            originTerminal,
            destination,
            destinationTerminal,
            ...coords,
            distanceKm: Number(distanceKm),
            estimatedMinutes: Number(durationMinutes),
            basePrice: baseNum,
            stops,
            boardingPoints,
            droppingPoints,
            busId: selectedBus?.id,
            status: tripStatus,
            autoPublishSchedule: false,
          });
          routeIdToUse = rRes.route.id;
        }

        const totalDays =
          repeatMode === 'single' ? 1 : Math.min(30, Math.max(1, Number(repeatDays) || 7));
        const res = await webApi.addSchedule({
          busId: selectedBus?.id,
          routeId: routeIdToUse,
          busNumber:
            selectedBus?.registrationNumber || `${operator.code}-101`,
          busClass: selectedBus?.category || 'Executive Coach',
          origin,
          originTerminal,
          destination,
          destinationTerminal,
          boardingPoints,
          droppingPoints,
          stops,
          departureTime: depIso,
          durationMinutes: Number(durationMinutes) || 180,
          price: baseNum,
          tripStatus,
          seatPricing,
          weekendSurchargePct: weekendPct,
          repeatDays: totalDays,
          weekdays: repeatMode === 'weekdays' ? weekdays : undefined,
        });
        onNotice(
          tripStatus === 'draft'
            ? `Saved ${res.schedulesCreated ?? 1} draft trip(s) for ${origin} → ${destination}.`
            : `Published ${res.schedulesCreated ?? 1} live trip(s) on ${origin} → ${destination} to Passenger App!`
        );
      }

      await onSaved();
      onClose();
    } catch (err) {
      onNotice((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const mapPreviewPoints = useMemo(() => {
    const pts: {
      lat: number;
      lng: number;
      label: string;
      role: 'origin' | 'stop' | 'destination';
    }[] = [];
    if (coords.originLat && coords.originLng) {
      pts.push({
        lat: coords.originLat,
        lng: coords.originLng,
        label: origin,
        role: 'origin',
      });
    } else if (selectedRoute?.originLat && selectedRoute?.originLng) {
      pts.push({
        lat: selectedRoute.originLat,
        lng: selectedRoute.originLng,
        label: origin,
        role: 'origin',
      });
    }
    if (coords.destLat && coords.destLng) {
      pts.push({
        lat: coords.destLat,
        lng: coords.destLng,
        label: destination,
        role: 'destination',
      });
    } else if (selectedRoute?.destLat && selectedRoute?.destLng) {
      pts.push({
        lat: selectedRoute.destLat,
        lng: selectedRoute.destLng,
        label: destination,
        role: 'destination',
      });
    }
    return pts;
  }, [coords, selectedRoute, origin, destination]);

  return (
    <div className="modal-backdrop">
      <div className="modal-wide card">
        <div className="toolbar-line">
          <div>
            <h3>
              {isEdit
                ? `Edit Trip • ${editingSchedule.busNumber}`
                : 'Guided Trip Planner (Bus + Route + Individual Seat Pricing)'}
            </h3>
            <p className="muted">
              {STEPS.find((s) => s.n === step)?.label} • {origin} → {destination}
            </p>
          </div>
          <button type="button" className="btn-outline" onClick={onClose}>
            <X size={15} /> Close
          </button>
        </div>

        {/* 11-Step Progress Rail */}
        <div className="wizard-steps-rail">
          {STEPS.map((s) => (
            <button
              type="button"
              key={s.n}
              className={`wizard-step-pill ${step === s.n ? 'active' : step > s.n ? 'done' : ''}`}
              onClick={() => setStep(s.n)}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="wizard-body">
          {/* STEP 1: SELECT REGISTERED BUS */}
          {step === 1 && (
            <div className="dash-stack">
              <div className="toolbar-line">
                <input
                  placeholder="Filter registered buses by name or plate number..."
                  value={busSearch}
                  onChange={(e) => setBusSearch(e.target.value)}
                  style={{ maxWidth: 360 }}
                />
                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => {
                    onClose();
                    onOpenBusDesigner();
                  }}
                >
                  <Plus size={14} /> Add New Bus
                </button>
              </div>
              {buses.length === 0 ? (
                <div className="empty-box">
                  <Bus size={24} color="#64748B" />
                  <div>
                    <strong>No registered buses in your fleet yet</strong>
                    <p className="muted">
                      Click "Add New Bus" to register your first bus and design its seat layout. You can also continue with a default 36-seat Executive Coach.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="bus-registry-grid">
                  {buses
                    .filter(
                      (b) =>
                        !busSearch.trim() ||
                        `${b.busName} ${b.registrationNumber} ${b.category}`
                          .toLowerCase()
                          .includes(busSearch.toLowerCase())
                    )
                    .map((b) => (
                      <button
                        type="button"
                        key={b.id}
                        className={`bus-reg-card ${selectedBusId === b.id ? 'active' : ''}`}
                        onClick={() => setSelectedBusId(b.id)}
                        style={{ textAlign: 'left', cursor: 'pointer' }}
                      >
                        <div className="toolbar-line">
                          <strong>{b.busName}</strong>
                          <span className="pill green">{b.totalSeats} seats</span>
                        </div>
                        <div className="muted">
                          {b.registrationNumber} • {b.category} • {b.acType} {b.coachType}
                        </div>
                        <div className="muted" style={{ marginTop: 4 }}>
                          Layout: {b.layoutPreset}
                          {b.hasUpperDeck ? ' • Lower + Upper Deck' : ''}
                        </div>
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}

          {/* STEP 2: ROUTE SELECTION OR WORLDWIDE AUTOCOMPLETE */}
          {step === 2 && (
            <div className="dash-stack">
              {routes.length > 0 && !isEdit && (
                <div className="chip-row">
                  <button
                    type="button"
                    className={`chip ${routeMode === 'existing' ? 'active' : ''}`}
                    onClick={() => setRouteMode('existing')}
                  >
                    Use Existing Saved Route ({routes.length})
                  </button>
                  <button
                    type="button"
                    className={`chip ${routeMode === 'new' ? 'active' : ''}`}
                    onClick={() => setRouteMode('new')}
                  >
                    Create New Route (Worldwide Autocomplete)
                  </button>
                </div>
              )}

              {routeMode === 'existing' && routes.length > 0 && !isEdit ? (
                <div className="bus-registry-grid">
                  {routes.map((r) => (
                    <button
                      type="button"
                      key={r.id}
                      className={`bus-reg-card ${selectedRouteId === r.id ? 'active' : ''}`}
                      onClick={() => setSelectedRouteId(r.id)}
                      style={{ textAlign: 'left', cursor: 'pointer' }}
                    >
                      <strong>
                        {r.origin} → {r.destination}
                      </strong>
                      <div className="muted">
                        {r.distanceKm} km • {r.estimatedMinutes} min • Ref {currency}{' '}
                        {r.basePrice}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="row-2">
                  <div className="auto-wrap">
                    <label className="mini-label">Origin / Pickup Location</label>
                    <input
                      value={origin}
                      onFocus={() => handleCitySearch(origin, 'origin')}
                      onChange={(e) => handleCitySearch(e.target.value, 'origin')}
                    />
                    {showOrigDrop && originMatches.length > 0 && (
                      <div className="auto-drop">
                        {originMatches.map((c, i) => (
                          <button
                            type="button"
                            key={`${c.name}-${i}`}
                            className="auto-item"
                            onClick={() => pickArea(c, 'origin')}
                          >
                            <strong>{c.name}</strong> ({c.country}) — {c.defaultTerminal}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="auto-wrap">
                    <label className="mini-label">Destination / Drop Location</label>
                    <input
                      value={destination}
                      onFocus={() => handleCitySearch(destination, 'dest')}
                      onChange={(e) => handleCitySearch(e.target.value, 'dest')}
                    />
                    {showDestDrop && destMatches.length > 0 && (
                      <div className="auto-drop">
                        {destMatches.map((c, i) => (
                          <button
                            type="button"
                            key={`${c.name}-${i}`}
                            className="auto-item"
                            onClick={() => pickArea(c, 'dest')}
                          >
                            <strong>{c.name}</strong> ({c.country}) — {c.defaultTerminal}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {mapPreviewPoints.length > 0 && (
                <RouteMapPreview points={mapPreviewPoints} height={200} />
              )}
            </div>
          )}

          {/* STEP 3: BOARDING, DROPPING & MULTIPLE INTERMEDIATE STOPS */}
          {step === 3 && (
            <div className="two-col">
              <div className="stat-box">
                <span className="stat-label">
                  Boarding &amp; Dropping Points ({corridorSugg.originCity || origin} →{' '}
                  {corridorSugg.destinationCity || destination})
                </span>
                <label className="mini-label" style={{ marginTop: 8 }}>
                  Main Pickup Terminal
                </label>
                <input
                  value={originTerminal}
                  onChange={(e) => setOriginTerminal(e.target.value)}
                />
                {corridorSugg.suggestedPickups.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <div className="mini-label" style={{ color: '#0F766E' }}>
                      Suggested Popular Pickups ({corridorSugg.originCity}) — Click to Add/Remove:
                    </div>
                    <div className="chip-row" style={{ marginTop: 4 }}>
                      {corridorSugg.suggestedPickups.map((loc) => {
                        const included = boardingPoints.some(
                          (b) => b.toLowerCase() === loc.name.toLowerCase()
                        );
                        return (
                          <button
                            key={loc.id}
                            type="button"
                            className={`chip ${included ? 'active' : ''}`}
                            title={`${loc.address} • ${loc.landmark}`}
                            style={{ fontSize: 11.5 }}
                            onClick={() =>
                              setBoardingPoints((prev) =>
                                included
                                  ? prev.filter((x) => x.toLowerCase() !== loc.name.toLowerCase())
                                  : [...prev, loc.name]
                              )
                            }
                          >
                            {included ? '✓ ' : '+ '}
                            {loc.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="chip-row" style={{ marginTop: 8 }}>
                  {boardingPoints.map((bp, i) => (
                    <span key={i} className="pill">
                      {bp}{' '}
                      <button
                        type="button"
                        className="inline-x"
                        onClick={() =>
                          setBoardingPoints((prev) => prev.filter((_, idx) => idx !== i))
                        }
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <div className="inline-edit" style={{ marginTop: 6 }}>
                  <input
                    placeholder="Add custom boarding point..."
                    value={newBoarding}
                    onChange={(e) => setNewBoarding(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (newBoarding.trim()) {
                        setBoardingPoints((p) => [...p, newBoarding.trim()]);
                        setNewBoarding('');
                      }
                    }}
                  >
                    + Add
                  </button>
                </div>

                <label className="mini-label" style={{ marginTop: 14 }}>
                  Main Drop Terminal
                </label>
                <input
                  value={destinationTerminal}
                  onChange={(e) => setDestinationTerminal(e.target.value)}
                />
                {corridorSugg.suggestedDroppings.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <div className="mini-label" style={{ color: '#0F766E' }}>
                      Suggested Dropping Points ({corridorSugg.destinationCity}) — Click to Add/Remove:
                    </div>
                    <div className="chip-row" style={{ marginTop: 4 }}>
                      {corridorSugg.suggestedDroppings.map((loc) => {
                        const included = droppingPoints.some(
                          (d) => d.toLowerCase() === loc.name.toLowerCase()
                        );
                        return (
                          <button
                            key={loc.id}
                            type="button"
                            className={`chip ${included ? 'active' : ''}`}
                            title={`${loc.address} • ${loc.landmark}`}
                            style={{ fontSize: 11.5 }}
                            onClick={() =>
                              setDroppingPoints((prev) =>
                                included
                                  ? prev.filter((x) => x.toLowerCase() !== loc.name.toLowerCase())
                                  : [...prev, loc.name]
                              )
                            }
                          >
                            {included ? '✓ ' : '+ '}
                            {loc.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="chip-row" style={{ marginTop: 8 }}>
                  {droppingPoints.map((dp, i) => (
                    <span key={i} className="pill">
                      {dp}{' '}
                      <button
                        type="button"
                        className="inline-x"
                        onClick={() =>
                          setDroppingPoints((prev) => prev.filter((_, idx) => idx !== i))
                        }
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <div className="inline-edit" style={{ marginTop: 6 }}>
                  <input
                    placeholder="Add custom drop point..."
                    value={newDropping}
                    onChange={(e) => setNewDropping(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (newDropping.trim()) {
                        setDroppingPoints((p) => [...p, newDropping.trim()]);
                        setNewDropping('');
                      }
                    }}
                  >
                    + Add
                  </button>
                </div>
              </div>

              <div className="stat-box">
                <div className="toolbar-line">
                  <span className="stat-label">
                    Intermediate Stations ({stops.length})
                  </span>
                  <button
                    type="button"
                    className="btn-outline"
                    style={{ padding: '4px 10px', fontSize: 11 }}
                    onClick={() => setMapPickMode((m) => !m)}
                  >
                    {mapPickMode ? 'Done Picking Map' : '📍 Pick Coords on Map'}
                  </button>
                </div>

                {corridorSugg.suggestedIntermediateStops.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <div className="mini-label" style={{ color: '#0F766E' }}>
                      Suggested Corridor Stations — Click to Insert:
                    </div>
                    <div className="chip-row" style={{ marginTop: 4 }}>
                      {corridorSugg.suggestedIntermediateStops.map((loc) => (
                        <button
                          key={loc.id}
                          type="button"
                          className="chip"
                          title={`${loc.address}`}
                          style={{ fontSize: 11.5 }}
                          onClick={() => {
                            if (stops.some((s) => s.city.toLowerCase() === loc.name.toLowerCase())) {
                              return;
                            }
                            setStops((prev) => [
                              ...prev,
                              {
                                city: loc.name,
                                terminal: loc.landmark || loc.address,
                                timeOffsetMinutes: (prev.length + 1) * 90,
                                lat: loc.lat,
                                lng: loc.lng,
                                canBoard: true,
                                canDrop: true,
                              },
                            ]);
                          }}
                        >
                          + {loc.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {mapPickMode && mapPreviewPoints.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>
                      Click anywhere on the map to fill stop lat/lng coordinates:
                    </div>
                    <RouteMapPreview
                      points={mapPreviewPoints}
                      height={170}
                      onPickMapCoords={(lat, lng) =>
                        setStopDraft((p) => ({ ...p, lat: String(lat), lng: String(lng) }))
                      }
                    />
                  </div>
                )}

                <div className="inline-edit" style={{ marginTop: 8, flexWrap: 'wrap' }}>
                  <input
                    placeholder="City/Station"
                    value={stopDraft.city}
                    onChange={(e) => setStopDraft({ ...stopDraft, city: e.target.value })}
                  />
                  <input
                    placeholder="Terminal / Landmark"
                    value={stopDraft.terminal}
                    onChange={(e) =>
                      setStopDraft({ ...stopDraft, terminal: e.target.value })
                    }
                  />
                  <input
                    type="number"
                    placeholder="+mins"
                    style={{ width: 75 }}
                    value={stopDraft.mins}
                    onChange={(e) => setStopDraft({ ...stopDraft, mins: e.target.value })}
                  />
                  <input
                    type="time"
                    title="Arrival time"
                    value={stopDraft.arrivalTime}
                    onChange={(e) => setStopDraft({ ...stopDraft, arrivalTime: e.target.value })}
                    style={{ width: 95 }}
                  />
                  <input
                    type="time"
                    title="Departure time"
                    value={stopDraft.departureTime}
                    onChange={(e) => setStopDraft({ ...stopDraft, departureTime: e.target.value })}
                    style={{ width: 95 }}
                  />
                  <label style={{ fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={stopDraft.canBoard}
                      onChange={(e) => setStopDraft({ ...stopDraft, canBoard: e.target.checked })}
                    />
                    Pickup
                  </label>
                  <label style={{ fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={stopDraft.canDrop}
                      onChange={(e) => setStopDraft({ ...stopDraft, canDrop: e.target.checked })}
                    />
                    Drop
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (!stopDraft.city.trim()) return;
                      setStops((prev) => [
                        ...prev,
                        {
                          city: stopDraft.city.trim(),
                          terminal:
                            stopDraft.terminal.trim() || `${stopDraft.city.trim()} Stop`,
                          timeOffsetMinutes: Number(stopDraft.mins) || 60,
                          arrivalTime: stopDraft.arrivalTime || undefined,
                          departureTime: stopDraft.departureTime || undefined,
                          canBoard: stopDraft.canBoard,
                          canDrop: stopDraft.canDrop,
                          lat: stopDraft.lat ? Number(stopDraft.lat) : undefined,
                          lng: stopDraft.lng ? Number(stopDraft.lng) : undefined,
                        },
                      ]);
                      setStopDraft({
                        city: '',
                        terminal: '',
                        mins: '120',
                        arrivalTime: '',
                        departureTime: '',
                        canBoard: true,
                        canDrop: true,
                        lat: '',
                        lng: '',
                      });
                    }}
                  >
                    Add Stop
                  </button>
                </div>

                <div className="mini-list" style={{ marginTop: 10 }}>
                  {stops.map((st, idx) => (
                    <div key={idx} className="mini-item toolbar-line">
                      <span>
                        <strong>{idx + 1}. {st.city}</strong> ({st.terminal}) • +
                        {st.timeOffsetMinutes} min
                        {st.arrivalTime ? ` • Arr ${st.arrivalTime}` : ''}
                        {st.departureTime ? ` / Dep ${st.departureTime}` : ''}
                        {` [${st.canBoard === false ? 'No Pickup' : 'Pickup'}, ${
                          st.canDrop === false ? 'No Drop' : 'Drop'
                        }]`}
                      </span>
                      <div className="action-cell">
                        <button
                          type="button"
                          className="btn-outline"
                          disabled={idx === 0}
                          onClick={() =>
                            setStops((p) => {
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
                          disabled={idx === stops.length - 1}
                          onClick={() =>
                            setStops((p) => {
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
                            setStops((p) => p.filter((_, i) => i !== idx))
                          }
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: AUTO-CALCULATED DISTANCE, DURATION & REFERENCE FARE */}
          {step === 4 && (
            <div className="dash-stack">
              <div className="auto-metrics">
                <div>
                  <span>Auto-Calculated Distance</span>
                  <strong>{distanceKm} km</strong>
                </div>
                <div>
                  <span>Estimated Travel Duration</span>
                  <strong>{durationMinutes} min</strong>
                </div>
                <div>
                  <span>Suggested Reference Fare (Not Forced)</span>
                  <strong>
                    {currency} {suggestedFare}
                  </strong>
                </div>
              </div>
              <div className="three-col">
                <div>
                  <label className="mini-label">Distance (km)</label>
                  <input
                    type="number"
                    value={distanceKm}
                    onChange={(e) => setDistanceKm(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mini-label">Travel Duration (minutes)</label>
                  <input
                    type="number"
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mini-label">
                    Base Ticket Fare ({currency})
                  </label>
                  <input
                    type="number"
                    value={baseFare}
                    onChange={(e) => setBaseFare(e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}

          {/* STEP 5: DEPARTURE DATE & TIME */}
          {step === 5 && (
            <div className="row-2">
              <div className="stat-box">
                <span className="stat-label">Departure Date &amp; Time</span>
                <input
                  type="datetime-local"
                  style={{ marginTop: 8 }}
                  value={departureLocal}
                  onChange={(e) => setDepartureLocal(e.target.value)}
                />
                <p className="muted" style={{ marginTop: 8 }}>
                  Estimated Arrival:{' '}
                  <strong>
                    {new Date(
                      new Date(departureLocal).getTime() +
                        (Number(durationMinutes) || 180) * 60_000
                    ).toLocaleString()}
                  </strong>
                </p>
              </div>
              <div className="stat-box">
                <span className="stat-label">Assigned Vehicle &amp; Conflict Protection</span>
                <strong>
                  {selectedBus
                    ? `${selectedBus.busName} (${selectedBus.registrationNumber})`
                    : `${operator.code} Standard Coach`}
                </strong>
                <p className="muted" style={{ marginTop: 6 }}>
                  SafarGo validates overlapping trips for this exact bus before publishing so no vehicle is double-booked.
                </p>
              </div>
            </div>
          )}

          {/* STEP 6: SCHEDULE RECURRENCE */}
          {step === 6 && (
            <div className="stat-box">
              <span className="stat-label">Trip Calendar Recurrence</span>
              {isEdit ? (
                <p className="muted">Recurrence applies to new schedules; editing modifies this single departure.</p>
              ) : (
                <>
                  <div className="chip-row" style={{ marginTop: 8 }}>
                    {[
                      { id: 'single', label: 'Single Departure Only' },
                      { id: 'daily', label: 'Daily Recurrence' },
                      { id: 'weekdays', label: 'Selected Weekdays' },
                    ].map((rm) => (
                      <button
                        type="button"
                        key={rm.id}
                        className={`chip ${repeatMode === rm.id ? 'active' : ''}`}
                        onClick={() => setRepeatMode(rm.id as any)}
                      >
                        {rm.label}
                      </button>
                    ))}
                  </div>
                  {repeatMode !== 'single' && (
                    <div style={{ marginTop: 12 }}>
                      <label className="mini-label">Calendar Window</label>
                      <select
                        value={repeatDays}
                        onChange={(e) => setRepeatDays(e.target.value)}
                        style={{ maxWidth: 260 }}
                      >
                        <option value="7">Next 7 Days</option>
                        <option value="14">Next 14 Days</option>
                        <option value="30">Next 30 Days</option>
                      </select>
                    </div>
                  )}
                  {repeatMode === 'weekdays' && (
                    <div className="chip-row" style={{ marginTop: 10 }}>
                      {WEEKDAY_LABELS.map((w) => {
                        const on = weekdays.includes(w.d);
                        return (
                          <button
                            type="button"
                            key={w.d}
                            className={`chip ${on ? 'active' : ''}`}
                            onClick={() =>
                              setWeekdays((p) =>
                                on ? p.filter((x) => x !== w.d) : [...p, w.d]
                              )
                            }
                          >
                            {w.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* STEP 7 & 8: LOADED BUS SEAT LAYOUT & INDIVIDUAL SEAT PRICING */}
          {(step === 7 || step === 8) && (
            <div className="pricing-workspace">
              <div className="pricing-canvas">
                <div className="toolbar-line" style={{ marginBottom: 8 }}>
                  <strong>
                    {selectedBus?.busName || 'Standard Bus'} ({activeSeats.length} seats) —{' '}
                    {step === 7
                      ? 'Bus Seat Arrangement Loaded'
                      : 'Click Seats to Set Individual Prices'}
                  </strong>
                  {hasUpperDeck && (
                    <div className="chip-row">
                      <button
                        type="button"
                        className={`chip ${deckView === 'lower' ? 'active' : ''}`}
                        onClick={() => setDeckView('lower')}
                      >
                        <Layers size={12} /> Lower
                      </button>
                      <button
                        type="button"
                        className={`chip ${deckView === 'upper' ? 'active' : ''}`}
                        onClick={() => setDeckView('upper')}
                      >
                        <Layers size={12} /> Upper
                      </button>
                    </div>
                  )}
                </div>

                <div className="bus-chassis">
                  <div className="bus-windshield" />
                  <div className="bus-cabin-head">
                    <span>{deckView.toUpperCase()} DECK LAYOUT</span>
                    <span>Front Cabin</span>
                  </div>
                  <div className="bus-grid" style={{ gridTemplateColumns: `repeat(${selectedBus?.cols ?? 5}, minmax(64px, 1fr))` }}>
                    {Array.from(
                      new Set(deckSeats.map((s) => s.row))
                    )
                      .sort((a, b) => a - b)
                      .map((rNum) =>
                        Array.from({ length: selectedBus?.cols ?? 5 }, (_, cIdx) => {
                          const cell = deckSeats.find(
                            (s) => s.row === rNum && s.col === cIdx
                          );
                          if (!cell) {
                            return <div key={`g-${rNum}-${cIdx}`} className="cell-aisle-gap" />;
                          }
                          const sn = cell.seatNumber!;
                          const price = seatPricing[sn] ?? Number(baseFare || 150);
                          const isSel = selectedSeats.includes(sn);
                          return (
                            <button
                              type="button"
                              key={sn}
                              onClick={() => {
                                setSelectedSeats([sn]);
                                setSeatPriceInput(String(price));
                              }}
                              className={`seat-price-btn ${isSel ? 'selected' : ''}`}
                              style={{
                                background:
                                  price > Number(baseFare) * 1.15
                                    ? '#FEF3C7'
                                    : price > Number(baseFare)
                                      ? '#DBEAFE'
                                      : '#ECFDF5',
                              }}
                            >
                              <strong>{sn}</strong>
                              <div className="sp-price">
                                {currency} {price}
                              </div>
                              <small className="sp-type">
                                {(cell.seatType || 'seat').replace('_', ' ')}
                              </small>
                            </button>
                          );
                        })
                      )}
                  </div>
                </div>
              </div>

              <div className="pricing-sidebar">
                <div className="stat-box">
                  <span className="stat-label">Selected Seat Price</span>
                  <strong>{selectedSeats.join(', ') || 'Tap any seat on left'}</strong>
                  <div className="inline-edit" style={{ marginTop: 8 }}>
                    <input
                      type="number"
                      placeholder={`Fare (${currency})`}
                      value={seatPriceInput}
                      onChange={(e) => setSeatPriceInput(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const val = Math.round(Number(seatPriceInput));
                        if (!selectedSeats.length || !val) return;
                        setSeatPricing((p) => {
                          const n = { ...p };
                          selectedSeats.forEach((s) => (n[s] = val));
                          return n;
                        });
                      }}
                    >
                      Update Seat
                    </button>
                  </div>
                </div>

                <div className="stat-box">
                  <span className="stat-label">Quick Category / Tier Pricing</span>
                  <div className="dash-stack" style={{ gap: 8, marginTop: 6 }}>
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() => {
                        const b = Number(baseFare) || 150;
                        const next: Record<string, number> = {};
                        activeSeats.forEach((s) => {
                          next[s.seatNumber!] = Math.round(
                            b * (s.seatType === 'window' ? 1.1 : 1)
                          );
                        });
                        setSeatPricing(next);
                      }}
                    >
                      Window +10% Over Base
                    </button>
                    {hasUpperDeck && (
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => {
                          const b = Number(baseFare) || 150;
                          const next: Record<string, number> = {};
                          activeSeats.forEach((s) => {
                            next[s.seatNumber!] =
                              s.deck === 'upper'
                                ? Math.round(b * 1.15)
                                : Math.round(b * 1.3);
                          });
                          setSeatPricing(next);
                        }}
                      >
                        Lower Berth +30% • Upper +15%
                      </button>
                    )}
                    <div>
                      <label className="mini-label">Weekend Pricing Surcharge (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={weekendPct}
                        onChange={(e) => setWeekendPct(Number(e.target.value) || 0)}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 9: COMMISSION & EXPECTED EARNINGS */}
          {step === 9 && (
            <div className="kpi-grid">
              <div className="kpi card">
                <span>Full Bus Gross Capacity Revenue</span>
                <strong>
                  {currency} {priceStats.grossFullLoad}
                </strong>
              </div>
              <div className="kpi card">
                <span>Platform Commission ({commissionRatePct}%)</span>
                <strong>
                  - {currency} {priceStats.commissionAmt}
                </strong>
              </div>
              <div className="kpi card accent">
                <span>Expected Operator Net Earnings (Full Load)</span>
                <strong>
                  {currency} {priceStats.netFullLoad}
                </strong>
              </div>
            </div>
          )}

          {/* STEP 10 & 11: COMPLETE PREVIEW & PUBLISH / DRAFT */}
          {(step === 10 || step === 11) && (
            <div className="stat-box">
              <span className="stat-label">Complete Trip Summary</span>
              <div className="three-col" style={{ marginTop: 10 }}>
                <div>
                  <span className="muted">Vehicle</span>
                  <div>
                    <strong>
                      {selectedBus?.busName || 'Standard Bus'} (
                      {selectedBus?.registrationNumber || `${operator.code}-101`})
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="muted">Corridor &amp; Distance</span>
                  <div>
                    <strong>
                      {origin} → {destination} ({distanceKm} km • {durationMinutes}m)
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="muted">Departure</span>
                  <div>
                    <strong>{new Date(departureLocal).toLocaleString()}</strong>
                  </div>
                </div>
                <div>
                  <span className="muted">Boarding / Dropping Points</span>
                  <div>
                    <strong>
                      {boardingPoints.length} pickup • {droppingPoints.length} drop •{' '}
                      {stops.length} en-route stop(s)
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="muted">Seat Pricing Range</span>
                  <div>
                    <strong>
                      {currency} {priceStats.min} – {priceStats.max} ({activeSeats.length}{' '}
                      seats)
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="muted">Expected Net at Full Load</span>
                  <div>
                    <strong>
                      {currency} {priceStats.netFullLoad} (after {commissionRatePct}% fee)
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Wizard Navigation Footer */}
        <div className="toolbar-line" style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
          <button
            type="button"
            className="btn-outline"
            disabled={step <= 1}
            onClick={() => setStep((s) => Math.max(1, s - 1))}
          >
            <ChevronLeft size={14} /> Previous
          </button>

          <div className="toolbar-right">
            {step < 11 && (
              <button
                type="button"
                className="btn-outline"
                disabled={submitting}
                onClick={() => handleSubmit('draft')}
              >
                Save as Draft
              </button>
            )}
            {step < 11 ? (
              <button
                type="button"
                className="btn-primary"
                onClick={() => setStep((s) => Math.min(11, s + 1))}
              >
                Next Step <ChevronRight size={14} style={{ verticalAlign: 'middle' }} />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn-outline"
                  disabled={submitting}
                  onClick={() => handleSubmit('draft')}
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={submitting}
                  onClick={() => handleSubmit('published')}
                >
                  <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                  {submitting
                    ? 'Saving...'
                    : isEdit
                      ? 'Save & Update Trip Live'
                      : 'Publish Trip Live to SafarGo'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
