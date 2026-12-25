-- Additive migration: persist IndianAPI quota, circuit-breaker, and Nifty 500 warm state.
-- Never drops or modifies existing tables or user data.
CREATE TABLE IF NOT EXISTS indianapi_usage_state (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'indianapi',
  host TEXT NOT NULL DEFAULT 'stock.indianapi.in',
  plan_credit_budget INTEGER NOT NULL DEFAULT 500,
  safety_floor_remaining INTEGER NOT NULL DEFAULT 75,
  calls_made INTEGER NOT NULL DEFAULT 0,
  usage_endpoint_supported INTEGER NOT NULL DEFAULT 0,
  remote_remaining_credits INTEGER,
  last_usage_check_at TEXT,
  circuit_open_until INTEGER,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_http_status INTEGER,
  last_error TEXT,
  warm_cursor INTEGER NOT NULL DEFAULT 0,
  last_warm_at TEXT,
  last_skip_reason TEXT,
  updated_at INTEGER NOT NULL
);
