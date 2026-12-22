ALTER TABLE jobs ADD COLUMN worker_id TEXT;
ALTER TABLE jobs ADD COLUMN lease_token TEXT;
ALTER TABLE jobs ADD COLUMN lease_expires_at TEXT;
ALTER TABLE jobs ADD COLUMN heartbeat_at TEXT;
ALTER TABLE jobs ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 3;
ALTER TABLE jobs ADD COLUMN last_error TEXT;

CREATE INDEX IF NOT EXISTS idx_jobs_scheduler
ON jobs(status, created_at);

CREATE INDEX IF NOT EXISTS idx_jobs_worker
ON jobs(worker_id, status);

CREATE INDEX IF NOT EXISTS idx_jobs_lease
ON jobs(status, lease_expires_at);
