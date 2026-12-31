/**
 * Strategic Souls — Deterministic Composite Signal Strength Score (0–100),
 * Technical Caution Checks & Asset Modal Technical Snapshot.
 *
 * Strictly educational / descriptive quantitative analysis — 100% SEBI-compliant.
 * Handles close-only IndianAPI data honestly (labels "20D Close Range" when O/H/L absent,
 * re-normalizes remaining factor weights cleanly with zero NaN when volume is absent).
 */

export type SignalScoreBreakdown = {
  /** 40% — Rule Conviction & Indicator Extremity (0–40 pts base weight) */
  triggerStrength: number;
  /** 30% — Volume Confirmation vs 20D avg (0–30 pts base weight; null when volume unavailable) */
  volumeConfirmation: number | null;
  /** Trend Alignment sub-score vs EMA 20 & EMA 50 (0–18 pts; part of 30% Range & Trend) */
  trendAlignment: number;
  /** 20D Range & Overhead Room sub-score (0–12 pts; part of 30% Range & Trend) */
  overheadRoom: number;
  /** 30% — Combined 20-Day Range & Trend Alignment (trendAlignment + overheadRoom, 0–30 pts) */
  rangeTrendAlignment: number;
  /** True when volume was absent and remaining 70 pts were re-normalized to 0–100 */
  volumeRenormalized?: boolean;
};

export type SignalCautionTag =
  | "Near Resistance (<2% room)"
  | "Low Volume (<0.8x avg)"
  | "Stretched RSI (>75)"
  | "Below 50 EMA (Counter-trend)";

export type SignalAnalysis = {
  /** Data availability status: INSUFFICIENT when all numeric indicator inputs are missing */
  status: "READY" | "INSUFFICIENT";
  /** Composite Signal Alignment Score (0–100 integer, or null when indicator inputs are absent) */
  score: number | null;
  breakdown: SignalScoreBreakdown;
  cautions: SignalCautionTag[];
  cleanTrendVolume: boolean;
  summaryLine: string;
  /** Concise 1-line conviction summary (e.g. "RSI 24.3 · 1.8x Vol") */
  whyRankedLine: string;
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

function unwrapOuterParens(expr: string): string {
  let out = expr.trim();
  while (out.startsWith("(") && out.endsWith(")")) {
    let depth = 0;
    let wraps = true;
    for (let i = 0; i < out.length - 1; i++) {
      if (out[i] === "(") depth++;
      else if (out[i] === ")") depth--;
      if (depth === 0) {
        wraps = false;
        break;
      }
    }
    if (!wraps) break;
    out = out.slice(1, -1).trim();
  }
  return out;
}

function splitTopLevelArgs(inner: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      const part = inner.slice(start, i).trim();
      if (part) parts.push(part);
      start = i + 1;
    }
  }
  const tail = inner.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function splitTopLevelAnd(expr: string): string[] {
  const clean = unwrapOuterParens(expr);
  if (/^all\s*\(/i.test(clean) && clean.endsWith(")")) {
    const openIdx = clean.indexOf("(");
    const args = splitTopLevelArgs(clean.slice(openIdx + 1, -1));
    if (args.length > 0) return args.flatMap(splitTopLevelAnd);
  }
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && /^\s+and\s+/i.test(clean.slice(i))) {
      const match = /^\s+and\s+/i.exec(clean.slice(i));
      if (match) {
        const part = clean.slice(start, i).trim();
        if (part) parts.push(part);
        i += match[0].length - 1;
        start = i + 1;
      }
    }
  }
  if (parts.length > 0) {
    const tail = clean.slice(start).trim();
    if (tail) parts.push(tail);
    return parts.flatMap(splitTopLevelAnd);
  }
  return [clean];
}

