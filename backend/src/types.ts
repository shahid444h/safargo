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

export type BusCellType =
  | 'seat'
  | 'sleeper_single'
  | 'sleeper_double'
  | 'semi_sleeper'
  | 'driver'
  | 'door'
  | 'emergency_exit'
  | 'aisle'
  | 'space';

export interface BusSeatCell {
  id: string;
  deck: 'lower' | 'upper';
  row: number;
  col: number;
  rowSpan?: number;
  colSpan?: number;
  cellType: BusCellType;
  seatNumber?: string;
  seatType?: SeatType;
  defaultPrice?: number;
  defaultMultiplier?: number;
  isWindow?: boolean;
}

export interface RegisteredBus {
  id: string;
  operatorId: string;
  busName: string;
  registrationNumber: string;
  category: 'AC Sleeper' | 'Executive Coach' | 'Luxury Express' | 'Semi-Sleeper' | 'Standard AC';
  acType: 'AC' | 'Non-AC';
  coachType: 'Seater' | 'Sleeper' | 'Semi-Sleeper' | 'Seater+Sleeper';
  layoutPreset: string;
  hasUpperDeck: boolean;
  rows: number;
  cols: number;
  upperRows?: number;
  upperCols?: number;
  totalSeats: number;
  driverName?: string;
  driverPhone?: string;
  amenities: string[];
  images: string[];
  seats: BusSeatCell[];
  createdAt: string;
  updatedAt: string;
}

export interface SeatTemplate {
  id: string;
  operatorId: string;
  name: string;
  layoutPreset: string;
  hasUpperDeck: boolean;
  rows: number;
  cols: number;
  upperRows?: number;
  upperCols?: number;
  totalSeats: number;
  seats: BusSeatCell[];
  createdAt: string;
}

export interface AccountStatusChangeRecord {
  id: string;
  previousStatus: string;
  newStatus: string;
  action: 'approved' | 'rejected' | 'suspended' | 'unsuspended' | 'pending';
  reason: string;
  actor: string;
  createdAt: string;
}

export interface AdminAccountNote {
  id: string;
  note: string;
  actor: string;
  createdAt: string;
}

export interface RefundDecisionRecord {
  id: string;
  decision: 'requested' | 'approved' | 'rejected' | 'reopened' | 'retry' | 'failed';
  previousStatus: string;
  newStatus: string;
  amount: number;
  reason?: string;
  actor: string;
  transactionId?: string;
  createdAt: string;
}

export interface OperatorSettlementPayout {
  id: string;
  settlementRef: string;
  operatorId: string;
  operatorName: string;
  periodStart?: string;
  periodEnd?: string;
  grossAmount: number;
  commissionAmount: number;
  refundDeductions: number;
  penaltyDeductions: number;
  netPayableAmount: number;
  amountPaid: number;
  remainingBalanceAfter: number;
  currency: string;
  paymentMethod: 'bank_transfer' | 'neft_rtgs' | 'imps' | 'upi' | 'sarie_iban' | 'cheque';
  transactionReference: string;
  status: 'pending' | 'processing' | 'paid' | 'failed';
  failureReason?: string;
  tripIds: string[];
  bookingIds: string[];
  notes?: string;
  createdBy: string;
  paidAt?: string;
  history: {
    id: string;
    status: 'pending' | 'processing' | 'paid' | 'failed';
    amount: number;
    reference?: string;
    reason?: string;
    actor: string;
    createdAt: string;
  }[];
  createdAt: string;
  updatedAt: string;
}

