/**
 * Strategic Souls — User-Scoped Soul Graveyard & Graveyard Echo Service Facade.
 * Strictly reads EOD bars from centralized Cloudflare D1 `market_data_cache` (0 IndianAPI calls).
 * Every read/write is strictly scoped to `userId` (`auth_users.id`).
 * Strictly SEBI-safe: personal historical self-audit analytics only.
 */
import {
  recomputeUserGraveyardProfile,
  upsertMarketRegimeDaily,
} from "./autoGraderCron";
import {
  tagSixFactorDna,
  type DnaMetricsSnapshot,
  type SixFactorDna,
} from "./dnaTagger";
import {
  computeMarketRegimeSeries,
  lookupUniverseMeta,
  normalizeNseSymbol,
  readAllCachedUniverseBarsFromD1,
  readCachedSymbolBarsFromD1,
  type DailyMarketRegimeRow,
  type RegimeLabel,
} from "./eodCacheReader";
import {
  matchGhostTwins,
  type GhostTwinMatch,
  type GhostTwinSummary,
  type GradedHistoricalScan,
  type SameStockDeltaEntry,
} from "./ghostTwinMatcher";
import {
  computeDepthTier,
  computePersonalBiasFlags,
  evaluateVerdictAndBiases,
  SEBI_DISCLAIMER,
  type BiasFlag,
  type DepthTier,
  type VerdictBadge,
} from "./verdictAndBiasEngine";

export type InvalidationRule = "PRICE_BREACH" | "BELOW_50DMA" | "MANUAL";

export class GraveyardServiceError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function resolveRegimeForDate(
  db: D1Database,
  tradeDate: string,
  nowIso: string,
): Promise<{ regime: RegimeLabel; benchmarkClose: number | null }> {
  const existing = await db
    .prepare(
      `SELECT trade_date, benchmark_close, regime_label
       FROM market_regime_daily
       WHERE trade_date <= ?
       ORDER BY trade_date DESC
       LIMIT 1`,
    )
    .bind(tradeDate)
    .first<{
      trade_date: string;
      benchmark_close: number;
      regime_label: string;
    }>()
    .catch(() => null);

  if (existing && existing.regime_label) {
    const label =
      existing.regime_label === "BULL" ||
      existing.regime_label === "BEAR" ||
      existing.regime_label === "CHOP"
        ? (existing.regime_label as RegimeLabel)
        : "CHOP";
    return {
      regime: label,
      benchmarkClose: Number.isFinite(existing.benchmark_close)
        ? existing.benchmark_close
        : null,
    };
  }

  // Lazy-populate market_regime_daily strictly from D1 cached Nifty 50 bars (0 IndianAPI calls)
  const allBars = await readAllCachedUniverseBarsFromD1(db);
  const series = computeMarketRegimeSeries(allBars, nowIso);
  if (series.length > 0) {
    await upsertMarketRegimeDaily(db, series).catch(() => {});
    let best: DailyMarketRegimeRow | null = null;
    for (const row of series) {
      if (row.trade_date <= tradeDate) best = row;
      else break;
    }
    const chosen = best ?? series[series.length - 1];
    return {
      regime: chosen.regime_label,
      benchmarkClose: chosen.benchmark_close,
    };
  }

  return { regime: "CHOP", benchmarkClose: null };
}

async function loadUserGradedHistory(
  db: D1Database,
  userId: string,
): Promise<GradedHistoricalScan[]> {
  const res = await db
    .prepare(
      `SELECT
         s.id, s.symbol, s.sector, s.cap_tier, s.scan_mode, s.scan_date, s.created_at,
         s.entry_price, s.dna_regime, s.dna_trend, s.dna_momentum, s.dna_volume,
         s.dna_cap_tier, s.dna_sector, s.is_committed, s.setup_tag, s.thesis_note,
         s.thesis_status,
         o.ret_7d, o.alpha_7d, o.mfe_7d, o.mae_7d,
         o.ret_30d, o.alpha_30d, o.mfe_30d, o.mae_30d, o.graded_30d_at,
         o.ret_90d, o.alpha_90d, COALESCE(o.split_anomaly_flag, 0) AS split_anomaly_flag
       FROM graveyard_scans s
       LEFT JOIN graveyard_outcomes o ON o.scan_id = s.id
       WHERE s.user_id = ?
       ORDER BY s.created_at DESC
       LIMIT 1000`,
    )
    .bind(userId)
    .all<GradedHistoricalScan>();
  return res.results ?? [];
}

