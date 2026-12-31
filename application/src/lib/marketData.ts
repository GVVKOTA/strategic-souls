/**
 * Strategic Souls — Sole Canonical IndianAPI Server-Side Market Data Adapter.
 *
 * - Sole exchange provider: IndianAPI (`INDIA_API_KEY` + `INDIA_API_HOST`).
 * - Strict provider-specific D1 cache keys (`indianapi:*`) — NEVER relabels or reads
 *   legacy unattributed cache rows.
 * - Honest data representation: IndianAPI `/historical_data` supplies daily Close + Volume
 *   only (`hasOhlc: false`, `open/high/low = null`) — never fabricates OHLC or intraday bars.
 * - Quota-aware batching, single-flight deduplication, NSE holiday skip, hard credit safety
 *   floor, and immediate circuit-breaker cooldown on HTTP 429/402/403 persisted in D1.
 */
import { env } from "cloudflare:workers";
import { database } from "../../database/queries/repository";
import {
  getIndianExchangeSession,
  getLatestCompletedNseSessionDate,
  isNseTradingDay,
} from "../../backend/services/market-data/exchange-calendar";
import {
  indianApiPeriodForStartDate,
  indianCommodities,
  indianDailyPrices,
  indianStockQuote,
  indianUsageProbe,
  ProviderFailure,
  resolveIndianApiConfig,
  type IndianApiPeriod,
  type IndianMcxCommodityContract,
} from "../../backend/services/market-data/providers";
import {
  NIFTY_50_BY_ID,
  NIFTY_50_IDS,
  NIFTY_50_UNIVERSE,
} from "./nifty50-universe";

export type MarketAssetClass = "INDEX" | "EQUITY" | "FUTURE" | "FX";
export type MarketSessionTag =
  "OPEN" | "CLOSED" | "PRE_OPEN" | "HOLIDAY" | "UNKNOWN";

export interface MarketSymbolEntry {
  id: string;
  symbol: string;
  providerSymbol: string;
  providerFallbacks?: readonly string[];
  label: string;
  name: string;
  exchange: "NSE" | "BSE" | "MCX" | "FX";
  mic: string;
  assetClass: MarketAssetClass;
  currency: "INR";
  unit: string;
  timezone: "Asia/Kolkata";
  sector?: string;
  aliases: readonly string[];
  sourceUrl: string;
  supportedByIndianApi: boolean;
  unsupportedReason?: string;
}

export interface CacheLineage {
  provider: "indianapi";
  fetchedAt: string;
  latestBarDate: string | null;
  barCount: number;
  hasVolume: boolean;
  hasOhlc: boolean;
}

export interface MarketQuote {
  id: string;
  symbol: string;
  providerSymbol: string;
  providerFallbacks?: readonly string[];
  label: string;
  name: string;
  exchange: MarketSymbolEntry["exchange"];
  assetClass: MarketAssetClass;
  currency: "INR";
  unit: string;
  timezone: "Asia/Kolkata";
  price: number;
  previousClose: number | null;
  change: number | null;
  changePct: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  volume: number | null;
  openInterest?: number | null;
  expiry?: string | null;
  contractLabel?: string | null;
  marketTimeUTC: string;
  retrievedAtUTC: string;
  marketState: MarketSessionTag;
  isLive: boolean;
  cached: boolean;
  stale: boolean;
  sparkline: number[] | null;
  source: "IndianAPI";
  lineage: CacheLineage;
}

/**
 * Daily observation returned by IndianAPI.
 * When `open`, `high`, or `low` are absent from IndianAPI `/historical_data`,
 * they stay strictly `null` (never synthesized from `close`).
 */
export interface DailyPriceBar {
  date: string;
  timestampUTC: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  volume: number | null;
}

export type OHLCVBar = DailyPriceBar;

export interface MarketHistoryResult {
  entry: MarketSymbolEntry;
  interval: "1d";
  bars: DailyPriceBar[];
  quote: MarketQuote | null;
  retrievedAtUTC: string;
  cached: boolean;
  stale: boolean;
  source: "IndianAPI";
  hasOhlc: boolean;
  hasVolume: boolean;
  lineage: CacheLineage;
}

export interface IndianApiUsageState {
  provider: "indianapi";
  host: string;
  planCreditBudget: number;
  safetyFloorRemaining: number;
  callsMade: number;
  estimatedRemaining: number;
  usageEndpointSupported: boolean;
  remoteRemainingCredits: number | null;
  lastUsageCheckAt: string | null;
  circuitOpenUntil: number | null;
  circuitOpen: boolean;
  consecutiveFailures: number;
  lastHttpStatus: number | null;
  lastError: string | null;
  warmCursor: number;
  lastWarmAt: string | null;
  lastSkipReason: string | null;
  updatedAt: number;
}

export const QUOTE_TTL_MS = 2 * 60 * 1000;
export const DAILY_OHLCV_TTL_MS = 24 * 60 * 60 * 1000;
export const INDIANAPI_DOCS_URL =
  "https://indianapi.in/documentation/indian-stock-market";

const CACHE_KEY_PREFIX = "indianapi:";
const USAGE_STATE_KEY = `${CACHE_KEY_PREFIX}usage_state`;
const COMMODITIES_CACHE_KEY = `${CACHE_KEY_PREFIX}commodities:mcx`;
const BOOTSTRAP_CYCLE_KEY = `${CACHE_KEY_PREFIX}bootstrap_cycle`;
export const FEATURED_NIFTY50_CACHE_KEY = `${CACHE_KEY_PREFIX}featured_nifty50:1d`;
export const MCX_REFRESH_TTL_MS = 60 * 60 * 1000;
const REFRESH_LOCK_KEY = "nifty50_global_refresh";
const REFRESH_LOCK_TTL_MS = 120_000;

const INDEX_AND_COMMODITY_ENTRIES: readonly MarketSymbolEntry[] = [
  {
    id: "NSE:NIFTY",
    symbol: "NIFTY",
    providerSymbol: "NIFTY",
    label: "NIFTY 50",
    name: "NIFTY 50 Index (NSE)",
    exchange: "NSE",
    mic: "XNSE",
    assetClass: "INDEX",
    currency: "INR",
    unit: "pts",
    timezone: "Asia/Kolkata",
    sector: "Broad Market Index",
    aliases: ["NIFTY", "NIFTY 50", "NIFTY50", "CNX NIFTY"],
    sourceUrl: INDIANAPI_DOCS_URL,
    supportedByIndianApi: false,
    unsupportedReason:
      "NSE/BSE index quotes are unavailable on the active IndianAPI plan (/indices returns 404).",
  },
  {
    id: "BSE:SENSEX",
    symbol: "SENSEX",
    providerSymbol: "SENSEX",
    label: "SENSEX",
    name: "BSE SENSEX Index",
    exchange: "BSE",
    mic: "XBOM",
    assetClass: "INDEX",
    currency: "INR",
    unit: "pts",
    timezone: "Asia/Kolkata",
    sector: "Broad Market Index",
    aliases: ["SENSEX", "BSE SENSEX", "BSE 30"],
    sourceUrl: INDIANAPI_DOCS_URL,
    supportedByIndianApi: false,
    unsupportedReason:
      "NSE/BSE index quotes are unavailable on the active IndianAPI plan (/indices returns 404).",
  },
  {
    id: "NSE:BANKNIFTY",
    symbol: "BANKNIFTY",
    providerSymbol: "BANKNIFTY",
    label: "BANK NIFTY",
    name: "NIFTY Bank Index (NSE)",
    exchange: "NSE",
    mic: "XNSE",
    assetClass: "INDEX",
    currency: "INR",
    unit: "pts",
    timezone: "Asia/Kolkata",
    sector: "Sectoral Index · Banking",
    aliases: ["BANKNIFTY", "BANK NIFTY", "NIFTY BANK"],
    sourceUrl: INDIANAPI_DOCS_URL,
    supportedByIndianApi: false,
    unsupportedReason:
      "NSE/BSE index quotes are unavailable on the active IndianAPI plan (/indices returns 404).",
  },
  {
    id: "NSE:MIDCPNIFTY",
    symbol: "MIDCPNIFTY",
    providerSymbol: "MIDCPNIFTY",
    label: "Nifty Midcap Select",
    name: "Nifty Midcap Select Index (NSE)",
    exchange: "NSE",
    mic: "XNSE",
    assetClass: "INDEX",
    currency: "INR",
    unit: "pts",
    timezone: "Asia/Kolkata",
    sector: "Broad Market Index · Midcap",
    aliases: [
      "NIFTY MIDCAP SELECT",
      "NIFTY MID SELECT",
      "MIDCAP SELECT",
      "MIDCPNIFTY",
    ],
    sourceUrl: INDIANAPI_DOCS_URL,
    supportedByIndianApi: false,
    unsupportedReason:
      "NSE/BSE index quotes are unavailable on the active IndianAPI plan (/indices returns 404).",
  },
  {
    id: "MCX:GOLD",
    symbol: "GOLD",
    providerSymbol: "GOLD",
    label: "GOLD (MCX)",
    name: "Gold Futures (MCX · INR)",
    exchange: "MCX",
    mic: "XMCX",
    assetClass: "FUTURE",
    currency: "INR",
    unit: "INR / 10g",
    timezone: "Asia/Kolkata",
    sector: "Precious Metals",
    aliases: ["GOLD", "MCX GOLD", "MCX:GOLD", "COMEX:GOLD", "GOLD FUTURES"],
    sourceUrl: INDIANAPI_DOCS_URL,
    supportedByIndianApi: true,
  },
  {
    id: "MCX:SILVER",
    symbol: "SILVER",
    providerSymbol: "SILVER",
    label: "SILVER (MCX)",
    name: "Silver Futures (MCX · INR)",
    exchange: "MCX",
    mic: "XMCX",
    assetClass: "FUTURE",
    currency: "INR",
    unit: "INR / kg",
    timezone: "Asia/Kolkata",
    sector: "Precious Metals",
    aliases: [
      "SILVER",
      "MCX SILVER",
      "MCX:SILVER",
      "COMEX:SILVER",
      "SILVER FUTURES",
    ],
    sourceUrl: INDIANAPI_DOCS_URL,
    supportedByIndianApi: true,
  },
  {
    id: "MCX:CRUDEOIL",
    symbol: "CRUDEOIL",
    providerSymbol: "CRUDEOIL",
    label: "Crude Oil (MCX)",
    name: "Crude Oil Futures (MCX · INR)",
    exchange: "MCX",
    mic: "XMCX",
    assetClass: "FUTURE",
    currency: "INR",
    unit: "INR / bbl",
    timezone: "Asia/Kolkata",
    sector: "Energy",
    aliases: [
      "CRUDEOIL",
      "CRUDE OIL",
      "CRUDE",
      "MCX CRUDE",
      "MCX:CRUDEOIL",
      "GLOBAL:CL",
      "CL",
    ],
    sourceUrl: INDIANAPI_DOCS_URL,
    supportedByIndianApi: true,
  },
  {
    id: "ECB:USDINR",
    symbol: "USDINR",
    providerSymbol: "USDINR",
    label: "USD/INR",
    name: "US Dollar / Indian Rupee (ECB)",
    exchange: "FX",
    mic: "XFX",
    assetClass: "FX",
    currency: "INR",
    unit: "INR per USD",
    timezone: "Asia/Kolkata",
    sector: "Official Reference FX",
    aliases: ["USD/INR", "USDINR", "DOLLAR RUPEE"],
    sourceUrl: "https://data.ecb.europa.eu/",
    supportedByIndianApi: false,
  },
];

function makeNseEquityEntry(
  symbol: string,
  name: string,
  sector?: string,
  extraAliases?: readonly string[],
  providerFallbacks?: readonly string[],
): MarketSymbolEntry {
  const upper = symbol.toUpperCase();
  return {
    id: `NSE:${upper}`,
    symbol: upper,
    providerSymbol: upper,
    ...(providerFallbacks?.length ? { providerFallbacks } : {}),
    label: upper,
    name: `${name} (NSE)`,
    exchange: "NSE",
    mic: "XNSE",
    assetClass: "EQUITY",
    currency: "INR",
    unit: "INR per share",
    timezone: "Asia/Kolkata",
    sector,
    aliases: [upper, name.toUpperCase(), ...(extraAliases ?? [])],
    sourceUrl: INDIANAPI_DOCS_URL,
    supportedByIndianApi: true,
  };
}

export const MARKET_REGISTRY: readonly MarketSymbolEntry[] = Object.freeze([
  ...INDEX_AND_COMMODITY_ENTRIES,
  ...NIFTY_50_UNIVERSE.map((entry) =>
    makeNseEquityEntry(
      entry.symbol,
      entry.name,
      entry.sector,
      entry.aliases,
      entry.providerFallbacks,
    ),
  ),
]);

export const NIFTY_50_SCAN_UNIVERSE: readonly string[] = NIFTY_50_IDS;
export const STARTER_SCAN_UNIVERSE: readonly string[] = NIFTY_50_IDS;

