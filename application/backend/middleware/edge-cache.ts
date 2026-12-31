/**
 * Strategic Souls — Cloudflare Workers Edge Cache & Surgical Purge Utility.
 * Security invariants:
 * - NEVER caches authenticated, user-varying, or non-200 responses.
 * - Normalizes cache keys to headerless GET URLs so cookies/auth headers never enter cache keys.
 * - Safely degrades when `caches.default` is absent (e.g., Node.js unit/integration tests).
 */

export const PUBLIC_EDGE_CACHE_CONTROL =
  "public, max-age=300, stale-while-revalidate=3600";

export const PRIVATE_NO_STORE_HEADERS = Object.freeze({
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
});

export type PublicCacheTag =
  | "eod-market"
  | "calendar"
  | "instruments"
  | "presets"
  | "globe";

export interface EdgeCacheLike {
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
  delete(request: Request | string): Promise<boolean>;
}

export interface WorkersExecutionContextLike {
  waitUntil?: (promise: Promise<unknown>) => void;
  cache?: {
    purge?: (tags: readonly string[]) => Promise<void>;
  };
}

const CANONICAL_PUBLIC_PATHS_BY_TAG: Readonly<Record<PublicCacheTag, readonly string[]>> =
  Object.freeze({
    "eod-market": [
      "/api/overview",
      "/api/market/overview",
      "/api/market/overview?source=public-cache",
      "/api/pulse",
      "/api/strategy/scan?featured=1",
      "/api/market/public",
      "/api/market/sector-quotes",
      "/api/strategy/universe",
      "/api/market/health",
    ],
    calendar: [
      "/api/calendar",
      "/api/calendar/events",
      "/api/calendar/events?range=upcoming&country=ALL",
      "/api/calendar/events?range=all&country=ALL",
      "/api/calendar?range=upcoming&country=ALL",
    ],
    instruments: [
      "/api/instruments",
      "/api/market/instruments",
    ],
    presets: [
      "/api/scan/presets",
    ],
    globe: [
      "/api/globe/snapshot",
      "/api/intelligence",
      "/api/earth/conflicts?period=30d",
    ],
  });

const MAX_TRACKED_URLS = 250;
const isolateUrlsByTag = new Map<string, Set<string>>();

function trackCachedUrl(tags: readonly string[], url: string): void {
  for (const tag of tags) {
    let bucket = isolateUrlsByTag.get(tag);
    if (!bucket) {
      bucket = new Set<string>();
      isolateUrlsByTag.set(tag, bucket);
    }
    if (bucket.size >= MAX_TRACKED_URLS) {
      const oldest = bucket.values().next().value;
      if (oldest) bucket.delete(oldest);
    }
    bucket.add(url);
  }
}

export function resolveWorkersDefaultCache(
  override?: EdgeCacheLike | null,
): EdgeCacheLike | null {
  if (override !== undefined) return override;
  try {
    const cfCaches = (
      globalThis as unknown as { caches?: { default?: EdgeCacheLike } }
    ).caches;
    const def = cfCaches?.default;
    if (
      def &&
      typeof def.match === "function" &&
      typeof def.put === "function" &&
      typeof def.delete === "function"
    ) {
      return def;
    }
  } catch {
    return null;
  }
  return null;
}

export function canonicalPublicCacheUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  const sorted = [...parsed.searchParams.entries()].sort(
    ([aKey, aVal], [bKey, bVal]) =>
      aKey.localeCompare(bKey) || aVal.localeCompare(bVal),
  );
  parsed.search = "";
  for (const [k, v] of sorted) parsed.searchParams.append(k, v);
  parsed.hash = "";
  return parsed.toString();
}

export function buildPublicCacheHeaders(
  tags: readonly PublicCacheTag[],
  extra?: Record<string, string>,
): Record<string, string> {
  const normalizedTags = [...new Set(tags)].sort().join(",");
  return {
    "Cache-Control": PUBLIC_EDGE_CACHE_CONTROL,
    "Cache-Tag": normalizedTags,
    "X-Content-Type-Options": "nosniff",
    Vary: "Accept-Encoding",
    ...(extra ?? {}),
  };
}

