import {
  Ban,
  CheckCircle2,
  DollarSign,
  Layers,
  Lock,
  UserCheck,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { type SeatLayoutItem, webApi } from '../api';

interface Props {
  schedule: any;
  currency: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotice: (msg: string) => void;
}

function getPriceTierColor(price: number, minP: number, maxP: number): string {
  if (maxP <= minP) return '#ECFDF5';
  const ratio = (price - minP) / (maxP - minP);
  if (ratio >= 0.75) return '#FEF3C7'; // VIP / highest amber
  if (ratio >= 0.45) return '#DBEAFE'; // Premium blue
  if (ratio >= 0.2) return '#E0E7FF'; // Mid indigo
  return '#ECFDF5'; // Base emerald soft
}

export const TripSeatManager: React.FC<Props> = ({
  schedule,
  currency,
  onClose,
  onSaved,
  onNotice,
}) => {
  const [seats, setSeats] = useState<SeatLayoutItem[]>([]);
  const [paxBooked, setPaxBooked] = useState<string[]>([]);
  const [blockedSeats, setBlockedSeats] = useState<string[]>([]);
  const [priceMap, setPriceMap] = useState<Record<string, number>>({});
  const [weekendPct, setWeekendPct] = useState<number>(
    schedule?.weekendSurchargePct ?? 0
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [activeDeck, setActiveDeck] = useState<'lower' | 'upper'>('lower');
  const [multiSelect, setMultiSelect] = useState(false);
  const [selectedSeats, setSelectedSeats] = useState<string[]>([]);
  const [seatPriceInput, setSeatPriceInput] = useState('');
  const [manualBlockInput, setManualBlockInput] = useState('');

  // Bulk Pricing State
  const [bulkDefaultPrice, setBulkDefaultPrice] = useState(String(schedule?.price ?? 150));
  const [bulkCategoryPrice, setBulkCategoryPrice] = useState('');
  const [bulkCategory, setBulkCategory] = useState<
    'window' | 'front' | 'sleeper' | 'upper_berth' | 'lower_berth'
  >('window');

  useEffect(() => {
    let active = true;
    setLoading(true);
    webApi
      .getScheduleSeatMap(schedule.id)
      .then((res) => {
        if (!active) return;
        setSeats(res.seats);
        setPaxBooked(res.passengerBookedSeats);
        setBlockedSeats(res.blockedSeats);
        setManualBlockInput(res.blockedSeats.join(', '));
        const pm: Record<string, number> = {};
        res.seats.forEach((s) => {
          pm[s.seatNumber] = s.price;
        });
        setPriceMap(pm);
        if (res.seats[0]) {
          setSelectedSeats([res.seats[0].seatNumber]);
          setSeatPriceInput(String(res.seats[0].price));
        }
      })
      .catch((err) => onNotice((err as Error).message))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [schedule.id, onNotice]);

  const hasUpperDeck = useMemo(
    () => seats.some((s) => s.deck === 'upper'),
    [seats]
  );
  const deckSeats = useMemo(
    () => seats.filter((s) => (s.deck ?? 'lower') === activeDeck),
    [seats, activeDeck]
  );

  const { minPrice, maxPrice } = useMemo(() => {
    const vals = Object.values(priceMap);
    if (!vals.length) return { minPrice: 0, maxPrice: 0 };
    return { minPrice: Math.min(...vals), maxPrice: Math.max(...vals) };
  }, [priceMap]);

  const rowsGrouped = useMemo(() => {
    const map: Record<number, SeatLayoutItem[]> = {};
    let maxC = 4;
    for (const s of deckSeats) {
      map[s.row] = map[s.row] ?? [];
      map[s.row].push(s);
      if (s.col > maxC) maxC = s.col;
    }
    const rowNums = Object.keys(map)
      .map(Number)
      .sort((a, b) => a - b);
    return { map, rowNums, maxCol: maxC };
  }, [deckSeats]);

  const paxSet = useMemo(() => new Set(paxBooked), [paxBooked]);
  const blockedSet = useMemo(() => new Set(blockedSeats), [blockedSeats]);

  const toggleSelectSeat = (seat: SeatLayoutItem) => {
    const num = seat.seatNumber;
    if (multiSelect) {
      setSelectedSeats((prev) =>
        prev.includes(num) ? prev.filter((x) => x !== num) : [...prev, num]
      );
    } else {
      setSelectedSeats([num]);
    }
    setSeatPriceInput(String(priceMap[num] ?? seat.price));
  };

  const applyPriceToSelected = () => {
    const val = Math.round(Number(seatPriceInput));
    if (Number.isNaN(val) || val <= 0) {
      onNotice('Enter a valid positive seat price.');
      return;
    }
    if (!selectedSeats.length) return;
    setPriceMap((prev) => {
      const next = { ...prev };
      selectedSeats.forEach((s) => {
        next[s] = val;
      });
      return next;
    });
    onNotice(`Staged ${currency} ${val} for ${selectedSeats.join(', ')}. Click Save Changes to sync.`);
  };

  const applyBulkAll = () => {
    const val = Math.round(Number(bulkDefaultPrice));
    if (Number.isNaN(val) || val <= 0) return;
    setPriceMap((prev) => {
      const next = { ...prev };
      seats.forEach((s) => {
        next[s.seatNumber] = val;
      });
      return next;
    });
  };

  const applyBulkByCategory = () => {
    const val = Math.round(Number(bulkCategoryPrice));
    if (Number.isNaN(val) || val <= 0) return;
    setPriceMap((prev) => {
      const next = { ...prev };
      seats.forEach((s) => {
        const match =
          (bulkCategory === 'window' && s.type === 'window') ||
          (bulkCategory === 'front' && s.row <= 2) ||
          (bulkCategory === 'sleeper' &&
            (s.cellType === 'sleeper_single' ||
              s.cellType === 'sleeper_double' ||
              s.type === 'sleeper')) ||
          (bulkCategory === 'upper_berth' &&
            (s.deck === 'upper' || s.type === 'upper_berth')) ||
          (bulkCategory === 'lower_berth' &&
            (s.deck !== 'upper' || s.type === 'lower_berth'));
        if (match) next[s.seatNumber] = val;
      });
      return next;
    });
  };

  const toggleBlockSelected = () => {
    const editable = selectedSeats.filter((s) => !paxSet.has(s));
    if (!editable.length) {
      onNotice('Booked passenger seats cannot be blocked or modified.');
      return;
    }
    const allAlreadyBlocked = editable.every((s) => blockedSet.has(s));
    const next = allAlreadyBlocked
      ? blockedSeats.filter((s) => !editable.includes(s))
      : Array.from(new Set([...blockedSeats, ...editable]));
    setBlockedSeats(next);
    setManualBlockInput(next.join(', '));
  };

  const applyManualBlockText = () => {
    const parsed = manualBlockInput
      .split(',')
      .map((x) => x.trim().toUpperCase())
      .filter((x) => x && !paxSet.has(x));
    const uniq = Array.from(new Set(parsed));
    setBlockedSeats(uniq);
    setManualBlockInput(uniq.join(', '));
  };

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      await webApi.updateScheduleSeatPrices(schedule.id, priceMap, weekendPct);
      await webApi.updateSeats(schedule.id, blockedSeats);
      onNotice(
        `Saved individual seat pricing (${currency} ${minPrice}–${maxPrice}) & ${blockedSeats.length} blocked seat(s) live to Customer App!`
      );
      await onSaved();
      onClose();
    } catch (err) {
      onNotice((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const inspectedSeat =
    selectedSeats.length === 1
      ? seats.find((s) => s.seatNumber === selectedSeats[0]) || null
      : null;

  return (
    <div className="modal-backdrop">
      <div className="modal-wide card">
        <div className="toolbar-line">
          <div>
            <h3>
              Seat Map, Individual Pricing &amp; Inventory — {schedule.busNumber} (
              {schedule.origin} → {schedule.destination})
            </h3>
            <p className="muted">
              Click any seat to inspect or edit price, multi-select for bulk pricing, or block/unblock available seats. Confirmed passenger seats remain protected.
            </p>
          </div>
          <button type="button" className="btn-outline" onClick={onClose}>
            <X size={15} /> Close
          </button>
        </div>

        {loading ? (
          <p className="muted">Loading trip seat configuration...</p>
        ) : (
          <div className="pricing-workspace">
            {/* Left/Center Visual Seat Matrix */}
            <div className="pricing-canvas">
              <div className="toolbar-line" style={{ marginBottom: 10 }}>
                <div className="chip-row">
                  <span className="pill green">
                    Avail: {seats.length - paxBooked.length - blockedSeats.length}
                  </span>
                  <span className="pill red">Booked: {paxBooked.length}</span>
                  <span className="pill amber">Blocked: {blockedSeats.length}</span>
                  <span className="pill">
                    Range: {currency} {minPrice} – {maxPrice}
                  </span>
                </div>

                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={multiSelect}
                    onChange={(e) => setMultiSelect(e.target.checked)}
                    style={{ width: 'auto' }}
                  />
                  <span>Multi-Select Seats</span>
                </label>
              </div>

              {hasUpperDeck && (
                <div className="deck-tabs">
                  <button
                    type="button"
                    className={`chip ${activeDeck === 'lower' ? 'active' : ''}`}
                    onClick={() => setActiveDeck('lower')}
                  >
                    <Layers size={13} /> Lower Deck
                  </button>
                  <button
                    type="button"
                    className={`chip ${activeDeck === 'upper' ? 'active' : ''}`}
                    onClick={() => setActiveDeck('upper')}
                  >
                    <Layers size={13} /> Upper Deck
                  </button>
                </div>
              )}

              <div className="bus-chassis">
                <div className="bus-windshield" />
                <div className="bus-cabin-head">
                  <span>{activeDeck.toUpperCase()} DECK SEAT PRICING MAP</span>
                  <span>Front Cabin</span>
                </div>

                <div className="trip-seat-rows">
                  {rowsGrouped.rowNums.map((rNum) => {
                    const rowSeats = rowsGrouped.map[rNum];
                    const colsIdx = Array.from(
                      { length: rowsGrouped.maxCol + 1 },
                      (_, i) => i
                    );
                    return (
                      <div
                        key={rNum}
                        className="bus-grid"
                        style={{
                          gridTemplateColumns: `repeat(${colsIdx.length}, minmax(68px, 1fr))`,
                        }}
                      >
                        {colsIdx.map((cIdx) => {
                          const seat = rowSeats.find((x) => x.col === cIdx);
                          if (!seat) {
                            return <div key={`gap-${rNum}-${cIdx}`} className="cell-aisle-gap" />;
                          }
                          const num = seat.seatNumber;
                          const isPax = paxSet.has(num);
                          const isBlocked = blockedSet.has(num) && !isPax;
                          const isSel = selectedSeats.includes(num);
                          const currentPrice = priceMap[num] ?? seat.price;
                          const bg = isPax
                            ? '#FEE2E2'
                            : isBlocked
                              ? '#FEF3C7'
                              : getPriceTierColor(currentPrice, minPrice, maxPrice);

                          return (
                            <button
                              type="button"
                              key={num}
                              onClick={() => toggleSelectSeat(seat)}
                              style={{ background: bg }}
                              className={`seat-price-btn ${isSel ? 'selected' : ''} ${
                                isPax ? 'pax-booked' : ''
                              }`}
                              title={
                                isPax
                                  ? `${num} — Booked by ${seat.passengerName || 'Passenger'} (${seat.bookingPnr || ''})`
                                  : isBlocked
                                    ? `${num} — Operator Blocked`
                                    : `${num} (${seat.type}) — ${currency} ${currentPrice}`
                              }
                            >
                              <div className="sp-top">
                                <strong>{num}</strong>
                                {isPax ? (
                                  <Lock size={11} color="#991B1B" />
                                ) : isBlocked ? (
                                  <Ban size={11} color="#92400E" />
                                ) : null}
                              </div>
                              <div className="sp-price">
                                {currency} {currentPrice}
                              </div>
                              <small className="sp-type">
                                {isPax
                                  ? seat.passengerName?.split(' ')[0] || 'Booked'
                                  : isBlocked
                                    ? 'Blocked'
                                    : seat.type.replace('_', ' ')}
                              </small>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right Inspector & Bulk Pricing */}
            <div className="pricing-sidebar">
              <div className="stat-box">
                <span className="stat-label">
                  Selected Seat{selectedSeats.length > 1 ? `s (${selectedSeats.length})` : ''}
                </span>
                <strong>{selectedSeats.join(', ') || 'None selected'}</strong>
                {inspectedSeat && (
                  <div className="muted" style={{ marginTop: 4 }}>
                    Type: {inspectedSeat.type.replace('_', ' ')} • Deck:{' '}
                    {(inspectedSeat.deck || 'lower').toUpperCase()}
                    {paxSet.has(inspectedSeat.seatNumber) && (
                      <div style={{ color: '#991B1B', fontWeight: 700, marginTop: 4 }}>
                        <UserCheck size={12} /> Booked by {inspectedSeat.passengerName} (
                        {inspectedSeat.bookingPnr})
                      </div>
                    )}
                  </div>
                )}

                <label className="mini-label" style={{ marginTop: 10 }}>
                  Individual Seat Price ({currency})
                </label>
                <div className="inline-edit">
                  <input
                    type="number"
                    value={seatPriceInput}
                    onChange={(e) => setSeatPriceInput(e.target.value)}
                    placeholder="Price"
                  />
                  <button type="button" onClick={applyPriceToSelected}>
                    <DollarSign size={13} /> Set Price
                  </button>
                </div>

                <button
                  type="button"
                  className="btn-outline"
                  style={{ width: '100%', marginTop: 8 }}
                  onClick={toggleBlockSelected}
                >
                  <Ban size={13} /> Block / Unblock Selected Seat(s)
                </button>
              </div>

              {/* Bulk & Category Pricing */}
              <div className="stat-box">
                <span className="stat-label">Bulk &amp; Category Pricing</span>
                <label className="mini-label" style={{ marginTop: 6 }}>
                  Default Fare All Seats ({currency})
                </label>
                <div className="inline-edit">
                  <input
                    type="number"
                    value={bulkDefaultPrice}
                    onChange={(e) => setBulkDefaultPrice(e.target.value)}
                  />
                  <button type="button" onClick={applyBulkAll}>
                    Apply All
                  </button>
                </div>

                <label className="mini-label" style={{ marginTop: 10 }}>
                  Category / Deck / Window Pricing
                </label>
                <select
                  value={bulkCategory}
                  onChange={(e) => setBulkCategory(e.target.value as any)}
                >
                  <option value="window">Window Seats</option>
                  <option value="front">Front / Priority Rows (1–2)</option>
                  <option value="sleeper">Sleeper Berths</option>
                  <option value="lower_berth">Lower Deck / Lower Berths</option>
                  <option value="upper_berth">Upper Deck / Upper Berths</option>
                </select>
                <div className="inline-edit" style={{ marginTop: 6 }}>
                  <input
                    type="number"
                    placeholder={`Category fare (${currency})`}
                    value={bulkCategoryPrice}
                    onChange={(e) => setBulkCategoryPrice(e.target.value)}
                  />
                  <button type="button" onClick={applyBulkByCategory}>
                    Apply
                  </button>
                </div>

                <label className="mini-label" style={{ marginTop: 10 }}>
                  Weekend Pricing Surcharge (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={weekendPct}
                  onChange={(e) => setWeekendPct(Number(e.target.value) || 0)}
                />
              </div>

              {/* Preserved Manual Block Input */}
              <div className="stat-box">
                <span className="stat-label">Manual Block / Unblock Seat Numbers</span>
                <div className="inline-edit" style={{ marginTop: 6 }}>
                  <input
                    placeholder="e.g. 1A, 1B, L2"
                    value={manualBlockInput}
                    onChange={(e) => setManualBlockInput(e.target.value)}
                  />
                  <button type="button" onClick={applyManualBlockText}>
                    Sync List
                  </button>
                </div>
              </div>

              <button
                type="button"
                className="btn-primary"
                style={{ width: '100%' }}
                disabled={saving}
                onClick={handleSaveAll}
              >
                <CheckCircle2 size={15} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                {saving ? 'Saving Live...' : 'Save Seat Prices & Blocks Live'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
