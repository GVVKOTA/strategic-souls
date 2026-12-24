CREATE TABLE IF NOT EXISTS market_data_cache (
  cache_key TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('quote', 'ohlcv', 'intraday')),
  symbol TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_market_data_cache_updated ON market_data_cache(kind, updated_at);
