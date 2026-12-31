/**
 * Strategic Souls — "Bury Your Past" Day-1 Historical Backfill Engine.
 * Reads EXCLUSIVELY from centralized Cloudflare D1 `market_data_cache` (0 live IndianAPI calls).
 * Snaps approximate_date to nearest valid cached trading date with zero look-ahead,
 * tags 6-factor DNA, immediately grades +7D/+30D/+90D + MFE/MAE/Alpha, and refreshes profile.
 */
import {
  computeHorizonOutcomes,
  recomputeUserGraveyardProfile,
  upsertMarketRegimeDaily,
} from "./autoGraderCron";
import { tagSixFactorDna } from "./dnaTagger";
import {
  computeMarketRegimeSeries,
  lookupUniverseMeta,
  normalizeNseSymbol,
  readAllCachedUniverseBarsFromD1,
  type CachedDailyBar,
} from "./eodCacheReader";
import {
  SEBI_DISCLAIMER,
  type DepthTier,
} from "./verdictAndBiasEngine";

export type BackfillInputItem = {
  symbol: string;
  approximate_date: string;
  setup_tag?: string | null;
  thesis_note?: string | null;
};

export type BackfillRowResult =
  | {
      symbol: string;
      requested_date: string;
      status: "buried" | "active_watch";
      scan_id: string;
      snapped_date: string;
      entry_price: number;
      dna_regime: string;
      dna_trend: string;
      dna_momentum: string;
      ret_7d: number | null;
      ret_30d: number | null;
      alpha_30d: number | null;
      mae_30d: number | null;
      split_anomaly_flag: boolean;
    }
  | {
      symbol: string;
      requested_date: string;
      status: "insufficient_cached_history";
      reason: string;
    };

export type BackfillBatchResult = {
  processed: number;
  buried_added: number;
  insufficient_count: number;
  results: BackfillRowResult[];
  profile: {
    total_scans: number;
    buried_scans: number;
    depth_tier: DepthTier;
    overall_win_rate_30d: number | null;
    avg_alpha_30d: number | null;
    top_pattern_note: string;
  };
  disclaimer: string;
};

function snapToCachedTradingDate(
  bars: readonly CachedDailyBar[],
  approxDate: string,
): CachedDailyBar | null {
  if (bars.length === 0 || !/^\d{4}-\d{2}-\d{2}$/.test(approxDate)) return null;
  const earliest = bars[0].date;
  const latest = bars[bars.length - 1].date;
  // Require requested date to fall inside cached history window (with 7-day weekend/holiday grace at start)
  const approxMs = Date.parse(`${approxDate}T00:00:00Z`);
  const earliestMs = Date.parse(`${earliest}T00:00:00Z`);
  const latestMs = Date.parse(`${latest}T00:00:00Z`);
  if (!Number.isFinite(approxMs) || approxMs < earliestMs - 7 * 86_400_000 || approxMs > latestMs + 7 * 86_400_000) {
    return null;
  }
  // Prefer most recent trading bar <= approxDate; if within 7 days before earliest, snap to earliest
  let best: CachedDailyBar | null = null;
  for (const bar of bars) {
    if (bar.date <= approxDate) best = bar;
    else break;
  }
  return best ?? bars[0];
}

