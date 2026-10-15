-- Audit only: existing candidates and publication history are preserved.
CREATE TABLE safety_overrides (
    id TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL,
    candidate_version INTEGER NOT NULL,
    safety_result TEXT NOT NULL,
    override_used INTEGER NOT NULL DEFAULT 1,
    override_at_utc TEXT NOT NULL,
    original_safety_reason TEXT NOT NULL,
    attempt_id TEXT,
    publish_result TEXT NOT NULL DEFAULT 'Requested'
);
CREATE INDEX ix_safety_overrides_candidate ON safety_overrides(candidate_id, override_at_utc);

-- Keep the reservation and candidate update inside the same SQLite transaction.
CREATE TRIGGER candidate_reservation_update
AFTER UPDATE OF status, scheduled_at_utc, deleted_at_utc ON candidates
BEGIN
    DELETE FROM schedule_reservations WHERE candidate_id=NEW.id
      AND (NEW.status<>'Approved' OR NEW.deleted_at_utc IS NOT NULL);
    INSERT INTO schedule_reservations(slot_utc,candidate_id,schedule_type,created_at_utc)
      SELECT NEW.scheduled_at_utc,NEW.id,NEW.schedule_type,NEW.updated_at_utc
      WHERE NEW.status='Approved' AND NEW.deleted_at_utc IS NULL AND NEW.publication_state<>'Publishing'
      ON CONFLICT(candidate_id) DO UPDATE SET slot_utc=excluded.slot_utc,schedule_type=excluded.schedule_type;
END;
