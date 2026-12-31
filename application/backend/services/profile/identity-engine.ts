import type { BannerPreset } from "./banners";
import { registryInstrument } from "../market-data/instrument-registry";

export type AvatarMode = "PRESET" | "MONOGRAM";
export type AccentTintId = "EMERALD" | "SILVER" | "AMBER" | "ICE";
export type PortfolioShowcaseMode =
  | "PRIVATE"
  | "ALLOCATION_ONLY"
  | "WEIGHTS_AND_NOTES";
export type OnMyDeskTag = "Studying" | "Watching" | "Macro" | "Base";
export type HoldingRole = "Core" | "Satellite" | "Macro Hedge" | "Study";
export type BannerFilterGroup =
  | "Aurora"
  | "Terminal Grid"
  | "Macro Mesh"
  | "Minimal Matte";

export type OnMyDeskItem = {
  symbol: string;
  tag: OnMyDeskTag;
};

export type HoldingNoteEntry = {
  role: HoldingRole;
  note: string;
};

export type SoulPrintDay = {
  date: string;
  level: 0 | 1 | 2;
};

export type DnaWaveResult = {
  svgPath: string;
  frequency: number;
  amplitude: number;
  styleLabel: string;
};

export type TerminalBadge = {
  id: string;
  label: string;
  kind: "FOUNDING" | "ACTIVITY" | "DISCIPLINE";
};

export type SebiSafePortfolioHolding = {
  symbol: string;
  sector: string;
  weightPct: number;
  role: HoldingRole;
  note: string;
};

export type SebiSafePortfolioShowcase = {
  mode: "ALLOCATION_ONLY" | "WEIGHTS_AND_NOTES";
  weightBasis: "COST_BASIS";
  holdingCount: number;
  top3ConcentrationPct: number;
  sectorAllocation: Array<{ label: string; weightPct: number }>;
  assetAllocation: Array<{ label: string; weightPct: number }>;
  tiltSummary: string;
  sharedRadarCount: number;
  holdings?: SebiSafePortfolioHolding[];
  disclaimer: string;
};

export const HANDLE_COOLDOWN_DAYS = 14;
export const DESK_FRESHNESS_DAYS = 7;
export const FOUNDING_SOUL_CAP = 1000;
export const MAX_FOCUS_CHIPS = 5;
export const MAX_DISPLAY_NAME_LEN = 32;
export const MAX_BIO_LEN = 140;
export const HANDLE_REGEX = /^[a-z][a-z0-9_]{2,19}$/;

export const RESERVED_HANDLES: ReadonlySet<string> = new Set([
  "admin",
  "administrator",
  "support",
  "help",
  "security",
  "moderator",
  "root",
  "api",
  "global",
  "strategy",
  "community",
  "strategicsouls",
  "strategic_souls",
  "gvv",
  "null",
  "undefined",
  "deleted",
  "profile",
  "profiles",
  "settings",
  "auth",
  "login",
  "register",
  "scan",
  "pulse",
  "desk",
  "graveyard",
  "markets",
  "watchlist",
  "portfolio",
  "notifications",
]);

export const SEBI_PORTFOLIO_SHOWCASE_DISCLAIMER =
  "Self-reported educational ledger · Cost-basis allocation weights only (not live market value) · Unverified, not investment advice or a model portfolio.";

export const BANNER_FILTER_GROUPS: readonly BannerFilterGroup[] = Object.freeze(
  ["Aurora", "Terminal Grid", "Macro Mesh", "Minimal Matte"],
);

export const ACCENT_TINT_CONFIG: Readonly<
  Record<
    AccentTintId,
    { label: string; hex: string; border: string; softBg: string }
  >
> = Object.freeze({
  EMERALD: {
    label: "Emerald",
    hex: "#6EE7B7",
    border: "rgba(110, 231, 183, 0.45)",
    softBg: "rgba(110, 231, 183, 0.12)",
  },
  SILVER: {
    label: "Silver",
    hex: "#CBD5E1",
    border: "rgba(203, 213, 225, 0.42)",
    softBg: "rgba(203, 213, 225, 0.1)",
  },
  AMBER: {
    label: "Amber",
    hex: "#F59E0B",
    border: "rgba(245, 158, 11, 0.45)",
    softBg: "rgba(245, 158, 11, 0.12)",
  },
  ICE: {
    label: "Ice",
    hex: "#76C0FF",
    border: "rgba(118, 192, 255, 0.48)",
    softBg: "rgba(118, 192, 255, 0.12)",
  },
});

