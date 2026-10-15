-- Google Cloud Run model endpoints and conservative application-level budget guard.
-- Existing AI usage rows are preserved and backfilled as historical usage.
ALTER TABLE ai_usage ADD COLUMN usage_month TEXT NOT NULL DEFAULT '';
ALTER TABLE ai_usage ADD COLUMN requested_provider TEXT NOT NULL DEFAULT 'CLOUDFLARE_WORKERS_AI';
ALTER TABLE ai_usage ADD COLUMN fallback_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN started_at_utc TEXT;
ALTER TABLE ai_usage ADD COLUMN completed_at_utc TEXT;
ALTER TABLE ai_usage ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN cpu_seconds_estimated REAL NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN memory_gib_seconds_estimated REAL NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN reserved_cpu_seconds REAL NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN reserved_memory_gib_seconds REAL NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN reservation_state TEXT NOT NULL DEFAULT 'RECORDED';
ALTER TABLE ai_usage ADD COLUMN cost_blocked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN error_code TEXT;

UPDATE ai_usage
SET usage_month=substr(usage_date,1,7), requested_provider=provider,
    started_at_utc=COALESCE(started_at_utc,requested_at_utc,created_at_utc),
    completed_at_utc=COALESCE(completed_at_utc,created_at_utc);

CREATE INDEX IF NOT EXISTS ix_ai_usage_month_provider ON ai_usage(usage_month,provider,reservation_state);
CREATE INDEX IF NOT EXISTS ix_ai_usage_started_provider ON ai_usage(provider,started_at_utc);

INSERT OR IGNORE INTO system_settings(setting_key,setting_value,updated_at_utc)
VALUES
  ('google_cloud_run_gemma_endpoint','',CURRENT_TIMESTAMP),
  ('google_cloud_run_qwen_endpoint','',CURRENT_TIMESTAMP),
  ('google_cloud_run_daily_request_limit','3',CURRENT_TIMESTAMP),
  ('google_cloud_run_monthly_request_limit','100',CURRENT_TIMESTAMP),
  ('google_cloud_run_monthly_cpu_seconds_limit','90000',CURRENT_TIMESTAMP),
  ('google_cloud_run_monthly_memory_gib_seconds_limit','180000',CURRENT_TIMESTAMP),
  ('google_cloud_run_max_request_seconds','150',CURRENT_TIMESTAMP),
  ('google_cloud_run_startup_overhead_seconds','60',CURRENT_TIMESTAMP),
  ('google_cloud_run_cpu_count','2',CURRENT_TIMESTAMP),
  ('google_cloud_run_memory_gib','8',CURRENT_TIMESTAMP),
  ('google_cloud_run_limit_fallback_enabled','false',CURRENT_TIMESTAMP);
