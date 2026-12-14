export type TimeBucket = 'morning' | 'afternoon' | 'evening' | 'night';

export type SeatType =
  | 'standard'
  | 'window'
  | 'aisle'
  | 'recliner'
  | 'sleeper'
  | 'upper_berth'
  | 'lower_berth';
export type SeatStatus = 'available' | 'reserved' | 'booked';

export interface Operator {
  id: string;
  name: string;
  code: string;
  logoColor: string;
  rating: number;
  reviewCount: number;
  fleetType: string;
  verified: boolean;
  loginEmail?: string;
  contactEmail?: string;
}

export interface RouteStop {
  city: string;
  terminal: string;
  timeOffsetMinutes: number;
}

export interface Schedule {
  id: string;
  operatorId: string;
  busNumber: string;
  busName: string;
  busClass: string;
  origin: string;
  originTerminal: string;
  boardingPoints?: string[];
  destination: string;
  destinationTerminal: string;
  droppingPoints?: string[];
  departureTime: string;
  arrivalTime: string;
  durationMinutes: number;
  price: number;
  currency: string;
  busImages?: string[];
  totalSeats: number;
  amenities: string[];
  cancellationPolicy: string;
  stops: RouteStop[];
  status: string;
  acType?: 'AC' | 'Non-AC';
  coachType?: string;
  stopsCount?: number;
  originalPrice?: number;
  discountLabel?: string;
  freeCancellation?: boolean;
  liveTrackingAvailable?: boolean;
  lifecycleState?: 'draft' | 'published' | 'upcoming' | 'scheduled' | 'boarding' | 'in_progress' | 'completed' | 'cancelled' | 'expired';
  actualStartedAt?: string;
  actualCompletedAt?: string;
  earlyDeparture?: boolean;
  earlyDepartureMinutes?: number;
  earlyDepartureReason?: string;
  operator: Operator;
  availableSeats: number;
  departureBucket: TimeBucket;
  arrivalBucket: TimeBucket;
}

export interface BusInteriorElement {
  id: string;
  deck: 'lower' | 'upper';
  row: number;
  col: number;
  cellType: 'driver' | 'door' | 'emergency_exit' | 'aisle' | 'space' | string;
}

export interface SeatLayoutItem {
  seatNumber: string;
  row: number;
  col: number;
  deck?: 'lower' | 'upper';
  cellType?: string;
  type: SeatType;
  priceMultiplier: number;
  price?: number;
  status: SeatStatus;
  blockedByOperator?: boolean;
  heldBySessionId?: string;
  holdExpiresAt?: string;
}

export interface SeatHold {
  id: string;
  sessionId: string;
  scheduleId: string;
  returnScheduleId?: string;
  outboundSeats: string[];
  returnSeats: string[];
  createdAt: string;
  expiresAt: string;
  status: 'active' | 'converted' | 'expired' | 'released';
}

export type BookingStatus =
  | 'CONFIRMED'
  | 'PENDING_OPERATOR'
  | 'ONBOARDED'
  | 'CANCELLED'
  | 'COMPLETED'
  | 'REJECTED';

export type PaymentMethod = 'card' | 'upi' | 'wallet' | 'points_combo';

export interface SeatQrTicket {
  ticketId: string;
  seat: string;
  passengerName?: string;
  passengerEmail?: string;
  passengerPhone?: string;
  qrCodePayload: string;
  checkedIn: boolean;
  checkInStatus?: 'ONBOARDED';
  checkedInAt?: string;
  checkInLocation?: string;
  scannedByOperatorId?: string;
  onboardingEmailSent?: boolean;
  onboardingEmailError?: string;
}

export interface SeatPassengerInfo {
  seat: string;
  name: string;
  age?: string;
  gender?: string;
  email?: string;
  phone?: string;
}

export interface JourneyLeg {
  scheduleId: string;
  operatorId: string;
  operatorName: string;
  busName: string;
  busNumber: string;
  origin: string;
  originTerminal: string;
  boardingPoint?: string;
  destination: string;
  destinationTerminal: string;
  droppingPoint?: string;
  departureTime: string;
  arrivalTime: string;
  seats: string[];
  seatPassengers?: SeatPassengerInfo[];
  seatQrTickets?: SeatQrTicket[];
  fare: number;
  qrCodePayload: string;
  checkedIn: boolean;
  checkedInAt?: string;
}

