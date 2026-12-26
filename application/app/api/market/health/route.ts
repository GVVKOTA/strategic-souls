import { resolveIndianApiConfig } from "../../../../backend/services/market-data/providers";
import {
  getIndianApiUsageState,
  getNifty50CacheStatus,
  isPublicExchangeRedistributionEnabled,
  MARKET_REGISTRY,
  NIFTY_50_SCAN_UNIVERSE,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const HEADERS = {
  "Cache-Control": "public, max-age=60, s-maxage=300",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(): Promise<Response> {
  const config = resolveIndianApiConfig();
  const [cache, usage] = await Promise.all([
    getNifty50CacheStatus().catch(() => null),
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
          : (cache?.cachedTotal ?? 0) >= NIFTY_50_SCAN_UNIVERSE.length
            ? "READY"
            : (cache?.cachedTotal ?? 0) > 0
              ? "PARTIAL"
              : "WARMING",
      provider: "IndianAPI",
      host: config.host,
      configured: config.configured,
      publicExchangeRedistributionEnabled: isPublicExchangeRedistributionEnabled(),
      registryCount: MARKET_REGISTRY.length,
      nifty50Count: NIFTY_50_SCAN_UNIVERSE.length,
      cronSchedule: "15,20,25 10 * * 1-5 (15:45–15:55 IST Mon–Fri)",
      capabilities: {
        dailyCloseAndVolume: true,
        ohlc: false,
        intraday: false,
        mcxCommodities: true,
        indianIndices: false,
      },
      cache: cache
        ? {
            totalUniverse: cache.totalUniverse,
            cachedTotal: cache.cachedTotal,
            cachedFresh: cache.cachedFresh,
            cachedStale: cache.cachedStale,
            missingCount: cache.missingCount,
            pct: cache.pct,
            latestUpdatedAt: cache.latestUpdatedAt,
            latestBarDate: cache.latestBarDate,
          }
        : {
            totalUniverse: NIFTY_50_SCAN_UNIVERSE.length,
            cachedTotal: 0,
            cachedFresh: 0,
            cachedStale: 0,
            missingCount: NIFTY_50_SCAN_UNIVERSE.length,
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
      quoteCacheTtlSeconds: 120,
      dailyHistoryCacheTtlSeconds: 86400,
      serverTimestampUTC: new Date().toISOString(),
    },
    { status: ok ? 200 : 503, headers: HEADERS },
  );
}
