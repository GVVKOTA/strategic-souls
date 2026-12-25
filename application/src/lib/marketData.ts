/**
 * Strategic Souls — Single Canonical Server-Side Market Data Adapter.
 *
 * - Static symbol registry for Indian indices (^NSEI, ^BSESN, ^NSEBANK, NIFTY_MID_SELECT.NS),
 *   commodities (GC=F, SI=F, CL=F), FX (USDINR=X), and Nifty 100 NSE equities (<SYMBOL>.NS).
 * - Dynamic fallback for any NSE/BSE equity symbol (<SYMBOL>.NS / <SYMBOL>.BO).
 * - Two-tier cache: isolate-local L1 plain-data Map + Cloudflare D1 (`market_data_cache`):
 *     * Quotes: 2-minute TTL
 *     * Daily OHLCV (1d / 1wk / 1mo): 24-hour TTL
 *     * Intraday OHLCV (5m / 15m / 30m / 1h / 3h / 6h): 5-minute TTL
 * - Graceful fallback to last cached close/OHLCV when markets are closed or upstream errors.
 */
import { database } from "../../database/queries/repository";
import {
  getIndianExchangeSession,
  getNymexGlobexSession,
} from "../../backend/services/market-data/angelone/calendar";
import {
  NIFTY_500_BY_ID,
  NIFTY_500_IDS,
  NIFTY_500_UNIVERSE,
} from "./nifty500-universe";

export type MarketAssetClass = "INDEX" | "EQUITY" | "FUTURE" | "FX";
export type MarketSessionTag = "OPEN" | "CLOSED" | "PRE_OPEN" | "HOLIDAY" | "UNKNOWN";

export interface MarketSymbolEntry {
  id: string;
  symbol: string;
  yahooSymbol: string;
  label: string;
  name: string;
  exchange: "NSE" | "BSE" | "MCX" | "COMEX" | "NYMEX" | "FX";
  mic: string;
  assetClass: MarketAssetClass;
  currency: "INR" | "USD";
  unit: string;
  timezone: "Asia/Kolkata" | "America/New_York" | "UTC";
  sector?: string;
  aliases: readonly string[];
  sourceUrl: string;
}

export interface MarketQuote {
  id: string;
  symbol: string;
  yahooSymbol: string;
  label: string;
  name: string;
  exchange: MarketSymbolEntry["exchange"];
  assetClass: MarketAssetClass;
  currency: "INR" | "USD";
  unit: string;
  timezone: MarketSymbolEntry["timezone"];
  price: number;
  previousClose: number | null;
  change: number | null;
  changePct: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  volume: number | null;
  marketTimeUTC: string;
  retrievedAtUTC: string;
  marketState: MarketSessionTag;
  isLive: boolean;
  cached: boolean;
  stale: boolean;
  sparkline: number[] | null;
  source: string;
}

export interface OHLCVBar {
  date: string;
  timestampUTC: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface MarketHistoryResult {
  entry: MarketSymbolEntry;
  interval: string;
  bars: OHLCVBar[];
  quote: MarketQuote | null;
  retrievedAtUTC: string;
  cached: boolean;
  stale: boolean;
  source: string;
}

export const QUOTE_TTL_MS = 90 * 1000;
export const DAILY_OHLCV_TTL_MS = 24 * 60 * 60 * 1000;
export const INTRADAY_OHLCV_TTL_MS = 5 * 60 * 1000;

const YAHOO_HOSTS = [
  "https://query1.finance.yahoo.com",
  "https://query2.finance.yahoo.com",
] as const;

const INDEX_AND_COMMODITY_ENTRIES: readonly MarketSymbolEntry[] = [
  {
    id: "NSE:NIFTY",
    symbol: "NIFTY",
    yahooSymbol: "^NSEI",
    label: "NIFTY 50",
    name: "NIFTY 50 Index (NSE)",
    exchange: "NSE",
    mic: "XNSE",
    assetClass: "INDEX",
    currency: "INR",
    unit: "pts",
    timezone: "Asia/Kolkata",
    sector: "Broad Market Index",
    aliases: ["NIFTY", "NIFTY 50", "NIFTY50", "CNX NIFTY", "^NSEI"],
    sourceUrl: "https://finance.yahoo.com/quote/%5ENSEI",
  },
  {
    id: "BSE:SENSEX",
    symbol: "SENSEX",
    yahooSymbol: "^BSESN",
    label: "SENSEX",
    name: "BSE SENSEX Index",
    exchange: "BSE",
    mic: "XBOM",
    assetClass: "INDEX",
    currency: "INR",
    unit: "pts",
    timezone: "Asia/Kolkata",
    sector: "Broad Market Index",
    aliases: ["SENSEX", "BSE SENSEX", "BSE 30", "^BSESN"],
    sourceUrl: "https://finance.yahoo.com/quote/%5EBSESN",
  },
  {
    id: "NSE:BANKNIFTY",
    symbol: "BANKNIFTY",
    yahooSymbol: "^NSEBANK",
    label: "BANK NIFTY",
    name: "NIFTY Bank Index (NSE)",
    exchange: "NSE",
    mic: "XNSE",
    assetClass: "INDEX",
    currency: "INR",
    unit: "pts",
    timezone: "Asia/Kolkata",
    sector: "Sectoral Index · Banking",
    aliases: ["BANKNIFTY", "BANK NIFTY", "NIFTY BANK", "^NSEBANK"],
    sourceUrl: "https://finance.yahoo.com/quote/%5ENSEBANK",
  },
  {
    id: "NSE:MIDCPNIFTY",
    symbol: "MIDCPNIFTY",
    yahooSymbol: "NIFTY_MID_SELECT.NS",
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
      "NIFTY_MID_SELECT.NS",
    ],
    sourceUrl: "https://finance.yahoo.com/quote/NIFTY_MID_SELECT.NS",
  },
  {
    id: "NSE:NIFTYMIDCAP50",
    symbol: "NIFTYMIDCAP50",
    yahooSymbol: "^NSEMDCP50",
    label: "NIFTY MIDCAP 50",
    name: "NIFTY Midcap 50 Index (NSE)",
    exchange: "NSE",
    mic: "XNSE",
    assetClass: "INDEX",
    currency: "INR",
    unit: "pts",
    timezone: "Asia/Kolkata",
    sector: "Broad Market Index · Midcap",
    aliases: ["NIFTY MIDCAP", "NIFTY MIDCAP 50", "MIDCAP 50", "MIDCAP", "^NSEMDCP50"],
    sourceUrl: "https://finance.yahoo.com/quote/%5ENSEMDCP50",
  },
  {
    id: "NSE:INDIAVIX",
    symbol: "INDIAVIX",
    yahooSymbol: "^INDIAVIX",
    label: "INDIA VIX",
    name: "India VIX Volatility Index",
    exchange: "NSE",
    mic: "XNSE",
    assetClass: "INDEX",
    currency: "INR",
    unit: "pts",
    timezone: "Asia/Kolkata",
    sector: "Volatility Index",
    aliases: ["INDIAVIX", "INDIA VIX", "VIX", "^INDIAVIX"],
    sourceUrl: "https://finance.yahoo.com/quote/%5EINDIAVIX",
  },
  {
    id: "COMEX:GOLD",
    symbol: "GOLD",
    yahooSymbol: "GC=F",
    label: "GOLD",
    name: "Gold Futures (COMEX)",
    exchange: "COMEX",
    mic: "XCEC",
    assetClass: "FUTURE",
    currency: "USD",
    unit: "USD/oz",
    timezone: "America/New_York",
    sector: "Precious Metals",
    aliases: ["GOLD", "COMEX GOLD", "MCX GOLD", "MCX:GOLD", "GOLD FUTURES", "XAUUSD", "GC=F"],
    sourceUrl: "https://finance.yahoo.com/quote/GC%3DF",
  },
  {
    id: "COMEX:SILVER",
    symbol: "SILVER",
    yahooSymbol: "SI=F",
    label: "SILVER",
    name: "Silver Futures (COMEX)",
    exchange: "COMEX",
    mic: "XCEC",
    assetClass: "FUTURE",
    currency: "USD",
    unit: "USD/oz",
    timezone: "America/New_York",
    sector: "Precious Metals",
    aliases: ["SILVER", "COMEX SILVER", "MCX SILVER", "MCX:SILVER", "SILVER FUTURES", "XAGUSD", "SI=F"],
    sourceUrl: "https://finance.yahoo.com/quote/SI%3DF",
  },
  {
    id: "GLOBAL:CL",
    symbol: "CL",
    yahooSymbol: "CL=F",
    label: "Crude Oil (WTI)",
    name: "WTI Crude Oil Futures (NYMEX)",
    exchange: "NYMEX",
    mic: "XNYM",
    assetClass: "FUTURE",
    currency: "USD",
    unit: "USD/bbl",
    timezone: "America/New_York",
    sector: "Energy",
    aliases: ["CL", "WTI", "WTI CRUDE", "CRUDE", "CRUDE OIL", "NYMEX CL", "CL=F"],
    sourceUrl: "https://finance.yahoo.com/quote/CL%3DF",
  },
  {
    id: "ECB:USDINR",
    symbol: "USDINR",
    yahooSymbol: "USDINR=X",
    label: "USD/INR",
    name: "US Dollar / Indian Rupee",
    exchange: "FX",
    mic: "XFX",
    assetClass: "FX",
    currency: "INR",
    unit: "INR per USD",
    timezone: "Asia/Kolkata",
    sector: "Foreign Exchange",
    aliases: ["USD/INR", "USDINR", "DOLLAR RUPEE", "USDINR=X"],
    sourceUrl: "https://finance.yahoo.com/quote/USDINR%3DX",
  },
];

