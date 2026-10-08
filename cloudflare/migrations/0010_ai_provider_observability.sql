-- Additive provider-level observability; existing usage rows remain intact.
ALTER TABLE ai_usage ADD COLUMN requested_provider TEXT;
ALTER TABLE ai_usage ADD COLUMN actual_provider TEXT;
ALTER TABLE ai_usage ADD COLUMN duration_ms INTEGER;
ALTER TABLE ai_usage ADD COLUMN fallback_used INTEGER NOT NULL DEFAULT 0;

UPDATE ai_usage SET requested_provider=provider, actual_provider=provider WHERE requested_provider IS NULL;
