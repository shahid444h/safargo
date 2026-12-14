import {
  ArrowLeftRight,
  Award,
  Bus,
  Clock,
  Heart,
  HelpCircle,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
} from 'lucide-react';
import React, { useState } from 'react';
import { CityAutocompleteInput } from './CityAutocompleteInput';
import { useCustomer } from './CustomerContext';

const POPULAR_ROUTES_BY_COUNTRY = {
  IN: [
    { from: 'Hyderabad - All Stops', to: 'Bengaluru - All Stops', subtitle: '45+ Daily Volvo & Sleeper' },
    { from: 'Hyderabad - All Stops', to: 'Vijayawada - All Stops', subtitle: 'Express Every 30 mins' },
    { from: 'Bengaluru - All Stops', to: 'Chennai - All Stops', subtitle: 'AC Seater & Sleeper' },
    { from: 'Mumbai - All Stops', to: 'Pune - All Stops', subtitle: 'Shivneri & Luxury Expressway' },
    { from: 'New Delhi - All Stops', to: 'Jaipur - All Stops', subtitle: 'Direct NH-48 Coaches' },
  ],
  SA: [
    { from: 'Riyadh - All Stops', to: 'Jeddah - All Stops', subtitle: 'Express VIP Coaches' },
    { from: 'Riyadh - All Stops', to: 'Dammam - All Stops', subtitle: 'Eastern Express Line' },
    { from: 'Jeddah - All Stops', to: 'Makkah - All Stops', subtitle: 'Haramain Frequent Shuttle' },
    { from: 'Makkah - All Stops', to: 'Madinah - All Stops', subtitle: 'High-Comfort Coach' },
  ],
};

