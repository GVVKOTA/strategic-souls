import type { ScanUniversePreset } from "../../../backend/services/research/research";
import type { ScanRun } from "../../components/workspace/shared";
import type { MarketScanProgress } from "./market-scan-client";
/** A successful reply must identify an archived scan, even on an immediate response. */
export function confirmedScanId(result: MarketScanProgress): string {
  const terminal = result.state === "COMPLETE" || result.state === "PARTIAL";
  if (typeof result.id !== "string" || !result.id.trim() || ((result.jobId || result.state) && !terminal)) {
    throw new Error("The completed scan could not be confirmed.");
  }
  return result.id;
}
/** Missing or withheld match counts cannot establish that a scan found zero matches. */
export function resultPhase(result: MarketScanProgress, drawMatches?: number): "PARTIAL" | "COMPLETE" | "NO_MATCHES" {
  if (result.state === "PARTIAL" || (result.results?.unknown ?? 0) > 0) return "PARTIAL";
  if (result.redactionMode === "WITHHELD" || result.results?.matches === null) return "COMPLETE";
  const matches = result.coverage?.matched ?? result.results?.matches ?? drawMatches;
  return matches === 0 ? "NO_MATCHES" : "COMPLETE";
}
/** An explicit selection must never show a different scan while the archive refreshes. */
export function selectScan(scans: readonly ScanRun[], selectedId: string | null, linked: ScanRun | null): ScanRun | null {
  if (!selectedId) return scans[0] ?? null;
  return scans.find(scan => scan.id === selectedId) ?? (linked?.id === selectedId ? linked : null);
}
export type FormulaParamToken = {
  id: string;
  label: string;
  value: string;
  start: number;
  end: number;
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
  MARKET: "Nifty 500",
  MY_WATCHLIST: "Watchlist",
  INDIAN_EQUITIES: "NSE / BSE Equities",
  NIFTY_500: "Nifty 500",
  MCX_FUTURES: "MCX Futures",
  ECB_DAILY: "ECB Reference FX",
  CUSTOM_CSV: "Private Daily CSV",
};
function formatIndianNumber(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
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
export function sourceBadgeLabel(rawPreset?: string, rawSource?: string): string {
  if (rawSource && /^Owner Private Daily/i.test(rawSource)) return rawSource;
  if (rawPreset === "MY_WATCHLIST" || rawSource === "Watchlist") return "Watchlist";
  if (rawPreset === "MARKET" || rawPreset === "NIFTY_500") return "Nifty 500";
  if (rawPreset && rawPreset in UNIVERSE_LABELS) {
    return UNIVERSE_LABELS[rawPreset as ScanUniversePreset];
  }
  if (rawSource && /private\s*owner|configured exchange feed/i.test(rawSource)) {
    return "Nifty 500";
  }
  return rawSource || "Nifty 500";
}
export function formatScanPrice(
  instrumentId: string,
  value: number | null | undefined,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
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
export function formatSignedPct(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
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
    const lines = [["Instrument", "Venue", "Status", "BarTimestamp", "Source"].join(",")];
    for (const r of rows) {
      const [venue, sym] = r.instrumentId.includes(":")
        ? r.instrumentId.split(":", 2)
        : ["MKT", r.instrumentId];
      lines.push([sym, venue, r.status, r.latestEventAt ?? "", r.source ?? ""].map(safeCsvCell).join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const safeName = (scan.name || "soul-scan").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 48);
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
    const proof = (r.reasons ?? []).slice(1).join(" | ") || r.reasons?.[0] || "";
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
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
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
  if (interval === "30m" || interval === "1h" || interval === "3h" || interval === "6h") {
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
    else if (/lag\([^)]*(?:\([^)]*\)[^)]*)*,\s*$/.test(before)) label = "Lag Bars";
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
export function replaceFormulaToken(
  formula: string,
  token: FormulaParamToken,
  nextRaw: string,
): string {
  const trimmed = nextRaw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return formula;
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
    normalized === "crossesabove(macd(close, 12, 26), macdsignal(close, 12, 26, 9))"
  ) {
    return "MACD Bullish Cross";
  }

  const rsiLt = /rsi\(\s*close\s*,\s*(\d+)\s*\)\s*<=?\s*(\d+(?:\.\d+)?)/i.exec(clean);
  if (rsiLt && !/and|or/i.test(clean.replace(/^all\(/i, ""))) {
    const thresh = Number(rsiLt[2]);
    return thresh <= 35
      ? `RSI Oversold < ${rsiLt[2]}`
      : `RSI(${rsiLt[1]}) Below ${rsiLt[2]}`;
  }
  const rsiGt = /rsi\(\s*close\s*,\s*(\d+)\s*\)\s*>=?\s*(\d+(?:\.\d+)?)/i.exec(clean);
  if (rsiGt && !/and|or/i.test(clean.replace(/^all\(/i, ""))) {
    return `RSI(${rsiGt[1]}) Above ${rsiGt[2]}`;
  }
  const emaCross = /crossesabove\(\s*close\s*,\s*ema\(\s*close\s*,\s*(\d+)\s*\)\s*\)/i.exec(clean);
  if (emaCross) return `EMA ${emaCross[1]} Breakout`;
  const smaCross = /crossesabove\(\s*close\s*,\s*sma\(\s*close\s*,\s*(\d+)\s*\)\s*\)/i.exec(clean);
  if (smaCross) return `SMA ${smaCross[1]} Breakout`;
  const emaAbove = /close\s*>=?\s*ema\(\s*close\s*,\s*(\d+)\s*\)/i.exec(clean);
  if (emaAbove && !/and|or/i.test(clean)) return `Above EMA(${emaAbove[1]})`;
  const smaAbove = /close\s*>=?\s*sma\(\s*close\s*,\s*(\d+)\s*\)/i.exec(clean);
  if (smaAbove && !/and|or/i.test(clean)) return `Above SMA(${smaAbove[1]})`;

  if (/all\(\s*\(\s*close\s*>\s*0\s*\)\s*,\s*\(\s*rsi\(\s*close\s*,\s*14\s*\)\s*<\s*70\s*\)\s*\)/i.test(clean)) {
    return "Active Trend · RSI < 70";
  }
  if (fallbackLabel?.trim()) return fallbackLabel.trim();
  return clean.slice(0, 48);
}
