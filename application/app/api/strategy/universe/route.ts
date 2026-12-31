import {
  buildPublicCacheHeaders,
  withPublicEdgeCache,
} from "../../../../backend/middleware/edge-cache";
import { resolveIndianApiConfig } from "../../../../backend/services/market-data/providers";
import { sharedUniverseReadiness } from "../../../../backend/services/market-data/shared-history";
import {
  getIndianApiUsageState,
  getNifty50CacheStatus,
  MARKET_REGISTRY,
  NIFTY_50_SCAN_UNIVERSE,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const PUBLIC_HEADERS = buildPublicCacheHeaders(["eod-market"]);

export async function GET(request?: Request) {
  const req = request ?? new Request("https://strategic-souls.local/api/strategy/universe");
  return await withPublicEdgeCache(
    req,
    { tags: ["eod-market"], isPrivate: false },
    async () => {
      const count = NIFTY_50_SCAN_UNIVERSE.length;
      const config = resolveIndianApiConfig();
      const [cache, usage, readiness] = await Promise.all([
        getNifty50CacheStatus(),
        getIndianApiUsageState(),
        sharedUniverseReadiness(),
      ]);
      const circuitOpen = usage.circuitOpen;
      const circuitOpenUntilIso = usage.circuitOpenUntil
        ? new Date(usage.circuitOpenUntil).toISOString()
        : null;
      const symbols = NIFTY_50_SCAN_UNIVERSE.map((id) => id.replace(/^NSE:/, ""));
      const uncachedRemaining = cache.missingCount;
      const usableBudget = Math.max(0, usage.estimatedRemaining - usage.safetyFloorRemaining);
      const planBlocker = !config.configured
        ? "INDIA_API_KEY is not configured in Worker secrets."
        : circuitOpen
          ? `IndianAPI circuit breaker active until ${circuitOpenUntilIso} (${usage.lastError ?? "upstream limit"}).`
          : uncachedRemaining > 0 && usableBudget <= 0
            ? `IndianAPI safety floor reached (${usage.estimatedRemaining} est. remaining <= ${usage.safetyFloorRemaining} reserved credits).`
            : null;

      return Response.json(
        {
          universe: "NIFTY_50",
          name: `Nifty 50 (${count} NSE stocks)`,
          source: "IndianAPI",
          cronSchedule: "15,20,25 10 * * 1-5 (15:45–15:55 IST Mon–Fri)",
          membership: {
            version: "nifty-50-v1",
            effectiveDate: cache.latestBarDate ?? null,
            expectedCount: count,
            distinctCount: count,
            count,
          },
          symbols,
          registryCount: MARKET_REGISTRY.length,
          scanReadiness: {
            public: cache.cachedTotal > 0,
            signedIn: cache.cachedTotal > 0,
          },
          coverage: {
            expected: count,
            mapped: count,
            loaded: cache.cachedTotal,
            fetched: cache.cachedTotal,
            ready: cache.cachedTotal,
            eligible: cache.cachedTotal,
            fresh: cache.cachedFresh,
            stale: cache.cachedStale,
            excluded: cache.missingCount,
            unavailable: cache.missingCount,
            latestDate: cache.latestBarDate,
            pct: cache.pct,
          },
          eligibleHistory: {
            readyCount: cache.cachedTotal,
            freshCount: cache.cachedFresh,
            staleCount: cache.cachedStale,
            unavailableCount: cache.missingCount,
            latestEventDate: cache.latestBarDate,
            sourceQuality:
              cache.cachedFresh > 0
                ? "INDIANAPI_DAILY_CLOSE_AND_VOLUME"
                : cache.cachedStale > 0
                  ? "CACHED_STALE"
                  : "UNAVAILABLE",
          },
          eligibleTimeframes: ["1d"],
          capabilities: {
            dailyCloseAndVolume: true,
            ohlc: false,
            intraday: false,
          },
          rightsMode: readiness.rightsMode,
          sourceQuality:
            cache.cachedFresh > 0
              ? "INDIANAPI_DAILY_CLOSE_AND_VOLUME"
              : cache.cachedStale > 0
                ? "CACHED_STALE"
                : "UNAVAILABLE",
          warming: config.configured && !circuitOpen && cache.missingCount > 0 && usableBudget > 0,
          lastRefreshAt: cache.latestUpdatedAt,
          nextRefreshAt: null,
          pausedUntil: circuitOpenUntilIso,
          quota: {
            callsMade: usage.callsMade,
            estimatedRemaining: usage.estimatedRemaining,
            safetyFloorRemaining: usage.safetyFloorRemaining,
            usageEndpointSupported: usage.usageEndpointSupported,
            circuitOpen,
            circuitOpenUntil: circuitOpenUntilIso,
            circuitReason: usage.lastError,
          },
          planBlocker,
          attribution: {
            label: "IndianAPI · Daily Close + Volume",
            url: "https://indianapi.in/",
          },
          status: readiness.status,
          reasonCode: readiness.reasonCode,
          reason: readiness.reason,
        },
        { headers: PUBLIC_HEADERS },
      );
    },
  );
}
