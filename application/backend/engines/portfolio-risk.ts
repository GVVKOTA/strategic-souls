/**
 * Strategic Souls — Phase 5.5 Private Portfolio Risk Engine.
 * Strictly for private My Portfolio analytics — NEVER exposed on public profile endpoints.
 *
 * - 60-day rolling pairwise Pearson correlation matrix from D1 EOD closes
 * - Effective Independent Bets: N_eff = 1 / sum(w_i * w_j * rho_ij)
 * - 4 Educational Macro Stress Sliders (Crude +15%, USDINR +3%, US 10Y +50bps, Nifty -5%)
 */
import { NIFTY_50_BY_ID } from "../../src/lib/nifty50-universe";
import { registryInstrument } from "../services/market-data/instrument-registry";

export const PORTFOLIO_RISK_DISCLAIMER =
  "Educational correlation study from D1 EOD closes & illustrative static macro scenario assumptions (not empirical regression betas) · Not investment advice, risk guarantee, or portfolio recommendation.";

export type PortfolioHoldingWeightInput = {
  readonly symbol: string;
  readonly basis: number;
};

export type DatedClosePoint = {
  readonly date: string;
  readonly close: number;
};

export type CorrelationPair = {
  readonly symbolA: string;
  readonly symbolB: string;
  readonly corr: number;
};

export type PortfolioCorrelationRiskReport = {
  readonly status: "READY" | "INSUFFICIENT_HOLDINGS" | "INSUFFICIENT_HISTORY";
  readonly windowDays: number;
  readonly holdingCount: number;
  readonly effectiveIndependentBets: number | null;
  readonly clusterWarning: boolean;
  readonly clusterSummary: string;
  readonly avgPairwiseCorr: number | null;
  readonly highestPairs: readonly CorrelationPair[];
  readonly matrix: {
    readonly symbols: readonly string[];
    readonly values: readonly (readonly number[])[];
  } | null;
  readonly disclaimer: string;
};

export type MacroStressScenarioId =
  | "CRUDE_UP_15"
  | "USDINR_UP_3"
  | "US10Y_UP_50BPS"
  | "NIFTY_DOWN_5";

export type MacroStressHoldingImpact = {
  readonly symbol: string;
  readonly shortSymbol: string;
  readonly sector: string;
  readonly weightPct: number;
  readonly stance: "CUSHION" | "AMPLIFY" | "NEUTRAL";
  readonly sensitivityPct: number;
  readonly rationale: string;
};

export type MacroStressScenarioReport = {
  readonly id: MacroStressScenarioId;
  readonly label: string;
  readonly shockBadge: string;
  readonly assumptionBasis: "ILLUSTRATIVE_STATIC_SCENARIO";
  readonly portfolioImpactPct: number;
  readonly cushionCount: number;
  readonly amplifyCount: number;
  readonly holdings: readonly MacroStressHoldingImpact[];
  readonly disclaimer: string;
};

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function pearsonCorrelation(xs: readonly number[], ys: readonly number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 15) return null;
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < n; i++) {
    meanX += xs[i];
    meanY += ys[i];
  }
  meanX /= n;
  meanY /= n;
  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  if (varX <= 1e-12 || varY <= 1e-12) return null;
  const rho = cov / Math.sqrt(varX * varY);
  if (!Number.isFinite(rho)) return null;
  return clamp(rho, -1, 1);
}

function dailyLogReturnsByDate(
  series: readonly DatedClosePoint[],
): Map<string, number> {
  const sorted = [...series]
    .filter((p) => Number.isFinite(p.close) && p.close > 0 && p.date.length >= 10)
    .sort((a, b) => a.date.localeCompare(b.date));
  const map = new Map<string, number>();
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1].close;
    const curr = sorted[i].close;
    if (prev > 0 && curr > 0) {
      map.set(sorted[i].date.slice(0, 10), Math.log(curr / prev));
    }
  }
  return map;
}

/**
 * Computes 60-day rolling pairwise Pearson correlation matrix & Effective Independent Bets:
 * N_eff = 1 / sum_i sum_j (w_i * w_j * max(0, rho_ij))
 * Handles <2 holdings, missing D1 history, and zero-variance cleanly with zero NaN/Infinity.
 */
