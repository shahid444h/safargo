import { Building2, Clock, MapPin, Navigation } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { type SmartLocationItem, webApi } from '../../api';
import { useCustomer } from './CustomerContext';

interface Props {
  label: string;
  value: string;
  onChange: (val: string) => void;
  role?: 'pickup' | 'dropping' | 'all';
  placeholder?: string;
}

export const CityAutocompleteInput: React.FC<Props> = ({
  label,
  value,
  onChange,
  role = 'pickup',
  placeholder,
}) => {
  const { countryName } = useCustomer();
  const effectivePlaceholder =
    placeholder ||
    (countryName === 'Saudi Arabia'
      ? 'Search city or pickup point (e.g. Riyadh, Olaya)...'
      : 'Search city or pickup point (e.g. Hyderabad, Gachibowli)...');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<{
    matchedCity: string | null;
    cityOption: { name: string; city: string; state: string; country: string; isCityLevel: true } | null;
    matchingCities: { name: string; city: string; state: string; country: string; isCityLevel: true }[];
    popularLocations: SmartLocationItem[];
    otherLocations: SmartLocationItem[];
  }>({
    matchedCity: null,
    cityOption: null,
    matchingCities: [],
    popularLocations: [],
    otherLocations: [],
  });
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      webApi
        .getLocationSuggestions({ q: value.trim(), role, country: countryName })
        .then((res) => {
          if (active) setData(res);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 65);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [value, role, open, countryName]);

  const roleHeading = role === 'dropping' ? 'Popular dropping locations' : 'Popular pickup locations';

  return (
    <div ref={wrapRef} style={{ position: 'relative', flex: 1, minWidth: 215 }}>
      <label className="mini-label" style={{ display: 'block', marginBottom: 4 }}>
        {label}
      </label>
      <div style={{ position: 'relative' }}>
        <MapPin
          size={15}
          color="#0F766E"
          style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)' }}
        />
        <input
          value={value}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          placeholder={effectivePlaceholder}
          style={{
            width: '100%',
            paddingLeft: 34,
            paddingRight: 28,
            height: 44,
            borderRadius: 10,
            border: '1px solid #CBD5E1',
            fontWeight: 600,
          }}
        />
        {value && (
          <button
            type="button"
            aria-label="Clear location"
            onClick={() => {
              onChange('');
              setOpen(true);
            }}
            style={{
              position: 'absolute',
              right: 8,
              top: '50%',
              transform: 'translateY(-50%)',
              background: 'none',
              border: 'none',
              color: '#94A3B8',
              cursor: 'pointer',
              fontSize: 14,
              fontWeight: 800,
            }}
          >
            ×
          </button>
        )}
      </div>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            marginTop: 6,
            background: '#FFFFFF',
            borderRadius: 14,
            border: '1px solid #CBD5E1',
            boxShadow: '0 18px 42px rgba(15,23,42,0.18)',
            zIndex: 85,
            maxHeight: 410,
            overflowY: 'auto',
            padding: 8,
          }}
        >
          {loading && (
            <div style={{ fontSize: 12, color: '#0F766E', padding: '5px 10px', fontWeight: 700 }}>
              Loading city &amp; popular points...
            </div>
          )}

          {/* City-Wide Entry Highlighted Clearly */}
          {(data.cityOption || data.matchingCities.length > 0) && (
            <div style={{ marginBottom: 8 }}>
              <div
                style={{
                  fontSize: 10.5,
                  fontWeight: 800,
                  color: '#0F766E',
                  textTransform: 'uppercase',
                  padding: '4px 8px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <Building2 size={12} /> City-Wide Search (All Eligible Stops)
              </div>
              {(data.cityOption
                ? [
                    data.cityOption,
                    ...data.matchingCities.filter((c) => c.city !== data.cityOption!.city).slice(0, 4),
                  ]
                : data.matchingCities.slice(0, 8)
              ).map((item, idx) => (
                <button
                  key={`city-${item.name}-${idx}`}
                  type="button"
                  onClick={() => {
                    onChange(item.name);
                    setOpen(false);
                  }}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '9px 10px',
                    border: 'none',
                    borderRadius: 9,
                    background: idx === 0 && data.cityOption ? '#F0FDFA' : 'transparent',
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  <Building2 size={16} color="#0F766E" />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 800, fontSize: 13.5, color: '#0F172A' }}>
                      {item.city}{' '}
                      <span style={{ color: '#0F766E', fontWeight: 700, fontSize: 12 }}>
                        - All Stops
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: '#64748B' }}>
                      {[item.state, item.country].filter(Boolean).join(', ')} • Search all boarding points
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Popular City-Specific Pickup / Dropping Points */}
          {data.popularLocations.length > 0 && (
            <div style={{ borderTop: '1px solid #F1F5F9', paddingTop: 6 }}>
              <div
                style={{
                  fontSize: 10.5,
                  fontWeight: 800,
                  color: '#475569',
                  textTransform: 'uppercase',
                  padding: '4px 8px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <Clock size={12} color="#0F766E" /> {roleHeading}
                {data.matchedCity ? ` in ${data.matchedCity}` : ''}
              </div>
              <div style={{ display: 'grid', gap: 2 }}>
                {data.popularLocations.map((loc) => (
                  <button
                    key={loc.id}
                    type="button"
                    onClick={() => {
                      onChange(`${loc.city} - ${loc.name}`);
                      setOpen(false);
                    }}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      padding: '8px 10px',
                      border: 'none',
                      borderRadius: 9,
                      background: 'transparent',
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = '#F8FAFC')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  >
                    <Navigation size={14} color="#0F766E" style={{ marginTop: 3 }} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13, color: '#0F172A' }}>
                        {loc.name}{' '}
                        <span style={{ fontSize: 11, fontWeight: 600, color: '#0F766E' }}>
                          • {loc.city}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: '#64748B' }}>
                        {loc.landmark || loc.address}
                      </div>
                    </div>
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        padding: '2px 7px',
                        borderRadius: 8,
                        background: '#ECFEFF',
                        color: '#0E7490',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {loc.category.replace('_', ' ')}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {data.otherLocations.length > 0 && (
            <div style={{ borderTop: '1px solid #F1F5F9', paddingTop: 6, marginTop: 4 }}>
              <div style={{ fontSize: 10.5, fontWeight: 800, color: '#64748B', padding: '4px 8px' }}>
                MORE MATCHING POINTS
              </div>
              {data.otherLocations.map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => {
                    onChange(`${loc.city} - ${loc.name}`);
                    setOpen(false);
                  }}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '7px 10px',
                    border: 'none',
                    borderRadius: 8,
                    background: 'transparent',
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  <MapPin size={13} color="#64748B" />
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                    {loc.name} ({loc.city})
                  </span>
                </button>
              ))}
            </div>
          )}

          {!loading &&
            !data.cityOption &&
            data.matchingCities.length === 0 &&
            data.popularLocations.length === 0 && (
              <div style={{ padding: '12px', fontSize: 12.5, color: '#64748B' }}>
                No matching city or active boarding location found.
              </div>
            )}
        </div>
      )}
    </div>
  );
};