function makeNseEquityEntry(
  symbol: string,
  name: string,
  sector?: string,
  extraAliases?: readonly string[],
): MarketSymbolEntry {
  const upper = symbol.toUpperCase();
  return {
    id: `NSE:${upper}`,
    symbol: upper,
    yahooSymbol: `${upper}.NS`,
    label: upper,
    name: `${name} (NSE)`,
    exchange: "NSE",
    mic: "XNSE",
    assetClass: "EQUITY",
    currency: "INR",
    unit: "INR per share",
    timezone: "Asia/Kolkata",
    sector,
    aliases: [upper, name.toUpperCase(), `${upper}.NS`, ...(extraAliases ?? [])],
    sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(`${upper}.NS`)}`,
  };
}

export const MARKET_REGISTRY: readonly MarketSymbolEntry[] = Object.freeze([
  ...INDEX_AND_COMMODITY_ENTRIES,
  ...NIFTY_500_UNIVERSE.map((entry) =>
    makeNseEquityEntry(entry.symbol, entry.name, entry.sector, entry.aliases),
  ),
]);

/** Canonical Nifty 500 NSE equities evaluated by Soul Scan from pre-warmed D1 OHLCV cache. */
export const NIFTY_500_SCAN_UNIVERSE: readonly string[] = NIFTY_500_IDS;

/** Alias kept for backward compatibility across routes & tests (all 500 liquid Nifty 500 NSE equities). */
export const STARTER_SCAN_UNIVERSE: readonly string[] = NIFTY_500_IDS;

const NIFTY_50_LEADERS = new Set<string>(NIFTY_500_IDS.slice(0, 50));

export { NIFTY_500_BY_ID, NIFTY_500_IDS, NIFTY_500_UNIVERSE };

const REGISTRY_BY_ID = new Map<string, MarketSymbolEntry>();
const REGISTRY_BY_YAHOO = new Map<string, MarketSymbolEntry>();
const REGISTRY_BY_SYMBOL = new Map<string, MarketSymbolEntry>();

for (const entry of MARKET_REGISTRY) {
  REGISTRY_BY_ID.set(entry.id.toUpperCase(), entry);
  REGISTRY_BY_YAHOO.set(entry.yahooSymbol.toUpperCase(), entry);
  if (!REGISTRY_BY_SYMBOL.has(entry.symbol.toUpperCase())) {
    REGISTRY_BY_SYMBOL.set(entry.symbol.toUpperCase(), entry);
  }
}

export function resolveMarketSymbol(raw: string): MarketSymbolEntry | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const upper = cleaned.toUpperCase();

  if (REGISTRY_BY_ID.has(upper)) return REGISTRY_BY_ID.get(upper)!;
  if (REGISTRY_BY_YAHOO.has(upper)) return REGISTRY_BY_YAHOO.get(upper)!;
  if (REGISTRY_BY_SYMBOL.has(upper)) return REGISTRY_BY_SYMBOL.get(upper)!;

  // Common legacy/dated aliases
  if (upper === "NSE:NIFTY50" || upper === "NIFTY50" || upper === "NIFTY 50") {
    return REGISTRY_BY_ID.get("NSE:NIFTY")!;
  }
  if (upper === "NSE:NIFTYMIDCAP100" || upper === "NIFTYMIDCAP100") {
    return REGISTRY_BY_ID.get("NSE:NIFTYMIDCAP50")!;
  }
  if (upper.startsWith("MCX:GOLD") || upper === "COMEX:GOLD") return REGISTRY_BY_ID.get("COMEX:GOLD")!;
  if (upper.startsWith("MCX:SILVER") || upper === "COMEX:SILVER") return REGISTRY_BY_ID.get("COMEX:SILVER")!;
  if (/^GLOBAL:CL([FGHJKMNQUVXZ]\d{2})?$/.test(upper) || upper === "MCX:CRUDEOIL") {
    return REGISTRY_BY_ID.get("GLOBAL:CL")!;
  }
  if (upper === "NSE:ZOMATO" || upper === "ZOMATO") {
    return REGISTRY_BY_ID.get("NSE:ETERNAL")!;
  }
  if (upper === "NSE:TATAMOTORS" || upper === "TATAMOTORS" || upper === "TATAMOTORS.NS") {
    return REGISTRY_BY_ID.get("NSE:TMPV")!;
  }

  for (const entry of MARKET_REGISTRY) {
    if (entry.aliases.some((a) => a.toUpperCase() === upper)) return entry;
  }

  // Dynamic NSE/BSE stock fallback: NSE:<SYM> -> <SYM>.NS, BSE:<SYM> -> <SYM>.BO
  const prefixed = /^(NSE|BSE):([A-Z0-9&-]{1,24})$/.exec(upper);
  if (prefixed) {
    const [, exch, sym] = prefixed;
    if (exch === "NSE") {
      return makeNseEquityEntry(sym, sym, "NSE Equity");
    }
    return {
      id: `BSE:${sym}`,
      symbol: sym,
      yahooSymbol: `${sym}.BO`,
      label: sym,
      name: `${sym} (BSE)`,
      exchange: "BSE",
      mic: "XBOM",
      assetClass: "EQUITY",
      currency: "INR",
      unit: "INR per share",
      timezone: "Asia/Kolkata",
      sector: "BSE Equity",
      aliases: [sym, `${sym}.BO`],
      sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(`${sym}.BO`)}`,
    };
  }

  // Bare `.NS` / `.BO` Yahoo symbol
  if (/^[A-Z0-9&-]{1,24}\.NS$/.test(upper)) {
    const sym = upper.slice(0, -3);
    return REGISTRY_BY_ID.get(`NSE:${sym}`) ?? makeNseEquityEntry(sym, sym, "NSE Equity");
  }
  if (/^[A-Z0-9&-]{1,24}\.BO$/.test(upper)) {
    const sym = upper.slice(0, -3);
    return resolveMarketSymbol(`BSE:${sym}`);
  }

  return null;
}

