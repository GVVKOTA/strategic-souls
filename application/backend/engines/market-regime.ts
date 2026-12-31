/**
 * Strategic Souls — Phase 5.1 4-State Market Regime Engine & 5.5 Silent Money Rotation Matrix.
 * Pure deterministic TypeScript math over D1 `eod_indicators` rows.
 * Zero synthetic fabrication: returns honest INSUFFICIENT state when EOD data is absent.
 */
import type { EodIndicatorRow } from "./eod-indicators";

export type MarketRegimeState = "EXPANSION" | "ROTATION" | "CHOP" | "STRESS";

export type MarketRegimeSnapshot = {
  readonly status: "READY" | "INSUFFICIENT";
  readonly tradeDate: string | null;
  readonly regimeState: MarketRegimeState | null;
  readonly badgeLabel: string;
  readonly pctAboveEma20: number | null;
  readonly pctAboveEma50: number | null;
  readonly medianAtrPct: number | null;
  readonly atrExpansionRatio: number | null;
  readonly breadthThrust5d: number | null;
  readonly volatilityProxyMode?: "OHLC_ATR14" | "CLOSE_RANGE_PROXY" | "MIXED_PROXY";
  readonly universeCount: number;
  readonly summaryText: string;
};

export type RotationQuadrant =
  | "ROTATING_IN"
  | "LEADING"
  | "EXTENDED"
  | "LAGGARD";

export type RotationSectorNode = {
  readonly sectorKey: string;
  readonly label: string;
  readonly quadrant: RotationQuadrant;
  readonly quadrantLabel: string;
  readonly breadthThrust5d: number;
  readonly rs20dVsNifty: number;
  readonly pctAboveEma20: number | null;
  readonly stockCount: number;
  readonly leaders: readonly string[];
};

export type SilentMoneyRotationMatrix = {
  readonly status: "READY" | "INSUFFICIENT";
  readonly tradeDate: string | null;
  readonly universeCount: number;
  readonly sectors: readonly RotationSectorNode[];
  readonly note: string;
};

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function median(values: readonly number[]): number | null {
  const clean = values
    .filter((v) => Number.isFinite(v))
    .sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 1
    ? clean[mid]
    : (clean[mid - 1] + clean[mid]) / 2;
}

/**
 * Computes the deterministic 4-state Nifty 50 Market Regime from precomputed `eod_indicators`:
 * - STRESS: breadth breakdown (`% > EMA50 < 35%` OR median ATR% > 3.0% with ATR expansion > 1.25)
 * - EXPANSION: broad participation (`% > EMA20 >= 62%` AND `% > EMA50 >= 60%` AND 5D thrust >= 0)
 * - ROTATION: healthy structural trend (`% > EMA50 >= 48%`) with selective sector leadership
 * - CHOP: mixed/rangebound tape between stress and trend thresholds
 */
