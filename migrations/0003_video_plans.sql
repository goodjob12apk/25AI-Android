-- Paket dan kuota 25AI
ALTER TABLE invitations ADD COLUMN package_type TEXT NOT NULL DEFAULT 'premium';
ALTER TABLE invitations ADD COLUMN video_quota INTEGER NOT NULL DEFAULT 0;

ALTER TABLE users ADD COLUMN plan_type TEXT NOT NULL DEFAULT 'premium';
ALTER TABLE users ADD COLUMN video_quota INTEGER NOT NULL DEFAULT 1000000;
ALTER TABLE users ADD COLUMN videos_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN daily_usage_date TEXT;
ALTER TABLE users ADD COLUMN daily_videos_used INTEGER NOT NULL DEFAULT 0;

ALTER TABLE jobs ADD COLUMN duration_seconds INTEGER;

-- Pertahankan akses token undangan lama.
UPDATE invitations SET video_quota = 1000000 WHERE video_quota = 0;

-- Indeks untuk pemeriksaan kuota dan riwayat pekerjaan.
CREATE INDEX IF NOT EXISTS idx_jobs_user_created
ON jobs(user_id, created_at);

CREATE INDEX IF NOT EXISTS idx_users_plan_status
ON users(plan_type, status);
