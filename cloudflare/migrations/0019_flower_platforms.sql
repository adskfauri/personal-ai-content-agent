-- Additive: photo assets and a per-platform publishing queue ("오늘의 꽃" Instagram first).
CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,
    public_token TEXT NOT NULL UNIQUE,
    sha256 TEXT NOT NULL UNIQUE,
    mime TEXT NOT NULL,
    width INTEGER,
    height INTEGER,
    bytes INTEGER NOT NULL,
    data BLOB NOT NULL,
    flower_name TEXT,
    vision_json TEXT NOT NULL DEFAULT '{}',
    note TEXT,
    status TEXT NOT NULL DEFAULT 'New',
    created_at_utc TEXT NOT NULL,
    deleted_at_utc TEXT
);
CREATE INDEX IF NOT EXISTS ix_media_assets_created ON media_assets(created_at_utc);

CREATE TABLE IF NOT EXISTS platform_posts (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    format TEXT NOT NULL,
    media_ids TEXT NOT NULL,
    caption TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    idempotency_key TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK(status IN ('Draft','Scheduled','Publishing','Published','DryRun','Failed','Cancelled')),
    scheduled_at_utc TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_retry_at_utc TEXT,
    external_id TEXT,
    permalink TEXT,
    last_error TEXT,
    dry_run INTEGER NOT NULL DEFAULT 1,
    created_at_utc TEXT NOT NULL,
    updated_at_utc TEXT NOT NULL,
    published_at_utc TEXT
);
CREATE INDEX IF NOT EXISTS ix_platform_posts_due ON platform_posts(platform, status, scheduled_at_utc);

INSERT OR IGNORE INTO system_settings(setting_key,setting_value,updated_at_utc) VALUES
('instagram_enabled','false',CURRENT_TIMESTAMP),
('instagram_dry_run','true',CURRENT_TIMESTAMP),
('instagram_slots_kst','["12:30","20:30"]',CURRENT_TIMESTAMP),
('instagram_daily_max','2',CURRENT_TIMESTAMP);