export function computeMarketRegimeFromIndicators(
  latestRows: readonly EodIndicatorRow[],
  priorRows: readonly EodIndicatorRow[] = [],
): MarketRegimeSnapshot {
  const valid = latestRows.filter(
    (r): r is EodIndicatorRow & { close: number } =>
      typeof r.close === "number" && Number.isFinite(r.close) && r.close > 0,
  );
  if (valid.length < 10) {
    return {
      status: "INSUFFICIENT",
      tradeDate: valid[0]?.tradeDate ?? null,
      regimeState: null,
      badgeLabel: "Regime · Insufficient EOD data",
      pctAboveEma20: null,
      pctAboveEma50: null,
      medianAtrPct: null,
      atrExpansionRatio: null,
      breadthThrust5d: null,
      universeCount: valid.length,
      summaryText:
        "Insufficient verified EOD data in D1 to classify the current Nifty 50 regime.",
    };
  }

  let ema20Total = 0;
  let ema20Above = 0;
  let ema50Total = 0;
  let ema50Above = 0;
  const atrPcts: number[] = [];
  const rs5dVals: number[] = [];

  for (const r of valid) {
    if (r.ema20 !== null && Number.isFinite(r.ema20)) {
      ema20Total += 1;
      if (r.close > r.ema20) ema20Above += 1;
    }
    if (r.ema50 !== null && Number.isFinite(r.ema50)) {
      ema50Total += 1;
      if (r.close > r.ema50) ema50Above += 1;
    }
    if (r.atrPct !== null && Number.isFinite(r.atrPct) && r.atrPct > 0) {
      atrPcts.push(r.atrPct);
    }
    if (r.rs5dVsNifty !== null && Number.isFinite(r.rs5dVsNifty)) {
      rs5dVals.push(r.rs5dVsNifty);
    }
  }

  const ema20TotalCheck = ema20Total;
  const ema50TotalCheck = ema50Total;
  const pctAboveEma20 =
    ema20TotalCheck > 0 ? round2((ema20Above / ema20TotalCheck) * 100) : null;
  const pctAboveEma50 =
    ema50TotalCheck > 0 ? round2((ema50Above / ema50TotalCheck) * 100) : null;
  const medianAtrPctRaw = median(atrPcts);
  const medianAtrPct =
    medianAtrPctRaw !== null ? round2(medianAtrPctRaw) : null;

  const tradeDate =
    valid.reduce(
      (latest, r) => (r.tradeDate > latest ? r.tradeDate : latest),
      valid[0].tradeDate,
    ) || null;
  const allCloseOnly = valid.every((r) => !r.ohlcComplete);
  const anyCloseOnly = valid.some((r) => !r.ohlcComplete);
  const volatilityProxyMode = allCloseOnly
    ? ("CLOSE_RANGE_PROXY" as const)
    : anyCloseOnly
      ? ("MIXED_PROXY" as const)
      : ("OHLC_ATR14" as const);
  const isCloseRangeProxy = anyCloseOnly;

  // Never substitute silent defaults (50 / 1.8) when core EMA20, EMA50, or volatility inputs are absent.
  if (
    pctAboveEma20 === null ||
    pctAboveEma50 === null ||
    medianAtrPct === null ||
    ema20TotalCheck < 10 ||
    ema50TotalCheck < 10 ||
    atrPcts.length < 10
  ) {
    return {
      status: "INSUFFICIENT",
      tradeDate,
      regimeState: null,
      badgeLabel: "Regime · Insufficient EOD data",
      pctAboveEma20,
      pctAboveEma50,
      medianAtrPct,
      atrExpansionRatio: null,
      breadthThrust5d: null,
      volatilityProxyMode,
      universeCount: valid.length,
      summaryText:
        "Insufficient EOD indicator history (EMA20, EMA50, and 14D range) in D1 to classify the Nifty 50 regime.",
    };
  }

  // Prior ATR% and prior % > EMA20 from a true 5-session lookback snapshot (never synthesized from 1-day RS)
  const priorValid = priorRows.filter(
    (r): r is EodIndicatorRow & { close: number } =>
      typeof r.close === "number" && Number.isFinite(r.close) && r.close > 0,
  );
  const priorAtrMedian = median(
    priorValid
      .map((r) => r.atrPct)
      .filter((v): v is number => v !== null && Number.isFinite(v) && v > 0),
  );
  const atrExpansionRatio =
    medianAtrPctRaw !== null && priorAtrMedian !== null && priorAtrMedian > 0
      ? round2(medianAtrPctRaw / priorAtrMedian)
      : null;

  let breadthThrust5d: number | null = null;
  if (priorValid.length >= 10) {
    let pEma20Total = 0;
    let pEma20Above = 0;
    for (const r of priorValid) {
      if (r.ema20 !== null && Number.isFinite(r.ema20)) {
        pEma20Total += 1;
        if (r.close > r.ema20) pEma20Above += 1;
      }
    }
    if (pEma20Total >= 10) {
      breadthThrust5d = round2(pctAboveEma20 - (pEma20Above / pEma20Total) * 100);
    }
  }

  const b20 = pctAboveEma20;
  const b50 = pctAboveEma50;
  const atr = medianAtrPct;
  const atrExp = atrExpansionRatio;
  const thrust = breadthThrust5d;

  let regimeState: MarketRegimeState = "CHOP";
  if (
    b50 < 35 ||
    (b20 < 28 && atr >= 2.4) ||
    (atr >= 3.2 && atrExp !== null && atrExp >= 1.25)
  ) {
    regimeState = "STRESS";
  } else if (
    b20 >= 62 &&
    b50 >= 60 &&
    (thrust === null || thrust >= -2) &&
    atr < 3.0
  ) {
    regimeState = "EXPANSION";
  } else if (b50 >= 48 && (b20 >= 42 || (thrust !== null && thrust > 4))) {
    regimeState = "ROTATION";
  } else {
    regimeState = "CHOP";
  }

  const volLabel = isCloseRangeProxy
    ? `median 14D close-range proxy ${atr.toFixed(2)}%`
    : `median ATR ${atr.toFixed(2)}%`;
  const thrustSuffix =
    thrust !== null
      ? `, 5D breadth thrust ${thrust >= 0 ? "+" : ""}${thrust.toFixed(1)}%`
      : "";

  const summaryByState: Record<MarketRegimeState, string> = {
    EXPANSION: `Broad Nifty 50 participation (${b20.toFixed(0)}% > EMA20, ${b50.toFixed(0)}% > EMA50, ${volLabel}).`,
    ROTATION: `Selective sector leadership (${b50.toFixed(0)}% > EMA50, ${b20.toFixed(0)}% > EMA20${thrustSuffix}).`,
    CHOP: `Mixed rangebound breadth (${b20.toFixed(0)}% > EMA20, ${b50.toFixed(0)}% > EMA50, ${volLabel}).`,
    STRESS: `Elevated volatility & contracted breadth (${b50.toFixed(0)}% > EMA50, ${volLabel}).`,
  };

  return {
    status: "READY",
    tradeDate,
    regimeState,
    badgeLabel: `Regime · ${regimeState}`,
    pctAboveEma20,
    pctAboveEma50,
    medianAtrPct,
    atrExpansionRatio,
    breadthThrust5d,
    volatilityProxyMode,
    universeCount: valid.length,
    summaryText: summaryByState[regimeState],
  };
}

