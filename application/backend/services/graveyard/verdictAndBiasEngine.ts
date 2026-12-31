/**
 * Strategic Souls — Deterministic Historical Fit Verdict & Personal Bias Mirror Engine.
 * STRICTLY SEBI-SAFE: personal historical self-audit analytics ONLY.
 * Zero advisory/predictive wording. Every badge, metric, and bias cites the user's own Graveyard history.
 */
import type { SixFactorDna } from "./dnaTagger";
import type {
  GhostTwinSummary,
  GradedHistoricalScan,
} from "./ghostTwinMatcher";

export const SEBI_DISCLAIMER =
  "Historical self-audit analytics based on your past scans. Not investment advice or a SEBI-registered advisory service.";

export type DepthTier = "SHALLOW" | "PATTERN_LOCK" | "FULL_FORENSICS";
export type VerdictBadge =
  | "UNCHARTED"
  | "PROVEN_EDGE"
  | "REPEAT_TRAP"
  | "MIXED_SIGNAL";

export type BiasFlag = {
  code:
    | "CHASING_EXTENDED"
    | "REGIME_BLINDSPOT"
    | "EARLY_ENTRY_PAIN"
    | "LATE_FADE"
    | "SECTOR_TUNNEL"
    | "SELECTIVE_MEMORY"
    | "CONVICTION_GAP";
  title: string;
  severity: "INFO" | "CAUTION" | "ALERT";
  receipt: string;
  sample_size: number;
};

export type VerdictEvaluation = {
  verdict_badge: VerdictBadge;
  depth_tier: DepthTier;
  summary_line: string;
  includes_backfill: boolean;
  bias_flags: BiasFlag[];
  disclaimer: string;
};

export function computeDepthTier(buriedScans: number): DepthTier {
  if (buriedScans >= 20) return "FULL_FORENSICS";
  if (buriedScans >= 6) return "PATTERN_LOCK";
  return "SHALLOW";
}

function fmtSignedPct(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return "N/A";
  return `${val >= 0 ? "+" : ""}${val.toFixed(1)}%`;
}

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100;
}

export function evaluateVerdictAndBiases(input: {
  currentSymbol: string;
  currentDna: SixFactorDna;
  buriedCount: number;
  ghostSummary: GhostTwinSummary;
  userHistory: readonly GradedHistoricalScan[];
  includeVaultBiases?: boolean;
}): VerdictEvaluation {
  const depthTier = computeDepthTier(input.buriedCount);
  const s = input.ghostSummary;

  let verdict: VerdictBadge = "UNCHARTED";
  if (depthTier === "SHALLOW" || s.match_count < 3) {
    verdict = "UNCHARTED";
  } else if (
    s.avg_alpha_30d !== null &&
    s.win_rate_30d !== null &&
    s.avg_alpha_30d >= 1.5 &&
    s.win_rate_30d >= 55
  ) {
    verdict = "PROVEN_EDGE";
  } else if (
    (s.avg_alpha_30d !== null && s.avg_alpha_30d <= -2.0) ||
    (s.win_rate_30d !== null && s.win_rate_30d <= 35) ||
    (s.median_max_pain_30d !== null && s.median_max_pain_30d <= -10)
  ) {
    verdict = "REPEAT_TRAP";
  } else {
    verdict = "MIXED_SIGNAL";
  }

  // Deterministic, strictly factual 1–2 sentence summary citing the user's own Graveyard outcomes
  let summaryLine: string;
  if (depthTier === "SHALLOW") {
    summaryLine = `Your Graveyard has ${input.buriedCount} graded 30D setup${input.buriedCount === 1 ? "" : "s"} so far (6 needed for Pattern Lock). Use Bury Your Past or log live scans to unlock your personal mirror for ${input.currentSymbol}.`;
  } else if (s.match_count < 3) {
    summaryLine = `Only ${s.match_count} similar historical setup${s.match_count === 1 ? "" : "s"} matched this 6-factor DNA in your Graveyard (${input.buriedCount} total buried). Treat this setup as uncharted territory in your personal log.`;
  } else if (verdict === "PROVEN_EDGE") {
    summaryLine = `Based on ${s.match_count} similar setups in your Graveyard, 30D positive drift was ${s.win_rate_30d?.toFixed(0)}% with ${fmtSignedPct(s.avg_alpha_30d)} avg benchmark alpha and ${fmtSignedPct(s.median_max_pain_30d)} median max drawdown.`;
  } else if (verdict === "REPEAT_TRAP") {
    summaryLine = `Based on ${s.match_count} similar setups in your Graveyard, this DNA averaged ${fmtSignedPct(s.avg_ret_30d)} over 30D (${fmtSignedPct(s.avg_alpha_30d)} alpha, ${s.win_rate_30d?.toFixed(0)}% positive drift) with ${fmtSignedPct(s.median_max_pain_30d)} median max pain.`;
  } else {
    summaryLine = `Based on ${s.match_count} similar setups in your Graveyard, past 30D outcomes were mixed: ${s.win_rate_30d?.toFixed(0)}% positive drift, ${fmtSignedPct(s.avg_ret_30d)} avg return, and ${fmtSignedPct(s.avg_alpha_30d)} avg benchmark alpha.`;
  }

  const biases = computePersonalBiasFlags({
    currentDna: input.currentDna,
    ghostSummary: s,
    userHistory: input.userHistory,
    includeVaultBiases: input.includeVaultBiases ?? false,
  });

  return {
    verdict_badge: verdict,
    depth_tier: depthTier,
    summary_line: summaryLine,
    includes_backfill: s.backfill_match_count > 0,
    bias_flags: input.includeVaultBiases ? biases : biases.slice(0, 3),
    disclaimer: SEBI_DISCLAIMER,
  };
}

