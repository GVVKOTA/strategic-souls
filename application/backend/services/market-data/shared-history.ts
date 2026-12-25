import { env } from "cloudflare:workers";
import type { ScanUniversePreset } from "../research/research";
import {
  getIndianApiUsageState,
  getMarketQuotes,
  getNifty500CacheStatus,
  INDIANAPI_DOCS_URL,
  NIFTY_500_SCAN_UNIVERSE,
  STARTER_SCAN_UNIVERSE,
  warmNifty500DailyBatch,
  type IndianApiUsageState,
} from "../../../src/lib/marketData";
import { getIndianExchangeSession } from "./exchange-calendar";
import { resolveIndianApiConfig } from "./providers";
import type {
  Candle,
  Instrument,
  Interval,
  ProviderConfig,
  SharedErrorCode,
  SharedHistoryGrant,
  SharedRightsMode,
} from "./data-types";

export { SHARED_HISTORY_LABEL } from "./data-types";
export type NativeHistoryInterval = "1d";
export type SharedGrant = ProviderConfig & { sharedHistory: SharedHistoryGrant };
export type SharedHistory = {
  config: SharedGrant;
  instrument: Instrument;
  row: {
    instrument_id: string;
    interval: string;
    provider: string;
    config_version: number;
    first_event: string;
    last_event: string;
    bar_count: number;
    payload: string;
    received_at: number;
    expires_at: number;
  };
  candles: Candle[];
  prices: Array<{ date: string; close: number; volume: number | null }> | null;
  state: "PUBLISHED_EOD" | "STALE";
};

export type SharedUniverseReadiness = {
  status: "READY" | "PARTIAL" | "WARMING" | "UNAVAILABLE";
  reasonCode: SharedErrorCode | null;
  reason: string;
  rightsMode: SharedRightsMode;
  warming: boolean;
  sourceQuality: "PUBLISHED_EOD" | "STALE" | "UNAVAILABLE";
  eligibleIntervals: Interval[];
  latestEventDate: string | null;
  lastRefreshAt: string | null;
  nextRefreshAt: string | null;
  pausedUntil: string | null;
  attribution: { label: string; url: string } | null;
  membership: {
    version: string;
    effectiveDate: string;
    expectedCount: number;
    distinctCount: number;
    count: number;
    validatedAt?: string;
    rightsExpiresAt?: string | null;
  } | null;
  coverage: {
    expected: number;
    mapped: number;
    fetched: number;
    ready: number;
    stale: number;
    unavailable: number;
    pct: number;
  };
  quota?: IndianApiUsageState;
  providers: Array<Record<string, unknown>>;
};

export function isOwnerSubject(subject: string): boolean {
  const owner = (env as unknown as Record<string, unknown>).X2_OWNER_SUBJECT;
  return typeof owner === "string" && owner.length > 0 && owner === subject;
}

const VALID_INTERVALS = new Set<string>(["1min", "5m", "15m", "30m", "1h", "3h", "6h", "1d", "1wk", "1mo"]);

export async function canScanExchange(
  subjectOrInterval: string,
  intervalOrIds: Interval | readonly string[] = "1d",
  intervalArg?: Interval,
): Promise<boolean> {
  const interval = VALID_INTERVALS.has(subjectOrInterval)
    ? (subjectOrInterval as Interval)
    : typeof intervalOrIds === "string" && VALID_INTERVALS.has(intervalOrIds)
      ? (intervalOrIds as Interval)
      : (intervalArg ?? "1d");
  if (interval !== "1d" && interval !== "1wk" && interval !== "1mo") return false;
  const cfg = resolveIndianApiConfig();
  const cache = await getNifty500CacheStatus();
  return cache.cachedTotal > 0 || cfg.configured;
}

export async function scanScopeInstruments(preset: ScanUniversePreset, _interval: Interval): Promise<string[]> {
  void _interval;
  if (preset === "ECB_DAILY") return ["ECB:USDINR", "ECB:EURINR", "ECB:EURUSD"];
  return [...STARTER_SCAN_UNIVERSE];
}

export async function hasLegacySharedCommercialConfig(_now = Date.now()): Promise<boolean> {
  void _now;
  return false;
}

export const nativeInterval = (_interval: Interval): NativeHistoryInterval => {
  void _interval;
  return "1d";
};

export function hasSharedDerivedRights(config: ProviderConfig, now = Date.now()): config is SharedGrant {
  return (
    config.enabled &&
    config.rights.verified &&
    config.rights.analysis &&
    config.rights.storage &&
    config.rights.derivedDisplay === true &&
    Date.parse(config.rights.expiresAt) > now &&
    Boolean(config.sharedHistory)
  );
}

