-- Additive-only automation migration. Preserve all existing content and history.
ALTER TABLE candidates ADD COLUMN autopilot_generated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE candidates ADD COLUMN score_breakdown_json TEXT NOT NULL DEFAULT '{}';

ALTER TABLE content_inputs ADD COLUMN evergreen INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS post_metrics (
    id TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL,
    external_post_id TEXT NOT NULL,
    views INTEGER,
    likes INTEGER,
    replies INTEGER,
    reposts INTEGER,
    quotes INTEGER,
    shares INTEGER,
    fetched_at_utc TEXT NOT NULL,
    raw_json TEXT NOT NULL DEFAULT '{}',
    UNIQUE(candidate_id, fetched_at_utc)
);

CREATE INDEX IF NOT EXISTS ix_post_metrics_candidate_fetched
    ON post_metrics(candidate_id, fetched_at_utc DESC);
CREATE INDEX IF NOT EXISTS ix_candidates_autopilot_status
    ON candidates(autopilot_generated, status, deleted_at_utc, created_at_utc);

CREATE TABLE IF NOT EXISTS style_edits (
    id TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL,
    original_content TEXT NOT NULL,
    edited_content TEXT NOT NULL,
    created_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_style_edits_created
    ON style_edits(created_at_utc DESC);

INSERT OR IGNORE INTO system_settings(setting_key,setting_value,updated_at_utc)
VALUES
    ('auto_mode_enabled','true',CURRENT_TIMESTAMP),
    ('gap_filler_enabled','true',CURRENT_TIMESTAMP),
    ('automatic_curation_enabled','true',CURRENT_TIMESTAMP),
    ('automatic_github_collection','true',CURRENT_TIMESTAMP),
    ('auto_publish_no_response','true',CURRENT_TIMESTAMP),
    ('auto_max_posts_per_day','4',CURRENT_TIMESTAMP),
    ('auto_min_content_score','60',CURRENT_TIMESTAMP),
    ('emergency_stop_date_kst','',CURRENT_TIMESTAMP),
    ('web_search_enabled','true',CURRENT_TIMESTAMP);

-- Earlier migrations defaulted these opt-in switches to false. The requested
-- Zero-Touch mode changes those default-off values to the new requested default.
UPDATE system_settings SET setting_value='true',updated_at_utc=CURRENT_TIMESTAMP
WHERE setting_key IN ('automatic_curation_enabled','automatic_github_collection') AND setting_value='false';
