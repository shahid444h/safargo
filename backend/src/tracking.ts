export interface GeoPoint {
  lat: number;
  lng: number;
  label?: string;
}

export interface CorridorGeometry {
  origin: string;
  destination: string;
  distanceKm: number;
  waypoints: GeoPoint[];
}

export interface LiveBusTelemetry {
  scheduleId: string;
  busNumber: string;
  operatorId: string;
  operatorName: string;
  origin: string;
  destination: string;
  lat: number;
  lng: number;
  headingDeg: number;
  speedKmh: number;
  accuracyMeters?: number;
  gpsSource: 'live_device' | 'simulated';
  seq: number;
  totalMovedMeters: number;
  recentTrail: GeoPoint[];
  progressPct: number;
  distanceCoveredKm: number;
  totalDistanceKm: number;
  etaMinutes: number;
  etaIso: string;
  nextStop: string;
  nextStopEtaMinutes: number;
  status: 'on_time' | 'boarding' | 'arriving_soon';
  departureTime?: string;
  arrivalTime?: string;
  durationMinutes?: number;
  lifecycleState?: 'draft' | 'published' | 'upcoming' | 'scheduled' | 'boarding' | 'in_progress' | 'completed' | 'cancelled' | 'expired';
  actualStartedAt?: string;
  actualCompletedAt?: string;
  earlyDeparture?: boolean;
  earlyDepartureMinutes?: number;
  earlyDepartureReason?: string;
  driverName?: string;
  driverPhone?: string;
  waypoints: GeoPoint[];
  updatedAtMs: number;
  lastRealGpsAtMs?: number;
}

