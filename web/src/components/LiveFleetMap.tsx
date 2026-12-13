import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { type LiveBusTelemetry, WS_URL, webApi } from '../api';

interface Props {
  filterOperatorId?: string;
  selectedScheduleId?: string;
}

export const LiveFleetMap: React.FC<Props> = ({
  filterOperatorId,
  selectedScheduleId,
}) => {
  const [buses, setBuses] = useState<LiveBusTelemetry[]>([]);
  const [selectedId, setSelectedId] = useState<string>(selectedScheduleId || '');
  const [wsConnected, setWsConnected] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [autoFollow, setAutoFollow] = useState(true);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const busMarkerRef = useRef<L.CircleMarker | null>(null);
  const busPulseRef = useRef<L.CircleMarker | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const trailLineRef = useRef<L.Polyline | null>(null);
  const stopLayerRef = useRef<L.LayerGroup | null>(null);
  const lastBusKeyRef = useRef<string>('');
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const applyFilter = (list: LiveBusTelemetry[]) =>
      filterOperatorId ? list.filter((b) => b.operatorId === filterOperatorId) : list;

    webApi
      .getTracking()
      .then((res) => {
        const filtered = applyFilter(res.buses);
        setBuses(filtered);
        setSelectedId((prev) => {
          const liveBus = filtered.find((b) => b.gpsSource === 'live_device');
          return liveBus?.scheduleId || prev || filtered[0]?.scheduleId || '';
        });
      })
      .catch(() => {});

    let closed = false;
    let pingTimer: number | undefined;
    let reconnectTimer: number | undefined;

    const connect = () => {
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => {
        if (closed) return;
        setWsConnected(true);
        ws.send(JSON.stringify({ type: 'ping', clientTs: Date.now() }));
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping', clientTs: Date.now() }));
          }
        }, 2000);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === 'pong' && msg.clientTs) {
            setLatencyMs(Math.max(1, Date.now() - Number(msg.clientTs)));
          } else if (msg.type === 'fleet' && Array.isArray(msg.buses)) {
            const filtered = applyFilter(msg.buses);
            setBuses(filtered);
            setSelectedId((prev) => {
              const liveBus = filtered.find(
                (b: LiveBusTelemetry) => b.gpsSource === 'live_device'
              );
              return prev || liveBus?.scheduleId || filtered[0]?.scheduleId || '';
            });
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (pingTimer) clearInterval(pingTimer);
        if (!closed) reconnectTimer = window.setTimeout(connect, 2000);
      };
    };

    connect();
    return () => {
      closed = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [filterOperatorId]);

  useEffect(() => {
    if (selectedScheduleId) {
      setSelectedId(selectedScheduleId);
    }
  }, [selectedScheduleId]);

  const bus = useMemo(
    () => buses.find((b) => b.scheduleId === selectedId) || buses[0] || null,
    [buses, selectedId]
  );

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [24.6949, 46.685],
      zoom: 6,
      maxZoom: 21,
      zoomControl: true,
    });
    const street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxNativeZoom: 18,
      maxZoom: 21,
    }).addTo(map);
    street.on('tileerror', () => {
      map.removeLayer(street);
      L.tileLayer('https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors © CARTO',
        maxNativeZoom: 18,
        maxZoom: 21,
      }).addTo(map);
    });

    stopLayerRef.current = L.layerGroup().addTo(map);
    routeLineRef.current = L.polyline([], {
      color: '#0f766e',
      weight: 4,
      opacity: 0.75,
      dashArray: '8, 6',
    }).addTo(map);
    trailLineRef.current = L.polyline([], {
      color: '#10b981',
      weight: 5,
      opacity: 0.95,
    }).addTo(map);

    busPulseRef.current = L.circleMarker([24.6949, 46.685], {
      radius: 18,
      color: '#10b981',
      fillColor: '#10b981',
      fillOpacity: 0.22,
      weight: 1.5,
    }).addTo(map);

    const busIcon = L.divIcon({
      className: '',
      html: '<div style="width:34px;height:34px;border-radius:50%;background:#10B981;border:3px solid #fff;display:flex;align-items:center;justify-content:center;font-size:18px;box-shadow:0 0 0 6px rgba(16,185,129,0.28),0 4px 12px rgba(0,0,0,0.35);">🚌</div>',
      iconSize: [34, 34],
      iconAnchor: [17, 17],
    });
    busMarkerRef.current = L.marker([24.6949, 46.685], { icon: busIcon, zIndexOffset: 1000 }).addTo(map) as unknown as L.CircleMarker;

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update map layers when bus telemetry updates
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !bus) return;

    const isLive = bus.gpsSource === 'live_device';
    const displayCoords: [number, number] =
      isLive || !bus.waypoints.length
        ? [bus.lat, bus.lng]
        : [bus.waypoints[0].lat, bus.waypoints[0].lng];

    const iconHtml = isLive
      ? '<div style="width:34px;height:34px;border-radius:50%;background:#10B981;border:3px solid #fff;display:flex;align-items:center;justify-content:center;font-size:18px;box-shadow:0 0 0 6px rgba(16,185,129,0.28),0 4px 12px rgba(0,0,0,0.35);">🚌</div>'
      : '<div style="width:34px;height:34px;border-radius:50%;background:#64748B;border:3px solid #fff;display:flex;align-items:center;justify-content:center;font-size:18px;box-shadow:0 4px 10px rgba(0,0,0,0.28);">🚌</div>';

    (busMarkerRef.current as unknown as L.Marker)?.setIcon(
      L.divIcon({
        className: '',
        html: iconHtml,
        iconSize: [34, 34],
        iconAnchor: [17, 17],
      })
    );
    busMarkerRef.current?.setLatLng(displayCoords);
    busPulseRef.current?.setLatLng(displayCoords);
    busPulseRef.current?.setStyle({
      opacity: isLive ? 1 : 0,
      fillOpacity: isLive ? 0.22 : 0,
    });

    if (isLive && bus.recentTrail && bus.recentTrail.length >= 2) {
      trailLineRef.current?.setLatLngs(
        bus.recentTrail.map((p) => [p.lat, p.lng] as [number, number])
      );
    } else {
      trailLineRef.current?.setLatLngs([]);
    }
    busMarkerRef.current?.bindPopup(
      isLive
        ? `<strong>${bus.busNumber}</strong> (${bus.operatorName})<br/>LIVE DEVICE GPS<br/>${bus.lat.toFixed(6)}, ${bus.lng.toFixed(6)} • ${bus.speedKmh} km/h • Moved ${Math.round(bus.totalMovedMeters ?? 0)}m`
        : `<strong>${bus.busNumber}</strong> (${bus.operatorName})<br/>Driver GPS Off — Trip Not Started<br/>Scheduled Origin: ${bus.origin}`
    );

    const routeKey = `${bus.scheduleId}-${bus.gpsSource}`;
    if (lastBusKeyRef.current !== routeKey) {
      lastBusKeyRef.current = routeKey;
      const wpCoords = bus.waypoints.map((w) => [w.lat, w.lng] as [number, number]);
      routeLineRef.current?.setLatLngs(wpCoords);

      if (stopLayerRef.current) {
        stopLayerRef.current.clearLayers();
        bus.waypoints.forEach((w, idx) => {
          const isTerm = idx === 0 || idx === bus.waypoints.length - 1;
          L.circleMarker([w.lat, w.lng], {
            radius: isTerm ? 7 : 4.5,
            color: '#0f172a',
            fillColor: isTerm ? '#f59e0b' : '#38bdf8',
            fillOpacity: 1,
            weight: 2,
          })
            .bindTooltip(w.label || `Stop ${idx + 1}`, { direction: 'top' })
            .addTo(stopLayerRef.current!);
        });
      }

      if (isLive) {
        map.setView(displayCoords, 15, { animate: true });
      } else if (wpCoords.length > 1) {
        map.fitBounds(L.latLngBounds(wpCoords), { padding: [35, 35] });
      }
    } else if (autoFollow && isLive) {
      map.panTo(displayCoords, { animate: true });
    }
  }, [bus, autoFollow]);

  return (
    <div className="tracking-panel">
      <div className="tracking-header">
        <div>
          <h3>Live Fleet Map (OpenStreetMap + WebSocket)</h3>
          <p className="muted">
            {bus
              ? `${bus.operatorName} • ${bus.busNumber} (${bus.origin} → ${bus.destination})`
              : 'Loading buses...'}
          </p>
        </div>
        <div className="toolbar-right">
          {bus && (
            <span
              className="pill"
              style={{
                background: bus.gpsSource === 'live_device' ? '#DCFCE7' : '#FEF3C7',
                color: bus.gpsSource === 'live_device' ? '#166534' : '#92400E',
              }}
            >
              {bus.gpsSource === 'live_device'
                ? 'REAL DEVICE GPS'
                : 'DRIVER GPS OFF • NOT STARTED'}
            </span>
          )}
          <div className="ws-pill">
            <span className={`dot ${wsConnected ? 'green' : 'amber'}`} />
            {wsConnected ? `LIVE WS • ${latencyMs ?? 3}ms` : 'Reconnecting...'}
          </div>
        </div>
      </div>

      <div className="bus-selector">
        {buses.slice(0, 10).map((b) => (
          <button
            key={b.scheduleId}
            className={`chip ${b.scheduleId === bus?.scheduleId ? 'active' : ''}`}
            onClick={() => setSelectedId(b.scheduleId)}
          >
            {b.gpsSource === 'live_device' ? 'LIVE • ' : ''}
            {b.busNumber} ({b.origin.slice(0, 3)}→{b.destination.slice(0, 3)})
          </button>
        ))}
        <button
          className={`chip ${autoFollow ? 'active' : ''}`}
          onClick={() => setAutoFollow((v) => !v)}
        >
          {autoFollow ? 'Auto-Follow: ON' : 'Auto-Follow: OFF'}
        </button>
        {bus && (
          <button
            className="chip"
            onClick={() => {
              if (bus.gpsSource === 'live_device') {
                mapRef.current?.setView([bus.lat, bus.lng], 16, { animate: true });
              } else if (bus.waypoints.length > 1) {
                mapRef.current?.fitBounds(
                  L.latLngBounds(bus.waypoints.map((w) => [w.lat, w.lng] as [number, number])),
                  { padding: [35, 35] }
                );
              }
            }}
          >
            {bus.gpsSource === 'live_device' ? 'Center on Bus' : 'Fit Planned Route'}
          </button>
        )}
      </div>

      <div className="tracking-grid">
        <div className="leaflet-wrap">
          <div ref={mapContainerRef} className="leaflet-box" />
        </div>

        {bus && (
          <div className="telemetry-stats">
            <div className="stat-box">
              <span className="stat-label">GPS Source</span>
              <strong>
                {bus.gpsSource === 'live_device'
                  ? `Real Mobile/Device GPS${bus.accuracyMeters ? ` (±${bus.accuracyMeters}m)` : ''}`
                  : 'Driver Location Not Available (Trip Not Started)'}
              </strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Exact Coordinates</span>
              <strong>
                {bus.gpsSource === 'live_device'
                  ? `${bus.lat.toFixed(6)}°, ${bus.lng.toFixed(6)}°`
                  : 'Waiting for Operator GPS'}
              </strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Destination ETA</span>
              <strong>
                {bus.gpsSource === 'live_device'
                  ? `${bus.etaMinutes} mins (${new Date(bus.etaIso).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })})`
                  : 'Trip Not Started'}
              </strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Live Speed, Bearing &amp; Distance Moved</span>
              <strong>
                {bus.gpsSource === 'live_device'
                  ? `${bus.speedKmh} km/h • ${bus.headingDeg}° • ${Math.round(bus.totalMovedMeters ?? 0)} m moved (Seq #${bus.seq ?? 1})`
                  : '-- km/h • Driver GPS Off'}
              </strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Nearest / Next Stop</span>
              <strong>
                {bus.gpsSource === 'live_device'
                  ? `${bus.nextStop} (~${bus.nextStopEtaMinutes}m)`
                  : `Not Started (Origin: ${bus.origin})`}
              </strong>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
