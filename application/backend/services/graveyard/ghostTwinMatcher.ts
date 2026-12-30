/**
 * Strategic Souls — Deterministic Ghost Twin Matcher & Same-Stock Delta Engine.
 * Weighted 0-100 similarity scoring, 24h anti-self-echo, split anomaly exclusion,
 * LIVE_SCAN tie-break priority, and zero-NaN aggregate math.
 */
import type { SixFactorDna } from "./dnaTagger";

export type GradedHistoricalScan = {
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
  is_committed: number;
  setup_tag: string | null;
  thesis_note: string | null;
  thesis_status: string;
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
  split_anomaly_flag: number;
};

export type GhostTwinMatch = {
  scan_id: string;
  symbol: string;
  sector: string;
  scan_date: string;
  scan_mode: "NORMAL" | "ADVANCED" | "BACKFILL";
  similarity_score: number;
  matched_factors: string[];
  entry_price: number;
  ret_7d: number | null;
  ret_30d: number | null;
  alpha_30d: number | null;
  mfe_30d: number | null;
  mae_30d: number | null;
  graded_30d_at: string | null;
  setup_tag: string | null;
  is_committed: boolean;
};

export type GhostTwinSummary = {
  match_count: number;
  live_match_count: number;
  backfill_match_count: number;
  win_rate_30d: number | null;
  alpha_win_rate_30d: number | null;
  avg_ret_7d: number | null;
  avg_ret_30d: number | null;
  avg_alpha_30d: number | null;
  median_max_pain_30d: number | null;
  median_peak_upside_30d: number | null;
};

export type SameStockDeltaEntry = {
  scan_id: string;
  scan_date: string;
  scan_mode: "NORMAL" | "ADVANCED" | "BACKFILL";
  entry_price: number;
  ret_7d: number | null;
  ret_30d: number | null;
  alpha_30d: number | null;
  mae_30d: number | null;
  dna_changes: Array<{ factor: string; then: string; now: string }>;
};

