import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import React, { useEffect, useRef } from 'react';

interface StopPin {
  lat: number;
  lng: number;
  label: string;
  role: 'origin' | 'stop' | 'destination';
}

interface Props {
  points: StopPin[];
  height?: number;
  onPickMapCoords?: (lat: number, lng: number) => void;
}

export const RouteMapPreview: React.FC<Props> = ({ points, height = 250, onPickMapCoords }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const pickRef = useRef(onPickMapCoords);
  pickRef.current = onPickMapCoords;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [24.6949, 46.685],
      zoom: 5,
      maxZoom: 21,
      zoomControl: true,
    });
    const street = L.tileLayer(
      'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      { attribution: '© OpenStreetMap contributors', maxNativeZoom: 18, maxZoom: 21 }
    ).addTo(map);
    street.on('tileerror', () => {
      map.removeLayer(street);
      L.tileLayer('https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors © CARTO',
        maxNativeZoom: 18,
        maxZoom: 21,
      }).addTo(map);
    });
    layerRef.current = L.layerGroup().addTo(map);
    map.on('click', (e: L.LeafletMouseEvent) => {
      pickRef.current?.(
        Number(e.latlng.lat.toFixed(5)),
        Number(e.latlng.lng.toFixed(5))
      );
    });
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const grp = layerRef.current;
    if (!map || !grp) return;
    grp.clearLayers();
    if (!points.length) return;

    const coords = points.map((p) => [p.lat, p.lng] as [number, number]);
    if (coords.length >= 2) {
      L.polyline(coords, {
        color: '#0F766E',
        weight: 4,
        dashArray: '8, 6',
      }).addTo(grp);
    }
    points.forEach((p) => {
      const color =
        p.role === 'origin' ? '#10B981' : p.role === 'destination' ? '#7C3AED' : '#F59E0B';
      L.circleMarker([p.lat, p.lng], {
        radius: p.role === 'stop' ? 6 : 8,
        color: '#0F172A',
        fillColor: color,
        fillOpacity: 1,
        weight: 2,
      })
        .bindTooltip(p.label, { permanent: p.role !== 'stop', direction: 'top' })
        .addTo(grp);
    });
    if (coords.length > 1) {
      map.fitBounds(L.latLngBounds(coords), { padding: [32, 32] });
    } else {
      map.setView(coords[0], 11);
    }
  }, [points]);

  return (
    <div className="leaflet-wrap">
      <div ref={containerRef} style={{ width: '100%', height }} />
    </div>
  );
};
