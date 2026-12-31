"use client";
/**
 * Strategic Souls — Lightweight Client-Side SWR Cache & Idle Prefetcher.
 * - Preserves tab data across route/tab transitions so switching tabs never wipes
 *   the screen into a blank skeleton.
 * - Strictly separates public shared cache entries from private in-memory entries;
 *   `clearPrivateSwrCache()` wipes all private entries immediately on sign-out.
 */

type CacheEntry<T> = {
  data: T;
  fetchedAt: number;
  staleAfterMs: number;
  isPrivate: boolean;
};

const MAX_ENTRIES = 120;
const memoryCache = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();
const prefetchedChunks = new Set<string>();

function evictOldestIfNeeded(): void {
  if (memoryCache.size < MAX_ENTRIES) return;
  const oldest = memoryCache.keys().next().value;
  if (oldest !== undefined) memoryCache.delete(oldest);
}

export function getCachedSWR<T>(key: string): {
  data: T;
  stale: boolean;
  fetchedAt: number;
} | null {
  const hit = memoryCache.get(key) as CacheEntry<T> | undefined;
  if (!hit) return null;
  const age = Date.now() - hit.fetchedAt;
  return {
    data: hit.data,
    stale: age >= hit.staleAfterMs,
    fetchedAt: hit.fetchedAt,
  };
}

export function setCachedSWR<T>(
  key: string,
  data: T,
  options: { staleAfterMs?: number; isPrivate?: boolean } = {},
): void {
  evictOldestIfNeeded();
  memoryCache.set(key, {
    data,
    fetchedAt: Date.now(),
    staleAfterMs: options.staleAfterMs ?? 60_000,
    isPrivate: options.isPrivate ?? false,
  });
}

export function clearPrivateSwrCache(): void {
  for (const [key, entry] of memoryCache.entries()) {
    if (entry.isPrivate) {
      memoryCache.delete(key);
    }
  }
}

export function clearAllSwrCache(): void {
  memoryCache.clear();
  inFlight.clear();
}

export async function fetchWithSWR<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: { staleAfterMs?: number; isPrivate?: boolean; force?: boolean } = {},
): Promise<T> {
  const existing = getCachedSWR<T>(key);
  if (existing && !existing.stale && !options.force) {
    return existing.data;
  }
  const active = inFlight.get(key) as Promise<T> | undefined;
  if (active) return active;
  const promise = fetcher()
    .then((fresh) => {
      setCachedSWR(key, fresh, options);
      return fresh;
    })
    .finally(() => {
      inFlight.delete(key);
    });
  inFlight.set(key, promise);
  return promise;
}

export function scheduleIdlePrefetch(task: () => void, delayMs = 450): () => void {
  if (typeof window === "undefined") return () => {};
  let cancelled = false;
  const run = () => {
    if (!cancelled) task();
  };
  const win = window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof win.requestIdleCallback === "function") {
    const id = win.requestIdleCallback(run, { timeout: Math.max(1200, delayMs) });
    return () => {
      cancelled = true;
      win.cancelIdleCallback?.(id);
    };
  }
  const timer = window.setTimeout(run, delayMs);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}

export function prefetchOnce(
  tag: string,
  loader: () => Promise<unknown>,
): void {
  if (prefetchedChunks.has(tag)) return;
  prefetchedChunks.add(tag);
  void loader().catch(() => {
    prefetchedChunks.delete(tag);
  });
}
