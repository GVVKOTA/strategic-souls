-- Phase 5: 4-State Market Regime Engine, 6-Factor Graveyard DNA Vectors & Automated Thesis Invalidation
-- Strictly additive migration (0030); preserves migrations 0000-0029 and Track 2 market_regime_daily intact.

CREATE TABLE IF NOT EXISTS eod_market_regime_daily (
  trade_date TEXT PRIMARY KEY NOT NULL,
  regime_state TEXT NOT NULL CHECK (regime_state IN ('EXPANSION', 'ROTATION', 'CHOP', 'STRESS')),
  pct_above_ema20 REAL,
  pct_above_ema50 REAL,
  median_atr_pct REAL,
  atr_expansion_ratio REAL,
  breadth_thrust_5d REAL,
  universe_count INTEGER NOT NULL DEFAULT 0,
  summary_text TEXT NOT NULL DEFAULT '',
  computed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS graveyard_dna_vectors (
  scan_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  sector TEXT NOT NULL,
  scan_date TEXT NOT NULL,
  regime_state TEXT NOT NULL DEFAULT 'CHOP',
  ema_slope REAL,
  rsi_zscore REAL,
  relative_volume REAL,
  atr_pct REAL,
  dist_52w_high_pct REAL,
  sector_rs REAL,
  alignment_score REAL,
  ret_5d REAL,
  ret_10d REAL,
  ret_20d REAL,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_graveyard_dna_user_created
  ON graveyard_dna_vectors (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_graveyard_dna_user_regime
  ON graveyard_dna_vectors (user_id, regime_state);

CREATE TABLE IF NOT EXISTS soul_invalidation_gates (
  id TEXT PRIMARY KEY NOT NULL,
  post_id TEXT NOT NULL UNIQUE,
  author_subject TEXT NOT NULL,
  symbol TEXT NOT NULL,
  gate_kind TEXT NOT NULL CHECK (gate_kind IN ('CLOSE_BELOW_PRICE', 'CLOSE_BELOW_EMA50')),
  threshold_price REAL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INVALIDATED')),
  invalidated_date TEXT,
  breach_close REAL,
  breach_reference REAL,
  graveyard_scan_id TEXT,
  created_at TEXT NOT NULL,
  evaluated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_soul_invalidation_status_symbol
  ON soul_invalidation_gates (status, symbol);

CREATE INDEX IF NOT EXISTS idx_soul_invalidation_author
  ON soul_invalidation_gates (author_subject, created_at DESC);
