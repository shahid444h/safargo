import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Clock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { type SeatLayoutItem, webApi } from '../../api';
import { useCustomer } from './CustomerContext';

export const SeatSelectionPage: React.FC = () => {
  const { urlParams, draft, updateDraft, navigate, sessionId, formatPrice, showToast } = useCustomer();
  const isReturnLeg = urlParams.get('leg') === 'return' || draft.selectingLeg === 'return';
  const scheduleIdFromUrl = urlParams.get('scheduleId') || '';
  const schedule = isReturnLeg ? draft.returnSchedule || draft.schedule : draft.schedule;
  const targetScheduleId = scheduleIdFromUrl || schedule?.id || '';

  const [seats, setSeats] = useState<SeatLayoutItem[]>(
    isReturnLeg ? draft.returnSeatLayout || [] : draft.seatLayout || []
  );
  const [meta, setMeta] = useState<{
    rows?: number;
    cols?: number;
    hasUpperDeck?: boolean;
    layoutElements?: any[];
  }>(isReturnLeg ? draft.returnInteriorMeta || {} : draft.interiorMeta || {});
  const [deck, setDeck] = useState<'lower' | 'upper'>('lower');
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [photoLightboxUrl, setPhotoLightboxUrl] = useState<string | null>(null);
  const [selectedSeats, setSelectedSeats] = useState<string[]>(
    isReturnLeg ? draft.returnSelectedSeats || [] : draft.selectedSeats || []
  );
  const [loading, setLoading] = useState(true);
  const [locking, setLocking] = useState(false);
  const [error, setError] = useState('');

  const isHeldByOther = useCallback(
    (s: SeatLayoutItem) =>
      s.status === 'reserved' && !s.blockedByOperator && s.heldBySessionId !== sessionId,
    [sessionId]
  );

  const loadSeats = useCallback(async () => {
    if (!targetScheduleId) return;
    setLoading(true);
    setError('');
    try {
      const res = await webApi.getCustomerScheduleSeats(targetScheduleId, sessionId);
      setSeats(res.seats || []);
      const nextMeta = {
        rows: res.rows,
        cols: res.cols,
        hasUpperDeck: res.hasUpperDeck,
        layoutElements: res.layoutElements,
      };
      setMeta(nextMeta);
      setSelectedSeats((prev) =>
        prev.filter((label) => {
          const found = (res.seats || []).find((s) => s.seatNumber === label);
          return (
            found &&
            found.status !== 'booked' &&
            !found.blockedByOperator &&
            !isHeldByOther(found)
          );
        })
      );
      const mergedSchedule = {
        ...(schedule && schedule.id === targetScheduleId ? schedule : {}),
        ...(res.schedule || {}),
        operator: res.operator || schedule?.operator,
        operatorName: res.operator?.name || schedule?.operatorName || res.schedule?.operatorName,
      };
      updateDraft(
        isReturnLeg
          ? {
              returnSchedule: mergedSchedule,
              returnSeatLayout: res.seats || [],
              returnInteriorMeta: nextMeta,
            }
          : {
              schedule: mergedSchedule,
              seatLayout: res.seats || [],
              interiorMeta: nextMeta,
            }
      );
    } catch (e: any) {
      setError(e?.message || 'Unable to load real-time seat availability');
    } finally {
      setLoading(false);
    }
  }, [targetScheduleId, sessionId, isHeldByOther]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadSeats();
  }, [loadSeats]);

  const hasUpperDeck = useMemo(
    () => Boolean(meta.hasUpperDeck) || seats.some((s) => s.deck === 'upper'),
    [meta.hasUpperDeck, seats]
  );

  const visibleSeats = useMemo(() => {
    if (!hasUpperDeck) return seats;
    return seats.filter((s) => (s.deck || 'lower') === deck);
  }, [seats, hasUpperDeck, deck]);

  const maxRow = useMemo(() => Math.max(4, ...visibleSeats.map((s) => s.row || 0), 0), [visibleSeats]);
  const maxCol = useMemo(() => Math.max(4, ...visibleSeats.map((s) => s.col || 0), 0), [visibleSeats]);
  const gridCols = useMemo(() => Math.max(4, Math.min(8, maxCol + 1)), [maxCol]);

  const toggleSeat = (seat: SeatLayoutItem) => {
    if (seat.status === 'booked') {
      showToast(`Seat ${seat.seatNumber} is already booked.`);
      return;
    }
    if (seat.blockedByOperator) {
      showToast(`Seat ${seat.seatNumber} is blocked by operator.`);
      return;
    }
    if (isHeldByOther(seat)) {
      showToast(`Seat ${seat.seatNumber} is temporarily reserved by another traveler.`);
      return;
    }
    setSelectedSeats((prev) => {
      if (prev.includes(seat.seatNumber)) {
        return prev.filter((x) => x !== seat.seatNumber);
      }
      if (prev.length >= 6) {
        showToast('You can select up to 6 seats per online booking.');
        return prev;
      }
      return [...prev, seat.seatNumber];
    });
  };

  const selectedSeatObjects = useMemo(
    () =>
      selectedSeats
        .map((lbl) => seats.find((s) => s.seatNumber === lbl))
        .filter((s): s is SeatLayoutItem => Boolean(s)),
    [selectedSeats, seats]
  );

  const totalSeatFare = useMemo(
    () =>
      selectedSeatObjects.reduce(
        (sum, s) => sum + Number(s.price ?? schedule?.price ?? 0),
        0
      ),
    [selectedSeatObjects, schedule?.price]
  );

  const handleContinue = async () => {
    if (!schedule || selectedSeats.length === 0) return;

    // For round-trip outbound leg, save outbound seats & send user to choose ANY return bus
    if (draft.tripType === 'round-trip' && !isReturnLeg) {
      updateDraft({
        selectedSeats,
        seatLayout: seats,
        interiorMeta: meta,
        selectingLeg: 'return',
        boardingPoint:
          draft.boardingPoint ||
          schedule.boardingPoints?.[0] ||
          `${schedule.origin} Bus Terminal`,
        droppingPoint:
          draft.droppingPoint ||
          schedule.droppingPoints?.[0] ||
          `${schedule.destination} Central Point`,
      });
      showToast('Outbound seats saved! Now select your return journey bus.');
      navigate('results', {
        from: draft.searchTo,
        to: draft.searchFrom,
        date: draft.returnDate || draft.searchDate,
        leg: 'return',
      });
      return;
    }

    setLocking(true);
    setError('');
    try {
      if (draft.hold?.id) {
        try {
          await webApi.releaseCustomerHold(draft.hold.id);
        } catch {
          // ignore stale hold
        }
      }
      const outSeats = isReturnLeg ? draft.selectedSeats : selectedSeats;
      const retSeats = isReturnLeg ? selectedSeats : [];
      const res = await webApi.createCustomerHold({
        sessionId,
        scheduleId: draft.schedule.id,
        outboundSeats: outSeats,
        returnScheduleId: isReturnLeg ? schedule.id : undefined,
        returnSeats: retSeats.length ? retSeats : undefined,
      });

      const existingPassengers = draft.seatPassengers || [];
      const nextPassengers = outSeats.map((seat) => {
        const old = existingPassengers.find((p) => p.seat === seat);
        return (
          old || {
            seat,
            name: '',
            age: '',
            gender: 'M' as const,
            email: '',
            phone: '',
          }
        );
      });

      updateDraft({
        ...(isReturnLeg
          ? {
              returnSelectedSeats: selectedSeats,
              returnSeatLayout: seats,
              returnInteriorMeta: meta,
              returnBoardingPoint:
                draft.returnBoardingPoint ||
                schedule.boardingPoints?.[0] ||
                `${schedule.origin} Bus Terminal`,
              returnDroppingPoint:
                draft.returnDroppingPoint ||
                schedule.droppingPoints?.[0] ||
                `${schedule.destination} Central Point`,
            }
          : {
              selectedSeats,
              seatLayout: seats,
              interiorMeta: meta,
              boardingPoint:
                draft.boardingPoint ||
                schedule.boardingPoints?.[0] ||
                `${schedule.origin} Bus Terminal`,
              droppingPoint:
                draft.droppingPoint ||
                schedule.droppingPoints?.[0] ||
                `${schedule.destination} Central Point`,
            }),
        hold: res.hold,
        seatPassengers: nextPassengers,
      });
      showToast('Seats locked for 5 minutes. Select boarding & dropping points next.');
      navigate('boarding');
    } catch (e: any) {
      setError(e?.message || 'Selected seat is no longer available. Refreshing seat map...');
      await loadSeats();
    } finally {
      setLocking(false);
    }
  };

  if (!schedule) {
    return (
      <div style={{ maxWidth: 820, margin: '48px auto', padding: '0 20px', textAlign: 'center' }}>
        <div className="card" style={{ padding: 36 }}>
          {loading ? (
            <p style={{ margin: 0, color: 'var(--text-muted)' }}>Loading live trip & seat layout...</p>
          ) : (
            <>
              <h3 style={{ marginTop: 0 }}>{error || 'No trip selected'}</h3>
              <button className="btn-primary" onClick={() => navigate('home')}>
                Search Buses
              </button>
            </>
          )}
        </div>
      </div>
    );
  }
  const currencyCode = schedule.currency || 'INR';
  const busPhotos: string[] = Array.isArray(schedule.busImages) ? schedule.busImages : [];
  const featuredPhoto = busPhotos[activePhotoIdx] || busPhotos[0];

  return (
    <div style={{ maxWidth: 1200, margin: '24px auto', padding: '0 20px 60px' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 18,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            className="btn-outline"
            onClick={() =>
              navigate('results', {
                from: draft.searchFrom,
                to: draft.searchTo,
                date: draft.searchDate,
              })
            }
          >
            <ArrowLeft size={16} /> Back to Buses
          </button>
          <div>
            <h2 style={{ margin: 0, fontSize: 22 }}>
              {isReturnLeg ? 'Return Seats' : 'Select Your Seats'} • {schedule.operatorName}
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
              {schedule.origin} → {schedule.destination} • {schedule.busType} •{' '}
              {new Date(schedule.departureTime).toLocaleString([], {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </p>
          </div>
        </div>
        <button className="btn-outline" onClick={loadSeats} disabled={loading}>
          <RefreshCw size={15} /> Refresh Real-Time Seats
        </button>
      </div>

      {error && (
        <div
          className="card"
          style={{
            marginBottom: 16,
            padding: 14,
            background: '#fef2f2',
            borderColor: '#fecaca',
            color: '#b91c1c',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <AlertCircle size={18} />
          <span style={{ fontSize: 13, fontWeight: 600 }}>{error}</span>
        </div>
      )}

      <div className="results-grid-shell">
        <div className="card" style={{ padding: 20, minWidth: 0 }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 12,
              paddingBottom: 14,
              borderBottom: '1px solid var(--border)',
              marginBottom: 16,
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            <LegendChip color="#ffffff" border="#0f766e" label="Available" />
            <LegendChip color="#0f766e" border="#0f766e" text="#ffffff" label="Selected" />
            <LegendChip color="#fdf2f8" border="#db2777" text="#be185d" label="Ladies Only" />
            <LegendChip color="#e2e8f0" border="#cbd5e1" text="#64748b" label="Booked" />
            <LegendChip color="#fef3c7" border="#f59e0b" text="#b45309" label="Held (Other)" />
            <LegendChip color="#f1f5f9" border="#94a3b8" text="#475569" label="Blocked" />
          </div>

          {hasUpperDeck && (
            <div style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
              <button
                className={deck === 'lower' ? 'btn-primary' : 'btn-outline'}
                onClick={() => setDeck('lower')}
              >
                Lower Deck
              </button>
              <button
                className={deck === 'upper' ? 'btn-primary' : 'btn-outline'}
                onClick={() => setDeck('upper')}
              >
                Upper Deck (Sleeper)
              </button>
            </div>
          )}

          {loading ? (
            <div style={{ padding: 60, textAlign: 'center', color: 'var(--text-muted)' }}>
              Loading live coach configuration...
            </div>
          ) : (
            <div
              style={{
                border: '2px solid #cbd5e1',
                borderRadius: 20,
                padding: 18,
                background: '#f8fafc',
                maxWidth: 540,
                width: '100%',
                overflowX: 'auto',
                margin: '0 auto',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingBottom: 12,
                  marginBottom: 14,
                  borderBottom: '2px dashed #cbd5e1',
                  fontSize: 12,
                  fontWeight: 700,
                  color: '#475569',
                }}
              >
                <span className="pill" style={{ background: '#e2e8f0', color: '#0f172a' }}>
                  🚪 Front Door / Boarding
                </span>
                <span className="pill" style={{ background: '#0f172a', color: '#fff' }}>
                  🛞 Driver
                </span>
              </div>

              <div style={{ display: 'grid', gap: 8, minWidth: 'max-content' }}>
                {Array.from({ length: maxRow + 1 }).map((_, rIdx) => {
                  const rowSeats = visibleSeats.filter(
                    (s) => (s.row ?? Math.floor(seats.indexOf(s) / gridCols)) === rIdx
                  );
                  if (rowSeats.length === 0) return null;
                  return (
                    <div
                      key={rIdx}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: `repeat(${gridCols}, minmax(48px, 1fr))`,
                        gap: 8,
                        alignItems: 'center',
                      }}
                    >
                      {Array.from({ length: gridCols }).map((__, cIdx) => {
                        const seat = rowSeats.find(
                          (s) => (s.col ?? rowSeats.indexOf(s)) === cIdx
                        );
                        if (!seat) {
                          return <div key={cIdx} style={{ height: 52 }} />;
                        }
                        const isSelected = selectedSeats.includes(seat.seatNumber);
                        const heldOther = isHeldByOther(seat);
                        const isBlocked = Boolean(seat.blockedByOperator);
                        const isUnavailable =
                          seat.status === 'booked' || isBlocked || heldOther;
                        const isLadies = Boolean(seat.ladiesOnly);
                        const priceVal = Number(seat.price ?? schedule.price ?? 0);

                        let bg = '#ffffff';
                        let borderColor = '#0f766e';
                        let color = '#0f172a';
                        if (isSelected) {
                          bg = '#0f766e';
                          borderColor = '#065f46';
                          color = '#ffffff';
                        } else if (seat.status === 'booked') {
                          bg = '#e2e8f0';
                          borderColor = '#cbd5e1';
                          color = '#64748b';
                        } else if (isBlocked) {
                          bg = '#f1f5f9';
                          borderColor = '#94a3b8';
                          color = '#64748b';
                        } else if (heldOther) {
                          bg = '#fef3c7';
                          borderColor = '#f59e0b';
                          color = '#92400e';
                        } else if (isLadies) {
                          bg = '#fdf2f8';
                          borderColor = '#db2777';
                          color = '#9d174d';
                        }

                        const isSleeper =
                          seat.cellType === 'sleeper_single' ||
                          seat.cellType === 'sleeper_double' ||
                          seat.type === 'sleeper' ||
                          seat.type === 'upper_berth' ||
                          seat.type === 'lower_berth';

                        return (
                          <button
                            key={seat.seatNumber}
                            type="button"
                            disabled={isUnavailable}
                            onClick={() => toggleSeat(seat)}
                            title={`Seat ${seat.seatNumber} • ${formatPrice(priceVal, currencyCode)} • ${
                              isLadies ? 'Ladies Preferred' : seat.status
                            }`}
                            style={{
                              height: isSleeper ? 68 : 54,
                              borderRadius: 10,
                              border: `2px solid ${borderColor}`,
                              background: bg,
                              color,
                              cursor: isUnavailable ? 'not-allowed' : 'pointer',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              justifyContent: 'center',
                              padding: '4px 2px',
                              transition: 'all 0.15s ease',
                              fontWeight: 800,
                              fontSize: 12,
                            }}
                          >
                            <span>{seat.seatNumber}</span>
                            <span style={{ fontSize: 10, opacity: isSelected ? 0.95 : 0.78, fontWeight: 700 }}>
                              {isUnavailable
                                ? seat.status === 'booked'
                                  ? 'Sold'
                                  : heldOther
                                  ? 'Held'
                                  : 'Blocked'
                                : formatPrice(priceVal, currencyCode)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <aside className="card" style={{ padding: 20, position: 'sticky', top: 82 }}>
          <h3 style={{ marginTop: 0, fontSize: 18 }}>Seat Summary</h3>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
            <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>
              {schedule.origin} → {schedule.destination}
            </div>
            <div>Bus No: {schedule.busNumber || 'Standard Express'}</div>
          </div>

          {selectedSeatObjects.length === 0 ? (
            <div
              style={{
                padding: 20,
                borderRadius: 12,
                background: 'var(--surface-soft)',
                border: '1px dashed var(--border)',
                textAlign: 'center',
                fontSize: 13,
                color: 'var(--text-muted)',
              }}
            >
              Tap one or more available seats from the coach layout to reserve them.
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
              {selectedSeatObjects.map((s) => (
                <div
                  key={s.seatNumber}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '8px 12px',
                    borderRadius: 10,
                    background: 'var(--surface-soft)',
                    fontSize: 13,
                  }}
                >
                  <div>
                    <strong>Seat {s.seatNumber}</strong>
                    <span style={{ color: 'var(--text-muted)', marginLeft: 6, fontSize: 12 }}>
                      ({s.deck || 'lower'} • {s.type?.replace('_', ' ') || 'seater'})
                    </span>
                  </div>
                  <strong>{formatPrice(Number(s.price ?? schedule.price ?? 0), currencyCode)}</strong>
                </div>
              ))}
            </div>
          )}

          <div
            style={{
              borderTop: '1px solid var(--border)',
              paddingTop: 14,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 14,
            }}
          >
            <span style={{ fontSize: 14, fontWeight: 600 }}>Seat Fare Subtotal</span>
            <span style={{ fontSize: 22, fontWeight: 900, color: 'var(--primary)' }}>
              {formatPrice(totalSeatFare, currencyCode)}
            </span>
          </div>

          <button
            className="btn-primary"
            style={{ width: '100%', justifyContent: 'center', padding: '13px 16px' }}
            disabled={selectedSeats.length === 0 || locking}
            onClick={handleContinue}
          >
            {locking
              ? 'Locking Seats Atomically...'
              : `Continue to Boarding & Dropping (${selectedSeats.length})`}
            <ArrowRight size={16} />
          </button>

          <div
            style={{
              marginTop: 12,
              display: 'grid',
              gap: 6,
              fontSize: 12,
              color: 'var(--text-muted)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Clock size={13} color="#0f766e" /> Seats are held for 5 minutes once you continue.
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={13} color="#0f766e" /> Double-booking protection via atomic reservation lock.
            </div>
            {schedule.freeCancellation && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={13} color="#0f766e" /> 100% Free cancellation 24h+ before departure.
              </div>
            )}
          </div>

          {busPhotos.length > 0 && (
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
              <div style={{ fontSize: 11.5, fontWeight: 800, color: '#0f766e', marginBottom: 8 }}>
                Coach Photos ({busPhotos.length})
              </div>
              {featuredPhoto && (
                <img
                  src={featuredPhoto}
                  alt={schedule.busName || 'SafarGo Coach'}
                  onClick={() => setPhotoLightboxUrl(featuredPhoto)}
                  style={{
                    width: '100%',
                    height: 140,
                    objectFit: 'cover',
                    borderRadius: 12,
                    border: '1px solid var(--border)',
                    cursor: 'zoom-in',
                    display: 'block',
                  }}
                />
              )}
              {busPhotos.length > 1 && (
                <div style={{ display: 'flex', gap: 6, marginTop: 6, overflowX: 'auto' }}>
                  {busPhotos.map((src, idx) => (
                    <img
                      key={idx}
                      src={src}
                      alt={`Coach photo ${idx + 1}`}
                      onClick={() => setActivePhotoIdx(idx)}
                      style={{
                        width: 48,
                        height: 36,
                        objectFit: 'cover',
                        borderRadius: 6,
                        cursor: 'pointer',
                        border: idx === activePhotoIdx ? '2px solid #0f766e' : '1px solid var(--border)',
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {photoLightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPhotoLightboxUrl(null)}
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
            src={photoLightboxUrl}
            alt="Coach Preview"
            style={{ maxWidth: '92vw', maxHeight: '85vh', borderRadius: 14, objectFit: 'contain' }}
          />
        </div>
      )}
    </div>
  );
};

const LegendChip: React.FC<{
  color: string;
  border: string;
  text?: string;
  label: string;
}> = ({ color, border, text = '#0f172a', label }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
    <span
      style={{
        width: 16,
        height: 16,
        borderRadius: 4,
        background: color,
        border: `2px solid ${border}`,
        display: 'inline-block',
        color: text,
      }}
    />
    <span>{label}</span>
  </span>
);