export interface Operator {
  id: string;
  name: string;
  code: string;
  logoColor: string;
  rating: number;
  reviewCount: number;
  fleetType: string;
  verified: boolean;
  accountStatus?: 'active' | 'pending' | 'suspended' | 'rejected';
  rejectionReason?: string;
  contactEmail?: string;
  loginEmail?: string;
  passwordHash?: string;
  phone?: string;
  hqCity?: string;
  taxId?: string;
  fleetSize?: number;
  amenities?: string[];
  licenseNumber?: string;
  currency?: string;
  mobileVerified?: boolean;
  kycDocuments?: { type: string; reference: string; verified: boolean; uploadedAt?: string }[];
  bankAccount?: {
    accountHolder?: string;
    bankName?: string;
    accountNumber?: string;
    ifscOrIban?: string;
    upiId?: string;
  };
  suspensionHistory?: AccountStatusChangeRecord[];
  adminNotes?: AdminAccountNote[];
  createdAt?: string;
}

export interface ApprovedRoute {
  id: string;
  operatorId: string;
  origin: string;
  originTerminal: string;
  destination: string;
  destinationTerminal: string;
  originLat?: number;
  originLng?: number;
  destLat?: number;
  destLng?: number;
  distanceKm: number;
  estimatedMinutes: number;
  basePrice: number;
  stops?: RouteStop[];
  boardingPoints?: string[];
  droppingPoints?: string[];
  busId?: string;
  status?: 'draft' | 'published';
  approvalStatus?: 'approved' | 'pending' | 'rejected';
  approved: boolean;
  autoScheduleId?: string;
  createdAt: string;
}

export interface RouteStop {
  city: string;
  terminal: string;
  timeOffsetMinutes: number;
  arrivalTime?: string;
  departureTime?: string;
  canBoard?: boolean;
  canDrop?: boolean;
  address?: string;
  landmark?: string;
  lat?: number;
  lng?: number;
}

export type LocationCategory =
  | 'bus_terminal'
  | 'bus_station'
  | 'metro_station'
  | 'landmark'
  | 'pickup_point'
  | 'private_boarding';

export type StationType =
  | 'terminal'
  | 'highway_hub'
  | 'metro_bay'
  | 'city_point'
  | 'intermediate';