export function computeRollingCorrelationAndClusterRisk(
  holdings: readonly PortfolioHoldingWeightInput[],
  closeSeriesBySymbol: ReadonlyMap<string, readonly DatedClosePoint[]>,
  windowDays = 60,
): PortfolioCorrelationRiskReport {
  const positive = holdings
    .filter(
      (h) =>
        typeof h.symbol === "string" &&
        h.symbol.trim().length > 0 &&
        Number.isFinite(h.basis) &&
        h.basis > 0,
    )
    .map((h) => ({
      symbol: h.symbol.trim().toUpperCase(),
      basis: h.basis,
    }));

  if (positive.length < 2) {
    return {
      status: "INSUFFICIENT_HOLDINGS",
      windowDays,
      holdingCount: positive.length,
      effectiveIndependentBets: null,
      clusterWarning: false,
      clusterSummary:
        "Add at least 2 holdings with positive cost basis to compute 60-day pairwise correlation & cluster risk.",
      avgPairwiseCorr: null,
      highestPairs: [],
      matrix: null,
      disclaimer: PORTFOLIO_RISK_DISCLAIMER,
    };
  }

  // Merge duplicate symbols if any
  const merged = new Map<string, number>();
  for (const h of positive) {
    merged.set(h.symbol, (merged.get(h.symbol) ?? 0) + h.basis);
  }
  const entries = Array.from(merged.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15);
  const totalBasis = entries.reduce((s, [, b]) => s + b, 0);
  const weights = entries.map(([, b]) => b / totalBasis);
  const symbols = entries.map(([sym]) => sym);

  const returnMaps = symbols.map((sym) =>
    dailyLogReturnsByDate(closeSeriesBySymbol.get(sym) ?? []),
  );

  const n = symbols.length;
  const matrix: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  );
  const pairs: CorrelationPair[] = [];
  let validPairs = 0;

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const mA = returnMaps[i];
      const mB = returnMaps[j];
      const commonDates: string[] = [];
      for (const d of mA.keys()) {
        if (mB.has(d)) commonDates.push(d);
      }
      commonDates.sort();
      const slice = commonDates.slice(-windowDays);
      const xs = slice.map((d) => mA.get(d)!);
      const ys = slice.map((d) => mB.get(d)!);
      const rho = pearsonCorrelation(xs, ys);
      if (rho !== null) {
        const rounded = round2(rho);
        matrix[i][j] = rounded;
        matrix[j][i] = rounded;
        pairs.push({
          symbolA: symbols[i].replace(/^NSE:/, ""),
          symbolB: symbols[j].replace(/^NSE:/, ""),
          corr: rounded,
        });
        validPairs += 1;
      }
    }
  }

  if (validPairs === 0) {
    return {
      status: "INSUFFICIENT_HISTORY",
      windowDays,
      holdingCount: n,
      effectiveIndependentBets: null,
      clusterWarning: false,
      clusterSummary:
        "Insufficient overlapping 60-day D1 EOD closes across your holdings to compute pairwise correlation.",
      avgPairwiseCorr: null,
      highestPairs: [],
      matrix: null,
      disclaimer: PORTFOLIO_RISK_DISCLAIMER,
    };
  }

  // Portfolio correlation-adjusted concentration denominator: sum(w_i * w_j * max(0, rho_ij))
  let denom = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const r = i === j ? 1 : Math.max(0, matrix[i][j]);
      denom += weights[i] * weights[j] * r;
    }
  }
  const nEff =
    denom > 0 && Number.isFinite(denom)
      ? round2(clamp(1 / denom, 1, n))
      : 1;
  const avgPairwiseCorr = round2(
    pairs.reduce((s, p) => s + p.corr, 0) / pairs.length,
  );
  const clusterWarning = n >= 3 && nEff < n * 0.65;
  const highestPairs = [...pairs]
    .sort((a, b) => b.corr - a.corr)
    .slice(0, 4);

  const clusterSummary = clusterWarning
    ? `Cluster Warning · Effective independent bets: ~${nEff.toFixed(1)} across ${n} holdings (avg 60D corr ${avgPairwiseCorr.toFixed(2)}).`
    : `Effective independent bets: ~${nEff.toFixed(1)} across ${n} holdings (avg 60D corr ${avgPairwiseCorr.toFixed(2)}).`;

  return {
    status: "READY",
    windowDays,
    holdingCount: n,
    effectiveIndependentBets: nEff,
    clusterWarning,
    clusterSummary,
    avgPairwiseCorr,
    highestPairs,
    matrix: {
      symbols: symbols.map((s) => s.replace(/^NSE:/, "")),
      values: matrix,
    },
    disclaimer: PORTFOLIO_RISK_DISCLAIMER,
  };
}

type ShockSensitivity = {
  readonly sensitivityPct: number;
  readonly rationale: string;
};

