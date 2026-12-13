-- SafarGo Production PostgreSQL Schema & Shared Multi-Replica Constraints
-- Executed via idempotent migration runner (safely handles re-runs and Railway HA failover).

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Shared application state snapshot for instant multi-instance synchronization
CREATE TABLE IF NOT EXISTS safargo_state_snapshots (
  id TEXT PRIMARY KEY,
  sync_version INTEGER NOT NULL DEFAULT 1,
  payload JSONB NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Shared authenticated sessions across all replicas
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  email TEXT NOT NULL,
  user_id TEXT,
  operator_id TEXT,
  agent_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days')
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_operator ON sessions(operator_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- Atomic distributed seat locks (prevents two replicas reserving/booking the same seat)
CREATE TABLE IF NOT EXISTS seat_locks (
  schedule_id TEXT NOT NULL,
  seat_no TEXT NOT NULL,
  lock_type TEXT NOT NULL DEFAULT 'hold', -- 'hold' | 'booked'
  hold_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  booking_id TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (schedule_id, seat_no)
);

CREATE INDEX IF NOT EXISTS idx_seat_locks_expires ON seat_locks(expires_at);
CREATE INDEX IF NOT EXISTS idx_seat_locks_hold ON seat_locks(hold_id);

-- Shared OTP verification state across replicas
CREATE TABLE IF NOT EXISTS otp_challenges (
  id TEXT PRIMARY KEY,
  target TEXT NOT NULL,
  channel TEXT NOT NULL,
  purpose TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_otp_target_purpose ON otp_challenges(target, purpose);

-- Shared QR check-in lock (guarantees a ticket can never be boarded twice across replicas)
CREATE TABLE IF NOT EXISTS qr_checkins (
  ticket_id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL,
  schedule_id TEXT NOT NULL,
  seat_no TEXT NOT NULL,
  operator_id TEXT NOT NULL,
  checked_in_by TEXT,
  checked_in_location TEXT,
  checked_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Immutable indexed financial ledger
CREATE TABLE IF NOT EXISTS financial_ledger (
  id TEXT PRIMARY KEY,
  transaction_id TEXT UNIQUE,
  settlement_id TEXT,
  schedule_id TEXT,
  event_type TEXT NOT NULL,
  booking_id TEXT,
  payment_order_id TEXT,
  operator_id TEXT,
  agent_id TEXT,
  user_id TEXT,
  payment_method TEXT,
  actor TEXT,
  gross_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  platform_fee NUMERIC(12, 2) NOT NULL DEFAULT 0,
  commission_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  operator_net_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  refund_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_booking ON financial_ledger(booking_id);
CREATE INDEX IF NOT EXISTS idx_ledger_operator ON financial_ledger(operator_id);
CREATE INDEX IF NOT EXISTS idx_ledger_created ON financial_ledger(created_at DESC);

-- Atomic duplicate-refund prevention lock across instances
CREATE TABLE IF NOT EXISTS refund_payout_locks (
  booking_id TEXT PRIMARY KEY,
  refund_txn_id TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL,
  actor TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Payment webhook & order idempotency guard
CREATE TABLE IF NOT EXISTS payment_webhook_idempotency (
  idempotency_key TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  booking_id TEXT,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Persistent object storage document registry
CREATE TABLE IF NOT EXISTS documents_metadata (
  id TEXT PRIMARY KEY,
  owner_role TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  doc_type TEXT NOT NULL, -- 'kyc' | 'bus_photo' | 'ticket_pdf' | 'profile_avatar' | 'operator_doc'
  original_name TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  storage_provider TEXT NOT NULL DEFAULT 'local', -- 's3' | 'local'
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  is_private BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_docs_owner ON documents_metadata(owner_role, owner_id);

-- Distributed rate limit store (shared across all replicas)
CREATE TABLE IF NOT EXISTS distributed_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  hit_count INTEGER NOT NULL DEFAULT 1,
  reset_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_reset ON distributed_rate_limits(reset_at);
