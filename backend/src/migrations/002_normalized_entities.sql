-- SafarGo Normalized Relational PostgreSQL Schema (Direct Rigid Entity Storage)
-- Replaces single-JSON-blob state reliance with proper per-entity SQL tables & indexes.

CREATE TABLE IF NOT EXISTS platform_settings (
  id TEXT PRIMARY KEY DEFAULT 'primary',
  sync_version INTEGER NOT NULL DEFAULT 1,
  commission_rate NUMERIC(6, 4) NOT NULL DEFAULT 0.1000,
  platform_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  booked_seats_map JSONB NOT NULL DEFAULT '{}'::jsonb,
  rewards JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS operators (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  login_email TEXT NOT NULL,
  phone TEXT,
  phone_e164 TEXT,
  account_status TEXT NOT NULL DEFAULT 'pending',
  rating NUMERIC(4, 2) NOT NULL DEFAULT 0,
  review_count INTEGER NOT NULL DEFAULT 0,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_operators_email ON operators (LOWER(login_email));
CREATE INDEX IF NOT EXISTS idx_operators_phone ON operators (phone_e164);

CREATE TABLE IF NOT EXISTS passengers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  phone_e164 TEXT,
  country_code TEXT,
  account_status TEXT NOT NULL DEFAULT 'active',
  mobile_verified BOOLEAN NOT NULL DEFAULT FALSE,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  points INTEGER NOT NULL DEFAULT 0,
  lifetime_points INTEGER NOT NULL DEFAULT 0,
  tier TEXT NOT NULL DEFAULT 'Silver',
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_passengers_email ON passengers (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_passengers_phone ON passengers (phone_e164);

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  agency_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  account_status TEXT NOT NULL DEFAULT 'pending',
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agents_email ON agents (LOWER(email));

CREATE TABLE IF NOT EXISTS buses (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL,
  bus_name TEXT NOT NULL,
  registration_number TEXT NOT NULL,
  category TEXT,
  driver_name TEXT,
  driver_phone TEXT,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_buses_operator ON buses (operator_id);

CREATE TABLE IF NOT EXISTS seat_templates (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL,
  name TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_seat_templates_operator ON seat_templates (operator_id);

CREATE TABLE IF NOT EXISTS approved_routes (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  destination TEXT NOT NULL,
  distance_km NUMERIC(8, 2) NOT NULL DEFAULT 0,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_routes_operator ON approved_routes (operator_id);

CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL,
  bus_id TEXT,
  route_id TEXT,
  bus_number TEXT NOT NULL,
  origin TEXT NOT NULL,
  destination TEXT NOT NULL,
  departure_time TIMESTAMPTZ NOT NULL,
  arrival_time TIMESTAMPTZ NOT NULL,
  price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'scheduled',
  trip_status TEXT,
  lifecycle_state TEXT,
  early_departure BOOLEAN NOT NULL DEFAULT FALSE,
  early_departure_reason TEXT,
  actual_started_at TIMESTAMPTZ,
  actual_completed_at TIMESTAMPTZ,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_schedules_operator_dep ON schedules (operator_id, departure_time);
CREATE INDEX IF NOT EXISTS idx_schedules_route ON schedules (LOWER(origin), LOWER(destination), departure_time);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  pnr TEXT NOT NULL,
  user_id TEXT NOT NULL,
  schedule_id TEXT,
  operator_id TEXT,
  passenger_name TEXT NOT NULL,
  passenger_email TEXT NOT NULL,
  passenger_phone TEXT NOT NULL,
  status TEXT NOT NULL,
  total_paid NUMERIC(12, 2) NOT NULL DEFAULT 0,
  refund_status TEXT,
  refund_amount NUMERIC(12, 2),
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bookings_pnr ON bookings (pnr);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_schedule ON bookings (schedule_id);

CREATE TABLE IF NOT EXISTS payment_orders (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  booking_id TEXT,
  status TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payment_orders_booking ON payment_orders (booking_id);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  booking_id TEXT,
  schedule_id TEXT,
  operator_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  rating INTEGER NOT NULL,
  requires_attention BOOLEAN NOT NULL DEFAULT FALSE,
  operator_response TEXT,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reviews_operator ON reviews (operator_id, created_at DESC);

CREATE TABLE IF NOT EXISTS operator_liabilities (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL,
  booking_id TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS operator_alerts (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL,
  read BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  read BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  booking_id TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS promos (
  code TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  payload JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS smart_locations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT,
  country TEXT,
  is_popular BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  payload JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_smart_locations_city ON smart_locations (LOWER(city));

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  actor_role TEXT,
  actor_email TEXT,
  target_id TEXT,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS operator_settlements (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  net_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_settlements_operator ON operator_settlements (operator_id, created_at DESC);
