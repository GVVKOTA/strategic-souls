/**
 * Strategic Souls — Deterministic Composite Signal Strength Score (0–100),
 * Technical Caution Checks & Asset Modal Technical Snapshot.
 *
 * Strictly educational / descriptive quantitative analysis — 100% SEBI-compliant.
 * Handles close-only IndianAPI data honestly (labels "20D Close Range" when O/H/L absent,
 * re-normalizes remaining factor weights cleanly with zero NaN when volume is absent).
 */

export type SignalScoreBreakdown = {
  /** Rule Trigger Strength & Freshness (0–30 pts base weight) */
  triggerStrength: number;
  /** Volume Confirmation vs 20D avg (0–25 pts base weight; null when volume unavailable) */
  volumeConfirmation: number | null;
  /** Trend Alignment vs EMA 20 & EMA 50 (0–25 pts base weight) */
  trendAlignment: number;
  /** Overhead Room to 20D Resistance (0–20 pts base weight) */
  overheadRoom: number;
  /** True when volume was absent and remaining 75 pts were re-normalized to 0–100 */
  volumeRenormalized?: boolean;
};

export type SignalCautionTag =
  | "Near Resistance (<2% room)"
  | "Low Volume (<0.8x avg)"
  | "Stretched RSI (>75)"
  | "Below 50 EMA (Counter-trend)";

export type SignalAnalysis = {
  /** Composite Signal Strength Score (0–100 integer) */
  score: number;
  breakdown: SignalScoreBreakdown;
  cautions: SignalCautionTag[];
  cleanTrendVolume: boolean;
  summaryLine: string;
  resistanceRoomPct: number | null;
  supportCushionPct: number | null;
  hasOhlc: boolean;
  rangeLabel: "20D Range" | "20D Close Range";
};

export type SignalMetricInput = {
  close?: number | null;
  changePct?: number | null;
  volRatio?: number | null;
  rsi14?: number | null;
  ema20?: number | null;
  ema50?: number | null;
  sma50?: number | null;
  distEma20Pct?: number | null;
  high20?: number | null;
  low20?: number | null;
  rangePosPct?: number | null;
  hasOhlc?: boolean | null;
};

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