export function searchMarketSymbols(
  query: string,
  options: { limit?: number; exchange?: string; assetClass?: string } = {},
): MarketSymbolEntry[] {
  const limit = Math.max(1, Math.min(50, options.limit ?? 20));
  const q = query.trim().toUpperCase();
  const exchFilter = (options.exchange ?? "ALL").toUpperCase();
  const classFilter = (options.assetClass ?? "ALL").toUpperCase();

  const matchesFilter = (entry: MarketSymbolEntry) => {
    if (exchFilter !== "ALL") {
      if (exchFilter === "MCX" || exchFilter === "COMEX") {
        if (entry.id !== "COMEX:GOLD" && entry.id !== "COMEX:SILVER" && entry.exchange !== exchFilter) {
          return false;
        }
      } else if (exchFilter === "GLOBAL") {
        if (!entry.id.startsWith("GLOBAL:") && entry.exchange !== "NYMEX" && entry.exchange !== "COMEX") {
          return false;
        }
      } else if (entry.exchange !== exchFilter && !entry.id.startsWith(`${exchFilter}:`)) {
        return false;
      }
    }
    if (classFilter !== "ALL" && entry.assetClass !== classFilter) {
      return false;
    }
    return true;
  };

  if (!q) {
    return MARKET_REGISTRY.filter(matchesFilter).slice(0, limit);
  }

  const scored: { entry: MarketSymbolEntry; score: number }[] = [];
  for (const entry of MARKET_REGISTRY) {
    if (!matchesFilter(entry)) continue;
    const idU = entry.id.toUpperCase();
    const symU = entry.symbol.toUpperCase();
    const labelU = entry.label.toUpperCase();
    const nameU = entry.name.toUpperCase();
    const yahooU = entry.yahooSymbol.toUpperCase();
    let score = 0;
    if (symU === q || idU === q || yahooU === q || labelU === q) score = 100;
    else if (entry.aliases.some((a) => a.toUpperCase() === q)) score = 95;
    else if (symU.startsWith(q) || labelU.startsWith(q)) score = 85;
    else if (nameU.startsWith(q) || entry.aliases.some((a) => a.toUpperCase().startsWith(q))) score = 75;
    else if (symU.includes(q) || nameU.includes(q) || entry.aliases.some((a) => a.toUpperCase().includes(q))) {
      score = 60;
    } else if ((entry.sector ?? "").toUpperCase().includes(q)) {
      score = 40;
    }
    if (score > 0) {
      // Slightly prefer indices and flagship equities on equal match score
      const boost = entry.assetClass === "INDEX" ? 2 : NIFTY_50_LEADERS.has(entry.id) ? 1 : 0;
      scored.push({ entry, score: score + boost });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.symbol.localeCompare(b.entry.symbol));
  return scored.slice(0, limit).map((s) => s.entry);
}

// ---------------------------------------------------------------------------
// Two-tier plain-data cache (L1 isolate Map + L2 Cloudflare D1)
// ---------------------------------------------------------------------------

type CacheKind = "quote" | "ohlcv" | "intraday";
type CacheEntry<T> = { value: T; updatedAt: number };

const L1_CACHE = new Map<string, CacheEntry<unknown>>();
const IS_WORKERS_ISOLATE =
  typeof (globalThis as { WebSocketPair?: unknown }).WebSocketPair !== "undefined";
const L1_MAX_ENTRIES = IS_WORKERS_ISOLATE ? 40 : 650;
let d1TableReady = false;

export function clearMarketDataCache() {
  L1_CACHE.clear();
  d1TableReady = false;
}

function l1Set<T>(key: string, value: T, updatedAt: number) {
  if (L1_CACHE.size >= L1_MAX_ENTRIES) {
    const oldestKey = L1_CACHE.keys().next().value;
    if (oldestKey) L1_CACHE.delete(oldestKey);
  }
  L1_CACHE.set(key, { value, updatedAt });
}

async function ensureD1CacheTable(): Promise<boolean> {
  if (d1TableReady) return true;
  try {
    const db = database();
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
    d1TableReady = true;
    return true;
  } catch {
    return false;
  }
}

async function readCacheBatch<T>(
  keys: readonly string[],
  options: { skipL1?: boolean } = {},
): Promise<Map<string, CacheEntry<T>>> {
  const skipL1 = options.skipL1 === true || (IS_WORKERS_ISOLATE && keys.length > 30);
  const out = new Map<string, CacheEntry<T>>();
  const missing: string[] = [];
  for (const key of keys) {
    if (!skipL1) {
      const mem = L1_CACHE.get(key) as CacheEntry<T> | undefined;
      if (mem) {
        out.set(key, mem);
        continue;
      }
    }
    missing.push(key);
  }
  if (!missing.length) return out;
  try {
    if (!(await ensureD1CacheTable())) return out;
    const chunkSize = 50;
    for (let i = 0; i < missing.length; i += chunkSize) {
      const chunk = missing.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "?").join(",");
      const { results } = await database()
        .prepare(`SELECT cache_key, payload, updated_at FROM market_data_cache WHERE cache_key IN (${placeholders})`)
        .bind(...chunk)
        .all<{ cache_key: string; payload: string; updated_at: number }>();
      for (const row of results ?? []) {
        try {
          const parsed = JSON.parse(row.payload) as T;
          if (!skipL1) l1Set(row.cache_key, parsed, row.updated_at);
          out.set(row.cache_key, { value: parsed, updatedAt: row.updated_at });
        } catch {
          // ignore corrupted row
        }
      }
    }
  } catch {
    // D1 optional in unit environments
  }
  return out;
}

async function readCache<T>(key: string): Promise<CacheEntry<T> | null> {
  const mem = L1_CACHE.get(key) as CacheEntry<T> | undefined;
  if (mem) return mem;
  try {
    if (!(await ensureD1CacheTable())) return null;
    const row = await database()
      .prepare("SELECT payload, updated_at FROM market_data_cache WHERE cache_key = ?")
      .bind(key)
      .first<{ payload: string; updated_at: number }>();
    if (!row) return null;
    const parsed = JSON.parse(row.payload) as T;
    l1Set(key, parsed, row.updated_at);
    return { value: parsed, updatedAt: row.updated_at };
  } catch {
    return null;
  }
}

async function writeCache<T>(
  key: string,
  kind: CacheKind,
  symbol: string,
  value: T,
  updatedAt: number,
  options: { skipL1?: boolean } = {},
): Promise<void> {
  if (!options.skipL1) l1Set(key, value, updatedAt);
  try {
    if (!(await ensureD1CacheTable())) return;
    await database()
      .prepare(
        `INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           payload = excluded.payload,
           updated_at = excluded.updated_at`,
      )
      .bind(key, kind, symbol, JSON.stringify(value), updatedAt)
      .run();
  } catch {
    // D1 write optional when running in mock/read-only unit environments
  }
}

// ---------------------------------------------------------------------------
// Upstream Yahoo Finance v8 Chart Fetcher + Parser
// ---------------------------------------------------------------------------

type YahooChartPayload = {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        currency?: string;
        exchangeName?: string;
        regularMarketPrice?: number;
        previousClose?: number;
        chartPreviousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketVolume?: number;
        regularMarketTime?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
    error?: unknown;
  };
};

