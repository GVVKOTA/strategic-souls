import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const eodMarketRegimeDaily = sqliteTable("eod_market_regime_daily", {
  tradeDate: text("trade_date").primaryKey().notNull(),
  regimeState: text("regime_state").notNull(),
  pctAboveEma20: real("pct_above_ema20"),
  pctAboveEma50: real("pct_above_ema50"),
  medianAtrPct: real("median_atr_pct"),
  atrExpansionRatio: real("atr_expansion_ratio"),
  breadthThrust5d: real("breadth_thrust_5d"),
  universeCount: integer("universe_count").notNull().default(0),
  summaryText: text("summary_text").notNull().default(""),
  computedAt: text("computed_at").notNull(),
});

export const graveyardDnaVectors = sqliteTable("graveyard_dna_vectors", {
  scanId: text("scan_id").primaryKey().notNull(),
  userId: text("user_id").notNull(),
  symbol: text("symbol").notNull(),
  sector: text("sector").notNull(),
  scanDate: text("scan_date").notNull(),
  regimeState: text("regime_state").notNull().default("CHOP"),
  emaSlope: real("ema_slope"),
  rsiZscore: real("rsi_zscore"),
  relativeVolume: real("relative_volume"),
  atrPct: real("atr_pct"),
  dist52wHighPct: real("dist_52w_high_pct"),
  sectorRs: real("sector_rs"),
  alignmentScore: real("alignment_score"),
  ret5d: real("ret_5d"),
  ret10d: real("ret_10d"),
  ret20d: real("ret_20d"),
  isPinned: integer("is_pinned").notNull().default(0),
  archivedAt: text("archived_at"),
  createdAt: text("created_at").notNull(),
});

export const soulInvalidationGates = sqliteTable("soul_invalidation_gates", {
  id: text("id").primaryKey().notNull(),
  postId: text("post_id").notNull().unique(),
  authorSubject: text("author_subject").notNull(),
  symbol: text("symbol").notNull(),
  gateKind: text("gate_kind").notNull(),
  thresholdPrice: real("threshold_price"),
  status: text("status").notNull().default("ACTIVE"),
  invalidatedDate: text("invalidated_date"),
  breachClose: real("breach_close"),
  breachReference: real("breach_reference"),
  graveyardScanId: text("graveyard_scan_id"),
  createdAt: text("created_at").notNull(),
  evaluatedAt: text("evaluated_at"),
});
