import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, BookmarkCheck, Shield, UserCheck } from 'lucide-react';
import { webApi } from '../../api';
import { type PassengerEntryDraft, useCustomer } from './CustomerContext';

const COUNTRY_CODES = [
  { code: '+91', label: 'India (+91)' },
  { code: '+966', label: 'Saudi Arabia (+966)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+1', label: 'USA (+1)' },
  { code: '+44', label: 'UK (+44)' },
];

export const PassengerDetailsPage: React.FC = () => {
  const {
    draft,
    updateDraft,
    navigate,
    customerProfile,
    customerToken,
    refreshCustomerData,
    showToast,
  } = useCustomer();

  const [passengers, setPassengers] = useState<PassengerEntryDraft[]>(
    draft.seatPassengers.length > 0
      ? draft.seatPassengers.map((sp, i) => ({
          ...sp,
          email: sp.email ?? (i === 0 ? draft.contactEmail || customerProfile?.email || '' : ''),
          phone: sp.phone ?? (i === 0 ? draft.contactPhone || customerProfile?.phone || '' : ''),
        }))
      : draft.selectedSeats.map((s, i) => ({
          seat: s,
          name: '',
          age: '',
          gender: 'M' as const,
          email: i === 0 ? draft.contactEmail || customerProfile?.email || '' : '',
          phone: i === 0 ? draft.contactPhone || customerProfile?.phone || '' : '',
        }))
  );
  const [contactName, setContactName] = useState(
    draft.contactName || customerProfile?.name || ''
  );
  const [contactEmail, setContactEmail] = useState(
    draft.contactEmail || customerProfile?.email || ''
  );
  const [countryCode, setCountryCode] = useState(draft.contactCountryCode || '+91');
  const [contactPhone, setContactPhone] = useState(
    draft.contactPhone || customerProfile?.phone || ''
  );
  const [nationality, setNationality] = useState(
    draft.nationality || customerProfile?.nationality || 'Indian'
  );
  const [idType, setIdType] = useState(draft.idType || 'Aadhaar / Passport (Optional)');
  const [idNumber, setIdNumber] = useState(draft.idNumber || '');
  const [saveProfileForLater, setSaveProfileForLater] = useState(true);
  const [error, setError] = useState('');

  if (!draft.schedule) return null;

  const savedTravelers: { name: string; age: number; gender: 'M' | 'F' | 'Other' }[] =
    customerProfile?.savedPassengers || [];

  const updatePassenger = (idx: number, patch: Partial<PassengerEntryDraft>) => {
    setPassengers((prev) => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  };

  const applySavedTraveler = (idx: number, t: { name: string; age: number; gender: 'M' | 'F' | 'Other' }) => {
    updatePassenger(idx, {
      name: t.name,
      age: String(t.age || ''),
      gender: t.gender || 'M',
    });
  };

  const handleContinue = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    for (const p of passengers) {
      if (p.name.trim().length < 2) {
        setError(`Enter full name for Seat ${p.seat} (min 2 characters).`);
        return;
      }
      const ageNum = Number(p.age);
      if (!Number.isFinite(ageNum) || ageNum < 1 || ageNum > 120) {
        setError(`Enter a valid age (1–120) for Seat ${p.seat}.`);
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((p.email || '').trim())) {
        setError(`Enter a valid email address for Seat ${p.seat}.`);
        return;
      }
      if ((p.phone || '').replace(/\D/g, '').length < 8) {
        setError(`Enter a valid mobile number (min 8 digits) for Seat ${p.seat}.`);
        return;
      }
    }

    const effectiveContactName = (contactName.trim() || passengers[0]?.name.trim() || '');
    if (effectiveContactName.length < 2) {
      setError('Enter primary contact full name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim())) {
      setError('Enter a valid contact email address for ticket delivery.');
      return;
    }
    if (contactPhone.replace(/\D/g, '').length < 8) {
      setError('Enter a valid mobile number (at least 8 digits).');
      return;
    }
    if (!nationality.trim()) {
      setError('Enter passenger nationality.');
      return;
    }

    updateDraft({
      seatPassengers: passengers,
      contactName: effectiveContactName,
      contactEmail: contactEmail.trim(),
      contactPhone: contactPhone.trim(),
      contactCountryCode: countryCode,
      nationality: nationality.trim(),
      idType,
      idNumber: idNumber.trim(),
    });

    if (customerToken && saveProfileForLater) {
      try {
        const merged = [
          ...savedTravelers,
          ...passengers.map((p) => ({
            id: `sp-${p.name.toLowerCase().replace(/\s+/g, '-')}`,
            name: p.name.trim(),
            age: Number(p.age),
            gender: p.gender,
          })),
        ].filter(
          (item, index, self) =>
            index === self.findIndex((x) => x.name.toLowerCase() === item.name.toLowerCase())
        );
        await webApi.updateCustomerProfile({
          nationality,
          savedPassengers: merged.slice(0, 8),
        });
        await refreshCustomerData();
      } catch {
        // non-fatal
      }
    }

    navigate('addons');
  };

  return (
    <form
      onSubmit={handleContinue}
      style={{ maxWidth: 1100, margin: '24px auto', padding: '0 20px 60px' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <button type="button" className="btn-outline" onClick={() => navigate('boarding')}>
          <ArrowLeft size={16} /> Back to Points
        </button>
        <div>
          <h2 style={{ margin: 0, fontSize: 22 }}>Passenger & Contact Details</h2>
          <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
            Assign each traveler to their seat & configure ticket delivery contact
          </p>
        </div>
      </div>

      {error && (
        <div
          className="card"
          style={{
            padding: 12,
            marginBottom: 14,
            background: '#fef2f2',
            borderColor: '#fecaca',
            color: '#b91c1c',
            fontWeight: 600,
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}

      <div style={{ display: 'grid', gap: 16 }}>
        {/* Per-Seat Travelers */}
        <div className="card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <UserCheck size={18} color="#0f766e" /> Co-Passengers ({passengers.length})
            </h3>
            {savedTravelers.length > 0 && (
              <span className="pill" style={{ background: '#ecfdf5', color: '#065f46' }}>
                <BookmarkCheck size={13} /> Saved travelers available
              </span>
            )}
          </div>

          <div style={{ display: 'grid', gap: 14 }}>
            {passengers.map((p, idx) => (
              <div
                key={p.seat}
                style={{
                  padding: 16,
                  borderRadius: 12,
                  border: '1px solid var(--border)',
                  background: 'var(--surface-soft)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <span className="pill" style={{ background: '#0f172a', color: '#fff' }}>
                    Seat {p.seat} {idx === 0 ? '• Primary Passenger' : ''}
                  </span>
                  {savedTravelers.length > 0 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {savedTravelers.slice(0, 3).map((st) => (
                        <button
                          key={st.name}
                          type="button"
                          className="btn-outline"
                          style={{ padding: '4px 10px', fontSize: 11 }}
                          onClick={() => applySavedTraveler(idx, st)}
                        >
                          Fill: {st.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                    gap: 12,
                  }}
                >
                  <div>
                    <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
                      Full Name *
                    </label>
                    <input
                      required
                      value={p.name}
                      onChange={(e) => updatePassenger(idx, { name: e.target.value })}
                      placeholder="As on government ID"
                      style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)' }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
                      Age *
                    </label>
                    <input
                      required
                      type="number"
                      min={1}
                      max={120}
                      value={p.age}
                      onChange={(e) => updatePassenger(idx, { age: e.target.value })}
                      placeholder="28"
                      style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)' }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
                      Gender *
                    </label>
                    <select
                      value={p.gender}
                      onChange={(e) => updatePassenger(idx, { gender: e.target.value as any })}
                      style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)' }}
                    >
                      <option value="M">Male</option>
                      <option value="F">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
                      Passenger Email *
                    </label>
                    <input
                      required
                      type="email"
                      value={p.email || ''}
                      onChange={(e) => updatePassenger(idx, { email: e.target.value })}
                      placeholder="passenger@example.com"
                      style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)' }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
                      Passenger Mobile *
                    </label>
                    <input
                      required
                      type="tel"
                      value={p.phone || ''}
                      onChange={(e) => updatePassenger(idx, { phone: e.target.value })}
                      placeholder="+91 9876543210"
                      style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)' }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Contact & Regulatory Details */}
        <div className="card" style={{ padding: 20 }}>
          <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Shield size={18} color="#0f766e" /> Contact Details & Travel ID
          </h3>
          <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 0 }}>
            Your QR tickets, bus tracking link & boarding updates will be sent here.
          </p>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 12,
            }}
          >
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
                Contact Name
              </label>
              <input
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Ticket holder contact"
                style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)' }}
              />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
                Email Address *
              </label>
              <input
                required
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="traveler@example.com"
                style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)' }}
              />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
                Mobile Number *
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                <select
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  style={{ padding: '10px 8px', borderRadius: 10, border: '1px solid var(--border)', width: 115 }}
                >
                  {COUNTRY_CODES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input
                  required
                  type="tel"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="9876543210"
                  style={{ flex: 1, padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)' }}
                />
              </div>
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
                Nationality
              </label>
              <input
                value={nationality}
                onChange={(e) => setNationality(e.target.value)}
                placeholder="Indian"
                style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)' }}
              />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
                ID Type (Optional)
              </label>
              <select
                value={idType}
                onChange={(e) => setIdType(e.target.value)}
                style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)' }}
              >
                <option value="Aadhaar / Passport (Optional)">Aadhaar / Passport (Optional)</option>
                <option value="Aadhaar Last 4 Digits">Aadhaar Last 4 Digits</option>
                <option value="Passport">Passport</option>
                <option value="Driving License">Driving License</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 4 }}>
                ID Number (Optional)
              </label>
              <input
                value={idNumber}
                onChange={(e) => setIdNumber(e.target.value)}
                placeholder="Optional unless cross-border"
                style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border)' }}
              />
            </div>
          </div>

          {customerToken && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={saveProfileForLater}
                onChange={(e) => setSaveProfileForLater(e.target.checked)}
              />
              Save traveler profiles to my SafarGo account for faster future checkout
            </label>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="submit"
            className="btn-primary"
            style={{ padding: '13px 26px', fontSize: 15 }}
            onClick={() => showToast('Passenger details validated.')}
          >
            Continue to Optional Add-Ons <ArrowRight size={16} />
          </button>
        </div>
      </div>
    </form>
  );
};