export const DESK_STATUS_PRESETS: readonly string[] = Object.freeze([
  "Tracking Nifty Pullbacks",
  "Watching Crude & USDINR",
  "Sitting in Cash",
  "Earnings Watch",
]);

export const ON_MY_DESK_TAGS: readonly OnMyDeskTag[] = Object.freeze([
  "Studying",
  "Watching",
  "Macro",
  "Base",
]);

export const HOLDING_ROLES: readonly HoldingRole[] = Object.freeze([
  "Core",
  "Satellite",
  "Macro Hedge",
  "Study",
]);

export function normalizeAvatarMode(raw: unknown): AvatarMode {
  return raw === "MONOGRAM" ? "MONOGRAM" : "PRESET";
}

export function normalizeMonogram(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 3);
}

export function normalizeAccentTint(raw: unknown): AccentTintId {
  if (raw === "SILVER" || raw === "AMBER" || raw === "ICE") return raw;
  return "EMERALD";
}

export function normalizeShowcaseMode(raw: unknown): PortfolioShowcaseMode {
  if (raw === "ALLOCATION_ONLY" || raw === "WEIGHTS_AND_NOTES") return raw;
  return "PRIVATE";
}

export function normalizeStrictHandle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let cleaned = raw.trim();
  try {
    cleaned = decodeURIComponent(cleaned);
  } catch {
    // Keep raw string when malformed percent sequence is passed
  }
  cleaned = cleaned.trim().replace(/^@+/, "").toLowerCase();
  if (!HANDLE_REGEX.test(cleaned) || RESERVED_HANDLES.has(cleaned)) return null;
  return cleaned;
}

export function normalizeOnMyDesk(raw: unknown): OnMyDeskItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: OnMyDeskItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const rawSym = typeof obj.symbol === "string" ? obj.symbol.trim() : "";
    const sym = rawSym.toUpperCase().replace(/[^A-Z0-9:._-]/g, "").slice(0, 28);
    if (!sym || seen.has(sym)) continue;
    const tagRaw = String(obj.tag ?? "Watching");
    const tag: OnMyDeskTag = (ON_MY_DESK_TAGS as readonly string[]).includes(
      tagRaw,
    )
      ? (tagRaw as OnMyDeskTag)
      : "Watching";
    seen.add(sym);
    out.push({ symbol: sym, tag });
    if (out.length >= 3) break;
  }
  return out;
}

export function normalizeHoldingNotes(
  raw: unknown,
): Record<string, HoldingNoteEntry> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, HoldingNoteEntry> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 50);
  for (const [k, v] of entries) {
    const sym = k.trim().toUpperCase().replace(/[^A-Z0-9:._-]/g, "").slice(0, 28);
    if (!sym || !v || typeof v !== "object" || Array.isArray(v)) continue;
    const obj = v as Record<string, unknown>;
    const roleRaw = String(obj.role ?? "Core");
    const role: HoldingRole = (HOLDING_ROLES as readonly string[]).includes(
      roleRaw,
    )
      ? (roleRaw as HoldingRole)
      : "Core";
    const note =
      typeof obj.note === "string"
        ? obj.note.trim().replace(/\s+/g, " ").slice(0, 120)
        : "";
    out[sym] = { role, note };
  }
  return out;
}

export function resolveBannerFilterGroup(
  preset: Pick<BannerPreset, "id" | "name" | "category">,
): BannerFilterGroup {
  if (preset.category === "Quant Grid") return "Terminal Grid";
  if (preset.category === "Celestial" || preset.category === "Atmospheric") {
    return /aurora|nebula|solar|emerald|prism|twilight|dawn/i.test(preset.name)
      ? "Aurora"
      : "Macro Mesh";
  }
  if (preset.category === "Atelier Light") return "Aurora";
  const num = Number(preset.id.replace(/[^0-9]/g, "")) || 1;
  return num % 2 === 0 ? "Macro Mesh" : "Minimal Matte";
}