function mapRawSectorToFilterBucket(rawSector: string): {
  sectorKey: string;
  label: string;
} {
  const s = rawSector.toLowerCase();
  if (s === "it" || s.includes("information technology") || /\bit\b/.test(s)) {
    return { sectorKey: "it", label: "Nifty IT" };
  }
  if (s.includes("financial") || s.includes("bank")) {
    return { sectorKey: "banking-fin", label: "Banking & Financials" };
  }
  if (s.includes("pharma") || s.includes("healthcare")) {
    return { sectorKey: "pharma", label: "Pharma & Healthcare" };
  }
  if (s.includes("metal") || s.includes("mining")) {
    return { sectorKey: "metals", label: "Metals & Mining" };
  }
  if (s.includes("auto")) {
    return { sectorKey: "auto", label: "Automobile" };
  }
  if (s.includes("energy") || s.includes("oil") || s.includes("utilities") || s.includes("aviation")) {
    return { sectorKey: "energy", label: "Energy & Utilities" };
  }
  if (s.includes("consumer") || s.includes("fmcg")) {
    return { sectorKey: "fmcg", label: "Consumer & Staples" };
  }
  return { sectorKey: "infra", label: "Infra, Telecom & Defence" };
}

const QUADRANT_LABELS: Readonly<Record<RotationQuadrant, string>> = {
  ROTATING_IN: "Rotating In",
  LEADING: "Leading",
  EXTENDED: "Extended",
  LAGGARD: "Laggard",
};

/**
 * Computes the 4-quadrant Silent Money Rotation Matrix from precomputed `eod_indicators`:
 * X-axis: 20D Relative Strength vs Nifty 50 (`rs20dVsNifty`)
 * Y-axis: 5D Breadth Thrust (`rs5dVsNifty` sector mean)
 */
