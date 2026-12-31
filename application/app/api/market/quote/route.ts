import { getAuthenticatedUser } from "../../../../backend/auth/session";
import { DEFAULT_EIGHT_CARD_IDS } from "../../../../backend/services/market-data/nine-card-types";
import {
  canAccessExchangeMarketData,
  getMarketQuotes,
  isPublicExchangeRedistributionEnabled,
  resolveMarketSymbol,
  type MarketQuote,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const PUBLIC_HEADERS = {
  "Cache-Control": "public, max-age=60, s-maxage=300",
  "X-Content-Type-Options": "nosniff",
};
const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function toQuoteDto(q: MarketQuote) {
  return {
    id: q.id,
    symbol: q.symbol,
    providerSymbol: q.providerSymbol,
    name: q.name,
    label: q.label,
    exchange: q.exchange,
    segment: q.assetClass,
    assetClass: q.assetClass,
    currency: q.currency,
    unit: q.unit,
    value: q.price,
    ltp: q.price,
    prevClose: q.previousClose,
    previousClose: q.previousClose,
    change: q.change,
    changePct: q.changePct,
    pctChange: q.changePct,
    dayHigh: q.dayHigh,
    dayLow: q.dayLow,
    volume: q.volume,
    contractLabel: q.contractLabel ?? null,
    expiry: q.expiry ?? null,
    exchangeTimestampUTC: q.marketTimeUTC,
    retrievalTimestampUTC: q.retrievedAtUTC,
    latestDate: q.marketTimeUTC ? q.marketTimeUTC.slice(0, 10) : null,
    marketState: q.marketState,
    isLive: false,
    cached: q.cached,
    stale: q.stale,
    quality: q.stale
      ? "REAL_BUT_STALE"
      : q.marketState === "CLOSED" || q.marketState === "HOLIDAY"
        ? "MARKET_CLOSED_LAST"
        : "PUBLISHED_EOD",
    sourceMode: "INDIANAPI_PRIVATE",
    provider: q.source,
    attribution: { label: q.source, url: "https://indianapi.in/" },
    sparkline: q.sparkline,
    lineage: q.lineage,
    freshnessReason: q.stale
      ? "Last cached IndianAPI close."
      : "Cached IndianAPI EOD snapshot.",
  };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const rawIds = params.get("ids") ?? params.get("symbol") ?? params.get("id") ?? "";
    const requested = rawIds
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const ids = requested.length > 0 ? requested : [...DEFAULT_EIGHT_CARD_IDS];
    if (ids.length > 100) {
      return Response.json(
        { error: "Request at most 100 instruments per quote query." },
        { status: 400, headers: PRIVATE_HEADERS },
      );
    }

    const user = await getAuthenticatedUser(request).catch(() => null);
    const hasSessionCookie = /\b__ss_session=/.test(request.headers.get("cookie") ?? "");
    const publicCacheable =
      isPublicExchangeRedistributionEnabled() && !user && !hasSessionCookie;
    const responseHeaders = publicCacheable ? PUBLIC_HEADERS : PRIVATE_HEADERS;
    if (!canAccessExchangeMarketData(Boolean(user)).allowed) {
      return Response.json(
        {
          asOf: new Date().toISOString(),
          source: "IndianAPI",
          gated: true,
          message: "Sign in to view IndianAPI exchange quotes (public exchange redistribution is disabled).",
          quotes: [],
        },
        { status: 200, headers: PRIVATE_HEADERS },
      );
    }

    const includeSparkline = params.get("sparkline") === "1";
    // Strictly D1 cache-only on interactive requests; never burn per-user IndianAPI credits.
    const quoteMap = await getMarketQuotes(ids, { includeSparkline, cacheOnly: true });
    const quotes = [];
    const seen = new Set<string>();
    for (const raw of ids) {
      const resolved = resolveMarketSymbol(raw);
      const hit = quoteMap.get(raw) ?? (resolved ? quoteMap.get(resolved.id) : undefined);
      if (hit && !seen.has(hit.id)) {
        seen.add(hit.id);
        quotes.push(toQuoteDto(hit));
      }
    }

    return Response.json(
      {
        asOf: new Date().toISOString(),
        source: "IndianAPI",
        quotes,
      },
      { status: 200, headers: responseHeaders },
    );
  } catch {
    return Response.json(
      {
        error: "Market quote service temporarily unavailable.",
        serverTimestampUTC: new Date().toISOString(),
      },
      { status: 503, headers: PRIVATE_HEADERS },
    );
  }
}
