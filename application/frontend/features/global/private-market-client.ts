"use client";
/**
 * Single typed client for Strategic Souls read-only /api/market/* endpoints.
 * Never holds API keys or calls exchange providers directly from the browser.
 */
import type {
  MarketErrorResponse,
  MarketQuoteResponse,
} from "../../../backend/services/market-data/data-types";
export class MarketClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly errorCode: string,
    message: string,
    public readonly actionHint: string,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}
async function fetchMarketJson<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = 15_000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(path, {
      ...init,
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      throw new MarketClientError(
        res.status,
        "UPSTREAM_ERROR",
        "Market-data endpoint returned an unreadable response.",
        "Retry shortly.",
      );
    }
    if (!res.ok) {
      const err = payload as Partial<MarketErrorResponse>;
      throw new MarketClientError(
        res.status,
        err.errorCode ?? "UPSTREAM_ERROR",
        err.error ?? "Market data temporarily unavailable.",
        err.actionHint ?? "Check source status and retry.",
        err.retryAfterMs,
      );
    }
    return payload as T;
  } catch (error) {
    if (error instanceof MarketClientError) throw error;
    if (controller.signal.aborted) {
      throw new MarketClientError(
        504,
        "TIMEOUT",
        "Market-data request timed out.",
        "Wait a moment and retry.",
      );
    }
    throw new MarketClientError(
      0,
      "OFFLINE",
      "Network connection interrupted while checking market data.",
      "Check your internet connection and retry.",
    );
  } finally {
    clearTimeout(timer);
  }
}
export function fetchMarketQuotes(
  ids?: readonly string[],
  options: { cacheOnly?: boolean } = {},
): Promise<MarketQuoteResponse> {
  const qs = new URLSearchParams();
  if (ids && ids.length > 0) qs.set("ids", ids.join(","));
  if (options.cacheOnly) qs.set("cacheOnly", "1");
  const query = qs.toString();
  return fetchMarketJson<MarketQuoteResponse>(
    `/api/market/quote${query ? `?${query}` : ""}`,
    undefined,
    15_000,
  );
}