function formatDateInTimezone(ms: number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

function resolveSessionState(entry: MarketSymbolEntry, nowMs: number): MarketSessionTag {
  if (entry.exchange === "NSE" || entry.exchange === "BSE" || entry.exchange === "MCX") {
    const info = getIndianExchangeSession(entry.exchange, nowMs);
    if (info.state === "OPEN") return "OPEN";
    if (info.state === "PRE_OPEN") return "PRE_OPEN";
    if (info.state === "HOLIDAY") return "HOLIDAY";
    return "CLOSED";
  }
  if (entry.exchange === "NYMEX" || entry.exchange === "COMEX") {
    const info = getNymexGlobexSession(nowMs);
    return info.state === "OPEN" ? "OPEN" : "CLOSED";
  }
  return "UNKNOWN";
}

function roundPrice(v: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(v * factor) / factor;
}

async function fetchYahooChart(
  yahooSymbol: string,
  interval: string,
  range: string,
  timeoutMs = 8_000,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<NonNullable<NonNullable<YahooChartPayload["chart"]>["result"]>[number] | null> {
  const encoded = encodeURIComponent(yahooSymbol);
  const path = `/v8/finance/chart/${encoded}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}&includePrePost=false`;
  const perHostTimeout = Math.max(1_400, Math.floor(timeoutMs / YAHOO_HOSTS.length));

  for (const host of YAHOO_HOSTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), perHostTimeout);
    try {
      const res = await fetchImpl(host + path, {
        method: "GET",
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; StrategicSouls/3.0)",
          Accept: "application/json",
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        await res.body?.cancel?.().catch(() => {});
        continue;
      }
      const json = (await res.json()) as YahooChartPayload;
      const result = json?.chart?.result?.[0];
      if (result && result.meta) return result;
    } catch {
      // Try next host
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function parseYahooBars(
  result: NonNullable<NonNullable<YahooChartPayload["chart"]>["result"]>[number],
  entry: MarketSymbolEntry,
  isIntraday: boolean,
): OHLCVBar[] {
  const timestamps = result.timestamp ?? [];
  const q = result.indicators?.quote?.[0];
  if (!timestamps.length || !q) return [];

  const dedup = new Map<string, OHLCVBar>();
  for (let i = 0; i < timestamps.length; i++) {
    const tsSec = timestamps[i];
    const close = q.close?.[i];
    if (typeof tsSec !== "number" || !Number.isFinite(tsSec) || typeof close !== "number" || !Number.isFinite(close) || close <= 0) {
      continue;
    }
    const ms = tsSec * 1000;
    const rawOpen = q.open?.[i];
    const rawHigh = q.high?.[i];
    const rawLow = q.low?.[i];
    const rawVol = q.volume?.[i];

    const open = typeof rawOpen === "number" && Number.isFinite(rawOpen) && rawOpen > 0 ? rawOpen : close;
    const high =
      typeof rawHigh === "number" && Number.isFinite(rawHigh) && rawHigh > 0
        ? Math.max(rawHigh, open, close)
        : Math.max(open, close);
    const low =
      typeof rawLow === "number" && Number.isFinite(rawLow) && rawLow > 0
        ? Math.min(rawLow, open, close)
        : Math.min(open, close);
    const volume =
      typeof rawVol === "number" && Number.isFinite(rawVol) && rawVol >= 0 ? Math.round(rawVol) : null;

    const timestampUTC = new Date(ms).toISOString();
    const dateKey = isIntraday ? timestampUTC : formatDateInTimezone(ms, entry.timezone);
    dedup.set(dateKey, {
      date: dateKey,
      timestampUTC,
      open: roundPrice(open, 4),
      high: roundPrice(high, 4),
      low: roundPrice(low, 4),
      close: roundPrice(close, 4),
      volume,
    });
  }

  const sorted = [...dedup.values()].sort((a, b) => a.date.localeCompare(b.date));
  // Backfill latest bar volume from meta.regularMarketVolume if Yahoo omitted/zeroed the final bar volume.
  const metaVol = result.meta?.regularMarketVolume;
  if (
    !isIntraday &&
    sorted.length > 0 &&
    typeof metaVol === "number" &&
    Number.isFinite(metaVol) &&
    metaVol > 0 &&
    (sorted[sorted.length - 1].volume === null || sorted[sorted.length - 1].volume === 0)
  ) {
    sorted[sorted.length - 1] = {
      ...sorted[sorted.length - 1],
      volume: Math.round(metaVol),
    };
  }
  return sorted;
}

function aggregateHourlyBarsToBucket(bars: readonly OHLCVBar[], hoursPerBar: 3 | 6, timezone: string): OHLCVBar[] {
  if (bars.length === 0) return [];
  const buckets = new Map<string, OHLCVBar>();
  for (const bar of bars) {
    const ms = Date.parse(bar.timestampUTC);
    if (!Number.isFinite(ms)) continue;
    const day = formatDateInTimezone(ms, timezone);
    const hourParts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      hour12: false,
    }).formatToParts(new Date(ms));
    const hour = Number(hourParts.find((p) => p.type === "hour")?.value ?? "0");
    // NSE session opens 09:15 IST -> align buckets to 09:00 anchor so 3h gives 2-3 clean bars/day and 6h gives 1-2 bars/day.
    const anchor = timezone === "Asia/Kolkata" ? 9 : 0;
    const slot = Math.floor(Math.max(0, hour - anchor) / hoursPerBar);
    const key = `${day}#${slot}`;
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, { ...bar });
    } else {
      existing.high = roundPrice(Math.max(existing.high, bar.high), 4);
      existing.low = roundPrice(Math.min(existing.low, bar.low), 4);
      existing.close = bar.close;
      existing.date = bar.date;
      existing.timestampUTC = bar.timestampUTC;
      if (bar.volume !== null) {
        existing.volume = (existing.volume ?? 0) + bar.volume;
      }
    }
  }
  return [...buckets.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function buildQuoteFromYahooResult(
  entry: MarketSymbolEntry,
  result: NonNullable<NonNullable<YahooChartPayload["chart"]>["result"]>[number],
  bars: OHLCVBar[],
  nowMs: number,
  sparklineBars?: OHLCVBar[],
): MarketQuote | null {
  const meta = result.meta;
  if (!meta) return null;

  const latestBar = bars.at(-1) ?? null;
  const price =
    typeof meta.regularMarketPrice === "number" && Number.isFinite(meta.regularMarketPrice) && meta.regularMarketPrice > 0
      ? roundPrice(meta.regularMarketPrice, 4)
      : latestBar?.close ?? null;
  if (price === null) return null;

  const marketTimeMs =
    typeof meta.regularMarketTime === "number" && Number.isFinite(meta.regularMarketTime)
      ? meta.regularMarketTime * 1000
      : latestBar
        ? Date.parse(latestBar.timestampUTC)
        : nowMs;
  const marketTimeUTC = new Date(marketTimeMs).toISOString();
  const marketDay = formatDateInTimezone(marketTimeMs, entry.timezone);

  // Determine exact prior-session close:
  // If we have >=2 daily bars, pick the last bar strictly before marketDay (or second-to-last if same day).
  let previousClose: number | null = null;
  if (bars.length >= 2) {
    const priorBar = [...bars].reverse().find((b) => b.date < marketDay) ?? bars[bars.length - 2];
    if (priorBar && Number.isFinite(priorBar.close) && priorBar.close > 0) {
      previousClose = roundPrice(priorBar.close, 4);
    }
  }
  if (previousClose === null) {
    const candidate =
      typeof meta.previousClose === "number" && Number.isFinite(meta.previousClose) && meta.previousClose > 0
        ? meta.previousClose
        : typeof meta.chartPreviousClose === "number" &&
            Number.isFinite(meta.chartPreviousClose) &&
            meta.chartPreviousClose > 0
          ? meta.chartPreviousClose
          : null;
    if (candidate !== null) previousClose = roundPrice(candidate, 4);
  }

  const change = previousClose !== null ? roundPrice(price - previousClose, 4) : null;
  const changePct =
    previousClose !== null && previousClose > 0
      ? roundPrice(((price - previousClose) / previousClose) * 100, 2)
      : null;

  const session = resolveSessionState(entry, nowMs);
  const sparkSource = (sparklineBars && sparklineBars.length >= 2 ? sparklineBars : bars)
    .map((b) => b.close)
    .filter((v) => Number.isFinite(v) && v > 0);
  const sparkline = sparkSource.length >= 2 ? sparkSource.slice(-30) : null;

  return {
    id: entry.id,
    symbol: entry.symbol,
    yahooSymbol: entry.yahooSymbol,
    label: entry.label,
    name: entry.name,
    exchange: entry.exchange,
    assetClass: entry.assetClass,
    currency: entry.currency,
    unit: entry.unit,
    timezone: entry.timezone,
    price,
    previousClose,
    change,
    changePct,
    dayHigh:
      typeof meta.regularMarketDayHigh === "number" && Number.isFinite(meta.regularMarketDayHigh)
        ? roundPrice(meta.regularMarketDayHigh, 4)
        : latestBar?.high ?? null,
    dayLow:
      typeof meta.regularMarketDayLow === "number" && Number.isFinite(meta.regularMarketDayLow)
        ? roundPrice(meta.regularMarketDayLow, 4)
        : latestBar?.low ?? null,
    volume:
      typeof meta.regularMarketVolume === "number" && Number.isFinite(meta.regularMarketVolume)
        ? Math.round(meta.regularMarketVolume)
        : latestBar?.volume ?? null,
    marketTimeUTC,
    retrievedAtUTC: new Date(nowMs).toISOString(),
    marketState: session,
    isLive: session === "OPEN" && nowMs - marketTimeMs < 20 * 60 * 1000,
    cached: false,
    stale: false,
    sparkline,
    source: "Yahoo Finance",
  };
}

// ---------------------------------------------------------------------------
// Public Adapter API (Quotes, Historical OHLCV, Batch Scan Universe)
// ---------------------------------------------------------------------------

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function getMarketQuote(
  idOrSymbol: string,
  options: {
    includeSparkline?: boolean;
    cacheOnly?: boolean;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    nowMs?: number;
  } = {},
): Promise<MarketQuote | null> {
  const entry = resolveMarketSymbol(idOrSymbol);
  if (!entry) return null;

  const nowMs = options.nowMs ?? Date.now();
  const cacheKey = `quote:v2:${entry.id}`;
  let cached = await readCache<MarketQuote>(cacheKey);
  if (!cached && entry.id === "COMEX:GOLD") {
    cached = await readCache<MarketQuote>("quote:v2:MCX:GOLD");
  } else if (!cached && entry.id === "COMEX:SILVER") {
    cached = await readCache<MarketQuote>("quote:v2:MCX:SILVER");
  }
  if (cached && cached.value.id !== entry.id) {
    cached = { ...cached, value: { ...cached.value, id: entry.id, exchange: entry.exchange, currency: entry.currency, unit: entry.unit } };
  }

  const hasFullSparkline = (q: MarketQuote | null | undefined) =>
    Array.isArray(q?.sparkline) && q.sparkline.length >= 25;

  if (cached && nowMs - cached.updatedAt < QUOTE_TTL_MS) {
    const needsSpark = options.includeSparkline && !hasFullSparkline(cached.value);
    if (!needsSpark) {
      return { ...cached.value, cached: true, stale: false };
    }
  }

  if (options.cacheOnly) {
    if (cached) {
      return {
        ...cached.value,
        cached: true,
        stale: nowMs - cached.updatedAt >= QUOTE_TTL_MS,
      };
    }
    const histCached = await readCache<MarketHistoryResult>(`ohlcv:v2:${entry.id}:1d`);
    if (histCached?.value?.quote) {
      return { ...histCached.value.quote, id: entry.id, cached: true, stale: true };
    }
    return null;
  }

  const range = options.includeSparkline ? "2mo" : "5d";
  // Stale-while-revalidate budget: when a valid cached close already exists, bound upstream wait tightly
  // so rate limits or slow hosts NEVER blank out cards or portfolio valuations.
  const effectiveTimeout = cached
    ? Math.min(options.timeoutMs ?? 6_000, 2_800)
    : options.timeoutMs ?? 6_500;
  const upstream = await fetchYahooChart(
    entry.yahooSymbol,
    "1d",
    range,
    effectiveTimeout,
    options.fetchImpl,
  );

  if (upstream) {
    const bars = parseYahooBars(upstream, entry, false);
    let sparklineBars: OHLCVBar[] | undefined;
    // Some Yahoo indices (e.g. NIFTY_MID_SELECT.NS) return only 1 daily bar;
    // fall back to 1h bars over 2mo grouped by trading day for a consistent 30D daily sparkline.
    if (options.includeSparkline && bars.length < 25) {
      const hourly = await fetchYahooChart(
        entry.yahooSymbol,
        "1h",
        "2mo",
        effectiveTimeout,
        options.fetchImpl,
      );
      if (hourly) {
        const intradayBars = parseYahooBars(hourly, entry, true);
        const byDay = new Map<string, OHLCVBar>();
        for (const bar of intradayBars) {
          const day = formatDateInTimezone(Date.parse(bar.timestampUTC), entry.timezone);
          byDay.set(day, { ...bar, date: day });
        }
        const dailyFromHourly = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
        if (dailyFromHourly.length >= 2) {
          sparklineBars = dailyFromHourly;
        }
      }
    }
    const built = buildQuoteFromYahooResult(entry, upstream, bars, nowMs, sparklineBars);
    if (built) {
      // Preserve an existing full 30D sparkline when a non-sparkline 5d quote refresh or short fallback runs.
      const quote: MarketQuote =
        (!built.sparkline || built.sparkline.length < 25) &&
        hasFullSparkline(cached?.value)
          ? { ...built, sparkline: cached!.value.sparkline }
          : built;
      await writeCache(cacheKey, "quote", entry.id, quote, nowMs);
      return quote;
    }
  }

  // Graceful stale-while-revalidate fallback to last cached close with honest timestamp
  if (cached) {
    return {
      ...cached.value,
      cached: true,
      stale: true,
      isLive: false,
      marketState: resolveSessionState(entry, nowMs),
    };
  }
  const histCached = await readCache<MarketHistoryResult>(`ohlcv:v2:${entry.id}:1d`);
  if (histCached?.value?.quote) {
    return {
      ...histCached.value.quote,
      id: entry.id,
      cached: true,
      stale: true,
      isLive: false,
      marketState: resolveSessionState(entry, nowMs),
    };
  }
  return null;
}

export async function getMarketQuotes(
  ids: readonly string[],
  options: {
    includeSparkline?: boolean;
    cacheOnly?: boolean;
    concurrency?: number;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    nowMs?: number;
  } = {},
): Promise<Map<string, MarketQuote>> {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  // Pre-warm L1 from D1 in a single batched query so multi-symbol overview/portfolio calls are fast.
  const cacheKeys: string[] = [];
  for (const raw of unique) {
    const entry = resolveMarketSymbol(raw);
    if (entry) cacheKeys.push(`quote:v2:${entry.id}`);
  }
  if (cacheKeys.length > 1) {
    await readCacheBatch<MarketQuote>(cacheKeys);
  }
  const pairs = await mapWithConcurrency(
    unique,
    options.concurrency ?? 6,
    async (id) => [id, await getMarketQuote(id, options)] as const,
  );
  const out = new Map<string, MarketQuote>();
  for (const [id, quote] of pairs) {
    if (quote) {
      out.set(id, quote);
      out.set(quote.id, quote);
    }
  }
  return out;
}

function mapIntervalToYahoo(interval: string): {
  yahooInterval: string;
  range: string;
  isIntraday: boolean;
  ttlMs: number;
  kind: CacheKind;
} {
  switch (interval) {
    case "5m":
      return { yahooInterval: "5m", range: "5d", isIntraday: true, ttlMs: INTRADAY_OHLCV_TTL_MS, kind: "intraday" };
    case "15m":
      return { yahooInterval: "15m", range: "5d", isIntraday: true, ttlMs: INTRADAY_OHLCV_TTL_MS, kind: "intraday" };
    case "30m":
      return { yahooInterval: "30m", range: "1mo", isIntraday: true, ttlMs: INTRADAY_OHLCV_TTL_MS, kind: "intraday" };
    case "1h":
    case "3h":
    case "6h":
      return { yahooInterval: "60m", range: "2mo", isIntraday: true, ttlMs: INTRADAY_OHLCV_TTL_MS, kind: "intraday" };
    case "1wk":
      return { yahooInterval: "1d", range: "2y", isIntraday: false, ttlMs: DAILY_OHLCV_TTL_MS, kind: "ohlcv" };
    case "1mo":
      return { yahooInterval: "1d", range: "5y", isIntraday: false, ttlMs: DAILY_OHLCV_TTL_MS, kind: "ohlcv" };
    case "1d":
    default:
      return { yahooInterval: "1d", range: "1y", isIntraday: false, ttlMs: DAILY_OHLCV_TTL_MS, kind: "ohlcv" };
  }
}

export type DailyRangeOverride = "1y" | "2y" | "5y" | "10y" | "max";

export function yahooRangeForStartDate(fromDate?: string, nowMs = Date.now()): DailyRangeOverride {
  if (!fromDate || !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) return "1y";
  const fromMs = Date.parse(`${fromDate}T00:00:00Z`);
  if (!Number.isFinite(fromMs)) return "1y";
  const daysAgo = (nowMs - fromMs) / 86_400_000;
  if (daysAgo <= 350) return "1y";
  if (daysAgo <= 720) return "2y";
  if (daysAgo <= 1810) return "5y";
  if (daysAgo <= 3640) return "10y";
  return "max";
}

export async function getHistoricalOHLCV(
  idOrSymbol: string,
  interval: string = "1d",
  options: {
    cacheOnly?: boolean;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    rangeOverride?: DailyRangeOverride;
  } = {},
): Promise<MarketHistoryResult | null> {
  const entry = resolveMarketSymbol(idOrSymbol);
  if (!entry) return null;

  const nowMs = options.nowMs ?? Date.now();
  const baseSpec = mapIntervalToYahoo(interval);
  const effectiveRange =
    !baseSpec.isIntraday && options.rangeOverride && options.rangeOverride !== "1y"
      ? options.rangeOverride
      : baseSpec.range;
  const spec = { ...baseSpec, range: effectiveRange };
  const baseBucket = spec.isIntraday ? interval : interval === "1mo" ? "1mo" : "1d";
  const cacheBucket =
    !spec.isIntraday && options.rangeOverride && options.rangeOverride !== "1y"
      ? `${baseBucket}:${options.rangeOverride}`
      : baseBucket;
  const cacheKey = `ohlcv:v2:${entry.id}:${cacheBucket}`;
  let cached = await readCache<MarketHistoryResult>(cacheKey);
  if (!cached && entry.id === "COMEX:GOLD") {
    cached = await readCache<MarketHistoryResult>(`ohlcv:v2:MCX:GOLD:${cacheBucket}`);
  } else if (!cached && entry.id === "COMEX:SILVER") {
    cached = await readCache<MarketHistoryResult>(`ohlcv:v2:MCX:SILVER:${cacheBucket}`);
  }

  if (cached && nowMs - cached.updatedAt < spec.ttlMs && cached.value.bars.length > 0) {
    return { ...cached.value, entry, interval, cached: true, stale: false };
  }

  if (options.cacheOnly) {
    return cached ? { ...cached.value, entry, interval, cached: true, stale: true } : null;
  }

  const effectiveTimeout = cached
    ? Math.min(options.timeoutMs ?? 8_000, 3_500)
    : options.timeoutMs ?? 8_500;
  const upstream = await fetchYahooChart(
    entry.yahooSymbol,
    spec.yahooInterval,
    spec.range,
    effectiveTimeout,
    options.fetchImpl,
  );

  if (upstream) {
    const rawBars = parseYahooBars(upstream, entry, spec.isIntraday);
    const bars =
      interval === "3h"
        ? aggregateHourlyBarsToBucket(rawBars, 3, entry.timezone)
        : interval === "6h"
          ? aggregateHourlyBarsToBucket(rawBars, 6, entry.timezone)
          : rawBars;
    if (bars.length > 0) {
      const quote = buildQuoteFromYahooResult(entry, upstream, spec.isIntraday ? [] : bars, nowMs, bars);
      const result: MarketHistoryResult = {
        entry,
        interval,
        bars,
        quote,
        retrievedAtUTC: new Date(nowMs).toISOString(),
        cached: false,
        stale: false,
        source: "Yahoo Finance",
      };
      await writeCache(cacheKey, spec.kind, entry.id, result, nowMs);
      if (quote && !spec.isIntraday) {
        await writeCache(`quote:v2:${entry.id}`, "quote", entry.id, quote, nowMs);
      }
      return result;
    }
  }

  // Graceful stale-while-revalidate fallback to last cached OHLCV
  if (cached && cached.value.bars.length > 0) {
    return {
      ...cached.value,
      entry,
      interval,
      cached: true,
      stale: true,
      quote: cached.value.quote
        ? { ...cached.value.quote, id: entry.id, cached: true, stale: true, isLive: false }
        : null,
    };
  }

  return null;
}

export async function getStarterScanOHLCV(
  ids: readonly string[] = NIFTY_500_SCAN_UNIVERSE,
  interval: string = "1d",
  options: {
    concurrency?: number;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    maxUpstreamFetches?: number;
    cacheOnly?: boolean;
  } = {},
): Promise<MarketHistoryResult[]> {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  const spec = mapIntervalToYahoo(interval);
  const cacheBucket = spec.isIntraday ? interval : interval === "1mo" ? "1mo" : "1d";
  const nowMs = options.nowMs ?? Date.now();

  // Chunked D1 read across the whole universe (<= 50 keys per SQL IN clause, strictly <100 D1 param limit).
  const keyPairs = unique
    .map((id) => ({ raw: id, entry: resolveMarketSymbol(id) }))
    .filter((p): p is { raw: string; entry: MarketSymbolEntry } => p.entry !== null);
  const cachedMap = await readCacheBatch<MarketHistoryResult>(
    keyPairs.map((p) => `ohlcv:v2:${p.entry.id}:${cacheBucket}`),
  );

  // Respect Cloudflare Workers subrequest budget: large (>30) market scans ALWAYS read strictly from D1 cache (daily & intraday).
  const isWorkersRuntime =
    typeof (globalThis as { WebSocketPair?: unknown }).WebSocketPair !== "undefined";
  const forceCacheOnly =
    options.cacheOnly === true ||
    (isWorkersRuntime && !options.fetchImpl && unique.length > 30);

  if (forceCacheOnly) {
    const out: MarketHistoryResult[] = [];
    for (const { entry } of keyPairs) {
      const key = `ohlcv:v2:${entry.id}:${cacheBucket}`;
      const hit = cachedMap.get(key);
      if (hit && hit.value.bars.length > 0) {
        out.push({
          ...hit.value,
          entry,
          interval,
          cached: true,
          stale: nowMs - hit.updatedAt >= spec.ttlMs,
        });
      }
    }
    return out;
  }

  const maxUpstream =
    options.maxUpstreamFetches ??
    (isWorkersRuntime && !options.fetchImpl ? Math.min(20, unique.length) : unique.length);
  let upstreamBudgetUsed = 0;

  const results = await mapWithConcurrency(
    keyPairs,
    options.concurrency ?? 8,
    async ({ raw, entry }) => {
      const key = `ohlcv:v2:${entry.id}:${cacheBucket}`;
      const hit = cachedMap.get(key);
      if (hit && nowMs - hit.updatedAt < spec.ttlMs && hit.value.bars.length > 0) {
        return { ...hit.value, entry, interval, cached: true, stale: false };
      }
      if (upstreamBudgetUsed >= maxUpstream) {
        if (hit && hit.value.bars.length > 0) {
          return { ...hit.value, entry, interval, cached: true, stale: true };
        }
        return null;
      }
      upstreamBudgetUsed++;
      return getHistoricalOHLCV(raw, interval, options);
    },
  );
  return results.filter((r): r is MarketHistoryResult => r !== null && r.bars.length > 0);
}

export interface Nifty500CacheStatus {
  expected: number;
  cachedTotal: number;
  cachedFresh: number;
  cachedStale: number;
  missingCount: number;
  pct: number;
  latestUpdatedAt: string | null;
  updatedById: Map<string, number>;
}

/**
 * Inspects D1 `market_data_cache` coverage across all 500 canonical Nifty 500 daily OHLCV keys
 * without reading large payloads into memory.
 */
export async function getNifty500CacheStatus(nowMs = Date.now()): Promise<Nifty500CacheStatus> {
  const updatedById = new Map<string, number>();
  const expectedSet = new Set(NIFTY_500_IDS);
  try {
    if (await ensureD1CacheTable()) {
      const { results } = await database()
        .prepare(
          `SELECT symbol, updated_at FROM market_data_cache
           WHERE kind = 'ohlcv' AND cache_key LIKE 'ohlcv:v2:NSE:%:1d'`,
        )
        .all<{ symbol: string; updated_at: number }>();
      for (const row of results ?? []) {
        if (expectedSet.has(row.symbol) && typeof row.updated_at === "number") {
          updatedById.set(row.symbol, row.updated_at);
        }
      }
    }
  } catch {
    // Fallback to L1 inspection in unit/mock environments without D1
    for (const id of NIFTY_500_IDS) {
      const hit = L1_CACHE.get(`ohlcv:v2:${id}:1d`);
      if (hit) updatedById.set(id, hit.updatedAt);
    }
  }
  let cachedFresh = 0;
  let cachedStale = 0;
  let maxUpdated = 0;
  for (const [, ts] of updatedById) {
    if (ts > maxUpdated) maxUpdated = ts;
    if (nowMs - ts < DAILY_OHLCV_TTL_MS) cachedFresh++;
    else cachedStale++;
  }
  const expected = NIFTY_500_IDS.length;
  const cachedTotal = updatedById.size;
  const missingCount = Math.max(0, expected - cachedTotal);
  return {
    expected,
    cachedTotal,
    cachedFresh,
    cachedStale,
    missingCount,
    pct: expected > 0 ? Math.round((cachedTotal / expected) * 100) : 0,
    latestUpdatedAt: maxUpdated > 0 ? new Date(maxUpdated).toISOString() : null,
    updatedById,
  };
}

export interface Nifty500WarmBatchResult {
  totalUniverse: number;
  attempted: number;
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
  durationMs: number;
}

const WARM_CURSOR_KEY = "meta:nifty500_warm_cursor:1d";

/**
 * Worker-safe bounded Nifty 500 daily OHLCV pre-warmer.
 * - Missing-first + oldest-stale-first + persistent cursor rotation across all 500 stocks.
 * - Strictly caps batchSize <= 40 and total outbound fetch calls <= 44 to NEVER hit Cloudflare's
 *   50-subrequest limit.
 */
export async function warmNifty500DailyBatch(options: {
  batchSize?: number;
  cursor?: number;
  concurrency?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  maxFetchCalls?: number;
} = {}): Promise<Nifty500WarmBatchResult> {
  const startedAt = Date.now();
  const nowMs = options.nowMs ?? startedAt;
  const batchSize = Math.max(1, Math.min(40, Math.round(options.batchSize ?? 36)));
  const maxFetchCalls = Math.max(1, Math.min(44, Math.round(options.maxFetchCalls ?? 42)));
  const statusBefore = await getNifty500CacheStatus(nowMs);

  const cursorRec = await readCache<{ cursor: number }>(WARM_CURSOR_KEY);
  const storedCursor =
    typeof cursorRec?.value?.cursor === "number" && Number.isFinite(cursorRec.value.cursor)
      ? ((Math.floor(cursorRec.value.cursor) % NIFTY_500_IDS.length) + NIFTY_500_IDS.length) %
        NIFTY_500_IDS.length
      : 0;
  const cursorBefore =
    typeof options.cursor === "number" && Number.isFinite(options.cursor)
      ? ((Math.floor(options.cursor) % NIFTY_500_IDS.length) + NIFTY_500_IDS.length) %
        NIFTY_500_IDS.length
      : storedCursor;

  // Build priority candidate list:
  // 1. Missing symbols starting from cursorBefore (wrapping around all 500)
  // 2. Expired/stale symbols ordered oldest-first
  // 3. Rotating cursor slice so all 500 refresh continuously
  const rotatedIds = [
    ...NIFTY_500_IDS.slice(cursorBefore),
    ...NIFTY_500_IDS.slice(0, cursorBefore),
  ];
  const missingIds = rotatedIds.filter((id) => !statusBefore.updatedById.has(id));
  const staleIds = rotatedIds
    .filter((id) => {
      const ts = statusBefore.updatedById.get(id);
      return ts !== undefined && nowMs - ts >= DAILY_OHLCV_TTL_MS;
    })
    .sort((a, b) => (statusBefore.updatedById.get(a) ?? 0) - (statusBefore.updatedById.get(b) ?? 0));

  const picked: string[] = [];
  const pickedSet = new Set<string>();
  for (const list of [missingIds, staleIds, rotatedIds]) {
    for (const id of list) {
      if (picked.length >= batchSize) break;
      if (!pickedSet.has(id)) {
        pickedSet.add(id);
        picked.push(id);
      }
    }
    if (picked.length >= batchSize) break;
  }

  let fetchCallsUsed = 0;
  const baseFetch = options.fetchImpl ?? globalThis.fetch;
  const guardedFetch: typeof fetch = async (input, init) => {
    if (fetchCallsUsed >= maxFetchCalls) {
      return new Response(null, { status: 429 });
    }
    fetchCallsUsed++;
    return baseFetch(input, init);
  };

  let warmed = 0;
  const failedSymbols: string[] = [];
  const warmedPayloads = new Map<string, OHLCVBar[]>();
  const perTimeout = Math.max(1_800, Math.min(5_500, options.timeoutMs ?? 4_000));

  await mapWithConcurrency(picked, Math.min(8, options.concurrency ?? 6), async (id) => {
    if (fetchCallsUsed >= maxFetchCalls) {
      failedSymbols.push(id);
      return;
    }
    const entry = resolveMarketSymbol(id);
    if (!entry) {
      failedSymbols.push(id);
      return;
    }
    // Try primary Yahoo host first; only fall back to host 2 if we still have fetch budget headroom
    const encoded = encodeURIComponent(entry.yahooSymbol);
    const path = `/v8/finance/chart/${encoded}?interval=1d&range=1y&includePrePost=false`;
    let upstream: NonNullable<NonNullable<YahooChartPayload["chart"]>["result"]>[number] | null = null;
    const hostsToTry = fetchCallsUsed + 2 <= maxFetchCalls ? YAHOO_HOSTS : [YAHOO_HOSTS[0]];
    for (const host of hostsToTry) {
      if (fetchCallsUsed >= maxFetchCalls) break;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), perTimeout);
      try {
        const res = await guardedFetch(host + path, {
          method: "GET",
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; StrategicSouls/3.0)",
            Accept: "application/json",
          },
          signal: controller.signal,
        });
        if (!res.ok) {
          await res.body?.cancel?.().catch(() => {});
          continue;
        }
        const json = (await res.json()) as YahooChartPayload;
        const result = json?.chart?.result?.[0];
        if (result && result.meta) {
          upstream = result;
          break;
        }
      } catch {
        // Try next host if budget permits
      } finally {
        clearTimeout(timer);
      }
    }
    if (!upstream) {
      failedSymbols.push(id);
      return;
    }
    const bars = parseYahooBars(upstream, entry, false);
    if (bars.length === 0) {
      failedSymbols.push(id);
      return;
    }
    const quote = buildQuoteFromYahooResult(entry, upstream, bars, nowMs, bars);
    const payload: MarketHistoryResult = {
      entry,
      interval: "1d",
      bars,
      quote,
      retrievedAtUTC: new Date(nowMs).toISOString(),
      cached: false,
      stale: false,
      source: "Yahoo Finance",
    };
    await writeCache(`ohlcv:v2:${entry.id}:1d`, "ohlcv", entry.id, payload, nowMs, { skipL1: true });
    warmedPayloads.set(entry.id, bars);
    warmed++;
  });

  if (warmedPayloads.size > 0) {
    await mergeSymbolsIntoNifty500Packs(warmedPayloads, nowMs).catch(() => {});
  }

  const nextCursor = (cursorBefore + picked.length) % NIFTY_500_IDS.length;
  // Store meta:* entries under allowed D1 CHECK kind='ohlcv' (key prefix 'meta:' stays disjoint from 'ohlcv:v2:...').
  await writeCache(WARM_CURSOR_KEY, "ohlcv", "NIFTY500_CURSOR", { cursor: nextCursor }, nowMs, { skipL1: true });
  const statusAfter = await getNifty500CacheStatus(nowMs);

  return {
    totalUniverse: NIFTY_500_IDS.length,
    attempted: picked.length,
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
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}

