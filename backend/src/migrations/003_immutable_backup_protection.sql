-- SafarGo Database-Level Durability & Rolling Backup Checkpoints
-- Ensures critical relational tables are backed up inside PostgreSQL automatically and protects against accidental empty wipes.

CREATE TABLE IF NOT EXISTS postgres_logical_backups (
  id TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  sync_version INTEGER NOT NULL,
  operators_count INTEGER NOT NULL DEFAULT 0,
  passengers_count INTEGER NOT NULL DEFAULT 0,
  agents_count INTEGER NOT NULL DEFAULT 0,
  schedules_count INTEGER NOT NULL DEFAULT 0,
  bookings_count INTEGER NOT NULL DEFAULT 0,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_backups_created ON postgres_logical_backups (created_at DESC);

-- Prevent accidental mass-deletion of accounts from any SQL client without explicit session override
CREATE OR REPLACE FUNCTION prevent_mass_account_wipe() RETURNS trigger AS $$
BEGIN
  IF current_setting('safargo.allow_bulk_delete', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Protected entity table: bulk deletion is disabled. Use soft deactivation/suspension instead.';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_operators_delete ON operators;
CREATE TRIGGER trg_protect_operators_delete
  BEFORE DELETE ON operators
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_mass_account_wipe();

DROP TRIGGER IF EXISTS trg_protect_passengers_delete ON passengers;
CREATE TRIGGER trg_protect_passengers_delete
  BEFORE DELETE ON passengers
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_mass_account_wipe();

DROP TRIGGER IF EXISTS trg_protect_bookings_delete ON bookings;
CREATE TRIGGER trg_protect_bookings_delete
  BEFORE DELETE ON bookings
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_mass_account_wipe();