function describeSingleClause(clause: string): string | null {
  const clean = unwrapOuterParens(clause);
  const f = clean.toLowerCase();
  if (/^volume\s*>\s*0$/i.test(clean) || /^close\s*>\s*0$/i.test(clean)) {
    return null;
  }
  const emaMatch =
    /crossesabove\(\s*close\s*,\s*ema\(\s*close\s*,\s*(\d+)\s*\)\s*\)/i.exec(
      clean,
    );
  if (emaMatch) return `Crossed above EMA(${emaMatch[1]})`;
  const emaBelowMatch =
    /crossesbelow\(\s*close\s*,\s*ema\(\s*close\s*,\s*(\d+)\s*\)\s*\)/i.exec(
      clean,
    );
  if (emaBelowMatch) return `Crossed below EMA(${emaBelowMatch[1]})`;
  const smaMatch =
    /crossesabove\(\s*close\s*,\s*sma\(\s*close\s*,\s*(\d+)\s*\)\s*\)/i.exec(
      clean,
    );
  if (smaMatch) return `Crossed above SMA(${smaMatch[1]})`;
  const smaBelowMatch =
    /crossesbelow\(\s*close\s*,\s*sma\(\s*close\s*,\s*(\d+)\s*\)\s*\)/i.exec(
      clean,
    );
  if (smaBelowMatch) return `Crossed below SMA(${smaBelowMatch[1]})`;
  const maCross =
    /crosses(above|below)\(\s*(ema|sma)\(\s*close\s*,\s*(\d+)\s*\)\s*,\s*(ema|sma)\(\s*close\s*,\s*(\d+)\s*\)\s*\)/i.exec(
      clean,
    );
  if (maCross) {
    return `${maCross[2].toUpperCase()}(${maCross[3]}) crossed ${maCross[1].toLowerCase()} ${maCross[4].toUpperCase()}(${maCross[5]})`;
  }
  const maCmp =
    /(ema|sma)\(\s*close\s*,\s*(\d+)\s*\)\s*(>=?|<=?)\s*(ema|sma)\(\s*close\s*,\s*(\d+)\s*\)/i.exec(
      clean,
    );
  if (maCmp) {
    const dir = maCmp[3].startsWith(">") ? "above" : "below";
    return `${maCmp[1].toUpperCase()}(${maCmp[2]}) ${dir} ${maCmp[4].toUpperCase()}(${maCmp[5]})`;
  }
  if (/crossesabove\(\s*macd\(/i.test(f)) return "MACD crossed above signal";
  if (/crossesbelow\(\s*macd\(/i.test(f)) return "MACD crossed below signal";
  if (/macd\(\s*close/i.test(f) && /macdsignal\(/i.test(f)) {
    return f.includes("<") ? "MACD below signal" : "MACD above signal";
  }
  const rsiLt = /rsi\(\s*close\s*,\s*(\d+)\s*\)\s*<=?\s*(\d+(?:\.\d+)?)/i.exec(
    clean,
  );
  if (rsiLt) return `RSI(${rsiLt[1]}) below ${rsiLt[2]}`;
  const rsiGt = /rsi\(\s*close\s*,\s*(\d+)\s*\)\s*>=?\s*(\d+(?:\.\d+)?)/i.exec(
    clean,
  );
  if (rsiGt) return `RSI(${rsiGt[1]}) above ${rsiGt[2]}`;
  if (/volume\s*>=?\s*.*sma\(\s*volume/i.test(f)) {
    const mult = /\*\s*(\d+(?:\.\d+)?)/.exec(f);
    return mult
      ? `Volume surge ≥ ${mult[1]}x 20D avg`
      : "Volume expansion above avg";
  }
  const aboveEma = /close\s*>=?\s*ema\(\s*close\s*,\s*(\d+)\s*\)/i.exec(clean);
  if (aboveEma) return `Trading above EMA(${aboveEma[1]})`;
  const belowEma = /close\s*<=?\s*ema\(\s*close\s*,\s*(\d+)\s*\)/i.exec(clean);
  if (belowEma) return `Trading below EMA(${belowEma[1]})`;
  const aboveSma = /close\s*>=?\s*sma\(\s*close\s*,\s*(\d+)\s*\)/i.exec(clean);
  if (aboveSma) return `Trading above SMA(${aboveSma[1]})`;
  const belowSma = /close\s*<=?\s*sma\(\s*close\s*,\s*(\d+)\s*\)/i.exec(clean);
  if (belowSma) return `Trading below SMA(${belowSma[1]})`;
  if (/bbwidth\(/i.test(f)) return "Bollinger squeeze";
  if (/drawpattern/i.test(f)) return "Chart pattern match";
  return null;
}

function plainEnglishTrigger(formula: string, m: SignalMetricInput): string {
  const clauses = splitTopLevelAnd(formula);
  const described: string[] = [];
  for (const clause of clauses) {
    const text = describeSingleClause(clause);
    if (text && !described.includes(text)) {
      described.push(text);
    }
  }
  if (described.length > 0) {
    return described.slice(0, 2).join(" & ");
  }
  const chg = num(m.changePct);
  if (chg !== null) {
    return chg >= 0
      ? `Matched rule (+${chg.toFixed(2)}% 1D)`
      : `Matched rule (${chg.toFixed(2)}% 1D)`;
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
  const ema50 = num(m.ema50);
  const distEma20 = num(m.distEma20Pct);
  const high20 = num(m.high20);
  const low20 = num(m.low20);
  const hasOhlc = m.hasOhlc === true;
  const f = formula.toLowerCase();

  if (
    close === null &&
    changePct === null &&
    volRatio === null &&
    rsi14 === null &&
    ema20 === null &&
    ema50 === null &&
    distEma20 === null &&
    high20 === null &&
    low20 === null
  ) {
    return {
      status: "INSUFFICIENT",
      score: null,
      breakdown: {
        triggerStrength: 0,
        volumeConfirmation: null,
        trendAlignment: 0,
        overheadRoom: 0,
        rangeTrendAlignment: 0,
        volumeRenormalized: true,
      },
      cautions: [],
      cleanTrendVolume: false,
      summaryLine: "Insufficient verified indicator data",
      whyRankedLine: "Insufficient indicator data",
      resistanceRoomPct: null,
      supportCushionPct: null,
      hasOhlc,
      rangeLabel: hasOhlc ? "20D Range" : "20D Close Range",
    };
  }

  // 1. 40% Rule Conviction & Indicator Extremity (0–40 pts)
  let triggerStrength = 22;
  const rsiLtMatch = /rsi\([^)]*\)\s*<=?\s*(\d+(?:\.\d+)?)/.exec(f);
  const rsiGtMatch = /rsi\([^)]*\)\s*>=?\s*(\d+(?:\.\d+)?)/.exec(f);
  const volMultMatch =
    /volume\s*>=?[^)]*\*\s*(\d+(?:\.\d+)?)/.exec(f) ||
    (/volume\s*>=?/.test(f) ? ["", "1.5"] : null);
  const isBearishRule =
    /close\s*<=?\s*(?:ema|sma)\(/.test(f) || /crossesbelow\(/.test(f);
  const isBreakoutRule =
    /crossesabove\(/.test(f) || /close\s*>=?\s*(?:ema|sma)\(/.test(f);

  const convictionScores: number[] = [];
  if (rsiLtMatch && rsi14 !== null) {
    const thresh = Number(rsiLtMatch[1]);
    const clearance = Math.max(0, thresh - rsi14);
    convictionScores.push(clamp(22 + clearance * 1.35, 10, 40));
  } else if (rsiGtMatch && rsi14 !== null) {
    const thresh = Number(rsiGtMatch[1]);
    const clearance = Math.max(0, rsi14 - thresh);
    convictionScores.push(clamp(22 + clearance * 1.1, 10, 40));
  }
  if (volMultMatch && volRatio !== null) {
    const thresh = Number(volMultMatch[1]) || 1.2;
    const excess = Math.max(0, volRatio - thresh);
    const moveBoost =
      changePct !== null && changePct > 0 ? Math.min(6, changePct * 1.5) : 0;
    convictionScores.push(clamp(22 + excess * 12 + moveBoost, 10, 40));
  }
  if (isBreakoutRule && (distEma20 !== null || changePct !== null)) {
    const delta = distEma20 !== null ? Math.max(0, distEma20) : 0;
    const chgBoost =
      changePct !== null && changePct > 0 ? Math.min(12, changePct * 3.2) : 0;
    const deltaPts =
      delta <= 8 ? delta * 2.2 : Math.max(6, 17.6 - (delta - 8) * 0.6);
    convictionScores.push(clamp(16 + deltaPts + chgBoost, 10, 40));
  } else if (isBearishRule && (distEma20 !== null || changePct !== null)) {
    const delta = distEma20 !== null ? Math.max(0, -distEma20) : 0;
    const chgBoost =
      changePct !== null && changePct < 0 ? Math.min(12, -changePct * 3) : 0;
    convictionScores.push(
      clamp(16 + Math.min(14, delta * 2) + chgBoost, 10, 40),
    );
  }
  if (convictionScores.length > 0) {
    const avgConv =
      convictionScores.reduce((acc, v) => acc + v, 0) / convictionScores.length;
    triggerStrength = Math.round(clamp(avgConv, 8, 40));
  } else if (changePct !== null) {
    const distBonus =
      distEma20 !== null && distEma20 > 0 && distEma20 <= 5
        ? 8
        : distEma20 !== null && distEma20 > 5 && distEma20 <= 10
          ? 4
          : 0;
    const moveScore = clamp(18 + changePct * 3.2, 8, 32);
    triggerStrength = Math.round(clamp(moveScore + distBonus, 8, 40));
  }

  // 2. 30% Volume Confirmation (0–30 pts; null when volume absent so remaining 70 pts re-normalize cleanly)
  let volumeConfirmation: number | null = null;
  if (volRatio !== null && volRatio >= 0) {
    if (volRatio === 0) volumeConfirmation = 0;
    else if (volRatio >= 2.5) volumeConfirmation = 30;
    else if (volRatio >= 1.5)
      volumeConfirmation = Math.round(22 + ((volRatio - 1.5) / 1.0) * 8);
    else if (volRatio >= 1.0)
      volumeConfirmation = Math.round(15 + ((volRatio - 1.0) / 0.5) * 7);
    else if (volRatio >= 0.8)
      volumeConfirmation = Math.round(10 + ((volRatio - 0.8) / 0.2) * 5);
    else volumeConfirmation = Math.round(clamp(volRatio * 12, 2, 9));
  }

  // 3. 30% 20-Day Range & Trend Alignment = Trend Alignment (0–18) + Range/Overhead Room (0–12)
  let trendAlignment = 9;
  if (close !== null && ema20 !== null && ema50 !== null) {
    const above20 = close > ema20;
    const above50 = close > ema50;
    const alignedStack = ema20 > ema50;
    if (above20 && above50 && alignedStack) trendAlignment = 18;
    else if (above20 && above50) trendAlignment = 15;
    else if (above20 || above50) trendAlignment = 10;
    else trendAlignment = 4;
  } else if (close !== null && ema20 !== null) {
    trendAlignment = close > ema20 ? 14 : 6;
  }

  let resistanceRoomPct: number | null = null;
  let supportCushionPct: number | null = null;
  let overheadRoom = 7;
  if (close !== null && close > 0 && high20 !== null && high20 > 0) {
    resistanceRoomPct = Math.round(((high20 - close) / close) * 1000) / 10;
    if (resistanceRoomPct < 1) overheadRoom = 3;
    else if (resistanceRoomPct < 2) overheadRoom = 5;
    else if (resistanceRoomPct < 4) overheadRoom = 8;
    else if (resistanceRoomPct < 8) overheadRoom = 10;
    else overheadRoom = 12;
  }
  if (close !== null && close > 0 && low20 !== null && low20 > 0) {
    supportCushionPct = Math.round(((close - low20) / close) * 1000) / 10;
  }
  const rangeTrendAlignment = trendAlignment + overheadRoom;

  // Re-normalize remaining 70 pts cleanly to 0–100 when volume is absent (zero NaN / zero divide-by-zero)
  const volumeRenormalized = volumeConfirmation === null;
  const rawScore = volumeRenormalized
    ? ((triggerStrength + rangeTrendAlignment) / 70) * 100
    : triggerStrength + volumeConfirmation! + rangeTrendAlignment;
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
  summaryParts.push(
    volRatio !== null ? `Vol ${volRatio.toFixed(1)}x avg` : "Vol: N/A",
  );
  if (rsi14 !== null) summaryParts.push(`RSI ${Math.round(rsi14)}`);

  const whyParts: string[] = [];
  if ((rsiLtMatch || rsiGtMatch) && rsi14 !== null) {
    whyParts.push(`RSI ${rsi14.toFixed(1)}`);
  } else if (distEma20 !== null && (isBreakoutRule || isBearishRule)) {
    whyParts.push(`EMA20 ${distEma20 >= 0 ? "+" : ""}${distEma20.toFixed(1)}%`);
  } else if (rsi14 !== null) {
    whyParts.push(`RSI ${rsi14.toFixed(1)}`);
  } else if (changePct !== null) {
    whyParts.push(`${changePct >= 0 ? "+" : ""}${changePct.toFixed(1)}% 1D`);
  }
  if (volRatio !== null && volRatio > 0) {
    whyParts.push(`${volRatio.toFixed(1)}x Vol`);
  } else if (
    distEma20 !== null &&
    whyParts.length < 2 &&
    !whyParts.some((p) => p.startsWith("EMA20"))
  ) {
    whyParts.push(`EMA20 ${distEma20 >= 0 ? "+" : ""}${distEma20.toFixed(1)}%`);
  } else if (
    changePct !== null &&
    whyParts.length < 2 &&
    !whyParts.some((p) => p.endsWith("1D"))
  ) {
    whyParts.push(`${changePct >= 0 ? "+" : ""}${changePct.toFixed(1)}% 1D`);
  }
  if (whyParts.length === 0) {
    whyParts.push(plainEnglishTrigger(formula, m));
  }

  return {
    status: "READY",
    score,
    breakdown: {
      triggerStrength,
      volumeConfirmation,
      trendAlignment,
      overheadRoom,
      rangeTrendAlignment,
      volumeRenormalized,
    },
    cautions,
    cleanTrendVolume,
    summaryLine: summaryParts.join(" · "),
    whyRankedLine: whyParts.slice(0, 2).join(" · "),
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
    (b) =>
      typeof b.close === "number" && Number.isFinite(b.close) && b.close > 0,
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
      trend = {
        label: "Neutral",
        tone: "neutral",
        detail: "Between EMA 20 & 50",
      };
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
      gain === 0 && loss === 0
        ? 50
        : loss === 0
          ? 100
          : 100 - 100 / (1 + gain / loss);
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
        hasOhlc &&
        typeof bar.low === "number" &&
        Number.isFinite(bar.low) &&
        bar.low > 0
          ? bar.low
          : bar.close;
      const h =
        hasOhlc &&
        typeof bar.high === "number" &&
        Number.isFinite(bar.high) &&
        bar.high > 0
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
