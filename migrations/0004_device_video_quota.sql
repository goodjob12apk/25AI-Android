CREATE TABLE IF NOT EXISTS device_video_usage (
  device_hash TEXT PRIMARY KEY,
  window_started_at TEXT NOT NULL,
  videos_used INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
