-- Bind each new Local AI job to the selected Agent and its model inventory.
-- Existing jobs remain claimable by a compatible Agent through the nullable target.
ALTER TABLE local_ai_jobs ADD COLUMN target_agent_id TEXT REFERENCES local_ai_agents(agent_id);

CREATE INDEX IF NOT EXISTS ix_local_ai_jobs_target_queue
  ON local_ai_jobs(target_agent_id,status,available_at_utc,created_at_utc);
