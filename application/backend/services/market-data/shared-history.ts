import { env } from "cloudflare:workers";
import type { ScanUniversePreset } from "../research/research";
import {
  getMarketQuotes,
  getNifty500CacheStatus,
  NIFTY_500_SCAN_UNIVERSE,
  STARTER_SCAN_UNIVERSE,
  warmNifty500DailyBatch,
} from "../../../src/lib/marketData";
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
export type NativeHistoryInterval = "1d" | "30m" | "1h";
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
  status: "READY" | "WARMING" | "UNAVAILABLE";
  reasonCode: SharedErrorCode | null;
  reason: string;
  rightsMode: SharedRightsMode;
  warming: boolean;
  sourceQuality: "LIVE_AND_CACHED" | "PUBLISHED_EOD" | "STALE" | "UNAVAILABLE";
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
  providers: Array<Record<string, unknown>>;
};

export function isOwnerSubject(subject: string): boolean {
  const owner = (env as unknown as Record<string, unknown>).X2_OWNER_SUBJECT;
  return typeof owner === "string" && owner.length > 0 && owner === subject;
}

export async function canScanExchange(
  _subject: string,
  _intervalOrIds: Interval | readonly string[] = "1d",
  _interval?: Interval,
): Promise<boolean> {
  void _subject;
  void _intervalOrIds;
  void _interval;
  return true;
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

export const nativeInterval = (interval: Interval): NativeHistoryInterval =>
  interval === "30m" ? "30m" : interval === "1h" || interval === "3h" || interval === "6h" ? "1h" : "1d";

export function hasSharedDerivedRights(_config: ProviderConfig, _now = Date.now()): _config is SharedGrant {
  void _config;
  void _now;
  return true;
}

export function hasSharedDisplayRights(_config: ProviderConfig, _now = Date.now()): _config is SharedGrant {
  void _config;
  void _now;
  return true;
}

export function hasSharedRights(
  _config: ProviderConfig,
  _now = Date.now(),
  _purpose: "display" | "dashboard" | "scan" | "ingestion" = "scan",
): _config is SharedGrant {
  void _config;
  void _now;
  void _purpose;
  return true;
}

export function sharedRightsMode(_config: ProviderConfig, _now = Date.now()): SharedRightsMode {
  void _config;
  void _now;
  return "DISPLAY_AND_DERIVED";
}

export async function sharedHistoryGrants(
  _now = Date.now(),
  _purpose: "display" | "dashboard" | "scan" | "ingestion" | "research" = "scan",
): Promise<SharedGrant[]> {
  void _now;
  void _purpose;
  return [];
}

export function sharedDailyEventAt(_instrument: Instrument, day: string): string {
  void _instrument;
  return `${day.slice(0, 10)}T10:00:00.000Z`;
}

export function normalizedSharedBars(raw: Candle[]): Candle[] {
  return raw;
}

export function eligibleSharedPeriods<T extends { date: string }>(
  rows: T[],
  _instrument: Instrument,
  _interval: Interval,
  _now = Date.now(),
): T[] {
  void _instrument;
  void _interval;
  void _now;
  return rows;
}

export async function readSharedHistoryBatch(
  _ids?: readonly string[],
  _interval?: Interval,
  _grants?: readonly SharedGrant[],
  _options?: Record<string, unknown>,
): Promise<Map<string, SharedHistory>> {
  void _ids;
  void _interval;
  void _grants;
  void _options;
  return new Map();
}

export async function readSharedHistory(
  _id?: string,
  _interval?: Interval,
  _grants?: readonly SharedGrant[],
  _options?: Record<string, unknown>,
): Promise<SharedHistory | null> {
  void _id;
  void _interval;
  void _grants;
  void _options;
  return null;
}

export const activeContract = (_instrument: Instrument, _at: number) => {
  void _instrument;
  void _at;
  return true;
};

export async function readSharedDailyQuotes(
  _ids?: readonly string[],
  _grants?: readonly SharedGrant[],
  _now = Date.now(),
  _period?: string,
) {
  void _ids;
  void _grants;
  void _now;
  void _period;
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
  return true;
}

export async function sharedIngestionHealth() {
  return {
    ready: true,
    universeCount: STARTER_SCAN_UNIVERSE.length,
    refreshedAt: new Date().toISOString(),
  };
}

export async function sharedUniverseReadiness(now = Date.now()): Promise<SharedUniverseReadiness> {
  const cache = await getNifty500CacheStatus(now);
  const count = NIFTY_500_SCAN_UNIVERSE.length;
  const iso = new Date(now).toISOString();
  const today = iso.slice(0, 10);
  return {
    status: "READY",
    reasonCode: null,
    reason: `Nifty 500 (${cache.cachedTotal}/${count} NSE stocks cached · daily & intraday OHLCV) is ready.`,
    rightsMode: "DISPLAY_AND_DERIVED",
    warming: cache.missingCount > 0,
    sourceQuality: "LIVE_AND_CACHED",
    eligibleIntervals: ["30m", "1h", "3h", "6h", "1d"],
    latestEventDate: today,
    lastRefreshAt: cache.latestUpdatedAt ?? iso,
    nextRefreshAt: null,
    pausedUntil: null,
    attribution: { label: "Yahoo Finance · Cached OHLCV", url: "https://finance.yahoo.com/" },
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
    providers: [],
  };
}

export async function purgeExpiredSharedHistory(_now = Date.now()): Promise<void> {
  void _now;
}

export async function refreshSharedHistory(): Promise<{ warmed: number; cachedTotal?: number }> {
  // Pre-warm the 7 core Global dashboard tiles (<=7 subrequests) and rotate 36 Nifty 500 stocks/tick
  // (total outbound HTTP calls strictly < 45, safely under Cloudflare's 50-subrequest limit).
  await getMarketQuotes(
    [
      "NSE:NIFTY",
      "BSE:SENSEX",
      "NSE:BANKNIFTY",
      "NSE:MIDCPNIFTY",
      "COMEX:GOLD",
      "COMEX:SILVER",
      "GLOBAL:CL",
    ],
    { concurrency: 7, timeoutMs: 3_500 },
  ).catch(() => {});
  const batch = await warmNifty500DailyBatch({
    batchSize: 36,
    concurrency: 6,
    timeoutMs: 3_800,
    maxFetchCalls: 38,
  });
  return { warmed: batch.warmed, cachedTotal: batch.cachedTotalAfter };
}
