/**
 * Client-safe types and strict 8-instrument allowlist for the Global Markets Overview Grid.
 * Commodities use verified MCX INR contracts via IndianAPI /commodities; FX uses official ECB.
 * Contains zero server/database imports so browser bundles stay clean.
 */
export const DEFAULT_EIGHT_CARD_IDS: readonly string[] = Object.freeze([
  "NSE:NIFTY",
  "BSE:SENSEX",
  "NSE:BANKNIFTY",
  "NSE:MIDCPNIFTY",
  "MCX:GOLD",
  "MCX:SILVER",
  "MCX:CRUDEOIL",
  "ECB:USDINR",
]);

export const ALLOWED_GLOBAL_MARKET_IDS: ReadonlySet<string> = new Set(
  DEFAULT_EIGHT_CARD_IDS,
);

export const DEFAULT_NINE_CARD_IDS: readonly string[] = DEFAULT_EIGHT_CARD_IDS;

export function normalizeMarketTileId(raw: string): string {
  const id = raw.trim().toUpperCase();
  if (id === "NSE:NIFTYMIDCAP100") return "NSE:MIDCPNIFTY";
  if (id === "COMEX:GOLD" || id === "MCX:GOLD" || id.startsWith("MCX:GOLD")) return "MCX:GOLD";
  if (id === "COMEX:SILVER" || id === "MCX:SILVER" || id.startsWith("MCX:SILVER")) {
    return "MCX:SILVER";
  }
  if (
    id === "GLOBAL:CL" ||
    /^GLOBAL:CL[FGHJKMNQUVXZ]\d{2}$/.test(id) ||
    id === "MCX:CRUDEOIL" ||
    id.startsWith("MCX:CRUDEOIL")
  ) {
    return "MCX:CRUDEOIL";
  }
  return id;
}

export function reconcileGlobalMarketIds(raw: unknown): string[] {
  const kept: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item !== "string") continue;
      const normalized = normalizeMarketTileId(item);
      if (ALLOWED_GLOBAL_MARKET_IDS.has(normalized) && !seen.has(normalized)) {
        seen.add(normalized);
        kept.push(normalized);
      }
    }
  }
  for (const id of DEFAULT_EIGHT_CARD_IDS) {
    if (!seen.has(id)) {
      seen.add(id);
      kept.push(id);
    }
  }
  return kept.slice(0, DEFAULT_EIGHT_CARD_IDS.length);
}

export type QuoteQuality =
  | "REAL_TIME"
  | "DELAYED"
  | "LAST_AVAILABLE"
  | "PUBLISHED_EOD"
  | "REFERENCE"
  | "STALE"
  | "NOT_CONNECTED"
  | "RESTRICTED"
  | "UNAVAILABLE";

export type MarketSessionState =
  | "OPEN"
  | "CLOSED"
  | "PREMARKET"
  | "POSTMARKET"
  | "UNKNOWN";

export type MarketOverviewCard = {
  canonicalId: string;
  shortLabel: string;
  name: string;
  venue: string;
  assetClass: string;
  currency: string;
  quoteUnit: string;
  value: number | null;
  absoluteChange: number | null;
  percentChange: number | null;
  previousClose: number | null;
  changeUnit: "%" | "bp";
  sparkline: number[] | null;
  sparklinePeriodLabel?: string | null;
  sparklineReturnPct?: number | null;
  contractLabel?: string | null;
  marketTimezone?: string;
  isLive?: boolean;
  provider: string;
  sourceUrl: string;
  sourceObservedAtUTC: string | null;
  sourceObservedPrecision?: "DATE_ONLY" | "TIMESTAMP" | "UNAVAILABLE";
  ingestedAtUTC: string;
  quality: QuoteQuality;
  marketSession: MarketSessionState;
  sessionLabel: string;
  reasonCode: string;
  redistributable: boolean;
};

export type MarketLayoutRecord = {
  ids: string[];
  version: number;
  updatedAt: string | null;
  isDefault: boolean;
};