export type NormalScanRecordResult = {
  ok: true;
  scan_id: string;
  symbol: string;
  name: string;
  sector: string;
  scan_date: string;
  entry_price: number;
  dna_fingerprint: SixFactorDna;
  metrics: DnaMetricsSnapshot;
  disclaimer: string;
};

export async function recordNormalGraveyardScan(input: {
  db: D1Database;
  userId: string;
  symbol: string;
  nowIso?: string;
}): Promise<NormalScanRecordResult> {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const normalized = normalizeNseSymbol(input.symbol);
  if (!normalized || normalized.length > 24) {
    throw new GraveyardServiceError(
      400,
      "INVALID_SYMBOL",
      "Please select a valid NSE symbol.",
    );
  }

  const meta = lookupUniverseMeta(normalized);
  const bars = await readCachedSymbolBarsFromD1(input.db, meta.symbol);
  if (bars.length < 5) {
    throw new GraveyardServiceError(
      404,
      "INSUFFICIENT_CACHED_HISTORY",
      `Cached EOD history is not available yet for ${meta.symbol}.`,
    );
  }

  const latestBar = bars[bars.length - 1];
  const { regime, benchmarkClose } = await resolveRegimeForDate(
    input.db,
    latestBar.date,
    nowIso,
  );
  const tagged = tagSixFactorDna({
    bars,
    scanDate: latestBar.date,
    regime,
    capTier: meta.capTier,
    sector: meta.sector,
  });

  if (!tagged) {
    throw new GraveyardServiceError(
      422,
      "DNA_TAG_FAILED",
      `Unable to compute technical DNA snapshot for ${meta.symbol}.`,
    );
  }

  const scanId = `gsc_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
  await input.db
    .prepare(
      `INSERT INTO graveyard_scans (
         id, user_id, symbol, sector, cap_tier, scan_mode, scan_date, created_at,
         entry_price, benchmark_entry_close,
         dna_regime, dna_trend, dna_momentum, dna_volume, dna_cap_tier, dna_sector,
         metrics_json, is_committed, thesis_status, lifecycle_status
       ) VALUES (?, ?, ?, ?, ?, 'NORMAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'OPEN', 'ACTIVE_WATCH')`,
    )
    .bind(
      scanId,
      input.userId,
      meta.symbol,
      meta.sector,
      meta.capTier,
      tagged.scanDate,
      nowIso,
      tagged.entryPrice,
      benchmarkClose,
      tagged.dna.dna_regime,
      tagged.dna.dna_trend,
      tagged.dna.dna_momentum,
      tagged.dna.dna_volume,
      tagged.dna.dna_cap_tier,
      tagged.dna.dna_sector,
      JSON.stringify(tagged.metrics),
    )
    .run();

  await recomputeUserGraveyardProfile(input.db, input.userId, nowIso).catch(
    () => {},
  );

  return {
    ok: true,
    scan_id: scanId,
    symbol: meta.symbol,
    name: meta.name,
    sector: meta.sector,
    scan_date: tagged.scanDate,
    entry_price: tagged.entryPrice,
    dna_fingerprint: tagged.dna,
    metrics: tagged.metrics,
    disclaimer: SEBI_DISCLAIMER,
  };
}

export type AdvancedGraveyardEchoResult = {
  ok: true;
  scan_id: string;
  symbol: string;
  name: string;
  sector: string;
  scan_date: string;
  entry_price: number;
  verdict_badge: VerdictBadge;
  depth_tier: DepthTier;
  buried_count: number;
  summary_line: string;
  includes_backfill: boolean;
  same_stock_delta: SameStockDeltaEntry[];
  ghost_twins: GhostTwinMatch[];
  ghost_summary: GhostTwinSummary;
  bias_flags: BiasFlag[];
  dna_fingerprint: SixFactorDna;
  metrics: DnaMetricsSnapshot;
  disclaimer: string;
};