const NIFTY_50_LEADERS = new Set<string>(NIFTY_50_IDS);

export { NIFTY_50_BY_ID, NIFTY_50_IDS, NIFTY_50_UNIVERSE };

const REGISTRY_BY_ID = new Map<string, MarketSymbolEntry>();
const REGISTRY_BY_SYMBOL = new Map<string, MarketSymbolEntry>();

for (const entry of MARKET_REGISTRY) {
  REGISTRY_BY_ID.set(entry.id.toUpperCase(), entry);
  if (!REGISTRY_BY_SYMBOL.has(entry.symbol.toUpperCase())) {
    REGISTRY_BY_SYMBOL.set(entry.symbol.toUpperCase(), entry);
  }
}

export function resolveMarketSymbol(raw: string): MarketSymbolEntry | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const upper = cleaned.toUpperCase();

  if (REGISTRY_BY_ID.has(upper)) return REGISTRY_BY_ID.get(upper)!;
  if (REGISTRY_BY_SYMBOL.has(upper)) return REGISTRY_BY_SYMBOL.get(upper)!;

  if (upper === "NSE:NIFTY50" || upper === "NIFTY50" || upper === "NIFTY 50") {
    return REGISTRY_BY_ID.get("NSE:NIFTY")!;
  }
  if (upper === "NSE:NIFTYMIDCAP100" || upper === "NIFTYMIDCAP100") {
    return REGISTRY_BY_ID.get("NSE:MIDCPNIFTY")!;
  }
  if (upper === "COMEX:GOLD" || upper.startsWith("MCX:GOLD")) {
    return REGISTRY_BY_ID.get("MCX:GOLD")!;
  }
  if (upper === "COMEX:SILVER" || upper.startsWith("MCX:SILVER")) {
    return REGISTRY_BY_ID.get("MCX:SILVER")!;
  }
  if (
    upper === "GLOBAL:CL" ||
    /^GLOBAL:CL[FGHJKMNQUVXZ]\d{2}$/.test(upper) ||
    upper.startsWith("MCX:CRUDEOIL")
  ) {
    return REGISTRY_BY_ID.get("MCX:CRUDEOIL")!;
  }
  if (upper === "NSE:ZOMATO" || upper === "ZOMATO") {
    return REGISTRY_BY_ID.get("NSE:ETERNAL")!;
  }
  if (upper === "NSE:TATAMOTORS" || upper === "TATAMOTORS") {
    return REGISTRY_BY_ID.get("NSE:TMPV")!;
  }

  for (const entry of MARKET_REGISTRY) {
    if (entry.aliases.some((a) => a.toUpperCase() === upper)) return entry;
  }

  const prefixed = /^(NSE|BSE):([A-Z0-9&-]{1,24})$/.exec(upper);
  if (prefixed) {
    const [, exch, sym] = prefixed;
    if (exch === "NSE") {
      return (
        REGISTRY_BY_ID.get(`NSE:${sym}`) ??
        makeNseEquityEntry(sym, sym, "NSE Equity")
      );
    }
    return {
      id: `BSE:${sym}`,
      symbol: sym,
      providerSymbol: sym,
      label: sym,
      name: `${sym} (BSE)`,
      exchange: "BSE",
      mic: "XBOM",
      assetClass: "EQUITY",
      currency: "INR",
      unit: "INR per share",
      timezone: "Asia/Kolkata",
      sector: "BSE Equity",
      aliases: [sym],
      sourceUrl: INDIANAPI_DOCS_URL,
      supportedByIndianApi: true,
    };
  }

  return null;
}

export function searchMarketSymbols(
  query: string,
  options: { limit?: number; exchange?: string; assetClass?: string } = {},
): MarketSymbolEntry[] {
  const limit = Math.max(1, Math.min(50, options.limit ?? 20));
  const q = query.trim().toUpperCase();
  const exchangeFilter = options.exchange?.trim().toUpperCase();
  const classFilter = options.assetClass?.trim().toUpperCase();

  const matchesFilter = (entry: MarketSymbolEntry) => {
    if (exchangeFilter && exchangeFilter !== "ALL") {
      if (exchangeFilter === "GLOBAL") {
        if (entry.exchange !== "FX") return false;
      } else if (entry.exchange !== exchangeFilter) {
        return false;
      }
    }
    if (
      classFilter &&
      classFilter !== "ALL" &&
      entry.assetClass !== classFilter
    ) {
      return false;
    }
    return true;
  };

  if (!q) {
    const curated = MARKET_REGISTRY.filter(
      (e) =>
        (e.assetClass !== "EQUITY" || NIFTY_50_LEADERS.has(e.id)) &&
        matchesFilter(e),
    );
    return curated.slice(0, limit);
  }

  const scored: { entry: MarketSymbolEntry; score: number }[] = [];
  for (const entry of MARKET_REGISTRY) {
    if (!matchesFilter(entry)) continue;
    const sym = entry.symbol.toUpperCase();
    const id = entry.id.toUpperCase();
    const label = entry.label.toUpperCase();
    const name = entry.name.toUpperCase();
    let score = 0;

    if (sym === q || id === q || label === q) score = 1000;
    else if (entry.aliases.some((a) => a.toUpperCase() === q)) score = 950;
    else if (sym.startsWith(q) || label.startsWith(q)) score = 800;
    else if (entry.aliases.some((a) => a.toUpperCase().startsWith(q)))
      score = 700;
    else if (name.startsWith(q)) score = 600;
    else if (sym.includes(q) || label.includes(q)) score = 450;
    else if (name.includes(q)) score = 350;
    else if (entry.aliases.some((a) => a.toUpperCase().includes(q)))
      score = 300;
    else if (entry.sector?.toUpperCase().includes(q)) score = 150;

    if (score > 0) {
      if (entry.assetClass === "FUTURE" || entry.assetClass === "FX")
        score += 25;
      if (NIFTY_50_LEADERS.has(entry.id)) score += 15;
      scored.push({ entry, score });
    }
  }

  scored.sort(
    (a, b) => b.score - a.score || a.entry.symbol.localeCompare(b.entry.symbol),
  );
  return scored.slice(0, limit).map((s) => s.entry);
}

export function canAccessExchangeMarketData(
  authenticated: boolean,
  environment: Record<string, unknown> = env as unknown as Record<
    string,
    unknown
  >,
): {
  allowed: boolean;
  mode: "private" | "public_licensed" | "disabled";
  reason: string | null;
} {
  const modeRaw = String(environment.MARKET_DATA_MODE ?? "public_licensed")
    .trim()
    .toLowerCase();
  const mode =
    modeRaw === "private"
      ? "private"
      : modeRaw === "disabled"
        ? "disabled"
        : "public_licensed";
  const publicEnabled =
    String(environment.ENABLE_PUBLIC_EXCHANGE_QUOTES ?? "true")
      .trim()
      .toLowerCase() === "true";

  if (mode === "disabled") {
    return {
      allowed: false,
      mode,
      reason: "Exchange market data is disabled in runtime configuration.",
    };
  }
  if (authenticated) {
    return { allowed: true, mode, reason: null };
  }
  if (mode === "public_licensed" && publicEnabled) {
    return { allowed: true, mode, reason: null };
  }
  return {
    allowed: false,
    mode,
    reason: "Sign in to access cached IndianAPI NSE & MCX data.",
  };
}

// Two-tier Cache (Isolate L1 + D1 `market_data_cache`, strictly `indianapi:*`)

type CacheKind = "quote" | "ohlcv" | "intraday";
type CacheEntry<T> = { value: T; updatedAt: number };

const IS_WORKERS_ISOLATE = typeof caches !== "undefined";
const L1_CACHE = new Map<string, CacheEntry<unknown>>();
const L1_MAX_ENTRIES = IS_WORKERS_ISOLATE ? 40 : 650;
const IN_FLIGHT = new Map<string, Promise<unknown>>();
const ISOLATE_LOCKS = new Map<
  string,
  { holderId: string; expiresAt: number }
>();
let d1TableEnsured = false;
let usageTableEnsured = false;
let refreshLockTableEnsured = false;
let lastBootstrapCheckMs = 0;

function l1Set<T>(key: string, value: T, updatedAt: number): void {
  if (L1_CACHE.size >= L1_MAX_ENTRIES) {
    const oldest = L1_CACHE.keys().next().value;
    if (oldest !== undefined) L1_CACHE.delete(oldest);
  }
  L1_CACHE.set(key, { value, updatedAt });
}

export function clearMarketDataCache(): void {
  L1_CACHE.clear();
  IN_FLIGHT.clear();
  ISOLATE_LOCKS.clear();
  d1TableEnsured = false;
  usageTableEnsured = false;
  refreshLockTableEnsured = false;
  lastBootstrapCheckMs = 0;
}

async function getD1(): Promise<D1Database | null> {
  try {
    return database();
  } catch {
    return null;
  }
}

async function ensureD1CacheTable(db: D1Database): Promise<void> {
  if (d1TableEnsured) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS market_data_cache (
          cache_key TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('quote', 'ohlcv', 'intraday')),
          symbol TEXT NOT NULL,
          payload TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )`,
      )
      .run();
    d1TableEnsured = true;
  } catch {
    d1TableEnsured = true;
  }
}

async function ensureUsageTable(db: D1Database): Promise<boolean> {
  if (usageTableEnsured) return true;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS indianapi_usage_state (
          id TEXT PRIMARY KEY,
          provider TEXT NOT NULL DEFAULT 'indianapi',
          host TEXT NOT NULL DEFAULT 'stock.indianapi.in',
          plan_credit_budget INTEGER NOT NULL DEFAULT 500,
          safety_floor_remaining INTEGER NOT NULL DEFAULT 75,
          calls_made INTEGER NOT NULL DEFAULT 0,
          usage_endpoint_supported INTEGER NOT NULL DEFAULT 0,
          remote_remaining_credits INTEGER,
          last_usage_check_at TEXT,
          circuit_open_until INTEGER,
          consecutive_failures INTEGER NOT NULL DEFAULT 0,
          last_http_status INTEGER,
          last_error TEXT,
          warm_cursor INTEGER NOT NULL DEFAULT 0,
          last_warm_at TEXT,
          last_skip_reason TEXT,
          updated_at INTEGER NOT NULL
        )`,
      )
      .run();
    usageTableEnsured = true;
    return true;
  } catch {
    return false;
  }
}

