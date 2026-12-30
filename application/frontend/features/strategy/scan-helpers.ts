import type { ScanUniversePreset } from "../../../backend/services/research/research";
import type { ScanRun } from "../../components/workspace/shared";
import type { MarketScanProgress } from "./market-scan-client";
/** A successful reply must identify an archived scan, even on an immediate response. */
export function confirmedScanId(result: MarketScanProgress): string {
  const terminal = result.state === "COMPLETE" || result.state === "PARTIAL";
  if (
    typeof result.id !== "string" ||
    !result.id.trim() ||
    ((result.jobId || result.state) && !terminal)
  ) {
    throw new Error("The completed scan could not be confirmed.");
  }
  return result.id;
}
/** Missing or withheld match counts cannot establish that a scan found zero matches. */
export function resultPhase(
  result: MarketScanProgress,
  drawMatches?: number,
): "PARTIAL" | "COMPLETE" | "NO_MATCHES" {
  if (result.state === "PARTIAL" || (result.results?.unknown ?? 0) > 0)
    return "PARTIAL";
  if (result.redactionMode === "WITHHELD" || result.results?.matches === null)
    return "COMPLETE";
  const matches =
    result.coverage?.matched ?? result.results?.matches ?? drawMatches;
  return matches === 0 ? "NO_MATCHES" : "COMPLETE";
}
/** An explicit selection must never show a different scan while the archive refreshes. */
export function selectScan(
  scans: readonly ScanRun[],
  selectedId: string | null,
  linked: ScanRun | null,
): ScanRun | null {
  if (!selectedId) return scans[0] ?? null;
  return (
    scans.find((scan) => scan.id === selectedId) ??
    (linked?.id === selectedId ? linked : null)
  );
}
export type FormulaParamSpan = {
  start: number;
  end: number;
};
export type FormulaParamToken = {
  id: string;
  label: string;
  value: string;
  start: number;
  end: number;
  spans?: FormulaParamSpan[];
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
};
export type ScanSortKey =
  | "score_desc"
  | "move_desc"
  | "move_asc"
  | "vol_desc"
  | "rsi_asc"
  | "rsi_desc"
  | "range_desc"
  | "range_asc"
  | "symbol_asc";