export async function runAdvancedGraveyardEcho(input: {
  db: D1Database;
  userId: string;
  symbol: string;
  nowIso?: string;
}): Promise<AdvancedGraveyardEchoResult> {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const normalized = normalizeNseSymbol(input.symbol);
  if (!normalized || normalized.length > 24) {
    throw new GraveyardServiceError(
      400,
      "INVALID_SYMBOL",
      "Please select a valid NSE symbol.",
    );
  }

  const meta = lookupUniverseMeta(normalized);
  const bars = await readCachedSymbolBarsFromD1(input.db, meta.symbol);
  if (bars.length < 5) {
    throw new GraveyardServiceError(
      404,
      "INSUFFICIENT_CACHED_HISTORY",
      `Cached EOD history is not available yet for ${meta.symbol}.`,
    );
  }

  const latestBar = bars[bars.length - 1];
  const { regime, benchmarkClose } = await resolveRegimeForDate(
    input.db,
    latestBar.date,
    nowIso,
  );
  const tagged = tagSixFactorDna({
    bars,
    scanDate: latestBar.date,
    regime,
    capTier: meta.capTier,
    sector: meta.sector,
  });

  if (!tagged) {
    throw new GraveyardServiceError(
      422,
      "DNA_TAG_FAILED",
      `Unable to compute technical DNA snapshot for ${meta.symbol}.`,
    );
  }

  // Load user's strictly personal Graveyard history before inserting current scan
  const history = await loadUserGradedHistory(input.db, input.userId);
  const buriedCount = history.filter(
    (r) =>
      r.split_anomaly_flag !== 1 &&
      r.ret_30d !== null &&
      Number.isFinite(r.ret_30d),
  ).length;

  const scanId = `gsc_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const nowMs = Date.parse(nowIso) || Date.now();

  const matchResult = matchGhostTwins({
    currentSymbol: meta.symbol,
    currentScanId: scanId,
    currentDna: tagged.dna,
    nowMs,
    history,
  });

  const verdict = evaluateVerdictAndBiases({
    currentSymbol: meta.symbol,
    currentDna: tagged.dna,
    buriedCount,
    ghostSummary: matchResult.ghost_summary,
    userHistory: history,
    includeVaultBiases: false,
  });

  await input.db
    .prepare(
      `INSERT INTO graveyard_scans (
         id, user_id, symbol, sector, cap_tier, scan_mode, scan_date, created_at,
         entry_price, benchmark_entry_close,
         dna_regime, dna_trend, dna_momentum, dna_volume, dna_cap_tier, dna_sector,
         metrics_json, is_committed, thesis_status, lifecycle_status
       ) VALUES (?, ?, ?, ?, ?, 'ADVANCED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'OPEN', 'ACTIVE_WATCH')`,
    )
    .bind(
      scanId,
      input.userId,
      meta.symbol,
      meta.sector,
      meta.capTier,
      tagged.scanDate,
      nowIso,
      tagged.entryPrice,
      benchmarkClose,
      tagged.dna.dna_regime,
      tagged.dna.dna_trend,
      tagged.dna.dna_momentum,
      tagged.dna.dna_volume,
      tagged.dna.dna_cap_tier,
      tagged.dna.dna_sector,
      JSON.stringify(tagged.metrics),
    )
    .run();

  await recomputeUserGraveyardProfile(input.db, input.userId, nowIso).catch(
    () => {},
  );

  return {
    ok: true,
    scan_id: scanId,
    symbol: meta.symbol,
    name: meta.name,
    sector: meta.sector,
    scan_date: tagged.scanDate,
    entry_price: tagged.entryPrice,
    verdict_badge: verdict.verdict_badge,
    depth_tier: verdict.depth_tier,
    buried_count: buriedCount,
    summary_line: verdict.summary_line,
    includes_backfill: verdict.includes_backfill,
    same_stock_delta: matchResult.same_stock_delta,
    ghost_twins: matchResult.ghost_twins,
    ghost_summary: matchResult.ghost_summary,
    bias_flags: verdict.bias_flags,
    dna_fingerprint: tagged.dna,
    metrics: tagged.metrics,
    disclaimer: SEBI_DISCLAIMER,
  };
}

