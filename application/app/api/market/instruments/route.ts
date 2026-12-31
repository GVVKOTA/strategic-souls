import { getAuthenticatedUser } from "../../../../backend/auth/session";
import {
  buildPublicCacheHeaders,
  PRIVATE_NO_STORE_HEADERS,
  withPublicEdgeCache,
} from "../../../../backend/middleware/edge-cache";
import {
  canAccessExchangeMarketData,
  getMarketQuotes,
  isPublicExchangeRedistributionEnabled,
  searchMarketSymbols,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const PUBLIC_HEADERS = buildPublicCacheHeaders(["eod-market", "instruments"]);

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const q = (params.get("q") ?? "").trim().slice(0, 60);
    const exchRaw = (params.get("exchange") ?? "ALL").toUpperCase();
    const segRaw = (params.get("segment") ?? "ALL").toUpperCase();
    const limitRaw = Number(params.get("limit") ?? "20");
    const limit = Number.isFinite(limitRaw)
      ? Math.max(1, Math.min(50, Math.round(limitRaw)))
      : 20;
    const includeQuotes = params.get("includeQuotes") !== "0";

    if (!["NSE", "BSE", "MCX", "GLOBAL", "ALL"].includes(exchRaw)) {
      return Response.json(
        { error: "Invalid exchange filter. Use NSE, BSE, MCX, GLOBAL, or ALL." },
        { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
      );
    }
    if (!["EQUITY", "INDEX", "FUTURE", "FX", "ALL"].includes(segRaw)) {
      return Response.json(
        { error: "Invalid segment filter. Use EQUITY, INDEX, FUTURE, FX, or ALL." },
        { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
      );
    }

    const user = await getAuthenticatedUser(request).catch(() => null);
    const publicAllowed = isPublicExchangeRedistributionEnabled();
    const isPrivate = Boolean(user) && !publicAllowed;

    return await withPublicEdgeCache(
      request,
      {
        tags: ["eod-market", "instruments"],
        isPrivate,
      },
      async () => {
        const matches = searchMarketSymbols(q, {
          limit,
          exchange: exchRaw,
          assetClass: segRaw,
        });
        const exchangePermitted = canAccessExchangeMarketData(Boolean(user)).allowed;
        // Read cached IndianAPI quotes/closes from D1 without burning live API credits on every keystroke.
        const quoteIds =
          includeQuotes && exchangePermitted && q.length >= 2
            ? matches.filter((m) => m.supportedByIndianApi).slice(0, 6).map((m) => m.id)
            : [];
        const quotes =
          quoteIds.length > 0
            ? await getMarketQuotes(quoteIds, { cacheOnly: true, concurrency: 6, timeoutMs: 2_500 }).catch(() => new Map())
            : new Map();

        const instruments = matches.map((entry) => {
          const live = quotes.get(entry.id) ?? null;
          return {
            id: entry.id,
            exchange: entry.exchange,
            segment: entry.assetClass,
            tradingSymbol: entry.providerSymbol,
            symbol: entry.symbol,
            providerSymbol: entry.providerSymbol,
            token: "",
            name: entry.name,
            mic: entry.mic,
            currency: entry.currency,
            unit: entry.unit,
            timezone: entry.timezone,
            expiry: null,
            lotSize: 1,
            tickSize: null,
            instrumentType: entry.assetClass,
            label: entry.label,
            market: entry.exchange,
            assetClass: entry.assetClass,
            sector: entry.sector,
            aliases: entry.aliases,
            supportedByIndianApi: entry.supportedByIndianApi,
            unsupportedReason: entry.unsupportedReason ?? null,
            mappingStatus: "VERIFIED_REGISTRY",
            availabilityState: entry.supportedByIndianApi
              ? ("DATA_CONNECTED" as const)
              : ("UNSUPPORTED" as const),
            quote: live
              ? {
                  price: live.price,
                  previousClose: live.previousClose,
                  change: live.change,
                  changePct: live.changePct,
                  currency: live.currency,
                  marketTimeUTC: live.marketTimeUTC,
                  marketState: live.marketState,
                  isLive: live.isLive,
                  stale: live.stale,
                }
              : null,
          };
        });

        return Response.json(
          {
            source: "MARKET_REGISTRY",
            instruments,
            totalReturned: instruments.length,
            accessScope: exchangePermitted ? "AUTHENTICATED_INDIANAPI" : "REGISTRY_DISCOVERY_ONLY",
          },
          {
            status: 200,
            headers: isPrivate ? PRIVATE_NO_STORE_HEADERS : PUBLIC_HEADERS,
          },
        );
      },
    );
  } catch {
    return Response.json(
      { error: "Instrument search unavailable." },
      { status: 503, headers: PRIVATE_NO_STORE_HEADERS },
    );
  }
}
