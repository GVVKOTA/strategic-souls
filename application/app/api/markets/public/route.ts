import {
  aggregateCandles,
  aggregateReferences,
} from "../../../../backend/engines/chart-analytics";
import type {
  AssetResearch,
  Candle,
  Interval,
} from "../../../../backend/services/market-data/data-types";
import { registryInstrument } from "../../../../backend/services/market-data/instrument-registry";
import { loadOfficialReferences } from "../../../../backend/services/market-data/official-references";
import {
  getHistoricalOHLCV,
  getMarketQuote,
  resolveMarketSymbol,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const PUBLIC_HEADERS = {
  "Cache-Control": "public, max-age=60, stale-while-revalidate=120",
  "X-Content-Type-Options": "nosniff",
};

function isPublicOfficialId(id: string): boolean {
  return (
    id.startsWith("ECB:") ||
    id.startsWith("UST:") ||
    id.startsWith("TREASURY:")
  );
}

const ALLOWED_INTERVALS = new Set(["1d", "1wk", "1mo", "5m", "15m", "30m", "1h", "3h", "6h"]);

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const id = params.get("id");
    if (!id) {
      return Response.json(await loadOfficialReferences(), { headers: PUBLIC_HEADERS });
    }
    if (id.length > 80) {
      return Response.json(
        { error: "Invalid instrument identifier." },
        { status: 400, headers: PUBLIC_HEADERS },
      );
    }
    const rawInterval = params.get("interval") ?? "1d";
    if (!ALLOWED_INTERVALS.has(rawInterval)) {
      return Response.json(
        { error: "Unsupported chart interval." },
        { status: 400, headers: PUBLIC_HEADERS },
      );
    }
    const interval = rawInterval as Interval;

    if (!isPublicOfficialId(id)) {
      if (!/^[A-Z0-9^._:&=-]{1,80}$/i.test(id)) {
        return Response.json(
          { error: "Invalid instrument identifier." },
          { status: 400, headers: PUBLIC_HEADERS },
        );
      }
      const resolved = resolveMarketSymbol(id);
      if (resolved) {
        const [history, quote] = await Promise.all([
          getHistoricalOHLCV(resolved.id, interval).catch(() => null),
          getMarketQuote(resolved.id).catch(() => null),
        ]);
        const isIntraday = ["5m", "15m", "30m", "1h", "3h", "6h"].includes(interval);
        const marketCode =
          resolved.exchange === "NSE" || resolved.exchange === "BSE" || resolved.exchange === "MCX"
            ? resolved.exchange
            : "GLOBAL";
        const rawCandles: Candle[] = (history?.bars ?? []).map((bar) => ({
          date: bar.date,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          adjustedClose: null,
          volume: bar.volume,
          openInterest: null,
          knownAt: history?.retrievedAtUTC ?? new Date().toISOString(),
          adjustment: "RAW",
          provider: history?.source ?? "Yahoo Finance",
        }));
        const candles =
          !isIntraday && (interval === "1wk" || interval === "1mo")
            ? aggregateCandles(rawCandles, interval)
            : rawCandles;
        const references = candles.map((c) => ({
          date: c.date,
          close: c.close,
          knownAt: c.knownAt,
        }));
        const retrievedAt = history?.retrievedAtUTC ?? quote?.retrievedAtUTC ?? new Date().toISOString();
        const asset: AssetResearch = {
          schemaVersion: "x2-data-1",
          id: resolved.id,
          name: resolved.name,
          instrument: {
            id: resolved.id,
            name: resolved.name,
            symbol: resolved.symbol,
            providerSymbol: resolved.yahooSymbol,
            market: marketCode,
            mic: resolved.mic,
            type: resolved.assetClass,
            currency: resolved.currency,
            unit: resolved.unit,
            timezone: resolved.timezone,
          },
          provider: history?.source ?? "Yahoo Finance",
          sourceUrl: resolved.sourceUrl,
          state:
            candles.length > 0
              ? history?.stale
                ? "STALE"
                : quote?.isLive
                  ? "LIVE"
                  : "DELAYED"
              : "UNAVAILABLE",
          asOf: quote?.marketTimeUTC ?? retrievedAt,
          retrievedAt,
          unit: resolved.unit,
          currency: resolved.currency,
          interval,
          pointInTime: false,
          references,
          candles,
          fundamentals: [],
          statements: [],
          events: [],
          options: [],
          coverage:
            candles.length > 0
              ? {
                  firstDate: candles[0].date.slice(0, 10),
                  lastDate: candles[candles.length - 1].date.slice(0, 10),
                  bars: candles.length,
                }
              : undefined,
          capabilities: {
            chart: candles.length > 0,
            candles: candles.length > 0,
            volume: candles.some((c) => c.volume !== null && c.volume > 0),
            fundamentals: false,
            events: false,
            options: false,
            analysis: candles.length > 0,
            derivedDisplay: candles.length > 0,
            storage: true,
          },
          limitations: candles.length > 0 ? [] : ["Market history is temporarily unavailable for this instrument."],
        };
        return Response.json(
          {
            asset,
            quote,
            layout: {
              version: 0,
              payload: { mode: "candles", interval, indicators: [], drawings: [] },
              updatedAt: null,
            },
            publicOnly: true,
          },
          { headers: PUBLIC_HEADERS },
        );
      }

      const info = registryInstrument(id);
      const asset: AssetResearch = {
        schemaVersion: "x2-data-1",
        id,
        name: info?.name ?? id,
        instrument: null,
        provider: "Market data",
        sourceUrl: info?.sourceUrl ?? "",
        state: "UNAVAILABLE",
        asOf: new Date().toISOString(),
        retrievedAt: null,
        unit: "Unavailable",
        currency: "",
        interval,
        pointInTime: false,
        references: [],
        candles: [],
        fundamentals: [],
        statements: [],
        events: [],
        options: [],
        capabilities: {
          chart: false,
          candles: false,
          volume: false,
          fundamentals: false,
          events: false,
          options: false,
          analysis: false,
          storage: false,
        },
        limitations: ["Instrument symbol not found in market registry."],
      };
      return Response.json(
        {
          asset,
          layout: {
            version: 0,
            payload: { mode: "line", interval, indicators: [], drawings: [] },
            updatedAt: null,
          },
          publicOnly: true,
        },
        { headers: PUBLIC_HEADERS },
      );
    }

    const m = await loadOfficialReferences();
    const q = [...m.quotes, ...m.yields].find((p) => p.id === id);
    const h = m.fxHistory.find((p) => p.id === id);
    if (!q) {
      return Response.json(
        { error: "Official reference instrument not found." },
        { status: 404, headers: PUBLIC_HEADERS },
      );
    }
    const asset: AssetResearch = {
      schemaVersion: "x2-data-1",
      id,
      name: q.label,
      instrument: null,
      provider: q.provider,
      sourceUrl: q.sourceUrl,
      state: q.state,
      asOf: m.asOf,
      retrievedAt: q.retrievedAt,
      unit: q.unit,
      currency: q.currency,
      interval,
      pointInTime: false,
      references: h
        ? aggregateReferences(h.points, interval === "1wk" || interval === "1mo" ? interval : "1d")
        : q.value === null
          ? []
          : [{ date: q.sourceDate!, close: q.value, knownAt: q.retrievedAt! }],
      candles: [],
      fundamentals: [],
      statements: [],
      events: [],
      options: [],
      capabilities: {
        chart: !!h,
        candles: false,
        volume: false,
        fundamentals: false,
        events: false,
        options: false,
        analysis: !!h && h.canAnalyze,
        derivedDisplay: !!h && h.canAnalyze,
        storage: false,
      },
      limitations: ["Daily official reference rate."],
    };
    return Response.json(
      {
        asset,
        layout: {
          version: 0,
          payload: { mode: "line", interval, indicators: [], drawings: [] },
          updatedAt: null,
        },
        publicOnly: true,
      },
      { headers: PUBLIC_HEADERS },
    );
  } catch (err) {
    console.warn(
      JSON.stringify({
        event: "markets_public_unavailable",
        route: "/api/markets/public",
        errorClass: err instanceof Error ? err.name : "UnexpectedError",
      }),
    );
    return Response.json(
      { error: "Market data sources are temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
    );
  }
}
