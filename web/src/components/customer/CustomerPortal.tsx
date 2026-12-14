import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Clock,
  Globe,
  HelpCircle,
  LogOut,
  Moon,
  Sun,
  Ticket,
  User,
  X,
} from 'lucide-react';
import { webApi } from '../../api';
import { AddOnsPage } from './AddOnsPage';
import { BoardingDroppingPage } from './BoardingDroppingPage';
import { CheckoutPaymentPage } from './CheckoutPaymentPage';
import { ConfirmationPage } from './ConfirmationPage';
import { CustomerLiveTrackPage } from './CustomerLiveTrackPage';
import { CustomerProvider, type CustomerRoute, useCustomer } from './CustomerContext';
import { CustomerHomePage } from './CustomerHomePage';
import { MyBookingsPage } from './MyBookingsPage';
import { PassengerDetailsPage } from './PassengerDetailsPage';
import { SearchResultsPage } from './SearchResultsPage';
import { SeatSelectionPage } from './SeatSelectionPage';

const FLOW_STEPS: { id: CustomerRoute; label: string }[] = [
  { id: 'results', label: '1. Live Buses' },
  { id: 'seats', label: '2. Seats' },
  { id: 'boarding', label: '3. Points' },
  { id: 'passengers', label: '4. Travelers' },
  { id: 'addons', label: '5. Add-Ons' },
  { id: 'checkout', label: '6. Summary' },
  { id: 'payment', label: '7. Payment' },
  { id: 'confirmation', label: '8. Ticket QR' },
];