export interface Booking {
  id: string;
  pnr: string;
  userId: string;
  bookedByRole?: 'passenger' | 'agent';
  agentAgencyName?: string;
  packageName?: string;
  passengerName: string;
  passengerEmail: string;
  passengerPhone: string;
  tripType: 'one-way' | 'round-trip';
  outbound: JourneyLeg;
  returnLeg?: JourneyLeg;
  subtotal: number;
  discountAmount: number;
  promoCode?: string;
  pointsRedeemed: number;
  pointsEarned: number;
  totalPaid: number;
  paymentMethod: PaymentMethod;
  paymentTransactionId: string;
  status: BookingStatus;
  operatorConfirmed: boolean;
  cancellationReason?: string;
  cancellationCategory?: string;
  cancellationFee?: number;
  cancelledBy?: 'customer' | 'operator' | 'agent' | 'admin';
  cancelledAt?: string;
  refundAmount?: number;
  refundStatus?: 'none' | 'pending_admin' | 'processing' | 'refunded' | 'rejected';
  tripLifecycleState?: 'draft' | 'published' | 'upcoming' | 'scheduled' | 'boarding' | 'in_progress' | 'completed' | 'cancelled' | 'expired';
  isLiveTrip?: boolean;
  actualStartedAt?: string;
  actualCompletedAt?: string;
  hasReview?: boolean;
  existingReview?: {
    id: string;
    rating: number;
    comment: string;
    createdAt: string;
    operatorResponse?: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface Review {
  id: string;
  bookingId?: string;
  scheduleId?: string;
  operatorId: string;
  userId: string;
  passengerName: string;
  rating: number;
  comment: string;
  requiresAttention?: boolean;
  attentionReason?: string;
  operatorResponse?: string;
  operatorRespondedAt?: string;
  escalationStatus?: 'none' | 'needs_attention' | 'escalated_by_safargo' | 'resolved';
  escalatedAt?: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  userId: string;
  bookingId?: string;
  subject: string;
  category: 'booking' | 'refund' | 'boarding' | 'app' | 'other';
  message: string;
  status: 'open' | 'in_progress' | 'resolved';
  createdAt: string;
  replies: { sender: 'user' | 'support'; text: string; timestamp: string }[];
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  body: string;
  type:
    | 'booking'
    | 'hold'
    | 'refund'
    | 'loyalty'
    | 'promo'
    | 'anniversary'
    | 'event'
    | 'trip_cancelled'
    | 'trip_live'
    | 'trip_completed'
    | 'abandoned_search'
    | 'review_escalation';
  read: boolean;
  metadata?: {
    scheduleId?: string;
    bookingId?: string;
    pnr?: string;
    searchId?: string;
    reviewed?: boolean;
    origin?: string;
    destination?: string;
    date?: string;
    alternativeScheduleIds?: string[];
  };
  createdAt: string;
}

export interface LoyaltyAccount {
  userId: string;
  name: string;
  email: string;
  phone: string;
  phoneE164?: string;
  countryCode?: string;
  mobileVerified?: boolean;
  emailVerified?: boolean;
  accountStatus?: 'active' | 'pending_verification';
  points: number;
  lifetimePoints: number;
  tier: 'Silver' | 'Gold' | 'Platinum';
  claimedRewards: string[];
  createdAt?: string;
  history: {
    id: string;
    description: string;
    pointsDelta: number;
    createdAt: string;
  }[];
}

export interface PendingBookingFlow {
  outboundSchedule: Schedule;
  outboundSeats: string[];
  outboundFare: number;
  outboundBoardingPoint?: string;
  outboundDroppingPoint?: string;
  returnSchedule: Schedule | null;
  returnSeats: string[];
  returnFare: number;
  returnBoardingPoint?: string;
  returnDroppingPoint?: string;
}

export interface PromoCampaign {
  code: string;
  title: string;
  description: string;
  discountPercent: number;
  maxDiscount: number;
  minSpend: number;
  active: boolean;
}

export interface RewardCatalogItem {
  id: string;
  title: string;
  description: string;
  pointsCost: number;
  promoCode: string;
  discountValue: number;
}

export interface GeoPoint {
  lat: number;
  lng: number;
  label?: string;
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
  gpsSource: 'live_device' | 'simulated' | 'unavailable';
  lastRealGpsAtMs?: number | null;
  driverName?: string;
  driverPhone?: string;
  seq?: number;
  totalMovedMeters?: number;
  recentTrail?: GeoPoint[];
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
  waypoints: GeoPoint[];
  updatedAtMs: number;
}
