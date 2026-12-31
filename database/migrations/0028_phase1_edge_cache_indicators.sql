-- Phase 1 additive migration: precomputed EOD indicators, sync health validator log,
-- automated economic calendar storage, and composite D1 read indexes.
-- Strictly additive (0028+); never alters migrations 0000-0027.

CREATE TABLE IF NOT EXISTS `eod_indicators` (
  `symbol` text NOT NULL,
  `trade_date` text NOT NULL,
  `sector` text NOT NULL DEFAULT 'Unclassified',
  `close` real,
  `prev_close` real,
  `change_pct` real,
  `volume` real,
  `ohlc_complete` integer NOT NULL DEFAULT 0 CHECK (`ohlc_complete` IN (0, 1)),
  `ema20` real,
  `ema50` real,
  `ema200` real,
  `rsi14` real,
  `atr14` real,
  `atr_pct` real,
  `vol_ratio_20d` real,
  `dist_52w_high_pct` real,
  `rs_5d_vs_nifty` real,
  `rs_20d_vs_nifty` real,
  `updated_at` text NOT NULL,
  PRIMARY KEY (`symbol`, `trade_date`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_eod_indicators_symbol_date`
  ON `eod_indicators` (`symbol`, `trade_date` DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_eod_indicators_sector_date`
  ON `eod_indicators` (`sector`, `trade_date` DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_eod_indicators_date`
  ON `eod_indicators` (`trade_date` DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `sync_health` (
  `id` text PRIMARY KEY NOT NULL,
  `sync_type` text NOT NULL DEFAULT 'NIFTY50_EOD',
  `trade_date` text NOT NULL,
  `expected_count` integer NOT NULL DEFAULT 50,
  `verified_count` integer NOT NULL DEFAULT 0,
  `close_valid_count` integer NOT NULL DEFAULT 0,
  `volume_valid_count` integer NOT NULL DEFAULT 0,
  `ohlc_complete_count` integer NOT NULL DEFAULT 0,
  `indicator_count` integer NOT NULL DEFAULT 0,
  `status` text NOT NULL DEFAULT 'PARTIAL' CHECK (`status` IN ('VERIFIED', 'PARTIAL', 'DEGRADED')),
  `gaps_json` text NOT NULL DEFAULT '[]',
  `checked_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_sync_health_type_checked`
  ON `sync_health` (`sync_type`, `checked_at` DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `economic_calendar_events` (
  `event_id` text PRIMARY KEY NOT NULL,
  `canonical_source_id` text NOT NULL,
  `source_agency` text NOT NULL,
  `primary_source_url` text NOT NULL,
  `country` text NOT NULL,
  `category` text NOT NULL,
  `title` text NOT NULL,
  `description` text NOT NULL,
  `scheduled_at_utc` text,
  `scheduled_date` text NOT NULL,
  `source_timezone` text NOT NULL,
  `announced_date_only` integer NOT NULL DEFAULT 0 CHECK (`announced_date_only` IN (0, 1)),
  `importance` text NOT NULL DEFAULT 'MEDIUM',
  `status` text NOT NULL DEFAULT 'SCHEDULED',
  `previous` text,
  `revision_note` text,
  `last_verified_at_utc` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_econ_calendar_date`
  ON `economic_calendar_events` (`scheduled_date` ASC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_market_data_cache_symbol_updated`
  ON `market_data_cache` (`symbol`, `updated_at` DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_v3_auth_tokens_user_created`
  ON `v3_auth_tokens` (`user_id`, `created_at` DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_x1_scans_subject_created`
  ON `x1_scans` (`subject`, `created_at` DESC);
