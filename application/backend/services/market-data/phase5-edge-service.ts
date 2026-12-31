/**
 * Strategic Souls — Phase 5 D1 Orchestration Service.
 * - 5.1 4-State Market Regime persistence & on-read fallback (`eod_market_regime_daily`)
 * - 5.3 6-Factor Graveyard DNA Vectors, private Ghost Twins, Regime Bias Mirror & 30d Auto-Prune
 * - 5.4 Automated Thesis Invalidation ("Accountability Engine" -> `soul_invalidation_gates`)
 * - 5.5 Silent Money Rotation Matrix & Private Portfolio 60D Correlation / Macro Stress Risk
 */
import type { EodIndicatorRow } from "../../engines/eod-indicators";
import {
  computeMarketRegimeFromIndicators,
  computeSilentMoneyRotationMatrix,
  type MarketRegimeSnapshot,
  type MarketRegimeState,
  type SilentMoneyRotationMatrix,
} from "../../engines/market-regime";
import {
  buildRegimeAwareBiasMirror,
  buildSixFactorDnaVector,
  computeSetupAlignmentScore,
  findGhostTwins,
  SOUL_SCAN_EDUCATIONAL_DISCLAIMER,
  type GhostTwinMatch,
  type HistoricalDnaRecord,
  type RegimeBiasMirrorReceipt,
  type SetupAlignmentResult,
  type SixFactorDnaVector,
} from "../../engines/graveyard-dna";
import {
  computeMacroStressScenarios,
  computeRollingCorrelationAndClusterRisk,
  type DatedClosePoint,
  type MacroStressScenarioReport,
  type PortfolioCorrelationRiskReport,
  type PortfolioHoldingWeightInput,
} from "../../engines/portfolio-risk";
import { readNifty50PackShard } from "../../../src/lib/marketData";

type D1StmtLike = {
  bind: (...args: unknown[]) => D1StmtLike;
  first: <T = Record<string, unknown>>() => Promise<T | null>;
  all: <T = Record<string, unknown>>() => Promise<{ results?: T[] }>;
  run: () => Promise<unknown>;
};

export type Phase5D1Like =
  | D1Database
  | {
      prepare: (sql: string) => D1StmtLike;
      batch?: (stmts: D1StmtLike[]) => Promise<unknown[]>;
    };

function mapIndicatorRow(r: Record<string, unknown>): EodIndicatorRow {
  const numOrNull = (v: unknown): number | null => {
    const n = Number(v);
    return v !== null && v !== undefined && Number.isFinite(n) ? n : null;
  };
  return {
    symbol: String(r.symbol ?? ""),
    tradeDate: String(r.trade_date ?? ""),
    sector: String(r.sector ?? "Equities"),
    close: numOrNull(r.close),
    prevClose: numOrNull(r.prev_close),
    changePct: numOrNull(r.change_pct),
    volume: numOrNull(r.volume),
    ohlcComplete: Number(r.ohlc_complete ?? 0) === 1 ? 1 : 0,
    ema20: numOrNull(r.ema20),
    ema50: numOrNull(r.ema50),
    ema200: numOrNull(r.ema200),
    rsi14: numOrNull(r.rsi14),
    atr14: numOrNull(r.atr14),
    atrPct: numOrNull(r.atr_pct),
    volRatio20d: numOrNull(r.vol_ratio_20d),
    dist52wHighPct: numOrNull(r.dist_52w_high_pct),
    rs5dVsNifty: numOrNull(r.rs_5d_vs_nifty),
    rs20dVsNifty: numOrNull(r.rs_20d_vs_nifty),
    updatedAt: String(r.updated_at ?? ""),
  };
}