function holdingSensitivityForScenario(
  rawSymbol: string,
  scenarioId: MacroStressScenarioId,
): { sector: string } & ShockSensitivity {
  const upper = rawSymbol.trim().toUpperCase();
  const key = upper.includes(":") ? upper : `NSE:${upper}`;
  const nifty = NIFTY_50_BY_ID.get(key);
  const sector = nifty?.sector ?? registryInstrument(key)?.sector ?? "Equities";
  const s = sector.toLowerCase();

  if (scenarioId === "CRUDE_UP_15") {
    if (key === "NSE:ONGC" || key === "MCX:CRUDEOIL") {
      return {
        sector,
        sensitivityPct: 4.8,
        rationale: "Illustrative scenario assumption (not empirical regression): upstream crude exposure modeled as positively sensitive to higher Brent.",
      };
    }
    if (key === "NSE:RELIANCE") {
      return {
        sector,
        sensitivityPct: 1.6,
        rationale: "Illustrative scenario assumption: integrated O2C & upstream business modeled as partial cushion during crude spikes.",
      };
    }
    if (key === "NSE:ASIANPAINT" || key === "NSE:INDIGO") {
      return {
        sector,
        sensitivityPct: -4.2,
        rationale: "Illustrative scenario assumption: crude/ATF feedstock cost sensitivity modeled as downside amplifier.",
      };
    }
    if (s.includes("auto") || s.includes("materials") || s.includes("consumer")) {
      return {
        sector,
        sensitivityPct: -1.8,
        rationale: "Illustrative scenario assumption: input/freight cost pressure modeled as domestic margin headwind.",
      };
    }
    if (s.includes("information technology") || s.includes("pharma")) {
      return {
        sector,
        sensitivityPct: 0.4,
        rationale: "Illustrative scenario assumption: export revenue mix modeled as low direct crude sensitivity.",
      };
    }
    return {
      sector,
      sensitivityPct: -1.2,
      rationale: "Illustrative scenario assumption: broad macro current-account & inflation sensitivity.",
    };
  }

  if (scenarioId === "USDINR_UP_3") {
    if (s.includes("information technology")) {
      return {
        sector,
        sensitivityPct: 2.9,
        rationale: "Illustrative scenario assumption: USD-denominated export billings modeled as partial cushion on INR depreciation.",
      };
    }
    if (s.includes("pharma") || key === "MCX:GOLD" || key === "MCX:SILVER") {
      return {
        sector,
        sensitivityPct: 2.1,
        rationale: "Illustrative scenario assumption: export/dollar-linked pricing modeled as currency cushion.",
      };
    }
    if (key === "NSE:INDIGO" || key === "NSE:ASIANPAINT") {
      return {
        sector,
        sensitivityPct: -2.6,
        rationale: "Illustrative scenario assumption: imported fuel/lease and raw-material costs modeled as INR weakness headwind.",
      };
    }
    if (s.includes("financial") || s.includes("bank")) {
      return {
        sector,
        sensitivityPct: -1.6,
        rationale: "Illustrative scenario assumption: foreign-flow & domestic liquidity sensitivity modeled under rupee pressure.",
      };
    }
    return {
      sector,
      sensitivityPct: -0.6,
      rationale: "Illustrative scenario assumption: mixed domestic cost vs export offset.",
    };
  }

  if (scenarioId === "US10Y_UP_50BPS") {
    if (s.includes("information technology")) {
      return {
        sector,
        sensitivityPct: -3.2,
        rationale: "Illustrative scenario assumption: long-duration equity multiples modeled as sensitive to higher US yields.",
      };
    }
    if (s.includes("financial") || s.includes("bank")) {
      return {
        sector,
        sensitivityPct: -2.1,
        rationale: "Illustrative scenario assumption: global rate repricing modeled as foreign-flow headwind.",
      };
    }
    if (s.includes("consumer staples") || s.includes("utilities") || s.includes("pharma")) {
      return {
        sector,
        sensitivityPct: 0.6,
        rationale: "Illustrative scenario assumption: defensive domestic cash-flow sectors modeled as lower rate sensitivity.",
      };
    }
    if (s.includes("metal")) {
      return {
        sector,
        sensitivityPct: -1.9,
        rationale: "Illustrative scenario assumption: stronger USD & global growth tightening modeled as metals headwind.",
      };
    }
    return {
      sector,
      sensitivityPct: -1.3,
      rationale: "Illustrative scenario assumption: broad equity discount-rate sensitivity.",
    };
  }

  // NIFTY_DOWN_5
  if (s.includes("consumer staples") || s.includes("pharma") || s.includes("utilities")) {
    return {
      sector,
      sensitivityPct: -2.6,
      rationale: "Illustrative scenario assumption (static defensive tier, not computed empirical beta): modeled with muted index drawdown sensitivity.",
    };
  }
  if (key === "MCX:GOLD") {
    return {
      sector,
      sensitivityPct: 1.5,
      rationale: "Illustrative scenario assumption: bullion modeled as defensive offset during equity drawdowns.",
    };
  }
  if (s.includes("metal") || s.includes("financial") || s.includes("conglomerate") || key === "NSE:INDIGO") {
    return {
      sector,
      sensitivityPct: -6.4,
      rationale: "Illustrative scenario assumption (static cyclical tier, not computed empirical beta): modeled with amplified broad-index drawdown sensitivity.",
    };
  }
  return {
    sector,
    sensitivityPct: -4.8,
    rationale: "Illustrative scenario assumption (static benchmark tier, not computed empirical beta): modeled near broad Nifty 50 drawdown.",
  };
}