export function hasSharedDisplayRights(config: ProviderConfig, now = Date.now()): config is SharedGrant {
  return hasSharedDerivedRights(config, now) && config.rights.display && config.rights.redistribution;
}

export function hasSharedRights(
  config: ProviderConfig,
  now = Date.now(),
  purpose: "display" | "dashboard" | "scan" | "ingestion" = "scan",
): config is SharedGrant {
  return purpose === "display"
    ? hasSharedDisplayRights(config, now)
    : hasSharedDerivedRights(config, now);
}

export function sharedRightsMode(config: ProviderConfig, now = Date.now()): SharedRightsMode {
  if (hasSharedDisplayRights(config, now)) return "DISPLAY_AND_DERIVED";
  if (hasSharedDerivedRights(config, now)) return "DERIVED_ONLY";
  return "NONE";
}

export async function sharedHistoryGrants(): Promise<SharedGrant[]> {
  return [];
}

export function sharedDailyEventAt(_instrument: Instrument, day: string): string {
  void _instrument;
  return `${day.slice(0, 10)}T10:00:00.000Z`;
}

export function normalizedSharedBars(raw: Candle[]): Candle[] {
  return raw;
}

export function eligibleSharedPeriods<T extends { date: string }>(rows: T[]): T[] {
  return rows;
}

export async function readSharedHistoryBatch(): Promise<Map<string, SharedHistory>> {
  return new Map();
}

export async function readSharedHistory(): Promise<SharedHistory | null> {
  return null;
}

export const activeContract = (_instrument: Instrument, _at: number) => {
  void _instrument;
  void _at;
  return true;
};

export async function readSharedDailyQuotes() {
  return new Map<
    string,
    {
      id: string;
      instrument: Instrument;
      providerId: string;
      value: number;
      priorClose: number | null;
      pctChange: number | null;
      latestDate: string;
      referenceDate: string | null;
      unit: string;
      quality: "PUBLISHED_EOD" | "STALE";
      receivedAt: string;
      expiresAt: number;
      attribution: { label: string; url: string };
    }
  >();
}

export async function hasReadySharedHistory(): Promise<boolean> {
  const cache = await getNifty500CacheStatus();
  return cache.cachedTotal > 0;
}

export async function sharedIngestionHealth() {
  const [cache, usage] = await Promise.all([
    getNifty500CacheStatus(),
    getIndianApiUsageState(),
  ]);
  const cfg = resolveIndianApiConfig();
  return {
    ready: cache.cachedTotal > 0,
    configured: cfg.configured,
    provider: "IndianAPI",
    universeCount: STARTER_SCAN_UNIVERSE.length,
    cachedCount: cache.cachedTotal,
    freshCount: cache.cachedFresh,
    staleCount: cache.cachedStale,
    circuitOpen: usage.circuitOpen,
    refreshedAt: cache.latestUpdatedAt,
  };
}

/**
 * Dynamically computed readiness strictly from real IndianAPI config, D1 cache, and quota state.
 * Never hardcodes READY or 100% coverage when cache is empty or quota/circuit blocked.
 */