export type GhostTwinMatchOutput = {
  same_stock_delta: SameStockDeltaEntry[];
  ghost_twins: GhostTwinMatch[];
  all_matched_twins: GhostTwinMatch[];
  ghost_summary: GhostTwinSummary;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function meanOrNull(nums: number[]): number | null {
  if (nums.length === 0) return null;
  return round2(nums.reduce((a, b) => a + b, 0) / nums.length);
}

function medianOrNull(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const val =
    sorted.length % 2 === 1
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;
  return round2(val);
}

export function scoreDnaSimilarity(
  current: SixFactorDna,
  candidate: Pick<
    GradedHistoricalScan,
    | "dna_regime"
    | "dna_trend"
    | "dna_momentum"
    | "dna_volume"
    | "dna_cap_tier"
    | "dna_sector"
  >,
): { score: number; matchedFactors: string[] } {
  let score = 0;
  const matched: string[] = [];

  if (current.dna_regime === candidate.dna_regime) {
    score += 25;
    matched.push("Regime");
  }
  if (current.dna_trend === candidate.dna_trend) {
    score += 20;
    matched.push("Trend");
  } else if (
    (current.dna_trend === "STRONG_UPTREND" && candidate.dna_trend === "UPTREND") ||
    (current.dna_trend === "UPTREND" && candidate.dna_trend === "STRONG_UPTREND")
  ) {
    score += 10;
    matched.push("Trend (Adjacent)");
  }
  if (current.dna_momentum === candidate.dna_momentum) {
    score += 20;
    matched.push("Momentum");
  }
  if (current.dna_volume === candidate.dna_volume) {
    score += 15;
    matched.push("Volume");
  }
  if (current.dna_cap_tier === candidate.dna_cap_tier) {
    score += 10;
    matched.push("Cap Tier");
  }
  if (current.dna_sector === candidate.dna_sector) {
    score += 10;
    matched.push("Sector");
  }

  return { score, matchedFactors: matched };
}

function diffDna(
  current: SixFactorDna,
  prior: GradedHistoricalScan,
): Array<{ factor: string; then: string; now: string }> {
  const pairs: Array<[string, string, string]> = [
    ["Regime", prior.dna_regime, current.dna_regime],
    ["Trend", prior.dna_trend, current.dna_trend],
    ["Momentum", prior.dna_momentum, current.dna_momentum],
    ["Volume", prior.dna_volume, current.dna_volume],
    ["Cap Tier", prior.dna_cap_tier, current.dna_cap_tier],
    ["Sector", prior.dna_sector, current.dna_sector],
  ];
  return pairs
    .filter(([, prev, now]) => prev !== now)
    .map(([factor, then, now]) => ({ factor, then, now }));
}

export function matchGhostTwins(input: {
  currentSymbol: string;
  currentScanId?: string;
  currentDna: SixFactorDna;
  nowMs?: number;
  history: readonly GradedHistoricalScan[];
}): GhostTwinMatchOutput {
  const nowMs = input.nowMs ?? Date.now();
  const cutoff24hMs = nowMs - 24 * 60 * 60 * 1000;
  const upperSym = input.currentSymbol.trim().toUpperCase();

  // Filter out self, split anomalies, and same-symbol scans within last 24h (anti-self-echo)
  const eligible = input.history.filter((row) => {
    if (input.currentScanId && row.id === input.currentScanId) return false;
    if (row.split_anomaly_flag === 1) return false;
    if (row.symbol.toUpperCase() === upperSym) {
      const createdMs = Date.parse(row.created_at);
      if (Number.isFinite(createdMs) && createdMs >= cutoff24hMs) return false;
    }
    return true;
  });

  // 1. Same-Stock "Then vs. Now" Delta (up to 3 prior scans of exact same symbol, newest first)
  const sameStockPrior = eligible
    .filter((row) => row.symbol.toUpperCase() === upperSym)
    .sort((a, b) => b.scan_date.localeCompare(a.scan_date) || b.created_at.localeCompare(a.created_at))
    .slice(0, 3);

  const sameStockDelta: SameStockDeltaEntry[] = sameStockPrior.map((row) => ({
    scan_id: row.id,
    scan_date: row.scan_date,
    scan_mode: row.scan_mode,
    entry_price: row.entry_price,
    ret_7d: row.ret_7d,
    ret_30d: row.ret_30d,
    alpha_30d: row.alpha_30d,
    mae_30d: row.mae_30d,
    dna_changes: diffDna(input.currentDna, row),
  }));

  // 2. Graded 30D Ghost Twins (similarity_score >= 65)
  const gradedCandidates = eligible.filter(
    (row) => row.ret_30d !== null && Number.isFinite(row.ret_30d),
  );

  const scored: GhostTwinMatch[] = [];
  for (const row of gradedCandidates) {
    const { score, matchedFactors } = scoreDnaSimilarity(input.currentDna, row);
    if (score >= 65) {
      scored.push({
        scan_id: row.id,
        symbol: row.symbol,
        sector: row.sector,
        scan_date: row.scan_date,
        scan_mode: row.scan_mode,
        similarity_score: score,
        matched_factors: matchedFactors,
        entry_price: row.entry_price,
        ret_7d: row.ret_7d,
        ret_30d: row.ret_30d,
        alpha_30d: row.alpha_30d,
        mfe_30d: row.mfe_30d,
        mae_30d: row.mae_30d,
        graded_30d_at: row.graded_30d_at,
        setup_tag: row.setup_tag,
        is_committed: row.is_committed === 1,
      });
    }
  }

  // Deterministic ranking: similarity_score DESC, LIVE_SCAN before BACKFILL on ties, graded_30d_at DESC
  scored.sort((a, b) => {
    if (b.similarity_score !== a.similarity_score) {
      return b.similarity_score - a.similarity_score;
    }
    const aLive = a.scan_mode === "BACKFILL" ? 0 : 1;
    const bLive = b.scan_mode === "BACKFILL" ? 0 : 1;
    if (bLive !== aLive) return bLive - aLive;
    const ga = a.graded_30d_at ?? a.scan_date;
    const gb = b.graded_30d_at ?? b.scan_date;
    return gb.localeCompare(ga);
  });

  const matchCount = scored.length;
  const liveMatchCount = scored.filter((m) => m.scan_mode !== "BACKFILL").length;
  const backfillMatchCount = matchCount - liveMatchCount;

  const ret30Vals = scored
    .map((m) => m.ret_30d)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const alpha30Vals = scored
    .map((m) => m.alpha_30d)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const ret7Vals = scored
    .map((m) => m.ret_7d)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const mae30Vals = scored
    .map((m) => m.mae_30d)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const mfe30Vals = scored
    .map((m) => m.mfe_30d)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const winRate30d =
    ret30Vals.length > 0
      ? round2((ret30Vals.filter((v) => v > 0).length / ret30Vals.length) * 100)
      : null;
  const alphaWinRate30d =
    alpha30Vals.length > 0
      ? round2(
          (alpha30Vals.filter((v) => v > 0).length / alpha30Vals.length) * 100,
        )
      : null;

  return {
    same_stock_delta: sameStockDelta,
    ghost_twins: scored.slice(0, 5),
    all_matched_twins: scored,
    ghost_summary: {
      match_count: matchCount,
      live_match_count: liveMatchCount,
      backfill_match_count: backfillMatchCount,
      win_rate_30d: winRate30d,
      alpha_win_rate_30d: alphaWinRate30d,
      avg_ret_7d: meanOrNull(ret7Vals),
      avg_ret_30d: meanOrNull(ret30Vals),
      avg_alpha_30d: meanOrNull(alpha30Vals),
      median_max_pain_30d: medianOrNull(mae30Vals),
      median_peak_upside_30d: medianOrNull(mfe30Vals),
    },
  };
}
