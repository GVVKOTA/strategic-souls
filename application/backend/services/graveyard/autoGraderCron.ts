/**
 * Strategic Souls — Automated EOD Graveyard Auto-Grader Cron Engine.
 * Reads EXCLUSIVELY from centralized Cloudflare D1 `market_data_cache` (0 live IndianAPI calls).
 * Grades 7D / 30D / 90D returns, benchmark alpha, MFE/MAE, split anomaly flags,
 * transitions ACTIVE_WATCH -> BURIED, checks committed thesis invalidation, and updates user profiles.
 */
import {
  computeMarketRegimeSeries,
  readAllCachedUniverseBarsFromD1,
  type CachedDailyBar,
  type DailyMarketRegimeRow,
} from "./eodCacheReader";
import type { GradedHistoricalScan } from "./ghostTwinMatcher";
import {
  computeDepthTier,
  computePersonalBiasFlags,
} from "./verdictAndBiasEngine";

export type GradedHorizonMetrics = {
  ret: number;
  alpha: number | null;
  mfe: number;
  mae: number;
  mfeMaeBasis: "OHLC" | "CLOSE_ONLY";
  gradedAt: string;
  splitAnomaly: boolean;
};

export type FullOutcomeComputation = {
  h7: GradedHorizonMetrics | null;
  h30: GradedHorizonMetrics | null;
  h90: GradedHorizonMetrics | null;
  splitAnomalyFlag: boolean;
  lastCheckedDate: string | null;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function addCalendarDays(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Computes honest horizon performance strictly from cached EOD bars.
 * Uses bar `high`/`low` when present; falls back cleanly to daily `close` peaks/troughs when `hasOhlc: false`.
 * Flags `splitAnomaly` if any single-day jump within the window exceeds +/-35%.
 */
export function computeHorizonOutcomes(input: {
  scanDate: string;
  entryPrice: number;
  benchmarkEntryClose: number | null;
  stockBars: readonly CachedDailyBar[];
  regimeByDate: Map<string, DailyMarketRegimeRow>;
}): FullOutcomeComputation {
  if (!Number.isFinite(input.entryPrice) || input.entryPrice <= 0) {
    return {
      h7: null,
      h30: null,
      h90: null,
      splitAnomalyFlag: false,
      lastCheckedDate: null,
    };
  }
  const sorted = [...input.stockBars]
    .filter((b) => b.date >= input.scanDate && Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (sorted.length === 0) {
    return {
      h7: null,
      h30: null,
      h90: null,
      splitAnomalyFlag: false,
      lastCheckedDate: null,
    };
  }

  const lastCheckedDate = sorted[sorted.length - 1].date;

  const gradeWindow = (calendarDays: number): GradedHorizonMetrics | null => {
    const targetDate = addCalendarDays(input.scanDate, calendarDays);
    // Find first bar on or after targetDate (completed trading day >= scanDate + calendarDays)
    const exitIdx = sorted.findIndex((b) => b.date >= targetDate);
    if (exitIdx < 0) return null;

    const exitBar = sorted[exitIdx];
    const windowBars = sorted.slice(0, exitIdx + 1);
    let maxVal = input.entryPrice;
    let minVal = input.entryPrice;
    let splitAnomaly = false;
    let allOhlc = windowBars.length > 0;

    for (let i = 0; i < windowBars.length; i++) {
      const b = windowBars[i];
      const hasBarOhlc =
        b.high !== null &&
        Number.isFinite(b.high) &&
        b.high > 0 &&
        b.low !== null &&
        Number.isFinite(b.low) &&
        b.low > 0;
      if (!hasBarOhlc) allOhlc = false;
      const hi = hasBarOhlc ? b.high! : b.close;
      const lo = hasBarOhlc ? b.low! : b.close;
      if (hi > maxVal) maxVal = hi;
      if (lo < minVal) minVal = lo;
      if (i > 0 && windowBars[i - 1].close > 0) {
        const dayMove = Math.abs(
          (b.close - windowBars[i - 1].close) / windowBars[i - 1].close,
        );
        if (dayMove > 0.35) splitAnomaly = true;
      }
    }

    const ret = round2(((exitBar.close - input.entryPrice) / input.entryPrice) * 100);
    const mfe = round2(((maxVal - input.entryPrice) / input.entryPrice) * 100);
    const mae = round2(((minVal - input.entryPrice) / input.entryPrice) * 100);

    let alpha: number | null = null;
    const benchExit = input.regimeByDate.get(exitBar.date)?.benchmark_close ?? null;
    if (
      input.benchmarkEntryClose !== null &&
      input.benchmarkEntryClose > 0 &&
      benchExit !== null &&
      benchExit > 0
    ) {
      const benchRet =
        ((benchExit - input.benchmarkEntryClose) / input.benchmarkEntryClose) * 100;
      alpha = round2(ret - benchRet);
    }

    return {
      ret,
      alpha,
      mfe,
      mae,
      mfeMaeBasis: allOhlc ? "OHLC" : "CLOSE_ONLY",
      gradedAt: exitBar.date,
      splitAnomaly,
    };
  };

  const h7 = gradeWindow(7);
  const h30 = gradeWindow(30);
  const h90 = gradeWindow(90);
  const splitAnomalyFlag = Boolean(
    h7?.splitAnomaly || h30?.splitAnomaly || h90?.splitAnomaly,
  );

  return { h7, h30, h90, splitAnomalyFlag, lastCheckedDate };
}

export async function ensureGraveyardSchema(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS market_regime_daily (
        trade_date TEXT PRIMARY KEY NOT NULL,
        benchmark_symbol TEXT NOT NULL,
        benchmark_close REAL NOT NULL,
        universe_count INTEGER NOT NULL,
        pct_above_50dma REAL,
        pct_above_200dma REAL,
        volatility_state TEXT,
        regime_label TEXT NOT NULL,
        computed_at TEXT NOT NULL
      )`,
    )
    .run();
}

export async function upsertMarketRegimeDaily(
  db: D1Database,
  rows: readonly DailyMarketRegimeRow[],
): Promise<number> {
  if (rows.length === 0) return 0;
  await ensureGraveyardSchema(db);
  // Upsert recent/all rows in safe D1 chunks
  const recent = rows.slice(-400);
  const chunkSize = 40;
  let written = 0;
  for (let i = 0; i < recent.length; i += chunkSize) {
    const chunk = recent.slice(i, i + chunkSize);
    await db.batch(
      chunk.map((r) =>
        db
          .prepare(
            `INSERT INTO market_regime_daily
               (trade_date, benchmark_symbol, benchmark_close, universe_count, pct_above_50dma, pct_above_200dma, volatility_state, regime_label, computed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(trade_date) DO UPDATE SET
               benchmark_close = excluded.benchmark_close,
               universe_count = excluded.universe_count,
               pct_above_50dma = excluded.pct_above_50dma,
               pct_above_200dma = excluded.pct_above_200dma,
               volatility_state = excluded.volatility_state,
               regime_label = excluded.regime_label,
               computed_at = excluded.computed_at`,
          )
          .bind(
            r.trade_date,
            r.benchmark_symbol,
            r.benchmark_close,
            r.universe_count,
            r.pct_above_50dma,
            r.pct_above_200dma,
            r.volatility_state,
            r.regime_label,
            r.computed_at,
          ),
      ),
    );
    written += chunk.length;
  }
  return written;
}

export async function recomputeUserGraveyardProfile(
  db: D1Database,
  userId: string,
  nowIso = new Date().toISOString(),
): Promise<void> {
  const joined = await db
    .prepare(
      `SELECT
         s.id, s.symbol, s.sector, s.cap_tier, s.scan_mode, s.scan_date, s.created_at,
         s.entry_price, s.dna_regime, s.dna_trend, s.dna_momentum, s.dna_volume,
         s.dna_cap_tier, s.dna_sector, s.is_committed, s.setup_tag, s.thesis_note,
         s.thesis_status, s.lifecycle_status,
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
    .all<GradedHistoricalScan & { lifecycle_status: string }>();

  const rows = joined.results ?? [];
  const totalScans = rows.length;
  const backfillCount = rows.filter((r) => r.scan_mode === "BACKFILL").length;
  const liveCount = totalScans - backfillCount;
  const graded30 = rows.filter(
    (r) =>
      r.split_anomaly_flag !== 1 &&
      r.ret_30d !== null &&
      Number.isFinite(r.ret_30d),
  );
  const buriedScans = graded30.length;
  const depthTier = computeDepthTier(buriedScans);

  const avgOf = (vals: number[]) =>
    vals.length > 0
      ? round2(vals.reduce((a, b) => a + b, 0) / vals.length)
      : null;

  const ret30Vals = graded30.map((r) => r.ret_30d!);
  const alpha30Vals = graded30
    .map((r) => r.alpha_30d)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const mae30Vals = graded30
    .map((r) => r.mae_30d)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const overallWinRate =
    ret30Vals.length > 0
      ? round2((ret30Vals.filter((v) => v > 0).length / ret30Vals.length) * 100)
      : null;
  const overallAlphaWinRate =
    alpha30Vals.length > 0
      ? round2(
          (alpha30Vals.filter((v) => v > 0).length / alpha30Vals.length) * 100,
        )
      : null;

  const committedAlpha = avgOf(
    graded30
      .filter((r) => r.is_committed === 1 && r.alpha_30d !== null)
      .map((r) => r.alpha_30d!),
  );
  const casualAlpha = avgOf(
    graded30
      .filter((r) => r.is_committed === 0 && r.alpha_30d !== null)
      .map((r) => r.alpha_30d!),
  );

  const biasFlags = computePersonalBiasFlags({
    userHistory: rows,
    includeVaultBiases: true,
  });

  await db
    .prepare(
      `INSERT INTO user_graveyard_profile
         (user_id, total_scans, live_scans_count, backfill_scans_count, buried_scans, depth_tier,
          overall_win_rate_30d, overall_alpha_win_rate_30d, avg_ret_30d, avg_alpha_30d,
          avg_max_pain_30d, committed_avg_alpha_30d, casual_avg_alpha_30d, bias_flags_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         total_scans = excluded.total_scans,
         live_scans_count = excluded.live_scans_count,
         backfill_scans_count = excluded.backfill_scans_count,
         buried_scans = excluded.buried_scans,
         depth_tier = excluded.depth_tier,
         overall_win_rate_30d = excluded.overall_win_rate_30d,
         overall_alpha_win_rate_30d = excluded.overall_alpha_win_rate_30d,
         avg_ret_30d = excluded.avg_ret_30d,
         avg_alpha_30d = excluded.avg_alpha_30d,
         avg_max_pain_30d = excluded.avg_max_pain_30d,
         committed_avg_alpha_30d = excluded.committed_avg_alpha_30d,
         casual_avg_alpha_30d = excluded.casual_avg_alpha_30d,
         bias_flags_json = excluded.bias_flags_json,
         updated_at = excluded.updated_at`,
    )
    .bind(
      userId,
      totalScans,
      liveCount,
      backfillCount,
      buriedScans,
      depthTier,
      overallWinRate,
      overallAlphaWinRate,
      avgOf(ret30Vals),
      avgOf(alpha30Vals),
      avgOf(mae30Vals),
      committedAlpha,
      casualAlpha,
      JSON.stringify(biasFlags),
      nowIso,
    )
    .run();
}

export async function runGraveyardAutoGraderCron(
  db: D1Database,
  nowIso = new Date().toISOString(),
): Promise<{
  regimesUpdated: number;
  scansGraded: number;
  thesesInvalidated: number;
  profilesUpdated: number;
}> {
  const universeBars = await readAllCachedUniverseBarsFromD1(db);
  const regimeRows = computeMarketRegimeSeries(universeBars, nowIso);
  const regimesUpdated = await upsertMarketRegimeDaily(db, regimeRows);
  const regimeByDate = new Map(regimeRows.map((r) => [r.trade_date, r]));

  // Paginate across all pending scans via keyset cursor (up to 10 pages = 5,000 scans per cron run).
  type PendingScanRow = {
    id: string;
    user_id: string;
    symbol: string;
    scan_date: string;
    entry_price: number;
    benchmark_entry_close: number | null;
    is_committed: number;
    invalidation_price: number | null;
    invalidation_rule: string | null;
    thesis_status: string;
    lifecycle_status: string;
    graded_90d_at: string | null;
  };
  const PAGE_SIZE = 500;
  const MAX_PAGES = 10;
  const pendingRows: PendingScanRow[] = [];
  let cursorDate = "";
  let cursorId = "";
  for (let page = 0; page < MAX_PAGES; page++) {
    const pageRes = await db
      .prepare(
        `SELECT
           s.id, s.user_id, s.symbol, s.scan_date, s.entry_price, s.benchmark_entry_close,
           s.is_committed, s.invalidation_price, s.invalidation_rule, s.thesis_status, s.lifecycle_status,
           o.graded_90d_at
         FROM graveyard_scans s
         LEFT JOIN graveyard_outcomes o ON o.scan_id = s.id
         WHERE (o.graded_90d_at IS NULL OR (s.is_committed = 1 AND s.thesis_status = 'OPEN'))
           AND (? = '' OR s.scan_date > ? OR (s.scan_date = ? AND s.id > ?))
         ORDER BY s.scan_date ASC, s.id ASC
         LIMIT ?`,
      )
      .bind(cursorDate, cursorDate, cursorDate, cursorId, PAGE_SIZE)
      .all<PendingScanRow>();
    const batch = pageRes.results ?? [];
    pendingRows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    const last = batch[batch.length - 1];
    cursorDate = last.scan_date;
    cursorId = last.id;
  }

  const touchedUsers = new Set<string>();
  let scansGraded = 0;
  let thesesInvalidated = 0;

  for (const scan of pendingRows) {
    const bars = universeBars.get(scan.symbol.toUpperCase());
    if (!bars || bars.length === 0) continue;

    const outcomes = computeHorizonOutcomes({
      scanDate: scan.scan_date,
      entryPrice: scan.entry_price,
      benchmarkEntryClose:
        scan.benchmark_entry_close ??
        regimeByDate.get(scan.scan_date)?.benchmark_close ??
        null,
      stockBars: bars,
      regimeByDate,
    });

    if (outcomes.h7 || outcomes.h30 || outcomes.h90) {
      await db
        .prepare(
          `INSERT INTO graveyard_outcomes
             (scan_id, user_id,
              ret_7d, alpha_7d, mfe_7d, mae_7d, graded_7d_at,
              ret_30d, alpha_30d, mfe_30d, mae_30d, graded_30d_at,
              ret_90d, alpha_90d, mfe_90d, mae_90d, graded_90d_at,
              split_anomaly_flag, last_checked_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(scan_id) DO UPDATE SET
             ret_7d = COALESCE(excluded.ret_7d, graveyard_outcomes.ret_7d),
             alpha_7d = COALESCE(excluded.alpha_7d, graveyard_outcomes.alpha_7d),
             mfe_7d = COALESCE(excluded.mfe_7d, graveyard_outcomes.mfe_7d),
             mae_7d = COALESCE(excluded.mae_7d, graveyard_outcomes.mae_7d),
             graded_7d_at = COALESCE(excluded.graded_7d_at, graveyard_outcomes.graded_7d_at),
             ret_30d = COALESCE(excluded.ret_30d, graveyard_outcomes.ret_30d),
             alpha_30d = COALESCE(excluded.alpha_30d, graveyard_outcomes.alpha_30d),
             mfe_30d = COALESCE(excluded.mfe_30d, graveyard_outcomes.mfe_30d),
             mae_30d = COALESCE(excluded.mae_30d, graveyard_outcomes.mae_30d),
             graded_30d_at = COALESCE(excluded.graded_30d_at, graveyard_outcomes.graded_30d_at),
             ret_90d = COALESCE(excluded.ret_90d, graveyard_outcomes.ret_90d),
             alpha_90d = COALESCE(excluded.alpha_90d, graveyard_outcomes.alpha_90d),
             mfe_90d = COALESCE(excluded.mfe_90d, graveyard_outcomes.mfe_90d),
             mae_90d = COALESCE(excluded.mae_90d, graveyard_outcomes.mae_90d),
             graded_90d_at = COALESCE(excluded.graded_90d_at, graveyard_outcomes.graded_90d_at),
             split_anomaly_flag = CASE WHEN excluded.split_anomaly_flag = 1 THEN 1 ELSE graveyard_outcomes.split_anomaly_flag END,
             last_checked_date = excluded.last_checked_date`,
        )
        .bind(
          scan.id,
          scan.user_id,
          outcomes.h7?.ret ?? null,
          outcomes.h7?.alpha ?? null,
          outcomes.h7?.mfe ?? null,
          outcomes.h7?.mae ?? null,
          outcomes.h7?.gradedAt ?? null,
          outcomes.h30?.ret ?? null,
          outcomes.h30?.alpha ?? null,
          outcomes.h30?.mfe ?? null,
          outcomes.h30?.mae ?? null,
          outcomes.h30?.gradedAt ?? null,
          outcomes.h90?.ret ?? null,
          outcomes.h90?.alpha ?? null,
          outcomes.h90?.mfe ?? null,
          outcomes.h90?.mae ?? null,
          outcomes.h90?.gradedAt ?? null,
          outcomes.splitAnomalyFlag ? 1 : 0,
          outcomes.lastCheckedDate,
        )
        .run();
      scansGraded++;
      touchedUsers.add(scan.user_id);

      if (outcomes.h30 && scan.lifecycle_status !== "BURIED") {
        await db
          .prepare(
            "UPDATE graveyard_scans SET lifecycle_status = 'BURIED' WHERE id = ?",
          )
          .bind(scan.id)
          .run();
      }
    }

    // Evaluate open committed thesis invalidation rules (strictly factual historical tracking)
    if (scan.is_committed === 1 && scan.thesis_status === "OPEN") {
      const latestBar = bars[bars.length - 1];
      let invalidated = false;
      if (
        scan.invalidation_rule === "PRICE_BREACH" &&
        scan.invalidation_price !== null &&
        latestBar.close <= scan.invalidation_price
      ) {
        invalidated = true;
      } else if (scan.invalidation_rule === "BELOW_50DMA" && bars.length >= 50) {
        const last50 = bars.slice(-50);
        const sma50 = last50.reduce((a, b) => a + b.close, 0) / 50;
        if (latestBar.close < sma50) invalidated = true;
      }
      if (invalidated) {
        await db
          .prepare(
            "UPDATE graveyard_scans SET thesis_status = 'INVALIDATED', invalidated_at = ? WHERE id = ?",
          )
          .bind(latestBar.date, scan.id)
          .run();
        thesesInvalidated++;
        touchedUsers.add(scan.user_id);
      }
    }
  }

  for (const uid of touchedUsers) {
    await recomputeUserGraveyardProfile(db, uid, nowIso);
  }

  return {
    regimesUpdated,
    scansGraded,
    thesesInvalidated,
    profilesUpdated: touchedUsers.size,
  };
}
