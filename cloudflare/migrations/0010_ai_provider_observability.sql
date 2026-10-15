-- Restore the AI provider observability migration recorded in the production D1 history.
-- Kept under the original migration ID so existing databases skip this already-applied schema step.
ALTER TABLE ai_usage ADD COLUMN requested_provider TEXT;
ALTER TABLE ai_usage ADD COLUMN actual_provider TEXT;
ALTER TABLE ai_usage ADD COLUMN duration_ms INTEGER;
ALTER TABLE ai_usage ADD COLUMN fallback_used INTEGER NOT NULL DEFAULT 0;
