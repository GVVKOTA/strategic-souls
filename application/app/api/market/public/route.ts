import { getAuthenticatedUser } from "../../../../backend/auth/session";
import {
  buildPublicCacheHeaders,
  PRIVATE_NO_STORE_HEADERS,
  withPublicEdgeCache,
} from "../../../../backend/middleware/edge-cache";
import { aggregateReferences } from "../../../../backend/engines/chart-analytics";
import type {
  AssetResearch,
  Interval,
} from "../../../../backend/services/market-data/data-types";
import { registryInstrument } from "../../../../backend/services/market-data/instrument-registry";
import { loadOfficialReferences } from "../../../../backend/services/market-data/official-references";
import {
  canAccessExchangeMarketData,
  getHistoricalDailyPrices,
  getMarketQuote,
  isPublicExchangeRedistributionEnabled,
  resolveMarketSymbol,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const PUBLIC_HEADERS = buildPublicCacheHeaders(["eod-market"]);
const PRIVATE_HEADERS = PRIVATE_NO_STORE_HEADERS;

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
      return await withPublicEdgeCache(
        request,
        { tags: ["eod-market"], isPrivate: false },
        async () =>
          Response.json(await loadOfficialReferences(), {
            headers: PUBLIC_HEADERS,
          }),
      );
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
          { status: 400, headers: PRIVATE_HEADERS },
        );
      }
      const user = await getAuthenticatedUser(request).catch(() => null);
      const exchangePermitted = canAccessExchangeMarketData(Boolean(user)).allowed;
      const resolved = resolveMarketSymbol(id);
      if (resolved) {
        const isIntraday = ["5m", "15m", "30m", "1h", "3h", "6h"].includes(interval);
        const marketCode =
          resolved.exchange === "NSE" || resolved.exchange === "BSE" || resolved.exchange === "MCX"
            ? resolved.exchange
            : "GLOBAL";
        const baseInstrument = {
          id: resolved.id,
          name: resolved.name,
          symbol: resolved.symbol,
          providerSymbol: resolved.providerSymbol,
          market: marketCode as "NSE" | "BSE" | "MCX" | "GLOBAL",
          mic: resolved.mic,
          type: resolved.assetClass,
          currency: resolved.currency,
          unit: resolved.unit,
          timezone: resolved.timezone,
        };
        if (!exchangePermitted || !resolved.supportedByIndianApi || isIntraday) {
          const reason = !exchangePermitted
            ? "Sign in to view IndianAPI exchange market data (public exchange redistribution is disabled on the current plan)."
            : !resolved.supportedByIndianApi
              ? (resolved.unsupportedReason ?? "This instrument is unavailable on the current IndianAPI plan.")
              : "Intraday bars are unavailable on the current IndianAPI plan. Select Daily (1D).";
          const asset: AssetResearch = {
            schemaVersion: "x2-data-1",
            id: resolved.id,
            name: resolved.name,
            instrument: baseInstrument,
            provider: "IndianAPI",
            sourceUrl: resolved.sourceUrl,
            state: "UNAVAILABLE",
            asOf: new Date().toISOString(),
            retrievedAt: null,
            unit: resolved.unit,
            currency: resolved.currency,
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
              derivedDisplay: false,
              storage: false,
            },
            limitations: [reason],
          };
          return Response.json(
            {
              asset,
              quote: null,
              layout: {
                version: 0,
                payload: { mode: "line", interval: "1d", indicators: [], drawings: [] },
                updatedAt: null,
              },
              publicOnly: !user,
            },
            { headers: PRIVATE_HEADERS },
          );
        }

        const [history, quote] = await Promise.all([
          getHistoricalDailyPrices(resolved.id, "1d", { cacheOnly: true }).catch(() => null),
          getMarketQuote(resolved.id, { cacheOnly: true }).catch(() => null),
        ]);
        const retrievedAt = history?.retrievedAtUTC ?? quote?.retrievedAtUTC ?? new Date().toISOString();
        const rawReferences = (history?.bars ?? []).map((bar) => ({
          date: bar.date,
          close: bar.close,
          volume: bar.volume,
          knownAt: retrievedAt,
        }));
        const references =
          interval === "1wk" || interval === "1mo"
            ? aggregateReferences(rawReferences, interval)
            : rawReferences;
        const hasHistory = references.length > 0;
        const hasVolume = (history?.bars ?? []).some((bar) => bar.volume !== null && bar.volume > 0);
        const asset: AssetResearch = {
          schemaVersion: "x2-data-1",
          id: resolved.id,
          name: resolved.name,
          instrument: baseInstrument,
          provider: "IndianAPI",
          sourceUrl: resolved.sourceUrl,
          state: hasHistory
            ? history?.stale
              ? "STALE"
              : "PUBLISHED_EOD"
            : quote
              ? "DELAYED"
              : "UNAVAILABLE",
          asOf:
            quote?.marketTimeUTC ??
            history?.bars.at(-1)?.timestampUTC ??
            retrievedAt,
          retrievedAt,
          unit: resolved.unit,
          currency: resolved.currency,
          interval,
          pointInTime: false,
          references,
          candles: [],
          fundamentals: [],
          statements: [],
          events: [],
          options: [],
          coverage: hasHistory
            ? {
                firstDate: references[0].date.slice(0, 10),
                lastDate: references[references.length - 1].date.slice(0, 10),
                bars: references.length,
              }
            : undefined,
          capabilities: {
            chart: hasHistory,
            candles: false,
            volume: hasVolume,
            fundamentals: false,
            events: false,
            options: false,
            analysis: hasHistory,
            derivedDisplay: hasHistory,
            storage: true,
          },
          limitations: hasHistory
            ? ["IndianAPI daily history provides Close + Volume only (Daily Close line chart; OHLC candlesticks require an OHLC plan)."]
            : ["IndianAPI daily history is not yet cached for this instrument."],
        };
        return Response.json(
          {
            asset,
            quote,
            layout: {
              version: 0,
              payload: { mode: "line", interval, indicators: [], drawings: [] },
              updatedAt: null,
            },
            publicOnly: !user && isPublicExchangeRedistributionEnabled(),
          },
          { headers: PRIVATE_HEADERS },
        );
      }

      const info = registryInstrument(id);
      const asset: AssetResearch = {
        schemaVersion: "x2-data-1",
        id,
        name: info?.name ?? id,
        instrument: null,
        provider: "IndianAPI",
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
        { headers: PRIVATE_HEADERS },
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
        route: "/api/market/public",
        errorClass: err instanceof Error ? err.name : "UnexpectedError",
      }),
    );
    return Response.json(
      { error: "Market data sources are temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
    );
  }
}