export async function commitGraveyardThesis(input: {
  db: D1Database;
  userId: string;
  scanId: string;
  setupTag?: string | null;
  thesisNote?: string | null;
  invalidationPrice?: number | null;
  invalidationRule?: InvalidationRule;
}): Promise<{
  ok: true;
  scan_id: string;
  symbol: string;
  is_committed: true;
  setup_tag: string | null;
  thesis_note: string | null;
  invalidation_price: number | null;
  invalidation_rule: InvalidationRule;
  thesis_status: string;
}> {
  const row = await input.db
    .prepare(
      `SELECT id, user_id, symbol, entry_price, thesis_status
       FROM graveyard_scans
       WHERE id = ? AND user_id = ?`,
    )
    .bind(input.scanId, input.userId)
    .first<{
      id: string;
      user_id: string;
      symbol: string;
      entry_price: number;
      thesis_status: string;
    }>();

  if (!row) {
    throw new GraveyardServiceError(
      404,
      "SCAN_NOT_FOUND",
      "Graveyard scan record not found.",
    );
  }

  const rule: InvalidationRule =
    input.invalidationRule === "PRICE_BREACH" ||
    input.invalidationRule === "BELOW_50DMA" ||
    input.invalidationRule === "MANUAL"
      ? input.invalidationRule
      : "MANUAL";

  let invPrice: number | null = null;
  if (rule === "PRICE_BREACH") {
    const parsed = Number(input.invalidationPrice);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new GraveyardServiceError(
        400,
        "INVALID_INVALIDATION_PRICE",
        "Price breach invalidation requires a positive invalidation level.",
      );
    }
    invPrice = Math.round(parsed * 100) / 100;
  } else if (
    input.invalidationPrice !== null &&
    input.invalidationPrice !== undefined &&
    Number.isFinite(Number(input.invalidationPrice)) &&
    Number(input.invalidationPrice) > 0
  ) {
    invPrice = Math.round(Number(input.invalidationPrice) * 100) / 100;
  }

  const setupTag =
    typeof input.setupTag === "string" && input.setupTag.trim()
      ? input.setupTag.trim().slice(0, 48)
      : null;
  const thesisNote =
    typeof input.thesisNote === "string" && input.thesisNote.trim()
      ? input.thesisNote.trim().slice(0, 180)
      : null;

  const nextStatus =
    row.thesis_status === "INVALIDATED" ? "INVALIDATED" : "OPEN";

  await input.db
    .prepare(
      `UPDATE graveyard_scans
       SET is_committed = 1,
           setup_tag = ?,
           thesis_note = ?,
           invalidation_price = ?,
           invalidation_rule = ?,
           thesis_status = ?
       WHERE id = ? AND user_id = ?`,
    )
    .bind(
      setupTag,
      thesisNote,
      invPrice,
      rule,
      nextStatus,
      input.scanId,
      input.userId,
    )
    .run();

  await recomputeUserGraveyardProfile(input.db, input.userId).catch(() => {});

  return {
    ok: true,
    scan_id: row.id,
    symbol: row.symbol,
    is_committed: true,
    setup_tag: setupTag,
    thesis_note: thesisNote,
    invalidation_price: invPrice,
    invalidation_rule: rule,
    thesis_status: nextStatus,
  };
}

export type OverviewScanItem = {
  id: string;
  symbol: string;
  sector: string;
  cap_tier: string;
  scan_mode: "NORMAL" | "ADVANCED" | "BACKFILL";
  scan_date: string;
  created_at: string;
  entry_price: number;
  dna_regime: string;
  dna_trend: string;
  dna_momentum: string;
  dna_volume: string;
  dna_cap_tier: string;
  dna_sector: string;
  data_quality: string;
  is_committed: boolean;
  setup_tag: string | null;
  thesis_note: string | null;
  invalidation_price: number | null;
  invalidation_rule: string | null;
  thesis_status: string;
  invalidated_at: string | null;
  lifecycle_status: string;
  ret_7d: number | null;
  alpha_7d: number | null;
  mfe_7d: number | null;
  mae_7d: number | null;
  ret_30d: number | null;
  alpha_30d: number | null;
  mfe_30d: number | null;
  mae_30d: number | null;
  graded_30d_at: string | null;
  ret_90d: number | null;
  alpha_90d: number | null;
  mfe_90d: number | null;
  mae_90d: number | null;
  split_anomaly_flag: boolean;
};

export type ActiveThesisPill = {
  scan_id: string;
  symbol: string;
  thesis_status: "OPEN" | "INVALIDATED";
  setup_tag: string | null;
  scan_date: string;
  invalidation_price: number | null;
};

