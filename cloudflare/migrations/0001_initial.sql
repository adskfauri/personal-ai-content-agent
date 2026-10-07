CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    source_type TEXT NOT NULL,
    source_id TEXT NOT NULL,
    created_at_utc TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    category TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    synced_at_utc TEXT NOT NULL,
    processed INTEGER NOT NULL DEFAULT 0,
    correlation_id TEXT,
    deleted_at_utc TEXT
);

CREATE INDEX IF NOT EXISTS ix_activities_processed_created
    ON activities(processed, created_at_utc);

CREATE TABLE IF NOT EXISTS candidates (
    id TEXT PRIMARY KEY,
    topic TEXT NOT NULL,
    content TEXT NOT NULL,
    scheduled_at_utc TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('Draft','Pending','Approved','Rejected','Published','Failed')),
    risk TEXT NOT NULL CHECK(risk IN ('Safe','Review','Sensitive','Blocked')),
    content_score INTEGER NOT NULL,
    privacy_score INTEGER NOT NULL,
    source_activity_ids TEXT NOT NULL,
    generation_type TEXT NOT NULL CHECK(generation_type IN ('Original','Merged','Rewrite')),
    parent_candidate_ids TEXT NOT NULL,
    created_at_utc TEXT NOT NULL,
    updated_at_utc TEXT NOT NULL,
    prompt_option TEXT,
    last_publish_result TEXT,
    correlation_id TEXT,
    deleted_at_utc TEXT
);

CREATE INDEX IF NOT EXISTS ix_candidates_status_schedule
    ON candidates(status, scheduled_at_utc);

CREATE TABLE IF NOT EXISTS approval_history (
    id TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL,
    previous_status TEXT NOT NULL,
    new_status TEXT NOT NULL,
    channel TEXT NOT NULL,
    actor TEXT NOT NULL,
    created_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_events (
    id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    created_at_utc TEXT NOT NULL,
    details TEXT
);

CREATE TABLE IF NOT EXISTS ai_usage (
    id TEXT PRIMARY KEY,
    usage_date TEXT NOT NULL,
    model TEXT NOT NULL,
    purpose TEXT NOT NULL,
    created_at_utc TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_ai_usage_date ON ai_usage(usage_date);