export const CustomerHomePage: React.FC = () => {
  const {
    draft,
    updateDraft,
    navigate,
    recentSearches,
    pushRecentSearch,
    promos,
    customerProfile,
    country,
    setCountry,
    tr,
    showToast,
  } = useCustomer();

  const [tripType, setTripType] = useState<'one-way' | 'round-trip'>(draft.tripType || 'one-way');
  const [from, setFrom] = useState(draft.searchFrom || (country === 'SA' ? 'Riyadh - All Stops' : 'Hyderabad - All Stops'));
  const [to, setTo] = useState(draft.searchTo || (country === 'SA' ? 'Jeddah - All Stops' : 'Bengaluru - All Stops'));
  const popularRoutes = POPULAR_ROUTES_BY_COUNTRY[country];

  const handleCountryToggle = () => {
    const next = country === 'IN' ? 'SA' : 'IN';
    setCountry(next);
    setFrom(next === 'SA' ? 'Riyadh - All Stops' : 'Hyderabad - All Stops');
    setTo(next === 'SA' ? 'Jeddah - All Stops' : 'Bengaluru - All Stops');
    showToast(
      next === 'SA'
        ? 'Region switched to Saudi Arabia (SAR / +966)'
        : 'Region switched to India (INR / +91)'
    );
  };
  const [date, setDate] = useState(draft.searchDate || new Date().toISOString().slice(0, 10));
  const [returnDate, setReturnDate] = useState(
    draft.returnDate || new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  );
  const [passengersCount, setPassengersCount] = useState(draft.passengersCount || 1);
  const [error, setError] = useState('');

  const handleSwap = () => {
    setFrom(to);
    setTo(from);
    setError('');
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const fClean = from.trim();
    const tClean = to.trim();
    if (!fClean || !tClean) {
      setError('Please enter both Source and Destination cities.');
      return;
    }
    const fCity = fClean.replace(/\s*-\s*All Stops$/i, '').split('-')[0].trim().toLowerCase();
    const tCity = tClean.replace(/\s*-\s*All Stops$/i, '').split('-')[0].trim().toLowerCase();
    if (fCity === tCity) {
      setError('Source and Destination cities cannot be the same.');
      return;
    }
    updateDraft({
      tripType,
      searchFrom: fClean,
      searchTo: tClean,
      searchDate: date,
      returnDate: returnDate >= date ? returnDate : date,
      passengersCount,
      selectingLeg: 'outbound',
      returnSchedule: null,
      returnSelectedSeats: [],
    });
    pushRecentSearch(fClean, tClean, date);
    navigate('results', { from: fClean, to: tClean, date });
  };

  const favRoutes: { origin: string; destination: string }[] =
    customerProfile?.favoriteRoutes ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      {/* Hero & City-Level Bus Search Card */}
      <section
        style={{
          background: 'radial-gradient(circle at 85% 15%, rgba(20, 184, 166, 0.28), transparent 45%), linear-gradient(135deg, #040B16 0%, #09263D 52%, #0B4F4A 100%)',
          borderRadius: 26,
          padding: 'clamp(24px, 4.2vw, 48px) clamp(18px, 3.2vw, 40px)',
          color: '#FFFFFF',
          border: '1px solid rgba(94, 234, 212, 0.16)',
          boxShadow: '0 24px 60px rgba(4, 11, 22, 0.28)',
          overflow: 'hidden',
        }}
      >
        <div style={{ maxWidth: 960 }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
              marginBottom: 14,
            }}
          >
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                background: 'rgba(20,184,166,0.18)',
                border: '1px solid rgba(45,212,191,0.3)',
                borderRadius: 20,
                padding: '5px 14px',
                fontSize: 12,
                fontWeight: 700,
                color: '#99F6E4',
              }}
            >
              <Bus size={14} />{' '}
              {country === 'SA'
                ? 'Saudi Arabia Intercity Coach Network • SAR'
                : 'India Intercity Bus Reservations • Live Tracking'}
            </div>

            <button
              type="button"
              onClick={handleCountryToggle}
              className="btn-glass"
              title="Switch Operating Country"
            >
              <span>{country === 'IN' ? '🇮🇳 India (INR ₹)' : '🇸🇦 Saudi Arabia (SAR)'}</span>
              <span style={{ fontSize: 11, opacity: 0.85 }}>
                • Switch to {country === 'IN' ? 'Saudi Arabia' : 'India'}
              </span>
            </button>
          </div>
          <h1 style={{ margin: 0, fontSize: 36, lineHeight: 1.15, fontWeight: 800 }}>
            {tr('heroTitle')}
          </h1>
          <p style={{ marginTop: 10, color: '#CBD5E1', fontSize: 15.5, maxWidth: 680 }}>
            {tr('heroSub')}
          </p>
        </div>

        <form
          onSubmit={handleSearchSubmit}
          style={{
            marginTop: 26,
            background: 'var(--surface)',
            color: 'var(--text)',
            borderRadius: 18,
            padding: 20,
            boxShadow: '0 18px 40px rgba(0,0,0,0.24)',
          }}
        >
          <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
            {(['one-way', 'round-trip'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={tripType === mode ? 'btn-primary' : 'btn-outline'}
                style={{ padding: '6px 14px', fontSize: 12.5 }}
                onClick={() => setTripType(mode)}
              >
                {mode === 'one-way' ? tr('oneWay') : tr('roundTrip')}
              </button>
            ))}
          </div>
          {error && (
            <div
              style={{
                background: '#FEE2E2',
                color: '#991B1B',
                padding: '9px 14px',
                borderRadius: 10,
                fontSize: 13,
                fontWeight: 700,
                marginBottom: 12,
              }}
            >
              {error}
            </div>
          )}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 12,
              alignItems: 'flex-end',
            }}
          >
            <CityAutocompleteInput label={tr('fromCity')} value={from} onChange={setFrom} role="pickup" />

            <button
              type="button"
              onClick={handleSwap}
              title="Swap Source and Destination"
              style={{
                height: 44,
                width: 44,
                borderRadius: 12,
                border: '1px solid #CBD5E1',
                background: '#F8FAFC',
                color: '#0F766E',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <ArrowLeftRight size={17} />
            </button>

            <CityAutocompleteInput label={tr('toCity')} value={to} onChange={setTo} role="dropping" />

            <div style={{ minWidth: 155 }}>
              <label className="mini-label" style={{ display: 'block', marginBottom: 4 }}>
                {tr('journeyDate')}
              </label>
              <input
                type="date"
                min={new Date().toISOString().slice(0, 10)}
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  if (returnDate < e.target.value) setReturnDate(e.target.value);
                }}
                style={{
                  width: '100%',
                  height: 44,
                  borderRadius: 10,
                  border: '1px solid #CBD5E1',
                  padding: '0 12px',
                  fontWeight: 600,
                }}
              />
            </div>

            {tripType === 'round-trip' && (
              <div style={{ minWidth: 155 }}>
                <label className="mini-label" style={{ display: 'block', marginBottom: 4 }}>
                  {tr('returnDate')}
                </label>
                <input
                  type="date"
                  min={date}
                  value={returnDate}
                  onChange={(e) => setReturnDate(e.target.value)}
                  style={{
                    width: '100%',
                    height: 44,
                    borderRadius: 10,
                    border: '1px solid #CBD5E1',
                    padding: '0 12px',
                    fontWeight: 600,
                  }}
                />
              </div>
            )}

            <div style={{ minWidth: 110 }}>
              <label className="mini-label" style={{ display: 'block', marginBottom: 4 }}>
                {tr('passengers')}
              </label>
              <select
                value={passengersCount}
                onChange={(e) => setPassengersCount(Number(e.target.value))}
                style={{
                  width: '100%',
                  height: 44,
                  borderRadius: 10,
                  border: '1px solid #CBD5E1',
                  padding: '0 10px',
                  fontWeight: 600,
                }}
              >
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'Seat' : 'Seats'}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              className="btn-primary"
              style={{
                minHeight: 44,
                padding: '10px 24px',
                fontSize: 14.5,
                flex: '1 1 180px',
                maxWidth: '100%',
              }}
            >
              <Search size={17} /> {tr('searchLiveBuses')}
            </button>
          </div>
        </form>
      </section>

      {/* Recent Searches & Favorite Routes */}
      {(recentSearches.length > 0 || favRoutes.length > 0) && (
        <section className="card">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24 }}>
            {recentSearches.length > 0 && (
              <div style={{ flex: 1, minWidth: 260 }}>
                <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 0 }}>
                  <Clock size={16} color="#0F766E" /> {tr('recentSearches')}
                </h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                  {recentSearches.map((r, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="btn-outline"
                      onClick={() => {
                        updateDraft({ searchFrom: r.from, searchTo: r.to, searchDate: r.date });
                        navigate('results', { from: r.from, to: r.to, date: r.date });
                      }}
                    >
                      {r.from.replace(' - All Stops', '')} → {r.to.replace(' - All Stops', '')} (
                      {r.date})
                    </button>
                  ))}
                </div>
              </div>
            )}

            {favRoutes.length > 0 && (
              <div style={{ flex: 1, minWidth: 260 }}>
                <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 0 }}>
                  <Heart size={16} color="#E11D48" /> {tr('favoriteRoutes')}
                </h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                  {favRoutes.map((f, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="btn-outline"
                      onClick={() => {
                        updateDraft({
                          searchFrom: f.origin,
                          searchTo: f.destination,
                          searchDate: date,
                        });
                        navigate('results', { from: f.origin, to: f.destination, date });
                      }}
                    >
                      ♥ {f.origin} → {f.destination}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Popular Routes Grid */}
      <section>
        <h2 style={{ margin: '0 0 14px', fontSize: 20 }}>{tr('popularCorridors')}</h2>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
            gap: 14,
          }}
        >
          {popularRoutes.map((r) => (
            <button
              key={`${r.from}-${r.to}`}
              type="button"
              className="card"
              style={{
                textAlign: 'left',
                cursor: 'pointer',
                border: '1px solid var(--border)',
                borderLeft: '4px solid #0F766E',
                transition: 'transform 0.15s, box-shadow 0.15s',
              }}
              onClick={() => {
                updateDraft({ searchFrom: r.from, searchTo: r.to, searchDate: date });
                pushRecentSearch(r.from, r.to, date);
                navigate('results', { from: r.from, to: r.to, date });
              }}
            >
              <div style={{ fontWeight: 800, fontSize: 15, color: 'var(--text)' }}>
                {r.from.replace(' - All Stops', '')} → {r.to.replace(' - All Stops', '')}
              </div>
              <div className="muted" style={{ marginTop: 4 }}>
                {r.subtitle}
              </div>
              <div
                style={{
                  marginTop: 10,
                  fontSize: 12,
                  fontWeight: 800,
                  color: 'var(--primary)',
                }}
              >
                {tr('viewLiveBuses')}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Active Offers & Coupon Banners */}
      {promos.length > 0 && (
        <section>
          <h2 style={{ margin: '0 0 14px', fontSize: 20, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Tag size={18} color="#0F766E" /> {tr('activeOffers')}
          </h2>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
              gap: 14,
            }}
          >
            {promos.map((p) => (
              <div
                key={p.code}
                className="card promo-offer-card"
                style={{
                  background: 'linear-gradient(135deg, #F0FDFA 0%, #FFFFFF 100%)',
                  borderColor: '#99F6E4',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="pill teal">{p.code}</span>
                  <strong style={{ color: 'var(--primary)', fontSize: 13 }}>
                    {p.discountPercent}% OFF (up to INR {p.maxDiscount})
                  </strong>
                </div>
                <div style={{ fontWeight: 800, marginTop: 8 }}>{p.title}</div>
                <div className="muted" style={{ marginTop: 4 }}>
                  {p.description}
                </div>
                <button
                  type="button"
                  className="btn-outline"
                  style={{ marginTop: 10, fontSize: 11.5 }}
                  onClick={() => {
                    navigator.clipboard?.writeText(p.code);
                    showToast(`Copied promo code ${p.code}! Apply it at Checkout.`);
                  }}
                >
                  {tr('copyCoupon')}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Trust, Safety & Support Highlights */}
      <section
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: 16,
        }}
      >
        <div className="card">
          <ShieldCheck size={22} color="#0F766E" />
          <h3 style={{ margin: '10px 0 6px' }}>{tr('verifiedOpsTitle')}</h3>
          <p className="muted">
            Every operator is KYC-verified with real-time seat inventory, transparent 24-hour cancellation rules &amp; SLA-monitored reviews.
          </p>
        </div>
        <div className="card">
          <Sparkles size={22} color="#0F766E" />
          <h3 style={{ margin: '10px 0 6px' }}>{tr('atomicHoldsTitle')}</h3>
          <p className="muted">
            Selected seats are reserved exclusively during checkout with encrypted payment verification.
          </p>
        </div>
        <div className="card">
          <Award size={22} color="#0F766E" />
          <h3 style={{ margin: '10px 0 6px' }}>{tr('loyaltyQrTitle')}</h3>
          <p className="muted">
            Earn points on every journey and receive unique individual QR tickets per seat ready for driver boarding scan.
          </p>
        </div>
        <div className="card">
          <HelpCircle size={22} color="#0F766E" />
          <h3 style={{ margin: '10px 0 6px' }}>{tr('support247Title')}</h3>
          <p className="muted">
            Live GPS coach radar, one-click trip cancellation with alternate bus recommendations, and Help Center assistance.
          </p>
        </div>
      </section>
    </div>
  );
};