export interface SmartLocation {
  id: string;
  name: string;
  city: string;
  state: string;
  country: string;
  address: string;
  landmark: string;
  lat: number;
  lng: number;
  category: LocationCategory;
  stationType: StationType;
  isPopular: boolean;
  active: boolean;
  aliases: string[];
  boardingEligible: boolean;
  droppingEligible: boolean;
  popularityRank?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface StopPointDetail {
  name: string;
  address: string;
  landmark: string;
  timeOffsetMinutes: number;
  time?: string;
  lat?: number;
  lng?: number;
}

export interface BookingAddOnOption {
  id: string;
  title: string;
  description: string;
  price: number;
  perSeat: boolean;
}

export interface SelectedAddOn {
  id: string;
  title: string;
  price: number;
  quantity: number;
  totalPrice: number;
}

export type TripLifecycleState =
  | 'draft'
  | 'published'
  | 'upcoming'
  | 'boarding'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'expired';

export interface Schedule {
  id: string;
  operatorId: string;
  busId?: string;
  routeId?: string;
  busNumber: string;
  busName: string;
  busClass:
    | 'AC Sleeper'
    | 'Executive Coach'
    | 'Luxury Express'
    | 'Semi-Sleeper'
    | 'Standard AC';
  origin: string;
  originTerminal: string;
  destination: string;
  destinationTerminal: string;
  boardingPoints?: string[];
  droppingPoints?: string[];
  boardingPointDetails?: StopPointDetail[];
  droppingPointDetails?: StopPointDetail[];
  departureTime: string; // ISO string
  arrivalTime: string; // ISO string
  durationMinutes: number;
  price: number;
  originalPrice?: number;
  discountPercent?: number;
  busImages?: string[];
  specialOfferText?: string;
  currency: string;
  totalSeats: number;
  driverName?: string;
  driverPhone?: string;
  amenities: string[];
  cancellationPolicy: string;
  freeCancellation?: boolean;
  instantConfirmation?: boolean;
  liveTrackingEnabled?: boolean;
  ladiesSeats?: string[];
  supportedAddOns?: BookingAddOnOption[];
  stops: RouteStop[];
  status: 'scheduled' | 'boarding' | 'departed' | 'completed' | 'cancelled';
  tripStatus?: 'draft' | 'published' | 'in_progress' | 'completed' | 'cancelled';
  lifecycleState?: TripLifecycleState;
  actualStartedAt?: string;
  actualCompletedAt?: string;
  earlyDeparture?: boolean;
  earlyDepartureMinutes?: number;
  earlyDepartureReason?: string;
  earlyDepartureBy?: string;
  assignedDriverName?: string;
  assignedDriverPhone?: string;
  cancelledReason?: string;
  cancelledAt?: string;
  lateCancellationLiability?: boolean;
  seatPricing?: Record<string, number>;
  blockedSeats?: string[];
  customSeats?: BusSeatCell[];
  weekendSurchargePct?: number;
}

export interface SeatLayoutItem {
  seatNumber: string;
  row: number;
  col: number; // grid column index
  deck?: 'lower' | 'upper';
  cellType?: BusCellType;
  rowSpan?: number;
  colSpan?: number;
  type: SeatType;
  priceMultiplier: number;
  price: number;
  status: SeatStatus;
  ladiesOnly?: boolean;
  blockedByOperator?: boolean;
  passengerName?: string;
  bookingPnr?: string;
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
  expiresAt: string; // 5 minutes from createdAt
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
  scheduleId?: string;
  journeyDate?: string;
  qrSecretToken?: string;
  qrCodePayload: string;
  checkedIn: boolean;
  checkInStatus?: 'ONBOARDED';
  checkedInAt?: string;
  checkInLocation?: string;
  scannedByOperatorId?: string;
  scannedByStaff?: string;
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
  agentId?: string;
  agentAgencyName?: string;
  packageName?: string;
  wholeBusCharter?: boolean;
  passengerName: string;
  passengerEmail: string;
  passengerPhone: string;
  tripType: 'one-way' | 'round-trip';
  outbound: JourneyLeg;
  returnLeg?: JourneyLeg;
  subtotal: number;
  addOnsTotal?: number;
  addOns?: SelectedAddOn[];
  taxAmount?: number;
  convenienceFee?: number;
  discountAmount: number;
  promoCode?: string;
  pointsRedeemed: number;
  pointsEarned: number;
  totalPaid: number;
  paymentMethod: PaymentMethod;
  paymentOrderId?: string;
  paymentTransactionId: string;
  nationality?: string;
  idType?: string;
  idNumber?: string;
  status: BookingStatus;
  operatorConfirmed: boolean;
  cancellationReason?: string;
  cancellationCategory?: string;
  cancellationFee?: number;
  cancelledBy?: 'customer' | 'operator' | 'agent' | 'admin';
  cancelledAt?: string;
  requestedRefundAmount?: number;
  refundAmount?: number;
  refundStatus?: 'none' | 'pending_admin' | 'processing' | 'refunded' | 'rejected' | 'failed';
  refundApprovedAt?: string;
  refundApprovedBy?: string;
  refundRejectedReason?: string;
  refundFailureReason?: string;
  refundTransactionId?: string;
  refundHistory?: RefundDecisionRecord[];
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
  categories?: {
    punctuality?: number;
    cleanliness?: number;
    comfort?: number;
    staff?: number;
  };
  requiresAttention?: boolean;
  attentionReason?: string;
  operatorResponse?: string;
  operatorRespondedAt?: string;
  escalationStatus?: 'none' | 'needs_attention' | 'escalated_by_safargo' | 'resolved';
  escalatedAt?: string;
  escalationEmailSentAt?: string;
  escalationEmailProvider?: string;
  escalationEmailError?: string;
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
    bookingId?: string;
    scheduleId?: string;
    origin?: string;
    destination?: string;
    date?: string;
    searchId?: string;
    reviewed?: boolean;
    alternativeScheduleIds?: string[];
  };
  createdAt: string;
}