export function checkHandleCooldown(
  handleChangedAt: string | null | undefined,
  nowMs = Date.now(),
): { allowed: boolean; nextAllowedAt: string | null; daysRemaining: number } {
  if (!handleChangedAt) {
    return { allowed: true, nextAllowedAt: null, daysRemaining: 0 };
  }
  const changedMs = Date.parse(handleChangedAt);
  if (!Number.isFinite(changedMs)) {
    return { allowed: true, nextAllowedAt: null, daysRemaining: 0 };
  }
  const windowMs = HANDLE_COOLDOWN_DAYS * 86_400_000;
  const nextMs = changedMs + windowMs;
  if (nowMs >= nextMs) {
    return { allowed: true, nextAllowedAt: null, daysRemaining: 0 };
  }
  const daysRemaining = Math.max(1, Math.ceil((nextMs - nowMs) / 86_400_000));
  return {
    allowed: false,
    nextAllowedAt: new Date(nextMs).toISOString(),
    daysRemaining,
  };
}

export function isFreshWithinDays(
  iso: string | null | undefined,
  days = DESK_FRESHNESS_DAYS,
  nowMs = Date.now(),
): boolean {
  if (!iso) return false;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return false;
  return nowMs - ts <= days * 86_400_000 && ts <= nowMs + 300_000;
}

export function formatFoundingSoulBadge(num: number | null | undefined): string | null {
  if (
    typeof num !== "number" ||
    !Number.isInteger(num) ||
    num < 1 ||
    num > FOUNDING_SOUL_CAP
  ) {
    return null;
  }
  return `Founding Soul #${String(num).padStart(4, "0")}`;
}

export function buildSoulPrint30Days(
  scanDates: readonly string[],
  publishedDates: readonly string[],
  nowMs = Date.now(),
): SoulPrintDay[] {
  const scanCounts = new Map<string, number>();
  const pubSet = new Set<string>();
  const toUtcDay = (raw: string) => {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : "";
  };
  for (const d of scanDates) {
    const day = toUtcDay(d);
    if (day) scanCounts.set(day, (scanCounts.get(day) ?? 0) + 1);
  }
  for (const d of publishedDates) {
    const day = toUtcDay(d);
    if (day) pubSet.add(day);
  }
  const days: SoulPrintDay[] = [];
  for (let i = 29; i >= 0; i--) {
    const date = new Date(nowMs - i * 86_400_000).toISOString().slice(0, 10);
    const scans = scanCounts.get(date) ?? 0;
    const level: 0 | 1 | 2 =
      pubSet.has(date) || scans >= 3 ? 2 : scans >= 1 ? 1 : 0;
    days.push({ date, level });
  }
  return days;
}

function deterministicHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function buildDeterministicDnaWave(meta: {
  seed: string;
  scanCount: number;
  advancedCount: number;
  focusChips: readonly string[];
}): DnaWaveResult {
  const hash = deterministicHash(
    `${meta.seed}|${meta.scanCount}|${meta.advancedCount}|${meta.focusChips.join(",")}`,
  );
  const focusJoined = meta.focusChips.join(" ").toLowerCase();
  const isVolatile =
    /volatility|breakout|momentum|midcap|swing/.test(focusJoined) ||
    (meta.scanCount > 0 && meta.advancedCount / Math.max(1, meta.scanCount) > 0.45);
  const isPositional = /large cap|macro|trend|index|regime/.test(focusJoined);
  const baseFreq = isVolatile ? 3.4 : isPositional ? 1.6 : 2.3;
  const freqJitter = ((hash % 100) / 100) * 0.7;
  const frequency = Number((baseFreq + freqJitter).toFixed(2));
  const amplitude = Number(
    (
      (isVolatile ? 16 : isPositional ? 10 : 13) +
      Math.min(6, meta.scanCount * 0.25)
    ).toFixed(1),
  );
  const phase = ((hash >>> 8) % 360) * (Math.PI / 180);
  const harmonicAmp = amplitude * 0.32;
  const width = 600;
  const midY = 30;
  const steps = 48;
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = t * width;
    const envelope = Math.sin(Math.PI * t);
    const y =
      midY +
      (Math.sin(t * Math.PI * 2 * frequency + phase) * amplitude +
        Math.cos(t * Math.PI * 2 * (frequency * 1.85) + phase * 0.6) *
          harmonicAmp) *
        (0.35 + 0.65 * envelope);
    pts.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const styleLabel = isVolatile
    ? "High-Frequency Breakout Wave"
    : isPositional
      ? "Wide Positional Regime Wave"
      : "Balanced Systematic Wave";
  return {
    svgPath: pts.join(" "),
    frequency,
    amplitude,
    styleLabel,
  };
}