export type ScanRowItem = ScanRun["payload"]["results"]["results"][number];
export const INDEX_INSTRUMENT_IDS = new Set([
  "NSE:NIFTY",
  "NSE:BANKNIFTY",
  "NSE:NIFTYMIDCAP100",
  "BSE:SENSEX",
]);
const UNIVERSE_LABELS: Record<ScanUniversePreset, string> = {
  MARKET: "Nifty 50",
  MY_WATCHLIST: "Watchlist",
  INDIAN_EQUITIES: "NSE / BSE Equities",
  NIFTY_50: "Nifty 50",
  NIFTY_500: "Nifty 50",
  MCX_FUTURES: "MCX Futures",
  ECB_DAILY: "ECB Reference FX",
  CUSTOM_CSV: "Private Daily CSV",
};
function formatIndianNumber(
  value: number | null | undefined,
  digits = 2,
): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "—";
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  }).format(value);
}
function formatIstMoment(value: string | null | undefined): string {
  if (!value) return "Unavailable";
  return (
    new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Kolkata",
    }).format(new Date(value)) + " IST"
  );
}
export function sourceBadgeLabel(
  rawPreset?: string,
  rawSource?: string,
): string {
  if (rawPreset === "MY_WATCHLIST" || rawSource === "Watchlist")
    return "Watchlist";
  if (
    rawPreset === "MARKET" ||
    rawPreset === "NIFTY_50" ||
    rawPreset === "NIFTY_500"
  )
    return "Nifty 50";
  if (rawPreset && rawPreset in UNIVERSE_LABELS) {
    return UNIVERSE_LABELS[rawPreset as ScanUniversePreset];
  }
  if (
    rawSource &&
    /private\s*owner|configured exchange feed|nifty\s*500/i.test(rawSource)
  ) {
    return "Nifty 50";
  }
  return rawSource || "Nifty 50";
}
export function formatScanPrice(
  instrumentId: string,
  value: number | null | undefined,
): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "—";
  if (instrumentId.startsWith("ECB:")) {
    return value.toFixed(4);
  }
  if (INDEX_INSTRUMENT_IDS.has(instrumentId)) {
    return formatIndianNumber(value, 2);
  }
  if (/^(NSE|BSE|MCX):/.test(instrumentId)) {
    return `₹${formatIndianNumber(value, 2)}`;
  }
  return formatIndianNumber(value, 2);
}
export function formatSignedPct(
  value: number | null | undefined,
  digits = 2,
): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "—";
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${value.toFixed(digits)}%`;
}
export function rsiZoneBadge(rsi: number | null | undefined): {
  label: string;
  tone: "pos" | "neg" | "teal" | "muted";
} | null {
  if (rsi === null || rsi === undefined || !Number.isFinite(rsi)) return null;
  if (rsi < 30) return { label: "Oversold", tone: "pos" };
  if (rsi < 45) return { label: "Cool", tone: "muted" };
  if (rsi <= 65) return { label: "Balanced", tone: "teal" };
  if (rsi <= 75) return { label: "Strong", tone: "pos" };
  return { label: "Stretched", tone: "neg" };
}
export function sortScanRows<T extends ScanRowItem & { signalScore?: number }>(
  rows: readonly T[],
  sortBy: ScanSortKey,
): T[] {
  const numOr = (v: number | null | undefined, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return [...rows].sort((a, b) => {
    const ma = a.metrics;
    const mb = b.metrics;
    switch (sortBy) {
      case "score_desc": {
        const sa = typeof a.signalScore === "number" ? a.signalScore : -1;
        const sb = typeof b.signalScore === "number" ? b.signalScore : -1;
        return (
          sb - sa ||
          numOr(mb?.volRatio, -1) - numOr(ma?.volRatio, -1) ||
          numOr(mb?.changePct, -9999) - numOr(ma?.changePct, -9999) ||
          a.instrumentId.localeCompare(b.instrumentId)
        );
      }
      case "move_desc":
        return numOr(mb?.changePct, -9999) - numOr(ma?.changePct, -9999);
      case "move_asc":
        return numOr(ma?.changePct, 9999) - numOr(mb?.changePct, 9999);
      case "vol_desc":
        return numOr(mb?.volRatio, -1) - numOr(ma?.volRatio, -1);
      case "rsi_asc":
        return numOr(ma?.rsi14, 999) - numOr(mb?.rsi14, 999);
      case "rsi_desc":
        return numOr(mb?.rsi14, -1) - numOr(ma?.rsi14, -1);
      case "range_desc":
        return numOr(mb?.rangePosPct, -1) - numOr(ma?.rangePosPct, -1);
      case "range_asc":
        return numOr(ma?.rangePosPct, 999) - numOr(mb?.rangePosPct, 999);
      case "symbol_asc":
      default:
        return a.instrumentId.localeCompare(b.instrumentId);
    }
  });
}
const SAFE_SIGNED_DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;
export function safeCsvCell(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? String(raw) : "";
  }
  const str = String(raw);
  if (str.length === 0) return "";
  // Preserve genuine finite numeric strings (including negative metrics like -2.5)
  // while neutralizing spreadsheet formula-injection prefixes (=, +, -, @, tab, CR).
  const isPureNumeric = SAFE_SIGNED_DECIMAL_RE.test(str);
  const neutralized =
    !isPureNumeric && /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}
export function exportScanResultsCsv(scan: ScanRun): void {
  const rows = scan.payload.results?.results ?? [];
  const derivedOnly =
    scan.redaction?.applied === true ||
    !rows.some((r) => typeof r.metrics?.close === "number");
  if (derivedOnly) {
    const lines = [
      ["Instrument", "Venue", "Status", "BarTimestamp", "Source"].join(","),
    ];
    for (const r of rows) {
      const [venue, sym] = r.instrumentId.includes(":")
        ? r.instrumentId.split(":", 2)
        : ["MKT", r.instrumentId];
      lines.push(
        [sym, venue, r.status, r.latestEventAt ?? "", r.source ?? ""]
          .map(safeCsvCell)
          .join(","),
      );
    }
    const blob = new Blob([lines.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const safeName = (scan.name || "soul-scan")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .slice(0, 48);
    link.download = `${safeName}-derived-results.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return;
  }
  const header = [
    "Instrument",
    "Venue",
    "Status",
    "BarTimestamp",
    "Close",
    "ChangePct",
    "RSI14",
    "EMA20",
    "DistEMA20Pct",
    "SMA50",
    "VolRatio",
    "ATR14",
    "ATRPct",
    "Low20",
    "High20",
    "RangePosPct",
    "RuleProof",
  ];
  const lines = [header.join(",")];
  for (const r of rows) {
    const [venue, sym] = r.instrumentId.includes(":")
      ? r.instrumentId.split(":", 2)
      : ["MKT", r.instrumentId];
    const m = r.metrics;
    const proof =
      (r.reasons ?? []).slice(1).join(" | ") || r.reasons?.[0] || "";
    lines.push(
      [
        sym,
        venue,
        r.status,
        r.latestEventAt ?? "",
        m?.close ?? "",
        m?.changePct ?? "",
        m?.rsi14 ?? "",
        m?.ema20 ?? "",
        m?.distEma20Pct ?? "",
        m?.sma50 ?? "",
        m?.volRatio ?? "",
        m?.atr14 ?? "",
        m?.atrPct ?? "",
        m?.low20 ?? "",
        m?.high20 ?? "",
        m?.rangePosPct ?? "",
        proof,
      ]
        .map(safeCsvCell)
        .join(","),
    );
  }
  const blob = new Blob([lines.join("\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const slug =
    scan.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "soul-scan";
  link.href = url;
  link.download = `${slug}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
export function formatScanBarTimestamp(
  iso: string | null | undefined,
  interval?: string,
): string {
  if (!iso) return "";
  if (
    interval === "30m" ||
    interval === "1h" ||
    interval === "3h" ||
    interval === "6h"
  ) {
    return formatIstMoment(iso);
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 10);
  // Daily/Weekly/Monthly bars from NSE/BSE/MCX use IST session midnight UTC (e.g. T18:30:00Z = next day IST)
  // while date-only ECB bars end in T00:00:00.000Z. Format cleanly as a calendar date with zero 12:00 am noise.
  const tz = iso.endsWith("T00:00:00.000Z") ? "UTC" : "Asia/Kolkata";
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: tz,
  }).format(new Date(ms));
}
/**
 * Extracts editable numeric tokens from a Classic AST formula expression so users can
 * adjust indicator periods or thresholds directly without losing AST syntax.
 */
export function extractFormulaParameters(formula: string): FormulaParamToken[] {
  const out: FormulaParamToken[] = [];
  const regex = /\b\d+(?:\.\d+)?\b/g;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = regex.exec(formula)) !== null && out.length < 4) {
    const start = match.index;
    const end = start + match[0].length;
    const before = formula.slice(Math.max(0, start - 40), start).toLowerCase();
    // Skip numbers embedded inside identifier names like rsi14 or sma20
    if (start > 0 && /[a-z_]/i.test(formula[start - 1])) continue;
    let label = `Param ${idx + 1}`;
    if (/ema\([^)]*,\s*$/.test(before)) label = "EMA period";
    else if (/sma\([^)]*,\s*$/.test(before)) label = "SMA period";
    else if (/rsi\([^)]*,\s*$/.test(before)) label = "RSI period";
    else if (/atr\(\s*$/.test(before)) label = "ATR period";
    else if (/highest\([^)]*,\s*$/.test(before)) label = "High lookback";
    else if (/lowest\([^)]*,\s*$/.test(before)) label = "Low lookback";
    else if (/bb(?:upper|lower)\([^)]*,\s*$/.test(before)) label = "BB param";
    else if (/macd\([^)]*,\s*$/.test(before)) label = "MACD period";
    else if (/change\([^)]*,\s*$/.test(before)) label = "Lookback";
    else if (/lag\([^)]*(?:\([^)]*\)[^)]*)*,\s*$/.test(before))
      label = "Lag Bars";
    else if (/[<>!=]=?\s*$/.test(before)) label = "Threshold";
    else if (/[*/+-]\s*$/.test(before)) label = "Multiplier";
    out.push({
      id: `p-${idx}-${start}`,
      label,
      value: match[0],
      start,
      end,
    });
    idx++;
  }
  return out;
}
function numSpan(
  formula: string,
  fromIndex: number,
  raw: string,
): FormulaParamSpan {
  const idx = formula.indexOf(raw, fromIndex);
  return { start: idx, end: idx + raw.length };
}
function makeToken(
  id: string,
  label: string,
  value: string,
  spans: FormulaParamSpan[],
  bounds: { min: number; max: number; step?: number; integer?: boolean },
): FormulaParamToken {
  return {
    id,
    label,
    value,
    start: spans[0].start,
    end: spans[0].end,
    ...(spans.length > 1 ? { spans } : {}),
    ...bounds,
  };
}
/**
 * Extracts clean, preset-aware editable parameters for all 50 Classic rules,
 * updating linked multi-occurrence arguments (e.g. MACD fast/slow, DI period, BBW period) atomically.
 */
export function extractClassicPresetParameters(
  formula: string,
): FormulaParamToken[] {
  const f = formula;
  // OBV consecutive 3-bar streaks encode bar count structurally across 3 clauses
  if (/\bobv\s*\(/i.test(f)) return [];
  // #07/#08 MACD crossover: crossesAbove/Below(macd(close, F, S), macdsignal(close, F, S, SIG))
  const macdCross =
    /\bmacd\(\s*close\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)\s*,\s*macdsignal\(\s*close\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)/i.exec(
      f,
    );
  if (macdCross) {
    const base = macdCross.index;
    const f1 = numSpan(f, base, macdCross[1]);
    const s1 = numSpan(f, f1.end, macdCross[2]);
    const sigFnIdx = f.toLowerCase().indexOf("macdsignal(", s1.end);
    const f2 = numSpan(f, sigFnIdx, macdCross[3]);
    const s2 = numSpan(f, f2.end, macdCross[4]);
    const sig = numSpan(f, s2.end, macdCross[5]);
    return [
      makeToken("macd-fast", "Fast EMA", macdCross[1], [f1, f2], {
        min: 2,
        max: 250,
        step: 1,
        integer: true,
      }),
      makeToken("macd-slow", "Slow EMA", macdCross[2], [s1, s2], {
        min: 3,
        max: 250,
        step: 1,
        integer: true,
      }),
      makeToken("macd-signal", "Signal", macdCross[5], [sig], {
        min: 2,
        max: 100,
        step: 1,
        integer: true,
      }),
    ];
  }
  // #27/#28 MACD histogram crosses zero: crossesAbove/Below(macdhist(close, F, S, SIG), 0)
  const macdHist =
    /\bmacdhist\(\s*close\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)/i.exec(
      f,
    );
  if (macdHist) {
    const f1 = numSpan(f, macdHist.index, macdHist[1]);
    const s1 = numSpan(f, f1.end, macdHist[2]);
    const sig = numSpan(f, s1.end, macdHist[3]);
    return [
      makeToken("macd-fast", "Fast EMA", macdHist[1], [f1], {
        min: 2,
        max: 250,
        step: 1,
        integer: true,
      }),
      makeToken("macd-slow", "Slow EMA", macdHist[2], [s1], {
        min: 3,
        max: 250,
        step: 1,
        integer: true,
      }),
      makeToken("macd-signal", "Signal", macdHist[3], [sig], {
        min: 2,
        max: 100,
        step: 1,
        integer: true,
      }),
    ];
  }
  // #38/#39 MACD line above/below zero
  const macdLine =
    /\bmacd\(\s*close\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)\s*[<>]=?\s*0\b/i.exec(
      f,
    );
  if (macdLine) {
    const f1 = numSpan(f, macdLine.index, macdLine[1]);
    const s1 = numSpan(f, f1.end, macdLine[2]);
    return [
      makeToken("macd-fast", "Fast EMA", macdLine[1], [f1], {
        min: 2,
        max: 250,
        step: 1,
        integer: true,
      }),
      makeToken("macd-slow", "Slow EMA", macdLine[2], [s1], {
        min: 3,
        max: 250,
        step: 1,
        integer: true,
      }),
    ];
  }
  // #11/#29/#43 Volume surge: volume >= lag(sma(volume, P), 1) * M
  const volSurge =
    /\bsma\(\s*volume\s*,\s*(\d+(?:\.\d+)?)\s*\)\s*,\s*\d+\s*\)\s*\*\s*(\d+(?:\.\d+)?)/i.exec(
      f,
    );
  if (volSurge) {
    const pSpan = numSpan(f, volSurge.index, volSurge[1]);
    const multIdx = f.indexOf("*", pSpan.end);
    const mSpan = numSpan(f, multIdx, volSurge[2]);
    return [
      makeToken("vol-sma", "Vol SMA Period", volSurge[1], [pSpan], {
        min: 2,
        max: 250,
        step: 1,
        integer: true,
      }),
      makeToken("vol-mult", "Multiplier", volSurge[2], [mSpan], {
        min: 0.1,
        max: 20,
        step: 0.1,
      }),
    ];
  }
  // #40 Bollinger bandwidth expansion
  const bbwExp =
    /\bbbwidth\(\s*close\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)\s*>\s*lag\(\s*sma\(\s*bbwidth\(\s*close\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)\s*,\s*(\d+(?:\.\d+)?)\s*\)\s*,\s*\d+\s*\)\s*\*\s*(\d+(?:\.\d+)?)/i.exec(
      f,
    );
  if (bbwExp) {
    const p1 = numSpan(f, bbwExp.index, bbwExp[1]);
    const sd1 = numSpan(f, p1.end, bbwExp[2]);
    const secondBbw = f.toLowerCase().indexOf("bbwidth(", sd1.end);
    const p2 = numSpan(f, secondBbw, bbwExp[3]);
    const sd2 = numSpan(f, p2.end, bbwExp[4]);
    const p3 = numSpan(f, sd2.end, bbwExp[5]);
    const multIdx = f.indexOf("*", p3.end);
    const mSpan = numSpan(f, multIdx, bbwExp[6]);
    return [
      makeToken("bb-period", "BB Period", bbwExp[1], [p1, p2, p3], {
        min: 2,
        max: 250,
        step: 1,
        integer: true,
      }),
      makeToken("bb-std", "Std Dev", bbwExp[2], [sd1, sd2], {
        min: 0.1,
        max: 10,
        step: 0.1,
      }),
      makeToken("bb-mult", "Multiplier", bbwExp[6], [mSpan], {
        min: 0.1,
        max: 20,
        step: 0.1,
      }),
    ];
  }
  // #20/#21 Bollinger upper/lower crosses
  const bbBand =
    /\bbb(?:upper|lower)\(\s*close\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)/i.exec(
      f,
    );
  if (bbBand) {
    const p1 = numSpan(f, bbBand.index, bbBand[1]);
    const sd = numSpan(f, p1.end, bbBand[2]);
    return [
      makeToken("bb-period", "BB Period", bbBand[1], [p1], {
        min: 2,
        max: 250,
        step: 1,
        integer: true,
      }),
      makeToken("bb-std", "Std Dev", bbBand[2], [sd], {
        min: 0.1,
        max: 10,
        step: 0.1,
      }),
    ];
  }
  // #09/#10/#30/#31 Rolling high/low breakout/breakdown
  const rollingBreak =
    /\brolling(max|min)\(\s*(?:high|low)\s*,\s*(\d+(?:\.\d+)?)\s*\)/i.exec(f);
  if (rollingBreak) {
    const p1 = numSpan(f, rollingBreak.index, rollingBreak[2]);
    return [
      makeToken(
        "breakout-lookback",
        rollingBreak[1].toLowerCase() === "max"
          ? "High Lookback"
          : "Low Lookback",
        rollingBreak[2],
        [p1],
        { min: 2, max: 250, step: 1, integer: true },
      ),
    ];
  }
  // #41/#42 ATR % of price: 100 * atr(14) / close > 2
  const atrPct =
    /100\s*\*\s*atr\(\s*(\d+(?:\.\d+)?)\s*\)\s*\/\s*close\s*[<>]=?\s*(\d+(?:\.\d+)?)/i.exec(
      f,
    );
  if (atrPct) {
    const atrIdx = f.toLowerCase().indexOf("atr(", atrPct.index);
    const p1 = numSpan(f, atrIdx, atrPct[1]);
    const cmpIdx = f.search(/[<>]/);
    const t1 = numSpan(f, cmpIdx > p1.end ? cmpIdx : p1.end, atrPct[2]);
    return [
      makeToken("atr-period", "ATR Period", atrPct[1], [p1], {
        min: 2,
        max: 100,
        step: 1,
        integer: true,
      }),
      makeToken("atr-pct", "% Threshold", atrPct[2], [t1], {
        min: 0.1,
        max: 100,
        step: 0.1,
      }),
    ];
  }
  // #23/#24 +DI / -DI crossover (linked period)
  const diCross =
    /\b(plusdi|minusdi)\(\s*(\d+(?:\.\d+)?)\s*\)\s*,\s*(plusdi|minusdi)\(\s*(\d+(?:\.\d+)?)\s*\)/i.exec(
      f,
    );
  if (diCross) {
    const p1 = numSpan(f, diCross.index, diCross[2]);
    const p2 = numSpan(f, p1.end, diCross[4]);
    return [
      makeToken("di-period", "DI Period", diCross[2], [p1, p2], {
        min: 2,
        max: 100,
        step: 1,
        integer: true,
      }),
    ];
  }
  // #22/#46 ADX threshold or crossover
  const adxRule =
    /\badx\(\s*(\d+(?:\.\d+)?)\s*\)\s*(?:,\s*|[<>]=?\s*)(\d+(?:\.\d+)?)/i.exec(
      f,
    );
  if (adxRule) {
    const p1 = numSpan(f, adxRule.index, adxRule[1]);
    const t1 = numSpan(f, p1.end, adxRule[2]);
    return [
      makeToken("adx-period", "ADX Period", adxRule[1], [p1], {
        min: 2,
        max: 100,
        step: 1,
        integer: true,
      }),
      makeToken("adx-thresh", "Threshold", adxRule[2], [t1], {
        min: 1,
        max: 99,
        step: 1,
      }),
    ];
  }
  // #47/#48 MFI crossover
  const mfiRule =
    /\bmfi\(\s*(\d+(?:\.\d+)?)\s*\)\s*(?:,\s*|[<>]=?\s*)(\d+(?:\.\d+)?)/i.exec(
      f,
    );
  if (mfiRule) {
    const p1 = numSpan(f, mfiRule.index, mfiRule[1]);
    const t1 = numSpan(f, p1.end, mfiRule[2]);
    return [
      makeToken("mfi-period", "MFI Period", mfiRule[1], [p1], {
        min: 2,
        max: 100,
        step: 1,
        integer: true,
      }),
      makeToken("mfi-thresh", "Threshold", mfiRule[2], [t1], {
        min: 1,
        max: 99,
        step: 1,
      }),
    ];
  }
  // #49/#50 Supertrend direction flip
  const stRule =
    /\bsupertrend(?:dir)?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)/i.exec(
      f,
    );
  if (stRule) {
    const p1 = numSpan(f, stRule.index, stRule[1]);
    const m1 = numSpan(f, p1.end, stRule[2]);
    return [
      makeToken("st-period", "ATR Period", stRule[1], [p1], {
        min: 2,
        max: 100,
        step: 1,
        integer: true,
      }),
      makeToken("st-mult", "Multiplier", stRule[2], [m1], {
        min: 0.1,
        max: 20,
        step: 0.1,
      }),
    ];
  }
  // #05/#06/#14/#15/#25/#26/#36/#37 RSI crossover or threshold
  const rsiRule =
    /\brsi\(\s*close\s*,\s*(\d+(?:\.\d+)?)\s*\)\s*(?:,\s*|[<>]=?\s*)(\d+(?:\.\d+)?)/i.exec(
      f,
    );
  if (rsiRule) {
    const p1 = numSpan(f, rsiRule.index, rsiRule[1]);
    const t1 = numSpan(f, p1.end, rsiRule[2]);
    return [
      makeToken("rsi-period", "RSI Period", rsiRule[1], [p1], {
        min: 2,
        max: 100,
        step: 1,
        integer: true,
      }),
      makeToken("rsi-thresh", "Threshold", rsiRule[2], [t1], {
        min: 1,
        max: 99,
        step: 1,
      }),
    ];
  }
  // #03/#04/#18/#19/#34/#35 Fast/Slow MA crossover
  const dualMa =
    /\b(ema|sma)\(\s*close\s*,\s*(\d+(?:\.\d+)?)\s*\)\s*(?:,\s*|[<>]=?\s*)(ema|sma)\(\s*close\s*,\s*(\d+(?:\.\d+)?)\s*\)/i.exec(
      f,
    );
  if (dualMa) {
    const fn1 = dualMa[1].toUpperCase();
    const fn2 = dualMa[3].toUpperCase();
    const p1 = numSpan(f, dualMa.index, dualMa[2]);
    const p2 = numSpan(f, p1.end, dualMa[4]);
    return [
      makeToken("ma-fast", `Fast ${fn1}`, dualMa[2], [p1], {
        min: 2,
        max: 250,
        step: 1,
        integer: true,
      }),
      makeToken("ma-slow", `Slow ${fn2}`, dualMa[4], [p2], {
        min: 2,
        max: 250,
        step: 1,
        integer: true,
      }),
    ];
  }
  // #01/#02/#12/#13/#16/#17/#32/#33 Single MA period
  const singleMa = /\b(ema|sma)\(\s*close\s*,\s*(\d+(?:\.\d+)?)\s*\)/i.exec(f);
  if (singleMa) {
    const fn = singleMa[1].toUpperCase();
    const p1 = numSpan(f, singleMa.index, singleMa[2]);
    return [
      makeToken("ma-period", `${fn} Period`, singleMa[2], [p1], {
        min: 2,
        max: 250,
        step: 1,
        integer: true,
      }),
    ];
  }
  return extractFormulaParameters(f);
}
export function replaceFormulaToken(
  formula: string,
  token: FormulaParamToken,
  nextRaw: string,
): string {
  const trimmed = nextRaw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return formula;
  if (token.spans && token.spans.length > 0) {
    const ordered = [...token.spans].sort((a, b) => b.start - a.start);
    let updated = formula;
    for (const span of ordered) {
      updated =
        updated.slice(0, span.start) + trimmed + updated.slice(span.end);
    }
    return updated;
  }
  return formula.slice(0, token.start) + trimmed + formula.slice(token.end);
}

/**
 * Deterministically derives a clean plain-English Soul Name from a rule formula
 * so Classic auto-naming and Advanced Mode initial/sync Soul Name never go stale.
 */
export function deriveSoulNameFromFormula(
  formula: string,
  fallbackLabel?: string,
): string {
  const clean = formula.trim();
  if (!clean) return fallbackLabel?.trim() || "Custom Soul Scan";
  let unwrapped = clean;
  while (unwrapped.startsWith("(") && unwrapped.endsWith(")")) {
    let depth = 0;
    let wrapsWhole = true;
    for (let i = 0; i < unwrapped.length - 1; i++) {
      if (unwrapped[i] === "(") depth++;
      else if (unwrapped[i] === ")") depth--;
      if (depth === 0) {
        wrapsWhole = false;
        break;
      }
    }
    if (!wrapsWhole) break;
    unwrapped = unwrapped.slice(1, -1).trim();
  }
  const normalized = unwrapped.replace(/\s+/g, " ").toLowerCase();

  if (
    normalized === "crossesabove(close, ema(close, 20))" ||
    normalized === "crossesabove(close, ema20)"
  ) {
    return "EMA 20 Breakout";
  }
  if (
    normalized === "rsi(close, 14) < 30" ||
    normalized === "rsi14 < 30" ||
    normalized === "all((rsi(close, 14) < 30))"
  ) {
    return "RSI Oversold < 30";
  }
  if (
    normalized === "volume >= lag(sma(volume, 20), 1) * 1.5" ||
    normalized === "(volume >= (lag(sma(volume, 20), 1) * 1.5))" ||
    /^volume\s*>=?\s*\(?.*sma\(\s*volume,\s*20\s*\).*1\.5\)?$/.test(normalized)
  ) {
    return "Volume Surge 1.5x";
  }
  if (
    normalized ===
    "crossesabove(macd(close, 12, 26), macdsignal(close, 12, 26, 9))"
  ) {
    return "MACD Bullish Cross";
  }

  const rsiLt = /rsi\(\s*close\s*,\s*(\d+)\s*\)\s*<=?\s*(\d+(?:\.\d+)?)/i.exec(
    clean,
  );
  if (rsiLt && !/and|or/i.test(clean.replace(/^all\(/i, ""))) {
    const thresh = Number(rsiLt[2]);
    return thresh <= 35
      ? `RSI Oversold < ${rsiLt[2]}`
      : `RSI(${rsiLt[1]}) Below ${rsiLt[2]}`;
  }
  const rsiGt = /rsi\(\s*close\s*,\s*(\d+)\s*\)\s*>=?\s*(\d+(?:\.\d+)?)/i.exec(
    clean,
  );
  if (rsiGt && !/and|or/i.test(clean.replace(/^all\(/i, ""))) {
    return `RSI(${rsiGt[1]}) Above ${rsiGt[2]}`;
  }
  const emaCross =
    /crossesabove\(\s*close\s*,\s*ema\(\s*close\s*,\s*(\d+)\s*\)\s*\)/i.exec(
      clean,
    );
  if (emaCross) return `EMA ${emaCross[1]} Breakout`;
  const smaCross =
    /crossesabove\(\s*close\s*,\s*sma\(\s*close\s*,\s*(\d+)\s*\)\s*\)/i.exec(
      clean,
    );
  if (smaCross) return `SMA ${smaCross[1]} Breakout`;
  const emaAbove = /close\s*>=?\s*ema\(\s*close\s*,\s*(\d+)\s*\)/i.exec(clean);
  if (emaAbove && !/and|or/i.test(clean)) return `Above EMA(${emaAbove[1]})`;
  const smaAbove = /close\s*>=?\s*sma\(\s*close\s*,\s*(\d+)\s*\)/i.exec(clean);
  if (smaAbove && !/and|or/i.test(clean)) return `Above SMA(${smaAbove[1]})`;

  if (
    /all\(\s*\(\s*close\s*>\s*0\s*\)\s*,\s*\(\s*rsi\(\s*close\s*,\s*14\s*\)\s*<\s*70\s*\)\s*\)/i.test(
      clean,
    )
  ) {
    return "Active Trend · RSI < 70";
  }
  if (fallbackLabel?.trim()) return fallbackLabel.trim();
  return clean.slice(0, 48);
}

export type AdvancedProPreset = {
  id: string;
  label: string;
  subtitle: string;
  formula: string;
};

export const ADVANCED_PRO_PRESETS: readonly AdvancedProPreset[] = Object.freeze(
  [
    {
      id: "pro-deep-oversold-reversal",
      label: "Deep Oversold Reversal",
      subtitle: "RSI < 30 + 1.2x Vol",
      formula: "rsi(close, 14) < 30 and volume > sma(volume, 20) * 1.2",
    },
    {
      id: "pro-momentum-breakout",
      label: "Momentum Breakout",
      subtitle: "Above EMA 20 + 1.5x Vol",
      formula: "close > ema(close, 20) and volume > sma(volume, 20) * 1.5",
    },
    {
      id: "pro-trend-pullback",
      label: "Trend Pullback",
      subtitle: "Above EMA 50 + RSI < 45",
      formula: "close > ema(close, 50) and rsi(close, 14) < 45",
    },
    {
      id: "pro-volume-accumulation",
      label: "Volume Accumulation",
      subtitle: "1.8x Vol + Above SMA 20",
      formula: "volume > sma(volume, 20) * 1.8 and close > sma(close, 20)",
    },
  ],
);

/** Strips redundant trailing "Pattern" suffixes so template names stay crisp (e.g. "Double Bottom"). */
export function cleanDrawTemplateName(label: string): string {
  return label
    .trim()
    .replace(/(?:\s+Pattern)+$/i, "")
    .trim();
}

/** Collapses repeated "Pattern" suffixes for scan names (e.g. "Double Bottom Pattern Pattern" -> "Double Bottom Pattern"). */
export function normalizeScanDisplayName(name: string): string {
  return name
    .trim()
    .replace(/\b(Pattern)(?:\s+Pattern)+\b/gi, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function roundThreshold(val: number): string {
  const rounded = Math.round(val * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Loosens numeric rule thresholds by `pct` (default 15%) toward matching more stocks
 * while leaving indicator periods (ema/sma/rsi/lag) untouched.
 */
export function loosenFormulaThresholds(
  formula: string,
  pct = 0.15,
): string | null {
  const trimmed = formula.trim();
  if (!trimmed || /^\s*not\s*\(/i.test(trimmed)) return null;
  let changed = false;
  let next = trimmed;

  // 1. Loosen volume multipliers: `volume > sma(volume, 20) * 1.5` or `volume >= lag(sma(volume, 20), 1) * 1.5`
  next = next.replace(
    /(\bvolume\s*(?:>=?)\s*(?:lag\(\s*)?sma\(\s*volume\s*,\s*\d+\s*\)(?:\s*,\s*\d+\s*\))?\s*\*\s*)(\d+(?:\.\d+)?)/gi,
    (_m, prefix: string, rawNum: string) => {
      const n = Number(rawNum);
      if (!Number.isFinite(n) || n <= 0) return _m;
      const loosened = Math.max(1.02, n * (1 - pct));
      if (Math.abs(loosened - n) < 1e-6) return _m;
      changed = true;
      return `${prefix}${roundThreshold(loosened)}`;
    },
  );

  // 2. Loosen direct comparison thresholds (e.g. `rsi(close, 14) < 30` -> `< 34.5`, `rsi(close, 14) > 70` -> `> 59.5`)
  next = next.replace(
    /((?:rsi|adx|mfi|change|macd|macdhist)\s*\([^)]*\)|\b(?:close|volume)\b)\s*(<=?|>=?)\s*(-?\d+(?:\.\d+)?)/gi,
    (full, lhs: string, op: string, rawNum: string) => {
      const n = Number(rawNum);
      if (!Number.isFinite(n) || n === 0) return full;
      const isRsi = /\brsi\s*\(/i.test(lhs);
      let loosened = n;
      if (op === "<" || op === "<=") {
        loosened = n > 0 ? n * (1 + pct) : n * (1 - pct);
        if (isRsi) loosened = Math.min(95, loosened);
      } else {
        loosened = n > 0 ? n * (1 - pct) : n * (1 + pct);
        if (isRsi) loosened = Math.max(5, loosened);
      }
      if (Math.abs(loosened - n) < 1e-6) return full;
      changed = true;
      return `${lhs.trimEnd()} ${op} ${roundThreshold(loosened)}`;
    },
  );

  // 3. If single-bar crossover with no numeric thresholds loosened, relax crossover to directional level comparison
  if (!changed) {
    const relaxedCross = next
      .replace(
        /\bcrossesAbove\s*\(\s*([^,()]+(?:\([^()]*\))?)\s*,\s*([^()]+(?:\([^()]*\))?)\s*\)/gi,
        "$1 > $2",
      )
      .replace(
        /\bcrossesBelow\s*\(\s*([^,()]+(?:\([^()]*\))?)\s*,\s*([^()]+(?:\([^()]*\))?)\s*\)/gi,
        "$1 < $2",
      );
    if (relaxedCross !== next) {
      next = relaxedCross;
      changed = true;
    }
  }

  return changed ? next : null;
}

export type NearMissItem = {
  instrumentId: string;
  symbol: string;
  close: number | null;
  changePct: number | null;
  gapLabel: string;
  distance: number;
};

/**
 * Identifies the closest non-matching evaluated stocks on a 0-match scan
 * so users immediately see how close real Nifty 50 symbols came to triggering.
 */
export function computeNearMisses(
  evaluatedRows: readonly (ScanRowItem & { signalScore?: number })[],
  formula: string,
  limit = 3,
): NearMissItem[] {
  const f = formula.toLowerCase();
  const rsiLt = /rsi\([^)]*\)\s*<=?\s*(\d+(?:\.\d+)?)/.exec(f);
  const rsiGt = /rsi\([^)]*\)\s*>=?\s*(\d+(?:\.\d+)?)/.exec(f);
  const volMult = /volume\s*>=?[^)]*\*\s*(\d+(?:\.\d+)?)/.exec(f);
  const wantsAboveEma20 =
    /close\s*>=?\s*ema\(\s*close\s*,\s*20\s*\)/.test(f) ||
    /crossesabove\(\s*close\s*,\s*ema\(\s*close\s*,\s*20\s*\)\s*\)/.test(f);
  const wantsAboveEma50 =
    /close\s*>=?\s*(?:ema|sma)\(\s*close\s*,\s*50\s*\)/.test(f);

  const candidates: NearMissItem[] = [];
  for (const row of evaluatedRows) {
    if (row.status !== "FAIL") continue;
    const m = row.metrics;
    if (!m || typeof m.close !== "number" || !Number.isFinite(m.close))
      continue;
    const sym = row.instrumentId.includes(":")
      ? row.instrumentId.split(":", 2)[1]
      : row.instrumentId;

    let distance = Number.POSITIVE_INFINITY;
    const gaps: string[] = [];

    if (rsiLt && typeof m.rsi14 === "number" && Number.isFinite(m.rsi14)) {
      const target = Number(rsiLt[1]);
      const diff = Math.max(0, m.rsi14 - target);
      distance = Math.min(distance, diff / Math.max(target, 1));
      gaps.push(
        diff > 0
          ? `RSI ${m.rsi14.toFixed(1)} (+${diff.toFixed(1)} above ${target})`
          : `RSI ${m.rsi14.toFixed(1)} (met)`,
      );
    } else if (
      rsiGt &&
      typeof m.rsi14 === "number" &&
      Number.isFinite(m.rsi14)
    ) {
      const target = Number(rsiGt[1]);
      const diff = Math.max(0, target - m.rsi14);
      distance = Math.min(distance, diff / Math.max(target, 1));
      gaps.push(
        diff > 0
          ? `RSI ${m.rsi14.toFixed(1)} (-${diff.toFixed(1)} below ${target})`
          : `RSI ${m.rsi14.toFixed(1)} (met)`,
      );
    }

    if (
      volMult &&
      typeof m.volRatio === "number" &&
      Number.isFinite(m.volRatio)
    ) {
      const target = Number(volMult[1]);
      const diff = Math.max(0, target - m.volRatio);
      const norm = diff / Math.max(target, 0.5);
      distance = Number.isFinite(distance) ? (distance + norm) / 2 : norm;
      gaps.push(
        diff > 0
          ? `Vol ${m.volRatio.toFixed(2)}x (-${diff.toFixed(2)}x vs ${target}x)`
          : `Vol ${m.volRatio.toFixed(2)}x (met)`,
      );
    }

    if (
      wantsAboveEma20 &&
      typeof m.distEma20Pct === "number" &&
      Number.isFinite(m.distEma20Pct)
    ) {
      const diff = Math.max(0, -m.distEma20Pct);
      const norm = diff / 10;
      distance = Number.isFinite(distance) ? (distance + norm) / 2 : norm;
      gaps.push(
        m.distEma20Pct < 0
          ? `${Math.abs(m.distEma20Pct).toFixed(1)}% below EMA(20)`
          : `+${m.distEma20Pct.toFixed(1)}% vs EMA(20)`,
      );
    } else if (
      wantsAboveEma50 &&
      typeof m.sma50 === "number" &&
      Number.isFinite(m.sma50) &&
      m.sma50 > 0
    ) {
      const pctBelow = ((m.sma50 - m.close) / m.sma50) * 100;
      const diff = Math.max(0, pctBelow);
      const norm = diff / 10;
      distance = Number.isFinite(distance) ? (distance + norm) / 2 : norm;
      gaps.push(
        pctBelow > 0 ? `${pctBelow.toFixed(1)}% below 50D MA` : `Above 50D MA`,
      );
    }

    if (!Number.isFinite(distance)) {
      const score =
        typeof row.signalScore === "number" && Number.isFinite(row.signalScore)
          ? row.signalScore
          : 50;
      distance = (100 - score) / 100;
      if (typeof m.rsi14 === "number") gaps.push(`RSI ${m.rsi14.toFixed(1)}`);
      if (typeof m.volRatio === "number")
        gaps.push(`${m.volRatio.toFixed(1)}x Vol`);
      if (gaps.length === 0 && typeof m.changePct === "number") {
        gaps.push(
          `${m.changePct >= 0 ? "+" : ""}${m.changePct.toFixed(2)}% 1D`,
        );
      }
    }

    candidates.push({
      instrumentId: row.instrumentId,
      symbol: sym,
      close: m.close,
      changePct:
        typeof m.changePct === "number" && Number.isFinite(m.changePct)
          ? m.changePct
          : null,
      gapLabel: gaps.slice(0, 2).join(" · ") || "Close to threshold",
      distance,
    });
  }

  return candidates
    .sort((a, b) => a.distance - b.distance || a.symbol.localeCompare(b.symbol))
    .slice(0, limit);
}
