import { getAuthenticatedUser } from "../../../../backend/auth/session";
import {
  canAccessExchangeMarketData,
  getHistoricalDailyPrices,
  isPublicExchangeRedistributionEnabled,
  resolveMarketSymbol,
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

const SUPPORTED_DAILY_INTERVALS = new Set(["1d", "1wk", "1mo"]);
const INTRADAY_INTERVALS = new Set(["1h", "3h", "6h", "30m", "15m", "5m"]);

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const rawId = (params.get("id") ?? params.get("symbol") ?? "").trim();
    const interval = (params.get("interval") ?? "1d").trim();
    const daysRaw = Number(params.get("days") ?? "0");

    if (!rawId) {
      return Response.json(
        { error: "Instrument id query parameter is required (e.g. id=NSE:TCS)." },
        { status: 400, headers: PRIVATE_HEADERS },
      );
    }
    if (INTRADAY_INTERVALS.has(interval)) {
      return Response.json(
        { error: "Intraday intervals are unavailable on the current IndianAPI plan. Use Daily (1d)." },
        { status: 400, headers: PRIVATE_HEADERS },
      );
    }
    if (!SUPPORTED_DAILY_INTERVALS.has(interval)) {
      return Response.json(
        { error: "Unsupported interval. Allowed values on current plan: 1d, 1wk, 1mo." },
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
        { error: "Sign in to access IndianAPI historical daily prices." },
        { status: 401, headers: PRIVATE_HEADERS },
      );
    }

    const resolved = resolveMarketSymbol(rawId);
    if (!resolved) {
      return Response.json(
        { error: `Unknown market instrument "${rawId}".` },
        { status: 404, headers: PRIVATE_HEADERS },
      );
    }
    if (!resolved.supportedByIndianApi) {
      return Response.json(
        { error: resolved.unsupportedReason ?? `Historical series unavailable for ${resolved.id} on current IndianAPI plan.` },
        { status: 503, headers: PRIVATE_HEADERS },
      );
    }

    const history = await getHistoricalDailyPrices(resolved.id, interval, { cacheOnly: true });
    if (!history || history.bars.length === 0) {
      return Response.json(
        { error: `Daily close history is currently unavailable for ${resolved.id}.` },
        { status: 503, headers: PRIVATE_HEADERS },
      );
    }

    const bars =
      Number.isFinite(daysRaw) && daysRaw > 0 && interval === "1d"
        ? history.bars.slice(-Math.max(1, Math.min(history.bars.length, Math.round(daysRaw))))
        : history.bars;

    return Response.json(
      {
        instrument: {
          id: history.entry.id,
          name: history.entry.name,
          symbol: history.entry.symbol,
          tradingSymbol: history.entry.providerSymbol,
          exchange: history.entry.exchange,
          segment: history.entry.assetClass,
          mic: history.entry.mic,
          currency: history.entry.currency,
          unit: history.entry.unit,
          timezone: history.entry.timezone,
        },
        interval,
        source: history.source,
        hasOhlc: false,
        lineage: history.lineage,
        cached: history.cached,
        stale: history.stale,
        retrievalTimestampUTC: history.retrievedAtUTC,
        quote: history.quote,
        candles: bars.map((b) => ({
          date: b.date,
          dateIST: b.date.slice(0, 10),
          timestampUTC: b.timestampUTC,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
        })),
      },
      { status: 200, headers: responseHeaders },
    );
  } catch {
    return Response.json(
      { error: "Historical daily prices temporarily unavailable." },
      { status: 503, headers: PRIVATE_HEADERS },
    );
  }
}