export async function readMetaCache<T>(key: string): Promise<{ value: T; updatedAt: number } | null> {
  return readCache<T>(key);
}

export async function writeMetaCache<T>(key: string, symbol: string, value: T, updatedAt = Date.now()): Promise<void> {
  // Persisted under allowed D1 CHECK kind='ohlcv'; callers use 'meta:*' cache_key prefix so OHLCV queries stay disjoint.
  await writeCache(key, "ohlcv", symbol, value, updatedAt);
}

// ---------------------------------------------------------------------------
// Compact Packed Columnar Nifty 500 Daily OHLCV Shards (Worker 1102 Prevention)
// - short tier: 5 shards x 100 stocks x last 80 bars (~380 KB/shard) for rules <=60 bars
// - full tier:  10 shards x 50 stocks x ~255 bars (~660 KB/shard) for rules >60 bars (SMA 200 / 52W)
// Stored under allowed D1 CHECK kind='ohlcv' with disjoint 'meta:nifty500_pack_*' keys; never cached in L1.
// ---------------------------------------------------------------------------

export const NIFTY500_SHORT_SHARDS = 5;
export const NIFTY500_SHORT_SHARD_SIZE = 100;
export const NIFTY500_SHORT_BARS = 80;
export const NIFTY500_FULL_SHARDS = 10;
export const NIFTY500_FULL_SHARD_SIZE = 50;

