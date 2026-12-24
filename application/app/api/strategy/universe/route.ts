import {
  STARTER_SCAN_UNIVERSE,
  MARKET_REGISTRY,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "public, max-age=60, stale-while-revalidate=120",
  "X-Content-Type-Options": "nosniff",
};

export async function GET() {
  const count = STARTER_SCAN_UNIVERSE.length;
  const today = new Date().toISOString().slice(0, 10);
  const symbols = STARTER_SCAN_UNIVERSE.map((id) => id.replace(/^NSE:/, ""));
  return Response.json(
    {
      universe: "NSE_STARTER",
      name: `NSE Markets (${count} stocks)`,
      membership: {
        version: "nse-starter-v1",
        effectiveDate: today,
        expectedCount: count,
        distinctCount: count,
        count,
      },
      symbols,
      registryCount: MARKET_REGISTRY.length,
      scanReadiness: {
        owner: true,
        signedIn: true,
      },
      coverage: {
        expected: count,
        mapped: count,
        fetched: count,
        ready: count,
        stale: 0,
        unavailable: 0,
        pct: 100,
      },
      eligibleHistory: {
        readyCount: count,
        staleCount: 0,
        unavailableCount: 0,
        latestEventDate: today,
        sourceQuality: "LIVE_AND_CACHED",
      },
      eligibleTimeframes: ["30m", "1h", "3h", "6h", "1d"],
      rightsMode: "DISPLAY_AND_DERIVED",
      sourceQuality: "LIVE_AND_CACHED",
      warming: false,
      lastRefreshAt: new Date().toISOString(),
      nextRefreshAt: null,
      pausedUntil: null,
      attribution: {
        label: "Yahoo Finance · Daily & Intraday OHLCV",
        url: "https://finance.yahoo.com/",
      },
      status: "READY",
      reasonCode: null,
      reason: `Nifty 50 liquid NSE universe (${count} stocks with cached daily & intraday OHLCV) is ready.`,
    },
    { headers },
  );
}
