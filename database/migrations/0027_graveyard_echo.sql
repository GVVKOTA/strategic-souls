-- Strictly additive migration for Soul Graveyard & Advanced Scan ("Graveyard Echo")
-- Never modifies migrations 0000-0026. Ready for Nifty 50 now and Nifty 500 with zero rewrite.

CREATE TABLE IF NOT EXISTS `market_regime_daily` (
  `trade_date` text PRIMARY KEY NOT NULL,
  `benchmark_symbol` text NOT NULL,
  `benchmark_close` real NOT NULL,
  `universe_count` integer NOT NULL,
  `pct_above_50dma` real,
  `pct_above_200dma` real,
  `volatility_state` text CHECK (`volatility_state` IN ('LOW', 'NORMAL', 'HIGH')),
  `regime_label` text NOT NULL CHECK (`regime_label` IN ('BULL', 'CHOP', 'BEAR')),
  `computed_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `graveyard_scans` (
  `id` text PRIMARY KEY NOT NULL,
  `user_id` text NOT NULL,
  `symbol` text NOT NULL,
  `sector` text NOT NULL,
  `cap_tier` text NOT NULL CHECK (`cap_tier` IN ('LARGE', 'MID', 'SMALL')),
  `scan_mode` text NOT NULL CHECK (`scan_mode` IN ('NORMAL', 'ADVANCED', 'BACKFILL')),
  `scan_date` text NOT NULL,
  `entry_price` real NOT NULL,
  `benchmark_entry_close` real,
  `dna_regime` text NOT NULL,
  `dna_trend` text NOT NULL,
  `dna_momentum` text NOT NULL,
  `dna_volume` text NOT NULL,
  `dna_cap_tier` text NOT NULL,
  `dna_sector` text NOT NULL,
  `metrics_json` text NOT NULL,
  `is_committed` integer NOT NULL DEFAULT 0,
  `setup_tag` text,
  `thesis_note` text,
  `invalidation_price` real,
  `invalidation_rule` text,
  `thesis_status` text NOT NULL DEFAULT 'OPEN' CHECK (`thesis_status` IN ('OPEN', 'INVALIDATED', 'CLOSED')),
  `invalidated_at` text,
  `lifecycle_status` text NOT NULL DEFAULT 'ACTIVE_WATCH' CHECK (`lifecycle_status` IN ('ACTIVE_WATCH', 'BURIED')),
  `created_at` text NOT NULL,
  FOREIGN KEY (`user_id`) REFERENCES `auth_users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_graveyard_scans_user_created`
  ON `graveyard_scans` (`user_id`, `created_at` DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_graveyard_scans_user_symbol_date`
  ON `graveyard_scans` (`user_id`, `symbol`, `scan_date` DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_graveyard_scans_lifecycle_date`
  ON `graveyard_scans` (`lifecycle_status`, `scan_date`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `graveyard_outcomes` (
  `scan_id` text PRIMARY KEY NOT NULL,
  `user_id` text NOT NULL,
  `ret_7d` real,
  `alpha_7d` real,
  `mfe_7d` real,
  `mae_7d` real,
  `graded_7d_at` text,
  `ret_30d` real,
  `alpha_30d` real,
  `mfe_30d` real,
  `mae_30d` real,
  `graded_30d_at` text,
  `ret_90d` real,
  `alpha_90d` real,
  `mfe_90d` real,
  `mae_90d` real,
  `graded_90d_at` text,
  `split_anomaly_flag` integer NOT NULL DEFAULT 0,
  `last_checked_date` text,
  FOREIGN KEY (`scan_id`) REFERENCES `graveyard_scans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_graveyard_outcomes_user`
  ON `graveyard_outcomes` (`user_id`, `graded_30d_at` DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `user_graveyard_profile` (
  `user_id` text PRIMARY KEY NOT NULL,
  `total_scans` integer NOT NULL DEFAULT 0,
  `live_scans_count` integer NOT NULL DEFAULT 0,
  `backfill_scans_count` integer NOT NULL DEFAULT 0,
  `buried_scans` integer NOT NULL DEFAULT 0,
  `depth_tier` text NOT NULL DEFAULT 'SHALLOW' CHECK (`depth_tier` IN ('SHALLOW', 'PATTERN_LOCK', 'FULL_FORENSICS')),
  `overall_win_rate_30d` real,
  `overall_alpha_win_rate_30d` real,
  `avg_ret_30d` real,
  `avg_alpha_30d` real,
  `avg_max_pain_30d` real,
  `committed_avg_alpha_30d` real,
  `casual_avg_alpha_30d` real,
  `bias_flags_json` text,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`user_id`) REFERENCES `auth_users`(`id`) ON UPDATE no action ON DELETE cascade
);