export async function getGraveyardOverview(input: {
  db: D1Database;
  userId: string;
  tab?: "active" | "buried" | "committed";
  regime?: string | null;
  invalidatedOnly?: boolean;
  sort?: "newest" | "best_alpha" | "worst_alpha";
  limit?: number;
  offset?: number;
  summaryOnly?: boolean;
}) {
  const rowsRes = await input.db
    .prepare(
      `SELECT
         s.id, s.symbol, s.sector, s.cap_tier, s.scan_mode, s.scan_date, s.created_at,
         s.entry_price, s.dna_regime, s.dna_trend, s.dna_momentum, s.dna_volume,
         s.dna_cap_tier, s.dna_sector, s.metrics_json,
         s.is_committed, s.setup_tag, s.thesis_note, s.invalidation_price,
         s.invalidation_rule, s.thesis_status, s.invalidated_at, s.lifecycle_status,
         o.ret_7d, o.alpha_7d, o.mfe_7d, o.mae_7d,
         o.ret_30d, o.alpha_30d, o.mfe_30d, o.mae_30d, o.graded_30d_at,
         o.ret_90d, o.alpha_90d, o.mfe_90d, o.mae_90d,
         COALESCE(o.split_anomaly_flag, 0) AS split_anomaly_flag
       FROM graveyard_scans s
       LEFT JOIN graveyard_outcomes o ON o.scan_id = s.id
       WHERE s.user_id = ?
       ORDER BY s.scan_date DESC, s.created_at DESC
       LIMIT 1000`,
    )
    .bind(input.userId)
    .all<
      GradedHistoricalScan & {
        metrics_json: string | null;
        invalidation_price: number | null;
        invalidation_rule: string | null;
        invalidated_at: string | null;
        lifecycle_status: string;
        mfe_90d: number | null;
        mae_90d: number | null;
      }
    >();

  const rawRows = rowsRes.results ?? [];

  // Active theses pill map for Watchlist / Portfolio bridge
  const activeThesesBySymbol: Record<string, ActiveThesisPill> = {};
  for (const r of rawRows) {
    if (
      r.is_committed === 1 &&
      (r.thesis_status === "OPEN" || r.thesis_status === "INVALIDATED") &&
      !activeThesesBySymbol[r.symbol]
    ) {
      activeThesesBySymbol[r.symbol] = {
        scan_id: r.id,
        symbol: r.symbol,
        thesis_status: r.thesis_status,
        setup_tag: r.setup_tag,
        scan_date: r.scan_date,
        invalidation_price: r.invalidation_price,
      };
    }
  }

  const graded30 = rawRows.filter(
    (r) =>
      r.split_anomaly_flag !== 1 &&
      r.ret_30d !== null &&
      Number.isFinite(r.ret_30d),
  );
  const buriedCount = graded30.length;
  const depthTier = computeDepthTier(buriedCount);
  const nextMilestone = buriedCount < 6 ? 6 : buriedCount < 20 ? 20 : 20;

  const avgOf = (vals: number[]): number | null =>
    vals.length > 0
      ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100
      : null;

  const winRate30d =
    buriedCount > 0
      ? Math.round(
          (graded30.filter((r) => (r.ret_30d ?? 0) > 0).length / buriedCount) *
            1000,
        ) / 10
      : null;
  const avgAlpha30d = avgOf(
    graded30
      .map((r) => r.alpha_30d)
      .filter((v): v is number => v !== null && Number.isFinite(v)),
  );
  const avgMaxPain30d = avgOf(
    graded30
      .map((r) => r.mae_30d)
      .filter((v): v is number => v !== null && Number.isFinite(v)),
  );
  const committedAlphas = graded30
    .filter((r) => r.is_committed === 1 && r.alpha_30d !== null)
    .map((r) => r.alpha_30d as number);
  const casualAlphas = graded30
    .filter((r) => r.is_committed !== 1 && r.alpha_30d !== null)
    .map((r) => r.alpha_30d as number);
  const committedAvgAlpha = avgOf(committedAlphas);
  const casualAvgAlpha = avgOf(casualAlphas);

  if (input.summaryOnly) {
    return {
      ok: true,
      profile: {
        total_scans: rawRows.length,
        buried_scans: buriedCount,
        depth_tier: depthTier,
        next_milestone: nextMilestone,
        overall_win_rate_30d: winRate30d,
        avg_alpha_30d: avgAlpha30d,
        avg_max_pain_30d: avgMaxPain30d,
      },
      active_theses_by_symbol: activeThesesBySymbol,
      disclaimer: SEBI_DISCLAIMER,
    };
  }

  // Group DNA combinations for Strongest DNA & Costliest Trap
  const clusters = new Map<
    string,
    { label: string; alphas: number[]; wins: number; count: number; avgMae: number[] }
  >();
  for (const r of graded30) {
    const label = `${r.dna_regime} · ${r.dna_trend} · ${r.dna_momentum}`;
    const bucket = clusters.get(label) ?? {
      label,
      alphas: [],
      wins: 0,
      count: 0,
      avgMae: [],
    };
    bucket.count++;
    if ((r.ret_30d ?? 0) > 0) bucket.wins++;
    if (r.alpha_30d !== null && Number.isFinite(r.alpha_30d)) {
      bucket.alphas.push(r.alpha_30d);
    }
    if (r.mae_30d !== null && Number.isFinite(r.mae_30d)) {
      bucket.avgMae.push(r.mae_30d);
    }
    clusters.set(label, bucket);
  }

  const rankedClusters = [...clusters.values()]
    .filter((c) => c.count >= 2 && c.alphas.length > 0)
    .map((c) => ({
      label: c.label,
      sample_size: c.count,
      win_rate_30d: Math.round((c.wins / c.count) * 1000) / 10,
      avg_alpha_30d: avgOf(c.alphas),
      avg_mae_30d: avgOf(c.avgMae),
    }))
    .sort((a, b) => (b.avg_alpha_30d ?? 0) - (a.avg_alpha_30d ?? 0));

  const strongestDna =
    rankedClusters.length > 0 && (rankedClusters[0].avg_alpha_30d ?? 0) >= 0
      ? rankedClusters[0]
      : null;
  const costliestTrap =
    rankedClusters.length > 0 &&
    (rankedClusters[rankedClusters.length - 1].avg_alpha_30d ?? 0) < 0
      ? rankedClusters[rankedClusters.length - 1]
      : null;

  const vaultBiases = computePersonalBiasFlags({
    currentDna: {
      dna_regime: "CHOP",
      dna_trend: "SIDEWAYS",
      dna_momentum: "NEUTRAL",
      dna_volume: "NORMAL",
      dna_cap_tier: "LARGE",
      dna_sector: "",
    },
    ghostSummary: {
      match_count: buriedCount,
      live_match_count: rawRows.filter((r) => r.scan_mode !== "BACKFILL").length,
      backfill_match_count: rawRows.filter((r) => r.scan_mode === "BACKFILL").length,
      win_rate_30d: winRate30d,
      alpha_win_rate_30d: null,
      avg_ret_7d: null,
      avg_ret_30d: null,
      avg_alpha_30d: avgAlpha30d,
      median_max_pain_30d: avgMaxPain30d,
      median_peak_upside_30d: null,
    },
    userHistory: rawRows,
    includeVaultBiases: true,
  });

  // Tab & filter application
  const tab = input.tab ?? "buried";
  let filtered = rawRows.filter((r) => {
    if (tab === "active") return r.lifecycle_status === "ACTIVE_WATCH";
    if (tab === "buried") return r.lifecycle_status === "BURIED";
    if (tab === "committed") return r.is_committed === 1;
    return true;
  });

  if (
    input.regime &&
    (input.regime === "BULL" ||
      input.regime === "CHOP" ||
      input.regime === "BEAR")
  ) {
    filtered = filtered.filter((r) => r.dna_regime === input.regime);
  }
  if (input.invalidatedOnly) {
    filtered = filtered.filter((r) => r.thesis_status === "INVALIDATED");
  }

  const sort = input.sort ?? "newest";
  filtered = [...filtered].sort((a, b) => {
    if (sort === "best_alpha") {
      return (b.alpha_30d ?? -9999) - (a.alpha_30d ?? -9999);
    }
    if (sort === "worst_alpha") {
      return (a.alpha_30d ?? 9999) - (b.alpha_30d ?? 9999);
    }
    return (
      b.scan_date.localeCompare(a.scan_date) ||
      b.created_at.localeCompare(a.created_at)
    );
  });

  const limit = Math.min(Math.max(input.limit ?? 50, 1), 100);
  const offset = Math.max(input.offset ?? 0, 0);
  const pageRows: OverviewScanItem[] = filtered
    .slice(offset, offset + limit)
    .map((r) => ({
      id: r.id,
      symbol: r.symbol,
      sector: r.sector,
      cap_tier: r.cap_tier,
      scan_mode: r.scan_mode,
      scan_date: r.scan_date,
      created_at: r.created_at,
      entry_price: r.entry_price,
      dna_regime: r.dna_regime,
      dna_trend: r.dna_trend,
      dna_momentum: r.dna_momentum,
      dna_volume: r.dna_volume,
      dna_cap_tier: r.dna_cap_tier,
      dna_sector: r.dna_sector,
      data_quality: (() => {
        try {
          const m = r.metrics_json
            ? (JSON.parse(r.metrics_json) as { data_quality?: string })
            : null;
          return m?.data_quality ?? "FULL";
        } catch {
          return "FULL";
        }
      })(),
      is_committed: r.is_committed === 1,
      setup_tag: r.setup_tag,
      thesis_note: r.thesis_note,
      invalidation_price: r.invalidation_price,
      invalidation_rule: r.invalidation_rule,
      thesis_status: r.thesis_status,
      invalidated_at: r.invalidated_at,
      lifecycle_status: r.lifecycle_status,
      ret_7d: r.ret_7d,
      alpha_7d: r.alpha_7d,
      mfe_7d: r.mfe_7d,
      mae_7d: r.mae_7d,
      ret_30d: r.ret_30d,
      alpha_30d: r.alpha_30d,
      mfe_30d: r.mfe_30d,
      mae_30d: r.mae_30d,
      graded_30d_at: r.graded_30d_at,
      ret_90d: r.ret_90d,
      alpha_90d: r.alpha_90d,
      mfe_90d: r.mfe_90d,
      mae_90d: r.mae_90d,
      split_anomaly_flag: r.split_anomaly_flag === 1,
    }));

  const tabCounts = {
    active: rawRows.filter((r) => r.lifecycle_status === "ACTIVE_WATCH").length,
    buried: rawRows.filter((r) => r.lifecycle_status === "BURIED").length,
    committed: rawRows.filter((r) => r.is_committed === 1).length,
  };

  return {
    ok: true,
    profile: {
      total_scans: rawRows.length,
      buried_scans: buriedCount,
      live_scans_count: rawRows.filter((r) => r.scan_mode !== "BACKFILL").length,
      backfill_scans_count: rawRows.filter((r) => r.scan_mode === "BACKFILL")
        .length,
      depth_tier: depthTier,
      next_milestone: nextMilestone,
      overall_win_rate_30d: winRate30d,
      avg_alpha_30d: avgAlpha30d,
      avg_max_pain_30d: avgMaxPain30d,
      committed_vs_casual: {
        committed_count: committedAlphas.length,
        committed_avg_alpha: committedAvgAlpha,
        casual_count: casualAlphas.length,
        casual_avg_alpha: casualAvgAlpha,
        alpha_delta:
          committedAvgAlpha !== null && casualAvgAlpha !== null
            ? Math.round((committedAvgAlpha - casualAvgAlpha) * 100) / 100
            : null,
      },
    },
    strongest_dna: strongestDna,
    costliest_trap: costliestTrap,
    bias_flags: vaultBiases,
    tab_counts: tabCounts,
    pagination: {
      total: filtered.length,
      limit,
      offset,
      has_more: offset + limit < filtered.length,
    },
    scans: pageRows,
    active_theses_by_symbol: activeThesesBySymbol,
    disclaimer: SEBI_DISCLAIMER,
  };
}