export async function loadLatestEodIndicatorsFromD1(
  db: Phase5D1Like | null,
): Promise<{
  latestDate: string | null;
  latestRows: EodIndicatorRow[];
  priorRows: EodIndicatorRow[];
}> {
  if (!db) return { latestDate: null, latestRows: [], priorRows: [] };
  try {
    const datesRes = await db
      .prepare(
        "SELECT DISTINCT trade_date FROM eod_indicators ORDER BY trade_date DESC LIMIT 6",
      )
      .bind()
      .all<{ trade_date: string }>();
    const dates = (datesRes.results ?? [])
      .map((d) => String(d.trade_date ?? ""))
      .filter(Boolean);
    if (dates.length === 0) {
      return { latestDate: null, latestRows: [], priorRows: [] };
    }
    const latestDate = dates[0];
    const latestRes = await db
      .prepare(
        `SELECT symbol, trade_date, sector, close, prev_close, change_pct, volume,
                ohlc_complete, ema20, ema50, ema200, rsi14,
                atr14, atr_pct, vol_ratio_20d, dist_52w_high_pct, rs_5d_vs_nifty,
                rs_20d_vs_nifty, updated_at
         FROM eod_indicators
         WHERE trade_date = ?
         ORDER BY symbol ASC`,
      )
      .bind(latestDate)
      .all<Record<string, unknown>>();
    const latestRows = (latestRes.results ?? []).map(mapIndicatorRow);

    // True 5-session lookback: require at least 6 distinct trading dates (t and t-5).
    let priorRows: EodIndicatorRow[] = [];
    if (dates.length >= 6) {
      const priorRes = await db
        .prepare(
          `SELECT symbol, trade_date, sector, close, prev_close, change_pct, volume,
                  ohlc_complete, ema20, ema50, ema200, rsi14,
                  atr14, atr_pct, vol_ratio_20d, dist_52w_high_pct, rs_5d_vs_nifty,
                  rs_20d_vs_nifty, updated_at
           FROM eod_indicators
           WHERE trade_date = ?`,
        )
        .bind(dates[5])
        .all<Record<string, unknown>>();
      priorRows = (priorRes.results ?? []).map(mapIndicatorRow);
    }

    return { latestDate, latestRows, priorRows };
  } catch {
    return { latestDate: null, latestRows: [], priorRows: [] };
  }
}

export async function computeAndPersistMarketRegime(
  db: Phase5D1Like,
  nowIso = new Date().toISOString(),
): Promise<MarketRegimeSnapshot> {
  const { latestRows, priorRows } = await loadLatestEodIndicatorsFromD1(db);
  const snapshot = computeMarketRegimeFromIndicators(latestRows, priorRows);
  if (snapshot.status === "READY" && snapshot.tradeDate && snapshot.regimeState) {
    try {
      await db
        .prepare(
          `INSERT INTO eod_market_regime_daily (
             trade_date, regime_state, pct_above_ema20, pct_above_ema50,
             median_atr_pct, atr_expansion_ratio, breadth_thrust_5d,
             universe_count, summary_text, computed_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(trade_date) DO UPDATE SET
             regime_state = excluded.regime_state,
             pct_above_ema20 = excluded.pct_above_ema20,
             pct_above_ema50 = excluded.pct_above_ema50,
             median_atr_pct = excluded.median_atr_pct,
             atr_expansion_ratio = excluded.atr_expansion_ratio,
             breadth_thrust_5d = excluded.breadth_thrust_5d,
             universe_count = excluded.universe_count,
             summary_text = excluded.summary_text,
             computed_at = excluded.computed_at`,
        )
        .bind(
          snapshot.tradeDate,
          snapshot.regimeState,
          snapshot.pctAboveEma20,
          snapshot.pctAboveEma50,
          snapshot.medianAtrPct,
          snapshot.atrExpansionRatio,
          snapshot.breadthThrust5d,
          snapshot.universeCount,
          snapshot.summaryText,
          nowIso,
        )
        .run();
    } catch {
      // Safe fallback if migration 0030 not yet applied in legacy test fixture
    }
  }
  return snapshot;
}