export type PackedBarTuple = [
  date: string,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number | null,
];

export type PackedNifty500Tier = "short" | "full";

export type PackedNifty500Shard = {
  v: 1;
  tier: PackedNifty500Tier;
  shard: number;
  updatedAt: number;
  stocks: Record<string, PackedBarTuple[]>;
};

export function nifty500PackKey(tier: PackedNifty500Tier, shard: number): string {
  return `meta:nifty500_pack_${tier}:${shard}`;
}

export function packBarsToTuples(
  bars: readonly OHLCVBar[],
  maxBars?: number,
): PackedBarTuple[] {
  const slice = typeof maxBars === "number" && bars.length > maxBars ? bars.slice(-maxBars) : bars;
  return slice.map((b) => [
    b.date,
    roundPrice(b.open),
    roundPrice(b.high),
    roundPrice(b.low),
    roundPrice(b.close),
    b.volume !== null && Number.isFinite(b.volume) ? Math.round(b.volume) : null,
  ]);
}

export async function readNifty500PackShard(
  tier: PackedNifty500Tier,
  shard: number,
): Promise<PackedNifty500Shard | null> {
  try {
    if (!(await ensureD1CacheTable())) return null;
    const key = nifty500PackKey(tier, shard);
    const row = await database()
      .prepare("SELECT payload, updated_at FROM market_data_cache WHERE cache_key = ?")
      .bind(key)
      .first<{ payload: string; updated_at: number }>();
    if (!row) return null;
    const parsed = JSON.parse(row.payload) as PackedNifty500Shard;
    if (!parsed || typeof parsed.stocks !== "object") return null;
    return { ...parsed, updatedAt: parsed.updatedAt || row.updated_at };
  } catch {
    return null;
  }
}

