-- Additive provider metadata and settings; historical usage remains Cloudflare AI.
ALTER TABLE ai_usage ADD COLUMN provider TEXT NOT NULL DEFAULT 'CLOUDFLARE_WORKERS_AI';
ALTER TABLE ai_usage ADD COLUMN prompt_key TEXT;
ALTER TABLE ai_usage ADD COLUMN content_input_id TEXT;

CREATE INDEX IF NOT EXISTS ix_ai_usage_date_provider ON ai_usage(usage_date,provider);

INSERT OR IGNORE INTO system_settings(setting_key,setting_value,updated_at_utc)
VALUES
  ('ai_provider','CLOUDFLARE_WORKERS_AI',CURRENT_TIMESTAMP),
  ('self_hosted_endpoint','',CURRENT_TIMESTAMP),
  ('ai_fallback_enabled','false',CURRENT_TIMESTAMP),
  ('ai_fallback_provider','CLOUDFLARE_WORKERS_AI',CURRENT_TIMESTAMP);
