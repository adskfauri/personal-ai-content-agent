-- Official, public trend feed cache. Separate from Meta search results and existing drafts.
CREATE TABLE IF NOT EXISTS growth_public_trends (
    id TEXT PRIMARY KEY,
    source_key TEXT NOT NULL CHECK(source_key IN ('hackernews','arxiv','cloudflare')),
    category TEXT NOT NULL CHECK(category IN ('AI','DEVELOPMENT')),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    permalink TEXT NOT NULL,
    published_at_utc TEXT,
    fetched_at_utc TEXT NOT NULL,
    UNIQUE(source_key, permalink)
);

CREATE INDEX IF NOT EXISTS ix_growth_public_trends_category_date
    ON growth_public_trends(category, published_at_utc DESC);
CREATE INDEX IF NOT EXISTS ix_growth_public_trends_source_date
    ON growth_public_trends(source_key, published_at_utc DESC);

CREATE TABLE IF NOT EXISTS growth_public_source_cooldowns (
    source_key TEXT PRIMARY KEY,
    next_allowed_at_utc TEXT NOT NULL
);