const STRESS_SCENARIO_DEFS: readonly {
  id: MacroStressScenarioId;
  label: string;
  shockBadge: string;
}[] = [
  { id: "CRUDE_UP_15", label: "Crude Oil Spike", shockBadge: "Crude +15%" },
  { id: "USDINR_UP_3", label: "Rupee Depreciation", shockBadge: "USDINR +3%" },
  {
    id: "US10Y_UP_50BPS",
    label: "US Yield Repricing",
    shockBadge: "US 10Y +50bps",
  },
  { id: "NIFTY_DOWN_5", label: "Broad Equity Drawdown", shockBadge: "Nifty -5%" },
];

/**
 * Computes educational 1-tap Macro Stress Sliders for private My Portfolio.
 * Uses illustrative static sector assumptions (not empirical regression betas)
 * to highlight which holdings may CUSHION vs AMPLIFY each macro shock.
 */
export function computeMacroStressScenarios(
  holdings: readonly PortfolioHoldingWeightInput[],
): MacroStressScenarioReport[] {
  const positive = holdings
    .filter(
      (h) =>
        typeof h.symbol === "string" &&
        h.symbol.trim().length > 0 &&
        Number.isFinite(h.basis) &&
        h.basis > 0,
    )
    .map((h) => ({ symbol: h.symbol.trim().toUpperCase(), basis: h.basis }));

  const totalBasis = positive.reduce((s, h) => s + h.basis, 0);
  if (positive.length === 0 || totalBasis <= 0) {
    return STRESS_SCENARIO_DEFS.map((def) => ({
      id: def.id,
      label: def.label,
      shockBadge: def.shockBadge,
      assumptionBasis: "ILLUSTRATIVE_STATIC_SCENARIO" as const,
      portfolioImpactPct: 0,
      cushionCount: 0,
      amplifyCount: 0,
      holdings: [],
      disclaimer: PORTFOLIO_RISK_DISCLAIMER,
    }));
  }

  return STRESS_SCENARIO_DEFS.map((def) => {
    let weightedImpact = 0;
    let cushionCount = 0;
    let amplifyCount = 0;
    const rows: MacroStressHoldingImpact[] = positive.map((h) => {
      const weight = h.basis / totalBasis;
      const weightPct = round2(weight * 100);
      const sens = holdingSensitivityForScenario(h.symbol, def.id);
      weightedImpact += weight * sens.sensitivityPct;
      const stance: "CUSHION" | "AMPLIFY" | "NEUTRAL" =
        def.id === "NIFTY_DOWN_5"
          ? sens.sensitivityPct >= -3.2
            ? "CUSHION"
            : sens.sensitivityPct <= -5.5
              ? "AMPLIFY"
              : "NEUTRAL"
          : sens.sensitivityPct >= 0.4
            ? "CUSHION"
            : sens.sensitivityPct <= -1.5
              ? "AMPLIFY"
              : "NEUTRAL";
      if (stance === "CUSHION") cushionCount += 1;
      if (stance === "AMPLIFY") amplifyCount += 1;
      return {
        symbol: h.symbol,
        shortSymbol: h.symbol.replace(/^NSE:/, ""),
        sector: sens.sector,
        weightPct,
        stance,
        sensitivityPct: sens.sensitivityPct,
        rationale: sens.rationale,
      };
    });

    rows.sort((a, b) => a.sensitivityPct - b.sensitivityPct);
    return {
      id: def.id,
      label: def.label,
      shockBadge: def.shockBadge,
      assumptionBasis: "ILLUSTRATIVE_STATIC_SCENARIO" as const,
      portfolioImpactPct: round2(weightedImpact),
      cushionCount,
      amplifyCount,
      holdings: rows,
      disclaimer: PORTFOLIO_RISK_DISCLAIMER,
    };
  });
}
