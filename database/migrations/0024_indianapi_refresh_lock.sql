-- Additive migration: global single-flight D1 lock for automated Nifty 50 IndianAPI refreshes.
-- Prevents concurrent duplicate upstream fetches across Cloudflare Worker isolates.
CREATE TABLE IF NOT EXISTS indianapi_refresh_lock (
  lock_key TEXT PRIMARY KEY,
  holder_id TEXT NOT NULL,
  acquired_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
