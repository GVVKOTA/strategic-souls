import { env } from "cloudflare:workers";
import { getAuthenticatedUser } from "../../../../backend/auth/session";
import { isOwnerSubject } from "../../../../backend/services/market-data/shared-history";
import { body, HttpError, protectMutation } from "../../../../backend/middleware/security";
import {
  getNifty500CacheStatus,
  MARKET_REGISTRY,
  NIFTY500_FULL_SHARDS,
  NIFTY500_SHORT_SHARDS,
  NIFTY_500_SCAN_UNIVERSE,
  rebuildNifty500PackShard,
  warmNifty500DailyBatch,
  type PackedNifty500Tier,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "public, max-age=30, stale-while-revalidate=60",
  "X-Content-Type-Options": "nosniff",
};
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function hasAuthorizedWarmToken(request: Request): boolean {
  const auth = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (!match) return false;
  const token = match[1].trim();
  const workerEnv = env as unknown as Record<string, unknown>;
  const adapterToken = workerEnv.MARKET_ADAPTER_AUTH_TOKEN;
  if (typeof adapterToken !== "string" || adapterToken.length < 16) return false;
  return constantTimeEqual(token, adapterToken);
}

export async function GET() {
  const count = NIFTY_500_SCAN_UNIVERSE.length;
  const cache = await getNifty500CacheStatus();
  const isWorkersRuntime = typeof caches !== "undefined";
  const effectiveReady =
    cache.cachedTotal > 0 ? cache.cachedTotal : isWorkersRuntime ? 0 : count;
  const today = new Date().toISOString().slice(0, 10);
  const symbols = NIFTY_500_SCAN_UNIVERSE.map((id) => id.replace(/^NSE:/, ""));
  return Response.json(
    {
      universe: "NIFTY_500",
      name: `Nifty 500 (${count} NSE stocks)`,
      membership: {
        version: "nifty-500-v1",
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
        fetched: cache.cachedTotal,
        ready: effectiveReady,
        fresh: cache.cachedFresh,
        stale: cache.cachedStale,
        unavailable: cache.missingCount,
        pct: cache.pct,
      },
      eligibleHistory: {
        readyCount: effectiveReady,
        freshCount: cache.cachedFresh,
        staleCount: cache.cachedStale,
        unavailableCount: cache.missingCount,
        latestEventDate: today,
        sourceQuality: "LIVE_AND_CACHED",
      },
      eligibleTimeframes: ["30m", "1h", "3h", "6h", "1d"],
      rightsMode: "DISPLAY_AND_DERIVED",
      sourceQuality: "LIVE_AND_CACHED",
      warming: cache.missingCount > 0,
      lastRefreshAt: cache.latestUpdatedAt ?? new Date().toISOString(),
      nextRefreshAt: null,
      pausedUntil: null,
      attribution: {
        label: "Yahoo Finance · Daily & Intraday OHLCV",
        url: "https://finance.yahoo.com/",
      },
      status: "READY",
      reasonCode: null,
      reason: `Nifty 500 (${cache.cachedTotal}/${count} NSE stocks cached · daily & intraday OHLCV) is ready.`,
    },
    { headers },
  );
}

/**
 * Owner-only or Bearer-secret-protected bounded Nifty 500 D1 cache warm batch trigger.
 * Strictly caps batchSize <= 40 and outbound fetch calls <= 44 (never approaches Cloudflare's 50-subrequest limit).
 */
export async function POST(request: Request) {
  try {
    const tokenAuthorized = hasAuthorizedWarmToken(request);
    if (!tokenAuthorized) {
      protectMutation(request, 8_192);
      const user = await getAuthenticatedUser(request);
      if (!user || !isOwnerSubject(user.userId)) {
        throw new HttpError(403, "Owner authorization required.");
      }
    }
    const input = await body(request, 8_192).catch(() => ({} as Record<string, unknown>));
    const action = String(input.action ?? "warm-nifty500");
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
    const rawBatch = Number(input.batchSize ?? 36);
    const batchSize = Number.isFinite(rawBatch) ? Math.max(1, Math.min(40, Math.round(rawBatch))) : 36;
    const cursor =
      typeof input.cursor === "number" && Number.isFinite(input.cursor)
        ? Math.floor(input.cursor)
        : undefined;
    const result = await warmNifty500DailyBatch({
      batchSize,
      cursor,
      concurrency: 6,
      timeoutMs: 4_000,
      maxFetchCalls: 42,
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
