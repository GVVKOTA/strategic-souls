/**
 * Strategic Souls — Phase 5.2 & 5.3 Deterministic Forensic Engine.
 * - Precomputed `eod_indicators` fast scan path (<20ms) + Nearest Misses (top-3 closest symbols)
 * - 6-Factor Market DNA Vector (EMA slope, RSI z-score, Rel Vol, ATR%, 52W High dist, Sector RS)
 * - Ghost Twins (pure TypeScript cosine + weighted Euclidean similarity strictly on user's private Graveyard)
 * - Top-8 Educational Setup Alignment Score (zero Buy/Sell, permanent educational framing)
 * - Regime-Aware Personal Bias Mirror (empirical receipts strictly from user's own Graveyard)
 */
import type { EodIndicatorRow } from "./eod-indicators";
import type { MarketRegimeState } from "./market-regime";

export const SOUL_SCAN_EDUCATIONAL_DISCLAIMER =
  "Educational forensic metrics from historical EOD data only · Not investment advice or trade recommendations.";

export type SixFactorDnaVector = {
  readonly emaSlope: number; // (ema20 - ema50) / ema50 * 100
  readonly rsiZScore: number; // (rsi14 - 50) / 15
  readonly relativeVolume: number; // volRatio20d (clamped [0, 5])
  readonly atrPct: number; // atrPct (clamped [0, 12])
  readonly dist52wHighPct: number; // negative % from 52W high (clamped [-60, 0])
  readonly sectorRs: number; // rs20dVsNifty (clamped [-25, 25])
};

export type HistoricalDnaRecord = {
  readonly scanId: string;
  readonly symbol: string;
  readonly sector: string;
  readonly scanDate: string;
  readonly regimeState: MarketRegimeState | string;
  readonly vector: SixFactorDnaVector;
  readonly ret5d: number | null;
  readonly ret10d: number | null;
  readonly ret20d: number | null;
  readonly isPinned?: boolean;
};

export type GhostTwinMatch = {
  readonly scanId: string;
  readonly symbol: string;
  readonly sector: string;
  readonly scanDate: string;
  readonly regimeState: string;
  readonly similarityPct: number;
  readonly cosineSimilarity: number;
  readonly euclideanDistance: number;
  readonly ret5d: number | null;
  readonly ret10d: number | null;
  readonly ret20d: number | null;
};

export type SetupAlignmentResult = {
  readonly score: number; // 0-100 transparent educational alignment
  readonly regimeState: MarketRegimeState | null;
  readonly factors: readonly {
    readonly key: string;
    readonly label: string;
    readonly valueLabel: string;
    readonly contribution: number;
  }[];
  readonly disclaimer: string;
};

export type RegimeBiasMirrorReceipt = {
  readonly status: "READY" | "INSUFFICIENT";
  readonly currentRegime: MarketRegimeState | null;
  readonly sampleSize: number;
  readonly avgRet10d: number | null;
  readonly positiveDriftPct: number | null;
  readonly receiptText: string;
};

