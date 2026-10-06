-- Additive migration: preserve all existing candidates, approvals and activity records.
ALTER TABLE activities ADD COLUMN deleted_at_utc TEXT;
ALTER TABLE candidates ADD COLUMN deleted_at_utc TEXT;
CREATE INDEX IF NOT EXISTS ix_candidates_deleted_status_schedule
  ON candidates(deleted_at_utc, status, scheduled_at_utc);
CREATE INDEX IF NOT EXISTS ix_activities_deleted_processed
  ON activities(deleted_at_utc, processed, created_at_utc);
CREATE TABLE IF NOT EXISTS content_versions (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL,
  content TEXT NOT NULL,
  action TEXT NOT NULL,
  created_at_utc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_content_versions_candidate ON content_versions(candidate_id, created_at_utc);