export async function sharedUniverseReadiness(now = Date.now()): Promise<SharedUniverseReadiness> {
  const [cache, usage] = await Promise.all([
    getNifty500CacheStatus(now),
    getIndianApiUsageState(now),
  ]);
  const cfg = resolveIndianApiConfig();
  const count = NIFTY_500_SCAN_UNIVERSE.length;
  const iso = new Date(now).toISOString();
  const today = iso.slice(0, 10);
  const publicEnabled =
    String((env as unknown as Record<string, unknown>).ENABLE_PUBLIC_EXCHANGE_QUOTES ?? "false")
      .toLowerCase() === "true";

  let status: SharedUniverseReadiness["status"] = "UNAVAILABLE";
  let reasonCode: SharedErrorCode | null = null;
  let reason = "IndianAPI server credential (INDIA_API_KEY) is not configured.";

  if (cache.cachedTotal >= count && cache.cachedFresh > 0) {
    status = "READY";
    reasonCode = null;
    reason = `Nifty 500 (${cache.cachedTotal}/${count} loaded via IndianAPI · Daily Close & Volume).`;
  } else if (cache.cachedTotal > 0) {
    status = "PARTIAL";
    if (usage.circuitOpen) {
      reasonCode = "PROVIDER_RATE_LIMITED";
      reason = `Loaded ${cache.cachedTotal}/${count} IndianAPI stocks; background warming paused (${usage.lastError ?? "circuit open"}).`;
    } else if (usage.estimatedRemaining <= usage.safetyFloorRemaining) {
      reasonCode = "PROVIDER_RATE_LIMITED";
      reason = `Loaded ${cache.cachedTotal}/${count} IndianAPI stocks; background warming paused at credit safety floor (${usage.estimatedRemaining}/${usage.planCreditBudget} est. remaining).`;
    } else {
      reasonCode = "PENDING_INITIAL_INGEST";
      reason = `Loaded ${cache.cachedTotal}/${count} IndianAPI stocks (Daily Close & Volume); remaining symbols warm gradually within plan credit limits.`;
    }
  } else if (cfg.configured) {
    if (usage.circuitOpen) {
      status = "UNAVAILABLE";
      reasonCode = "PROVIDER_RATE_LIMITED";
      reason = `0/${count} IndianAPI stocks cached; circuit breaker open (${usage.lastError ?? "quota/auth backoff"}).`;
    } else {
      status = "WARMING";
      reasonCode = "PENDING_INITIAL_INGEST";
      reason = `0/${count} IndianAPI stocks cached yet; awaiting quota-safe Nifty 500 daily cache warm.`;
    }
  } else {
    status = "UNAVAILABLE";
    reasonCode = "MISSING_PERMISSION";
  }

  const sourceQuality: SharedUniverseReadiness["sourceQuality"] =
    cache.cachedFresh > 0 ? "PUBLISHED_EOD" : cache.cachedStale > 0 ? "STALE" : "UNAVAILABLE";

  return {
    status,
    reasonCode,
    reason,
    rightsMode: publicEnabled ? "DISPLAY_AND_DERIVED" : "DERIVED_ONLY",
    warming: cfg.configured && !usage.circuitOpen && cache.missingCount > 0 && usage.estimatedRemaining > usage.safetyFloorRemaining,
    sourceQuality,
    eligibleIntervals: ["1d"],
    latestEventDate: cache.latestBarDate,
    lastRefreshAt: cache.latestUpdatedAt,
    nextRefreshAt: null,
    pausedUntil: usage.circuitOpenUntil ? new Date(usage.circuitOpenUntil).toISOString() : null,
    attribution: {
      label: "IndianAPI · NSE Daily Close & Volume",
      url: INDIANAPI_DOCS_URL,
    },
    membership: {
      version: "nifty-500-v1",
      effectiveDate: today,
      expectedCount: count,
      distinctCount: count,
      count,
      validatedAt: iso,
      rightsExpiresAt: null,
    },
    coverage: {
      expected: count,
      mapped: count,
      fetched: cache.cachedTotal,
      ready: cache.cachedFresh,
      stale: cache.cachedStale,
      unavailable: cache.missingCount,
      pct: cache.pct,
    },
    quota: usage,
    providers: [
      {
        provider: "INDIANAPI",
        host: cfg.host,
        configured: cfg.configured,
        callsMade: usage.callsMade,
        estimatedRemaining: usage.estimatedRemaining,
        safetyFloorRemaining: usage.safetyFloorRemaining,
        circuitOpen: usage.circuitOpen,
      },
    ],
  };
}

export async function purgeExpiredSharedHistory(_now = Date.now()): Promise<void> {
  void _now;
}

export async function refreshSharedHistory(nowMs = Date.now()): Promise<{
  skipped: boolean;
  skipReason: string | null;
  warmed: number;
  cachedTotal: number;
}> {
  // Refresh MCX commodities (1 single API credit) only when MCX is not on a full holiday/weekend
  const mcxSession = getIndianExchangeSession("MCX", nowMs);
  if (mcxSession.state === "OPEN") {
    await getMarketQuotes(["MCX:GOLD", "MCX:SILVER", "MCX:CRUDEOIL"], {
      concurrency: 1,
      timeoutMs: 4_500,
      purpose: "background_warm",
      nowMs,
    }).catch(() => {});
  }

  // Quota-aware bounded Nifty 500 batch: skips automatically on NSE weekends/holidays or at safety floor
  const batch = await warmNifty500DailyBatch({
    batchSize: 15,
    concurrency: 3,
    timeoutMs: 4_500,
    maxFetchCalls: 15,
    purpose: "background_warm",
    nowMs,
  });
  return {
    skipped: batch.skipped,
    skipReason: batch.skipReason,
    warmed: batch.warmed,
    cachedTotal: batch.cachedTotalAfter,
  };
}