export async function writeNifty500PackShard(
  shardData: PackedNifty500Shard,
): Promise<number> {
  const key = nifty500PackKey(shardData.tier, shardData.shard);
  const serialized = JSON.stringify(shardData);
  const bytes = new TextEncoder().encode(serialized).byteLength;
  try {
    if (!(await ensureD1CacheTable())) return bytes;
    await database()
      .prepare(
        `INSERT OR REPLACE INTO market_data_cache (cache_key, kind, symbol, payload, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(
        key,
        "ohlcv",
        `NIFTY500_PACK_${shardData.tier.toUpperCase()}_${shardData.shard}`,
        serialized,
        shardData.updatedAt,
      )
      .run();
  } catch {
    // D1 optional in unit environments
  }
  return bytes;
}

const NIFTY500_INDEX_BY_ID = new Map<string, number>(
  NIFTY_500_IDS.map((id, idx) => [id, idx]),
);

async function mergeSymbolsIntoNifty500Packs(
  barsById: Map<string, OHLCVBar[]>,
  nowMs: number,
): Promise<void> {
  const shortGroups = new Map<number, Map<string, PackedBarTuple[]>>();
  const fullGroups = new Map<number, Map<string, PackedBarTuple[]>>();

  for (const [id, bars] of barsById.entries()) {
    const idx = NIFTY500_INDEX_BY_ID.get(id);
    if (idx === undefined || bars.length === 0) continue;
    const sIdx = Math.floor(idx / NIFTY500_SHORT_SHARD_SIZE);
    const fIdx = Math.floor(idx / NIFTY500_FULL_SHARD_SIZE);
    let sMap = shortGroups.get(sIdx);
    if (!sMap) {
      sMap = new Map();
      shortGroups.set(sIdx, sMap);
    }
    sMap.set(id, packBarsToTuples(bars, NIFTY500_SHORT_BARS));

    let fMap = fullGroups.get(fIdx);
    if (!fMap) {
      fMap = new Map();
      fullGroups.set(fIdx, fMap);
    }
    fMap.set(id, packBarsToTuples(bars));
  }

  for (const [shard, updates] of shortGroups.entries()) {
    const existing = await readNifty500PackShard("short", shard);
    const stocks: Record<string, PackedBarTuple[]> = existing ? { ...existing.stocks } : {};
    for (const [id, tuples] of updates.entries()) stocks[id] = tuples;
    await writeNifty500PackShard({ v: 1, tier: "short", shard, updatedAt: nowMs, stocks });
  }

  for (const [shard, updates] of fullGroups.entries()) {
    const existing = await readNifty500PackShard("full", shard);
    const stocks: Record<string, PackedBarTuple[]> = existing ? { ...existing.stocks } : {};
    for (const [id, tuples] of updates.entries()) stocks[id] = tuples;
    await writeNifty500PackShard({ v: 1, tier: "full", shard, updatedAt: nowMs, stocks });
  }
}

export async function rebuildNifty500PackShard(
  tier: PackedNifty500Tier,
  shard: number,
  nowMs = Date.now(),
): Promise<{ tier: PackedNifty500Tier; shard: number; stockCount: number; bytes: number }> {
  const maxShards = tier === "short" ? NIFTY500_SHORT_SHARDS : NIFTY500_FULL_SHARDS;
  const shardSize = tier === "short" ? NIFTY500_SHORT_SHARD_SIZE : NIFTY500_FULL_SHARD_SIZE;
  const clampedShard = Math.max(0, Math.min(maxShards - 1, Math.floor(shard)));
  const ids = NIFTY_500_IDS.slice(clampedShard * shardSize, (clampedShard + 1) * shardSize);
  const stocks: Record<string, PackedBarTuple[]> = {};

  // Read in <=25-key chunks with skipL1=true so rebuilding 100 stocks stays well under Worker RAM/CPU limits.
  const subChunkSize = 25;
  for (let i = 0; i < ids.length; i += subChunkSize) {
    const slice = ids.slice(i, i + subChunkSize);
    const keys = slice.map((id) => `ohlcv:v2:${id}:1d`);
    const rows = await readCacheBatch<MarketHistoryResult>(keys, { skipL1: true });
    for (const id of slice) {
      const hit = rows.get(`ohlcv:v2:${id}:1d`);
      if (hit && hit.value.bars.length > 0) {
        stocks[id] = packBarsToTuples(
          hit.value.bars,
          tier === "short" ? NIFTY500_SHORT_BARS : undefined,
        );
      }
    }
  }

  const bytes = await writeNifty500PackShard({
    v: 1,
    tier,
    shard: clampedShard,
    updatedAt: nowMs,
    stocks,
  });
  return { tier, shard: clampedShard, stockCount: Object.keys(stocks).length, bytes };
}

export const clearMarketDataMemoryCacheForTests = clearMarketDataCache;
