import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bus,
  Clock,
  ExternalLink,
  MapPin,
  Navigation,
  Phone,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import { LiveFleetMap } from '../LiveFleetMap';
import { type LiveBusTelemetry, webApi, WS_URL } from '../../api';
import { useCustomer } from './CustomerContext';

export const CustomerLiveTrackPage: React.FC = () => {
  const { urlParams, bookings, navigate } = useCustomer();
  const requestedScheduleId = urlParams.get('scheduleId') || '';

  const [buses, setBuses] = useState<LiveBusTelemetry[]>([]);
  const [selectedId, setSelectedId] = useState<string>(requestedScheduleId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const gmapHostRef = useRef<HTMLDivElement | null>(null);
  const googleMapsKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

  useEffect(() => {
    if (requestedScheduleId) setSelectedId(requestedScheduleId);
  }, [requestedScheduleId]);

  useEffect(() => {
    let active = true;
    const load = () => {
      webApi
        .getTracking()
        .then((res) => {
          if (!active) return;
          setBuses(res.buses || []);
          setError('');
          setSelectedId((prev) => {
            if (prev && res.buses.some((b) => b.scheduleId === prev)) return prev;
            if (requestedScheduleId && res.buses.some((b) => b.scheduleId === requestedScheduleId)) {
              return requestedScheduleId;
            }
            const mine = res.buses.find((b) =>
              bookings.some((bk) => (bk.outbound?.scheduleId || bk.scheduleId) === b.scheduleId)
            );
            return mine?.scheduleId || res.buses.find((b) => b.gpsSource === 'live_device')?.scheduleId || res.buses[0]?.scheduleId || '';
          });
        })
        .catch((e) => {
          if (active) setError((e as Error).message || 'Unable to load live trip status.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };
    load();
    const timer = window.setInterval(load, 8000);

    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(WS_URL);
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'fleet_snapshot' && Array.isArray(msg.buses)) {
            setBuses(msg.buses);
          } else if (msg.type === 'bus_telemetry' && msg.bus) {
            setBuses((prev) => {
              const idx = prev.findIndex((x) => x.scheduleId === msg.bus.scheduleId);
              if (idx < 0) return prev;
              const copy = [...prev];
              copy[idx] = msg.bus;
              return copy;
            });
          }
        } catch {
          // ignore malformed ws message
        }
      };
    } catch {
      // ignore ws init failure
    }

    return () => {
      active = false;
      window.clearInterval(timer);
      ws?.close();
    };
  }, [requestedScheduleId, bookings]);

  const activeBus = useMemo(
    () => buses.find((b) => b.scheduleId === selectedId) || buses[0] || null,
    [buses, selectedId]
  );

  const relatedBooking = useMemo(
    () =>
      activeBus
        ? bookings.find((b) => (b.outbound?.scheduleId || b.scheduleId) === activeBus.scheduleId)
        : null,
    [bookings, activeBus]
  );

  // Optional native Google Maps JS SDK rendering when VITE_GOOGLE_MAPS_API_KEY is supplied
  useEffect(() => {
    if (!googleMapsKey || !activeBus || !gmapHostRef.current) return;
    const renderGoogleMap = () => {
      const g = (window as any).google;
      if (!g?.maps || !gmapHostRef.current) return;
      const isLive = activeBus.gpsSource === 'live_device';
      const center = isLive
        ? { lat: activeBus.lat, lng: activeBus.lng }
        : activeBus.waypoints?.[0]
          ? { lat: activeBus.waypoints[0].lat, lng: activeBus.waypoints[0].lng }
          : { lat: activeBus.lat, lng: activeBus.lng };
      const map = new g.maps.Map(gmapHostRef.current, {
        center,
        zoom: isLive ? 13 : 8,
        mapTypeControl: true,
      });
      new g.maps.Marker({
        position: center,
        map,
        label: activeBus.busNumber,
        title: isLive
          ? `${activeBus.busNumber} • LIVE GPS`
          : `${activeBus.busNumber} • Location Unavailable`,
      });
      if (activeBus.waypoints && activeBus.waypoints.length >= 2) {
        new g.maps.Polyline({
          path: activeBus.waypoints.map((w) => ({ lat: w.lat, lng: w.lng })),
          strokeColor: '#0f766e',
          strokeOpacity: 0.85,
          strokeWeight: 4,
          map,
        });
      }
      if (isLive && activeBus.recentTrail && activeBus.recentTrail.length >= 2) {
        new g.maps.Polyline({
          path: activeBus.recentTrail.map((p) => ({ lat: p.lat, lng: p.lng })),
          strokeColor: '#10b981',
          strokeOpacity: 0.95,
          strokeWeight: 5,
          map,
        });
      }
    };

    if ((window as any).google?.maps) {
      renderGoogleMap();
      return;
    }

    const existing = document.getElementById('safargo-gmaps-script');
    if (existing) {
      existing.addEventListener('load', renderGoogleMap);
      return () => existing.removeEventListener('load', renderGoogleMap);
    }

    const script = document.createElement('script');
    script.id = 'safargo-gmaps-script';
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(googleMapsKey)}`;
    script.async = true;
    script.onload = renderGoogleMap;
    document.head.appendChild(script);
  }, [googleMapsKey, activeBus]);

  if (loading && !activeBus) {
    return (
      <div className="card" style={{ padding: 36, textAlign: 'center' }}>
        Loading live trip telemetry...
      </div>
    );
  }

  if (error && !activeBus) {
    return (
      <div className="card" style={{ padding: 32, textAlign: 'center', color: '#b91c1c' }}>
        {error}
      </div>
    );
  }

  if (!activeBus) {
    return (
      <div className="card" style={{ padding: 40, textAlign: 'center' }}>
        <Bus size={38} color="#64748b" />
        <h3 style={{ marginBottom: 6 }}>No Live Trip Selected</h3>
        <p style={{ color: 'var(--text-muted)', fontSize: 13.5 }}>
          Open My Bookings and select Track Live Bus on any confirmed or active journey.
        </p>
        <button className="btn-primary" onClick={() => navigate('my-bookings')}>
          Go to My Bookings
        </button>
      </div>
    );
  }

  const isLiveGps = activeBus.gpsSource === 'live_device';
  const remainingKm = Math.max(
    0,
    Math.round((activeBus.totalDistanceKm || 0) - (activeBus.distanceCoveredKm || 0))
  );
  const gmapsQueryLat = isLiveGps ? activeBus.lat : activeBus.waypoints?.[0]?.lat ?? activeBus.lat;
  const gmapsQueryLng = isLiveGps ? activeBus.lng : activeBus.waypoints?.[0]?.lng ?? activeBus.lng;

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="btn-outline" onClick={() => navigate('my-bookings')}>
            <ArrowLeft size={15} /> My Bookings
          </button>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h1 style={{ margin: 0, fontSize: 22 }}>
                {activeBus.origin} → {activeBus.destination}
              </h1>
              <span
                className="pill"
                style={{
                  background: activeBus.lifecycleState === 'in_progress' || isLiveGps ? '#fee2e2' : '#f1f5f9',
                  color: activeBus.lifecycleState === 'in_progress' || isLiveGps ? '#dc2626' : '#475569',
                  fontWeight: 800,
                }}
              >
                <Radio size={12} />{' '}
                {activeBus.lifecycleState === 'completed'
                  ? 'COMPLETED'
                  : activeBus.lifecycleState === 'in_progress' || isLiveGps
                    ? 'LIVE'
                    : 'SCHEDULED'}
              </span>
            </div>
            <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
              {activeBus.operatorName} • Coach {activeBus.busNumber}
              {relatedBooking ? ` • PNR ${relatedBooking.pnr}` : ''}
            </p>
          </div>
        </div>

        <a
          href={`https://www.google.com/maps/search/?api=1&query=${gmapsQueryLat},${gmapsQueryLng}`}
          target="_blank"
          rel="noopener noreferrer"
          className="btn-primary"
          style={{ textDecoration: 'none' }}
        >
          <ExternalLink size={15} /> Open in Google Maps
        </a>
      </div>

      {!isLiveGps && (
        <div
          className="card"
          style={{
            padding: 16,
            background: '#fffbeb',
            borderColor: '#fde68a',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <AlertTriangle size={22} color="#b45309" />
          <div>
            <strong style={{ color: '#92400e', fontSize: 14 }}>
              LOCATION UNAVAILABLE — Waiting for Live Driver / Operator GPS
            </strong>
            <div style={{ fontSize: 12.5, color: '#78350f', marginTop: 2 }}>
              SafarGo only shows verified hardware GPS coordinates. Once the bus driver starts broadcasting GPS, live coordinates and speed will appear here automatically.
            </div>
          </div>
        </div>
      )}

      {/* Summary Stats Grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: 12,
        }}
      >
        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>
            {activeBus.actualStartedAt ? 'ACTUAL DEPARTURE' : 'SCHEDULED DEPARTURE'}
          </div>
          <div style={{ fontSize: 15, fontWeight: 800, marginTop: 4 }}>
            <Clock size={14} />{' '}
            {new Date(activeBus.actualStartedAt || activeBus.departureTime || Date.now()).toLocaleString()}
          </div>
          {activeBus.earlyDeparture && (
            <div style={{ fontSize: 11.5, color: '#b45309', marginTop: 4, fontWeight: 700 }}>
              Started {activeBus.earlyDepartureMinutes ?? 0} min early
              {activeBus.earlyDepartureReason ? ` • ${activeBus.earlyDepartureReason}` : ''}
            </div>
          )}
        </div>

        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>
            {isLiveGps ? 'ESTIMATED ARRIVAL (LIVE ETA)' : 'SCHEDULED ARRIVAL'}
          </div>
          <div style={{ fontSize: 15, fontWeight: 800, marginTop: 4 }}>
            {new Date(isLiveGps ? activeBus.etaIso : activeBus.arrivalTime || activeBus.etaIso).toLocaleString()}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            {isLiveGps ? `${activeBus.etaMinutes} mins remaining` : `${activeBus.durationMinutes ?? activeBus.etaMinutes} mins planned`}
          </div>
        </div>

        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>
            REMAINING DISTANCE &amp; GPS
          </div>
          <div style={{ fontSize: 15, fontWeight: 800, marginTop: 4 }}>
            <Navigation size={14} /> {isLiveGps ? `${remainingKm} km left (${activeBus.speedKmh} km/h)` : 'Location Unavailable'}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            {isLiveGps && activeBus.lastRealGpsAtMs
              ? `Last GPS fix: ${new Date(activeBus.lastRealGpsAtMs).toLocaleTimeString()}`
              : 'Awaiting live vehicle telemetry'}
          </div>
        </div>

        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>
            CREW &amp; YOUR BOARDING
          </div>
          <div style={{ fontSize: 14, fontWeight: 800, marginTop: 4 }}>
            <ShieldCheck size={14} /> {activeBus.driverName || 'Assigned Crew'}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            {activeBus.driverPhone ? (
              <span>
                <Phone size={12} /> {activeBus.driverPhone}
              </span>
            ) : relatedBooking ? (
              `Board: ${relatedBooking.outbound?.boardingPoint || activeBus.origin}`
            ) : (
              `Next: ${activeBus.nextStop}`
            )}
          </div>
        </div>
      </div>

      {/* Live Map Panel (Google Maps JS if configured, otherwise LiveFleetMap OSM + WebSocket) */}
      <div className="card" style={{ padding: 16 }}>
        {googleMapsKey ? (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
              <strong>Live Route &amp; Bus Map (Google Maps)</strong>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {isLiveGps ? `${activeBus.lat.toFixed(5)}, ${activeBus.lng.toFixed(5)}` : 'Location Unavailable'}
              </span>
            </div>
            <div ref={gmapHostRef} style={{ width: '100%', height: 380, borderRadius: 12, overflow: 'hidden' }} />
          </div>
        ) : (
          <LiveFleetMap selectedScheduleId={activeBus.scheduleId} />
        )}
      </div>

      {/* Route Progress Stops */}
      <div className="card" style={{ padding: 18 }}>
        <h3 style={{ marginTop: 0 }}>Route Stops &amp; Waypoints</h3>
        <div style={{ display: 'grid', gap: 10 }}>
          {(activeBus.waypoints || []).map((w, idx) => (
            <div
              key={`${w.label || idx}-${idx}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '8px 12px',
                borderRadius: 10,
                background: 'var(--surface-soft)',
              }}
            >
              <MapPin size={15} color={idx === 0 ? '#0d9488' : idx === activeBus.waypoints.length - 1 ? '#7c3aed' : '#64748b'} />
              <div style={{ flex: 1, fontWeight: 600, fontSize: 13.5 }}>
                {w.label || `Stop ${idx + 1}`}
                {relatedBooking?.outbound?.boardingPoint && idx === 0 && (
                  <span style={{ marginLeft: 8, fontSize: 11.5, color: '#0d9488' }}>
                    (Your pickup terminal area)
                  </span>
                )}
              </div>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {w.lat.toFixed(3)}, {w.lng.toFixed(3)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