const CustomerShell: React.FC = () => {
  const {
    route,
    navigate,
    holdSecondsLeft,
    customerProfile,
    customerToken,
    unreadCount,
    notifications,
    refreshCustomerData,
    authModalOpen,
    setAuthModalOpen,
    loginCustomerSession,
    logoutCustomer,
    country,
    currency,
    setCurrency,
    darkMode,
    setDarkMode,
    language,
    setLanguage,
    tr,
    toast,
    showToast,
    accountSuspendedMessage,
    clearSuspendedMessage,
  } = useCustomer();

  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [identifier, setIdentifier] = useState('');
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [notifOpen, setNotifOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportSubject, setSupportSubject] = useState('');
  const [supportMessage, setSupportMessage] = useState('');

  useEffect(() => {
    if (!supportOpen && !authModalOpen && !notifOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSupportOpen(false);
        setAuthModalOpen(false);
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [supportOpen, authModalOpen, notifOpen, setAuthModalOpen]);

  const submitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError('');
    try {
      if (authTab === 'login') {
        const res = await webApi.loginCustomer(identifier.trim(), password);
        await loginCustomerSession(res.token, res.passenger);
      } else {
        const cleanRawPhone = regPhone.trim();
        const formattedPhone = cleanRawPhone.startsWith('+')
          ? cleanRawPhone
          : `${countryCode}${cleanRawPhone.replace(/\D/g, '')}`;
        const isoCountry =
          countryCode === '+966' ? 'SA' : countryCode === '+971' ? 'AE' : 'IN';
        const res = await webApi.registerCustomer({
          name: regName.trim(),
          email: regEmail.trim(),
          phone: formattedPhone,
          password,
          countryCode: isoCountry,
        });
        await loginCustomerSession(res.token, res.passenger);
      }
    } catch (e: any) {
      setAuthError(e?.message || 'Authentication failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const submitSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerToken) {
      setAuthModalOpen(true);
      return;
    }
    try {
      await webApi.createCustomerSupportTicket({
        subject: supportSubject.trim(),
        category: 'Booking Assistance',
        message: supportMessage.trim(),
      });
      setSupportOpen(false);
      setSupportSubject('');
      setSupportMessage('');
      showToast('Support ticket logged! SafarGo Care team notified.');
    } catch (err: any) {
      showToast(err?.message || 'Unable to create ticket');
    }
  };

  const showStepBar = ['seats', 'boarding', 'passengers', 'addons', 'checkout', 'payment', 'confirmation'].includes(
    route
  );
  const currentStepIndex = FLOW_STEPS.findIndex((s) => s.id === route);

  return (
    <div
      className={darkMode ? 'safargo-customer-dark' : ''}
      dir={language === 'ar' ? 'rtl' : 'ltr'}
      style={{
        minHeight: '100vh',
        background: darkMode ? '#09111f' : '#f8fafc',
        color: darkMode ? '#e2e8f0' : '#0f172a',
      }}
    >
      {/* Top Navbar */}
      <header
        className="no-print"
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 50,
          background: '#08101f',
          color: '#fff',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <div
          style={{
            maxWidth: 1320,
            margin: '0 auto',
            padding: '10px 20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', maxWidth: '100%' }}>
            <button
              onClick={() => navigate('home')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                background: 'none',
                border: 'none',
                color: '#fff',
                cursor: 'pointer',
                fontWeight: 900,
                fontSize: 19,
                letterSpacing: '-0.02em',
                flexShrink: 0,
              }}
            >
              <img
                src="/safargo-logo.png"
                alt="SafarGo Logo"
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  objectFit: 'cover',
                  border: '1px solid rgba(255,255,255,0.2)',
                }}
              />
              SafarGo
            </button>

            <nav style={{ display: 'flex', gap: 6, flexWrap: 'nowrap', overflowX: 'auto', maxWidth: '100%', paddingBottom: 2 }}>
              <button
                onClick={() => navigate('home')}
                className="btn-outline"
                style={{
                  background: route === 'home' ? 'rgba(20,184,166,0.22)' : 'transparent',
                  color: route === 'home' ? '#5eead4' : '#e2e8f0',
                  borderColor: route === 'home' ? 'rgba(20,184,166,0.5)' : 'rgba(255,255,255,0.14)',
                  padding: '6px 12px',
                  fontSize: 12.5,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                {tr('bookBuses')}
              </button>
              <button
                onClick={() => navigate('my-bookings')}
                className="btn-outline"
                style={{
                  background: route === 'my-bookings' ? 'rgba(20,184,166,0.22)' : 'transparent',
                  color: route === 'my-bookings' ? '#5eead4' : '#e2e8f0',
                  borderColor: route === 'my-bookings' ? 'rgba(20,184,166,0.5)' : 'rgba(255,255,255,0.14)',
                  padding: '6px 12px',
                  fontSize: 12.5,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                <Ticket size={14} /> {tr('myBookings')}
              </button>
              <a
                href="/operator"
                style={{
                  color: '#cbd5e1',
                  fontSize: 12,
                  padding: '7px 10px',
                  textDecoration: 'none',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                {tr('operatorPortal')}
              </a>
              <a
                href="/agent"
                style={{
                  color: '#94a3b8',
                  fontSize: 12,
                  padding: '7px 10px',
                  textDecoration: 'none',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                Agent ↗
              </a>
              <a
                href="/admin"
                style={{
                  color: '#94a3b8',
                  fontSize: 12,
                  padding: '7px 10px',
                  textDecoration: 'none',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                Admin ↗
              </a>
            </nav>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {holdSecondsLeft > 0 && (
              <span className="pill" style={{ background: '#f59e0b', color: '#0f172a', fontWeight: 800 }}>
                <Clock size={13} /> {Math.floor(holdSecondsLeft / 60)}:
                {String(holdSecondsLeft % 60).padStart(2, '0')}
              </span>
            )}

            <select
              aria-label="Currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              style={{
                width: 'auto',
                minWidth: 82,
                background: 'rgba(255,255,255,0.08)',
                color: '#fff',
                border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: 8,
                padding: '6px 10px',
                fontSize: 12,
              }}
            >
              <option value="INR" style={{ color: '#0f172a' }}>INR ₹</option>
              {country === 'SA' && (
                <option value="SAR" style={{ color: '#0f172a' }}>SAR</option>
              )}
              <option value="USD" style={{ color: '#0f172a' }}>USD $</option>
            </select>

            <button
              type="button"
              title="Language"
              onClick={() => setLanguage(language === 'en' ? 'hi' : language === 'hi' ? 'ar' : 'en')}
              style={{
                background: 'rgba(255,255,255,0.08)',
                color: '#fff',
                border: 'none',
                borderRadius: 8,
                padding: '6px 9px',
                fontSize: 12,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              <Globe size={13} /> {language.toUpperCase()}
            </button>

            <button
              type="button"
              title="Toggle Theme"
              onClick={() => setDarkMode(!darkMode)}
              style={{
                background: 'rgba(255,255,255,0.08)',
                color: '#fff',
                border: 'none',
                borderRadius: 8,
                padding: '6px 9px',
                cursor: 'pointer',
              }}
            >
              {darkMode ? <Sun size={15} /> : <Moon size={15} />}
            </button>

            <button
              type="button"
              onClick={() => setSupportOpen(true)}
              style={{
                background: 'rgba(255,255,255,0.08)',
                color: '#fff',
                border: 'none',
                borderRadius: 8,
                padding: '6px 9px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 12,
              }}
            >
              <HelpCircle size={15} /> {tr('help')}
            </button>

            {customerToken && (
              <button
                type="button"
                onClick={async () => {
                  setNotifOpen(!notifOpen);
                  if (unreadCount > 0) {
                    await webApi.markCustomerNotificationsRead();
                    await refreshCustomerData();
                  }
                }}
                style={{
                  position: 'relative',
                  background: 'rgba(255,255,255,0.08)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: 8,
                  padding: '6px 9px',
                  cursor: 'pointer',
                }}
              >
                <Bell size={15} />
                {unreadCount > 0 && (
                  <span
                    style={{
                      position: 'absolute',
                      top: -4,
                      right: -4,
                      background: '#ef4444',
                      color: '#fff',
                      fontSize: 10,
                      borderRadius: 99,
                      padding: '1px 5px',
                      fontWeight: 800,
                    }}
                  >
                    {unreadCount}
                  </span>
                )}
              </button>
            )}

            {customerToken ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="pill" style={{ background: 'rgba(20,184,166,0.2)', color: '#5eead4' }}>
                  <User size={13} /> {customerProfile?.name?.split(' ')[0] || 'Traveler'}
                </span>
                <button
                  onClick={logoutCustomer}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#94a3b8',
                    cursor: 'pointer',
                  }}
                  title="Sign out"
                >
                  <LogOut size={15} />
                </button>
              </div>
            ) : (
              <button
                className="btn-primary"
                style={{ padding: '7px 14px', fontSize: 12.5, whiteSpace: 'nowrap' }}
                onClick={() => setAuthModalOpen(true)}
              >
                {tr('signInJoin')}
              </button>
            )}
          </div>
        </div>

        {/* 8-Step Booking Flow Progress Bar */}
        {showStepBar && (
          <div style={{ background: '#0f172a', borderTop: '1px solid rgba(255,255,255,0.08)', padding: '8px 20px' }}>
            <div
              style={{
                maxWidth: 1240,
                margin: '0 auto',
                display: 'flex',
                gap: 8,
                overflowX: 'auto',
                alignItems: 'center',
              }}
            >
              {FLOW_STEPS.map((st, idx) => {
                const done = idx < currentStepIndex;
                const active = st.id === route;
                return (
                  <div
                    key={st.id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '4px 10px',
                      borderRadius: 99,
                      fontSize: 11.5,
                      fontWeight: 700,
                      whiteSpace: 'nowrap',
                      background: active
                        ? '#0d9488'
                        : done
                        ? 'rgba(16,185,129,0.18)'
                        : 'rgba(255,255,255,0.05)',
                      color: active ? '#fff' : done ? '#6ee7b7' : '#94a3b8',
                    }}
                  >
                    {done && <CheckCircle2 size={12} />}
                    {st.label}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </header>

      {/* Main Routed Page */}
      <main style={{ maxWidth: 1320, margin: '0 auto', padding: '24px 20px 60px', width: '100%' }}>
        {accountSuspendedMessage && (
          <div
            className="card"
            style={{
              padding: 16,
              marginBottom: 18,
              background: '#fef2f2',
              borderColor: '#fecaca',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
              color: '#991b1b',
            }}
          >
            <div>
              <strong>Account Suspended:</strong> {accountSuspendedMessage}
            </div>
            <button
              className="btn-outline"
              style={{ borderColor: '#fca5a5', color: '#991b1b' }}
              onClick={clearSuspendedMessage}
            >
              Dismiss
            </button>
          </div>
        )}
        {route === 'home' && <CustomerHomePage />}
        {route === 'results' && <SearchResultsPage />}
        {route === 'seats' && <SeatSelectionPage />}
        {route === 'boarding' && <BoardingDroppingPage />}
        {route === 'passengers' && <PassengerDetailsPage />}
        {route === 'addons' && <AddOnsPage />}
        {(route === 'checkout' || route === 'payment') && <CheckoutPaymentPage />}
        {route === 'confirmation' && <ConfirmationPage />}
        {route === 'my-bookings' && <MyBookingsPage />}
        {route === 'live-track' && <CustomerLiveTrackPage />}
      </main>

      {/* Toast */}
      {toast && (
        <div
          className="no-print"
          style={{
            position: 'fixed',
            bottom: 22,
            right: 22,
            zIndex: 90,
            background: '#0f172a',
            color: '#fff',
            padding: '12px 18px',
            borderRadius: 12,
            boxShadow: '0 12px 30px rgba(0,0,0,0.25)',
            fontSize: 13.5,
            fontWeight: 600,
            maxWidth: 420,
          }}
        >
          {toast}
        </div>
      )}

      {/* Notifications Popover */}
      {notifOpen && (
        <div
          className="card no-print"
          style={{
            position: 'fixed',
            top: 64,
            right: 20,
            width: 340,
            maxHeight: 420,
            overflowY: 'auto',
            zIndex: 85,
            padding: 16,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <strong>Notifications ({notifications.length})</strong>
            <button onClick={() => setNotifOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
              <X size={16} />
            </button>
          </div>
          {notifications.length === 0 ? (
            <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>You are all caught up.</p>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {notifications.slice(0, 12).map((n: any) => {
                const isLive = n.type === 'trip_live' && n.metadata?.scheduleId;
                const isComp = n.type === 'trip_completed' && n.metadata?.bookingId;
                const isAband = Boolean(n.metadata?.destination);
                const clickable = Boolean(isLive || isComp || isAband);
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      webApi.markCustomerNotificationRead(n.id).catch(() => {});
                      refreshCustomerData();
                      setNotifOpen(false);
                      if (isLive) {
                        navigate('live-track', { scheduleId: n.metadata.scheduleId });
                      } else if (isComp) {
                        navigate('my-bookings', { reviewBookingId: n.metadata.bookingId });
                      } else if (isAband) {
                        navigate('results', {
                          from: n.metadata.origin || '',
                          to: n.metadata.destination,
                          date: n.metadata.date || new Date().toISOString().slice(0, 10),
                        });
                      }
                    }}
                    style={{
                      textAlign: 'left',
                      border: '1px solid var(--border)',
                      cursor: clickable ? 'pointer' : 'default',
                      padding: 10,
                      borderRadius: 10,
                      background: !n.read ? '#f0fdfa' : 'var(--surface-soft)',
                      fontSize: 12.5,
                      color: 'var(--text)',
                    }}
                  >
                    <strong>{n.title}</strong>
                    <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>{n.body || n.message}</div>
                    {clickable && (
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: isLive ? '#dc2626' : '#0f766e', marginTop: 4 }}>
                        {isLive
                          ? 'Open Live Trip Tracking →'
                          : isComp
                            ? n.metadata?.reviewed
                              ? 'View Submitted Review →'
                              : 'Rate & Review Ride →'
                            : 'View Best Matching Bus →'}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Support Modal */}
      {supportOpen && (
        <div
          className="no-print"
          role="dialog"
          aria-modal="true"
          aria-label="SafarGo Support"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSupportOpen(false);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.65)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1200,
            padding: 16,
          }}
        >
          <form
            onSubmit={submitSupport}
            className="card"
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: 460,
              width: '100%',
              padding: 24,
              background: darkMode ? '#111c33' : '#ffffff',
              color: darkMode ? '#f1f5f9' : '#0f172a',
              maxHeight: '90vh',
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>SafarGo 24×7 Support &amp; FAQ</h3>
              <button
                type="button"
                aria-label="Close support dialog"
                onClick={() => setSupportOpen(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: 4 }}
              >
                <X size={18} />
              </button>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 0 }}>
              Need cancellation help, bus GPS assistance, or refund updates? Submit a direct ticket below.
            </p>
            <input
              required
              value={supportSubject}
              onChange={(e) => setSupportSubject(e.target.value)}
              placeholder="Subject (e.g., Refund status for PNR...)"
              style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--border)', marginBottom: 10 }}
            />
            <textarea
              required
              rows={3}
              value={supportMessage}
              onChange={(e) => setSupportMessage(e.target.value)}
              placeholder="Describe how our team can help..."
              style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--border)', marginBottom: 14 }}
            />
            <button className="btn-primary" type="submit" style={{ width: '100%', justifyContent: 'center' }}>
              Send Support Request
            </button>
          </form>
        </div>
      )}

      {/* Auth Modal */}
      {authModalOpen && (
        <div
          className="no-print"
          role="dialog"
          aria-modal="true"
          aria-label="SafarGo Traveler Account"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAuthModalOpen(false);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.65)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1200,
            padding: 16,
          }}
        >
          <form
            onSubmit={submitAuth}
            className="card"
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: 430,
              width: '100%',
              padding: 24,
              background: darkMode ? '#111c33' : '#ffffff',
              color: darkMode ? '#f1f5f9' : '#0f172a',
              maxHeight: '90vh',
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>SafarGo Traveler Account</h3>
              <button
                type="button"
                aria-label="Close login modal"
                onClick={() => setAuthModalOpen(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: 4 }}
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
              <button
                type="button"
                className={authTab === 'login' ? 'btn-primary' : 'btn-outline'}
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => setAuthTab('login')}
              >
                Sign In
              </button>
              <button
                type="button"
                className={authTab === 'register' ? 'btn-primary' : 'btn-outline'}
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => setAuthTab('register')}
              >
                Create Account
              </button>
            </div>

            {authError && (
              <div style={{ padding: 10, borderRadius: 8, background: '#fef2f2', color: '#b91c1c', fontSize: 12.5, marginBottom: 12 }}>
                {authError}
              </div>
            )}

            {authTab === 'login' ? (
              <div style={{ display: 'grid', gap: 10 }}>
                <input
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Registered Email or Mobile Number"
                  style={{ width: '100%', padding: 11, borderRadius: 10, border: '1px solid var(--border)' }}
                />
                <input
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  style={{ width: '100%', padding: 11, borderRadius: 10, border: '1px solid var(--border)' }}
                />
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 10 }}>
                <input
                  required
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Full Name"
                  style={{ width: '100%', padding: 11, borderRadius: 10, border: '1px solid var(--border)' }}
                />
                <div style={{ display: 'flex', gap: 6 }}>
                  <select
                    aria-label="Country code"
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    style={{ width: 102, flexShrink: 0, padding: 10, borderRadius: 10, border: '1px solid var(--border)' }}
                  >
                    <option value="+91">🇮🇳 +91</option>
                    <option value="+966">🇸🇦 +966</option>
                    <option value="+971">🇦🇪 +971</option>
                  </select>
                  <input
                    required
                    type="tel"
                    value={regPhone}
                    onChange={(e) => setRegPhone(e.target.value)}
                    placeholder="Mobile number"
                    style={{ flex: 1, padding: 11, borderRadius: 10, border: '1px solid var(--border)' }}
                  />
                </div>
                <input
                  required
                  type="email"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  placeholder="Email Address"
                  style={{ width: '100%', padding: 11, borderRadius: 10, border: '1px solid var(--border)' }}
                />
                <input
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create Password (min 6 chars)"
                  style={{ width: '100%', padding: 11, borderRadius: 10, border: '1px solid var(--border)' }}
                />
              </div>
            )}

            <button
              className="btn-primary"
              type="submit"
              disabled={authBusy}
              style={{ width: '100%', justifyContent: 'center', marginTop: 14, padding: '12px 16px' }}
            >
              {authBusy ? 'Authenticating...' : authTab === 'login' ? 'Sign In' : 'Create Traveler Account'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};

export const CustomerPortal: React.FC = () => (
  <CustomerProvider>
    <CustomerShell />
  </CustomerProvider>
);