export interface OperatorLiabilityRecord {
  id: string;
  operatorId: string;
  scheduleId: string;
  route: string;
  departureTime: string;
  cancelledAt: string;
  hoursBeforeDeparture: number;
  reason: string;
  affectedBookingsCount: number;
  affectedBookingIds: string[];
  totalRefundedToCustomers: number;
  penaltyAmount: number;
  liableForCustomerBookings: boolean;
  currency: string;
}

export interface OperatorAlert {
  id: string;
  operatorId: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'urgent';
  reviewId?: string;
  read: boolean;
  createdAt: string;
}

export interface TravelAgent {
  id: string;
  agencyName: string;
  agencyCode: string;
  contactName: string;
  email: string;
  phone: string;
  licenseNumber: string;
  accountStatus: 'active' | 'pending' | 'suspended' | 'rejected';
  verified: boolean;
  passwordHash?: string;
  suspensionHistory?: AccountStatusChangeRecord[];
  adminNotes?: AdminAccountNote[];
  createdAt: string;
}

export interface SavedPassengerProfile {
  id: string;
  name: string;
  age?: string;
  gender?: 'M' | 'F' | 'Other';
  nationality?: string;
  idType?: string;
  idNumber?: string;
}

export interface PaymentOrder {
  orderId: string;
  userId: string;
  idempotencyKey: string;
  holdId?: string;
  sessionId: string;
  scheduleId: string;
  outboundSeats: string[];
  returnScheduleId?: string;
  returnSeats?: string[];
  boardingPoint?: string;
  droppingPoint?: string;
  returnBoardingPoint?: string;
  returnDroppingPoint?: string;
  seatPassengers?: SeatPassengerInfo[];
  addOns?: SelectedAddOn[];
  passengerName: string;
  passengerEmail: string;
  passengerPhone: string;
  nationality?: string;
  idType?: string;
  idNumber?: string;
  specialInstructions?: string;
  promoCode?: string;
  redeemPoints: number;
  seatFareTotal: number;
  addOnsTotal: number;
  taxAmount: number;
  convenienceFee: number;
  discountAmount: number;
  amount: number;
  currency: string;
  paymentMethod: PaymentMethod;
  signature: string;
  status: 'created' | 'pending' | 'succeeded' | 'failed';
  bookingId?: string;
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PassengerAccount {
  id: string;
  name: string;
  email: string;
  phone: string;
  phoneE164?: string;
  countryCode?: string;
  nationality?: string;
  savedPassengers?: SavedPassengerProfile[];
  favoriteRoutes?: { origin: string; destination: string }[];
  favoriteOperators?: string[];
  recentSearches?: { origin: string; destination: string; date: string; searchedAt: string }[];
  preferredCurrency?: string;
  themeMode?: 'light' | 'dark';
  mobileVerified?: boolean;
  emailVerified?: boolean;
  accountStatus?: 'active' | 'pending_verification' | 'suspended' | 'rejected';
  suspensionHistory?: AccountStatusChangeRecord[];
  adminNotes?: AdminAccountNote[];
  passwordHash?: string;
  points: number;
  lifetimePoints: number;
  tier: 'Silver' | 'Gold' | 'Platinum';
  claimedRewards: string[];
  history: {
    id: string;
    description: string;
    pointsDelta: number;
    createdAt: string;
  }[];
  createdAt: string;
}

export interface OtpChallengeRecord {
  id: string;
  target: string; // normalized E.164 phone or lowercase email
  channel: 'sms' | 'email';
  purpose:
    | 'register_mobile'
    | 'login_otp'
    | 'verify_email'
    | 'reset_password'
    | 'operator_signup'
    | 'operator_login_otp';
  codeHash: string;
  salt: string;
  attemptsLeft: number;
  sendCountWindow: number;
  windowStartAtMs: number;
  resendAvailableAtMs: number;
  expiresAtMs: number;
  provider?: 'twilio_verify' | 'twilio' | 'resend' | 'brevo' | 'smtp' | 'email_webhook' | 'sandbox_outbox';
  verifiedAt?: string;
  resetToken?: string;
  resetTokenExpiresAtMs?: number;
  verificationProofToken?: string;
  verificationProofExpiresAtMs?: number;
  accountId?: string;
  role?: 'passenger' | 'operator';
}

export interface AuthSession {
  token: string;
  role: 'passenger' | 'operator' | 'admin' | 'agent';
  userId?: string;
  operatorId?: string;
  agentId?: string;
  email: string;
  createdAt: string;
}

export interface LoyaltyAccount {
  userId: string;
  name: string;
  email: string;
  phone: string;
  countryCode?: string;
  mobileVerified?: boolean;
  emailVerified?: boolean;
  accountStatus?: 'active' | 'pending_verification' | 'suspended' | 'rejected';
  suspensionHistory?: AccountStatusChangeRecord[];
  adminNotes?: AdminAccountNote[];
  points: number;
  lifetimePoints: number;
  tier: 'Silver' | 'Gold' | 'Platinum';
  claimedRewards: string[];
  nationality?: string;
  savedPassengers?: SavedPassengerProfile[];
  favoriteRoutes?: { origin: string; destination: string }[];
  favoriteOperators?: string[];
  recentSearches?: { origin: string; destination: string; date: string; searchedAt: string }[];
  preferredCurrency?: string;
  themeMode?: 'light' | 'dark';
  createdAt?: string;
  history: {
    id: string;
    description: string;
    pointsDelta: number;
    createdAt: string;
  }[];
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

export interface PlatformConfig {
  holdDurationSeconds: number;
  customerFreeCancelHours: number;
  customerLateCancelFeePct: number;
  customerUrgentCancelHours: number;
  customerUrgentCancelFeePct: number;
  operatorCutoffHours: number;
  operatorCancelRuleMode: 'at_least_24h_before' | 'within_24h_of_departure';
  lateOperatorPenaltyPct: number;
  agentMinAdvanceHours: number;
  agentCommissionPct: number;
  commissionRatePct: number;
  taxPercent: number;
  loyaltyEarnPer100: number;
  loyaltyPointsPerCurrencyUnit: number;
  requireRouteApproval: boolean;
  supportedCurrencies: string[];
  supportedLanguages: string[];
}

export interface FinancialLedgerEntry {
  id: string;
  transactionId?: string;
  relatedEntryId?: string;
  settlementId?: string;
  scheduleId?: string;
  eventType:
    | 'payment_captured'
    | 'payment_failed'
    | 'refund_requested'
    | 'refund_approved'
    | 'refund_rejected'
    | 'refund_reopened'
    | 'refund_issued'
    | 'refund_failed'
    | 'commission_accrued'
    | 'operator_penalty'
    | 'settlement_created'
    | 'settlement_payout'
    | 'settlement_failed'
    | 'settlement_retry'
    | 'manual_adjustment';
  bookingId?: string;
  paymentOrderId?: string;
  operatorId?: string;
  agentId?: string;
  userId?: string;
  paymentMethod?: string;
  actor?: string;
  grossAmount: number;
  taxAmount: number;
  platformFee: number;
  commissionAmount: number;
  operatorNetAmount: number;
  refundAmount: number;
  currency: string;
  status: 'recorded' | 'reconciled' | 'failed';
  description: string;
  createdAt: string;
}

export interface AdminAuditLog {
  id: string;
  actor: string;
  action: string;
  targetType:
    | 'operator'
    | 'passenger'
    | 'agent'
    | 'route'
    | 'schedule'
    | 'booking'
    | 'config'
    | 'promo'
    | 'ledger'
    | 'settlement';
  targetId: string;
  details: string;
  createdAt: string;
}