export const CORRIDOR_GEOMETRIES: CorridorGeometry[] = [
  {
    origin: 'Riyadh',
    destination: 'Jeddah',
    distanceKm: 950,
    waypoints: [
      { lat: 24.6001, lng: 46.7523, label: 'Riyadh Central Terminal' },
      { lat: 24.4167, lng: 45.25, label: 'Al Quwaiiyah Highway 40' },
      { lat: 22.905, lng: 42.34, label: 'Afif / Halaban Rest Stop' },
      { lat: 21.2703, lng: 40.4158, label: 'Taif Al Hada Interchange' },
      { lat: 21.4858, lng: 39.1862, label: 'Jeddah Al Balad Terminal' },
    ],
  },
  {
    origin: 'Jeddah',
    destination: 'Riyadh',
    distanceKm: 950,
    waypoints: [
      { lat: 21.4858, lng: 39.1862, label: 'Jeddah Al Balad Terminal' },
      { lat: 21.2703, lng: 40.4158, label: 'Taif Al Hada Interchange' },
      { lat: 22.905, lng: 42.34, label: 'Afif / Halaban Rest Stop' },
      { lat: 24.4167, lng: 45.25, label: 'Al Quwaiiyah Highway 40' },
      { lat: 24.6001, lng: 46.7523, label: 'Riyadh Central Terminal' },
    ],
  },
  {
    origin: 'Riyadh',
    destination: 'Dammam',
    distanceKm: 410,
    waypoints: [
      { lat: 24.6001, lng: 46.7523, label: 'Riyadh Central Terminal' },
      { lat: 25.07, lng: 47.92, label: 'Khurais Highway 40' },
      { lat: 25.3836, lng: 49.5865, label: 'Al Ahsa / Hofuf Exit' },
      { lat: 26.4207, lng: 50.0888, label: 'Dammam Central Hub' },
    ],
  },
  {
    origin: 'Jeddah',
    destination: 'Makkah',
    distanceKm: 85,
    waypoints: [
      { lat: 21.4858, lng: 39.1862, label: 'Jeddah Al Balad Station' },
      { lat: 21.45, lng: 39.48, label: 'Haramain Expressway' },
      { lat: 21.4225, lng: 39.8262, label: 'Makkah Al Haram Terminal' },
    ],
  },
  {
    origin: 'Makkah',
    destination: 'Madinah',
    distanceKm: 450,
    waypoints: [
      { lat: 21.4225, lng: 39.8262, label: 'Makkah Al Haram Terminal' },
      { lat: 22.79, lng: 39.05, label: 'Rabigh Hijrah Highway' },
      { lat: 24.4672, lng: 39.6111, label: 'Madinah Al Haram Terminal' },
    ],
  },
  {
    origin: 'Jeddah',
    destination: 'Madinah',
    distanceKm: 415,
    waypoints: [
      { lat: 21.4858, lng: 39.1862, label: 'Jeddah Al Balad Terminal' },
      { lat: 22.79, lng: 39.05, label: 'Rabigh Highway 15' },
      { lat: 24.4672, lng: 39.6111, label: 'Madinah Al Haram Terminal' },
    ],
  },
  {
    origin: 'Hyderabad',
    destination: 'Bengaluru',
    distanceKm: 575,
    waypoints: [
      { lat: 17.385, lng: 78.4867, label: 'MGBS / Shamshabad (Hyderabad)' },
      { lat: 16.7488, lng: 77.9845, label: 'Jadcherla NH44' },
      { lat: 15.8281, lng: 78.0373, label: 'Kurnool Toll Plaza' },
      { lat: 14.6819, lng: 77.6006, label: 'Anantapur Highway Hub' },
      { lat: 13.4326, lng: 77.728, label: 'Chikkaballapur' },
      { lat: 12.9716, lng: 77.5946, label: 'Majestic Terminal (Bengaluru)' },
    ],
  },
  {
    origin: 'Bengaluru',
    destination: 'Hyderabad',
    distanceKm: 575,
    waypoints: [
      { lat: 12.9716, lng: 77.5946, label: 'Majestic Terminal (Bengaluru)' },
      { lat: 13.4326, lng: 77.728, label: 'Chikkaballapur' },
      { lat: 14.6819, lng: 77.6006, label: 'Anantapur Highway Hub' },
      { lat: 15.8281, lng: 78.0373, label: 'Kurnool Toll Plaza' },
      { lat: 16.7488, lng: 77.9845, label: 'Jadcherla NH44' },
      { lat: 17.385, lng: 78.4867, label: 'MGBS / Shamshabad (Hyderabad)' },
    ],
  },
  {
    origin: 'Hyderabad',
    destination: 'Vijayawada',
    distanceKm: 275,
    waypoints: [
      { lat: 17.385, lng: 78.4867, label: 'MGBS / LB Nagar (Hyderabad)' },
      { lat: 17.251, lng: 78.938, label: 'Choutuppal NH65' },
      { lat: 17.1415, lng: 79.6236, label: 'Suryapet Food Court' },
      { lat: 16.9765, lng: 79.968, label: 'Kodad Bypass' },
      { lat: 16.5062, lng: 80.648, label: 'PNBS Terminal (Vijayawada)' },
    ],
  },
  {
    origin: 'Vijayawada',
    destination: 'Hyderabad',
    distanceKm: 275,
    waypoints: [
      { lat: 16.5062, lng: 80.648, label: 'PNBS Terminal (Vijayawada)' },
      { lat: 16.9765, lng: 79.968, label: 'Kodad Bypass' },
      { lat: 17.1415, lng: 79.6236, label: 'Suryapet Food Court' },
      { lat: 17.251, lng: 78.938, label: 'Choutuppal NH65' },
      { lat: 17.385, lng: 78.4867, label: 'MGBS / LB Nagar (Hyderabad)' },
    ],
  },
  {
    origin: 'Hyderabad',
    destination: 'Pune',
    distanceKm: 560,
    waypoints: [
      { lat: 17.385, lng: 78.4867, label: 'Miyapur / MGBS (Hyderabad)' },
      { lat: 17.6805, lng: 77.606, label: 'Zaheerabad NH65' },
      { lat: 17.854, lng: 77.01, label: 'Humnabad' },
      { lat: 17.6599, lng: 75.9064, label: 'Solapur Express Bypass' },
      { lat: 18.5204, lng: 73.8567, label: 'Swargate Hub (Pune)' },
    ],
  },
  {
    origin: 'Pune',
    destination: 'Hyderabad',
    distanceKm: 560,
    waypoints: [
      { lat: 18.5204, lng: 73.8567, label: 'Swargate Hub (Pune)' },
      { lat: 17.6599, lng: 75.9064, label: 'Solapur Express Bypass' },
      { lat: 17.854, lng: 77.01, label: 'Humnabad' },
      { lat: 17.6805, lng: 77.606, label: 'Zaheerabad NH65' },
      { lat: 17.385, lng: 78.4867, label: 'Miyapur / MGBS (Hyderabad)' },
    ],
  },
  {
    origin: 'Hyderabad',
    destination: 'Chennai',
    distanceKm: 625,
    waypoints: [
      { lat: 17.385, lng: 78.4867, label: 'MGBS Central (Hyderabad)' },
      { lat: 17.05, lng: 79.26, label: 'Narketpally' },
      { lat: 15.5057, lng: 80.0499, label: 'Ongole NH16' },
      { lat: 14.4426, lng: 79.9865, label: 'Nellore Bypass' },
      { lat: 13.0827, lng: 80.2707, label: 'Koyambedu CMBT (Chennai)' },
    ],
  },
  {
    origin: 'Hyderabad',
    destination: 'Tirupati',
    distanceKm: 555,
    waypoints: [
      { lat: 17.385, lng: 78.4867, label: 'MGBS Central (Hyderabad)' },
      { lat: 15.8281, lng: 78.0373, label: 'Kurnool' },
      { lat: 14.4673, lng: 78.8242, label: 'Kadapa' },
      { lat: 13.6288, lng: 79.4192, label: 'Tirupati Central Bus Stand' },
    ],
  },
  {
    origin: 'Hyderabad',
    destination: 'Mumbai',
    distanceKm: 710,
    waypoints: [
      { lat: 17.385, lng: 78.4867, label: 'Gachibowli / MGBS (Hyderabad)' },
      { lat: 17.6599, lng: 75.9064, label: 'Solapur' },
      { lat: 18.5204, lng: 73.8567, label: 'Pune Expressway' },
      { lat: 19.076, lng: 72.8777, label: 'Dadar TT (Mumbai)' },
    ],
  },
];

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function findCorridorGeometry(
  origin: string,
  destination: string,
  fallbackCoords?: {
    originLat?: number;
    originLng?: number;
    destLat?: number;
    destLng?: number;
    distanceKm?: number;
  }
): CorridorGeometry {
  const match = CORRIDOR_GEOMETRIES.find(
    (c) =>
      c.origin.toLowerCase() === origin.toLowerCase() &&
      c.destination.toLowerCase() === destination.toLowerCase()
  );
  if (match) return match;

  if (
    fallbackCoords?.originLat !== undefined &&
    fallbackCoords?.originLng !== undefined &&
    fallbackCoords?.destLat !== undefined &&
    fallbackCoords?.destLng !== undefined
  ) {
    const midLat = (fallbackCoords.originLat + fallbackCoords.destLat) / 2;
    const midLng = (fallbackCoords.originLng + fallbackCoords.destLng) / 2;
    const dist =
      fallbackCoords.distanceKm ??
      Math.max(
        20,
        Math.round(
          haversineKm(
            { lat: fallbackCoords.originLat, lng: fallbackCoords.originLng },
            { lat: fallbackCoords.destLat, lng: fallbackCoords.destLng }
          ) * 1.16
        )
      );
    return {
      origin,
      destination,
      distanceKm: dist,
      waypoints: [
        {
          lat: fallbackCoords.originLat,
          lng: fallbackCoords.originLng,
          label: `${origin} Terminal`,
        },
        {
          lat: Number(midLat.toFixed(5)),
          lng: Number(midLng.toFixed(5)),
          label: `${origin}–${destination} Highway Midpoint`,
        },
        {
          lat: fallbackCoords.destLat,
          lng: fallbackCoords.destLng,
          label: `${destination} Terminal`,
        },
      ],
    };
  }

  return {
    origin,
    destination,
    distanceKm: 380,
    waypoints: [
      { lat: 24.6001, lng: 46.7523, label: `${origin} Terminal` },
      { lat: 23.8, lng: 44.5, label: 'Saudi Expressway Midpoint' },
      { lat: 21.4858, lng: 39.1862, label: `${destination} Terminal` },
    ],
  };
}

export function computeHeadingDeg(a: GeoPoint, b: GeoPoint): number {
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

export function interpolateWaypoints(
  waypoints: GeoPoint[],
  progress01: number
): { lat: number; lng: number; headingDeg: number; nextStop: string; segProgress: number } {
  const clamped = Math.max(0, Math.min(1, progress01));
  if (waypoints.length < 2) {
    return {
      lat: waypoints[0]?.lat ?? 17.385,
      lng: waypoints[0]?.lng ?? 78.4867,
      headingDeg: 0,
      nextStop: waypoints[0]?.label ?? 'Terminal',
      segProgress: 1,
    };
  }
  const segments = waypoints.length - 1;
  const scaled = clamped * segments;
  const idx = Math.min(segments - 1, Math.floor(scaled));
  const localT = scaled - idx;
  const p1 = waypoints[idx];
  const p2 = waypoints[idx + 1];

  return {
    lat: Number((p1.lat + (p2.lat - p1.lat) * localT).toFixed(6)),
    lng: Number((p1.lng + (p2.lng - p1.lng) * localT).toFixed(6)),
    headingDeg: computeHeadingDeg(p1, p2),
    nextStop: p2.label || 'Next Stop',
    segProgress: localT,
  };
}