export async function getGraveyardReceipt(input: {
  db: D1Database;
  userId: string;
  scanId: string;
}) {
  const row = await input.db
    .prepare(
      `SELECT
         s.id, s.symbol, s.sector, s.cap_tier, s.scan_mode, s.scan_date, s.created_at,
         s.entry_price, s.metrics_json,
         s.dna_regime, s.dna_trend, s.dna_momentum, s.dna_volume, s.dna_cap_tier, s.dna_sector,
         s.is_committed, s.setup_tag, s.thesis_note,
         s.invalidation_price, s.invalidation_rule, s.thesis_status, s.invalidated_at, s.lifecycle_status,
         o.ret_7d, o.alpha_7d, o.mfe_7d, o.mae_7d, o.graded_7d_at,
         o.ret_30d, o.alpha_30d, o.mfe_30d, o.mae_30d, o.graded_30d_at,
         o.ret_90d, o.alpha_90d, o.mfe_90d, o.mae_90d, o.graded_90d_at,
         COALESCE(o.split_anomaly_flag, 0) AS split_anomaly_flag
       FROM graveyard_scans s
       LEFT JOIN graveyard_outcomes o ON o.scan_id = s.id
       WHERE s.id = ? AND s.user_id = ?`,
    )
    .bind(input.scanId, input.userId)
    .first<Record<string, unknown>>();

  if (!row) {
    throw new GraveyardServiceError(
      404,
      "SCAN_NOT_FOUND",
      "Graveyard scan receipt not found.",
    );
  }

  let parsedMetrics: Record<string, unknown> = {};
  try {
    if (typeof row.metrics_json === "string" && row.metrics_json) {
      parsedMetrics = JSON.parse(row.metrics_json) as Record<string, unknown>;
    }
  } catch {
    parsedMetrics = {};
  }

  const meta = lookupUniverseMeta(String(row.symbol ?? ""));
  const ret30 = typeof row.ret_30d === "number" ? row.ret_30d : null;
  const alpha30 = typeof row.alpha_30d === "number" ? row.alpha_30d : null;
  const mae30 = typeof row.mae_30d === "number" ? row.mae_30d : null;

  const summary =
    ret30 !== null
      ? `Scanned ${meta.symbol} on ${row.scan_date} at ₹${Number(row.entry_price).toFixed(2)}. 30D outcome: ${ret30 >= 0 ? "+" : ""}${ret30.toFixed(1)}% (${alpha30 !== null ? `${alpha30 >= 0 ? "+" : ""}${alpha30.toFixed(1)}% benchmark alpha` : "benchmark alpha pending"}, ${mae30 !== null ? `${mae30.toFixed(1)}% max drawdown` : "drawdown pending"}).`
      : `Scanned ${meta.symbol} on ${row.scan_date} at ₹${Number(row.entry_price).toFixed(2)}. Currently in Active Watch — 30D autopsy grades automatically after EOD close.`;

  return {
    ok: true,
    receipt: {
      scan_id: row.id,
      symbol: meta.symbol,
      name: meta.name,
      sector: row.sector,
      scan_mode: row.scan_mode,
      scan_date: row.scan_date,
      entry_price: row.entry_price,
      lifecycle_status: row.lifecycle_status,
      dna_fingerprint: {
        dna_regime: row.dna_regime,
        dna_trend: row.dna_trend,
        dna_momentum: row.dna_momentum,
        dna_volume: row.dna_volume,
        dna_cap_tier: row.dna_cap_tier,
        dna_sector: row.dna_sector,
      },
      metrics: {
        rsi14: parsedMetrics.rsi14 ?? null,
        pct_from_50dma: parsedMetrics.pct_from_50dma ?? null,
        pct_from_200dma: parsedMetrics.pct_from_200dma ?? null,
        ret_5d: parsedMetrics.ret_5d ?? null,
        ret_20d: parsedMetrics.ret_20d ?? null,
        vol_ratio_20d: parsedMetrics.vol_ratio_20d ?? null,
        data_quality: parsedMetrics.data_quality ?? "FULL",
      },
      thesis: {
        is_committed: row.is_committed === 1,
        setup_tag: row.setup_tag,
        thesis_note: row.thesis_note,
        invalidation_price: row.invalidation_price,
        invalidation_rule: row.invalidation_rule,
        thesis_status: row.thesis_status,
        invalidated_at: row.invalidated_at,
      },
      outcomes: {
        h7: {
          ret: row.ret_7d ?? null,
          alpha: row.alpha_7d ?? null,
          mfe: row.mfe_7d ?? null,
          mae: row.mae_7d ?? null,
          graded_at: row.graded_7d_at ?? null,
        },
        h30: {
          ret: row.ret_30d ?? null,
          alpha: row.alpha_30d ?? null,
          mfe: row.mfe_30d ?? null,
          mae: row.mae_30d ?? null,
          graded_at: row.graded_30d_at ?? null,
        },
        h90: {
          ret: row.ret_90d ?? null,
          alpha: row.alpha_90d ?? null,
          mfe: row.mfe_90d ?? null,
          mae: row.mae_90d ?? null,
          graded_at: row.graded_90d_at ?? null,
        },
        split_anomaly_flag: row.split_anomaly_flag === 1,
      },
      summary_line: summary,
      footer: "STRATEGIC SOULS // PERSONAL RESEARCH RECEIPT",
      disclaimer: SEBI_DISCLAIMER,
    },
  };
}
