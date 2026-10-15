-- Retire Google Cloud Run configuration while preserving historical AI usage rows.
-- Historical endpoint/budget settings are removed; historical usage records remain intact.
UPDATE system_settings
SET setting_value='@cf/meta/llama-3.2-3b-instruct', updated_at_utc=CURRENT_TIMESTAMP
WHERE setting_key='ai_model'
  AND EXISTS (SELECT 1 FROM system_settings WHERE setting_key='ai_provider' AND setting_value='GOOGLE_CLOUD_RUN');

INSERT INTO system_settings(setting_key,setting_value,updated_at_utc)
SELECT 'ai_model','@cf/meta/llama-3.2-3b-instruct',CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM system_settings WHERE setting_key='ai_provider' AND setting_value='GOOGLE_CLOUD_RUN')
  AND NOT EXISTS (SELECT 1 FROM system_settings WHERE setting_key='ai_model')
ON CONFLICT(setting_key) DO NOTHING;

UPDATE system_settings
SET setting_value='CLOUDFLARE_WORKERS_AI', updated_at_utc=CURRENT_TIMESTAMP
WHERE setting_key='ai_provider' AND setting_value='GOOGLE_CLOUD_RUN';

DELETE FROM system_settings WHERE setting_key LIKE 'google_cloud_run_%';
