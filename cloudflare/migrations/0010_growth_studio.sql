-- Additive-only Growth Studio module. Existing SocialAI rows and states are untouched.
CREATE TABLE IF NOT EXISTS growth_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS growth_ai_cache (
    cache_key TEXT PRIMARY KEY,
    action TEXT NOT NULL,
    response_json TEXT NOT NULL,
    created_at_utc TEXT NOT NULL,
    expires_at_utc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_growth_ai_cache_expiry ON growth_ai_cache(expires_at_utc);

CREATE TABLE IF NOT EXISTS growth_recommendations (
    id TEXT PRIMARY KEY,
    source_hash TEXT NOT NULL,
    source_title TEXT NOT NULL,
    source_text TEXT NOT NULL,
    audience TEXT NOT NULL,
    angle TEXT NOT NULL,
    hook TEXT NOT NULL,
    content TEXT NOT NULL,
    rationale TEXT NOT NULL,
    post_type TEXT NOT NULL,
    created_at_utc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_growth_recommendations_created
    ON growth_recommendations(created_at_utc DESC);

CREATE TABLE IF NOT EXISTS growth_drafts (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'POST' CHECK(kind IN ('POST','REPLY','QUOTE')),
    title TEXT NOT NULL,
    topic TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    original_content TEXT NOT NULL,
    source_text TEXT NOT NULL DEFAULT '',
    source_permalink TEXT,
    source_candidate_id TEXT,
    status TEXT NOT NULL DEFAULT 'Draft' CHECK(status IN ('Draft','Promoted','Archived')),
    review_json TEXT,
    content_input_id TEXT,
    candidate_id TEXT,
    created_at_utc TEXT NOT NULL,
    updated_at_utc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_growth_drafts_status_updated
    ON growth_drafts(status, updated_at_utc DESC);

CREATE TABLE IF NOT EXISTS growth_draft_versions (
    id TEXT PRIMARY KEY,
    draft_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    action TEXT NOT NULL,
    content TEXT NOT NULL,
    rationale TEXT NOT NULL DEFAULT '',
    created_at_utc TEXT NOT NULL,
    UNIQUE(draft_id, version)
);
CREATE INDEX IF NOT EXISTS ix_growth_draft_versions_draft
    ON growth_draft_versions(draft_id, version DESC);

CREATE TABLE IF NOT EXISTS growth_keywords (
    id TEXT PRIMARY KEY,
    keyword TEXT NOT NULL UNIQUE,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at_utc TEXT NOT NULL,
    updated_at_utc TEXT NOT NULL
);
INSERT OR IGNORE INTO growth_keywords(id,keyword,enabled,created_at_utc,updated_at_utc)
VALUES
    ('growth-seed-ai','AI',1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ('growth-seed-llm','LLM',1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ('growth-seed-chatgpt','ChatGPT',1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ('growth-seed-codex','Codex',1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ('growth-seed-ai-agent','AI Agent',1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ('growth-seed-cloudflare','Cloudflare',1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ('growth-seed-ollama','Ollama',1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ('growth-seed-open-source-ai','오픈소스 AI',1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'));

CREATE TABLE IF NOT EXISTS growth_trend_items (
    id TEXT PRIMARY KEY,
    keyword TEXT NOT NULL,
    external_post_id TEXT,
    username TEXT,
    permalink TEXT NOT NULL UNIQUE,
    post_text TEXT NOT NULL,
    published_at_utc TEXT,
    fetched_at_utc TEXT NOT NULL,
    seen_at_utc TEXT,
    saved_at_utc TEXT,
    ignored_at_utc TEXT
);
CREATE INDEX IF NOT EXISTS ix_growth_trend_items_keyword_fetched
    ON growth_trend_items(keyword, fetched_at_utc DESC);

CREATE TABLE IF NOT EXISTS growth_series (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active','Paused','Archived')),
    created_at_utc TEXT NOT NULL,
    updated_at_utc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_growth_series_status_updated
    ON growth_series(status, updated_at_utc DESC);

CREATE TABLE IF NOT EXISTS growth_series_entries (
    id TEXT PRIMARY KEY,
    series_id TEXT NOT NULL,
    entry_order INTEGER NOT NULL,
    title TEXT NOT NULL,
    draft_id TEXT,
    candidate_id TEXT,
    status TEXT NOT NULL DEFAULT 'Planned' CHECK(status IN ('Planned','Drafted','Published','Skipped')),
    created_at_utc TEXT NOT NULL,
    updated_at_utc TEXT NOT NULL,
    UNIQUE(series_id, entry_order),
    CHECK(draft_id IS NOT NULL OR candidate_id IS NOT NULL OR title <> '')
);
CREATE INDEX IF NOT EXISTS ix_growth_series_entries_series_order
    ON growth_series_entries(series_id, entry_order);

CREATE TABLE IF NOT EXISTS growth_events (
    id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    details_json TEXT NOT NULL DEFAULT '{}',
    created_at_utc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_growth_events_created
    ON growth_events(created_at_utc DESC);
