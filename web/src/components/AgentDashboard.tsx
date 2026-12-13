import {
  Bus,
  CalendarClock,
  ClipboardCopy,
  Grid,
  Printer,
  QrCode,
  RefreshCw,
  TicketCheck,
} from 'lucide-react';
import QRCode from 'qrcode';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getAgentToken, setAgentToken, webApi, type SeatLayoutItem } from '../api';

type AgentSection = 'book' | 'vault';

const QrThumb: React.FC<{ payload: string; size?: number }> = ({ payload, size = 140 }) => {
  const [dataUrl, setDataUrl] = useState<string>('');
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(payload, { width: size, margin: 1 })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [payload, size]);

  if (!dataUrl) {
    return (
      <div
        style={{
          width: size,
          height: size,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#F1F5F9',
          borderRadius: 8,
          fontSize: 11,
          color: '#64748B',
        }}
      >
        Generating QR...
      </div>
    );
  }
  return (
    <img
      src={dataUrl}
      alt="Seat QR"
      width={size}
      height={size}
      style={{ borderRadius: 8, border: '1px solid #E2E8F0', background: '#FFFFFF' }}
    />
  );
};

export const AgentDashboard: React.FC = () => {
  const [token, setTokenState] = useState<string | null>(getAgentToken());
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [loginId, setLoginId] = useState('');
  const [loginPw, setLoginPw] = useState('');
  const [regForm, setRegForm] = useState({
    agencyName: '',
    agencyCode: '',
    contactName: '',
    email: '',
    phone: '+91 ',
    licenseNumber: '',
    password: '',
  });
  const [authError, setAuthError] = useState('');

  const [agent, setAgent] = useState<any | null>(null);
  const [schedules, setSchedules] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [section, setSection] = useState<AgentSection>('book');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);

  // Search filters
  const [originFilter, setOriginFilter] = useState('');
  const [destFilter, setDestFilter] = useState('');
  const [onlyEligible3Days, setOnlyEligible3Days] = useState(true);

  // Booking workspace for selected trip
  const [selectedSchedule, setSelectedSchedule] = useState<any | null>(null);
  const [seatMap, setSeatMap] = useState<SeatLayoutItem[]>([]);
  const [selectedSeats, setSelectedSeats] = useState<string[]>([]);
  const [bookWholeBus, setBookWholeBus] = useState(false);
  const [packageName, setPackageName] = useState('');
  const [seatPaxNames, setSeatPaxNames] = useState<Record<string, string>>({});
  const [bookingBusy, setBookingBusy] = useState(false);

  // Active QR distribution drawer/modal
  const [activeVaultBooking, setActiveVaultBooking] = useState<any | null>(null);

  const loadAgentWorkspace = useCallback(async () => {
    if (!getAgentToken()) return;
    setLoading(true);
    try {
      const data = await webApi.getAgentMe();
      setAgent(data.agent);
      setSchedules(data.schedules);
      setBookings(data.bookings);
    } catch {
      setAgentToken(null);
      setTokenState(null);
      setAgent(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAgentWorkspace();
  }, [loadAgentWorkspace, token]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const openScheduleSeats = async (sch: any) => {
    try {
      const res = await webApi.getAgentScheduleSeats(sch.id);
      setSelectedSchedule({ ...sch, hoursToDeparture: res.hoursToDeparture, agentEligible3Days: res.agentEligible3Days });
      setSeatMap(res.seats);
      setSelectedSeats([]);
      setBookWholeBus(false);
      setSeatPaxNames({});
    } catch (err) {
      setNotice((err as Error).message);
    }
  };

  const filteredSchedules = useMemo(() => {
    return schedules.filter((s) => {
      if (onlyEligible3Days && !s.agentEligible3Days) return false;
      if (originFilter && !s.origin.toLowerCase().includes(originFilter.trim().toLowerCase())) {
        return false;
      }
      if (destFilter && !s.destination.toLowerCase().includes(destFilter.trim().toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [schedules, onlyEligible3Days, originFilter, destFilter]);

  const effectiveSeats = useMemo(() => {
    if (bookWholeBus) {
      return seatMap.filter((s) => s.status === 'available').map((s) => s.seatNumber);
    }
    return selectedSeats;
  }, [bookWholeBus, seatMap, selectedSeats]);

  const estimatedTotal = useMemo(() => {
    return effectiveSeats.reduce((sum, num) => {
      const seat = seatMap.find((s) => s.seatNumber === num);
      return sum + (seat?.price ?? selectedSchedule?.price ?? 0);
    }, 0);
  }, [effectiveSeats, seatMap, selectedSchedule]);

  if (!token || !agent) {
    return (
      <div className="auth-screen">
        <div className="auth-card" style={{ maxWidth: 500 }}>
          <div className="brand-wrap" style={{ borderBottomColor: '#E2E8F0' }}>
            <div className="logo-mark">AG</div>
            <div>
              <h1 style={{ color: '#0F172A' }}>SafarGo Travel Agency Portal</h1>
              <span style={{ color: '#64748B' }}>
                Group Bookings, Whole-Bus Charter &amp; Per-Seat QR Distribution (/agent)
              </span>
            </div>
          </div>

          <div className="notice" style={{ background: '#F0FDFA', borderColor: '#99F6E4', color: '#0F766E' }}>
            <strong>Agency Booking Policy:</strong> Book multiple seats or charter an entire bus at least{' '}
            <strong>3 days (72h) in advance</strong>. One unique QR code is issued per seat inside your agency vault.
          </div>

          {authError && (
            <div className="notice" style={{ background: '#FEE2E2', color: '#991B1B', borderColor: '#FCA5A5' }}>
              {authError}
            </div>
          )}

          <div className="tabs" style={{ marginBottom: 14 }}>
            <button
              type="button"
              className={`tab-btn ${authMode === 'login' ? 'active' : ''}`}
              onClick={() => setAuthMode('login')}
            >
              Agency Sign In
            </button>
            <button
              type="button"
              className={`tab-btn ${authMode === 'register' ? 'active' : ''}`}
              onClick={() => setAuthMode('register')}
            >
              Register Agency
            </button>
          </div>

          {authMode === 'login' ? (
            <form
              className="form-card"
              onSubmit={async (e) => {
                e.preventDefault();
                setAuthError('');
                try {
                  const res = await webApi.loginAgent(loginId, loginPw);
                  setAgentToken(res.token);
                  setTokenState(res.token);
                  setAgent(res.agent);
                } catch (err) {
                  setAuthError((err as Error).message);
                }
              }}
            >
              <label className="mini-label">Agency Email or Agency Code</label>
              <input
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="tours@alharamain.sa"
                required
              />
              <label className="mini-label">Password</label>
              <input
                type="password"
                value={loginPw}
                onChange={(e) => setLoginPw(e.target.value)}
                placeholder="Enter agency password"
                required
              />
              <button type="submit" className="btn-primary">
                Sign In to Agency Portal
              </button>
            </form>
          ) : (
            <form
              className="form-card"
              onSubmit={async (e) => {
                e.preventDefault();
                setAuthError('');
                try {
                  const res = await webApi.registerAgent(regForm);
                  setAgentToken(res.token);
                  setTokenState(res.token);
                  setAgent(res.agent);
                } catch (err) {
                  setAuthError((err as Error).message);
                }
              }}
            >
              <div className="row-2">
                <div>
                  <label className="mini-label">Travel Agency Name</label>
                  <input
                    value={regForm.agencyName}
                    onChange={(e) => setRegForm({ ...regForm, agencyName: e.target.value })}
                    placeholder="Al Haramain Tours"
                    required
                  />
                </div>
                <div>
                  <label className="mini-label">Agency Code</label>
                  <input
                    value={regForm.agencyCode}
                    onChange={(e) => setRegForm({ ...regForm, agencyCode: e.target.value })}
                    placeholder="ALHT"
                    required
                  />
                </div>
              </div>
              <div className="row-2">
                <div>
                  <label className="mini-label">Primary Contact Name</label>
                  <input
                    value={regForm.contactName}
                    onChange={(e) => setRegForm({ ...regForm, contactName: e.target.value })}
                    placeholder="Tariq Al-Otaibi"
                    required
                  />
                </div>
                <div>
                  <label className="mini-label">Agency Phone</label>
                  <input
                    value={regForm.phone}
                    onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })}
                    placeholder="+91 98765 43210"
                    required
                  />
                </div>
              </div>
              <div className="row-2">
                <div>
                  <label className="mini-label">Business Email</label>
                  <input
                    type="email"
                    value={regForm.email}
                    onChange={(e) => setRegForm({ ...regForm, email: e.target.value })}
                    placeholder="bookings@agency.sa"
                    required
                  />
                </div>
                <div>
                  <label className="mini-label">Tourism License #</label>
                  <input
                    value={regForm.licenseNumber}
                    onChange={(e) => setRegForm({ ...regForm, licenseNumber: e.target.value })}
                    placeholder="MT-KSA-2040"
                    required
                  />
                </div>
              </div>
              <label className="mini-label">Password (min 4 chars)</label>
              <input
                type="password"
                value={regForm.password}
                onChange={(e) => setRegForm({ ...regForm, password: e.target.value })}
                required
              />
              <button type="submit" className="btn-primary">
                Create Travel Agency Account
              </button>
            </form>
          )}

          <div style={{ marginTop: 14, textAlign: 'center', fontSize: 12, color: '#64748B' }}>
            <a href="/" style={{ color: '#0F766E', fontWeight: 700, textDecoration: 'none' }}>
              Bus Operator Portal
            </a>{' '}
            •{' '}
            <a href="/admin" style={{ color: '#0F766E', fontWeight: 700, textDecoration: 'none' }}>
              Admin Control Tower
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="saas-layout">
      {notice && (
        <div className="toast-banner">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice('')}
            style={{ background: 'transparent', border: 'none', color: '#94A3B8', cursor: 'pointer' }}
          >
            ✕
          </button>
        </div>
      )}

      <aside className="sidebar">
        <div className="brand-wrap">
          <div className="logo-mark">{agent.agencyCode}</div>
          <div>
            <h1>{agent.agencyName}</h1>
            <span>Travel Agency Portal</span>
          </div>
        </div>

        <nav className="nav-list" style={{ marginTop: 18 }}>
          <button
            className={`nav-item ${section === 'book' ? 'active' : ''}`}
            onClick={() => setSection('book')}
          >
            <span className="nav-left">
              <Bus size={17} /> Group &amp; Charter Booking
            </span>
          </button>
          <button
            className={`nav-item ${section === 'vault' ? 'active' : ''}`}
            onClick={() => setSection('vault')}
          >
            <span className="nav-left">
              <QrCode size={17} /> QR Pass Distribution Vault
            </span>
            {bookings.length > 0 && <span className="nav-badge">{bookings.length}</span>}
          </button>
        </nav>

        <div className="sidebar-profile" style={{ marginTop: 'auto' }}>
          <div style={{ fontWeight: 700 }}>{agent.contactName}</div>
          <div style={{ color: '#94A3B8', fontSize: 12 }}>{agent.email}</div>
          <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="pill green">VERIFIED AGENCY</span>
            <button
              onClick={() => {
                setAgentToken(null);
                setTokenState(null);
                setAgent(null);
              }}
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
      </aside>

      <div className="content-area">
        <header className="topbar">
          <div className="topbar-left">
            <div className="breadcrumb-row">
              <span>SafarGo Travel Agency</span> • <span>{agent.agencyName}</span>
            </div>
            <h2>
              {section === 'book'
                ? 'Group Seats & Whole-Bus Charter (3+ Days Advance)'
                : 'Agency Bookings & Per-Seat QR Pass Vault'}
            </h2>
          </div>
          <div className="topbar-right">
            <span className="pill teal">
              <CalendarClock size={13} /> Min 3 Days (72h) Advance Required
            </span>
            <button className="icon-pill-btn" onClick={loadAgentWorkspace} title="Refresh">
              <RefreshCw size={16} className={loading ? 'spin' : ''} />
            </button>
          </div>
        </header>

        <main className="main-container">
          <div className="dash-stack">
            {section === 'book' && (
              <>
                <div className="card">
                  <div className="toolbar">
                    <div>
                      <h3>Search Schedules for Group Packages</h3>
                      <p className="muted">
                        Travel agencies must book at least 3 days (72 hours) prior to departure so operators can arrange vehicles &amp; manifests.
                      </p>
                    </div>
                    <div className="toolbar-right">
                      <input
                        placeholder="Origin (e.g. Hyderabad)"
                        value={originFilter}
                        onChange={(e) => setOriginFilter(e.target.value)}
                      />
                      <input
                        placeholder="Destination (e.g. Bengaluru)"
                        value={destFilter}
                        onChange={(e) => setDestFilter(e.target.value)}
                      />
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700 }}>
                        <input
                          type="checkbox"
                          checked={onlyEligible3Days}
                          onChange={(e) => setOnlyEligible3Days(e.target.checked)}
                        />
                        3+ Days Advance Only
                      </label>
                    </div>
                  </div>

                  {filteredSchedules.length === 0 ? (
                    <p className="muted" style={{ marginTop: 12 }}>
                      No published buses match right now (try unchecking "3+ Days Advance Only" to inspect restricted departures or ask an operator to publish trips 3+ days ahead).
                    </p>
                  ) : (
                    <table className="data-table" style={{ marginTop: 12 }}>
                      <thead>
                        <tr>
                          <th>Operator &amp; Bus</th>
                          <th>Route</th>
                          <th>Departure</th>
                          <th>Advance Window</th>
                          <th>Available</th>
                          <th>Base Fare</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredSchedules.map((s) => (
                          <tr key={s.id}>
                            <td>
                              <strong>{s.operator?.name}</strong>
                              <div className="muted">
                                {s.busNumber} • {s.busClass}
                              </div>
                            </td>
                            <td>
                              <strong>
                                {s.origin} → {s.destination}
                              </strong>
                            </td>
                            <td>{new Date(s.departureTime).toLocaleString()}</td>
                            <td>
                              {s.agentEligible3Days ? (
                                <span className="pill green">
                                  ✓ {Math.round(s.hoursToDeparture)}h ahead (Eligible)
                                </span>
                              ) : (
                                <span className="pill red">
                                  Only {Math.max(0, Math.round(s.hoursToDeparture))}h ahead (&lt; 72h blocked)
                                </span>
                              )}
                            </td>
                            <td>
                              <strong>
                                {s.availableSeats}/{s.totalSeats} seats
                              </strong>
                            </td>
                            <td>
                              {s.currency || 'INR'} {s.price}
                            </td>
                            <td>
                              <button
                                className="btn-primary"
                                disabled={!s.agentEligible3Days}
                                onClick={() => openScheduleSeats(s)}
                              >
                                {s.agentEligible3Days ? 'Select Seats / Whole Bus' : 'Under 3 Days'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {selectedSchedule && (
                  <div className="two-col">
                    <div className="card">
                      <div className="toolbar-line">
                        <div>
                          <h3>
                            Select Group Seats • {selectedSchedule.origin} → {selectedSchedule.destination}
                          </h3>
                          <p className="muted">
                            {selectedSchedule.operator?.name} • {selectedSchedule.busNumber} •{' '}
                            {new Date(selectedSchedule.departureTime).toLocaleString()}
                          </p>
                        </div>
                        <button
                          className={`btn-sm ${bookWholeBus ? 'green' : 'amber'}`}
                          onClick={() => {
                            const next = !bookWholeBus;
                            setBookWholeBus(next);
                            if (next) {
                              setSelectedSeats(
                                seatMap.filter((s) => s.status === 'available').map((s) => s.seatNumber)
                              );
                            }
                          }}
                        >
                          <Grid size={13} />{' '}
                          {bookWholeBus ? '✓ Whole Bus Charter Selected' : 'Charter Whole Bus'}
                        </button>
                      </div>

                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fill, minmax(74px, 1fr))',
                          gap: 8,
                          marginTop: 14,
                        }}
                      >
                        {seatMap.map((seat) => {
                          const isTaken = seat.status !== 'available';
                          const isSelected = effectiveSeats.includes(seat.seatNumber);
                          return (
                            <button
                              key={seat.seatNumber}
                              type="button"
                              disabled={isTaken || bookWholeBus}
                              onClick={() => {
                                setSelectedSeats((prev) =>
                                  prev.includes(seat.seatNumber)
                                    ? prev.filter((x) => x !== seat.seatNumber)
                                    : [...prev, seat.seatNumber]
                                );
                              }}
                              style={{
                                padding: '8px 6px',
                                borderRadius: 10,
                                border: isSelected
                                  ? '2px solid #0F766E'
                                  : '1px solid #CBD5E1',
                                background: isTaken
                                  ? '#E2E8F0'
                                  : isSelected
                                    ? '#CCFBF1'
                                    : '#FFFFFF',
                                cursor: isTaken ? 'not-allowed' : 'pointer',
                                textAlign: 'center',
                              }}
                            >
                              <div style={{ fontWeight: 800, fontSize: 12.5 }}>{seat.seatNumber}</div>
                              <div style={{ fontSize: 10, color: '#64748B' }}>
                                {isTaken ? 'Booked' : `INR ${seat.price}`}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="card">
                      <h3>Group Package Manifest &amp; Distinct QR Issuing</h3>
                      <p className="muted" style={{ marginBottom: 10 }}>
                        Booking <strong>{effectiveSeats.length}</strong> seat(s) generates{' '}
                        <strong>{effectiveSeats.length} unique QR passes</strong> sent to your agency vault for distribution.
                      </p>

                      <label className="mini-label">Tour / Package Name</label>
                      <input
                        placeholder="e.g. Umrah VIP Group #14"
                        value={packageName}
                        onChange={(e) => setPackageName(e.target.value)}
                      />

                      {effectiveSeats.length > 0 && (
                        <div style={{ maxHeight: 240, overflowY: 'auto', marginTop: 10 }}>
                          {effectiveSeats.slice(0, 60).map((seatNum) => (
                            <div
                              key={seatNum}
                              style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}
                            >
                              <span className="pill teal" style={{ minWidth: 48, justifyContent: 'center' }}>
                                {seatNum}
                              </span>
                              <input
                                placeholder={`Passenger name for seat ${seatNum} (optional)`}
                                value={seatPaxNames[seatNum] || ''}
                                onChange={(e) =>
                                  setSeatPaxNames({ ...seatPaxNames, [seatNum]: e.target.value })
                                }
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="kpi card accent" style={{ marginTop: 12 }}>
                        <span>
                          {bookWholeBus ? 'Whole Bus Charter Total' : `${effectiveSeats.length} Seats Total`}
                        </span>
                        <strong>INR {estimatedTotal}</strong>
                      </div>

                      <button
                        className="btn-primary"
                        style={{ width: '100%', marginTop: 12 }}
                        disabled={bookingBusy || effectiveSeats.length === 0}
                        onClick={async () => {
                          setBookingBusy(true);
                          try {
                            const res = await webApi.createAgentBooking({
                              scheduleId: selectedSchedule.id,
                              seats: bookWholeBus ? undefined : effectiveSeats,
                              bookWholeBus,
                              packageName: packageName.trim() || `${agent.agencyName} Group`,
                              seatPassengers: effectiveSeats.map((s) => ({
                                seat: s,
                                name: seatPaxNames[s] || '',
                              })),
                            });
                            setNotice(
                              `Confirmed ${res.booking.pnr}! Generated ${
                                res.booking.outbound.seatQrTickets?.length ?? effectiveSeats.length
                              } unique QR code passes in your vault.`
                            );
                            setSelectedSchedule(null);
                            setActiveVaultBooking(res.booking);
                            setSection('vault');
                            loadAgentWorkspace();
                          } catch (err) {
                            setNotice((err as Error).message);
                          } finally {
                            setBookingBusy(false);
                          }
                        }}
                      >
                        <TicketCheck size={16} />{' '}
                        {bookingBusy
                          ? 'Issuing Unique Seat QR Passes...'
                          : `Confirm Booking & Generate ${effectiveSeats.length} QR Passes`}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {section === 'vault' && (
              <>
                <div className="kpi-grid" style={{ marginBottom: 14 }}>
                  <div className="kpi card">
                    <span className="muted">Total Group Bookings</span>
                    <strong className="num">{bookings.length}</strong>
                  </div>
                  <div className="kpi card">
                    <span className="muted">Confirmed Passenger Seats</span>
                    <strong className="num">
                      {bookings
                        .filter((b) => b.status === 'CONFIRMED')
                        .reduce((sum, b) => sum + (b.outbound?.seats?.length ?? 0), 0)}
                    </strong>
                  </div>
                  <div className="kpi card">
                    <span className="muted">Gross Agency Volume</span>
                    <strong className="num">
                      INR{' '}
                      {bookings
                        .filter((b) => b.status === 'CONFIRMED')
                        .reduce((sum, b) => sum + (b.totalPaid ?? 0), 0)
                        .toLocaleString()}
                    </strong>
                  </div>
                  <div className="kpi card">
                    <span className="muted">Estimated Agent Margin (5%)</span>
                    <strong className="num" style={{ color: '#059669' }}>
                      INR{' '}
                      {Math.round(
                        bookings
                          .filter((b) => b.status === 'CONFIRMED')
                          .reduce((sum, b) => sum + (b.totalPaid ?? 0), 0) * 0.05
                      ).toLocaleString()}
                    </strong>
                  </div>
                </div>

                <div className="card">
                  <div className="toolbar-line">
                    <div>
                      <h3>Agency Group Bookings ({bookings.length})</h3>
                      <p className="muted">
                        Every passenger seat has its own unique QR pass for boarding &amp; driver scanning.
                      </p>
                    </div>
                  </div>
                  {bookings.length === 0 ? (
                    <p className="muted" style={{ marginTop: 10 }}>
                      No agency group bookings yet. Create one in Group &amp; Charter Booking.
                    </p>
                  ) : (
                    <table className="data-table" style={{ marginTop: 12 }}>
                      <thead>
                        <tr>
                          <th>PNR &amp; Package</th>
                          <th>Route &amp; Operator</th>
                          <th>Seats &amp; QR Passes</th>
                          <th>Total Paid</th>
                          <th>Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bookings.map((b) => (
                          <tr key={b.id}>
                            <td>
                              <strong>{b.pnr}</strong>
                              <div className="muted">{b.packageName}</div>
                              {b.wholeBusCharter && <span className="pill teal">WHOLE BUS CHARTER</span>}
                            </td>
                            <td>
                              <strong>
                                {b.outbound.origin} → {b.outbound.destination}
                              </strong>
                              <div className="muted">
                                {b.outbound.operatorName} • {new Date(b.outbound.departureTime).toLocaleString()}
                              </div>
                            </td>
                            <td>
                              <strong>{b.outbound.seats.length} Seats</strong> •{' '}
                              <span className="pill green">
                                {b.outbound.seatQrTickets?.length ?? b.outbound.seats.length} Unique QRs
                              </span>
                            </td>
                            <td>
                              <strong>INR {b.totalPaid}</strong>
                            </td>
                            <td>
                              <span className={`pill ${b.status === 'CONFIRMED' ? 'green' : 'red'}`}>
                                {b.status}
                              </span>
                            </td>
                            <td className="action-cell">
                              <button
                                className="btn-primary"
                                onClick={() => setActiveVaultBooking(b)}
                              >
                                <QrCode size={13} /> View &amp; Distribute QRs
                              </button>
                              {b.status === 'CONFIRMED' && (
                                <button
                                  className="btn-sm red"
                                  onClick={async () => {
                                    if (!window.confirm(`Cancel package ${b.pnr}?`)) return;
                                    await webApi.cancelAgentBooking(b.id, 'Agency package change');
                                    setNotice(`Cancelled ${b.pnr}. Refund queued for Admin approval.`);
                                    loadAgentWorkspace();
                                  }}
                                >
                                  Cancel
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {activeVaultBooking && (
                  <div className="card">
                    <div className="toolbar">
                      <div>
                        <h3>
                          QR Pass Distribution Vault • {activeVaultBooking.pnr} (
                          {activeVaultBooking.outbound.seatQrTickets?.length ??
                            activeVaultBooking.outbound.seats.length}{' '}
                          Unique Seat QR Codes)
                        </h3>
                        <p className="muted">
                          Each card below has a distinct cryptographic QR ticket per seat. Distribute individually or print all for your group leader.
                        </p>
                      </div>
                      <div className="toolbar-right no-print" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          className="btn-primary"
                          onClick={() => {
                            const rows = (activeVaultBooking.outbound.seatQrTickets ?? []).map(
                              (tk: any) => [
                                activeVaultBooking.pnr,
                                tk.seat,
                                `"${(tk.passengerName || '').replace(/"/g, '""')}"`,
                                tk.ticketId,
                                `"${(tk.qrCodePayload || '').replace(/"/g, '""')}"`,
                                tk.checkedIn ? 'Boarded' : 'Ready',
                              ]
                            );
                            const csv = [
                              ['PNR', 'Seat', 'Passenger', 'TicketId', 'QRPayload', 'Status'].join(','),
                              ...rows.map((r: string[]) => r.join(',')),
                            ].join('\n');
                            const blob = new Blob([csv], { type: 'text/csv' });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = `safargo-qr-bundle-${activeVaultBooking.pnr}.csv`;
                            a.click();
                            URL.revokeObjectURL(url);
                            setNotice(`Downloaded ${rows.length} QR tickets bundle (${activeVaultBooking.pnr}).`);
                          }}
                        >
                          Download QR Bundle (CSV)
                        </button>
                        <button className="btn-outline" onClick={() => window.print()}>
                          <Printer size={14} /> Print / PDF All Passes
                        </button>
                        <button className="btn-outline" onClick={() => setActiveVaultBooking(null)}>
                          Close Vault
                        </button>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                        gap: 14,
                        marginTop: 14,
                      }}
                    >
                      {(activeVaultBooking.outbound.seatQrTickets ?? []).map((tk: any) => (
                        <div
                          key={tk.ticketId}
                          style={{
                            border: '1px solid #CBD5E1',
                            borderRadius: 14,
                            padding: 12,
                            background: '#F8FAFC',
                            textAlign: 'center',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                            <span className="pill teal">Seat {tk.seat}</span>
                            <span className={`pill ${tk.checkedIn ? 'green' : 'amber'}`}>
                              {tk.checkedIn ? 'Boarded' : 'Ready'}
                            </span>
                          </div>
                          <QrThumb payload={tk.qrCodePayload} size={135} />
                          <div style={{ fontWeight: 800, fontSize: 13, marginTop: 8 }}>
                            {tk.passengerName}
                          </div>
                          <div className="muted" style={{ fontSize: 10.5 }}>
                            {tk.ticketId}
                          </div>
                          <button
                            className="btn-outline no-print"
                            style={{ width: '100%', marginTop: 8, justifyContent: 'center', fontSize: 11 }}
                            onClick={() => {
                              navigator.clipboard?.writeText(tk.qrCodePayload);
                              setNotice(`Copied Seat ${tk.seat} QR payload (${tk.ticketId}) for distribution.`);
                            }}
                          >
                            <ClipboardCopy size={12} /> Copy Pass Payload
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
};