export async function runGraveyardBackfill(input: {
  db: D1Database;
  userId: string;
  items: readonly BackfillInputItem[];
  nowIso?: string;
}): Promise<BackfillBatchResult> {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const universeBars = await readAllCachedUniverseBarsFromD1(input.db);
  const regimeRows = computeMarketRegimeSeries(universeBars, nowIso);
  if (regimeRows.length > 0) {
    await upsertMarketRegimeDaily(input.db, regimeRows);
  }
  const regimeByDate = new Map(regimeRows.map((r) => [r.trade_date, r]));

  const results: BackfillRowResult[] = [];
  let buriedAdded = 0;
  let insufficientCount = 0;

  for (const rawItem of input.items) {
    const symbol = normalizeNseSymbol(rawItem.symbol);
    const reqDate = String(rawItem.approximate_date ?? "").trim().slice(0, 10);
    const bars = universeBars.get(symbol);

    if (!symbol || !bars || bars.length < 15) {
      insufficientCount++;
      results.push({
        symbol: symbol || String(rawItem.symbol ?? ""),
        requested_date: reqDate,
        status: "insufficient_cached_history",
        reason: "Symbol has insufficient cached daily EOD history in D1.",
      });
      continue;
    }

    const snapped = snapToCachedTradingDate(bars, reqDate);
    if (!snapped) {
      insufficientCount++;
      results.push({
        symbol,
        requested_date: reqDate,
        status: "insufficient_cached_history",
        reason: `Requested date ${reqDate} is outside cached EOD range (${bars[0].date} to ${bars[bars.length - 1].date}).`,
      });
      continue;
    }

    const meta = lookupUniverseMeta(symbol);
    const regimeRow = regimeByDate.get(snapped.date);
    const regimeLabel = regimeRow?.regime_label ?? "CHOP";
    const tagged = tagSixFactorDna({
      bars,
      scanDate: snapped.date,
      regime: regimeLabel,
      capTier: meta.capTier,
      sector: meta.sector,
    });
    if (!tagged) {
      insufficientCount++;
      results.push({
        symbol,
        requested_date: reqDate,
        status: "insufficient_cached_history",
        reason: "Insufficient pre-scan EOD bars for zero-look-ahead DNA tagging.",
      });
      continue;
    }

    const outcomes = computeHorizonOutcomes({
      scanDate: snapped.date,
      entryPrice: tagged.entryPrice,
      benchmarkEntryClose: regimeRow?.benchmark_close ?? null,
      stockBars: bars,
      regimeByDate,
    });

    const scanId = `gvs_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const isBuried = Boolean(outcomes.h30);
    const lifecycleStatus = isBuried ? "BURIED" : "ACTIVE_WATCH";
    const cleanTag =
      typeof rawItem.setup_tag === "string" && rawItem.setup_tag.trim()
        ? rawItem.setup_tag.trim().slice(0, 60)
        : null;
    const cleanNote =
      typeof rawItem.thesis_note === "string" && rawItem.thesis_note.trim()
        ? rawItem.thesis_note.trim().slice(0, 180)
        : null;

    await input.db
      .prepare(
        `INSERT INTO graveyard_scans
           (id, user_id, symbol, sector, cap_tier, scan_mode, scan_date, entry_price, benchmark_entry_close,
            dna_regime, dna_trend, dna_momentum, dna_volume, dna_cap_tier, dna_sector, metrics_json,
            is_committed, setup_tag, thesis_note, thesis_status, lifecycle_status, created_at)
         VALUES (?, ?, ?, ?, ?, 'BACKFILL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'OPEN', ?, ?)`,
      )
      .bind(
        scanId,
        input.userId,
        meta.symbol,
        meta.sector,
        meta.capTier,
        snapped.date,
        tagged.entryPrice,
        regimeRow?.benchmark_close ?? null,
        tagged.dna.dna_regime,
        tagged.dna.dna_trend,
        tagged.dna.dna_momentum,
        tagged.dna.dna_volume,
        tagged.dna.dna_cap_tier,
        tagged.dna.dna_sector,
        JSON.stringify(tagged.metrics),
        cleanTag,
        cleanNote,
        lifecycleStatus,
        nowIso,
      )
      .run();

    if (outcomes.h7 || outcomes.h30 || outcomes.h90) {
      await input.db
        .prepare(
          `INSERT INTO graveyard_outcomes
             (scan_id, user_id,
              ret_7d, alpha_7d, mfe_7d, mae_7d, graded_7d_at,
              ret_30d, alpha_30d, mfe_30d, mae_30d, graded_30d_at,
              ret_90d, alpha_90d, mfe_90d, mae_90d, graded_90d_at,
              split_anomaly_flag, last_checked_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          scanId,
          input.userId,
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
    }

    if (isBuried) buriedAdded++;
    results.push({
      symbol: meta.symbol,
      requested_date: reqDate,
      status: isBuried ? "buried" : "active_watch",
      scan_id: scanId,
      snapped_date: snapped.date,
      entry_price: tagged.entryPrice,
      dna_regime: tagged.dna.dna_regime,
      dna_trend: tagged.dna.dna_trend,
      dna_momentum: tagged.dna.dna_momentum,
      ret_7d: outcomes.h7?.ret ?? null,
      ret_30d: outcomes.h30?.ret ?? null,
      alpha_30d: outcomes.h30?.alpha ?? null,
      mae_30d: outcomes.h30?.mae ?? null,
      split_anomaly_flag: outcomes.splitAnomalyFlag,
    });
  }

  await recomputeUserGraveyardProfile(input.db, input.userId, nowIso);
  const profileRow = await input.db
    .prepare(
      `SELECT total_scans, buried_scans, depth_tier, overall_win_rate_30d, avg_alpha_30d
       FROM user_graveyard_profile WHERE user_id = ? LIMIT 1`,
    )
    .bind(input.userId)
    .first<{
      total_scans: number;
      buried_scans: number;
      depth_tier: DepthTier;
      overall_win_rate_30d: number | null;
      avg_alpha_30d: number | null;
    }>();

  const tier = profileRow?.depth_tier ?? "SHALLOW";
  const buriedTotal = profileRow?.buried_scans ?? 0;
  const topPatternNote =
    buriedTotal >= 6
      ? `Unlocked ${tier === "FULL_FORENSICS" ? "Full Forensics" : "Pattern Lock"} with ${buriedTotal} graded 30D setups (${profileRow?.overall_win_rate_30d?.toFixed(0) ?? "N/A"}% 30D positive drift).`
      : `${buriedTotal} of 6 graded 30D setups logged — add ${Math.max(0, 6 - buriedTotal)} more to unlock Pattern Lock.`;

  return {
    processed: results.length,
    buried_added: buriedAdded,
    insufficient_count: insufficientCount,
    results,
    profile: {
      total_scans: profileRow?.total_scans ?? 0,
      buried_scans: buriedTotal,
      depth_tier: tier,
      overall_win_rate_30d: profileRow?.overall_win_rate_30d ?? null,
      avg_alpha_30d: profileRow?.avg_alpha_30d ?? null,
      top_pattern_note: topPatternNote,
    },
    disclaimer: SEBI_DISCLAIMER,
  };
}