export async function withPublicEdgeCache(
  request: Request,
  options: {
    tags: readonly PublicCacheTag[];
    isPrivate: boolean;
    cache?: EdgeCacheLike | null;
    ctx?: WorkersExecutionContextLike;
  },
  producer: () => Promise<Response>,
): Promise<Response> {
  if (request.method !== "GET" || options.isPrivate) {
    const raw = await producer();
    const res = new Response(raw.body, raw);
    res.headers.set("Cache-Control", "private, no-store");
    res.headers.set("X-Content-Type-Options", "nosniff");
    res.headers.delete("Cache-Tag");
    res.headers.set("X-Edge-Cache", "PRIVATE");
    return res;
  }
  const cacheUrl = canonicalPublicCacheUrl(request.url);
  const cacheKey = new Request(cacheUrl, { method: "GET" });
  const cache = resolveWorkersDefaultCache(options.cache);
  if (cache) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const cloned = new Response(hit.body, hit);
        cloned.headers.set("X-Edge-Cache", "HIT");
        return cloned;
      }
    } catch {
      // Cache lookup failures fall through cleanly to origin D1 read.
    }
  }
  const fresh = await producer();
  const response = new Response(fresh.body, fresh);
  const existingCc = response.headers.get("Cache-Control") ?? "";
  if (response.status !== 200 || /\b(private|no-store)\b/i.test(existingCc)) {
    response.headers.set("X-Edge-Cache", "BYPASS");
    return response;
  }
  const publicHeaders = buildPublicCacheHeaders(options.tags);
  for (const [k, v] of Object.entries(publicHeaders)) {
    response.headers.set(k, v);
  }
  response.headers.set("X-Edge-Cache", cache ? "MISS" : "BYPASS");
  if (cache) {
    trackCachedUrl(options.tags, cacheUrl);
    const putPromise = cache.put(cacheKey, response.clone()).catch(() => {});
    if (options.ctx?.waitUntil) {
      options.ctx.waitUntil(putPromise);
    } else {
      await putPromise;
    }
  }
  return response;
}

export async function purgePublicEdgeCache(options: {
  tags: readonly PublicCacheTag[];
  origin?: string;
  cache?: EdgeCacheLike | null;
  ctx?: WorkersExecutionContextLike;
  zoneId?: string;
  purgeToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  purgedTags: string[];
  deletedUrls: number;
  hookInvoked: boolean;
  zonePurgeCalled: boolean;
}> {
  const uniqueTags = [...new Set(options.tags)];
  let hookInvoked = false;
  if (options.ctx?.cache?.purge) {
    await options.ctx.cache.purge(uniqueTags).catch(() => {});
    hookInvoked = true;
  }
  const urlsToDelete = new Set<string>();
  const baseOrigin = (options.origin ?? "https://strategic-souls.vishnukota20071005.workers.dev").replace(/\/+$/, "");
  for (const tag of uniqueTags) {
    for (const path of CANONICAL_PUBLIC_PATHS_BY_TAG[tag] ?? []) {
      urlsToDelete.add(canonicalPublicCacheUrl(`${baseOrigin}${path}`));
    }
    const tracked = isolateUrlsByTag.get(tag);
    if (tracked) {
      for (const u of tracked) urlsToDelete.add(u);
      tracked.clear();
    }
  }
  let deletedUrls = 0;
  const cache = resolveWorkersDefaultCache(options.cache);
  if (cache) {
    for (const u of urlsToDelete) {
      const ok = await cache.delete(new Request(u, { method: "GET" })).catch(() => false);
      if (ok) deletedUrls++;
    }
  }
  let zonePurgeCalled = false;
  if (options.zoneId && options.purgeToken && uniqueTags.length > 0) {
    const fetcher = options.fetchImpl ?? fetch;
    await fetcher(
      `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(options.zoneId)}/purge_cache`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${options.purgeToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ tags: uniqueTags }),
      },
    ).catch(() => {});
    zonePurgeCalled = true;
  }
  return {
    purgedTags: uniqueTags,
    deletedUrls,
    hookInvoked,
    zonePurgeCalled,
  };
}