export async function getActiveMarketRegimeFromD1(
  db: Phase5D1Like | null,
): Promise<MarketRegimeSnapshot> {
  if (!db) {
    return computeMarketRegimeFromIndicators([]);
  }
  try {
    const row = await db
      .prepare(
        `SELECT trade_date, regime_state, pct_above_ema20, pct_above_ema50,
                median_atr_pct, atr_expansion_ratio, breadth_thrust_5d,
                universe_count, summary_text
         FROM eod_market_regime_daily
         ORDER BY trade_date DESC
         LIMIT 1`,
      )
      .bind()
      .first<Record<string, unknown>>();
    if (row && typeof row.regime_state === "string") {
      const state = row.regime_state as MarketRegimeState;
      const numOrNull = (v: unknown): number | null => {
        const n = Number(v);
        return v !== null && v !== undefined && Number.isFinite(n) ? n : null;
      };
      return {
        status: "READY",
        tradeDate: String(row.trade_date ?? ""),
        regimeState: state,
        badgeLabel: `Regime · ${state}`,
        pctAboveEma20: numOrNull(row.pct_above_ema20),
        pctAboveEma50: numOrNull(row.pct_above_ema50),
        medianAtrPct: numOrNull(row.median_atr_pct),
        atrExpansionRatio: numOrNull(row.atr_expansion_ratio),
        breadthThrust5d: numOrNull(row.breadth_thrust_5d),
        universeCount: Number(row.universe_count ?? 0),
        summaryText: String(row.summary_text ?? ""),
      };
    }
  } catch {
    // Fall through to on-read derivation from eod_indicators
  }
  const { latestRows, priorRows } = await loadLatestEodIndicatorsFromD1(db);
  return computeMarketRegimeFromIndicators(latestRows, priorRows);
}

export async function getSilentMoneyRotationFromD1(
  db: Phase5D1Like | null,
): Promise<SilentMoneyRotationMatrix> {
  const { latestRows } = await loadLatestEodIndicatorsFromD1(db);
  return computeSilentMoneyRotationMatrix(latestRows);
}

