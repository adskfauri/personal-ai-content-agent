-- Additive migration for owner-controlled Inbox AI, runtime prompts and Google sessions.
ALTER TABLE content_inputs ADD COLUMN source_id TEXT;
ALTER TABLE content_inputs ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE content_inputs ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE content_inputs ADD COLUMN selected_at_utc TEXT;
ALTER TABLE content_inputs ADD COLUMN processed_at_utc TEXT;
ALTER TABLE content_inputs ADD COLUMN candidate_count INTEGER NOT NULL DEFAULT 0;

UPDATE content_inputs SET processing_status = CASE processing_status
    WHEN 'Received' THEN 'New'
    WHEN 'Processing' THEN 'Selected'
    WHEN 'Failed' THEN 'Error'
    ELSE processing_status
END;

ALTER TABLE candidates ADD COLUMN prompt_key TEXT;
ALTER TABLE candidates ADD COLUMN prompt_version INTEGER;
ALTER TABLE candidates ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0;
ALTER TABLE candidates ADD COLUMN duplicate_check_passed INTEGER NOT NULL DEFAULT 1;

ALTER TABLE ai_usage ADD COLUMN requested_at_utc TEXT;
ALTER TABLE ai_usage ADD COLUMN action TEXT;
ALTER TABLE ai_usage ADD COLUMN source_id TEXT;
ALTER TABLE ai_usage ADD COLUMN inbox_id TEXT;
ALTER TABLE ai_usage ADD COLUMN candidate_id TEXT;
ALTER TABLE ai_usage ADD COLUMN prompt_version INTEGER;
ALTER TABLE ai_usage ADD COLUMN success INTEGER;
ALTER TABLE ai_usage ADD COLUMN error TEXT;
ALTER TABLE ai_usage ADD COLUMN correlation_id TEXT;

UPDATE ai_usage
SET requested_at_utc = created_at_utc,
    action = purpose,
    success = 1
WHERE requested_at_utc IS NULL;

CREATE TABLE IF NOT EXISTS prompt_configs (
    id TEXT PRIMARY KEY,
    prompt_key TEXT NOT NULL,
    version INTEGER NOT NULL,
    content TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('Draft','Active','Archived')),
    created_at_utc TEXT NOT NULL,
    updated_at_utc TEXT NOT NULL,
    activated_at_utc TEXT,
    UNIQUE(prompt_key, version)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_prompt_configs_one_active
    ON prompt_configs(prompt_key) WHERE status = 'Active';

INSERT OR IGNORE INTO prompt_configs(id,prompt_key,version,content,status,created_at_utc,updated_at_utc,activated_at_utc)
VALUES
('prompt-threads-write-v1','THREADS_WRITE',1,
'다른 개발자가 Threads 피드에서 스크롤을 멈추고 읽을 만한 한국어 글을 작성한다.
첫 1~2줄에 원문의 실제 문제나 결론을 먼저 제시하고, 짧은 문장과 자연스러운 줄바꿈을 사용한다.
직접 해보니, 막상 구현해보니까, 생각보다 중요한 부분은, 결론은 같은 표현은 내용과 어울릴 때만 사용한다.
기술 용어와 실제 판단 근거는 살리되 블로그·보고서·개인 메모 문체는 피한다.
약간의 관심 유도는 허용하지만 낚시, 과장, 허위 성과, 원문에 없는 경험과 수치는 절대 만들지 않는다.
해시태그, 이모지, 질문은 꼭 필요할 때만 제한적으로 사용한다.',
'Active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
('prompt-threads-rewrite-v1','THREADS_REWRITE',1,
'의미와 사실 관계를 유지하면서 더 짧고 자연스러운 한국어 Threads 글로 다시 작성한다.
첫 문장의 흡입력과 기술적 핵심은 유지하고, 반복·수식어·배경 설명부터 줄인다.
원문에 없는 사실, 경험, 수치, 결과를 추가하지 않는다.',
'Active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
('prompt-threads-merge-v1','THREADS_MERGE',1,
'여러 원재료의 공통 주제를 찾아 하나의 자연스러운 한국어 Threads 글로 재구성한다.
중복을 제거하고 사실 관계를 유지한다. 관련성이 낮으면 억지로 연결하지 말고 별도 게시를 권한다.
원문에 없는 사실, 경험, 수치, 결과를 추가하지 않는다.',
'Active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);

CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    created_at_utc TEXT NOT NULL,
    expires_at_utc TEXT NOT NULL,
    last_seen_at_utc TEXT NOT NULL,
    revoked_at_utc TEXT
);

CREATE INDEX IF NOT EXISTS ix_auth_sessions_expiry ON auth_sessions(expires_at_utc);

CREATE TABLE IF NOT EXISTS oauth_states (
    state_hash TEXT PRIMARY KEY,
    nonce TEXT NOT NULL,
    code_verifier TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    created_at_utc TEXT NOT NULL,
    expires_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prompt_test_runs (
    id TEXT PRIMARY KEY,
    prompt_key TEXT NOT NULL,
    prompt_version INTEGER NOT NULL,
    inbox_id TEXT NOT NULL,
    current_result TEXT,
    draft_result TEXT,
    created_at_utc TEXT NOT NULL
);

INSERT OR IGNORE INTO system_settings(setting_key,setting_value,updated_at_utc)
VALUES
    ('daily_ai_limit','12',CURRENT_TIMESTAMP),
    ('batch_ai_limit','4',CURRENT_TIMESTAMP),
    ('product_content_limit','800',CURRENT_TIMESTAMP),
    ('automatic_curation_enabled','false',CURRENT_TIMESTAMP),
    ('automatic_codex_collection','false',CURRENT_TIMESTAMP),
    ('auto_schedule','true',CURRENT_TIMESTAMP);

CREATE INDEX IF NOT EXISTS ix_content_inputs_source_status_created
    ON content_inputs(source_type, processing_status, created_at_utc DESC);
