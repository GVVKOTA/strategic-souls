import { resolveIndianApiConfig } from "../../../../backend/services/market-data/providers";
import {
  getIndianApiUsageState,
  getNifty500CacheStatus,
  isPublicExchangeRedistributionEnabled,
  MARKET_REGISTRY,
  NIFTY_500_SCAN_UNIVERSE,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(): Promise<Response> {
  const config = resolveIndianApiConfig();
  const [cache, usage] = await Promise.all([
    getNifty500CacheStatus().catch(() => null),
    getIndianApiUsageState().catch(() => null),
  ]);
  const circuitOpen = Boolean(usage?.circuitOpen);
  const ok = config.configured && !circuitOpen;

  return Response.json(
    {
      ok,
      status: !config.configured
        ? "UNCONFIGURED"
        : circuitOpen
          ? "CIRCUIT_OPEN"
          : (cache?.cachedTotal ?? 0) >= NIFTY_500_SCAN_UNIVERSE.length
            ? "READY"
            : (cache?.cachedTotal ?? 0) > 0
              ? "PARTIAL"
              : "WARMING",
      provider: "IndianAPI",
      host: config.host,
      configured: config.configured,
      publicExchangeRedistributionEnabled: isPublicExchangeRedistributionEnabled(),
      registryCount: MARKET_REGISTRY.length,
      nifty500Count: NIFTY_500_SCAN_UNIVERSE.length,
      capabilities: {
        dailyCloseAndVolume: true,
        ohlc: false,
        intraday: false,
        mcxCommodities: true,
        indianIndices: false,
      },
      cache: cache ?? {
        total: NIFTY_500_SCAN_UNIVERSE.length,
        cachedTotal: 0,
        cachedFresh: 0,
        cachedStale: 0,
        missingCount: NIFTY_500_SCAN_UNIVERSE.length,
        latestUpdatedAt: null,
        latestBarDate: null,
        pct: 0,
      },
      quota: usage
        ? {
            callsMade: usage.callsMade,
            estimatedRemaining: usage.estimatedRemaining,
            safetyFloorRemaining: usage.safetyFloorRemaining,
            usageEndpointSupported: usage.usageEndpointSupported,
            circuitOpen,
            circuitOpenUntil: usage.circuitOpenUntil ? new Date(usage.circuitOpenUntil).toISOString() : null,
            circuitReason: usage.lastError,
          }
        : null,
      quoteCacheTtlSeconds: 600,
      dailyHistoryCacheTtlSeconds: 86400,
      serverTimestampUTC: new Date().toISOString(),
    },
    { status: ok ? 200 : 503, headers: HEADERS },
  );
}