export async function recordGraveyardDnaVector(
  db: Phase5D1Like,
  input: {
    scanId: string;
    userId: string;
    symbol: string;
    sector: string;
    scanDate: string;
    regimeState: MarketRegimeState | string;
    vector: SixFactorDnaVector;
    alignmentScore: number | null;
    ret5d?: number | null;
    ret10d?: number | null;
    ret20d?: number | null;
    isPinned?: boolean;
    createdAt?: string;
  },
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO graveyard_dna_vectors (
           scan_id, user_id, symbol, sector, scan_date, regime_state,
           ema_slope, rsi_zscore, relative_volume, atr_pct, dist_52w_high_pct,
           sector_rs, alignment_score, ret_5d, ret_10d, ret_20d, is_pinned,
           archived_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
         ON CONFLICT(scan_id) DO UPDATE SET
           regime_state = excluded.regime_state,
           alignment_score = excluded.alignment_score,
           ret_5d = COALESCE(excluded.ret_5d, graveyard_dna_vectors.ret_5d),
           ret_10d = COALESCE(excluded.ret_10d, graveyard_dna_vectors.ret_10d),
           ret_20d = COALESCE(excluded.ret_20d, graveyard_dna_vectors.ret_20d)`,
      )
      .bind(
        input.scanId,
        input.userId,
        input.symbol,
        input.sector,
        input.scanDate,
        input.regimeState,
        input.vector.emaSlope,
        input.vector.rsiZScore,
        input.vector.relativeVolume,
        input.vector.atrPct,
        input.vector.dist52wHighPct,
        input.vector.sectorRs,
        input.alignmentScore,
        input.ret5d ?? null,
        input.ret10d ?? null,
        input.ret20d ?? null,
        input.isPinned ? 1 : 0,
        input.createdAt ?? new Date().toISOString(),
      )
      .run();
  } catch {
    // Graceful no-op on pre-0030 fixtures
  }
}

export async function getUserGraveyardForensics(
  db: Phase5D1Like,
  userId: string,
  options: {
    queryIndicator?: EodIndicatorRow | null;
    excludeScanId?: string;
    currentRegime?: MarketRegimeState | null;
  } = {},
): Promise<{
  regime: MarketRegimeState | null;
  ghostTwins: GhostTwinMatch[];
  alignment: SetupAlignmentResult | null;
  biasMirror: RegimeBiasMirrorReceipt;
  disclaimer: string;
}> {
  const regime =
    options.currentRegime !== undefined
      ? options.currentRegime
      : (await getActiveMarketRegimeFromD1(db)).regimeState;

  let history: HistoricalDnaRecord[] = [];
  try {
    // STRICT USER ISOLATION: query ONLY user_id = ?
    const res = await db
      .prepare(
        `SELECT scan_id, symbol, sector, scan_date, regime_state,
                ema_slope, rsi_zscore, relative_volume, atr_pct,
                dist_52w_high_pct, sector_rs, ret_5d, ret_10d, ret_20d, is_pinned
         FROM graveyard_dna_vectors
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 250`,
      )
      .bind(userId)
      .all<Record<string, unknown>>();
    const numOrNull = (v: unknown): number | null => {
      const n = Number(v);
      return v !== null && v !== undefined && Number.isFinite(n) ? n : null;
    };
    history = (res.results ?? []).map((r) => ({
      scanId: String(r.scan_id),
      symbol: String(r.symbol),
      sector: String(r.sector ?? "Equities"),
      scanDate: String(r.scan_date ?? ""),
      regimeState: String(r.regime_state ?? "CHOP"),
      vector: {
        emaSlope: numOrNull(r.ema_slope),
        rsiZScore: numOrNull(r.rsi_zscore),
        relativeVolume: numOrNull(r.relative_volume),
        atrPct: numOrNull(r.atr_pct),
        dist52wHighPct: numOrNull(r.dist_52w_high_pct),
        sectorRs: numOrNull(r.sector_rs),
      },
      ret5d: numOrNull(r.ret_5d),
      ret10d: numOrNull(r.ret_10d),
      ret20d: numOrNull(r.ret_20d),
      isPinned: Number(r.is_pinned ?? 0) === 1,
    }));
  } catch {
    history = [];
  }

  let ghostTwins: GhostTwinMatch[] = [];
  let alignment: SetupAlignmentResult | null = null;
  if (options.queryIndicator) {
    const vec = buildSixFactorDnaVector(options.queryIndicator);
    ghostTwins = findGhostTwins(vec, history, {
      excludeScanId: options.excludeScanId,
      currentRegime: regime,
      limit: 3,
    });
    alignment = computeSetupAlignmentScore(vec, regime);
  }

  const biasMirror = buildRegimeAwareBiasMirror(regime, history);
  return {
    regime,
    ghostTwins,
    alignment,
    biasMirror,
    disclaimer: SOUL_SCAN_EDUCATIONAL_DISCLAIMER,
  };
}

/**
 * 5.3 Auto-Prune Retention Guardrail (nightly EOD Cron):
 * Archives unpinned raw scan runs older than 30 days while preserving
 * pinned setups (`is_pinned = 1`) and compact 6-factor DNA vectors.
 */
export async function autoPruneOldUnpinnedGraveyardScans(
  db: Phase5D1Like,
  nowMs = Date.now(),
): Promise<{
  archivedVectors: number;
  eligibleUnpinnedRawScans: number;
  cutoffIso: string;
}> {
  const cutoffIso = new Date(nowMs - 30 * 86_400_000).toISOString();
  const nowIso = new Date(nowMs).toISOString();
  let archivedVectors = 0;
  let eligibleUnpinnedRawScans = 0;
  try {
    const vecCount = await db
      .prepare(
        `SELECT count(*) AS n FROM graveyard_dna_vectors
         WHERE is_pinned = 0 AND archived_at IS NULL AND created_at < ?`,
      )
      .bind(cutoffIso)
      .first<{ n: number }>();
    archivedVectors = Number(vecCount?.n ?? 0);
    if (archivedVectors > 0) {
      await db
        .prepare(
          `UPDATE graveyard_dna_vectors
           SET archived_at = ?
           WHERE is_pinned = 0 AND archived_at IS NULL AND created_at < ?`,
        )
        .bind(nowIso, cutoffIso)
        .run();
    }
  } catch (err) {
    console.warn({
      event: "graveyard_auto_prune_vector_error",
      error: err instanceof Error ? err.name : "UnknownError",
    });
  }

  // Immutable x1_scans audit rows are preserved; count unpinned runs older than 30d for retention telemetry
  try {
    const rawCount = await db
      .prepare(
        `SELECT count(*) AS n FROM x1_scans s
         WHERE s.created_at < ?
           AND NOT EXISTS (
             SELECT 1 FROM x51_web_souls w
             WHERE w.scan_id = s.id AND w.pinned = 1 AND w.deleted_at IS NULL
           )
           AND NOT EXISTS (
             SELECT 1 FROM graveyard_dna_vectors v
             WHERE v.scan_id = s.id AND v.is_pinned = 1
           )`,
      )
      .bind(cutoffIso)
      .first<{ n: number }>();
    eligibleUnpinnedRawScans = Number(rawCount?.n ?? 0);
  } catch {
    eligibleUnpinnedRawScans = 0;
  }

  return { archivedVectors, eligibleUnpinnedRawScans, cutoffIso };
}

export type SoulInvalidationGateKind =
  | "CLOSE_BELOW_PRICE"
  | "CLOSE_BELOW_EMA50";

export type SoulInvalidationGateRecord = {
  readonly id: string;
  readonly postId: string;
  readonly symbol: string;
  readonly gateKind: SoulInvalidationGateKind;
  readonly thresholdPrice: number | null;
  readonly status: "ACTIVE" | "INVALIDATED";
  readonly invalidatedDate: string | null;
  readonly breachClose: number | null;
  readonly breachReference: number | null;
  readonly badgeLabel: string | null;
};

export function validateInvalidationGateInput(raw: unknown): {
  symbol: string;
  gateKind: SoulInvalidationGateKind;
  thresholdPrice: number | null;
} | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const kindRaw = String(obj.gateKind ?? obj.kind ?? "").trim().toUpperCase();
  if (kindRaw !== "CLOSE_BELOW_PRICE" && kindRaw !== "CLOSE_BELOW_EMA50") {
    throw new Error(
      "Choose Close < Price or Close < EMA50 for the Thesis Invalidation Gate.",
    );
  }
  const symRaw = String(obj.symbol ?? "").trim().toUpperCase();
  if (!symRaw || !/^[A-Z0-9:._&-]{2,32}$/.test(symRaw)) {
    throw new Error("Select a valid NSE symbol for the Invalidation Gate.");
  }
  const symbol = symRaw.includes(":") ? symRaw : `NSE:${symRaw}`;
  if (kindRaw === "CLOSE_BELOW_PRICE") {
    const price = Number(obj.thresholdPrice ?? obj.price);
    if (!Number.isFinite(price) || price <= 0 || price > 1e8) {
      throw new Error("Invalidation price must be a positive number.");
    }
    return {
      symbol,
      gateKind: "CLOSE_BELOW_PRICE",
      thresholdPrice: Math.round(price * 100) / 100,
    };
  }
  return {
    symbol,
    gateKind: "CLOSE_BELOW_EMA50",
    thresholdPrice: null,
  };
}

export async function saveSoulInvalidationGate(
  db: Phase5D1Like,
  input: {
    postId: string;
    authorSubject: string;
    symbol: string;
    gateKind: SoulInvalidationGateKind;
    thresholdPrice: number | null;
    nowIso?: string;
  },
): Promise<SoulInvalidationGateRecord> {
  const id = `gate_${crypto.randomUUID().replaceAll("-", "").slice(0, 18)}`;
  const nowIso = input.nowIso ?? new Date().toISOString();
  const existing = await db
    .prepare(
      `SELECT id, post_id, symbol, gate_kind, threshold_price, status,
              invalidated_date, breach_close, breach_reference
       FROM soul_invalidation_gates
       WHERE post_id = ?
       LIMIT 1`,
    )
    .bind(input.postId)
    .first<Record<string, unknown>>()
    .catch(() => null);
  if (existing && String(existing.status) === "INVALIDATED") {
    const invDate = existing.invalidated_date
      ? String(existing.invalidated_date)
      : null;
    return {
      id: String(existing.id),
      postId: String(existing.post_id),
      symbol: String(existing.symbol),
      gateKind:
        String(existing.gate_kind) === "CLOSE_BELOW_EMA50"
          ? "CLOSE_BELOW_EMA50"
          : "CLOSE_BELOW_PRICE",
      thresholdPrice:
        existing.threshold_price !== null && existing.threshold_price !== undefined
          ? Number(existing.threshold_price)
          : null,
      status: "INVALIDATED",
      invalidatedDate: invDate,
      breachClose:
        existing.breach_close !== null && existing.breach_close !== undefined
          ? Number(existing.breach_close)
          : null,
      breachReference:
        existing.breach_reference !== null && existing.breach_reference !== undefined
          ? Number(existing.breach_reference)
          : null,
      badgeLabel: invDate ? `INVALIDATED · ${invDate}` : null,
    };
  }
  await db
    .prepare(
      `INSERT INTO soul_invalidation_gates (
         id, post_id, author_subject, symbol, gate_kind, threshold_price,
         status, invalidated_date, breach_close, breach_reference,
         graveyard_scan_id, created_at, evaluated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', NULL, NULL, NULL, NULL, ?, NULL)
       ON CONFLICT(post_id) DO UPDATE SET
         symbol = CASE WHEN soul_invalidation_gates.status = 'INVALIDATED' THEN soul_invalidation_gates.symbol ELSE excluded.symbol END,
         gate_kind = CASE WHEN soul_invalidation_gates.status = 'INVALIDATED' THEN soul_invalidation_gates.gate_kind ELSE excluded.gate_kind END,
         threshold_price = CASE WHEN soul_invalidation_gates.status = 'INVALIDATED' THEN soul_invalidation_gates.threshold_price ELSE excluded.threshold_price END`,
    )
    .bind(
      id,
      input.postId,
      input.authorSubject,
      input.symbol,
      input.gateKind,
      input.thresholdPrice,
      nowIso,
    )
    .run();
  return {
    id,
    postId: input.postId,
    symbol: input.symbol,
    gateKind: input.gateKind,
    thresholdPrice: input.thresholdPrice,
    status: "ACTIVE",
    invalidatedDate: null,
    breachClose: null,
    breachReference: null,
    badgeLabel: null,
  };
}

export async function loadInvalidationGatesByPostIds(
  db: Phase5D1Like | null,
  postIds: readonly string[],
): Promise<Map<string, SoulInvalidationGateRecord>> {
  const map = new Map<string, SoulInvalidationGateRecord>();
  const unique = Array.from(new Set(postIds.filter(Boolean)));
  if (!db || unique.length === 0) return map;
  try {
    const chunkSize = 80;
    for (let i = 0; i < unique.length; i += chunkSize) {
      const chunk = unique.slice(i, i + chunkSize);
      const ph = chunk.map(() => "?").join(",");
      const res = await db
        .prepare(
          `SELECT id, post_id, symbol, gate_kind, threshold_price, status,
                  invalidated_date, breach_close, breach_reference
           FROM soul_invalidation_gates
           WHERE post_id IN (${ph})`,
        )
        .bind(...chunk)
        .all<Record<string, unknown>>();
      for (const r of res.results ?? []) {
        const status =
          String(r.status) === "INVALIDATED" ? "INVALIDATED" : "ACTIVE";
        const invDate = r.invalidated_date ? String(r.invalidated_date) : null;
        map.set(String(r.post_id), {
          id: String(r.id),
          postId: String(r.post_id),
          symbol: String(r.symbol),
          gateKind:
            String(r.gate_kind) === "CLOSE_BELOW_EMA50"
              ? "CLOSE_BELOW_EMA50"
              : "CLOSE_BELOW_PRICE",
          thresholdPrice:
            r.threshold_price !== null && r.threshold_price !== undefined
              ? Number(r.threshold_price)
              : null,
          status,
          invalidatedDate: invDate,
          breachClose:
            r.breach_close !== null && r.breach_close !== undefined
              ? Number(r.breach_close)
              : null,
          breachReference:
            r.breach_reference !== null && r.breach_reference !== undefined
              ? Number(r.breach_reference)
              : null,
          badgeLabel:
            status === "INVALIDATED" && invDate
              ? `INVALIDATED · ${invDate}`
              : null,
        });
      }
    }
  } catch {
    // Pre-0030 fixture fallback
  }
  return map;
}

/**
 * 5.4 Automated Thesis Invalidation ("Accountability Engine" — nightly EOD Cron).
 * Evaluates all ACTIVE `soul_invalidation_gates` against latest D1 `eod_indicators`.
 * Breached Souls are flipped to `INVALIDATED · <YYYY-MM-DD>` and logged to the
 * author's private Graveyard (`graveyard_dna_vectors`) — NEVER silently deleted!
 */
export async function evaluateActiveSoulInvalidationGates(
  db: Phase5D1Like,
  nowIso = new Date().toISOString(),
): Promise<{ evaluated: number; invalidated: number }> {
  let evaluated = 0;
  let invalidated = 0;
  try {
    const { latestRows } = await loadLatestEodIndicatorsFromD1(db);
    if (latestRows.length === 0) return { evaluated: 0, invalidated: 0 };
    const indBySymbol = new Map<string, EodIndicatorRow>(
      latestRows.map((r) => [r.symbol.toUpperCase(), r]),
    );
    const activeRegime = (await getActiveMarketRegimeFromD1(db)).regimeState ?? "CHOP";

    const gatesRes = await db
      .prepare(
        `SELECT id, post_id, author_subject, symbol, gate_kind, threshold_price
         FROM soul_invalidation_gates
         WHERE status = 'ACTIVE'
         LIMIT 500`,
      )
      .bind()
      .all<{
        id: string;
        post_id: string;
        author_subject: string;
        symbol: string;
        gate_kind: SoulInvalidationGateKind;
        threshold_price: number | null;
      }>();

    for (const gate of gatesRes.results ?? []) {
      const ind = indBySymbol.get(gate.symbol.toUpperCase());
      if (
        !ind ||
        ind.close === null ||
        !Number.isFinite(ind.close) ||
        ind.close <= 0
      ) {
        continue;
      }
      evaluated += 1;

      const refVal =
        gate.gate_kind === "CLOSE_BELOW_EMA50"
          ? ind.ema50
          : gate.threshold_price;
      if (refVal === null || !Number.isFinite(refVal) || refVal <= 0) continue;

      if (ind.close < refVal) {
        const graveId = `inv_${gate.id}`;
        await db
          .prepare(
            `UPDATE soul_invalidation_gates
             SET status = 'INVALIDATED',
                 invalidated_date = ?,
                 breach_close = ?,
                 breach_reference = ?,
                 graveyard_scan_id = ?,
                 evaluated_at = ?
             WHERE id = ? AND status = 'ACTIVE'`,
          )
          .bind(
            ind.tradeDate,
            ind.close,
            refVal,
            graveId,
            nowIso,
            gate.id,
          )
          .run();

        // Log forensic record into author's private Graveyard (never deletes the Soul!)
        const vec = buildSixFactorDnaVector(ind);
        const align = computeSetupAlignmentScore(vec, activeRegime);
        try {
          await recordGraveyardDnaVector(db, {
            scanId: graveId,
            userId: gate.author_subject,
            symbol: ind.symbol,
            sector: ind.sector,
            scanDate: ind.tradeDate,
            regimeState: activeRegime,
            vector: vec,
            alignmentScore: align.score,
            isPinned: true,
            createdAt: nowIso,
          });
        } catch (err) {
          console.warn({
            event: "invalidation_graveyard_log_error",
            gateId: gate.id,
            error: err instanceof Error ? err.name : "UnknownError",
          });
        }
        invalidated += 1;
      } else {
        await db
          .prepare(
            `UPDATE soul_invalidation_gates SET evaluated_at = ? WHERE id = ?`,
          )
          .bind(nowIso, gate.id)
          .run();
      }
    }
  } catch {
    return { evaluated, invalidated };
  }
  return { evaluated, invalidated };
}

/**
 * 5.5 Private Portfolio Risk Engine — loads 60D D1 EOD closes strictly from D1 cache/pack
 * (zero live IndianAPI calls!) and computes pairwise correlation + Effective Independent Bets
 * + 4 educational Macro Stress Sliders.
 */
export async function getPrivatePortfolioRiskReport(
  db: Phase5D1Like,
  holdings: readonly PortfolioHoldingWeightInput[],
): Promise<{
  correlationRisk: PortfolioCorrelationRiskReport;
  stressScenarios: MacroStressScenarioReport[];
}> {
  const closeSeriesBySymbol = new Map<string, DatedClosePoint[]>();
  const uniqueSymbols = Array.from(
    new Set(
      holdings
        .map((h) => h.symbol.trim().toUpperCase())
        .filter((s) => s.length > 0),
    ),
  ).slice(0, 20);

  if (uniqueSymbols.length >= 2) {
    // 1. Read D1 market_data_cache history rows (zero live upstream API calls)
    try {
      const keys = uniqueSymbols.map((s) => `indianapi:history:${s}:1d`);
      const ph = keys.map(() => "?").join(",");
      const rows = await db
        .prepare(
          `SELECT symbol, payload FROM market_data_cache WHERE cache_key IN (${ph})`,
        )
        .bind(...keys)
        .all<{ symbol: string; payload: string }>();
      for (const r of rows.results ?? []) {
        try {
          const parsed = JSON.parse(r.payload) as {
            bars?: { date?: string; close?: number }[];
          };
          if (Array.isArray(parsed.bars) && parsed.bars.length > 0) {
            closeSeriesBySymbol.set(
              r.symbol.toUpperCase(),
              parsed.bars
                .filter(
                  (b) =>
                    typeof b.date === "string" &&
                    typeof b.close === "number" &&
                    Number.isFinite(b.close) &&
                    b.close > 0,
                )
                .map((b) => ({
                  date: String(b.date).slice(0, 10),
                  close: Number(b.close),
                })),
            );
          }
        } catch {
          // ignore malformed entry
        }
      }
    } catch {
      // fall through to packed Nifty 50 shard
    }

    // 2. Fill any remaining Nifty 50 holdings from single-row packed shards
    if (closeSeriesBySymbol.size < uniqueSymbols.length) {
      const shards = await Promise.all([
        readNifty50PackShard("full", 0).catch(() => null),
        readNifty50PackShard("full", 1).catch(() => null),
        readNifty50PackShard("short", 0).catch(() => null),
      ]);
      for (const shard of shards) {
        if (!shard?.stocks) continue;
        for (const sym of uniqueSymbols) {
          if (closeSeriesBySymbol.has(sym)) continue;
          const tuples = shard.stocks[sym];
          if (Array.isArray(tuples) && tuples.length > 0) {
            closeSeriesBySymbol.set(
              sym,
              tuples.map(([date, close]) => ({
                date: String(date).slice(0, 10),
                close: Number(close),
              })),
            );
          }
        }
      }
    }
  }

  const correlationRisk = computeRollingCorrelationAndClusterRisk(
    holdings,
    closeSeriesBySymbol,
    60,
  );
  const stressScenarios = computeMacroStressScenarios(holdings);
  return { correlationRisk, stressScenarios };
}
