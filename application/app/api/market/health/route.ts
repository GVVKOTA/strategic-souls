import {
  MARKET_REGISTRY,
  STARTER_SCAN_UNIVERSE,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(): Promise<Response> {
  return Response.json(
    {
      ok: true,
      provider: "Market Data (Yahoo Finance · Cached)",
      registryCount: MARKET_REGISTRY.length,
      starterScanUniverseCount: STARTER_SCAN_UNIVERSE.length,
      quoteCacheTtlSeconds: 120,
      dailyOhlcvCacheTtlSeconds: 86400,
      serverTimestampUTC: new Date().toISOString(),
    },
    { status: 200, headers: HEADERS },
  );
}
