-- Record bounded retries within a Threads publish attempt.
ALTER TABLE publication_attempts ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0;
