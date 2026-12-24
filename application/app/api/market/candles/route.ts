import {
  getHistoricalOHLCV,
  resolveMarketSymbol,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const HEADERS = {
  "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
  "X-Content-Type-Options": "nosniff",
};

const ALLOWED_INTERVALS = new Set(["1d", "1wk", "1mo", "1h", "3h", "6h", "30m", "15m", "5m"]);

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const rawId = (params.get("id") ?? params.get("symbol") ?? "").trim();
    const interval = (params.get("interval") ?? "1d").trim();
    const daysRaw = Number(params.get("days") ?? "0");

    if (!rawId) {
      return Response.json(
        { error: "Instrument id query parameter is required (e.g. id=NSE:TCS or id=NSE:NIFTY)." },
        { status: 400, headers: HEADERS },
      );
    }
    if (!ALLOWED_INTERVALS.has(interval)) {
      return Response.json(
        { error: "Unsupported candle interval. Allowed values: 1d, 1wk, 1mo, 6h, 3h, 1h, 30m, 15m, 5m." },
        { status: 400, headers: HEADERS },
      );
    }

    const resolved = resolveMarketSymbol(rawId);
    if (!resolved) {
      return Response.json(
        { error: `Unknown market instrument "${rawId}".` },
        { status: 404, headers: HEADERS },
      );
    }

    const history = await getHistoricalOHLCV(resolved.id, interval);
    if (!history || history.bars.length === 0) {
      return Response.json(
        { error: `Historical candles temporarily unavailable for ${resolved.id}.` },
        { status: 503, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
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
          tradingSymbol: history.entry.yahooSymbol,
          exchange: history.entry.exchange,
          segment: history.entry.assetClass,
          mic: history.entry.mic,
          currency: history.entry.currency,
          unit: history.entry.unit,
          timezone: history.entry.timezone,
        },
        interval,
        source: history.source,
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
      { status: 200, headers: HEADERS },
    );
  } catch {
    return Response.json(
      { error: "Historical candles temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
    );
  }
}
