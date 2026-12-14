import {
  ArrowLeftRight,
  Bus,
  CheckCircle2,
  Clock,
  Filter,
  Heart,
  MapPin,
  Navigation,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Tag,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { webApi } from '../../api';
import { CityAutocompleteInput } from './CityAutocompleteInput';
import { useCustomer } from './CustomerContext';

type TimeBucket = 'morning' | 'afternoon' | 'evening' | 'night';

const TIME_BUCKETS: { id: TimeBucket; label: string; sub: string }[] = [
  { id: 'morning', label: 'Morning', sub: '6 AM – 12 PM' },
  { id: 'afternoon', label: 'Afternoon', sub: '12 PM – 6 PM' },
  { id: 'evening', label: 'Evening', sub: '6 PM – 12 AM' },
  { id: 'night', label: 'Night', sub: '12 AM – 6 AM' },
];

const BUS_TYPE_OPTIONS = [
  'AC',
  'Non-AC',
  'Sleeper',
  'Seater',
  'AC Sleeper',
  'Non-AC Sleeper',
  'AC Seater',
  'Non-AC Seater',
  'Semi-Sleeper',
  'Volvo / Premium',
  'Multi-axle',
];

function formatDuration(mins: number) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export const SearchResultsPage: React.FC = () => {
  const {
    urlParams,
    draft,
    updateDraft,
    navigate,
    formatPrice,
    customerProfile,
    customerToken,
    refreshCustomerData,
    pushRecentSearch,
    showToast,
  } = useCustomer();

  const urlFrom = urlParams.get('from') || draft.searchFrom || 'Hyderabad - All Stops';
  const urlTo = urlParams.get('to') || draft.searchTo || 'Bengaluru - All Stops';
  const urlDate = urlParams.get('date') || draft.searchDate || new Date().toISOString().slice(0, 10);
  const isReturnLeg = urlParams.get('leg') === 'return';

  // Inline Search Modification Inputs
  const [editOpen, setEditOpen] = useState(false);
  const [modFrom, setModFrom] = useState(urlFrom);
  const [modTo, setModTo] = useState(urlTo);
  const [modDate, setModDate] = useState(urlDate);

  useEffect(() => {
    setModFrom(urlFrom);
    setModTo(urlTo);
    setModDate(urlDate);
  }, [urlFrom, urlTo, urlDate]);

  // Backend Results State
  const [rawBuses, setRawBuses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!mobileFilterOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileFilterOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileFilterOpen]);
  const [expandedPointsId, setExpandedPointsId] = useState<string | null>(null);
  const [previewSeatsFor, setPreviewSeatsFor] = useState<{
    scheduleId: string;
    seats: any[];
  } | null>(null);

  // Client-side Advanced Simultaneous Filters
  const [selectedBoarding, setSelectedBoarding] = useState<string[]>([]);
  const [selectedDropping, setSelectedDropping] = useState<string[]>([]);
  const [depBuckets, setDepBuckets] = useState<TimeBucket[]>([]);
  const [arrBuckets, setArrBuckets] = useState<TimeBucket[]>([]);
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>([]);
  const [selectedBusTypes, setSelectedBusTypes] = useState<string[]>([]);
  const [onlyDeals, setOnlyDeals] = useState(false);
  const [minRating, setMinRating] = useState<number>(0);
  const [maxPriceCap, setMaxPriceCap] = useState<number>(10000);
  const [budgetOnly, setBudgetOnly] = useState(false);
  const [onlyLiveTracking, setOnlyLiveTracking] = useState(false);
  const [onlyToiletAvailable, setOnlyToiletAvailable] = useState(false);
  const [onlyFreeCancel, setOnlyFreeCancel] = useState(false);
  const [onlyInstantConfirm, setOnlyInstantConfirm] = useState(false);
  const [onlyVerifiedOps, setOnlyVerifiedOps] = useState(false);
  const [selectedOperators, setSelectedOperators] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<
    | 'recommended'
    | 'price_asc'
    | 'rating_desc'
    | 'departure_asc'
    | 'arrival_asc'
    | 'duration_asc'
    | 'seats_desc'
  >('recommended');

  const fetchBuses = useCallback(async () => {
    setLoading(true);
    setFetchError('');
    try {
      const res = await webApi.searchCustomerSchedules({
        origin: urlFrom,
        destination: urlTo,
        date: urlDate,
        minSeats: draft.passengersCount > 1 ? draft.passengersCount : undefined,
        sort: 'departure_asc',
      });
      setRawBuses(res.schedules);
      const maxP = res.schedules.reduce((m, s) => Math.max(m, s.price || 0), 2000);
      setMaxPriceCap(Math.max(500, maxP + 200));
    } catch (err) {
      setFetchError((err as Error).message || 'Failed to load buses.');
    } finally {
      setLoading(false);
    }
  }, [urlFrom, urlTo, urlDate]);

  useEffect(() => {
    fetchBuses();
  }, [fetchBuses]);

  // Dynamic Filter Metadata from Real Fetched Buses
  const dynamicOptions = useMemo(() => {
    const boardingSet = new Set<string>();
    const droppingSet = new Set<string>();
    const amenitySet = new Set<string>();
    const opMap = new Map<string, string>();
    let minPrice = Infinity;
    let maxPrice = 0;

    for (const s of rawBuses) {
      (s.boardingPoints ?? [s.originTerminal]).forEach((p: string) => boardingSet.add(p));
      (s.droppingPoints ?? [s.destinationTerminal]).forEach((p: string) => droppingSet.add(p));
      (s.amenities ?? []).forEach((a: string) => amenitySet.add(a));
      if (s.operator) opMap.set(s.operator.id, s.operator.name);
      minPrice = Math.min(minPrice, s.price || 0);
      maxPrice = Math.max(maxPrice, s.price || 0);
    }

    return {
      boardingPoints: Array.from(boardingSet),
      droppingPoints: Array.from(droppingSet),
      amenities: Array.from(amenitySet),
      operators: Array.from(opMap.entries()).map(([id, name]) => ({ id, name })),
      minPrice: Number.isFinite(minPrice) ? minPrice : 0,
      maxPrice: maxPrice > 0 ? maxPrice + 200 : 5000,
    };
  }, [rawBuses]);

  const budgetThreshold = useMemo(() => {
    if (!rawBuses.length) return 1000;
    const avg = rawBuses.reduce((s, b) => s + (b.price || 0), 0) / rawBuses.length;
    return Math.round(avg);
  }, [rawBuses]);

  const filteredAndSorted = useMemo(() => {
    const list = rawBuses.filter((s) => {
      if (selectedBoarding.length > 0) {
        const bps = s.boardingPoints ?? [s.originTerminal];
        if (!selectedBoarding.some((sel) => bps.includes(sel))) return false;
      }
      if (selectedDropping.length > 0) {
        const dps = s.droppingPoints ?? [s.destinationTerminal];
        if (!selectedDropping.some((sel) => dps.includes(sel))) return false;
      }
      if (depBuckets.length > 0 && !depBuckets.includes(s.departureBucket)) return false;
      if (arrBuckets.length > 0 && !arrBuckets.includes(s.arrivalBucket)) return false;
      if (selectedAmenities.length > 0) {
        const ams = (s.amenities ?? []).map((x: string) => x.toLowerCase());
        if (!selectedAmenities.every((req) => ams.some((a: string) => a.includes(req.toLowerCase())))) {
          return false;
        }
      }
      if (selectedBusTypes.length > 0) {
        const desc = `${s.busClass || ''} ${s.busType || ''} ${s.busName || ''} ${s.acType || ''} ${s.coachType || ''}`.toLowerCase();
        const isNonAc = desc.includes('non-ac') || desc.includes('non ac');
        const isAc = !isNonAc && (desc.includes('ac') || desc.includes('volvo') || desc.includes('executive') || desc.includes('luxury'));
        const isSleeper = desc.includes('sleeper');
        const isSeater = desc.includes('seater') || !isSleeper;

        const match = selectedBusTypes.some((bt) => {
          const low = bt.toLowerCase();
          if (low === 'ac') return isAc;
          if (low === 'non-ac') return isNonAc;
          if (low === 'sleeper') return isSleeper;
          if (low === 'seater') return isSeater;
          if (low === 'ac sleeper') return isAc && isSleeper;
          if (low === 'non-ac sleeper') return isNonAc && isSleeper;
          if (low === 'ac seater') return isAc && isSeater;
          if (low === 'non-ac seater') return isNonAc && isSeater;
          if (low === 'semi-sleeper') return desc.includes('semi');
          if (low === 'volvo / premium') return desc.includes('volvo') || desc.includes('executive') || desc.includes('luxury');
          if (low === 'multi-axle') return desc.includes('multi') || desc.includes('luxury');
          return desc.includes(low);
        });
        if (!match) return false;
      }
      if (onlyToiletAvailable) {
        const ams = (s.amenities ?? []).map((x: string) => x.toLowerCase());
        if (!ams.some((a: string) => a.includes('toilet') || a.includes('restroom') || a.includes('washroom'))) {
          return false;
        }
      }
      if (onlyDeals && !s.specialOfferText && !s.discountPercent) return false;
      if (minRating > 0 && (s.operator?.rating ?? 0) < minRating) return false;
      if (s.price > maxPriceCap) return false;
      if (budgetOnly && s.price > budgetThreshold) return false;
      if (onlyLiveTracking && !s.liveTrackingEnabled) return false;
      if (onlyFreeCancel && s.freeCancellation === false) return false;
      if (onlyInstantConfirm && s.instantConfirmation === false) return false;
      if (onlyVerifiedOps && !s.operator?.verified) return false;
      if (selectedOperators.length > 0 && !selectedOperators.includes(s.operatorId)) return false;
      return true;
    });

    const sorted = [...list];
    switch (sortBy) {
      case 'price_asc':
        sorted.sort((a, b) => a.price - b.price);
        break;
      case 'rating_desc':
        sorted.sort((a, b) => (b.operator?.rating ?? 0) - (a.operator?.rating ?? 0));
        break;
      case 'departure_asc':
        sorted.sort(
          (a, b) => new Date(a.departureTime).getTime() - new Date(b.departureTime).getTime()
        );
        break;
      case 'arrival_asc':
        sorted.sort(
          (a, b) => new Date(a.arrivalTime).getTime() - new Date(b.arrivalTime).getTime()
        );
        break;
      case 'duration_asc':
        sorted.sort((a, b) => a.durationMinutes - b.durationMinutes);
        break;
      case 'seats_desc':
        sorted.sort((a, b) => b.availableSeats - a.availableSeats);
        break;
      case 'recommended':
      default:
        sorted.sort((a, b) => {
          const scoreA = (a.operator?.rating ?? 4) * 20 - a.price / 100 + Math.min(10, a.availableSeats);
          const scoreB = (b.operator?.rating ?? 4) * 20 - b.price / 100 + Math.min(10, b.availableSeats);
          return scoreB - scoreA;
        });
        break;
    }
    return sorted;
  }, [
    rawBuses,
    selectedBoarding,
    selectedDropping,
    depBuckets,
    arrBuckets,
    selectedAmenities,
    selectedBusTypes,
    onlyDeals,
    minRating,
    maxPriceCap,
    budgetOnly,
    budgetThreshold,
    onlyLiveTracking,
    onlyToiletAvailable,
    onlyFreeCancel,
    onlyInstantConfirm,
    onlyVerifiedOps,
    selectedOperators,
    sortBy,
  ]);

  const clearAllFilters = () => {
    setSelectedBoarding([]);
    setSelectedDropping([]);
    setDepBuckets([]);
    setArrBuckets([]);
    setSelectedAmenities([]);
    setSelectedBusTypes([]);
    setOnlyDeals(false);
    setMinRating(0);
    setMaxPriceCap(dynamicOptions.maxPrice);
    setBudgetOnly(false);
    setOnlyLiveTracking(false);
    setOnlyToiletAvailable(false);
    setOnlyFreeCancel(false);
    setOnlyInstantConfirm(false);
    setOnlyVerifiedOps(false);
    setSelectedOperators([]);
  };

  // Removable Active Filter Chips
  const activeChips: { label: string; remove: () => void }[] = [
    ...selectedBoarding.map((p) => ({
      label: `Pickup: ${p}`,
      remove: () => setSelectedBoarding((prev) => prev.filter((x) => x !== p)),
    })),
    ...selectedDropping.map((p) => ({
      label: `Drop: ${p}`,
      remove: () => setSelectedDropping((prev) => prev.filter((x) => x !== p)),
    })),
    ...depBuckets.map((b) => ({
      label: `Dep: ${b}`,
      remove: () => setDepBuckets((prev) => prev.filter((x) => x !== b)),
    })),
    ...arrBuckets.map((b) => ({
      label: `Arr: ${b}`,
      remove: () => setArrBuckets((prev) => prev.filter((x) => x !== b)),
    })),
    ...selectedAmenities.map((a) => ({
      label: a,
      remove: () => setSelectedAmenities((prev) => prev.filter((x) => x !== a)),
    })),
    ...selectedBusTypes.map((bt) => ({
      label: bt,
      remove: () => setSelectedBusTypes((prev) => prev.filter((x) => x !== bt)),
    })),
    ...(onlyDeals ? [{ label: 'Deals & Offers', remove: () => setOnlyDeals(false) }] : []),
    ...(minRating > 0 ? [{ label: `${minRating}★+`, remove: () => setMinRating(0) }] : []),
    ...(budgetOnly ? [{ label: 'Budget-Friendly', remove: () => setBudgetOnly(false) }] : []),
    ...(onlyLiveTracking ? [{ label: 'Live GPS', remove: () => setOnlyLiveTracking(false) }] : []),
    ...(onlyToiletAvailable ? [{ label: 'Toilet Available', remove: () => setOnlyToiletAvailable(false) }] : []),
    ...(onlyFreeCancel ? [{ label: 'Free Cancellation', remove: () => setOnlyFreeCancel(false) }] : []),
    ...(onlyInstantConfirm ? [{ label: 'Instant Confirm', remove: () => setOnlyInstantConfirm(false) }] : []),
    ...(onlyVerifiedOps ? [{ label: 'Verified Operator', remove: () => setOnlyVerifiedOps(false) }] : []),
  ];

  const isRouteFavorited = (customerProfile?.favoriteRoutes ?? []).some(
    (r: any) =>
      r.origin.toLowerCase() === urlFrom.toLowerCase() &&
      r.destination.toLowerCase() === urlTo.toLowerCase()
  );

  const handleToggleFavoriteRoute = async () => {
    if (!customerToken) {
      showToast('Sign in to save favorite routes.');
      return;
    }
    const existing: any[] = customerProfile?.favoriteRoutes ?? [];
    const next = isRouteFavorited
      ? existing.filter(
          (r) =>
            !(
              r.origin.toLowerCase() === urlFrom.toLowerCase() &&
              r.destination.toLowerCase() === urlTo.toLowerCase()
            )
        )
      : [{ origin: urlFrom, destination: urlTo }, ...existing];
    await webApi.updateCustomerProfile({ favoriteRoutes: next });
    await refreshCustomerData();
    showToast(isRouteFavorited ? 'Removed from Favorite Routes' : 'Saved to Favorite Routes');
  };

  const handleSelectSeats = (schedule: any) => {
    if (isReturnLeg) {
      updateDraft({
        selectingLeg: 'return',
        returnSchedule: schedule,
        returnSelectedSeats: [],
        hold: null,
        paymentOrder: null,
        confirmedBooking: null,
      });
      navigate('seats', { scheduleId: schedule.id, leg: 'return' });
      return;
    }
    updateDraft({
      selectingLeg: 'outbound',
      schedule,
      selectedSeats: [],
      hold: null,
      boardingPoint: '',
      droppingPoint: '',
      paymentOrder: null,
      confirmedBooking: null,
    });
    navigate('seats', { scheduleId: schedule.id });
  };

  useEffect(() => {
    if (!mobileFilterOpen) return;
    let closedByPop = false;
    try {
      window.history.pushState({ safargoFilterDrawer: true }, '');
    } catch {
      // ignore
    }
    const onPop = (e: PopStateEvent) => {
      e.stopImmediatePropagation();
      closedByPop = true;
      setMobileFilterOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileFilterOpen(false);
      }
    };
    window.addEventListener('popstate', onPop, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop, true);
      window.removeEventListener('keydown', onKey);
      if (!closedByPop && window.history.state?.safargoFilterDrawer) {
        try {
          window.history.back();
        } catch {
          // ignore
        }
      }
    };
  }, [mobileFilterOpen]);

  const renderFilterSidebarContent = () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 15 }}>
          <SlidersHorizontal size={16} color="#0F766E" /> Filters ({activeChips.length})
        </strong>
        {activeChips.length > 0 && (
          <button
            type="button"
            onClick={clearAllFilters}
            style={{
              background: 'none',
              border: 'none',
              color: '#DC2626',
              fontWeight: 700,
              cursor: 'pointer',
              fontSize: 12,
            }}
          >
            Clear All
          </button>
        )}
      </div>

      {/* Departure Time */}
      <div>
        <div className="mini-label">Departure Time</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 6 }}>
          {TIME_BUCKETS.map((tb) => {
            const on = depBuckets.includes(tb.id);
            return (
              <button
                key={tb.id}
                type="button"
                className={`chip ${on ? 'active' : ''}`}
                style={{ fontSize: 11.5, padding: '6px 8px', textAlign: 'left' }}
                onClick={() =>
                  setDepBuckets((prev) =>
                    on ? prev.filter((x) => x !== tb.id) : [...prev, tb.id]
                  )
                }
              >
                <div style={{ fontWeight: 700 }}>{tb.label}</div>
                <div style={{ fontSize: 10, opacity: 0.8, whiteSpace: 'nowrap' }}>{tb.sub}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Arrival Time */}
      <div>
        <div className="mini-label">Arrival Time</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 6 }}>
          {TIME_BUCKETS.map((tb) => {
            const on = arrBuckets.includes(tb.id);
            return (
              <button
                key={tb.id}
                type="button"
                className={`chip ${on ? 'active' : ''}`}
                style={{ fontSize: 11.5, padding: '6px 8px', textAlign: 'left' }}
                onClick={() =>
                  setArrBuckets((prev) =>
                    on ? prev.filter((x) => x !== tb.id) : [...prev, tb.id]
                  )
                }
              >
                <div style={{ fontWeight: 700 }}>{tb.label}</div>
                <div style={{ fontSize: 10, opacity: 0.8, whiteSpace: 'nowrap' }}>{tb.sub}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Price Slider + Budget-Friendly */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
          <span className="mini-label">Max Price</span>
          <strong style={{ color: '#0F766E' }}>{formatPrice(maxPriceCap)}</strong>
        </div>
        <input
          type="range"
          min={Math.max(50, dynamicOptions.minPrice)}
          max={Math.max(500, dynamicOptions.maxPrice)}
          value={maxPriceCap}
          onChange={(e) => setMaxPriceCap(Number(e.target.value))}
          style={{ width: '100%', accentColor: '#0F766E', marginTop: 6 }}
        />
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginTop: 6 }}>
          <input
            type="checkbox"
            checked={budgetOnly}
            onChange={(e) => setBudgetOnly(e.target.checked)}
          />
          Budget-Friendly (≤ {formatPrice(budgetThreshold)})
        </label>
      </div>

      {/* Bus Type */}
      <div>
        <div className="mini-label">Bus Type</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          {BUS_TYPE_OPTIONS.map((bt) => {
            const on = selectedBusTypes.includes(bt);
            return (
              <button
                key={bt}
                type="button"
                className={`chip ${on ? 'active' : ''}`}
                style={{ fontSize: 11.5 }}
                onClick={() =>
                  setSelectedBusTypes((prev) =>
                    on ? prev.filter((x) => x !== bt) : [...prev, bt]
                  )
                }
              >
                {bt}
              </button>
            );
          })}
        </div>
      </div>

      {/* Dynamic Amenities Supported by Actual Trips */}
      {dynamicOptions.amenities.length > 0 && (
        <div>
          <div className="mini-label">Bus Amenities</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {dynamicOptions.amenities.map((am) => {
              const on = selectedAmenities.includes(am);
              return (
                <button
                  key={am}
                  type="button"
                  className={`chip ${on ? 'active' : ''}`}
                  style={{ fontSize: 11.5 }}
                  onClick={() =>
                    setSelectedAmenities((prev) =>
                      on ? prev.filter((x) => x !== am) : [...prev, am]
                    )
                  }
                >
                  {am}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Boarding & Dropping Points */}
      {dynamicOptions.boardingPoints.length > 0 && (
        <div>
          <div className="mini-label">Boarding Points</div>
          <div style={{ maxHeight: 130, overflowY: 'auto', marginTop: 6 }}>
            {dynamicOptions.boardingPoints.map((pt) => (
              <label key={pt} style={{ display: 'flex', gap: 8, fontSize: 12, marginBottom: 4 }}>
                <input
                  type="checkbox"
                  checked={selectedBoarding.includes(pt)}
                  onChange={() =>
                    setSelectedBoarding((prev) =>
                      prev.includes(pt) ? prev.filter((x) => x !== pt) : [...prev, pt]
                    )
                  }
                />
                {pt}
              </label>
            ))}
          </div>
        </div>
      )}

      {dynamicOptions.droppingPoints.length > 0 && (
        <div>
          <div className="mini-label">Dropping Points</div>
          <div style={{ maxHeight: 130, overflowY: 'auto', marginTop: 6 }}>
            {dynamicOptions.droppingPoints.map((pt) => (
              <label key={pt} style={{ display: 'flex', gap: 8, fontSize: 12, marginBottom: 4 }}>
                <input
                  type="checkbox"
                  checked={selectedDropping.includes(pt)}
                  onChange={() =>
                    setSelectedDropping((prev) =>
                      prev.includes(pt) ? prev.filter((x) => x !== pt) : [...prev, pt]
                    )
                  }
                />
                {pt}
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Ratings */}
      <div>
        <div className="mini-label">Operator Rating</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          {[
            { label: 'All', val: 0 },
            { label: '4.5★+', val: 4.5 },
            { label: '4.0★+', val: 4.0 },
            { label: '3.5★+', val: 3.5 },
          ].map((r) => (
            <button
              key={r.label}
              type="button"
              className={`chip ${minRating === r.val ? 'active' : ''}`}
              onClick={() => setMinRating(r.val)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {/* Deals & Trust Flags */}
      <div>
        <div className="mini-label">Deals &amp; Policies</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6, fontSize: 12.5 }}>
          <label style={{ display: 'flex', gap: 8 }}>
            <input type="checkbox" checked={onlyDeals} onChange={(e) => setOnlyDeals(e.target.checked)} />
            Deals, Discounts &amp; Coupons
          </label>
          <label style={{ display: 'flex', gap: 8 }}>
            <input
              type="checkbox"
              checked={onlyLiveTracking}
              onChange={(e) => setOnlyLiveTracking(e.target.checked)}
            />
            Live GPS Tracking Available
          </label>
          <label style={{ display: 'flex', gap: 8 }}>
            <input
              type="checkbox"
              checked={onlyToiletAvailable}
              onChange={(e) => setOnlyToiletAvailable(e.target.checked)}
            />
            Toilet Available Onboard
          </label>
          <label style={{ display: 'flex', gap: 8 }}>
            <input
              type="checkbox"
              checked={onlyFreeCancel}
              onChange={(e) => setOnlyFreeCancel(e.target.checked)}
            />
            Free Cancellation (24h+ notice)
          </label>
          <label style={{ display: 'flex', gap: 8 }}>
            <input
              type="checkbox"
              checked={onlyInstantConfirm}
              onChange={(e) => setOnlyInstantConfirm(e.target.checked)}
            />
            Instant Confirmation
          </label>
          <label style={{ display: 'flex', gap: 8 }}>
            <input
              type="checkbox"
              checked={onlyVerifiedOps}
              onChange={(e) => setOnlyVerifiedOps(e.target.checked)}
            />
            Verified Operators Only
          </label>
        </div>
      </div>

      {dynamicOptions.operators.length > 1 && (
        <div>
          <div className="mini-label">Operators</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
            {dynamicOptions.operators.map((op) => (
              <label key={op.id} style={{ display: 'flex', gap: 8, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={selectedOperators.includes(op.id)}
                  onChange={() =>
                    setSelectedOperators((prev) =>
                      prev.includes(op.id) ? prev.filter((x) => x !== op.id) : [...prev, op.id]
                    )
                  }
                />
                {op.name}
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Selected Journey Top Summary Bar with Inline Modify */}
      <div className="card" style={{ padding: 18 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div>
            <div style={{ fontSize: 11, fontWeight: 800, color: '#0F766E', textTransform: 'uppercase' }}>
              {isReturnLeg
                ? `Step 2 of Round-Trip: Return Bus Selection (Outbound Seats: ${draft.selectedSeats.join(', ')})`
                : 'Live Bus Search Results'}
            </div>
            <h2 style={{ margin: '2px 0', fontSize: 22 }}>
              {urlFrom} → {urlTo}
            </h2>
            <div className="muted">
              Date: <strong>{urlDate}</strong> •{' '}
              <strong>{filteredAndSorted.length}</strong> bus(es) available
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-outline"
              onClick={handleToggleFavoriteRoute}
            >
              <Heart
                size={14}
                color={isRouteFavorited ? '#E11D48' : '#64748B'}
                fill={isRouteFavorited ? '#E11D48' : 'none'}
              />
              {isRouteFavorited ? 'Favorited' : 'Save Route'}
            </button>
            <button
              type="button"
              className="btn-outline"
              onClick={() => setEditOpen((v) => !v)}
            >
              <Search size={14} /> {editOpen ? 'Hide Modify' : 'Modify Search'}
            </button>
            <button
              type="button"
              className="btn-outline mobile-only"
              onClick={() => setMobileFilterOpen(true)}
            >
              <Filter size={14} /> Filters ({activeChips.length})
            </button>
          </div>
        </div>

        {editOpen && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (
                modFrom.replace(/\s*-\s*All Stops$/i, '').trim().toLowerCase() ===
                modTo.replace(/\s*-\s*All Stops$/i, '').trim().toLowerCase()
              ) {
                showToast('Origin and Destination cannot be the same.');
                return;
              }
              updateDraft({ searchFrom: modFrom, searchTo: modTo, searchDate: modDate });
              pushRecentSearch(modFrom, modTo, modDate);
              navigate('results', { from: modFrom, to: modTo, date: modDate });
              setEditOpen(false);
            }}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              alignItems: 'flex-end',
              marginTop: 16,
              paddingTop: 14,
              borderTop: '1px solid var(--border)',
            }}
          >
            <CityAutocompleteInput label="From" value={modFrom} onChange={setModFrom} />
            <button
              type="button"
              className="btn-outline"
              style={{ height: 44 }}
              onClick={() => {
                setModFrom(modTo);
                setModTo(modFrom);
              }}
            >
              <ArrowLeftRight size={15} />
            </button>
            <CityAutocompleteInput label="To" value={modTo} onChange={setModTo} />
            <div>
              <label className="mini-label" style={{ display: 'block', marginBottom: 4 }}>
                Date
              </label>
              <input
                type="date"
                value={modDate}
                min={new Date().toISOString().slice(0, 10)}
                onChange={(e) => setModDate(e.target.value)}
                style={{ height: 44, borderRadius: 10, border: '1px solid #CBD5E1', padding: '0 10px' }}
              />
            </div>
            <button type="submit" className="btn-primary" style={{ height: 44 }}>
              Update Results
            </button>
          </form>
        )}
      </div>

      {/* Main Split: Left Desktop Filter Sidebar + Right Bus Results */}
      <div className="results-grid-shell">
        {/* Desktop Sidebar Filters */}
        <aside
          className="card desktop-filter-sidebar desktop-only"
          style={{ position: 'sticky', top: 18 }}
        >
          {renderFilterSidebarContent()}
        </aside>

        {/* Results Column */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          {/* Sorting & Removable Active Filter Chips Bar */}
          <div className="card" style={{ padding: '12px 16px' }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <span style={{ fontWeight: 700, fontSize: 13.5 }}>
                Showing {filteredAndSorted.length} of {rawBuses.length} live schedules
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                  Sort by:
                </span>
                <select
                  aria-label="Sort buses by"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  style={{ height: 34, borderRadius: 8, width: 'auto', minWidth: 168 }}
                >
                  <option value="recommended">Recommended</option>
                  <option value="price_asc">Lowest Price</option>
                  <option value="rating_desc">Highest Rated</option>
                  <option value="departure_asc">Earliest Departure</option>
                  <option value="arrival_asc">Earliest Arrival</option>
                  <option value="duration_asc">Shortest Duration</option>
                  <option value="seats_desc">Most Available Seats</option>
                </select>
              </div>
            </div>

            {activeChips.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                {activeChips.map((c, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={c.remove}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '4px 10px',
                      borderRadius: 14,
                      background: '#F0FDFA',
                      border: '1px solid #99F6E4',
                      color: '#0F766E',
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {c.label} <X size={12} />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Loading Skeletons / Error Retry / Empty / Real Cards */}
          {loading ? (
            [1, 2, 3].map((k) => (
              <div
                key={k}
                className="card"
                style={{ padding: 20, display: 'grid', gap: 12 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
                  <div className="skeleton-line" style={{ width: '38%', height: 18 }} />
                  <div className="skeleton-line" style={{ width: 96, height: 24 }} />
                </div>
                <div className="skeleton-line" style={{ width: '72%', height: 13 }} />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                  <div className="skeleton-line" style={{ width: '45%', height: 11 }} />
                  <div className="skeleton-box" style={{ width: 120, height: 34 }} />
                </div>
              </div>
            ))
          ) : fetchError ? (
            <div className="card" style={{ textAlign: 'center', padding: 36 }}>
              <h3 style={{ color: '#DC2626' }}>Could Not Load Buses</h3>
              <p className="muted">{fetchError}</p>
              <button type="button" className="btn-primary" onClick={fetchBuses}>
                <RefreshCw size={15} /> Retry Search
              </button>
            </div>
          ) : filteredAndSorted.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 40 }}>
              <Bus size={38} color="#94A3B8" />
              <h3 style={{ marginTop: 10 }}>No Buses Available for These Criteria</h3>
              <p className="muted">
                {rawBuses.length > 0
                  ? `${rawBuses.length} schedule(s) found on this route, but your active filters hid them.`
                  : `No operator departures published for ${urlFrom} → ${urlTo} on ${urlDate}.`}
              </p>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 10, marginTop: 14 }}>
                {activeChips.length > 0 && (
                  <button type="button" className="btn-primary" onClick={clearAllFilters}>
                    Clear All Filters
                  </button>
                )}
                <button type="button" className="btn-outline" onClick={() => navigate('home')}>
                  Change Route / Date
                </button>
              </div>
            </div>
          ) : (
            filteredAndSorted.map((s) => (
              <div key={s.id} className="card" style={{ padding: 20 }}>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    gap: 14,
                    alignItems: 'flex-start',
                  }}
                >
                  {/* Operator & Bus Identity */}
                  <div style={{ minWidth: 220, flex: 1.2, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                    {s.busImages?.[0] && (
                      <div style={{ position: 'relative', flexShrink: 0 }}>
                        <img
                          src={s.busImages[0]}
                          alt={s.busName}
                          onClick={() => setPhotoPreviewUrl(s.busImages[0])}
                          style={{
                            width: 108,
                            height: 76,
                            objectFit: 'cover',
                            borderRadius: 10,
                            border: '1px solid var(--border)',
                            cursor: 'zoom-in',
                            display: 'block',
                          }}
                        />
                        {s.busImages.length > 1 && (
                          <span
                            style={{
                              position: 'absolute',
                              bottom: 4,
                              right: 4,
                              background: 'rgba(15,23,42,0.78)',
                              color: '#fff',
                              fontSize: 10,
                              fontWeight: 800,
                              padding: '1px 6px',
                              borderRadius: 99,
                            }}
                          >
                            +{s.busImages.length - 1}
                          </span>
                        )}
                      </div>
                    )}
                    <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 16.5 }}>{s.operator?.name}</strong>
                      {s.operator?.verified && (
                        <span className="pill green" style={{ fontSize: 10.5 }}>
                          <ShieldCheck size={11} /> Verified
                        </span>
                      )}
                      {s.liveTrackingEnabled && (
                        <span className="pill teal" style={{ fontSize: 10.5 }}>
                          <Navigation size={11} /> Live GPS
                        </span>
                      )}
                    </div>
                    <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>
                      {s.busName} ({s.busNumber}) • {s.busClass}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                      <span
                        style={{
                          background: '#DCFCE7',
                          color: '#166534',
                          padding: '2px 8px',
                          borderRadius: 6,
                          fontSize: 12,
                          fontWeight: 800,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        <Star size={12} fill="#166534" /> {s.operator?.rating || 4.8}
                      </span>
                      <span className="muted" style={{ fontSize: 12 }}>
                        ({s.operator?.reviewCount ?? 0} passenger reviews)
                      </span>
                    </div>
                    </div>
                  </div>

                  {/* Timings & Route */}
                  <div
                    style={{
                      flex: 1.4,
                      minWidth: 230,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 19, fontWeight: 800 }}>
                        {new Date(s.departureTime).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                      <div style={{ fontSize: 12, fontWeight: 700 }}>{s.origin}</div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        {s.originTerminal}
                      </div>
                    </div>

                    <div style={{ textAlign: 'center', flex: 1 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: '#64748B' }}>
                        <Clock size={11} style={{ verticalAlign: 'middle' }} />{' '}
                        {formatDuration(s.durationMinutes)}
                      </div>
                      <div style={{ height: 2, background: '#CBD5E1', margin: '6px 0' }} />
                      <div style={{ fontSize: 11, color: '#64748B' }}>
                        {s.stops?.length || 0} stop{(s.stops?.length || 0) === 1 ? '' : 's'}
                      </div>
                    </div>

                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 19, fontWeight: 800 }}>
                        {new Date(s.arrivalTime).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                      <div style={{ fontSize: 12, fontWeight: 700 }}>{s.destination}</div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        {s.destinationTerminal}
                      </div>
                    </div>
                  </div>

                  {/* Fare & CTA */}
                  <div style={{ minWidth: 160, textAlign: 'right' }}>
                    {s.specialOfferText && (
                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: 11,
                          fontWeight: 800,
                          color: '#B45309',
                          background: '#FEF3C7',
                          padding: '2px 8px',
                          borderRadius: 6,
                          marginBottom: 4,
                        }}
                      >
                        <Tag size={10} /> {s.specialOfferText}
                      </div>
                    )}
                    <div>
                      {s.originalPrice && s.originalPrice > s.price && (
                        <span
                          style={{
                            textDecoration: 'line-through',
                            color: '#94A3B8',
                            fontSize: 13,
                            marginRight: 6,
                          }}
                        >
                          {formatPrice(s.originalPrice, s.currency)}
                        </span>
                      )}
                      <strong style={{ fontSize: 22, color: '#0F766E' }}>
                        {formatPrice(s.price, s.currency)}
                      </strong>
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color: s.availableSeats <= 6 ? '#DC2626' : '#475569',
                        marginBottom: 10,
                      }}
                    >
                      {s.availableSeats}/{s.totalSeats} seats available
                    </div>
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ width: '100%' }}
                      onClick={() => handleSelectSeats(s)}
                    >
                      Select Seats →
                    </button>
                  </div>
                </div>

                {/* Amenities & Card Action Footer */}
                <div
                  style={{
                    marginTop: 14,
                    paddingTop: 12,
                    borderTop: '1px solid var(--border)',
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    {(s.amenities ?? []).map((am: string) => (
                      <span key={am} className="pill" style={{ fontSize: 11 }}>
                        {am}
                      </span>
                    ))}
                    {s.freeCancellation && (
                      <span className="pill green" style={{ fontSize: 11 }}>
                        <CheckCircle2 size={11} /> Free 24h+ Cancellation
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn-outline"
                      style={{ fontSize: 12 }}
                      onClick={() =>
                        setExpandedPointsId(expandedPointsId === s.id ? null : s.id)
                      }
                    >
                      <MapPin size={13} /> Boarding &amp; Dropping ({s.boardingPointDetails?.length || 1}/
                      {s.droppingPointDetails?.length || 1})
                    </button>
                    <button
                      type="button"
                      className="btn-outline"
                      style={{ fontSize: 12 }}
                      onClick={async () => {
                        if (previewSeatsFor?.scheduleId === s.id) {
                          setPreviewSeatsFor(null);
                          return;
                        }
                        const res = await webApi.getCustomerScheduleSeats(s.id, 'preview');
                        setPreviewSeatsFor({ scheduleId: s.id, seats: res.seats });
                      }}
                    >
                      {previewSeatsFor?.scheduleId === s.id ? 'Hide Preview' : 'View Seat Layout'}
                    </button>
                  </div>
                </div>

                {/* Expandable Boarding & Dropping Points Preview */}
                {expandedPointsId === s.id && (
                  <div
                    style={{
                      marginTop: 12,
                      padding: 12,
                      borderRadius: 12,
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border)',
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                      gap: 14,
                    }}
                  >
                    <div>
                      <strong style={{ fontSize: 12.5 }}>Boarding Points</strong>
                      {(s.boardingPointDetails ?? []).map((pt: any) => (
                        <div key={pt.name} style={{ fontSize: 12, marginTop: 6 }}>
                          <strong>{pt.name}</strong> •{' '}
                          {pt.time
                            ? new Date(pt.time).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''}
                          <div className="muted" style={{ fontSize: 11 }}>
                            {pt.landmark}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div>
                      <strong style={{ fontSize: 12.5 }}>Dropping Points</strong>
                      {(s.droppingPointDetails ?? []).map((pt: any) => (
                        <div key={pt.name} style={{ fontSize: 12, marginTop: 6 }}>
                          <strong>{pt.name}</strong> •{' '}
                          {pt.time
                            ? new Date(pt.time).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''}
                          <div className="muted" style={{ fontSize: 11 }}>
                            {pt.landmark}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Quick Live Seat Layout Preview */}
                {previewSeatsFor?.scheduleId === s.id && (
                  <div
                    style={{
                      marginTop: 12,
                      padding: 12,
                      borderRadius: 12,
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                      <strong style={{ fontSize: 12.5 }}>Live Seat Availability Preview</strong>
                      <span className="muted" style={{ fontSize: 11.5 }}>
                        Policy: {s.cancellationPolicy}
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {(previewSeatsFor?.seats || []).map((seat) => (
                        <span
                          key={seat.seatNumber}
                          style={{
                            padding: '3px 7px',
                            borderRadius: 6,
                            fontSize: 11,
                            fontWeight: 700,
                            background: seat.status === 'available' ? '#FFFFFF' : '#E2E8F0',
                            color: seat.status === 'available' ? '#0F766E' : '#94A3B8',
                            border: '1px solid #CBD5E1',
                          }}
                        >
                          {seat.seatNumber}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Mobile Filter Drawer */}
      {mobileFilterOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Bus filters"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.55)',
            zIndex: 1200,
            display: 'flex',
            justifyContent: 'flex-end',
          }}
          onClick={() => setMobileFilterOpen(false)}
        >
          <div
            style={{
              width: '88%',
              maxWidth: 360,
              background: 'var(--surface)',
              color: 'var(--text)',
              height: '100%',
              padding: 20,
              overflowY: 'auto',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <span style={{ fontWeight: 800, fontSize: 15 }}>Refine Results</span>
              <button
                type="button"
                aria-label="Close filters drawer"
                className="btn-outline"
                style={{ padding: '4px 8px' }}
                onClick={() => setMobileFilterOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            {renderFilterSidebarContent()}
            <button
              type="button"
              className="btn-primary"
              style={{ width: '100%', marginTop: 18 }}
              onClick={() => setMobileFilterOpen(false)}
            >
              Show {filteredAndSorted.length} Bus(es)
            </button>
          </div>
        </div>
      )}

      {photoPreviewUrl && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPhotoPreviewUrl(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.8)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 1300,
            padding: 20,
          }}
        >
          <img
            src={photoPreviewUrl}
            alt="Bus Photo"
            style={{ maxWidth: '92vw', maxHeight: '85vh', borderRadius: 14, objectFit: 'contain' }}
          />
        </div>
      )}
    </div>
  );
};