export function computePersonalBiasFlags(input: {
  currentDna?: SixFactorDna;
  ghostSummary?: GhostTwinSummary;
  userHistory: readonly GradedHistoricalScan[];
  includeVaultBiases?: boolean;
}): BiasFlag[] {
  const graded = input.userHistory.filter(
    (r) => r.split_anomaly_flag !== 1 && r.ret_30d !== null && Number.isFinite(r.ret_30d),
  );
  const flags: BiasFlag[] = [];

  // 1. Chasing Extended Moves
  const extended = graded.filter((r) => r.dna_momentum === "EXTENDED");
  if (
    extended.length >= 3 &&
    (!input.currentDna || input.currentDna.dna_momentum === "EXTENDED")
  ) {
    const extAvgAlpha = avg(
      extended.map((r) => r.alpha_30d).filter((v): v is number => v !== null),
    );
    const extWin =
      (extended.filter((r) => (r.ret_30d ?? 0) > 0).length / extended.length) *
      100;
    if ((extAvgAlpha !== null && extAvgAlpha <= -1.0) || extWin <= 45) {
      flags.push({
        code: "CHASING_EXTENDED",
        title: "Chasing Extended Moves",
        severity: "ALERT",
        receipt: `Based on ${extended.length} EXTENDED-momentum setups in your Graveyard, 30D positive drift was ${extWin.toFixed(0)}% with ${fmtSignedPct(extAvgAlpha)} avg alpha.`,
        sample_size: extended.length,
      });
    }
  }

  // 2. Regime Blindspot
  const targetRegime = input.currentDna?.dna_regime;
  const regimeMatches = targetRegime
    ? graded.filter((r) => r.dna_regime === targetRegime)
    : graded.filter((r) => r.dna_regime === "CHOP" || r.dna_regime === "BEAR");
  if (regimeMatches.length >= 3) {
    const regAlpha = avg(
      regimeMatches.map((r) => r.alpha_30d).filter((v): v is number => v !== null),
    );
    if (regAlpha !== null && regAlpha <= -1.5) {
      const label = targetRegime ?? "CHOP/BEAR";
      flags.push({
        code: "REGIME_BLINDSPOT",
        title: "Regime Blindspot",
        severity: "CAUTION",
        receipt: `Across ${regimeMatches.length} past scans logged in ${label} regimes, your Graveyard averaged ${fmtSignedPct(regAlpha)} 30D benchmark alpha.`,
        sample_size: regimeMatches.length,
      });
    }
  }

  // 3. Early Entry / High Max Pain
  const painVals = graded
    .map((r) => r.mae_30d)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgPain = avg(painVals);
  const ghostPainTriggered = Boolean(
    input.ghostSummary &&
      input.ghostSummary.match_count >= 3 &&
      input.ghostSummary.median_max_pain_30d !== null &&
      input.ghostSummary.median_max_pain_30d <= -7.5,
  );
  const globalPainTriggered =
    painVals.length >= 4 && avgPain !== null && avgPain <= -8.0;
  if (ghostPainTriggered || globalPainTriggered) {
    const refPain = ghostPainTriggered
      ? input.ghostSummary!.median_max_pain_30d!
      : avgPain!;
    const sample = ghostPainTriggered
      ? input.ghostSummary!.match_count
      : painVals.length;
    flags.push({
      code: "EARLY_ENTRY_PAIN",
      title: "Early Entry / High Max Pain",
      severity: "CAUTION",
      receipt: `Based on ${sample} graded setups in your Graveyard, typical drawdown reached ${fmtSignedPct(refPain)} within 30D of scanning.`,
      sample_size: sample,
    });
  }

  // 4. Late Fade Pattern (strong 7D, negative/faded 30D)
  const both7And30 = graded.filter(
    (r) => r.ret_7d !== null && r.ret_30d !== null,
  );
  const fadeSetups = both7And30.filter(
    (r) => (r.ret_7d ?? 0) >= 2.0 && (r.ret_30d ?? 0) < (r.ret_7d ?? 0) - 3.0,
  );
  if (both7And30.length >= 4 && fadeSetups.length >= 2 && fadeSetups.length / both7And30.length >= 0.4) {
    const avg7 = avg(both7And30.map((r) => r.ret_7d!));
    const avg30 = avg(both7And30.map((r) => r.ret_30d!));
    flags.push({
      code: "LATE_FADE",
      title: "Late Fade Pattern",
      severity: "INFO",
      receipt: `In ${fadeSetups.length} of ${both7And30.length} graded Graveyard scans, early +7D gains (${fmtSignedPct(avg7)} avg) faded by +30D (${fmtSignedPct(avg30)} avg).`,
      sample_size: both7And30.length,
    });
  }

  // 5. Sector Tunnel Vision / Cold Sector
  const targetSector = input.currentDna?.dna_sector;
  if (targetSector) {
    const secRows = graded.filter((r) => r.dna_sector === targetSector);
    const secAlpha = avg(
      secRows.map((r) => r.alpha_30d).filter((v): v is number => v !== null),
    );
    if (secRows.length >= 3 && secAlpha !== null && secAlpha <= -1.5) {
      flags.push({
        code: "SECTOR_TUNNEL",
        title: "Cold Sector Pattern",
        severity: "CAUTION",
        receipt: `Your ${secRows.length} historical ${targetSector} scans in the Graveyard averaged ${fmtSignedPct(secAlpha)} 30D alpha.`,
        sample_size: secRows.length,
      });
    }
  } else if (graded.length >= 6) {
    const bySec = new Map<string, number>();
    for (const r of graded) bySec.set(r.dna_sector, (bySec.get(r.dna_sector) ?? 0) + 1);
    const top = [...bySec.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] / graded.length >= 0.5) {
      flags.push({
        code: "SECTOR_TUNNEL",
        title: "Sector Tunnel Vision",
        severity: "INFO",
        receipt: `${top[1]} of your ${graded.length} graded Graveyard scans (${Math.round((top[1] / graded.length) * 100)}%) concentrated in ${top[0]}.`,
        sample_size: top[1],
      });
    }
  }

  // 6. Selective Memory Check (anti-gaming guard on backfilled scans)
  const backfilled = graded.filter((r) => r.scan_mode === "BACKFILL");
  const live = graded.filter((r) => r.scan_mode !== "BACKFILL");
  if (backfilled.length >= 5 && live.length >= 2) {
    const bfWin =
      (backfilled.filter((r) => (r.ret_30d ?? 0) > 0).length / backfilled.length) *
      100;
    const liveWin =
      (live.filter((r) => (r.ret_30d ?? 0) > 0).length / live.length) * 100;
    if (bfWin > 85 && bfWin - liveWin >= 15) {
      flags.push({
        code: "SELECTIVE_MEMORY",
        title: "Selective Memory Check",
        severity: "INFO",
        receipt:
          "Backfilled history shows unusually high positive drift — log live scans for an unfiltered mirror.",
        sample_size: backfilled.length,
      });
    }
  }

  // 7. Conviction Gap (Vault bias: committed alpha trails casual alpha by >= 2%)
  if (input.includeVaultBiases) {
    const committedAlpha = avg(
      graded
        .filter((r) => r.is_committed === 1 && r.alpha_30d !== null)
        .map((r) => r.alpha_30d!),
    );
    const casualAlpha = avg(
      graded
        .filter((r) => r.is_committed === 0 && r.alpha_30d !== null)
        .map((r) => r.alpha_30d!),
    );
    if (
      committedAlpha !== null &&
      casualAlpha !== null &&
      casualAlpha - committedAlpha >= 2.0
    ) {
      flags.push({
        code: "CONVICTION_GAP",
        title: "Conviction Gap",
        severity: "CAUTION",
        receipt: `Committed theses in your Graveyard averaged ${fmtSignedPct(committedAlpha)} 30D alpha vs ${fmtSignedPct(casualAlpha)} on casual scans.`,
        sample_size: graded.length,
      });
    }
  }

  return flags;
}