export function deriveResearcherDnaTag(meta: {
  focusChips: readonly string[];
  scanFormulas: readonly string[];
  advancedCount: number;
  scanCount: number;
}): string {
  const fText = `${meta.focusChips.join(" ")} ${meta.scanFormulas.join(" ")}`.toLowerCase();
  const style = /rsi|mean reversion|oversold|bb|bollinger/.test(fText)
    ? "Mean Reversion"
    : /breakout|high|supertrend|macd|ema|momentum/.test(fText)
      ? "Systematic Momentum"
      : /macro|yield|fx|gold|crude|commodity/.test(fText)
        ? "Macro Regime"
        : meta.advancedCount > 0
          ? "Multi-Factor Quant"
          : "Systematic Research";
  const arena = /mcx|gold|crude|silver|commodity/.test(fText)
    ? "MCX & Macro"
    : /midcap/.test(fText)
      ? "NSE Midcap"
      : /fx|usd|inr/.test(fText)
        ? "FX & Macro"
        : "Nifty 50";
  return `${style} · ${arena}`;
}

export function deriveTerminalBadges(meta: {
  foundingSoulNumber: number | null;
  scanCount: number;
  publishedSouls: number;
  activeDays30: number;
}): TerminalBadge[] {
  const badges: TerminalBadge[] = [];
  const founding = formatFoundingSoulBadge(meta.foundingSoulNumber);
  if (founding) {
    badges.push({ id: "founding-soul", label: founding, kind: "FOUNDING" });
  }
  if (meta.publishedSouls >= 3) {
    badges.push({
      id: "soul-architect",
      label: "Published Architect",
      kind: "DISCIPLINE",
    });
  } else if (meta.publishedSouls >= 1) {
    badges.push({
      id: "first-soul",
      label: "Published Researcher",
      kind: "DISCIPLINE",
    });
  }
  if (meta.activeDays30 >= 10) {
    badges.push({
      id: "desk-cadence",
      label: "10D+ Active Cadence",
      kind: "ACTIVITY",
    });
  } else if (meta.scanCount >= 5) {
    badges.push({
      id: "rule-tester",
      label: "Systematic Scanner",
      kind: "ACTIVITY",
    });
  }
  return badges;
}

function classifyHoldingMeta(symbol: string): {
  sector: string;
  assetClass: string;
} {
  const info = registryInstrument(symbol);
  if (info) {
    const assetClass =
      info.assetClass === "EQUITY"
        ? "Indian Equities"
        : info.market === "MCX" || info.assetClass === "COMMODITY"
          ? "Commodities"
          : info.assetClass === "FX"
            ? "FX & Macro"
            : info.assetClass === "INDEX"
              ? "Indices / ETFs"
              : "Multi-Asset";
    return {
      sector: info.sector || assetClass,
      assetClass,
    };
  }
  const u = symbol.toUpperCase();
  if (u.startsWith("MCX:")) {
    return { sector: "Commodities", assetClass: "Commodities" };
  }
  if (u.startsWith("ECB:") || u.startsWith("UST:")) {
    return { sector: "Macro & Rates", assetClass: "FX & Macro" };
  }
  if (u.startsWith("NSE:") || u.startsWith("BSE:")) {
    return { sector: "Indian Equities", assetClass: "Indian Equities" };
  }
  return { sector: "Other", assetClass: "Multi-Asset" };
}

/**
 * SECURITY-CRITICAL SEBI-SAFE PORTFOLIO SHOWCASE BUILDER.
 * Computes % weights strictly server-side from positive basis figures and
 * physically strips all monetary values, quantities, buy prices, cash, and P&L %.
 */