export function computeSilentMoneyRotationMatrix(
  latestRows: readonly EodIndicatorRow[],
): SilentMoneyRotationMatrix {
  const valid = latestRows.filter(
    (r): r is EodIndicatorRow & { close: number } =>
      typeof r.close === "number" && Number.isFinite(r.close) && r.close > 0,
  );
  if (valid.length < 10) {
    return {
      status: "INSUFFICIENT",
      tradeDate: valid[0]?.tradeDate ?? null,
      universeCount: valid.length,
      sectors: [],
      note: "Insufficient verified EOD indicator rows in D1 to populate the Silent Money Rotation Matrix.",
    };
  }

  const groups = new Map<
    string,
    { label: string; rows: EodIndicatorRow[] }
  >();
  for (const r of valid) {
    const bucket = mapRawSectorToFilterBucket(r.sector);
    const existing = groups.get(bucket.sectorKey);
    if (existing) {
      existing.rows.push(r);
    } else {
      groups.set(bucket.sectorKey, { label: bucket.label, rows: [r] });
    }
  }

  const sectors: RotationSectorNode[] = [];
  for (const [sectorKey, { label, rows }] of groups.entries()) {
    const rs5 = rows
      .map((r) => r.rs5dVsNifty)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const rs20 = rows
      .map((r) => r.rs20dVsNifty)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const ema20Rows = rows.filter(
      (r) => r.ema20 !== null && Number.isFinite(r.ema20),
    );
    // Skip sectors lacking genuine 5D/20D relative-strength history instead of fabricating 0%.
    if (rs5.length === 0 || rs20.length === 0) continue;
    const breadthThrust5d = round2(
      rs5.reduce((a, b) => a + b, 0) / rs5.length,
    );
    const rs20dVsNifty = round2(
      rs20.reduce((a, b) => a + b, 0) / rs20.length,
    );
    const pctAboveEma20 =
      ema20Rows.length > 0
        ? round2(
            (ema20Rows.filter((r) => r.close !== null && r.close > (r.ema20 ?? 0)).length /
              ema20Rows.length) *
              100,
          )
        : null;

    let quadrant: RotationQuadrant;
    if (rs20dVsNifty >= 0 && breadthThrust5d >= 0) {
      quadrant = "LEADING";
    } else if (rs20dVsNifty < 0 && breadthThrust5d > 0) {
      quadrant = "ROTATING_IN";
    } else if (rs20dVsNifty >= 0 && breadthThrust5d < 0) {
      quadrant = "EXTENDED";
    } else {
      quadrant = "LAGGARD";
    }

    const leaders = [...rows]
      .sort((a, b) => (b.rs5dVsNifty ?? -99) - (a.rs5dVsNifty ?? -99))
      .slice(0, 2)
      .map((r) => r.symbol.replace(/^NSE:/, ""));

    sectors.push({
      sectorKey,
      label,
      quadrant,
      quadrantLabel: QUADRANT_LABELS[quadrant],
      breadthThrust5d,
      rs20dVsNifty,
      pctAboveEma20,
      stockCount: rows.length,
      leaders,
    });
  }

  const order: Record<RotationQuadrant, number> = {
    ROTATING_IN: 0,
    LEADING: 1,
    EXTENDED: 2,
    LAGGARD: 3,
  };
  sectors.sort(
    (a, b) =>
      order[a.quadrant] - order[b.quadrant] ||
      b.breadthThrust5d - a.breadthThrust5d,
  );

  const tradeDate =
    valid.reduce(
      (latest, r) => (r.tradeDate > latest ? r.tradeDate : latest),
      valid[0].tradeDate,
    ) || null;

  return {
    status: "READY",
    tradeDate,
    universeCount: valid.length,
    sectors,
    note: "Educational relative-strength map computed strictly from D1 EOD indicators (5D Breadth Thrust vs 20D RS vs Nifty 50). Not investment advice.",
  };
}
