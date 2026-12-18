-- 전면 자동화: 소스 상태 확장, 팔로워·게시물 성과, 댓글 큐, API 토큰·감사 로그·멱등성 키.
ALTER TABLE source_status ADD COLUMN state TEXT NOT NULL DEFAULT 'Ok';
ALTER TABLE source_status ADD COLUMN meta_json TEXT;
ALTER TABLE candidates ADD COLUMN permalink TEXT;

CREATE TABLE IF NOT EXISTS follower_snapshots (
    account TEXT NOT NULL,
    platform TEXT NOT NULL,
    date_kst TEXT NOT NULL,
    followers INTEGER,
    media_count INTEGER,
    fetched_at_utc TEXT NOT NULL,
    PRIMARY KEY (account, date_kst)
);

CREATE TABLE IF NOT EXISTS platform_post_metrics (
    id TEXT PRIMARY KEY,
    account TEXT NOT NULL,
    platform TEXT NOT NULL,
    post_ref TEXT NOT NULL,
    date_kst TEXT NOT NULL,
    reach INTEGER,
    views INTEGER,
    likes INTEGER,
    comments INTEGER,
    saves INTEGER,
    shares INTEGER,
    fetched_at_utc TEXT NOT NULL,
    UNIQUE (post_ref, date_kst)
);

CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    account TEXT NOT NULL,
    post_ref TEXT NOT NULL,
    post_title TEXT,
    author TEXT,
    text TEXT NOT NULL,
    created_at_utc TEXT,
    detected_at_utc TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general',
    status TEXT NOT NULL DEFAULT 'New',
    draft_reply TEXT,
    reply_external_id TEXT,
    replied_at_utc TEXT,
    last_error TEXT
);
CREATE INDEX IF NOT EXISTS ix_comments_status_detected ON comments(status, detected_at_utc DESC);

CREATE TABLE IF NOT EXISTS api_tokens (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    token_prefix TEXT NOT NULL,
    scopes TEXT NOT NULL,
    created_at_utc TEXT NOT NULL,
    expires_at_utc TEXT NOT NULL,
    last_used_at_utc TEXT,
    revoked_at_utc TEXT,
    revoke_after_utc TEXT,
    rotated_from TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    created_at_utc TEXT NOT NULL,
    actor TEXT NOT NULL,
    token_id TEXT,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    status INTEGER NOT NULL,
    ip_hash TEXT
);
CREATE INDEX IF NOT EXISTS ix_audit_log_created ON audit_log(created_at_utc DESC);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    key_hash TEXT PRIMARY KEY,
    token_id TEXT NOT NULL,
    request_sig TEXT NOT NULL,
    response_status INTEGER NOT NULL,
    response_body TEXT NOT NULL,
    created_at_utc TEXT NOT NULL
);
