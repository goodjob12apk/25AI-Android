CREATE TABLE IF NOT EXISTS account_renewals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  admin_id TEXT NOT NULL,
  days INTEGER NOT NULL,
  previous_expires_at TEXT,
  new_expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_account_renewals_user
ON account_renewals(user_id, created_at);
