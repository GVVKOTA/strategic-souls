import { getAuthenticatedUser } from "../../../../backend/auth/session";
import { body, HttpError, protectMutation } from "../../../../backend/middleware/security";
import { resolveIndianApiConfig } from "../../../../backend/services/market-data/providers";
import {
  isOwnerSubject,
  sharedUniverseReadiness,
} from "../../../../backend/services/market-data/shared-history";
import {
  getIndianApiUsageState,
  getNifty500CacheStatus,
  MARKET_REGISTRY,
  NIFTY500_FULL_SHARDS,
  NIFTY500_SHORT_SHARDS,
  NIFTY_500_SCAN_UNIVERSE,
  refreshIndianApiUsageStatus,
  rebuildNifty500PackShard,
  warmNifty500DailyBatch,
  type PackedNifty500Tier,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function GET() {
  const count = NIFTY_500_SCAN_UNIVERSE.length;
  const config = resolveIndianApiConfig();
  const [cache, usage, readiness] = await Promise.all([
    getNifty500CacheStatus(),
    getIndianApiUsageState(),
    sharedUniverseReadiness(),
  ]);
  const circuitOpen = usage.circuitOpen;
  const circuitOpenUntilIso = usage.circuitOpenUntil
    ? new Date(usage.circuitOpenUntil).toISOString()
    : null;
  const symbols = NIFTY_500_SCAN_UNIVERSE.map((id) => id.replace(/^NSE:/, ""));
  const uncachedRemaining = cache.missingCount;
  const usableBudget = Math.max(0, usage.estimatedRemaining - usage.safetyFloorRemaining);
  const planBlocker = !config.configured
    ? "INDIA_API_KEY is not configured in Worker secrets."
    : circuitOpen
      ? `IndianAPI circuit breaker active until ${circuitOpenUntilIso} (${usage.lastError ?? "upstream limit"}).`
      : uncachedRemaining > 0 && usableBudget < uncachedRemaining
        ? `Current IndianAPI free-tier budget (~${usage.estimatedRemaining} estimated credits remaining, ${usage.safetyFloorRemaining} reserved floor) cannot warm all ${uncachedRemaining} uncached Nifty 500 stocks without upgrading or waiting for credit renewal.`
        : null;

  return Response.json(
    {
      universe: "NIFTY_500",
      name: `Nifty 500 (${count} NSE stocks)`,
      source: "IndianAPI",
      membership: {
        version: "nifty-500-v1",
        effectiveDate: cache.latestBarDate ?? null,
        expectedCount: count,
        distinctCount: count,
        count,
      },
      symbols,
      registryCount: MARKET_REGISTRY.length,
      scanReadiness: {
        owner: config.configured && cache.cachedTotal > 0,
        signedIn: config.configured && cache.cachedTotal > 0,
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
    { headers: privateHeaders },
  );
}

/**
 * Owner-only bounded Nifty 500 D1 cache warm, pack rebuild, and usage probe endpoint.
 * Strictly respects IndianAPI quota floor, circuit breaker, and bounded batch sizes.
 */
export async function POST(request: Request) {
  try {
    protectMutation(request, 8_192);
    const user = await getAuthenticatedUser(request);
    if (!user || !isOwnerSubject(user.userId)) {
      throw new HttpError(403, "Owner authorization required.");
    }
    const input = await body(request, 8_192).catch(() => ({} as Record<string, unknown>));
    const action = String(input.action ?? "warm-nifty500");
    if (action === "check-usage") {
      const probe = await refreshIndianApiUsageStatus();
      return Response.json({ ok: true, action, usage: probe }, { headers: privateHeaders });
    }
    if (action === "rebuild-packs") {
      const tier: PackedNifty500Tier = input.tier === "full" ? "full" : "short";
      const maxShards = tier === "short" ? NIFTY500_SHORT_SHARDS : NIFTY500_FULL_SHARDS;
      const rawShard = Number(input.shard ?? 0);
      const shard = Number.isFinite(rawShard)
        ? Math.max(0, Math.min(maxShards - 1, Math.floor(rawShard)))
        : 0;
      const rebuilt = await rebuildNifty500PackShard(tier, shard);
      return Response.json({ ok: true, action, ...rebuilt }, { headers: privateHeaders });
    }
    if (action !== "warm-nifty500") {
      throw new HttpError(400, "Unsupported universe action.");
    }
    const rawBatch = Number(input.batchSize ?? 12);
    const batchSize = Number.isFinite(rawBatch) ? Math.max(1, Math.min(20, Math.round(rawBatch))) : 12;
    const cursor =
      typeof input.cursor === "number" && Number.isFinite(input.cursor)
        ? Math.floor(input.cursor)
        : undefined;
    const result = await warmNifty500DailyBatch({
      batchSize,
      cursor,
      concurrency: 3,
      timeoutMs: 8_000,
      maxFetchCalls: batchSize,
      ignoreMarketCalendar: input.forceOffTradingDay === true,
    });
    return Response.json({ ok: true, ...result }, { headers: privateHeaders });
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    return Response.json(
      { error: err instanceof HttpError ? err.message : "Warm batch failed." },
      { status, headers: privateHeaders },
    );
  }
}
