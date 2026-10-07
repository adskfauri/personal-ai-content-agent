-- Additive-only migration. Existing rows and approval history remain intact.
ALTER TABLE activities ADD COLUMN processing_status TEXT NOT NULL DEFAULT 'Received';
ALTER TABLE activities ADD COLUMN last_processing_error TEXT;

UPDATE activities
SET processing_status = CASE WHEN processed = 1 THEN 'Processed' ELSE 'Received' END;

ALTER TABLE candidates ADD COLUMN title TEXT;
ALTER TABLE candidates ADD COLUMN source_type TEXT NOT NULL DEFAULT 'Legacy';
ALTER TABLE candidates ADD COLUMN content_type TEXT NOT NULL DEFAULT 'Learning';
ALTER TABLE candidates ADD COLUMN raw_content TEXT;
ALTER TABLE candidates ADD COLUMN content_input_id TEXT;
ALTER TABLE candidates ADD COLUMN schedule_type TEXT NOT NULL DEFAULT 'Auto';
ALTER TABLE candidates ADD COLUMN deleted_previous_status TEXT;
ALTER TABLE candidates ADD COLUMN archived_at_utc TEXT;
ALTER TABLE candidates ADD COLUMN publication_state TEXT NOT NULL DEFAULT 'Idle';
ALTER TABLE candidates ADD COLUMN external_post_id TEXT;
ALTER TABLE candidates ADD COLUMN last_publish_attempt_id TEXT;
ALTER TABLE candidates ADD COLUMN published_at_utc TEXT;
ALTER TABLE candidates ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

UPDATE candidates SET title = topic WHERE title IS NULL OR TRIM(title) = '';
UPDATE candidates
SET publication_state = 'UnverifiedLegacy'
WHERE status = 'Published' AND (last_publish_result IS NULL OR last_publish_result = 'DRY_RUN');
UPDATE candidates
SET publication_state = 'Succeeded', external_post_id = last_publish_result, published_at_utc = updated_at_utc
WHERE status = 'Published' AND last_publish_result IS NOT NULL AND last_publish_result <> 'DRY_RUN';

CREATE INDEX IF NOT EXISTS ix_candidates_deleted_status_schedule
    ON candidates(deleted_at_utc, status, scheduled_at_utc);
CREATE INDEX IF NOT EXISTS ix_candidates_publication_state
    ON candidates(publication_state, updated_at_utc);

CREATE TABLE IF NOT EXISTS content_inputs (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    raw_content TEXT NOT NULL,
    source_type TEXT NOT NULL,
    content_type TEXT NOT NULL,
    instructions TEXT,
    processing_mode TEXT NOT NULL,
    processing_status TEXT NOT NULL,
    content_hash TEXT NOT NULL UNIQUE,
    privacy_score INTEGER NOT NULL DEFAULT 0,
    risk TEXT NOT NULL DEFAULT 'Safe',
    privacy_reasons TEXT NOT NULL DEFAULT '[]',
    last_error TEXT,
    created_at_utc TEXT NOT NULL,
    updated_at_utc TEXT NOT NULL,
    deleted_at_utc TEXT
);

CREATE INDEX IF NOT EXISTS ix_content_inputs_status_created
    ON content_inputs(processing_status, created_at_utc DESC);

CREATE TABLE IF NOT EXISTS candidate_versions (
    id TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    change_type TEXT NOT NULL,
    created_at_utc TEXT NOT NULL,
    UNIQUE(candidate_id, version)
);

CREATE TABLE IF NOT EXISTS candidate_events (
    id TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT,
    actor TEXT NOT NULL DEFAULT 'owner',
    created_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_candidate_events_candidate_created
    ON candidate_events(candidate_id, created_at_utc DESC);

CREATE TABLE IF NOT EXISTS schedule_reservations (
    slot_utc TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL UNIQUE,
    schedule_type TEXT NOT NULL,
    created_at_utc TEXT NOT NULL
);

INSERT OR IGNORE INTO schedule_reservations(slot_utc, candidate_id, schedule_type, created_at_utc)
SELECT scheduled_at_utc, id, schedule_type, updated_at_utc
FROM candidates
WHERE status = 'Approved' AND deleted_at_utc IS NULL;

CREATE TABLE IF NOT EXISTS publication_attempts (
    id TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    mode TEXT NOT NULL,
    state TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'Threads',
    scheduled_at_utc TEXT NOT NULL,
    started_at_utc TEXT NOT NULL,
    completed_at_utc TEXT,
    container_id TEXT,
    external_post_id TEXT,
    http_status INTEGER,
    error_category TEXT,
    error_message TEXT,
    retryable INTEGER NOT NULL DEFAULT 0,
    request_fingerprint TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_publication_attempts_candidate_started
    ON publication_attempts(candidate_id, started_at_utc DESC);
CREATE INDEX IF NOT EXISTS ix_publication_attempts_state_started
    ON publication_attempts(state, started_at_utc DESC);

CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    severity TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    candidate_id TEXT,
    action_url TEXT,
    dedupe_key TEXT NOT NULL UNIQUE,
    read_at_utc TEXT,
    created_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_notifications_read_created
    ON notifications(read_at_utc, created_at_utc DESC);

CREATE TABLE IF NOT EXISTS source_status (
    source_type TEXT PRIMARY KEY,
    execution_mode TEXT NOT NULL,
    last_attempt_at_utc TEXT,
    last_success_at_utc TEXT,
    last_item_count INTEGER NOT NULL DEFAULT 0,
    pending_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    manual_sync_available INTEGER NOT NULL DEFAULT 0,
    updated_at_utc TEXT NOT NULL
);

INSERT OR IGNORE INTO source_status(source_type, execution_mode, manual_sync_available, updated_at_utc)
VALUES
    ('ChatGPT', 'Manual PWA input', 1, CURRENT_TIMESTAMP),
    ('Codex', 'Local collector', 1, CURRENT_TIMESTAMP),
    ('GitHub', 'Cloud API', 1, CURRENT_TIMESTAMP),
    ('Direct', 'PWA input', 1, CURRENT_TIMESTAMP);

CREATE TABLE IF NOT EXISTS ai_cache (
    cache_key TEXT PRIMARY KEY,
    purpose TEXT NOT NULL,
    model TEXT NOT NULL,
    output_json TEXT NOT NULL,
    created_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at_utc TEXT NOT NULL
);

INSERT OR IGNORE INTO system_settings(setting_key, setting_value, updated_at_utc)
VALUES
    ('writing_style', '핵심을 먼저 전달하는 자연스러운 개발자 학습 기록. 과장된 홍보 표현은 사용하지 않는다.', CURRENT_TIMESTAMP),
    ('default_slots_kst', '["18:00","19:00","20:00","21:00"]', CURRENT_TIMESTAMP);