function num(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function plainEnglishTrigger(formula: string, m: SignalMetricInput): string {
  const f = formula.toLowerCase();
  const emaMatch = /crossesabove\(\s*close\s*,\s*ema\(\s*close\s*,\s*(\d+)\s*\)\s*\)/i.exec(formula);
  if (emaMatch) return `Crossed above EMA(${emaMatch[1]})`;
  const smaMatch = /crossesabove\(\s*close\s*,\s*sma\(\s*close\s*,\s*(\d+)\s*\)\s*\)/i.exec(formula);
  if (smaMatch) return `Crossed above SMA(${smaMatch[1]})`;
  if (/crossesabove\(\s*macd\(/i.test(f)) return "MACD crossed above signal";
  if (/crossesbelow\(\s*macd\(/i.test(f)) return "MACD crossed below signal";
  const rsiLt = /rsi\(\s*close\s*,\s*(\d+)\s*\)\s*<=?\s*(\d+(?:\.\d+)?)/i.exec(formula);
  if (rsiLt) return `RSI(${rsiLt[1]}) below ${rsiLt[2]}`;
  const rsiGt = /rsi\(\s*close\s*,\s*(\d+)\s*\)\s*>=?\s*(\d+(?:\.\d+)?)/i.exec(formula);
  if (rsiGt) return `RSI(${rsiGt[1]}) above ${rsiGt[2]}`;
  if (/volume\s*>=?\s*.*sma\(\s*volume/i.test(f)) {
    const mult = /\*\s*(\d+(?:\.\d+)?)/.exec(f);
    return mult ? `Volume surge ≥ ${mult[1]}x 20D avg` : "Volume expansion above avg";
  }
  const aboveEma = /close\s*>=?\s*ema\(\s*close\s*,\s*(\d+)\s*\)/i.exec(formula);
  if (aboveEma) return `Trading above EMA(${aboveEma[1]})`;
  const aboveSma = /close\s*>=?\s*sma\(\s*close\s*,\s*(\d+)\s*\)/i.exec(formula);
  if (aboveSma) return `Trading above SMA(${aboveSma[1]})`;
  if (/drawpattern/i.test(f)) return "Chart pattern match";
  const chg = num(m.changePct);
  if (chg !== null) {
    return chg >= 0 ? `Matched rule (+${chg.toFixed(2)}% 1D)` : `Matched rule (${chg.toFixed(2)}% 1D)`;
  }
  return "Matched active scan rule";
}

export function computeSignalAnalysis(
  metrics: SignalMetricInput | null | undefined,
  formula: string = "",
): SignalAnalysis {
  const m = metrics ?? {};
  const close = num(m.close);
  const changePct = num(m.changePct);
  const volRatio = num(m.volRatio);
  const rsi14 = num(m.rsi14);
  const ema20 = num(m.ema20);
  const ema50 = num(m.ema50) ?? num(m.sma50);
  const distEma20 = num(m.distEma20Pct);
  const high20 = num(m.high20);
  const low20 = num(m.low20);
  const hasOhlc = m.hasOhlc === true;
  const f = formula.toLowerCase();

  // 1. Rule Trigger Strength & Freshness (0–30 pts)
  let triggerStrength = 16;
  const isOversoldRule = /rsi\([^)]*\)\s*<=?\s*[234]\d/.test(f);
  const isVolRule = /volume\s*>=?/.test(f);
  if (isOversoldRule && rsi14 !== null) {
    triggerStrength = Math.round(clamp(16 + (32 - rsi14) * 0.9, 10, 30));
  } else if (isVolRule && volRatio !== null) {
    const moveBoost = changePct !== null && changePct > 0 ? Math.min(8, changePct * 2) : 0;
    triggerStrength = Math.round(clamp(12 + Math.min(volRatio, 3) * 4 + moveBoost, 10, 30));
  } else if (changePct !== null) {
    const distBonus =
      distEma20 !== null && distEma20 > 0 && distEma20 <= 4
        ? 6
        : distEma20 !== null && distEma20 > 4 && distEma20 <= 8
          ? 3
          : 0;
    const moveScore = clamp(14 + changePct * 2.4, 6, 24);
    triggerStrength = Math.round(clamp(moveScore + distBonus, 6, 30));
  }

  // 2. Volume Confirmation (0–25 pts; null when volume is absent so remaining 75 pts re-normalize cleanly)
  let volumeConfirmation: number | null = null;
  if (volRatio !== null && volRatio > 0) {
    if (volRatio >= 2.2) volumeConfirmation = 25;
    else if (volRatio >= 1.5) volumeConfirmation = Math.round(19 + ((volRatio - 1.5) / 0.7) * 6);
    else if (volRatio >= 1.0) volumeConfirmation = Math.round(13 + ((volRatio - 1.0) / 0.5) * 6);
    else if (volRatio >= 0.8) volumeConfirmation = Math.round(9 + ((volRatio - 0.8) / 0.2) * 4);
    else volumeConfirmation = Math.round(clamp(volRatio * 10, 2, 8));
  }

  // 3. Trend Alignment (price vs EMA 20 & EMA 50) (0–25 pts)
  let trendAlignment = 13;
  if (close !== null && ema20 !== null && ema50 !== null) {
    const above20 = close > ema20;
    const above50 = close > ema50;
    const alignedStack = ema20 > ema50;
    if (above20 && above50 && alignedStack) trendAlignment = 25;
    else if (above20 && above50) trendAlignment = 21;
    else if (above20 || above50) trendAlignment = 13;
    else trendAlignment = 5;
  } else if (close !== null && ema20 !== null) {
    trendAlignment = close > ema20 ? 20 : 8;
  }

  // 4. Overhead Room (distance to 20D resistance / 20D close high) (0–20 pts)
  let resistanceRoomPct: number | null = null;
  let supportCushionPct: number | null = null;
  let overheadRoom = 12;
  if (close !== null && close > 0 && high20 !== null && high20 > 0) {
    resistanceRoomPct = Math.round(((high20 - close) / close) * 1000) / 10;
    if (resistanceRoomPct < 1) overheadRoom = 4;
    else if (resistanceRoomPct < 2) overheadRoom = 7;
    else if (resistanceRoomPct < 4) overheadRoom = 13;
    else if (resistanceRoomPct < 8) overheadRoom = 17;
    else overheadRoom = 20;
  }
  if (close !== null && close > 0 && low20 !== null && low20 > 0) {
    supportCushionPct = Math.round(((close - low20) / close) * 1000) / 10;
  }

  // Re-normalize remaining 75 pts cleanly to 0–100 when volume is absent (zero NaN / zero divide-by-zero)
  const volumeRenormalized = volumeConfirmation === null;
  const rawScore = volumeRenormalized
    ? ((triggerStrength + trendAlignment + overheadRoom) / 75) * 100
    : triggerStrength + volumeConfirmation! + trendAlignment + overheadRoom;
  const score = Math.round(clamp(rawScore, 0, 100));

  const cautions: SignalCautionTag[] = [];
  if (resistanceRoomPct !== null && resistanceRoomPct < 2) {
    cautions.push("Near Resistance (<2% room)");
  }
  if (volRatio !== null && volRatio < 0.8) {
    cautions.push("Low Volume (<0.8x avg)");
  }
  if (rsi14 !== null && rsi14 > 75) {
    cautions.push("Stretched RSI (>75)");
  }
  const belowEma50 = close !== null && ema50 !== null && close < ema50;
  if (belowEma50) {
    cautions.push("Below 50 EMA (Counter-trend)");
  }

  const cleanTrendVolume =
    cautions.length === 0 &&
    volRatio !== null &&
    volRatio >= 1.2 &&
    close !== null &&
    ema50 !== null &&
    close > ema50;

  const summaryParts: string[] = [plainEnglishTrigger(formula, m)];
  summaryParts.push(volRatio !== null ? `Vol ${volRatio.toFixed(1)}x avg` : "Vol: N/A");
  if (rsi14 !== null) summaryParts.push(`RSI ${Math.round(rsi14)}`);

  return {
    score,
    breakdown: {
      triggerStrength,
      volumeConfirmation,
      trendAlignment,
      overheadRoom,
      volumeRenormalized,
    },
    cautions,
    cleanTrendVolume,
    summaryLine: summaryParts.join(" · "),
    resistanceRoomPct,
    supportCushionPct,
    hasOhlc,
    rangeLabel: hasOhlc ? "20D Range" : "20D Close Range",
  };
}

export type AssetTechnicalSnapshot = {
  trend: {
    label: "Bullish" | "Neutral" | "Bearish" | "Warming";
    tone: "pos" | "neutral" | "neg";
    detail: string;
  };
  momentum: {
    rsi14: number | null;
    label: "Oversold" | "Neutral" | "Strong" | "Overbought" | "Warming";
    tone: "pos" | "neutral" | "warn" | "neg";
  };
  volume: {
    ratio: number | null;
    label: string;
    tone: "pos" | "neutral" | "warn";
  };
  range20d: {
    supportPct: number | null;
    resistancePct: number | null;
    low20: number | null;
    high20: number | null;
    hasOhlc: boolean;
    title: "20D Range" | "20D Close Range";
    label: string;
  };
};

export function computeAssetTechnicalSnapshot(
  bars: readonly {
    close: number;
    high?: number | null;
    low?: number | null;
    volume?: number | null;
  }[],
): AssetTechnicalSnapshot {
  const valid = bars.filter(
    (b) => typeof b.close === "number" && Number.isFinite(b.close) && b.close > 0,
  );
  const n = valid.length;
  const closes = valid.map((b) => b.close);
  const latest = n > 0 ? closes[n - 1] : null;
  const hasOhlc = valid.some(
    (b) =>
      typeof b.high === "number" &&
      Number.isFinite(b.high) &&
      typeof b.low === "number" &&
      Number.isFinite(b.low) &&
      b.high > 0 &&
      b.low > 0,
  );

  const calcEma = (period: number): number | null => {
    if (n < period) return null;
    let e = 0;
    for (let i = 0; i < period; i++) e += closes[i];
    e /= period;
    const alpha = 2 / (period + 1);
    for (let i = period; i < n; i++) e = alpha * closes[i] + (1 - alpha) * e;
    return e;
  };

  const ema20 = calcEma(20);
  const ema50 = calcEma(50);

  let trend: AssetTechnicalSnapshot["trend"] = {
    label: "Warming",
    tone: "neutral",
    detail: "Need 20+ sessions",
  };
  if (latest !== null && ema20 !== null && ema50 !== null) {
    if (latest > ema20 && latest > ema50) {
      trend = { label: "Bullish", tone: "pos", detail: "Above EMA 20 & 50" };
    } else if (latest < ema20 && latest < ema50) {
      trend = { label: "Bearish", tone: "neg", detail: "Below EMA 20 & 50" };
    } else {
      trend = { label: "Neutral", tone: "neutral", detail: "Between EMA 20 & 50" };
    }
  } else if (latest !== null && ema20 !== null) {
    trend =
      latest > ema20
        ? { label: "Bullish", tone: "pos", detail: "Above EMA 20" }
        : latest < ema20
          ? { label: "Bearish", tone: "neg", detail: "Below EMA 20" }
          : { label: "Neutral", tone: "neutral", detail: "At EMA 20" };
  }

  let rsi14: number | null = null;
  if (n >= 15) {
    let gain = 0;
    let loss = 0;
    for (let i = 1; i <= 14; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff > 0) gain += diff;
      else loss += -diff;
    }
    gain /= 14;
    loss /= 14;
    for (let i = 15; i < n; i++) {
      const diff = closes[i] - closes[i - 1];
      gain = (gain * 13 + Math.max(diff, 0)) / 14;
      loss = (loss * 13 + Math.max(-diff, 0)) / 14;
    }
    const rawRsi =
      gain === 0 && loss === 0 ? 50 : loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    rsi14 = Math.round(rawRsi * 10) / 10;
  }

  const momentum: AssetTechnicalSnapshot["momentum"] =
    rsi14 === null
      ? { rsi14: null, label: "Warming", tone: "neutral" }
      : rsi14 < 30
        ? { rsi14, label: "Oversold", tone: "pos" }
        : rsi14 > 75
          ? { rsi14, label: "Overbought", tone: "warn" }
          : rsi14 >= 60
            ? { rsi14, label: "Strong", tone: "pos" }
            : { rsi14, label: "Neutral", tone: "neutral" };

  let latestVol: number | null = null;
  for (let i = n - 1; i >= Math.max(0, n - 5); i--) {
    const v = valid[i].volume;
    if (typeof v === "number" && Number.isFinite(v) && v > 0) {
      latestVol = v;
      break;
    }
  }
  let volRatio: number | null = null;
  if (latestVol !== null && n >= 10) {
    let sum = 0;
    let count = 0;
    for (let i = Math.max(0, n - 20); i < n; i++) {
      const v = valid[i].volume;
      if (typeof v === "number" && Number.isFinite(v) && v > 0) {
        sum += v;
        count++;
      }
    }
    if (count >= 5 && sum > 0) {
      volRatio = Math.round((latestVol / (sum / count)) * 10) / 10;
    }
  }
  const volume: AssetTechnicalSnapshot["volume"] =
    volRatio === null
      ? { ratio: null, label: "Vol: N/A", tone: "neutral" }
      : {
          ratio: volRatio,
          label: `${volRatio.toFixed(1)}x avg`,
          tone: volRatio >= 1.2 ? "pos" : volRatio < 0.8 ? "warn" : "neutral",
        };

  let low20: number | null = null;
  let high20: number | null = null;
  let supportPct: number | null = null;
  let resistancePct: number | null = null;
  if (n >= 5 && latest !== null && latest > 0) {
    const windowSlice = valid.slice(-Math.min(20, n));
    let minL = Infinity;
    let maxH = -Infinity;
    for (const bar of windowSlice) {
      const l =
        hasOhlc && typeof bar.low === "number" && Number.isFinite(bar.low) && bar.low > 0
          ? bar.low
          : bar.close;
      const h =
        hasOhlc && typeof bar.high === "number" && Number.isFinite(bar.high) && bar.high > 0
          ? bar.high
          : bar.close;
      if (l < minL) minL = l;
      if (h > maxH) maxH = h;
    }
    if (Number.isFinite(minL) && Number.isFinite(maxH)) {
      low20 = Math.round(minL * 100) / 100;
      high20 = Math.round(maxH * 100) / 100;
      const rawSup = Math.round(((latest - minL) / latest) * 1000) / 10;
      const rawRes = Math.round(((maxH - latest) / latest) * 1000) / 10;
      supportPct = Math.abs(rawSup) < 0.05 ? 0 : rawSup;
      resistancePct = Math.abs(rawRes) < 0.05 ? 0 : rawRes;
    }
  }

  const rangeLabel =
    supportPct !== null && resistancePct !== null
      ? `${supportPct === 0 ? "0.0%" : `+${supportPct.toFixed(1)}%`} low · ${resistancePct.toFixed(1)}% high`
      : "—";

  return {
    trend,
    momentum,
    volume,
    range20d: {
      supportPct,
      resistancePct,
      low20,
      high20,
      hasOhlc,
      title: hasOhlc ? "20D Range" : "20D Close Range",
      label: rangeLabel,
    },
  };
}
