/**
 * Strategic Souls — Post-EOD Indicator Precomputation & Completeness Validator.
 * Runs ONCE per trading day inside the scheduled EOD Cron after IndianAPI D1 writes.
 * Data honesty contract:
 * - Validates all 50 canonical Nifty 50 constituents for positive close, date alignment,
 *   and positive volume without fabricating missing bars or fake OHLC values.
 * - Persists precomputed metrics into `eod_indicators` via D1 `batch()`.
 * - Logs completeness & exact gaps into `sync_health` so Pulse and `/api/health` report
 *   verified counts honestly.
 */
import {
  computeEodIndicatorsForSymbol,
  computeEqualWeightBenchmarkSeries,
  type EodBarInput,
  type EodIndicatorRow,
} from "../../engines/eod-indicators";
import {
  NIFTY_50_BY_ID,
  NIFTY_50_IDS,
  NIFTY_50_UNIVERSE,
} from "../../../src/lib/nifty50-universe";
import {
  readNifty50PackShard,
  type MarketHistoryResult,
} from "../../../src/lib/marketData";

export interface SyncHealthGap {
  symbol: string;
  reason:
    | "MISSING_CACHE"
    | "EMPTY_SERIES"
    | "STALE_DATE"
    | "INVALID_CLOSE"
    | "MISSING_VOLUME";
  latestDate: string | null;
}

export interface SyncHealthSnapshot {
  id: string;
  syncType: string;
  tradeDate: string;
  expectedCount: number;
  verifiedCount: number;
  closeValidCount: number;
  volumeValidCount: number;
  ohlcCompleteCount: number;
  indicatorCount: number;
  status: "VERIFIED" | "PARTIAL" | "DEGRADED";
  gaps: SyncHealthGap[];
  checkedAt: string;
}

type MockD1StmtLike = {
  bind: (...args: unknown[]) => MockD1StmtLike;
  first: <T = Record<string, unknown>>() => Promise<T | null>;
  all: <T = Record<string, unknown>>() => Promise<{ results?: T[] }>;
  run: () => Promise<unknown>;
};

export type EodD1Like =
  | D1Database
  | {
      prepare: (sql: string) => MockD1StmtLike;
      batch: (stmts: MockD1StmtLike[]) => Promise<unknown[]>;
    };

async function loadNifty50BarsFromD1(
  db: EodD1Like,
): Promise<Map<string, EodBarInput[]>> {
  const map = new Map<string, EodBarInput[]>();
  try {
    const keys = NIFTY_50_IDS.map((id) => `indianapi:history:${id}:1d`);
    const placeholders = keys.map(() => "?").join(",");
    const res = await db
      .prepare(
        `SELECT symbol, payload FROM market_data_cache WHERE cache_key IN (${placeholders})`,
      )
      .bind(...keys)
      .all<{ symbol: string; payload: string }>();
    for (const row of res.results ?? []) {
      if (!NIFTY_50_BY_ID.has(row.symbol)) continue;
      try {
        const parsed = JSON.parse(row.payload) as Partial<MarketHistoryResult>;
        if (
          parsed?.lineage?.provider === "indianapi" &&
          Array.isArray(parsed.bars) &&
          parsed.bars.length > 0
        ) {
          map.set(
            row.symbol,
            parsed.bars.map((b) => ({
              date: String(b.date ?? "").slice(0, 10),
              open: b.open ?? null,
              high: b.high ?? null,
              low: b.low ?? null,
              close: Number(b.close),
              volume: b.volume ?? null,
            })),
          );
        }
      } catch {
        // Ignore malformed cache payload; validator will record gap honestly.
      }
    }
  } catch {
    // Fall back to packed shard below.
  }
  if (map.size < NIFTY_50_IDS.length) {
    const fullShard = await readNifty50PackShard("full", 0).catch(() => null);
    if (fullShard?.stocks) {
      for (const [id, tuples] of Object.entries(fullShard.stocks)) {
        if (map.has(id) || !NIFTY_50_BY_ID.has(id) || !Array.isArray(tuples)) {
          continue;
        }
        map.set(
          id,
          tuples.map(([date, close, volume]) => ({
            date: String(date ?? "").slice(0, 10),
            open: null,
            high: null,
            low: null,
            close: Number(close),
            volume: volume ?? null,
          })),
        );
      }
    }
  }
  return map;
}