export function buildSebiSafePortfolioShowcase(input: {
  mode: PortfolioShowcaseMode;
  holdings: ReadonlyArray<{ symbol: string; quantity: number; basis: number }>;
  holdingNotes?: Record<string, HoldingNoteEntry>;
  viewerWatchlistSymbols?: readonly string[];
}): SebiSafePortfolioShowcase | null {
  if (input.mode === "PRIVATE") return null;
  const openPositive = input.holdings.filter(
    (h) =>
      typeof h.symbol === "string" &&
      h.symbol.trim().length > 0 &&
      typeof h.quantity === "number" &&
      Number.isFinite(h.quantity) &&
      h.quantity > 0 &&
      typeof h.basis === "number" &&
      Number.isFinite(h.basis) &&
      h.basis > 0,
  );
  const totalBasis = openPositive.reduce((sum, h) => sum + h.basis, 0);
  const viewerSet = new Set(
    (input.viewerWatchlistSymbols ?? []).map((s) => s.trim().toUpperCase()),
  );
  let sharedRadarCount = 0;
  for (const h of openPositive) {
    if (viewerSet.has(h.symbol.trim().toUpperCase())) sharedRadarCount += 1;
  }
  if (openPositive.length === 0 || totalBasis <= 0) {
    return {
      mode: input.mode,
      weightBasis: "COST_BASIS",
      holdingCount: 0,
      top3ConcentrationPct: 0,
      sectorAllocation: [],
      assetAllocation: [],
      tiltSummary: "No open allocations recorded",
      sharedRadarCount: 0,
      ...(input.mode === "WEIGHTS_AND_NOTES" ? { holdings: [] } : {}),
      disclaimer: SEBI_PORTFOLIO_SHOWCASE_DISCLAIMER,
    };
  }
  const weighted = openPositive
    .map((h) => {
      const meta = classifyHoldingMeta(h.symbol);
      const rawPct = (h.basis / totalBasis) * 100;
      return {
        symbol: h.symbol.trim().toUpperCase(),
        sector: meta.sector,
        assetClass: meta.assetClass,
        weightPct: Number(rawPct.toFixed(1)),
      };
    })
    .sort((a, b) => b.weightPct - a.weightPct || a.symbol.localeCompare(b.symbol));
  const sectorMap = new Map<string, number>();
  const assetMap = new Map<string, number>();
  for (const w of weighted) {
    sectorMap.set(w.sector, (sectorMap.get(w.sector) ?? 0) + w.weightPct);
    assetMap.set(w.assetClass, (assetMap.get(w.assetClass) ?? 0) + w.weightPct);
  }
  const sectorAllocation = [...sectorMap.entries()]
    .map(([label, pct]) => ({ label, weightPct: Number(pct.toFixed(1)) }))
    .sort((a, b) => b.weightPct - a.weightPct);
  const assetAllocation = [...assetMap.entries()]
    .map(([label, pct]) => ({ label, weightPct: Number(pct.toFixed(1)) }))
    .sort((a, b) => b.weightPct - a.weightPct);
  const top3ConcentrationPct = Number(
    Math.min(
      100,
      weighted.slice(0, 3).reduce((s, w) => s + w.weightPct, 0),
    ).toFixed(1),
  );
  const concentrationLabel =
    top3ConcentrationPct >= 65
      ? "Concentrated"
      : top3ConcentrationPct >= 40
        ? "Focused"
        : "Diversified";
  const topAsset = assetAllocation[0]?.label ?? "Multi-Asset";
  const tiltLabel =
    topAsset === "Indian Equities"
      ? "Indian Equities"
      : topAsset === "Commodities"
        ? "Commodity Tilt"
        : topAsset === "FX & Macro"
          ? "Macro Tilt"
          : "Multi-Asset";
  const notes = input.holdingNotes ?? {};
  const result: SebiSafePortfolioShowcase = {
    mode: input.mode,
    weightBasis: "COST_BASIS",
    holdingCount: weighted.length,
    top3ConcentrationPct,
    sectorAllocation,
    assetAllocation,
    tiltSummary: `${concentrationLabel} · ${tiltLabel}`,
    sharedRadarCount,
    disclaimer: SEBI_PORTFOLIO_SHOWCASE_DISCLAIMER,
  };
  if (input.mode === "WEIGHTS_AND_NOTES") {
    result.holdings = weighted.map((w) => {
      const entry = notes[w.symbol];
      return {
        symbol: w.symbol,
        sector: w.sector,
        weightPct: w.weightPct,
        role: entry?.role ?? "Core",
        note: entry?.note ?? "",
      };
    });
  }
  return result;
}
