import {
  DEFAULT_EIGHT_CARD_IDS,
} from "../../../../backend/services/market-data/nine-card-types";
import {
  getMarketQuotes,
  resolveMarketSymbol,
  type MarketQuote,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const HEADERS = {
  "Cache-Control": "public, max-age=30, stale-while-revalidate=90",
  "X-Content-Type-Options": "nosniff",
};

function toQuoteDto(q: MarketQuote) {
  return {
    id: q.id,
    symbol: q.symbol,
    yahooSymbol: q.yahooSymbol,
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
    exchangeTimestampUTC: q.marketTimeUTC,
    retrievalTimestampUTC: q.retrievedAtUTC,
    latestDate: q.marketTimeUTC.slice(0, 10),
    marketState: q.marketState,
    isLive: q.isLive,
    cached: q.cached,
    stale: q.stale,
    quality: q.isLive
      ? "VERIFIED_REAL_LIVE"
      : q.marketState === "CLOSED" || q.stale
        ? "MARKET_CLOSED_LAST"
        : "VERIFIED_REAL_DELAYED",
    sourceMode: "MARKET_DATA_FEED",
    provider: q.source,
    attribution: { label: q.source, url: "https://finance.yahoo.com/" },
    sparkline: q.sparkline,
    freshnessReason: q.stale
      ? "Last cached market close."
      : q.isLive
        ? "Live market quote."
        : "Latest market quote.",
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
        { status: 400, headers: HEADERS },
      );
    }

    const includeSparkline = params.get("sparkline") === "1";
    const quoteMap = await getMarketQuotes(ids, { includeSparkline });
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
        source: "marketData",
        quotes,
      },
      { status: 200, headers: HEADERS },
    );
  } catch {
    return Response.json(
      {
        error: "Market quote service temporarily unavailable.",
        serverTimestampUTC: new Date().toISOString(),
      },
      { status: 503, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
    );
  }
}