export type NearestMissItem = {
  readonly symbol: string;
  readonly shortSymbol: string;
  readonly sector: string;
  readonly close: number;
  readonly distanceLabel: string;
  readonly distanceScore: number; // lower = closer to crossing threshold
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function buildSixFactorDnaVector(
  row: Pick<
    EodIndicatorRow,
    | "close"
    | "ema20"
    | "ema50"
    | "rsi14"
    | "volRatio20d"
    | "atrPct"
    | "dist52wHighPct"
    | "rs20dVsNifty"
  >,
): SixFactorDnaVector {
  const emaSlope =
    row.ema20 !== null &&
    row.ema50 !== null &&
    Number.isFinite(row.ema20) &&
    Number.isFinite(row.ema50) &&
    row.ema50 > 0
      ? round2(clamp(((row.ema20 - row.ema50) / row.ema50) * 100, -25, 25))
      : 0;
  const rsiZScore =
    row.rsi14 !== null && Number.isFinite(row.rsi14)
      ? round2(clamp((row.rsi14 - 50) / 15, -3.5, 3.5))
      : 0;
  const relativeVolume =
    row.volRatio20d !== null && Number.isFinite(row.volRatio20d)
      ? round2(clamp(row.volRatio20d, 0, 5))
      : 1;
  const atrPct =
    row.atrPct !== null && Number.isFinite(row.atrPct)
      ? round2(clamp(row.atrPct, 0, 12))
      : 1.8;
  const dist52wHighPct =
    row.dist52wHighPct !== null && Number.isFinite(row.dist52wHighPct)
      ? round2(clamp(row.dist52wHighPct, -60, 0))
      : -10;
  const sectorRs =
    row.rs20dVsNifty !== null && Number.isFinite(row.rs20dVsNifty)
      ? round2(clamp(row.rs20dVsNifty, -25, 25))
      : 0;

  return {
    emaSlope,
    rsiZScore,
    relativeVolume,
    atrPct,
    dist52wHighPct,
    sectorRs,
  };
}

// Standardized scales + weights for 6-factor vector similarity
const FACTOR_SCALES: readonly [keyof SixFactorDnaVector, number, number][] = [
  ["emaSlope", 8, 1.25],
  ["rsiZScore", 1.5, 1.15],
  ["relativeVolume", 1.2, 1.0],
  ["atrPct", 2.0, 0.9],
  ["dist52wHighPct", 15, 1.0],
  ["sectorRs", 8, 1.1],
];

export function computeDnaSimilarity(
  a: SixFactorDnaVector,
  b: SixFactorDnaVector,
): {
  similarityPct: number;
  cosineSimilarity: number;
  euclideanDistance: number;
} {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  let sqDist = 0;
  let weightSum = 0;

  for (const [key, scale, weight] of FACTOR_SCALES) {
    const va = (a[key] / scale) * Math.sqrt(weight);
    const vb = (b[key] / scale) * Math.sqrt(weight);
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
    const diff = (a[key] - b[key]) / scale;
    sqDist += weight * diff * diff;
    weightSum += weight;
  }

  const cosine =
    normA > 0 && normB > 0 ? clamp(dot / (Math.sqrt(normA) * Math.sqrt(normB)), -1, 1) : 0;
  const euclid = Math.sqrt(sqDist / Math.max(weightSum, 1));
  // Blend cosine ((cos+1)/2) and Gaussian-like distance exp(-euclid)
  const cosScore = (cosine + 1) / 2;
  const distScore = Math.exp(-0.85 * euclid);
  const blended = clamp((0.45 * cosScore + 0.55 * distScore) * 100, 0, 100);

  return {
    similarityPct: round2(blended),
    cosineSimilarity: round2(cosine),
    euclideanDistance: round2(euclid),
  };
}

/**
 * Pure TypeScript Ghost Twin matcher strictly scoped to the caller's private Graveyard records.
 * Returns the top-N closest historical setups with actual +5D / +10D / +20D trajectories.
 */
export function findGhostTwins(
  queryVector: SixFactorDnaVector,
  privateHistory: readonly HistoricalDnaRecord[],
  options: {
    excludeScanId?: string;
    currentRegime?: MarketRegimeState | null;
    limit?: number;
  } = {},
): GhostTwinMatch[] {
  const limit = options.limit ?? 3;
  const scored: GhostTwinMatch[] = [];

  for (const rec of privateHistory) {
    if (options.excludeScanId && rec.scanId === options.excludeScanId) continue;
    const sim = computeDnaSimilarity(queryVector, rec.vector);
    // Modest +4 bonus if recorded in the same macro regime (capped at 100)
    const regimeBonus =
      options.currentRegime && rec.regimeState === options.currentRegime ? 4 : 0;
    scored.push({
      scanId: rec.scanId,
      symbol: rec.symbol,
      sector: rec.sector,
      scanDate: rec.scanDate,
      regimeState: rec.regimeState,
      similarityPct: round2(Math.min(100, sim.similarityPct + regimeBonus)),
      cosineSimilarity: sim.cosineSimilarity,
      euclideanDistance: sim.euclideanDistance,
      ret5d: rec.ret5d,
      ret10d: rec.ret10d,
      ret20d: rec.ret20d,
    });
  }

  scored.sort(
    (a, b) =>
      b.similarityPct - a.similarityPct ||
      a.euclideanDistance - b.euclideanDistance ||
      b.scanDate.localeCompare(a.scanDate),
  );
  return scored.slice(0, limit);
}

/**
 * Transparent Top-8 Factor-Weighted Educational Setup Alignment Score (0-100).
 * Strictly educational structural alignment — never Buy/Sell or investment advice.
 */
export function computeSetupAlignmentScore(
  vector: SixFactorDnaVector,
  regimeState: MarketRegimeState | null,
): SetupAlignmentResult {
  const trendScore = clamp(50 + vector.emaSlope * 6, 0, 100);
  // Balanced RSI (50-65) scores higher than severely stretched RSI (>78)
  const rsiRaw = 50 + vector.rsiZScore * 15;
  const momentumScore =
    rsiRaw >= 48 && rsiRaw <= 68
      ? 85
      : rsiRaw > 68
        ? clamp(85 - (rsiRaw - 68) * 3.5, 20, 85)
        : clamp(40 + (rsiRaw - 30) * 1.5, 15, 75);
  const volumeScore = clamp(40 + (vector.relativeVolume - 0.8) * 32, 15, 100);
  const volDiscipline = clamp(100 - Math.max(0, vector.atrPct - 2.2) * 14, 20, 95);
  const proximityScore = clamp(100 + vector.dist52wHighPct * 2.2, 15, 100);
  const rsScore = clamp(50 + vector.sectorRs * 4.2, 10, 100);
  const regimeFactor =
    regimeState === "EXPANSION"
      ? 85
      : regimeState === "ROTATION"
        ? 72
        : regimeState === "CHOP"
          ? 48
          : regimeState === "STRESS"
            ? 28
            : 55;

  const weighted =
    trendScore * 0.22 +
    rsScore * 0.2 +
    volumeScore * 0.16 +
    momentumScore * 0.14 +
    proximityScore * 0.12 +
    volDiscipline * 0.08 +
    regimeFactor * 0.08;

  return {
    score: Math.round(clamp(weighted, 0, 100)),
    regimeState,
    factors: [
      {
        key: "emaSlope",
        label: "EMA20/50 Slope",
        valueLabel: `${vector.emaSlope >= 0 ? "+" : ""}${vector.emaSlope.toFixed(1)}%`,
        contribution: Math.round(trendScore * 0.22),
      },
      {
        key: "sectorRs",
        label: "20D RS vs Nifty",
        valueLabel: `${vector.sectorRs >= 0 ? "+" : ""}${vector.sectorRs.toFixed(1)}%`,
        contribution: Math.round(rsScore * 0.2),
      },
      {
        key: "relativeVolume",
        label: "Rel Volume (20D)",
        valueLabel: `${vector.relativeVolume.toFixed(2)}×`,
        contribution: Math.round(volumeScore * 0.16),
      },
      {
        key: "rsiZScore",
        label: "RSI Discipline",
        valueLabel: `${Math.round(rsiRaw)}`,
        contribution: Math.round(momentumScore * 0.14),
      },
      {
        key: "dist52wHighPct",
        label: "52W High Proximity",
        valueLabel: `${vector.dist52wHighPct.toFixed(1)}%`,
        contribution: Math.round(proximityScore * 0.12),
      },
      {
        key: "atrPct",
        label: "ATR% Volatility",
        valueLabel: `${vector.atrPct.toFixed(2)}%`,
        contribution: Math.round(volDiscipline * 0.08),
      },
    ],
    disclaimer: SOUL_SCAN_EDUCATIONAL_DISCLAIMER,
  };
}

/**
 * Regime-Aware Personal Bias Mirror — strictly empirical receipts from the user's own Graveyard.
 * Never fabricates statistics; requires >= 3 graded observations in the active regime.
 */
export function buildRegimeAwareBiasMirror(
  currentRegime: MarketRegimeState | null,
  privateHistory: readonly HistoricalDnaRecord[],
  minSampleSize = 3,
): RegimeBiasMirrorReceipt {
  if (!currentRegime) {
    return {
      status: "INSUFFICIENT",
      currentRegime: null,
      sampleSize: 0,
      avgRet10d: null,
      positiveDriftPct: null,
      receiptText: "Insufficient verified observations — waiting for verified EOD regime data.",
    };
  }

  const gradedInRegime = privateHistory.filter(
    (r) =>
      r.regimeState === currentRegime &&
      typeof r.ret10d === "number" &&
      Number.isFinite(r.ret10d),
  );

  if (gradedInRegime.length < minSampleSize) {
    return {
      status: "INSUFFICIENT",
      currentRegime,
      sampleSize: gradedInRegime.length,
      avgRet10d: null,
      positiveDriftPct: null,
      receiptText: `Insufficient verified observations in ${currentRegime} regimes (${gradedInRegime.length}/${minSampleSize} graded setups logged in your private Graveyard).`,
    };
  }

  const sum10 = gradedInRegime.reduce((s, r) => s + (r.ret10d ?? 0), 0);
  const avgRet10d = round2(sum10 / gradedInRegime.length);
  const posCount = gradedInRegime.filter((r) => (r.ret10d ?? 0) > 0).length;
  const positiveDriftPct = round2((posCount / gradedInRegime.length) * 100);
  const verb = avgRet10d < 0 ? "faded" : "drifted";
  const sign = avgRet10d >= 0 ? "+" : "";

  return {
    status: "READY",
    currentRegime,
    sampleSize: gradedInRegime.length,
    avgRet10d,
    positiveDriftPct,
    receiptText: `Current Regime: ${currentRegime}. Your last ${gradedInRegime.length} graded scans in ${currentRegime} regimes ${verb} an average of ${sign}${avgRet10d.toFixed(1)}% over 10 sessions (${positiveDriftPct.toFixed(0)}% positive drift).`,
  };
}

export type FastIndicatorScanResult = {
  readonly fastPath: true;
  readonly matchedSymbols: readonly string[];
  readonly evaluatedCount: number;
  readonly durationMs: number;
  readonly nearestMisses: readonly NearestMissItem[];
};

/**
 * Computes top-3 honest Nearest Misses against precomputed `eod_indicators`
 * whenever a Soul Scan yields 0 matches. Never fabricates distances.
 */
export function computeNearestMissesFromIndicators(
  formula: string,
  indicators: readonly EodIndicatorRow[],
  limit = 3,
): NearestMissItem[] {
  const f = formula.replace(/\s+/g, " ").trim().toLowerCase();
  const candidates: NearestMissItem[] = [];

  // Pattern 1: close > ema(close, 20) / crossesAbove(close, ema(close, 20))
  if (/ema\(\s*close\s*,\s*20\s*\)/.test(f)) {
    for (const r of indicators) {
      if (r.close === null || !Number.isFinite(r.close) || r.ema20 === null || !Number.isFinite(r.ema20) || r.ema20 <= 0) continue;
      if (r.close > r.ema20) continue;
      const pctGap = ((r.close - r.ema20) / r.ema20) * 100; // negative
      candidates.push({
        symbol: r.symbol,
        shortSymbol: r.symbol.replace(/^NSE:/, ""),
        sector: r.sector,
        close: r.close,
        distanceLabel: `${pctGap.toFixed(2)}% to EMA20`,
        distanceScore: Math.abs(pctGap),
      });
    }
  } else if (/ema\(\s*close\s*,\s*50\s*\)/.test(f)) {
    for (const r of indicators) {
      if (r.close === null || !Number.isFinite(r.close) || r.ema50 === null || !Number.isFinite(r.ema50) || r.ema50 <= 0) continue;
      if (r.close > r.ema50) continue;
      const pctGap = ((r.close - r.ema50) / r.ema50) * 100;
      candidates.push({
        symbol: r.symbol,
        shortSymbol: r.symbol.replace(/^NSE:/, ""),
        sector: r.sector,
        close: r.close,
        distanceLabel: `${pctGap.toFixed(2)}% to EMA50`,
        distanceScore: Math.abs(pctGap),
      });
    }
  } else if (/ema\(\s*close\s*,\s*200\s*\)/.test(f)) {
    for (const r of indicators) {
      if (r.close === null || !Number.isFinite(r.close) || r.ema200 === null || !Number.isFinite(r.ema200) || r.ema200 <= 0) continue;
      if (r.close > r.ema200) continue;
      const pctGap = ((r.close - r.ema200) / r.ema200) * 100;
      candidates.push({
        symbol: r.symbol,
        shortSymbol: r.symbol.replace(/^NSE:/, ""),
        sector: r.sector,
        close: r.close,
        distanceLabel: `${pctGap.toFixed(2)}% to EMA200`,
        distanceScore: Math.abs(pctGap),
      });
    }
  } else {
    const rsiLtMatch = f.match(/rsi\(\s*close\s*,\s*14\s*\)\s*<=?\s*(\d+(?:\.\d+)?)/);
    const rsiGtMatch = f.match(/rsi\(\s*close\s*,\s*14\s*\)\s*>=?\s*(\d+(?:\.\d+)?)/);
    const volMatch = f.match(/volume\s*>=?\s*lag\(\s*sma\(\s*volume\s*,\s*20\s*\)\s*,\s*1\s*\)\s*\*\s*(\d+(?:\.\d+)?)/);

    if (rsiLtMatch) {
      const target = Number(rsiLtMatch[1]);
      for (const r of indicators) {
        if (r.close === null || !Number.isFinite(r.close) || r.rsi14 === null || !Number.isFinite(r.rsi14) || r.rsi14 < target) continue;
        candidates.push({
          symbol: r.symbol,
          shortSymbol: r.symbol.replace(/^NSE:/, ""),
          sector: r.sector,
          close: r.close,
          distanceLabel: `RSI ${r.rsi14.toFixed(1)} vs ${target.toFixed(1)}`,
          distanceScore: Math.abs(r.rsi14 - target),
        });
      }
    } else if (rsiGtMatch) {
      const target = Number(rsiGtMatch[1]);
      for (const r of indicators) {
        if (r.close === null || !Number.isFinite(r.close) || r.rsi14 === null || !Number.isFinite(r.rsi14) || r.rsi14 > target) continue;
        candidates.push({
          symbol: r.symbol,
          shortSymbol: r.symbol.replace(/^NSE:/, ""),
          sector: r.sector,
          close: r.close,
          distanceLabel: `RSI ${r.rsi14.toFixed(1)} vs ${target.toFixed(1)}`,
          distanceScore: Math.abs(target - r.rsi14),
        });
      }
    } else if (volMatch) {
      const target = Number(volMatch[1]);
      for (const r of indicators) {
        if (
          r.close === null ||
          !Number.isFinite(r.close) ||
          r.volRatio20d === null ||
          !Number.isFinite(r.volRatio20d) ||
          r.volRatio20d >= target
        ) {
          continue;
        }
        candidates.push({
          symbol: r.symbol,
          shortSymbol: r.symbol.replace(/^NSE:/, ""),
          sector: r.sector,
          close: r.close,
          distanceLabel: `Vol ${r.volRatio20d.toFixed(2)}× vs ${target.toFixed(1)}×`,
          distanceScore: Math.abs(target - r.volRatio20d),
        });
      }
    } else {
      // Generic closest-to-EMA20 fallback when custom expression has no matches
      for (const r of indicators) {
        if (r.close === null || !Number.isFinite(r.close) || r.ema20 === null || !Number.isFinite(r.ema20) || r.ema20 <= 0) continue;
        const pctGap = ((r.close - r.ema20) / r.ema20) * 100;
        candidates.push({
          symbol: r.symbol,
          shortSymbol: r.symbol.replace(/^NSE:/, ""),
          sector: r.sector,
          close: r.close,
          distanceLabel: `${pctGap >= 0 ? "+" : ""}${pctGap.toFixed(2)}% vs EMA20`,
          distanceScore: Math.abs(pctGap),
        });
      }
    }
  }

  candidates.sort(
    (a, b) => a.distanceScore - b.distanceScore || a.symbol.localeCompare(b.symbol),
  );
  return candidates.slice(0, limit);
}

/**
 * Sub-20ms fast evaluator for common precomputed `eod_indicators` rules.
 * Returns null if the formula requires full historical bar AST evaluation (fallback to `scan.ts`).
 */
export function tryEvaluateFastIndicatorScan(
  formula: string,
  indicators: readonly EodIndicatorRow[],
  allowedSymbols?: ReadonlySet<string> | null,
): FastIndicatorScanResult | null {
  const started = performance.now();
  const scoped = allowedSymbols
    ? indicators.filter((r) => allowedSymbols.has(r.symbol.toUpperCase()))
    : indicators;
  if (scoped.length === 0) return null;

  const f = formula.replace(/\s+/g, " ").trim().toLowerCase();
  let predicate: ((r: EodIndicatorRow) => boolean | null) | null = null;

  if (f === "close > ema(close, 20)") {
    predicate = (r) => (r.close !== null && r.ema20 !== null ? r.close > r.ema20 : null);
  } else if (f === "close > ema(close, 50)") {
    predicate = (r) => (r.close !== null && r.ema50 !== null ? r.close > r.ema50 : null);
  } else if (f === "close > ema(close, 200)") {
    predicate = (r) => (r.close !== null && r.ema200 !== null ? r.close > r.ema200 : null);
  } else if (f === "ema(close, 20) > ema(close, 50)") {
    predicate = (r) =>
      r.ema20 !== null && r.ema50 !== null ? r.ema20 > r.ema50 : null;
  } else {
    const rsiLt = f.match(/^rsi\(\s*close\s*,\s*14\s*\)\s*<\s*(\d+(?:\.\d+)?)$/);
    const rsiGt = f.match(/^rsi\(\s*close\s*,\s*14\s*\)\s*>\s*(\d+(?:\.\d+)?)$/);
    const volGe = f.match(
      /^volume\s*>=\s*lag\(\s*sma\(\s*volume\s*,\s*20\s*\)\s*,\s*1\s*\)\s*\*\s*(\d+(?:\.\d+)?)$/,
    );
    if (rsiLt) {
      const target = Number(rsiLt[1]);
      predicate = (r) => (r.rsi14 !== null ? r.rsi14 < target : null);
    } else if (rsiGt) {
      const target = Number(rsiGt[1]);
      predicate = (r) => (r.rsi14 !== null ? r.rsi14 > target : null);
    } else if (volGe) {
      const target = Number(volGe[1]);
      predicate = (r) =>
        r.volRatio20d !== null ? r.volRatio20d >= target : null;
    }
  }

  if (!predicate) return null;

  const matchedSymbols: string[] = [];
  let evaluatedCount = 0;
  for (const row of scoped) {
    const res = predicate(row);
    if (res === null) continue;
    evaluatedCount += 1;
    if (res) matchedSymbols.push(row.symbol);
  }

  const nearestMisses =
    matchedSymbols.length === 0
      ? computeNearestMissesFromIndicators(formula, scoped, 3)
      : [];

  return {
    fastPath: true,
    matchedSymbols,
    evaluatedCount,
    durationMs: round2(performance.now() - started),
    nearestMisses,
  };
}
