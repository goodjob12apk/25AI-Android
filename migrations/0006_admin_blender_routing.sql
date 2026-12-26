-- 25AI: Admin Blender routing and render progress

ALTER TABLE jobs ADD COLUMN render_mode TEXT NOT NULL DEFAULT 'internet';

ALTER TABLE jobs ADD COLUMN required_engine TEXT NOT NULL DEFAULT 'internet';

ALTER TABLE jobs ADD COLUMN priority INTEGER NOT NULL DEFAULT 100;

ALTER TABLE jobs ADD COLUMN progress INTEGER NOT NULL DEFAULT 0;

ALTER TABLE jobs ADD COLUMN progress_stage TEXT NOT NULL DEFAULT 'queued';

-- Registry worker untuk Untitled7 (utama) dan Untitled5 (cadangan).
CREATE TABLE IF NOT EXISTS render_workers (
    worker_id TEXT PRIMARY KEY,
    engine_family TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 100,
    enabled INTEGER NOT NULL DEFAULT 1,
    last_seen_at TEXT,
    current_job_id TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_jobs_priority_queue
ON jobs(status, priority, created_at);

CREATE INDEX IF NOT EXISTS idx_jobs_engine_queue
ON jobs(status, required_engine, priority, created_at);

CREATE INDEX IF NOT EXISTS idx_render_workers_availability
ON render_workers(engine_family, enabled, last_seen_at);