async function ensureRefreshLockTable(db: D1Database): Promise<boolean> {
  if (refreshLockTableEnsured) return true;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS indianapi_refresh_lock (
          lock_key TEXT PRIMARY KEY,
          holder_id TEXT NOT NULL,
          acquired_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        )`,
      )
      .run();
    refreshLockTableEnsured = true;
    return true;
  } catch {
    return false;
  }
}

export async function acquireGlobalRefreshLock(
  lockKey = REFRESH_LOCK_KEY,
  ttlMs = REFRESH_LOCK_TTL_MS,
  nowMs = Date.now(),
): Promise<string | null> {
  const holderId = `${nowMs}-${Math.random().toString(36).slice(2, 12)}`;
  const expiresAt = nowMs + Math.max(5_000, ttlMs);
  const db = await getD1();
  if (db) {
    try {
      if (await ensureRefreshLockTable(db)) {
        const res = await db
          .prepare(
            `INSERT INTO indianapi_refresh_lock (lock_key, holder_id, acquired_at, expires_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(lock_key) DO UPDATE SET
               holder_id = excluded.holder_id,
               acquired_at = excluded.acquired_at,
               expires_at = excluded.expires_at
             WHERE indianapi_refresh_lock.expires_at <= excluded.acquired_at`,
          )
          .bind(lockKey, holderId, nowMs, expiresAt)
          .run();
        return Number(res.meta?.changes ?? 0) === 1 ? holderId : null;
      }
    } catch {
      // Fall through to in-isolate lock guard
    }
  }
  const existing = ISOLATE_LOCKS.get(lockKey);
  if (existing && existing.expiresAt > nowMs) return null;
  ISOLATE_LOCKS.set(lockKey, { holderId, expiresAt });
  return holderId;
}

export async function releaseGlobalRefreshLock(
  holderId: string,
  lockKey = REFRESH_LOCK_KEY,
): Promise<void> {
  const existing = ISOLATE_LOCKS.get(lockKey);
  if (existing?.holderId === holderId) ISOLATE_LOCKS.delete(lockKey);
  const db = await getD1();
  if (!db) return;
  try {
    if (!(await ensureRefreshLockTable(db))) return;
    await db
      .prepare(
        "DELETE FROM indianapi_refresh_lock WHERE lock_key = ? AND holder_id = ?",
      )
      .bind(lockKey, holderId)
      .run();
  } catch {
    // Expiry automatically recovers stale locks
  }
}

async function readCache<T>(
  key: string,
  skipL1 = false,
): Promise<CacheEntry<T> | null> {
  if (!skipL1) {
    const l1 = L1_CACHE.get(key) as CacheEntry<T> | undefined;
    if (l1) return l1;
  }
  const db = await getD1();
  if (!db) return null;
  try {
    await ensureD1CacheTable(db);
    const row = await db
      .prepare(
        "SELECT payload, updated_at FROM market_data_cache WHERE cache_key = ?",
      )
      .bind(key)
      .first<{ payload: string; updated_at: number }>();
    if (!row?.payload) return null;
    const parsed = JSON.parse(row.payload) as T;
    const entry: CacheEntry<T> = {
      value: parsed,
      updatedAt: Number(row.updated_at),
    };
    if (!skipL1) l1Set(key, parsed, entry.updatedAt);
    return entry;
  } catch {
    return null;
  }
}

async function readCacheBatch<T>(
  keys: readonly string[],
  skipL1 = IS_WORKERS_ISOLATE && keys.length > 30,
): Promise<Map<string, CacheEntry<T>>> {
  const result = new Map<string, CacheEntry<T>>();
  const missing: string[] = [];
  for (const key of keys) {
    const l1 = !skipL1
      ? (L1_CACHE.get(key) as CacheEntry<T> | undefined)
      : undefined;
    if (l1) result.set(key, l1);
    else missing.push(key);
  }
  if (missing.length === 0) return result;

  const db = await getD1();
  if (!db) return result;
  try {
    await ensureD1CacheTable(db);
    const chunkSize = 50; // Strictly under Cloudflare D1's 100 bound-parameter SQL limit
    for (let i = 0; i < missing.length; i += chunkSize) {
      const chunk = missing.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "?").join(",");
      const rows = await db
        .prepare(
          `SELECT cache_key, payload, updated_at FROM market_data_cache WHERE cache_key IN (${placeholders})`,
        )
        .bind(...chunk)
        .all<{ cache_key: string; payload: string; updated_at: number }>();
      for (const row of rows.results ?? []) {
        try {
          const parsed = JSON.parse(row.payload) as T;
          const entry: CacheEntry<T> = {
            value: parsed,
            updatedAt: Number(row.updated_at),
          };
          if (!skipL1) l1Set(row.cache_key, parsed, entry.updatedAt);
          result.set(row.cache_key, entry);
        } catch {
          // Ignore corrupted cache rows
        }
      }
    }
  } catch {
    // Graceful degradation
  }
  return result;
}

async function writeCache<T>(
  key: string,
  kind: CacheKind,
  symbol: string,
  value: T,
  updatedAt = Date.now(),
  skipL1 = false,
): Promise<void> {
  if (!skipL1) l1Set(key, value, updatedAt);
  const db = await getD1();
  if (!db) return;
  try {
    await ensureD1CacheTable(db);
    await db
      .prepare(
        `INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           kind = excluded.kind,
           symbol = excluded.symbol,
           payload = excluded.payload,
           updated_at = excluded.updated_at`,
      )
      .bind(key, kind, symbol, JSON.stringify(value), updatedAt)
      .run();
  } catch {
    // Cache write failures never crash live requests
  }
}

async function singleFlight<T>(
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  const existing = IN_FLIGHT.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = task().finally(() => {
    IN_FLIGHT.delete(key);
  });
  IN_FLIGHT.set(key, promise);
  return promise;
}

// D1-Persisted IndianAPI Quota & Circuit Breaker State

function parseEnvInt(
  environment: Record<string, unknown>,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = Number(environment[name]);
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(raw)));
}

function defaultUsageState(
  nowMs = Date.now(),
  environment: Record<string, unknown> = env as unknown as Record<
    string,
    unknown
  >,
): IndianApiUsageState {
  const cfg = resolveIndianApiConfig(environment);
  const planCreditBudget = parseEnvInt(
    environment,
    "INDIANAPI_CREDIT_BUDGET",
    500,
    10,
    1_000_000,
  );
  const safetyFloorRemaining = parseEnvInt(
    environment,
    "INDIANAPI_CREDIT_SAFETY_FLOOR",
    75,
    0,
    Math.max(0, planCreditBudget - 1),
  );
  return {
    provider: "indianapi",
    host: cfg.host,
    planCreditBudget,
    safetyFloorRemaining,
    callsMade: 0,
    estimatedRemaining: planCreditBudget,
    usageEndpointSupported: false,
    remoteRemainingCredits: null,
    lastUsageCheckAt: null,
    circuitOpenUntil: null,
    circuitOpen: false,
    consecutiveFailures: 0,
    lastHttpStatus: null,
    lastError: null,
    warmCursor: 0,
    lastWarmAt: null,
    lastSkipReason: null,
    updatedAt: nowMs,
  };
}

function hydrateUsageState(
  raw: Partial<IndianApiUsageState>,
  nowMs: number,
  environment: Record<string, unknown>,
): IndianApiUsageState {
  const base = defaultUsageState(nowMs, environment);
  const callsMade = Math.max(
    0,
    Math.floor(Number(raw.callsMade ?? base.callsMade)),
  );
  const planCreditBudget = base.planCreditBudget;
  const safetyFloorRemaining = base.safetyFloorRemaining;
  const remoteRemainingCredits =
    typeof raw.remoteRemainingCredits === "number" &&
    Number.isFinite(raw.remoteRemainingCredits)
      ? Math.max(0, Math.floor(raw.remoteRemainingCredits))
      : null;
  const estimatedRemaining =
    remoteRemainingCredits !== null
      ? remoteRemainingCredits
      : Math.max(0, planCreditBudget - callsMade);
  const circuitOpenUntil =
    typeof raw.circuitOpenUntil === "number" &&
    Number.isFinite(raw.circuitOpenUntil)
      ? raw.circuitOpenUntil
      : null;
  return {
    ...base,
    ...raw,
    provider: "indianapi",
    host: base.host,
    planCreditBudget,
    safetyFloorRemaining,
    callsMade,
    remoteRemainingCredits,
    estimatedRemaining,
    circuitOpenUntil,
    circuitOpen: circuitOpenUntil !== null && nowMs < circuitOpenUntil,
    consecutiveFailures: Math.max(
      0,
      Math.floor(Number(raw.consecutiveFailures ?? 0)),
    ),
    warmCursor:
      typeof raw.warmCursor === "number" && Number.isFinite(raw.warmCursor)
        ? ((Math.floor(raw.warmCursor) % NIFTY_50_IDS.length) +
            NIFTY_50_IDS.length) %
          NIFTY_50_IDS.length
        : 0,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : nowMs,
  };
}

export async function getIndianApiUsageState(
  nowMs = Date.now(),
  environment: Record<string, unknown> = env as unknown as Record<
    string,
    unknown
  >,
): Promise<IndianApiUsageState> {
  const db = await getD1();
  if (db) {
    try {
      if (await ensureUsageTable(db)) {
        const row = await db
          .prepare("SELECT * FROM indianapi_usage_state WHERE id = 'default'")
          .first<{
            host: string;
            calls_made: number;
            usage_endpoint_supported: number;
            remote_remaining_credits: number | null;
            last_usage_check_at: string | null;
            circuit_open_until: number | null;
            consecutive_failures: number;
            last_http_status: number | null;
            last_error: string | null;
            warm_cursor: number;
            last_warm_at: string | null;
            last_skip_reason: string | null;
            updated_at: number;
          }>();
        if (row) {
          return hydrateUsageState(
            {
              host: row.host,
              callsMade: row.calls_made,
              usageEndpointSupported: row.usage_endpoint_supported === 1,
              remoteRemainingCredits: row.remote_remaining_credits,
              lastUsageCheckAt: row.last_usage_check_at,
              circuitOpenUntil: row.circuit_open_until,
              consecutiveFailures: row.consecutive_failures,
              lastHttpStatus: row.last_http_status,
              lastError: row.last_error,
              warmCursor: row.warm_cursor,
              lastWarmAt: row.last_warm_at,
              lastSkipReason: row.last_skip_reason,
              updatedAt: row.updated_at,
            },
            nowMs,
            environment,
          );
        }
      }
    } catch {
      // Fallback to market_data_cache row
    }
  }
  const cached = await readCache<Partial<IndianApiUsageState>>(
    USAGE_STATE_KEY,
    true,
  );
  return hydrateUsageState(cached?.value ?? {}, nowMs, environment);
}

async function saveIndianApiUsageState(
  state: IndianApiUsageState,
): Promise<void> {
  await writeCache(
    USAGE_STATE_KEY,
    "quote",
    "INDIANAPI_USAGE_STATE",
    state,
    state.updatedAt,
    true,
  );
  const db = await getD1();
  if (!db) return;
  try {
    if (!(await ensureUsageTable(db))) return;
    await db
      .prepare(
        `INSERT INTO indianapi_usage_state (
          id, provider, host, plan_credit_budget, safety_floor_remaining, calls_made,
          usage_endpoint_supported, remote_remaining_credits, last_usage_check_at,
          circuit_open_until, consecutive_failures, last_http_status, last_error,
          warm_cursor, last_warm_at, last_skip_reason, updated_at
        ) VALUES ('default', 'indianapi', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          host = excluded.host,
          plan_credit_budget = excluded.plan_credit_budget,
          safety_floor_remaining = excluded.safety_floor_remaining,
          calls_made = excluded.calls_made,
          usage_endpoint_supported = excluded.usage_endpoint_supported,
          remote_remaining_credits = excluded.remote_remaining_credits,
          last_usage_check_at = excluded.last_usage_check_at,
          circuit_open_until = excluded.circuit_open_until,
          consecutive_failures = excluded.consecutive_failures,
          last_http_status = excluded.last_http_status,
          last_error = excluded.last_error,
          warm_cursor = excluded.warm_cursor,
          last_warm_at = excluded.last_warm_at,
          last_skip_reason = excluded.last_skip_reason,
          updated_at = excluded.updated_at`,
      )
      .bind(
        state.host,
        state.planCreditBudget,
        state.safetyFloorRemaining,
        state.callsMade,
        state.usageEndpointSupported ? 1 : 0,
        state.remoteRemainingCredits,
        state.lastUsageCheckAt,
        state.circuitOpenUntil,
        state.consecutiveFailures,
        state.lastHttpStatus,
        state.lastError,
        state.warmCursor,
        state.lastWarmAt,
        state.lastSkipReason,
        state.updatedAt,
      )
      .run();
  } catch {
    // Non-fatal; market_data_cache copy persists state
  }
}

export function evaluateQuotaGuard(
  state: IndianApiUsageState,
  _purpose: "interactive" | "background_warm",
  nowMs = Date.now(),
  environment: Record<string, unknown> = env as unknown as Record<
    string,
    unknown
  >,
): { allowed: boolean; reasonCode: string | null; reason: string | null } {
  const cfg = resolveIndianApiConfig(environment);
  if (!cfg.configured) {
    return {
      allowed: false,
      reasonCode: "PROVIDER_NOT_CONFIGURED",
      reason: "INDIA_API_KEY is not configured.",
    };
  }
  if (state.circuitOpenUntil !== null && nowMs < state.circuitOpenUntil) {
    const mins = Math.max(
      1,
      Math.ceil((state.circuitOpenUntil - nowMs) / 60_000),
    );
    return {
      allowed: false,
      reasonCode: "CIRCUIT_OPEN",
      reason: `IndianAPI circuit breaker open (${state.lastError ?? "quota/auth backoff"}); retrying in ~${mins} min.`,
    };
  }
  if (state.estimatedRemaining <= state.safetyFloorRemaining) {
    return {
      allowed: false,
      reasonCode: "QUOTA_FLOOR_REACHED",
      reason: `IndianAPI upstream calls blocked at safety floor (${state.estimatedRemaining} est. remaining <= ${state.safetyFloorRemaining} reserved credits).`,
    };
  }
  if (state.estimatedRemaining <= 0) {
    return {
      allowed: false,
      reasonCode: "QUOTA_EXCEEDED",
      reason: "Configured IndianAPI credit budget exhausted.",
    };
  }
  return { allowed: true, reasonCode: null, reason: null };
}

async function recordIndianApiCallOutcome(
  outcome: { ok: true; httpStatus?: number } | { ok: false; err: unknown },
  nowMs = Date.now(),
  environment: Record<string, unknown> = env as unknown as Record<
    string,
    unknown
  >,
): Promise<IndianApiUsageState> {
  const defaults = defaultUsageState(nowMs, environment);
  const db = await getD1();
  if (outcome.ok) {
    if (db && (await ensureUsageTable(db))) {
      try {
        await db
          .prepare(
            `INSERT INTO indianapi_usage_state (
              id, provider, host, plan_credit_budget, safety_floor_remaining, calls_made,
              usage_endpoint_supported, remote_remaining_credits, last_usage_check_at,
              circuit_open_until, consecutive_failures, last_http_status, last_error,
              warm_cursor, last_warm_at, last_skip_reason, updated_at
            ) VALUES ('default', 'indianapi', ?, ?, ?, 1, 0, NULL, NULL, NULL, 0, ?, NULL, 0, NULL, NULL, ?)
            ON CONFLICT(id) DO UPDATE SET
              host = excluded.host,
              plan_credit_budget = excluded.plan_credit_budget,
              safety_floor_remaining = excluded.safety_floor_remaining,
              calls_made = indianapi_usage_state.calls_made + 1,
              remote_remaining_credits = CASE
                WHEN indianapi_usage_state.remote_remaining_credits IS NOT NULL
                THEN MAX(0, indianapi_usage_state.remote_remaining_credits - 1)
                ELSE NULL
              END,
              consecutive_failures = 0,
              circuit_open_until = NULL,
              last_http_status = excluded.last_http_status,
              last_error = NULL,
              updated_at = excluded.updated_at`,
          )
          .bind(
            defaults.host,
            defaults.planCreditBudget,
            defaults.safetyFloorRemaining,
            outcome.httpStatus ?? 200,
            nowMs,
          )
          .run();
        const fresh = await getIndianApiUsageState(nowMs, environment);
        await writeCache(
          USAGE_STATE_KEY,
          "quote",
          "INDIANAPI_USAGE_STATE",
          fresh,
          nowMs,
          true,
        );
        return fresh;
      } catch {
        // Fall through to non-SQL fallback
      }
    }
    const state = await getIndianApiUsageState(nowMs, environment);
    const next = hydrateUsageState(
      {
        ...state,
        callsMade: state.callsMade + 1,
        remoteRemainingCredits:
          state.remoteRemainingCredits !== null
            ? Math.max(0, state.remoteRemainingCredits - 1)
            : null,
        consecutiveFailures: 0,
        circuitOpenUntil: null,
        lastHttpStatus: outcome.httpStatus ?? 200,
        lastError: null,
        updatedAt: nowMs,
      },
      nowMs,
      environment,
    );
    await saveIndianApiUsageState(next);
    return next;
  }

  const state = await getIndianApiUsageState(nowMs, environment);
  const pf = outcome.err instanceof ProviderFailure ? outcome.err : null;
  const status = pf?.httpStatus ?? null;
  const openCircuit =
    status === 429 ||
    status === 402 ||
    status === 403 ||
    pf?.code === "RATE_LIMITED" ||
    pf?.code === "QUOTA_EXCEEDED" ||
    pf?.code === "AUTH_FAILED";
  const consecutiveFailures = state.consecutiveFailures + 1;
  const backoffMs = openCircuit
    ? Math.max(
        pf?.retryAfterMs ?? 0,
        15 * 60_000 * Math.pow(2, Math.min(3, consecutiveFailures - 1)),
      )
    : 0;
  const errMsg = pf ? `${pf.code}: ${pf.message}` : "IndianAPI request failed.";
  const circuitUntil = openCircuit ? nowMs + backoffMs : state.circuitOpenUntil;
  if (db && (await ensureUsageTable(db))) {
    try {
      await db
        .prepare(
          `INSERT INTO indianapi_usage_state (
            id, provider, host, plan_credit_budget, safety_floor_remaining, calls_made,
            usage_endpoint_supported, remote_remaining_credits, last_usage_check_at,
            circuit_open_until, consecutive_failures, last_http_status, last_error,
            warm_cursor, last_warm_at, last_skip_reason, updated_at
          ) VALUES ('default', 'indianapi', ?, ?, ?, 1, 0, NULL, NULL, ?, 1, ?, ?, 0, NULL, NULL, ?)
          ON CONFLICT(id) DO UPDATE SET
            host = excluded.host,
            plan_credit_budget = excluded.plan_credit_budget,
            safety_floor_remaining = excluded.safety_floor_remaining,
            calls_made = indianapi_usage_state.calls_made + 1,
            consecutive_failures = indianapi_usage_state.consecutive_failures + 1,
            circuit_open_until = COALESCE(excluded.circuit_open_until, indianapi_usage_state.circuit_open_until),
            last_http_status = excluded.last_http_status,
            last_error = excluded.last_error,
            updated_at = excluded.updated_at`,
        )
        .bind(
          defaults.host,
          defaults.planCreditBudget,
          defaults.safetyFloorRemaining,
          circuitUntil,
          status,
          errMsg,
          nowMs,
        )
        .run();
      const fresh = await getIndianApiUsageState(nowMs, environment);
      await writeCache(
        USAGE_STATE_KEY,
        "quote",
        "INDIANAPI_USAGE_STATE",
        fresh,
        nowMs,
        true,
      );
      return fresh;
    } catch {
      // Fall through to non-SQL fallback
    }
  }
  const next = hydrateUsageState(
    {
      ...state,
      callsMade: state.callsMade + 1,
      consecutiveFailures,
      circuitOpenUntil: circuitUntil,
      lastHttpStatus: status,
      lastError: errMsg,
      updatedAt: nowMs,
    },
    nowMs,
    environment,
  );
  await saveIndianApiUsageState(next);
  return next;
}

export async function refreshIndianApiUsageStatus(
  options: {
    fetchImpl?: typeof fetch;
    nowMs?: number;
    environment?: Record<string, unknown>;
  } = {},
): Promise<IndianApiUsageState> {
  const nowMs = options.nowMs ?? Date.now();
  const environment =
    options.environment ?? (env as unknown as Record<string, unknown>);
  const cfg = resolveIndianApiConfig(environment);
  const current = await getIndianApiUsageState(nowMs, environment);
  if (!cfg.configured || !cfg.key) return current;

  const probe = await indianUsageProbe(
    cfg.key,
    cfg.host,
    options.fetchImpl ?? fetch,
  );
  const next = hydrateUsageState(
    {
      ...current,
      usageEndpointSupported: probe.supported,
      remoteRemainingCredits: probe.remainingCredits,
      lastUsageCheckAt: new Date(nowMs).toISOString(),
      lastHttpStatus: probe.httpStatus,
      lastError: probe.supported ? null : probe.note,
      updatedAt: nowMs,
    },
    nowMs,
    environment,
  );
  await saveIndianApiUsageState(next);
  return next;
}

// Helpers & Session Classification

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (nextIndex < items.length) {
        const idx = nextIndex++;
        results[idx] = await fn(items[idx], idx);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function resolveExchangeSessionState(
  entry: MarketSymbolEntry,
  nowMs: number,
): MarketSessionTag {
  if (
    entry.exchange === "NSE" ||
    entry.exchange === "BSE" ||
    entry.exchange === "MCX"
  ) {
    const info = getIndianExchangeSession(entry.exchange, nowMs);
    if (info.state === "OPEN") return "OPEN";
    if (info.state === "PRE_OPEN") return "PRE_OPEN";
    if (info.state === "HOLIDAY") return "HOLIDAY";
    if (info.state === "CLOSED") return "CLOSED";
  }
  return "UNKNOWN";
}

function quoteFromDailyBars(
  entry: MarketSymbolEntry,
  bars: readonly DailyPriceBar[],
  fetchedAtIso: string,
  cached: boolean,
  stale: boolean,
  nowMs: number,
): MarketQuote | null {
  if (bars.length === 0) return null;
  const latest = bars[bars.length - 1];
  const prev = bars.length >= 2 ? bars[bars.length - 2] : null;
  const change = prev ? round2(latest.close - prev.close) : null;
  const changePct =
    prev && prev.close > 0
      ? round2(((latest.close - prev.close) / prev.close) * 100)
      : null;
  const marketState = resolveExchangeSessionState(entry, nowMs);
  const spark = bars.slice(-30).map((b) => b.close);
  const hasVolume = bars.some((b) => b.volume !== null && b.volume >= 0);

  return {
    id: entry.id,
    symbol: entry.symbol,
    providerSymbol: entry.providerSymbol,
    label: entry.label,
    name: entry.name,
    exchange: entry.exchange,
    assetClass: entry.assetClass,
    currency: "INR",
    unit: entry.unit,
    timezone: "Asia/Kolkata",
    price: round2(latest.close),
    previousClose: prev ? round2(prev.close) : null,
    change,
    changePct,
    dayHigh: null,
    dayLow: null,
    volume: latest.volume,
    marketTimeUTC: latest.timestampUTC,
    retrievedAtUTC: fetchedAtIso,
    marketState,
    isLive: false, // Daily close history is never labeled LIVE
    cached,
    stale,
    sparkline: spark.length >= 2 ? spark : null,
    source: "IndianAPI",
    lineage: {
      provider: "indianapi",
      fetchedAt: fetchedAtIso,
      latestBarDate: latest.date,
      barCount: bars.length,
      hasVolume,
      hasOhlc: false,
    },
  };
}

function pickNearestActiveContract(
  contracts: readonly IndianMcxCommodityContract[],
  product: string,
  nowIsoDate: string,
): IndianMcxCommodityContract | null {
  const exact = contracts.filter((c) => c.product === product);
  if (exact.length === 0) return null;
  const active = exact.filter((c) => !c.expiryIso || c.expiryIso >= nowIsoDate);
  const pool = active.length > 0 ? active : exact;
  return (
    [...pool].sort((a, b) =>
      (a.expiryIso ?? "9999-99-99").localeCompare(b.expiryIso ?? "9999-99-99"),
    )[0] ?? null
  );
}

function mcxContractToQuote(
  entry: MarketSymbolEntry,
  contract: IndianMcxCommodityContract,
  fetchedAtIso: string,
  cached: boolean,
  stale: boolean,
  nowMs: number,
): MarketQuote {
  const marketState = resolveExchangeSessionState(entry, nowMs);
  const marketTimeUTC = contract.lastTradedTimeUtc ?? fetchedAtIso;
  const obsMs = Date.parse(marketTimeUTC);
  const isLive =
    marketState === "OPEN" &&
    !stale &&
    Number.isFinite(obsMs) &&
    nowMs - obsMs <= 5 * 60_000;
  return {
    id: entry.id,
    symbol: entry.symbol,
    providerSymbol: contract.product,
    label: entry.label,
    name: entry.name,
    exchange: "MCX",
    assetClass: "FUTURE",
    currency: "INR",
    unit: entry.unit,
    timezone: "Asia/Kolkata",
    price: round2(contract.ltp),
    previousClose:
      contract.prevClose !== null ? round2(contract.prevClose) : null,
    change: contract.change !== null ? round2(contract.change) : null,
    changePct: contract.changePct !== null ? round2(contract.changePct) : null,
    dayHigh: contract.high !== null ? round2(contract.high) : null,
    dayLow: contract.low !== null ? round2(contract.low) : null,
    volume: contract.volume,
    openInterest: contract.openInterest,
    expiry: contract.expiryIso,
    contractLabel: contract.productMonth || contract.expiry || null,
    marketTimeUTC,
    retrievedAtUTC: fetchedAtIso,
    marketState,
    isLive,
    cached,
    stale,
    sparkline: null,
    source: "IndianAPI",
    lineage: {
      provider: "indianapi",
      fetchedAt: fetchedAtIso,
      latestBarDate: marketTimeUTC.slice(0, 10),
      barCount: 1,
      hasVolume: contract.volume !== null,
      hasOhlc:
        contract.open !== null &&
        contract.high !== null &&
        contract.low !== null,
    },
  };
}

async function fetchOrReadMcxCommodities(
  options: {
    cacheOnly?: boolean;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    purpose?: "interactive" | "background_warm";
    environment?: Record<string, unknown>;
  } = {},
): Promise<{
  contracts: IndianMcxCommodityContract[];
  fetchedAt: string;
  cached: boolean;
  stale: boolean;
} | null> {
  const nowMs = options.nowMs ?? Date.now();
  const environment =
    options.environment ?? (env as unknown as Record<string, unknown>);
  const cached = await readCache<{
    contracts: IndianMcxCommodityContract[];
    fetchedAt: string;
  }>(COMMODITIES_CACHE_KEY);
  if (
    cached &&
    nowMs - cached.updatedAt < QUOTE_TTL_MS &&
    cached.value.contracts.length > 0
  ) {
    return {
      contracts: cached.value.contracts,
      fetchedAt: cached.value.fetchedAt,
      cached: true,
      stale: false,
    };
  }
  if (options.cacheOnly) {
    return cached?.value.contracts.length
      ? {
          contracts: cached.value.contracts,
          fetchedAt: cached.value.fetchedAt,
          cached: true,
          stale: true,
        }
      : null;
  }
  return singleFlight(COMMODITIES_CACHE_KEY, async () => {
    const state = await getIndianApiUsageState(nowMs, environment);
    const guard = evaluateQuotaGuard(
      state,
      options.purpose ?? "interactive",
      nowMs,
      environment,
    );
    const cfg = resolveIndianApiConfig(environment);
    if (!guard.allowed || !cfg.key) {
      return cached?.value.contracts.length
        ? {
            contracts: cached.value.contracts,
            fetchedAt: cached.value.fetchedAt,
            cached: true,
            stale: true,
          }
        : null;
    }
    try {
      const contracts = await indianCommodities(
        cfg.key,
        cfg.host,
        options.fetchImpl ?? fetch,
        options.timeoutMs ?? 6_500,
      );
      await recordIndianApiCallOutcome(
        { ok: true, httpStatus: 200 },
        nowMs,
        environment,
      );
      const fetchedAt = new Date(nowMs).toISOString();
      await writeCache(
        COMMODITIES_CACHE_KEY,
        "quote",
        "MCX:COMMODITIES",
        { contracts, fetchedAt },
        nowMs,
      );
      return { contracts, fetchedAt, cached: false, stale: false };
    } catch (err) {
      await recordIndianApiCallOutcome({ ok: false, err }, nowMs, environment);
      return cached?.value.contracts.length
        ? {
            contracts: cached.value.contracts,
            fetchedAt: cached.value.fetchedAt,
            cached: true,
            stale: true,
          }
        : null;
    }
  });
}

// Public Market Data API (IndianAPI-Only)

export async function getHistoricalOHLCV(
  rawId: string,
  interval = "1d",
  options: {
    forceRefresh?: boolean;
    cacheOnly?: boolean;
    preferPrimaryCache?: boolean;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    fromDate?: string;
    periodOverride?: IndianApiPeriod;
    purpose?: "interactive" | "background_warm";
    environment?: Record<string, unknown>;
  } = {},
): Promise<MarketHistoryResult | null> {
  const entry = resolveMarketSymbol(rawId);
  if (!entry || !entry.supportedByIndianApi || entry.assetClass !== "EQUITY")
    return null;

  // Intraday bars are NOT supported on the active IndianAPI plan — never fabricate them.
  const normInterval = interval.toLowerCase();
  if (
    normInterval !== "1d" &&
    normInterval !== "1wk" &&
    normInterval !== "1mo"
  ) {
    return null;
  }

  const nowMs = options.nowMs ?? Date.now();
  const environment =
    options.environment ?? (env as unknown as Record<string, unknown>);
  const primaryKey = `${CACHE_KEY_PREFIX}history:${entry.id}:1d`;
  const requestedPeriod: IndianApiPeriod =
    options.periodOverride ??
    indianApiPeriodForStartDate(options.fromDate, nowMs);
  const period: IndianApiPeriod = options.preferPrimaryCache
    ? "1yr"
    : requestedPeriod;
  const cacheKey =
    period === "1yr"
      ? primaryKey
      : `${CACHE_KEY_PREFIX}history:${entry.id}:1d:${period}`;

  const cached = await readCache<MarketHistoryResult>(cacheKey);
  if (
    !options.forceRefresh &&
    cached &&
    cached.value.lineage?.provider === "indianapi" &&
    nowMs - cached.updatedAt < DAILY_OHLCV_TTL_MS &&
    cached.value.bars.length > 0
  ) {
    return { ...cached.value, cached: true, stale: false };
  }

  const primaryCached =
    cacheKey !== primaryKey
      ? await readCache<MarketHistoryResult>(primaryKey)
      : cached;
  if (
    !options.forceRefresh &&
    primaryCached &&
    primaryCached.value.lineage?.provider === "indianapi" &&
    primaryCached.value.bars.length > 0 &&
    (options.cacheOnly ||
      period === "1m" ||
      period === "6m" ||
      (options.fromDate &&
        (primaryCached.value.bars[0]?.date ?? "9999-99-99") <=
          options.fromDate))
  ) {
    const stale = nowMs - primaryCached.updatedAt >= DAILY_OHLCV_TTL_MS;
    if (!stale || options.cacheOnly) {
      return { ...primaryCached.value, cached: true, stale };
    }
  }

  if (options.cacheOnly) {
    if (
      cached &&
      cached.value.lineage?.provider === "indianapi" &&
      cached.value.bars.length > 0
    ) {
      return { ...cached.value, cached: true, stale: true };
    }
    return null;
  }

  return singleFlight(cacheKey, async () => {
    const state = await getIndianApiUsageState(nowMs, environment);
    const guard = evaluateQuotaGuard(
      state,
      options.purpose ?? "interactive",
      nowMs,
      environment,
    );
    const cfg = resolveIndianApiConfig(environment);
    const fallbackCached = () => {
      if (
        cached &&
        cached.value.lineage?.provider === "indianapi" &&
        cached.value.bars.length > 0
      ) {
        return { ...cached.value, cached: true, stale: true };
      }
      if (
        primaryCached &&
        primaryCached.value.lineage?.provider === "indianapi" &&
        primaryCached.value.bars.length > 0
      ) {
        return {
          ...primaryCached.value,
          cached: true,
          stale: nowMs - primaryCached.updatedAt >= DAILY_OHLCV_TTL_MS,
        };
      }
      return null;
    };
    if (!guard.allowed || !cfg.key) {
      return fallbackCached();
    }

    const fetchAndStore = async (
      targetPeriod: IndianApiPeriod,
      targetKey: string,
    ): Promise<MarketHistoryResult> => {
      const prices = await indianDailyPrices(
        entry.providerSymbol,
        cfg.key!,
        cfg.host,
        options.fetchImpl ?? fetch,
        targetPeriod,
        options.timeoutMs ?? 7_500,
      );
      await recordIndianApiCallOutcome(
        { ok: true, httpStatus: 200 },
        nowMs,
        environment,
      );
      const fetchedAt = new Date(nowMs).toISOString();
      const bars: DailyPriceBar[] = prices.map((p) => ({
        date: p.date,
        timestampUTC: `${p.date}T10:00:00.000Z`,
        open: null,
        high: null,
        low: null,
        close: p.close,
        volume: p.volume,
      }));
      const hasVolume = bars.some((b) => b.volume !== null && b.volume >= 0);
      const latestBarDate = bars.at(-1)?.date ?? null;
      const lineage: CacheLineage = {
        provider: "indianapi",
        fetchedAt,
        latestBarDate,
        barCount: bars.length,
        hasVolume,
        hasOhlc: false,
      };
      const quote = quoteFromDailyBars(
        entry,
        bars,
        fetchedAt,
        false,
        false,
        nowMs,
      );
      const result: MarketHistoryResult = {
        entry,
        interval: "1d",
        bars,
        quote,
        retrievedAtUTC: fetchedAt,
        cached: false,
        stale: false,
        source: "IndianAPI",
        hasOhlc: false,
        hasVolume,
        lineage,
      };
      await writeCache(targetKey, "ohlcv", entry.id, result, nowMs);
      return result;
    };

    try {
      return await fetchAndStore(period, cacheKey);
    } catch (err) {
      await recordIndianApiCallOutcome({ ok: false, err }, nowMs, environment);
      const cachedHit = fallbackCached();
      if (cachedHit) return cachedHit;
      if (period !== "1yr") {
        const retryState = await getIndianApiUsageState(nowMs, environment);
        const retryGuard = evaluateQuotaGuard(
          retryState,
          options.purpose ?? "interactive",
          nowMs,
          environment,
        );
        if (retryGuard.allowed) {
          try {
            return await fetchAndStore("1yr", primaryKey);
          } catch (fallbackErr) {
            await recordIndianApiCallOutcome(
              { ok: false, err: fallbackErr },
              nowMs,
              environment,
            );
          }
        }
      }
      return null;
    }
  });
}

export async function getMarketQuote(
  rawId: string,
  options: {
    forceRefresh?: boolean;
    cacheOnly?: boolean;
    includeSparkline?: boolean;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    purpose?: "interactive" | "background_warm";
    environment?: Record<string, unknown>;
  } = {},
): Promise<MarketQuote | null> {
  const entry = resolveMarketSymbol(rawId);
  if (!entry || !entry.supportedByIndianApi) return null;

  const nowMs = options.nowMs ?? Date.now();
  const environment =
    options.environment ?? (env as unknown as Record<string, unknown>);

  // MCX Commodities via single cached `/commodities` endpoint
  if (entry.exchange === "MCX" && entry.assetClass === "FUTURE") {
    const mcx = await fetchOrReadMcxCommodities({
      cacheOnly: options.cacheOnly,
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
      nowMs,
      purpose: options.purpose,
      environment,
    });
    if (!mcx) return null;
    const todayIso = new Date(nowMs).toISOString().slice(0, 10);
    const contract = pickNearestActiveContract(
      mcx.contracts,
      entry.providerSymbol,
      todayIso,
    );
    if (!contract) return null;
    return mcxContractToQuote(
      entry,
      contract,
      mcx.fetchedAt,
      mcx.cached,
      mcx.stale,
      nowMs,
    );
  }

  // NSE / BSE Equity Quotes
  const quoteKey = `${CACHE_KEY_PREFIX}quote:${entry.id}`;
  const historyKey = `${CACHE_KEY_PREFIX}history:${entry.id}:1d`;
  const [cachedQuote, cachedHist] = await Promise.all([
    readCache<MarketQuote>(quoteKey),
    readCache<MarketHistoryResult>(historyKey),
  ]);

  const cachedQuoteDate = cachedQuote?.value.lineage?.latestBarDate ?? null;
  const cachedHistDate = cachedHist?.value.lineage?.latestBarDate ?? null;
  const historyIsNewerThanQuote = Boolean(
    cachedHistDate && (!cachedQuoteDate || cachedHistDate > cachedQuoteDate),
  );

  if (
    !options.forceRefresh &&
    !historyIsNewerThanQuote &&
    cachedQuote &&
    cachedQuote.value.lineage?.provider === "indianapi" &&
    nowMs - cachedQuote.updatedAt < QUOTE_TTL_MS
  ) {
    const spark =
      options.includeSparkline && cachedHist?.value.bars.length
        ? cachedHist.value.bars.slice(-30).map((b) => b.close)
        : cachedQuote.value.sparkline;
    return {
      ...cachedQuote.value,
      cached: true,
      stale: false,
      sparkline: spark,
    };
  }

  // Credit conservation: if market is closed/holiday or cacheOnly and we have fresh IndianAPI daily history,
  // derive the quote directly from IndianAPI daily close + prior close with ZERO extra API calls.
  const sessionState = resolveExchangeSessionState(entry, nowMs);
  if (
    cachedHist &&
    cachedHist.value.lineage?.provider === "indianapi" &&
    cachedHist.value.bars.length > 0 &&
    (options.cacheOnly ||
      sessionState === "CLOSED" ||
      sessionState === "HOLIDAY")
  ) {
    const stale = nowMs - cachedHist.updatedAt >= DAILY_OHLCV_TTL_MS;
    return quoteFromDailyBars(
      entry,
      cachedHist.value.bars,
      cachedHist.value.retrievedAtUTC,
      true,
      stale,
      nowMs,
    );
  }

  if (options.cacheOnly) {
    if (cachedQuote && cachedQuote.value.lineage?.provider === "indianapi") {
      return { ...cachedQuote.value, cached: true, stale: true };
    }
    return null;
  }

  return singleFlight(quoteKey, async () => {
    const state = await getIndianApiUsageState(nowMs, environment);
    const guard = evaluateQuotaGuard(
      state,
      options.purpose ?? "interactive",
      nowMs,
      environment,
    );
    const cfg = resolveIndianApiConfig(environment);
    if (!guard.allowed || !cfg.key) {
      if (cachedQuote && cachedQuote.value.lineage?.provider === "indianapi") {
        return { ...cachedQuote.value, cached: true, stale: true };
      }
      if (
        cachedHist &&
        cachedHist.value.lineage?.provider === "indianapi" &&
        cachedHist.value.bars.length > 0
      ) {
        return quoteFromDailyBars(
          entry,
          cachedHist.value.bars,
          cachedHist.value.retrievedAtUTC,
          true,
          true,
          nowMs,
        );
      }
      return null;
    }

    try {
      const snap = await indianStockQuote(
        entry.providerSymbol,
        cfg.key,
        cfg.host,
        options.fetchImpl ?? fetch,
        options.timeoutMs ?? 6_500,
      );
      await recordIndianApiCallOutcome(
        { ok: true, httpStatus: 200 },
        nowMs,
        environment,
      );
      const price =
        entry.exchange === "BSE"
          ? (snap.priceBse ?? snap.priceNse)
          : (snap.priceNse ?? snap.priceBse);
      if (price === null) return null;
      const pct = snap.percentChange;
      const prevClose =
        pct !== null && pct > -100 ? round2(price / (1 + pct / 100)) : null;
      const change = prevClose !== null ? round2(price - prevClose) : null;
      const fetchedAt = new Date(nowMs).toISOString();
      const spark = cachedHist?.value.bars.length
        ? cachedHist.value.bars.slice(-30).map((b) => b.close)
        : null;
      const quote: MarketQuote = {
        id: entry.id,
        symbol: entry.symbol,
        providerSymbol: entry.providerSymbol,
        label: entry.label,
        name: snap.companyName
          ? `${snap.companyName} (${entry.exchange})`
          : entry.name,
        exchange: entry.exchange,
        assetClass: "EQUITY",
        currency: "INR",
        unit: entry.unit,
        timezone: "Asia/Kolkata",
        price: round2(price),
        previousClose: prevClose,
        change,
        changePct: pct !== null ? round2(pct) : null,
        dayHigh: null,
        dayLow: null,
        volume: cachedHist?.value.bars.at(-1)?.volume ?? null,
        marketTimeUTC: fetchedAt,
        retrievedAtUTC: fetchedAt,
        marketState: sessionState,
        isLive: sessionState === "OPEN",
        cached: false,
        stale: false,
        sparkline: spark,
        source: "IndianAPI",
        lineage: {
          provider: "indianapi",
          fetchedAt,
          latestBarDate: fetchedAt.slice(0, 10),
          barCount: cachedHist?.value.bars.length ?? 1,
          hasVolume: cachedHist?.value.hasVolume ?? false,
          hasOhlc: false,
        },
      };
      await writeCache(quoteKey, "quote", entry.id, quote, nowMs);
      return quote;
    } catch (err) {
      await recordIndianApiCallOutcome({ ok: false, err }, nowMs, environment);
      if (cachedQuote && cachedQuote.value.lineage?.provider === "indianapi") {
        return { ...cachedQuote.value, cached: true, stale: true };
      }
      if (
        cachedHist &&
        cachedHist.value.lineage?.provider === "indianapi" &&
        cachedHist.value.bars.length > 0
      ) {
        return quoteFromDailyBars(
          entry,
          cachedHist.value.bars,
          cachedHist.value.retrievedAtUTC,
          true,
          true,
          nowMs,
        );
      }
      return null;
    }
  });
}

export async function getMarketQuotes(
  ids: readonly string[],
  options: {
    forceRefresh?: boolean;
    cacheOnly?: boolean;
    includeSparkline?: boolean;
    concurrency?: number;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    purpose?: "interactive" | "background_warm";
    environment?: Record<string, unknown>;
  } = {},
): Promise<Map<string, MarketQuote>> {
  const out = new Map<string, MarketQuote>();
  const uniqueIds = [...new Set(ids.map((i) => i.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return out;

  const nowMs = options.nowMs ?? Date.now();
  const resolved = uniqueIds.map((raw) => ({
    raw,
    entry: resolveMarketSymbol(raw),
  }));

  // Preload MCX commodities once if any MCX symbol is requested (1 call serves GOLD, SILVER, CRUDEOIL!)
  const hasMcx = resolved.some((r) => r.entry?.exchange === "MCX");
  if (hasMcx) {
    await fetchOrReadMcxCommodities({
      cacheOnly: options.cacheOnly,
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
      nowMs,
      purpose: options.purpose,
      environment: options.environment,
    }).catch(() => null);
  }

  // Batch-read cached IndianAPI quotes and histories in chunked D1 IN queries
  const equityIds = resolved
    .filter(
      (r) => r.entry?.assetClass === "EQUITY" && r.entry.supportedByIndianApi,
    )
    .map((r) => r.entry!.id);
  if (equityIds.length > 0) {
    await readCacheBatch<MarketQuote>(
      equityIds.map((id) => `${CACHE_KEY_PREFIX}quote:${id}`),
    );
    await readCacheBatch<MarketHistoryResult>(
      equityIds.map((id) => `${CACHE_KEY_PREFIX}history:${id}:1d`),
    );
  }

  await mapWithConcurrency(
    resolved,
    Math.min(6, options.concurrency ?? 4),
    async ({ raw, entry }) => {
      if (!entry || !entry.supportedByIndianApi) return;
      const quote = await getMarketQuote(entry.id, options).catch(() => null);
      if (quote) {
        out.set(entry.id, quote);
        if (raw !== entry.id) out.set(raw, quote);
      }
    },
  );
  return out;
}

export async function getStarterScanOHLCV(
  ids: readonly string[] = NIFTY_50_SCAN_UNIVERSE,
  interval = "1d",
  options: {
    concurrency?: number;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    cacheOnly?: boolean;
    environment?: Record<string, unknown>;
  } = {},
): Promise<MarketHistoryResult[]> {
  const normInterval = interval.toLowerCase();
  if (
    normInterval !== "1d" &&
    normInterval !== "1wk" &&
    normInterval !== "1mo"
  ) {
    return [];
  }
  const nowMs = options.nowMs ?? Date.now();
  const unique = [...new Set(ids)];
  // Default strictly to D1 cache-only so user/guest scans NEVER trigger upstream IndianAPI calls.
  const forceCacheOnly = options.cacheOnly !== false;

  const keys = unique.map((id) => `${CACHE_KEY_PREFIX}history:${id}:1d`);
  const cachedMap = await readCacheBatch<MarketHistoryResult>(keys);
  const results: MarketHistoryResult[] = [];
  const toFetch: string[] = [];

  for (const id of unique) {
    const key = `${CACHE_KEY_PREFIX}history:${id}:1d`;
    const hit = cachedMap.get(key);
    if (
      hit &&
      hit.value.lineage?.provider === "indianapi" &&
      hit.value.bars.length > 0
    ) {
      const stale = nowMs - hit.updatedAt >= DAILY_OHLCV_TTL_MS;
      results.push({ ...hit.value, cached: true, stale });
    } else if (!forceCacheOnly) {
      toFetch.push(id);
    }
  }

  if (!forceCacheOnly && toFetch.length > 0) {
    const fetched = await mapWithConcurrency(
      toFetch.slice(0, 10),
      Math.min(4, options.concurrency ?? 4),
      (id) =>
        getHistoricalOHLCV(id, "1d", {
          timeoutMs: options.timeoutMs ?? 6_500,
          fetchImpl: options.fetchImpl,
          nowMs,
          purpose: "interactive",
          environment: options.environment,
        }).catch(() => null),
    );
    for (const item of fetched) {
      if (item && item.bars.length > 0) results.push(item);
    }
  }

  return results;
}

/* Nifty 50 IndianAPI Cache Coverage, Single-Row Packed Shards & Locked Warming */

/** Ultra-compact packed daily tuple (NO synthetic OHLC!): [YYYY-MM-DD, close, volume | null] */
export type PackedCloseTuple = readonly [
  date: string,
  close: number,
  volume: number | null,
];

export type PackedNifty50Tier = "short" | "full";

export interface PackedNifty50Shard {
  v: 3;
  provider: "indianapi";
  hasOhlc: false;
  tier: PackedNifty50Tier;
  shard: number;
  updatedAt: number;
  stocks: Record<string, PackedCloseTuple[]>;
}

export const NIFTY50_SHORT_SHARDS = 1;
export const NIFTY50_FULL_SHARDS = 1;
const SHORT_SHARD_SIZE = NIFTY_50_IDS.length;
const FULL_SHARD_SIZE = NIFTY_50_IDS.length;
const SHORT_PACK_BARS = 80;

const NIFTY_50_INDEX_BY_ID = new Map<string, number>(
  NIFTY_50_IDS.map((id, idx) => [id, idx]),
);

export function packShardKey(tier: PackedNifty50Tier, shard = 0): string {
  return `${CACHE_KEY_PREFIX}nifty50_pack_${tier}:${shard}`;
}

export function shardIndexForNifty50Id(
  id: string,
  tier: PackedNifty50Tier,
): number {
  const idx = NIFTY_50_INDEX_BY_ID.get(id);
  if (idx === undefined) return -1;
  return Math.floor(
    idx / (tier === "short" ? SHORT_SHARD_SIZE : FULL_SHARD_SIZE),
  );
}

export function packBarsToTuples(
  bars: readonly DailyPriceBar[],
  maxBars?: number,
): PackedCloseTuple[] {
  const slice = maxBars && bars.length > maxBars ? bars.slice(-maxBars) : bars;
  const out: PackedCloseTuple[] = new Array(slice.length);
  for (let i = 0; i < slice.length; i++) {
    const b = slice[i];
    out[i] = [
      b.date.slice(0, 10),
      round2(b.close),
      b.volume !== null && Number.isFinite(b.volume)
        ? Math.round(b.volume)
        : null,
    ];
  }
  return out;
}

export async function readNifty50PackShard(
  tier: PackedNifty50Tier,
  shard = 0,
): Promise<PackedNifty50Shard | null> {
  const rec = await readCache<PackedNifty50Shard>(
    packShardKey(tier, shard),
    true,
  );
  if (
    !rec?.value ||
    rec.value.provider !== "indianapi" ||
    rec.value.v !== 3 ||
    !rec.value.stocks ||
    typeof rec.value.stocks !== "object"
  ) {
    return null;
  }
  return rec.value;
}

export async function rebuildNifty50PackShard(
  tier: PackedNifty50Tier,
  shard = 0,
  nowMs = Date.now(),
): Promise<{
  tier: PackedNifty50Tier;
  shard: number;
  stockCount: number;
  bytes: number;
}> {
  const shardSize = tier === "short" ? SHORT_SHARD_SIZE : FULL_SHARD_SIZE;
  const start = shard * shardSize;
  const ids = NIFTY_50_IDS.slice(start, start + shardSize);
  const keys = ids.map((id) => `${CACHE_KEY_PREFIX}history:${id}:1d`);
  const cachedMap = await readCacheBatch<MarketHistoryResult>(keys, true);
  const stocks: Record<string, PackedCloseTuple[]> = {};
  for (const id of ids) {
    const rec = cachedMap.get(`${CACHE_KEY_PREFIX}history:${id}:1d`);
    if (
      rec?.value?.lineage?.provider === "indianapi" &&
      rec.value.bars.length > 0
    ) {
      stocks[id] = packBarsToTuples(
        rec.value.bars,
        tier === "short" ? SHORT_PACK_BARS : undefined,
      );
    }
  }
  const payload: PackedNifty50Shard = {
    v: 3,
    provider: "indianapi",
    hasOhlc: false,
    tier,
    shard,
    updatedAt: nowMs,
    stocks,
  };
  await writeCache(
    packShardKey(tier, shard),
    "ohlcv",
    `INDIANAPI_NIFTY50_PACK_${tier.toUpperCase()}_${shard}`,
    payload,
    nowMs,
    true,
  );
  return {
    tier,
    shard,
    stockCount: Object.keys(stocks).length,
    bytes: new TextEncoder().encode(JSON.stringify(payload)).byteLength,
  };
}

export interface Nifty50CacheStatus {
  totalUniverse: number;
  cachedTotal: number;
  cachedFresh: number;
  cachedStale: number;
  missingCount: number;
  pct: number;
  latestUpdatedAt: string | null;
  latestBarDate: string | null;
  targetBarDate: string;
  onLatestBarDateCount: number;
  laggingCount: number;
  updatedById: Map<string, number>;
  barDateById: Map<string, string | null>;
}

export async function getNifty50CacheStatus(
  nowMs = Date.now(),
): Promise<Nifty50CacheStatus> {
  const totalUniverse = NIFTY_50_IDS.length;
  const updatedById = new Map<string, number>();
  const barDateById = new Map<string, string | null>();
  const db = await getD1();
  const validSet = new Set(NIFTY_50_IDS);
  let latestBarDate: string | null = null;

  if (db) {
    try {
      await ensureD1CacheTable(db);
      const rows = await db
        .prepare(
          `SELECT symbol, updated_at, json_extract(payload, '$.lineage.latestBarDate') AS latest_bar_date
           FROM market_data_cache
           WHERE cache_key LIKE 'indianapi:history:NSE:%:1d'`,
        )
        .all<{
          symbol: string;
          updated_at: number;
          latest_bar_date: string | null;
        }>();
      for (const row of rows.results ?? []) {
        if (validSet.has(row.symbol)) {
          updatedById.set(row.symbol, Number(row.updated_at));
          const validDate =
            typeof row.latest_bar_date === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(row.latest_bar_date)
              ? row.latest_bar_date
              : null;
          barDateById.set(row.symbol, validDate);
          if (validDate && (!latestBarDate || validDate > latestBarDate)) {
            latestBarDate = validDate;
          }
        }
      }
    } catch {
      // Fall back to L1 inspection below
    }
  }

  for (const id of NIFTY_50_IDS) {
    if (!updatedById.has(id)) {
      const l1 = L1_CACHE.get(`${CACHE_KEY_PREFIX}history:${id}:1d`) as
        | CacheEntry<MarketHistoryResult>
        | undefined;
      if (l1 && l1.value?.lineage?.provider === "indianapi") {
        updatedById.set(id, l1.updatedAt);
        const rawDate = l1.value.lineage.latestBarDate;
        const validDate =
          typeof rawDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
            ? rawDate
            : null;
        barDateById.set(id, validDate);
        if (validDate && (!latestBarDate || validDate > latestBarDate)) {
          latestBarDate = validDate;
        }
      }
    }
  }

  const completedSessionDate = getLatestCompletedNseSessionDate(nowMs);
  const targetBarDate =
    latestBarDate && latestBarDate > completedSessionDate
      ? latestBarDate
      : completedSessionDate;

  let cachedFresh = 0;
  let cachedStale = 0;
  let onLatestBarDateCount = 0;
  let laggingCount = 0;
  let maxTs = 0;
  for (const [id, ts] of updatedById.entries()) {
    if (ts > maxTs) maxTs = ts;
    const barDate = barDateById.get(id) ?? null;
    if (latestBarDate && barDate === latestBarDate) {
      onLatestBarDateCount++;
    }
    const isLagging = !barDate || barDate < targetBarDate;
    if (isLagging) laggingCount++;
    if (nowMs - ts < DAILY_OHLCV_TTL_MS && !isLagging) cachedFresh++;
    else cachedStale++;
  }
  const cachedTotal = updatedById.size;
  const missingCount = Math.max(0, totalUniverse - cachedTotal);
  const pct =
    totalUniverse > 0 ? Math.round((cachedTotal / totalUniverse) * 100) : 0;

  return {
    totalUniverse,
    cachedTotal,
    cachedFresh,
    cachedStale,
    missingCount,
    pct,
    latestUpdatedAt: maxTs > 0 ? new Date(maxTs).toISOString() : null,
    latestBarDate,
    targetBarDate,
    onLatestBarDateCount,
    laggingCount,
    updatedById,
    barDateById,
  };
}

export interface Nifty50WarmBatchResult {
  skipped: boolean;
  skipReason: string | null;
  totalUniverse: number;
  attempted: number;
  attemptedIds: string[];
  warmed: number;
  failed: number;
  failedSymbols: string[];
  cachedTotalBefore: number;
  cachedTotalAfter: number;
  cachedFreshAfter: number;
  missingAfter: number;
  cursorBefore: number;
  nextCursor: number;
  fetchCallsUsed: number;
  usage: IndianApiUsageState;
  durationMs: number;
}

function istDayString(nowMs: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
}

async function readBootstrapCycle(
  istDay: string,
): Promise<{ istDay: string; attemptedIds: string[] }> {
  const rec = await readCache<{ istDay: string; attemptedIds: string[] }>(
    BOOTSTRAP_CYCLE_KEY,
    true,
  );
  if (
    rec?.value &&
    rec.value.istDay === istDay &&
    Array.isArray(rec.value.attemptedIds)
  ) {
    return {
      istDay,
      attemptedIds: rec.value.attemptedIds.filter(
        (x): x is string => typeof x === "string",
      ),
    };
  }
  return { istDay, attemptedIds: [] };
}

async function saveBootstrapCycle(
  istDay: string,
  attemptedIds: readonly string[],
  nowMs: number,
): Promise<void> {
  await writeCache(
    BOOTSTRAP_CYCLE_KEY,
    "quote",
    "BOOTSTRAP_CYCLE",
    { istDay, attemptedIds: [...new Set(attemptedIds)] },
    nowMs,
    true,
  );
}

/**
 * Quota-aware rotating Nifty 50 daily batch warmer using IndianAPI ONLY.
 * - Protected by an atomic D1 global lock (`indianapi_refresh_lock`) so concurrent isolates
 *   never trigger duplicate upstream batches.
 * - Hard-blocks every upstream call at the 75-credit safety floor or open circuit breaker.
 * - Bounds each wave to <= 24 calls to stay safely within Cloudflare Workers' 50-subrequest limit.
 * - Updates single-row `indianapi:nifty50_pack_{short|full}:0` shards & optionally MCX `/commodities`.
 */
export async function warmNifty50DailyBatch(
  options: {
    batchSize?: number;
    cursor?: number;
    concurrency?: number;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    maxFetchCalls?: number;
    ignoreMarketCalendar?: boolean;
    includeMcx?: boolean;
    excludeIds?: readonly string[];
    purpose?: "interactive" | "background_warm";
    environment?: Record<string, unknown>;
  } = {},
): Promise<Nifty50WarmBatchResult> {
  const startedAt = Date.now();
  const nowMs = options.nowMs ?? startedAt;
  const environment =
    options.environment ?? (env as unknown as Record<string, unknown>);
  const purpose = options.purpose ?? "background_warm";

  const lockHolder = await acquireGlobalRefreshLock(
    REFRESH_LOCK_KEY,
    REFRESH_LOCK_TTL_MS,
    nowMs,
  );
  if (!lockHolder) {
    const [statusBefore, usage] = await Promise.all([
      getNifty50CacheStatus(nowMs),
      getIndianApiUsageState(nowMs, environment),
    ]);
    return {
      skipped: true,
      skipReason: "Global refresh lock already held.",
      totalUniverse: NIFTY_50_IDS.length,
      attempted: 0,
      attemptedIds: [],
      warmed: 0,
      failed: 0,
      failedSymbols: [],
      cachedTotalBefore: statusBefore.cachedTotal,
      cachedTotalAfter: statusBefore.cachedTotal,
      cachedFreshAfter: statusBefore.cachedFresh,
      missingAfter: statusBefore.missingCount,
      cursorBefore: usage.warmCursor,
      nextCursor: usage.warmCursor,
      fetchCallsUsed: 0,
      usage,
      durationMs: Math.max(0, Date.now() - startedAt),
    };
  }

  try {
    const statusBefore = await getNifty50CacheStatus(nowMs);
    let usage = await getIndianApiUsageState(nowMs, environment);

    const cursorBefore =
      typeof options.cursor === "number" && Number.isFinite(options.cursor)
        ? ((Math.floor(options.cursor) % NIFTY_50_IDS.length) +
            NIFTY_50_IDS.length) %
          NIFTY_50_IDS.length
        : usage.warmCursor;

    const makeSkipped = async (
      reason: string,
    ): Promise<Nifty50WarmBatchResult> => {
      const updated = hydrateUsageState(
        { ...usage, lastSkipReason: reason, updatedAt: nowMs },
        nowMs,
        environment,
      );
      await saveIndianApiUsageState(updated);
      return {
        skipped: true,
        skipReason: reason,
        totalUniverse: NIFTY_50_IDS.length,
        attempted: 0,
        attemptedIds: [],
        warmed: 0,
        failed: 0,
        failedSymbols: [],
        cachedTotalBefore: statusBefore.cachedTotal,
        cachedTotalAfter: statusBefore.cachedTotal,
        cachedFreshAfter: statusBefore.cachedFresh,
        missingAfter: statusBefore.missingCount,
        cursorBefore,
        nextCursor: cursorBefore,
        fetchCallsUsed: 0,
        usage: updated,
        durationMs: Math.max(0, Date.now() - startedAt),
      };
    };

    const guard = evaluateQuotaGuard(usage, purpose, nowMs, environment);
    if (!guard.allowed) {
      return makeSkipped(
        guard.reason ?? "Quota/circuit guard blocked refresh.",
      );
    }

    // Allow first-boot (0/50) or bar-date lagging hydration even on weekends/holidays
    // so symbols left behind a completed NSE session converge cleanly without burning credits when already aligned.
    const needsBootstrapHydration =
      statusBefore.missingCount > 0 || statusBefore.laggingCount > 0;
    if (
      purpose === "background_warm" &&
      !options.ignoreMarketCalendar &&
      !needsBootstrapHydration &&
      !isNseTradingDay(nowMs)
    ) {
      const nse = getIndianExchangeSession("NSE", nowMs);
      return makeSkipped(
        `Skipped scheduled refresh on NSE non-trading day (${nse.label}).`,
      );
    }

    const headroom = Math.max(
      0,
      usage.estimatedRemaining - usage.safetyFloorRemaining,
    );
    if (headroom <= 0) {
      return makeSkipped(
        `IndianAPI upstream calls blocked at safety floor (${usage.estimatedRemaining} est. remaining <= ${usage.safetyFloorRemaining} reserved credits).`,
      );
    }

    const cfg = resolveIndianApiConfig(environment);
    if (!cfg.key) return makeSkipped("INDIA_API_KEY is not configured.");

    let fetchCallsUsed = 0;
    let circuitTripped = false;

    // Optionally refresh MCX commodities in 1 single API call if missing or older than 60 min
    if (options.includeMcx !== false && headroom > 0) {
      const mcxCached = await readCache<{
        contracts: IndianMcxCommodityContract[];
        fetchedAt: string;
      }>(COMMODITIES_CACHE_KEY, true);
      const mcxStale =
        !mcxCached ||
        !mcxCached.value?.contracts?.length ||
        nowMs - mcxCached.updatedAt >= MCX_REFRESH_TTL_MS;
      if (mcxStale) {
        const mcxGuard = evaluateQuotaGuard(
          usage,
          "background_warm",
          nowMs,
          environment,
        );
        if (mcxGuard.allowed) {
          fetchCallsUsed++;
          try {
            const contracts = await indianCommodities(
              cfg.key,
              cfg.host,
              options.fetchImpl ?? fetch,
              Math.max(2_500, Math.min(7_000, options.timeoutMs ?? 6_000)),
            );
            usage = await recordIndianApiCallOutcome(
              { ok: true, httpStatus: 200 },
              nowMs,
              environment,
            );
            await writeCache(
              COMMODITIES_CACHE_KEY,
              "quote",
              "MCX:COMMODITIES",
              { contracts, fetchedAt: new Date(nowMs).toISOString() },
              nowMs,
              true,
            );
          } catch (err) {
            usage = await recordIndianApiCallOutcome(
              { ok: false, err },
              nowMs,
              environment,
            );
            if (usage.circuitOpen) circuitTripped = true;
          }
        }
      }
    }

    if (circuitTripped) {
      return makeSkipped(
        usage.lastError ?? "Circuit breaker tripped during MCX refresh.",
      );
    }

    const remainingHeadroom = Math.max(
      0,
      usage.estimatedRemaining - usage.safetyFloorRemaining,
    );
    const requestedBatch = Math.max(
      1,
      Math.min(24, Math.round(options.batchSize ?? 20)),
    );
    const maxFetchCalls = Math.min(
      remainingHeadroom,
      Math.max(
        1,
        Math.min(24, Math.round(options.maxFetchCalls ?? requestedBatch)),
      ),
    );
    const batchSize = Math.min(requestedBatch, maxFetchCalls);
    const waveCallBudget = Math.min(
      remainingHeadroom,
      Math.max(batchSize + 4, 24),
    );
    if (batchSize <= 0) {
      return makeSkipped("Remaining credit headroom above safety floor is 0.");
    }

    const excludedSet = new Set(options.excludeIds ?? []);
    const rotatedIds = [
      ...NIFTY_50_IDS.slice(cursorBefore),
      ...NIFTY_50_IDS.slice(0, cursorBefore),
    ];
    const missingIds = rotatedIds.filter(
      (id) => !statusBefore.updatedById.has(id) && !excludedSet.has(id),
    );
    // Prioritize symbols whose latestBarDate lags behind targetBarDate (oldest bar date first, then oldest fetch)
    // so every Nifty 50 constituent converges to the latest completed NSE session regardless of <24h fetch timestamps.
    const laggingIds = rotatedIds
      .filter((id) => {
        if (excludedSet.has(id)) return false;
        if (!statusBefore.updatedById.has(id)) return false;
        const barDate = statusBefore.barDateById.get(id) ?? null;
        return !barDate || barDate < statusBefore.targetBarDate;
      })
      .sort((a, b) => {
        const da = statusBefore.barDateById.get(a) ?? "";
        const db = statusBefore.barDateById.get(b) ?? "";
        if (da !== db) return da.localeCompare(db);
        return (
          (statusBefore.updatedById.get(a) ?? 0) -
          (statusBefore.updatedById.get(b) ?? 0)
        );
      });
    const laggingSet = new Set(laggingIds);
    const staleIds = rotatedIds
      .filter((id) => {
        if (excludedSet.has(id) || laggingSet.has(id)) return false;
        const ts = statusBefore.updatedById.get(id);
        return ts !== undefined && nowMs - ts >= DAILY_OHLCV_TTL_MS;
      })
      .sort(
        (a, b) =>
          (statusBefore.updatedById.get(a) ?? 0) -
          (statusBefore.updatedById.get(b) ?? 0),
      );

    const picked: string[] = [];
    const pickedSet = new Set<string>();
    for (const list of [missingIds, laggingIds, staleIds]) {
      for (const id of list) {
        if (picked.length >= batchSize) break;
        if (!pickedSet.has(id)) {
          pickedSet.add(id);
          picked.push(id);
        }
      }
      if (picked.length >= batchSize) break;
    }

    if (picked.length === 0) {
      return makeSkipped(
        `All 50 Nifty 50 IndianAPI daily caches are fresh and aligned to ${statusBefore.targetBarDate}.`,
      );
    }

    let warmed = 0;
    const executedIds: string[] = [];
    const failedSymbols: string[] = [];
    const shortShardUpdates = new Map<
      number,
      Map<string, PackedCloseTuple[]>
    >();
    const fullShardUpdates = new Map<number, Map<string, PackedCloseTuple[]>>();
    const perTimeout = Math.max(
      2_000,
      Math.min(7_500, options.timeoutMs ?? 6_500),
    );
    const fetcher = options.fetchImpl ?? fetch;

    const fetchWithSingleFallback = async (entry: MarketSymbolEntry) => {
      const candidates = [entry.providerSymbol];
      if (
        entry.providerFallbacks?.[0] &&
        entry.providerFallbacks[0] !== entry.providerSymbol
      ) {
        candidates.push(entry.providerFallbacks[0]);
      }
      let lastErr: unknown = null;
      let issuedForEntry = false;
      for (let idx = 0; idx < candidates.length; idx++) {
        const candidate = candidates[idx];
        const perCallGuard = evaluateQuotaGuard(
          usage,
          "background_warm",
          nowMs,
          environment,
        );
        if (!perCallGuard.allowed) {
          circuitTripped = true;
          throw new Error(perCallGuard.reason ?? "Quota safety floor reached.");
        }
        if (fetchCallsUsed >= waveCallBudget) {
          throw new Error("Wave fetch budget reached.");
        }
        fetchCallsUsed++;
        if (!issuedForEntry) {
          executedIds.push(entry.id);
          issuedForEntry = true;
        }
        try {
          const prices = await indianDailyPrices(
            candidate,
            cfg.key!,
            cfg.host,
            fetcher,
            "1yr",
            perTimeout,
          );
          usage = await recordIndianApiCallOutcome(
            { ok: true, httpStatus: 200 },
            nowMs,
            environment,
          );
          return prices;
        } catch (err) {
          lastErr = err;
          usage = await recordIndianApiCallOutcome(
            { ok: false, err },
            nowMs,
            environment,
          );
          if (usage.circuitOpen) {
            circuitTripped = true;
            break;
          }
          const pf = err instanceof ProviderFailure ? err : null;
          const safeFallback =
            pf?.code === "UNSUPPORTED_ENDPOINT" || pf?.code === "INVALID_DATA";
          if (!safeFallback || idx === candidates.length - 1) break;
        }
      }
      throw lastErr ?? new Error(`IndianAPI failed for ${entry.id}`);
    };

    await mapWithConcurrency(
      picked,
      Math.min(4, options.concurrency ?? 3),
      async (id) => {
        if (circuitTripped) return;
        const entry = resolveMarketSymbol(id);
        if (!entry) {
          failedSymbols.push(id);
          return;
        }
        try {
          const prices = await fetchWithSingleFallback(entry);
          const fetchedAt = new Date(nowMs).toISOString();
          const bars: DailyPriceBar[] = prices.map((p) => ({
            date: p.date,
            timestampUTC: `${p.date}T10:00:00.000Z`,
            open: null,
            high: null,
            low: null,
            close: p.close,
            volume: p.volume,
          }));
          const hasVolume = bars.some(
            (b) => b.volume !== null && b.volume >= 0,
          );
          const lineage: CacheLineage = {
            provider: "indianapi",
            fetchedAt,
            latestBarDate: bars.at(-1)?.date ?? null,
            barCount: bars.length,
            hasVolume,
            hasOhlc: false,
          };
          const payload: MarketHistoryResult = {
            entry,
            interval: "1d",
            bars,
            quote: quoteFromDailyBars(
              entry,
              bars,
              fetchedAt,
              false,
              false,
              nowMs,
            ),
            retrievedAtUTC: fetchedAt,
            cached: false,
            stale: false,
            source: "IndianAPI",
            hasOhlc: false,
            hasVolume,
            lineage,
          };
          await writeCache(
            `${CACHE_KEY_PREFIX}history:${entry.id}:1d`,
            "ohlcv",
            entry.id,
            payload,
            nowMs,
            true,
          );
          const shortIdx = shardIndexForNifty50Id(entry.id, "short");
          if (shortIdx >= 0) {
            let bucket = shortShardUpdates.get(shortIdx);
            if (!bucket) {
              bucket = new Map();
              shortShardUpdates.set(shortIdx, bucket);
            }
            bucket.set(entry.id, packBarsToTuples(bars, SHORT_PACK_BARS));
          }
          const fullIdx = shardIndexForNifty50Id(entry.id, "full");
          if (fullIdx >= 0) {
            let bucket = fullShardUpdates.get(fullIdx);
            if (!bucket) {
              bucket = new Map();
              fullShardUpdates.set(fullIdx, bucket);
            }
            bucket.set(entry.id, packBarsToTuples(bars));
          }
          warmed++;
        } catch {
          failedSymbols.push(id);
        }
      },
    );

    for (const shardIdx of shortShardUpdates.keys()) {
      await rebuildNifty50PackShard("short", shardIdx, nowMs);
    }
    for (const shardIdx of fullShardUpdates.keys()) {
      await rebuildNifty50PackShard("full", shardIdx, nowMs);
    }

    // Invalidate cached featured daily counts whenever new bars landed
    if (warmed > 0) {
      L1_CACHE.delete(FEATURED_NIFTY50_CACHE_KEY);
      const db = await getD1();
      if (db) {
        await db
          .prepare("DELETE FROM market_data_cache WHERE cache_key = ?")
          .bind(FEATURED_NIFTY50_CACHE_KEY)
          .run()
          .catch(() => {});
      }
    }

    const latestUsage = await getIndianApiUsageState(nowMs, environment);
    const statusAfter = await getNifty50CacheStatus(nowMs);
    const nextCursor =
      statusAfter.missingCount === 0 &&
      statusAfter.laggingCount === 0 &&
      statusAfter.cachedStale === 0
        ? 0
        : (cursorBefore + picked.length) % NIFTY_50_IDS.length;
    usage = hydrateUsageState(
      {
        ...latestUsage,
        warmCursor: nextCursor,
        lastWarmAt: new Date(nowMs).toISOString(),
        lastSkipReason: circuitTripped ? latestUsage.lastError : null,
        updatedAt: nowMs,
      },
      nowMs,
      environment,
    );
    await saveIndianApiUsageState(usage);

    return {
      skipped: false,
      skipReason: circuitTripped ? usage.lastError : null,
      totalUniverse: NIFTY_50_IDS.length,
      attempted: executedIds.length,
      attemptedIds: executedIds,
      warmed,
      failed: failedSymbols.length,
      failedSymbols,
      cachedTotalBefore: statusBefore.cachedTotal,
      cachedTotalAfter: statusAfter.cachedTotal,
      cachedFreshAfter: statusAfter.cachedFresh,
      missingAfter: statusAfter.missingCount,
      cursorBefore,
      nextCursor,
      fetchCallsUsed,
      usage,
      durationMs: Math.max(0, Date.now() - startedAt),
    };
  } finally {
    await releaseGlobalRefreshLock(lockHolder, REFRESH_LOCK_KEY);
  }
}

/**
 * First-boot / >24h stale safety-net refresh.
 * - Zero D1 reads if checked within the last 15s (unless `forceCheck: true`).
 * - Tracks attempted Nifty 50 symbols per IST day so a 404 ticker never loops infinitely.
 * - Runs at most ONE locked global batch (<= 20 stocks + MCX) protected by `indianapi_refresh_lock`.
 */
export async function maybeRunLockedBootstrapRefresh(
  options: {
    forceCheck?: boolean;
    nowMs?: number;
    fetchImpl?: typeof fetch;
    environment?: Record<string, unknown>;
  } = {},
): Promise<{
  triggered: boolean;
  reason: string;
  result?: Nifty50WarmBatchResult;
}> {
  const nowMs = options.nowMs ?? Date.now();
  if (!options.forceCheck && nowMs - lastBootstrapCheckMs < 15_000) {
    return { triggered: false, reason: "Checked recently in this isolate." };
  }
  lastBootstrapCheckMs = nowMs;

  const environment =
    options.environment ?? (env as unknown as Record<string, unknown>);
  const [cache, usage] = await Promise.all([
    getNifty50CacheStatus(nowMs),
    getIndianApiUsageState(nowMs, environment),
  ]);
  const guard = evaluateQuotaGuard(
    usage,
    "background_warm",
    nowMs,
    environment,
  );
  if (!guard.allowed) {
    return {
      triggered: false,
      reason: guard.reason ?? "Quota/circuit guard active.",
    };
  }

  const cycleKey = `${istDayString(nowMs)}:${cache.targetBarDate}`;
  const cycle = await readBootstrapCycle(cycleKey);
  const attemptedSet = new Set(cycle.attemptedIds);
  const unattemptedMissing = NIFTY_50_IDS.filter(
    (id) => !cache.updatedById.has(id) && !attemptedSet.has(id),
  );
  const unattemptedLagging = NIFTY_50_IDS.filter((id) => {
    if (attemptedSet.has(id) || !cache.updatedById.has(id)) return false;
    const barDate = cache.barDateById.get(id) ?? null;
    return !barDate || barDate < cache.targetBarDate;
  });
  const needsRefresh =
    cache.cachedTotal === 0 ||
    cache.cachedFresh === 0 ||
    unattemptedMissing.length > 0 ||
    unattemptedLagging.length > 0;
  if (!needsRefresh) {
    return { triggered: false, reason: "Nifty 50 cache is fresh." };
  }

  const result = await warmNifty50DailyBatch({
    batchSize: 22,
    concurrency: 4,
    timeoutMs: 6_500,
    maxFetchCalls: 22,
    ignoreMarketCalendar: true,
    includeMcx: true,
    excludeIds:
      cache.cachedFresh === 0 &&
      cache.cachedTotal >= NIFTY_50_IDS.length &&
      unattemptedLagging.length === 0
        ? []
        : cycle.attemptedIds,
    nowMs,
    fetchImpl: options.fetchImpl,
    environment,
  });

  if (!result.skipped && result.attemptedIds.length > 0) {
    await saveBootstrapCycle(
      cycleKey,
      [...cycle.attemptedIds, ...result.attemptedIds],
      nowMs,
    );
  }
  return {
    triggered: !result.skipped,
    reason: result.skipped
      ? (result.skipReason ?? "Skipped")
      : `Warmed ${result.warmed}/${result.attempted} stocks.`,
    result,
  };
}

export async function readMetaCache<T>(
  key: string,
): Promise<{ value: T; updatedAt: number } | null> {
  return readCache<T>(key);
}

export async function writeMetaCache<T>(
  key: string,
  symbol: string,
  value: T,
  updatedAt = Date.now(),
): Promise<void> {
  await writeCache(key, "ohlcv", symbol, value, updatedAt, true);
}

export const OVERVIEW_BATCH_CACHE_KEYS = Object.freeze([
  COMMODITIES_CACHE_KEY,
  `${CACHE_KEY_PREFIX}nifty50_pack_short:0`,
  FEATURED_NIFTY50_CACHE_KEY,
  `${CACHE_KEY_PREFIX}history:NSE:NIFTYBEES:1d`,
  `${CACHE_KEY_PREFIX}history:BSE:SENSEX:1d`,
  `${CACHE_KEY_PREFIX}history:NSE:BANKBEES:1d`,
  `${CACHE_KEY_PREFIX}history:NSE:MID150BEES:1d`,
]);

export function parseMcxQuotesFromBatchRow(
  rawPayload: string,
  updatedAt: number,
  ids: readonly string[],
  nowMs = Date.now(),
): Map<string, MarketQuote> {
  const out = new Map<string, MarketQuote>();
  try {
    const parsed = JSON.parse(rawPayload) as {
      contracts?: IndianMcxCommodityContract[];
      fetchedAt?: string;
    };
    const contracts = Array.isArray(parsed?.contracts) ? parsed.contracts : [];
    if (contracts.length === 0) return out;
    const fetchedAt =
      typeof parsed.fetchedAt === "string"
        ? parsed.fetchedAt
        : new Date(updatedAt || nowMs).toISOString();
    const stale = nowMs - Number(updatedAt || 0) >= MCX_REFRESH_TTL_MS;
    const todayIso = new Date(nowMs).toISOString().slice(0, 10);
    for (const rawId of ids) {
      const entry = resolveMarketSymbol(rawId);
      if (!entry || entry.exchange !== "MCX" || entry.assetClass !== "FUTURE") {
        continue;
      }
      const contract = pickNearestActiveContract(
        contracts,
        entry.providerSymbol,
        todayIso,
      );
      if (!contract) continue;
      const quote = mcxContractToQuote(
        entry,
        contract,
        fetchedAt,
        true,
        stale,
        nowMs,
      );
      out.set(entry.id, quote);
      if (rawId !== entry.id) out.set(rawId, quote);
    }
  } catch {
    return out;
  }
  return out;
}

export const getHistoricalDailyPrices = getHistoricalOHLCV;

export function isPublicExchangeRedistributionEnabled(
  environment: Record<string, unknown> = env as unknown as Record<
    string,
    unknown
  >,
): boolean {
  return canAccessExchangeMarketData(false, environment).allowed;
}

export const clearMarketDataMemoryCacheForTests = clearMarketDataCache;
