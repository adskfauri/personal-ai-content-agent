-- Remove obsolete Cloud Run configuration without rewriting historical AI usage.
-- Cloud Run's two model IDs cannot be passed to Workers AI, so restore the runtime default.
DELETE FROM system_settings
WHERE setting_key = 'ai_model'
  AND setting_value IN ('GEMMA_4_E2B', 'QWEN3_4B')
  AND EXISTS (
    SELECT 1 FROM system_settings
    WHERE setting_key = 'ai_provider' AND setting_value = 'CLOUD_RUN'
  );

UPDATE system_settings
SET setting_value = 'CLOUDFLARE_WORKERS_AI', updated_at_utc = CURRENT_TIMESTAMP
WHERE setting_key = 'ai_provider' AND setting_value = 'CLOUD_RUN';

DELETE FROM system_settings
WHERE setting_key IN ('cloud_run_gemma_endpoint', 'cloud_run_qwen_endpoint');