export async function runPostEodIndicatorsAndValidation(
  db: EodD1Like,
  options: {
    nowMs?: number;
    barsBySymbol?: ReadonlyMap<string, readonly EodBarInput[]>;
  } = {},
): Promise<{
  indicators: EodIndicatorRow[];
  health: SyncHealthSnapshot;
}> {
  const nowMs = options.nowMs ?? Date.now();
  const checkedAt = new Date(nowMs).toISOString();
  const barsBySymbol =
    options.barsBySymbol ?? (await loadNifty50BarsFromD1(db));
  let latestTradeDate = "";
  for (const bars of barsBySymbol.values()) {
    const last = bars[bars.length - 1];
    const d = last?.date?.slice(0, 10) ?? "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d > latestTradeDate) {
      latestTradeDate = d;
    }
  }
  const tradeDate = latestTradeDate || checkedAt.slice(0, 10);
  const benchmarkByDate = computeEqualWeightBenchmarkSeries(barsBySymbol);
  const indicators: EodIndicatorRow[] = [];
  const gaps: SyncHealthGap[] = [];
  let verifiedCount = 0;
  let closeValidCount = 0;
  let volumeValidCount = 0;
  let ohlcCompleteCount = 0;
  for (const entry of NIFTY_50_UNIVERSE) {
    const bars = barsBySymbol.get(entry.id);
    if (!bars) {
      gaps.push({
        symbol: entry.id,
        reason: "MISSING_CACHE",
        latestDate: null,
      });
      continue;
    }
    if (bars.length === 0) {
      gaps.push({
        symbol: entry.id,
        reason: "EMPTY_SERIES",
        latestDate: null,
      });
      continue;
    }
    const row = computeEodIndicatorsForSymbol({
      symbol: entry.id,
      sector: entry.sector,
      bars,
      benchmarkByDate,
      updatedAt: checkedAt,
    });
    if (!row || row.close === null || row.close <= 0) {
      gaps.push({
        symbol: entry.id,
        reason: "INVALID_CLOSE",
        latestDate: bars[bars.length - 1]?.date?.slice(0, 10) ?? null,
      });
      continue;
    }
    indicators.push(row);
    closeValidCount++;
    if (row.ohlcComplete === 1) ohlcCompleteCount++;
    const hasPositiveVolume =
      typeof row.volume === "number" && Number.isFinite(row.volume) && row.volume > 0;
    if (hasPositiveVolume) volumeValidCount++;
    const onLatestDate = !latestTradeDate || row.tradeDate === latestTradeDate;
    if (!onLatestDate) {
      gaps.push({
        symbol: entry.id,
        reason: "STALE_DATE",
        latestDate: row.tradeDate,
      });
    } else if (!hasPositiveVolume) {
      gaps.push({
        symbol: entry.id,
        reason: "MISSING_VOLUME",
        latestDate: row.tradeDate,
      });
    } else {
      verifiedCount++;
    }
  }
  const expectedCount = NIFTY_50_UNIVERSE.length;
  const status: SyncHealthSnapshot["status"] =
    verifiedCount === expectedCount
      ? "VERIFIED"
      : verifiedCount > 0
        ? "PARTIAL"
        : "DEGRADED";
  const health: SyncHealthSnapshot = {
    id: `nifty50-eod:${tradeDate}:${nowMs}`,
    syncType: "NIFTY50_EOD",
    tradeDate,
    expectedCount,
    verifiedCount,
    closeValidCount,
    volumeValidCount,
    ohlcCompleteCount,
    indicatorCount: indicators.length,
    status,
    gaps,
    checkedAt,
  };
  try {
    const chunkSize = 25;
    for (let i = 0; i < indicators.length; i += chunkSize) {
      const slice = indicators.slice(i, i + chunkSize);
      const stmts = slice.map((r) =>
        db
          .prepare(
            `INSERT INTO eod_indicators (
              symbol, trade_date, sector, close, prev_close, change_pct, volume,
              ohlc_complete, ema20, ema50, ema200, rsi14, atr14, atr_pct,
              vol_ratio_20d, dist_52w_high_pct, rs_5d_vs_nifty, rs_20d_vs_nifty, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(symbol, trade_date) DO UPDATE SET
              sector = excluded.sector,
              close = excluded.close,
              prev_close = excluded.prev_close,
              change_pct = excluded.change_pct,
              volume = excluded.volume,
              ohlc_complete = excluded.ohlc_complete,
              ema20 = excluded.ema20,
              ema50 = excluded.ema50,
              ema200 = excluded.ema200,
              rsi14 = excluded.rsi14,
              atr14 = excluded.atr14,
              atr_pct = excluded.atr_pct,
              vol_ratio_20d = excluded.vol_ratio_20d,
              dist_52w_high_pct = excluded.dist_52w_high_pct,
              rs_5d_vs_nifty = excluded.rs_5d_vs_nifty,
              rs_20d_vs_nifty = excluded.rs_20d_vs_nifty,
              updated_at = excluded.updated_at`,
          )
          .bind(
            r.symbol,
            r.tradeDate,
            r.sector,
            r.close,
            r.prevClose,
            r.changePct,
            r.volume,
            r.ohlcComplete,
            r.ema20,
            r.ema50,
            r.ema200,
            r.rsi14,
            r.atr14,
            r.atrPct,
            r.volRatio20d,
            r.dist52wHighPct,
            r.rs5dVsNifty,
            r.rs20dVsNifty,
            r.updatedAt,
          ),
      );
      if (stmts.length > 0) {
        await (db.batch as (items: unknown[]) => Promise<unknown[]>)(stmts);
      }
    }
    await db
      .prepare(
        `INSERT INTO sync_health (
          id, sync_type, trade_date, expected_count, verified_count,
          close_valid_count, volume_valid_count, ohlc_complete_count,
          indicator_count, status, gaps_json, checked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        health.id,
        health.syncType,
        health.tradeDate,
        health.expectedCount,
        health.verifiedCount,
        health.closeValidCount,
        health.volumeValidCount,
        health.ohlcCompleteCount,
        health.indicatorCount,
        health.status,
        JSON.stringify(health.gaps),
        health.checkedAt,
      )
      .run();
  } catch {
    // Graceful degradation if 0028 migration has not been applied in an isolated test DB.
  }
  return { indicators, health };
}

export async function getLatestSyncHealth(
  db: EodD1Like,
  syncType = "NIFTY50_EOD",
): Promise<SyncHealthSnapshot | null> {
  try {
    const row = await db
      .prepare(
        `SELECT id, sync_type, trade_date, expected_count, verified_count,
                close_valid_count, volume_valid_count, ohlc_complete_count,
                indicator_count, status, gaps_json, checked_at
         FROM sync_health
         WHERE sync_type = ?
         ORDER BY checked_at DESC
         LIMIT 1`,
      )
      .bind(syncType)
      .first<{
        id: string;
        sync_type: string;
        trade_date: string;
        expected_count: number;
        verified_count: number;
        close_valid_count: number;
        volume_valid_count: number;
        ohlc_complete_count: number;
        indicator_count: number;
        status: "VERIFIED" | "PARTIAL" | "DEGRADED";
        gaps_json: string;
        checked_at: string;
      }>();
    if (!row) return null;
    let gaps: SyncHealthGap[] = [];
    try {
      const parsed = JSON.parse(row.gaps_json);
      if (Array.isArray(parsed)) gaps = parsed as SyncHealthGap[];
    } catch {
      gaps = [];
    }
    return {
      id: row.id,
      syncType: row.sync_type,
      tradeDate: row.trade_date,
      expectedCount: Number(row.expected_count ?? 50),
      verifiedCount: Number(row.verified_count ?? 0),
      closeValidCount: Number(row.close_valid_count ?? 0),
      volumeValidCount: Number(row.volume_valid_count ?? 0),
      ohlcCompleteCount: Number(row.ohlc_complete_count ?? 0),
      indicatorCount: Number(row.indicator_count ?? 0),
      status: row.status,
      gaps,
      checkedAt: row.checked_at,
    };
  } catch {
    return null;
  }
}

export async function getLatestEodIndicators(
  db: EodD1Like,
): Promise<{ tradeDate: string | null; rows: EodIndicatorRow[] }> {
  try {
    const latest = await db
      .prepare("SELECT MAX(trade_date) AS trade_date FROM eod_indicators")
      .first<{ trade_date: string | null }>();
    const tradeDate = latest?.trade_date ?? null;
    if (!tradeDate) return { tradeDate: null, rows: [] };
    const res = await db
      .prepare(
        `SELECT symbol, trade_date, sector, close, prev_close, change_pct, volume,
                ohlc_complete, ema20, ema50, ema200, rsi14, atr14, atr_pct,
                vol_ratio_20d, dist_52w_high_pct, rs_5d_vs_nifty, rs_20d_vs_nifty, updated_at
         FROM eod_indicators
         WHERE trade_date = ?
         ORDER BY symbol ASC`,
      )
      .bind(tradeDate)
      .all<Record<string, unknown>>();
    const rows: EodIndicatorRow[] = (res.results ?? []).map((r) => ({
      symbol: String(r.symbol),
      tradeDate: String(r.trade_date),
      sector: String(r.sector ?? "Unclassified"),
      close: typeof r.close === "number" ? r.close : null,
      prevClose: typeof r.prev_close === "number" ? r.prev_close : null,
      changePct: typeof r.change_pct === "number" ? r.change_pct : null,
      volume: typeof r.volume === "number" ? r.volume : null,
      ohlcComplete: Number(r.ohlc_complete) === 1 ? 1 : 0,
      ema20: typeof r.ema20 === "number" ? r.ema20 : null,
      ema50: typeof r.ema50 === "number" ? r.ema50 : null,
      ema200: typeof r.ema200 === "number" ? r.ema200 : null,
      rsi14: typeof r.rsi14 === "number" ? r.rsi14 : null,
      atr14: typeof r.atr14 === "number" ? r.atr14 : null,
      atrPct: typeof r.atr_pct === "number" ? r.atr_pct : null,
      volRatio20d: typeof r.vol_ratio_20d === "number" ? r.vol_ratio_20d : null,
      dist52wHighPct:
        typeof r.dist_52w_high_pct === "number" ? r.dist_52w_high_pct : null,
      rs5dVsNifty:
        typeof r.rs_5d_vs_nifty === "number" ? r.rs_5d_vs_nifty : null,
      rs20dVsNifty:
        typeof r.rs_20d_vs_nifty === "number" ? r.rs_20d_vs_nifty : null,
      updatedAt: String(r.updated_at ?? ""),
    }));
    return { tradeDate, rows };
  } catch {
    return { tradeDate: null, rows: [] };
  }
}
