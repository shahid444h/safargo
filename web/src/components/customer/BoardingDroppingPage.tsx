import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Clock, MapPin, Navigation } from 'lucide-react';
import { useCustomer } from './CustomerContext';

export const BoardingDroppingPage: React.FC = () => {
  const { draft, updateDraft, navigate, formatPrice, holdSecondsLeft, showToast } = useCustomer();
  const schedule = draft.schedule;

  const boardingList = useMemo(() => {
    if (!schedule) return [];
    if (Array.isArray(schedule.boardingPointDetails) && schedule.boardingPointDetails.length > 0) {
      return schedule.boardingPointDetails;
    }
    const pts: string[] =
      Array.isArray(schedule.boardingPoints) && schedule.boardingPoints.length > 0
        ? schedule.boardingPoints
        : [`${schedule.origin} Central Bus Stand`];
    return pts.map((name, idx) => ({
      name,
      address: `${name}, ${schedule.origin} Transit Zone`,
      landmark: idx === 0 ? 'Main Highway Boarding Bay 1' : `Pickup Stop #${idx + 1}`,
      timeOffsetMins: idx * 20,
      distanceLabel: idx === 0 ? 'City Center' : `${idx * 4.5} km from hub`,
    }));
  }, [schedule]);

  const droppingList = useMemo(() => {
    if (!schedule) return [];
    if (Array.isArray(schedule.droppingPointDetails) && schedule.droppingPointDetails.length > 0) {
      return schedule.droppingPointDetails;
    }
    const pts: string[] =
      Array.isArray(schedule.droppingPoints) && schedule.droppingPoints.length > 0
        ? schedule.droppingPoints
        : [`${schedule.destination} Central Bus Stand`];
    return pts.map((name, idx) => ({
      name,
      address: `${name}, ${schedule.destination}`,
      landmark: idx === 0 ? 'Arrival Terminal Bay' : `Drop Point #${idx + 1}`,
      timeOffsetMins: idx * 15,
      distanceLabel: idx === 0 ? 'Main Destination Hub' : `${idx * 3.8} km from arrival`,
    }));
  }, [schedule]);

  const preferredBoard = useMemo(() => {
    const raw = (draft.searchFrom || '').trim();
    if (raw.includes(' - ') && !/-\s*All Stops$/i.test(raw)) {
      const target = raw.split(' - ').slice(1).join(' - ').trim().toLowerCase();
      const hit = boardingList.find((b: any) => b.name.toLowerCase().includes(target));
      if (hit) return hit.name;
    }
    return draft.boardingPoint || boardingList[0]?.name || '';
  }, [draft.searchFrom, draft.boardingPoint, boardingList]);

  const preferredDrop = useMemo(() => {
    const raw = (draft.searchTo || '').trim();
    if (raw.includes(' - ') && !/-\s*All Stops$/i.test(raw)) {
      const target = raw.split(' - ').slice(1).join(' - ').trim().toLowerCase();
      const hit = droppingList.find((d: any) => d.name.toLowerCase().includes(target));
      if (hit) return hit.name;
    }
    return draft.droppingPoint || droppingList[0]?.name || '';
  }, [draft.searchTo, draft.droppingPoint, droppingList]);

  const [boardingPoint, setBoardingPoint] = useState(preferredBoard);
  const [droppingPoint, setDroppingPoint] = useState(preferredDrop);

  if (!schedule) return null;

  const depMs = new Date(schedule.departureTime).getTime();
  const arrMs = new Date(schedule.arrivalTime).getTime();
  const currencyCode = schedule.currency || 'INR';

  const seatSubtotal = draft.selectedSeats.reduce((sum, label) => {
    const found = draft.seatLayout.find((s) => s.seatNumber === label);
    return sum + Number(found?.price ?? schedule.price ?? 0);
  }, 0);

  const handleContinue = () => {
    if (!boardingPoint || !droppingPoint) {
      showToast('Please select both a boarding point and a dropping point.');
      return;
    }
    updateDraft({ boardingPoint, droppingPoint });
    navigate('passengers');
  };

  return (
    <div style={{ maxWidth: 1180, margin: '24px auto', padding: '0 20px 60px' }}>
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
          <button className="btn-outline" onClick={() => navigate('seats')}>
            <ArrowLeft size={16} /> Back to Seats
          </button>
          <div>
            <h2 style={{ margin: 0, fontSize: 22 }}>Boarding & Dropping Points</h2>
            <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
              Choose exact pickup & drop-off hubs validated against {schedule.operatorName}’s live route
            </p>
          </div>
        </div>
        {holdSecondsLeft > 0 && (
          <span className="pill" style={{ background: '#fef3c7', color: '#b45309' }}>
            <Clock size={14} /> Hold active: {Math.floor(holdSecondsLeft / 60)}:
            {String(holdSecondsLeft % 60).padStart(2, '0')}
          </span>
        )}
      </div>

      <div className="results-grid-shell">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
          {/* Boarding Points */}
          <div className="card" style={{ padding: 18 }}>
            <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Navigation size={18} color="#0f766e" /> Boarding Points ({schedule.origin})
            </h3>
            <div style={{ display: 'grid', gap: 10 }}>
              {boardingList.map((pt: any) => {
                const selected = boardingPoint === pt.name;
                const timeStr = new Date(depMs + (pt.timeOffsetMins || 0) * 60000).toLocaleTimeString(
                  [],
                  { hour: '2-digit', minute: '2-digit' }
                );
                return (
                  <label
                    key={pt.name}
                    style={{
                      display: 'grid',
                      gap: 4,
                      padding: 14,
                      borderRadius: 12,
                      border: `2px solid ${selected ? '#0f766e' : 'var(--border)'}`,
                      background: selected ? '#f0fdfa' : 'transparent',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
                        <input
                          type="radio"
                          name="boardingPt"
                          checked={selected}
                          onChange={() => setBoardingPoint(pt.name)}
                        />
                        {pt.name}
                      </span>
                      <span className="pill" style={{ background: '#0f172a', color: '#fff' }}>
                        {timeStr}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', paddingLeft: 24 }}>
                      <div>{pt.address}</div>
                      {pt.landmark && <div>Landmark: {pt.landmark}</div>}
                      {pt.distanceLabel && (
                        <div style={{ color: '#0f766e', fontWeight: 600 }}>{pt.distanceLabel}</div>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Dropping Points */}
          <div className="card" style={{ padding: 18 }}>
            <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <MapPin size={18} color="#e11d48" /> Dropping Points ({schedule.destination})
            </h3>
            <div style={{ display: 'grid', gap: 10 }}>
              {droppingList.map((pt: any) => {
                const selected = droppingPoint === pt.name;
                const timeStr = new Date(arrMs + (pt.timeOffsetMins || 0) * 60000).toLocaleTimeString(
                  [],
                  { hour: '2-digit', minute: '2-digit' }
                );
                return (
                  <label
                    key={pt.name}
                    style={{
                      display: 'grid',
                      gap: 4,
                      padding: 14,
                      borderRadius: 12,
                      border: `2px solid ${selected ? '#0f766e' : 'var(--border)'}`,
                      background: selected ? '#f0fdfa' : 'transparent',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
                        <input
                          type="radio"
                          name="droppingPt"
                          checked={selected}
                          onChange={() => setDroppingPoint(pt.name)}
                        />
                        {pt.name}
                      </span>
                      <span className="pill" style={{ background: '#334155', color: '#fff' }}>
                        {timeStr}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', paddingLeft: 24 }}>
                      <div>{pt.address}</div>
                      {pt.landmark && <div>Landmark: {pt.landmark}</div>}
                      {pt.distanceLabel && (
                        <div style={{ color: '#0f766e', fontWeight: 600 }}>{pt.distanceLabel}</div>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        {/* Summary Side */}
        <aside className="card" style={{ padding: 20, position: 'sticky', top: 82 }}>
          <h3 style={{ marginTop: 0 }}>Journey Summary</h3>
          <div style={{ display: 'grid', gap: 8, fontSize: 13, marginBottom: 16 }}>
            <div>
              <strong>Operator:</strong> {schedule.operatorName}
            </div>
            <div>
              <strong>Selected Seats:</strong> {draft.selectedSeats.join(', ')}
            </div>
            <div>
              <strong>Boarding:</strong> {boardingPoint || 'Select point'}
            </div>
            <div>
              <strong>Dropping:</strong> {droppingPoint || 'Select point'}
            </div>
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10, display: 'flex', justifyContent: 'space-between' }}>
              <span>Seat Total</span>
              <strong style={{ fontSize: 18, color: 'var(--primary)' }}>
                {formatPrice(seatSubtotal, currencyCode)}
              </strong>
            </div>
          </div>
          <button
            className="btn-primary"
            style={{ width: '100%', justifyContent: 'center', padding: '13px 16px' }}
            onClick={handleContinue}
          >
            Continue to Passenger Details <ArrowRight size={16} />
          </button>
        </aside>
      </div>
    </div>
  );
};
