import { env } from "cloudflare:workers";
import { database, rate } from "../../../database/queries/repository";
import { HttpError } from "../../middleware/security";
import {
  aggregateReferences,
  calendarPeriodKey,
} from "../../engines/chart-analytics";
import type { ScanDataset, ScanObservation } from "../../engines/scan";
import type { ScanSourceExclusion, ScanUniversePreset } from "../research/research";
import type { DataPoint } from "./market-data";
import { loadOfficialReferences } from "./official-references";
import {
  canAccessExchangeMarketData,
  clearMarketDataCache,
  getHistoricalOHLCV,
  getIndianApiUsageState,
  getMarketQuote,
  getMarketQuotes,
  getNifty500CacheStatus,
  getStarterScanOHLCV,
  INDIANAPI_DOCS_URL,
  MARKET_REGISTRY,
  resolveMarketSymbol,
  STARTER_SCAN_UNIVERSE,
} from "../../../src/lib/marketData";
import { resolveIndianApiConfig } from "./providers";
import { DEFAULT_EIGHT_CARD_IDS } from "./nine-card-types";
import { isIntradayInterval } from "./timeframes";
import type {
  AssetResearch,
  ChartLayout,
  Drawing,
  Interval,
  Market,
  ProviderConfig,
} from "./data-types";

function toMarketCode(exchange: string): Market {
  return exchange === "NSE" || exchange === "BSE" || exchange === "MCX" ? exchange : "GLOBAL";
}

export const PRIVATE_EXCHANGE_FEED_LABEL = "IndianAPI";
export const SHARED_EXCHANGE_FEED_LABEL = "IndianAPI";

const environment = () => env as unknown as Record<string, unknown>;

export function clearBrokerCandleCache(): void {
  clearMarketDataCache();
}

export function isDataOwner(subject: string): boolean {
  const owner = environment().X2_OWNER_SUBJECT;
  return typeof owner === "string" && owner.length > 0 && owner === subject;
}

export function requireDataOwner(subject: string): void {
  if (!isDataOwner(subject)) throw new HttpError(404, "Settings not found.");
}

export async function providerConfigs(): Promise<ProviderConfig[]> {
  return [];
}

export async function exchangeScanAvailable(subject?: string): Promise<boolean> {
  const access = canAccessExchangeMarketData(Boolean(subject && subject !== "guest"), environment());
  if (!access.allowed) return false;
  const cfg = resolveIndianApiConfig(environment());
  const cache = await getNifty500CacheStatus();
  return cache.cachedTotal > 0 || cfg.configured;
}

export async function canScanExchange(subject?: string, interval: Interval = "1d"): Promise<boolean> {
  if (isIntradayInterval(interval)) return false;
  return exchangeScanAvailable(subject);
}

export async function scanScopeInstruments(preset: ScanUniversePreset, _interval: Interval) {
  void _interval;
  if (preset === "ECB_DAILY") {
    return ["ECB:USDINR", "ECB:EURINR", "ECB:EURUSD"];
  }
  return [...STARTER_SCAN_UNIVERSE];
}

export async function instrumentRegistry(_subject?: string) {
  void _subject;
  return MARKET_REGISTRY.map((entry) => ({
    id: entry.id,
    label: entry.label,
    name: entry.name,
    market: entry.exchange,
    exchange: entry.exchange,
    assetClass: entry.assetClass as string,
    segment: entry.assetClass as string,
    currency: entry.currency,
    sector: entry.sector,
    aliases: [...entry.aliases],
    sourceUrl: entry.sourceUrl,
    mappingStatus: "VERIFIED_REGISTRY",
    availabilityState: entry.supportedByIndianApi || entry.id.startsWith("ECB:")
      ? ("DATA_CONNECTED" as const)
      : ("UNSUPPORTED" as const),
  }));
}

function emptyAsset(id: string, interval: Interval, limitation?: string): AssetResearch {
  const entry = resolveMarketSymbol(id);
  return {
    schemaVersion: "x2-data-1",
    id: entry?.id ?? id,
    name: entry?.name ?? id,
    instrument: entry
      ? {
          id: entry.id,
          name: entry.name,
          symbol: entry.symbol,
          providerSymbol: entry.providerSymbol,
          market: toMarketCode(entry.exchange),
          mic: entry.mic,
          type: entry.assetClass,
          currency: entry.currency,
          unit: entry.unit,
          timezone: entry.timezone,
        }
      : null,
    provider: "IndianAPI",
    sourceUrl: entry?.sourceUrl ?? INDIANAPI_DOCS_URL,
    state: "UNAVAILABLE",
    asOf: new Date().toISOString(),
    retrievedAt: null,
    unit: entry?.unit ?? "Unavailable",
    currency: entry?.currency ?? "",
    interval,
    pointInTime: false,
    references: [],
    candles: [],
    fundamentals: [],
    statements: [],
    events: [],
    options: [],
    capabilities: {
      chart: false,
      candles: false,
      volume: false,
      fundamentals: false,
      events: false,
      options: false,
      analysis: false,
      derivedDisplay: false,
      storage: false,
    },
    limitations: [
      limitation ??
        entry?.unsupportedReason ??
        "IndianAPI daily history is unavailable for this instrument.",
    ],
  };
}

export async function assetResearch(
  id: string,
  subject: string,
  interval: Interval = "1d",
  _includeDetails = true,
  fromDate?: string,
  options: { cacheOnly?: boolean; skipQuote?: boolean; preferPrimaryCache?: boolean } = {},
): Promise<AssetResearch> {
  void _includeDetails;
  if (id.startsWith("ECB:") || id.startsWith("UST:") || id.startsWith("TREASURY:")) {
    const m = await loadOfficialReferences();
    const q = [...m.quotes, ...m.yields].find((p) => p.id === id);
    const h = m.fxHistory.find((p) => p.id === id);
    if (!q) return emptyAsset(id, interval, "Official reference series unavailable.");
    const refInterval = interval === "1wk" || interval === "1mo" ? interval : "1d";
    return {
      schemaVersion: "x2-data-1",
      id,
      name: q.label,
      instrument: null,
      provider: q.provider,
      sourceUrl: q.sourceUrl,
      state: q.state,
      asOf: m.asOf,
      retrievedAt: q.retrievedAt,
      unit: q.unit,
      currency: q.currency,
      interval,
      pointInTime: false,
      references: h
        ? aggregateReferences(h.points, refInterval)
        : q.value === null
          ? []
          : [{ date: q.sourceDate!, close: q.value, knownAt: q.retrievedAt! }],
      candles: [],
      fundamentals: [],
      statements: [],
      events: [],
      options: [],
      capabilities: {
        chart: !!h,
        candles: false,
        volume: false,
        fundamentals: false,
        events: false,
        options: false,
        analysis: !!h && h.canAnalyze,
        derivedDisplay: !!h && h.canAnalyze,
        storage: false,
      },
      limitations: ["Daily official reference rate."],
    };
  }

  const access = canAccessExchangeMarketData(Boolean(subject && subject !== "guest"), environment());
  if (!access.allowed) {
    return emptyAsset(id, interval, access.reason ?? "Sign in required for IndianAPI exchange data.");
  }

  const resolved = resolveMarketSymbol(id);
  if (!resolved) return emptyAsset(id, interval, "Instrument symbol not found in market registry.");
  if (!resolved.supportedByIndianApi) {
    return emptyAsset(resolved.id, interval, resolved.unsupportedReason);
  }
  if (isIntradayInterval(interval)) {
    return emptyAsset(
      resolved.id,
      interval,
      "Daily (1D) on current plan — intraday intervals (30m, 1H, 3H, 6H) are not provided by IndianAPI.",
    );
  }

  // MCX commodities have live/latest contract quotes via /commodities but no daily OHLCV history endpoint on free plan
  if (resolved.exchange === "MCX" && resolved.assetClass === "FUTURE") {
    const quote = await getMarketQuote(resolved.id, { cacheOnly: options.cacheOnly }).catch(() => null);
    if (!quote) {
      return emptyAsset(
        resolved.id,
        interval,
        "MCX contract quote unavailable from IndianAPI /commodities.",
      );
    }
    return {
      schemaVersion: "x2-data-1",
      id: resolved.id,
      name: quote.name,
      instrument: {
        id: resolved.id,
        name: quote.name,
        symbol: resolved.symbol,
        providerSymbol: quote.providerSymbol,
        market: "MCX",
        mic: resolved.mic,
        type: "FUTURE",
        currency: "INR",
        unit: resolved.unit,
        timezone: "Asia/Kolkata",
        ...(quote.expiry ? { expiry: quote.expiry } : {}),
      },
      provider: "IndianAPI",
      sourceUrl: INDIANAPI_DOCS_URL,
      state: quote.stale ? "STALE" : quote.isLive ? "LIVE" : "PUBLISHED_EOD",
      asOf: quote.marketTimeUTC,
      retrievedAt: quote.retrievedAtUTC,
      unit: resolved.unit,
      currency: "INR",
      interval: "1d",
      pointInTime: false,
      references: [
        {
          date: quote.marketTimeUTC.slice(0, 10),
          close: quote.price,
          volume: quote.volume,
          knownAt: quote.retrievedAtUTC,
        },
      ],
      candles: [],
      fundamentals: [],
      statements: [],
      events: [],
      options: [],
      capabilities: {
        chart: false,
        candles: false,
        volume: quote.volume !== null,
        fundamentals: false,
        events: false,
        options: false,
        analysis: false,
        derivedDisplay: true,
        storage: true,
      },
      limitations: [
        "IndianAPI /commodities provides current MCX futures contract snapshot (INR); multi-day commodity history is not provided on this plan.",
      ],
    };
  }

  const [history, quote] = await Promise.all([
    getHistoricalOHLCV(resolved.id, interval, {
      fromDate,
      cacheOnly: options.cacheOnly,
      preferPrimaryCache: options.preferPrimaryCache,
    }).catch(() => null),
    options.skipQuote ? Promise.resolve(null) : getMarketQuote(resolved.id, { cacheOnly: options.cacheOnly }).catch(() => null),
  ]);
  if (!history || history.bars.length === 0) {
    const usage = await getIndianApiUsageState().catch(() => null);
    const reason = usage?.circuitOpen
      ? `IndianAPI temporarily rate-limited/circuit-open (${usage.lastError ?? "retry later"}).`
      : "IndianAPI daily close history is unavailable for this symbol.";
    return emptyAsset(resolved.id, interval, reason);
  }

  const rawRefs = history.bars.map((bar) => ({
    date: bar.date,
    close: bar.close,
    volume: bar.volume,
    knownAt: history.retrievedAtUTC,
  }));
  const references =
    interval === "1wk" || interval === "1mo"
      ? aggregateReferences(rawRefs, interval)
      : rawRefs;

  return {
    schemaVersion: "x2-data-1",
    id: resolved.id,
    name: resolved.name,
    instrument: {
      id: resolved.id,
      name: resolved.name,
      symbol: resolved.symbol,
      providerSymbol: resolved.providerSymbol,
      market: toMarketCode(resolved.exchange),
      mic: resolved.mic,
      type: resolved.assetClass,
      currency: resolved.currency,
      unit: resolved.unit,
      timezone: resolved.timezone,
    },
    provider: "IndianAPI",
    sourceUrl: INDIANAPI_DOCS_URL,
    state: history.stale ? "STALE" : quote?.isLive ? "LIVE" : "PUBLISHED_EOD",
    asOf: quote?.marketTimeUTC ?? history.retrievedAtUTC,
    retrievedAt: history.retrievedAtUTC,
    unit: resolved.unit,
    currency: resolved.currency,
    interval,
    pointInTime: false,
    references,
    // Strictly empty when IndianAPI supplies Close + Volume without O/H/L (zero fabricated candles)
    candles: [],
    fundamentals: [],
    statements: [],
    events: [],
    options: [],
    coverage: {
      firstDate: references[0].date.slice(0, 10),
      lastDate: references[references.length - 1].date.slice(0, 10),
      bars: references.length,
    },
    capabilities: {
      chart: references.length > 0,
      candles: false,
      volume: history.hasVolume,
      fundamentals: false,
      events: false,
      options: false,
      analysis: references.length > 0,
      derivedDisplay: references.length > 0,
      storage: true,
    },
    limitations: [
      history.hasVolume
        ? "Daily Close + Volume via IndianAPI (OHLC candlesticks and intraday bars are not provided on the active plan)."
        : "Daily Close only via IndianAPI (OHLC candlesticks, volume, and intraday bars are not provided for this symbol).",
    ],
  };
}

export async function currentDisplayRights(
  _instrumentId: string,
  provider: string,
  _configuration?: Map<string, Promise<ProviderConfig[]>>,
  _version?: number,
) {
  void _instrumentId;
  void _configuration;
  void _version;
  const upper = String(provider ?? "").trim().toUpperCase();
  if (
    upper === "ECB" ||
    upper === "CUSTOM_CSV" ||
    upper === "INDIANAPI" ||
    upper === "INDIANAPI_DAILY" ||
    upper.startsWith("INDIANAPI")
  ) {
    return {
      displayAllowed: true,
      derivedDisplayAllowed: true,
      rightsExpiresAt: null,
    };
  }
  return {
    displayAllowed: false,
    derivedDisplayAllowed: false,
    rightsExpiresAt: null,
  };
}

export type ResearchUniverseDiagnostics = {
  traceId: string | null;
  preset: ScanUniversePreset | null;
  interval: Interval;
  catalogCount: number;
  authorizedCount: number;
  historyFetchedCount: number;
  excludedCount: number;
  failureCategory:
    | "OK"
    | "SHARED_MARKET_DATA_UNCONFIGURED"
    | "INTRADAY_UNSUPPORTED_FOR_SOURCE"
    | "UPSTREAM_UNAVAILABLE"
    | "NO_ELIGIBLE_HISTORY";
};

export type ResearchUniverse = {
  datasets: ScanDataset[];
  excluded: ScanSourceExclusion[];
  discoveredCount?: number;
  authorizedCount?: number;
  source: string;
  pointInTime: boolean;
  adjusted: boolean;
  rights: { analysis: boolean; storage: boolean };
  asOf: string;
  diagnostics?: ResearchUniverseDiagnostics;
  lineage: {
    instrumentId: string;
    provider: string;
    eventAt: string | null;
    retrievedAt: string;
    adjustment: string;
    displayAllowed: boolean;
    derivedDisplayAllowed: boolean;
    rightsExpiresAt: string | null;
    configVersion?: number;
    attribution?: { label: string; url: string };
    interval?: Interval;
    periodPolicy?: string;
  }[];
};

function selectUniverseIds(options: {
  instrumentIds?: string[];
  universePreset?: ScanUniversePreset;
  limit?: number;
}): string[] {
  const maxLimit = Math.max(1, Math.min(500, options.limit ?? 500));
  if (options.instrumentIds && options.instrumentIds.length > 0) {
    return options.instrumentIds.slice(0, maxLimit);
  }
  return STARTER_SCAN_UNIVERSE.slice(0, maxLimit);
}

export async function researchUniverse(
  subject: string,
  options: {
    provider?: string;
    instrumentIds?: string[];
    interval?: Interval;
    limit?: number;
    minimumBars?: number;
    formulaDependencies?: readonly string[];
    universePreset?: ScanUniversePreset;
    traceId?: string;
    eventCutoff?: string;
    cacheOnly?: boolean;
  } = {},
): Promise<ResearchUniverse> {
  if (
    options.interval &&
    !["30m", "1h", "3h", "6h", "1d", "1wk", "1mo"].includes(options.interval)
  ) {
    throw new HttpError(400, "Use a supported scan interval.");
  }

  const interval = options.interval ?? "1d";
  const intraday = isIntradayInterval(interval);
  const nowIso = new Date().toISOString();
  const cutoffMs = options.eventCutoff ? Date.parse(options.eventCutoff) : Date.now();

  if (options.provider === "ECB") {
    const m = await loadOfficialReferences();
    const wanted = options.instrumentIds?.length
      ? options.instrumentIds
      : m.fxHistory.map((h) => h.id);
    const datasets: ScanDataset[] = [];
    const excluded: ScanSourceExclusion[] = [];
    const lineage: ResearchUniverse["lineage"] = [];

    for (const id of wanted) {
      const h = m.fxHistory.find((entry) => entry.id === id);
      if (!h || h.points.length === 0) {
        excluded.push({ id, reason: "ECB history unavailable." });
        continue;
      }
      const rawPts =
        interval === "1wk" || interval === "1mo"
          ? aggregateReferences(h.points, interval)
          : h.points;
      const pts =
        interval === "1wk" || interval === "1mo"
          ? (() => {
              const currentPeriod = calendarPeriodKey(nowIso.slice(0, 10), interval);
              const firstDate = h.points[0]?.date ?? "";
              const firstPeriod = firstDate ? calendarPeriodKey(firstDate, interval) : "";
              const firstIsComplete =
                interval === "1mo"
                  ? firstDate.endsWith("-01")
                  : firstDate === firstPeriod;
              return rawPts.filter((p) => {
                const key = calendarPeriodKey(p.date, interval);
                if (key >= currentPeriod) return false;
                if (!firstIsComplete && key === firstPeriod) return false;
                return true;
              });
            })()
          : rawPts;
      const observations: ScanObservation[] = pts
        .filter((p) => !options.eventCutoff || Date.parse(`${p.date}T00:00:00Z`) <= cutoffMs)
        .map((p) => ({
          eventAt: `${p.date}T00:00:00.000Z`,
          knownAt: p.knownAt,
          close: p.close,
        }));
      if (!observations.length) {
        excluded.push({ id, reason: "No eligible ECB observations before cutoff." });
        continue;
      }
      datasets.push({
        instrumentId: id,
        currency: "INR",
        source: "ECB daily reference",
        frequency: "DAILY_REFERENCE",
        permitted: true,
        observations,
        maxAgeMs: 14 * 86_400_000,
      });
      lineage.push({
        instrumentId: id,
        provider: "ECB",
        eventAt: observations.at(-1)!.eventAt,
        retrievedAt: m.asOf,
        adjustment: "RAW",
        displayAllowed: true,
        derivedDisplayAllowed: true,
        rightsExpiresAt: null,
        interval,
        periodPolicy: "LAST_REFERENCE_IN_COMPLETED_CALENDAR_PERIOD",
      });
    }

    return {
      datasets,
      excluded,
      discoveredCount: wanted.length,
      authorizedCount: datasets.length,
      source: "ECB Daily References",
      pointInTime: false,
      adjusted: false,
      rights: { analysis: datasets.length > 0, storage: datasets.length > 0 },
      asOf: m.asOf,
      lineage,
      diagnostics: {
        traceId: options.traceId ?? null,
        preset: options.universePreset ?? "ECB_DAILY",
        interval,
        catalogCount: wanted.length,
        authorizedCount: wanted.length,
        historyFetchedCount: datasets.length,
        excludedCount: excluded.length,
        failureCategory: datasets.length > 0 ? "OK" : "NO_ELIGIBLE_HISTORY",
      },
    };
  }

  const targetIds = selectUniverseIds(options);
  const access = canAccessExchangeMarketData(Boolean(subject && subject !== "guest"), environment());
  if (!access.allowed) {
    return {
      datasets: [],
      excluded: targetIds.map((id) => ({
        id,
        kind: "unavailable",
        reason: access.reason ?? "Sign in required for IndianAPI exchange scans.",
      })),
      discoveredCount: targetIds.length,
      authorizedCount: 0,
      source: "IndianAPI · Access Gated",
      pointInTime: false,
      adjusted: false,
      rights: { analysis: false, storage: false },
      asOf: nowIso,
      lineage: [],
      diagnostics: {
        traceId: options.traceId ?? null,
        preset: options.universePreset ?? "MARKET",
        interval,
        catalogCount: targetIds.length,
        authorizedCount: 0,
        historyFetchedCount: 0,
        excludedCount: targetIds.length,
        failureCategory: "SHARED_MARKET_DATA_UNCONFIGURED",
      },
    };
  }

  if (intraday) {
    return {
      datasets: [],
      excluded: targetIds.map((id) => ({
        id,
        kind: "unavailable",
        reason: "Daily (1D) on current plan — intraday bars are unavailable from IndianAPI.",
      })),
      discoveredCount: targetIds.length,
      authorizedCount: 0,
      source: "IndianAPI · Daily (1D) only",
      pointInTime: false,
      adjusted: false,
      rights: { analysis: false, storage: false },
      asOf: nowIso,
      lineage: [],
      diagnostics: {
        traceId: options.traceId ?? null,
        preset: options.universePreset ?? "MARKET",
        interval,
        catalogCount: targetIds.length,
        authorizedCount: 0,
        historyFetchedCount: 0,
        excludedCount: targetIds.length,
        failureCategory: "INTRADAY_UNSUPPORTED_FOR_SOURCE",
      },
    };
  }

  const histories = await getStarterScanOHLCV(targetIds, interval, {
    concurrency: 4,
    timeoutMs: 8_500,
    ...(options.cacheOnly ? { cacheOnly: true } : {}),
  });
  const historyMap = new Map(histories.map((h) => [h.entry.id, h]));

  const datasets: ScanDataset[] = [];
  const excluded: ScanSourceExclusion[] = [];
  const lineage: ResearchUniverse["lineage"] = [];

  for (const rawId of targetIds) {
    const resolved = resolveMarketSymbol(rawId);
    const id = resolved?.id ?? rawId;
    if (resolved && !resolved.supportedByIndianApi) {
      excluded.push({
        id,
        kind: "unavailable",
        reason: resolved.unsupportedReason ?? "Unsupported on current IndianAPI plan.",
      });
      continue;
    }
    const hist = historyMap.get(id);
    if (!hist || hist.bars.length === 0) {
      excluded.push({
        id,
        kind: "unavailable",
        reason: "Uncached on IndianAPI (awaiting quota-safe daily warm batch).",
      });
      continue;
    }

    const rawPoints = hist.bars.map((b) => ({
      date: b.date,
      close: b.close,
      volume: b.volume,
      knownAt: hist.retrievedAtUTC,
    }));
    const series =
      interval === "1wk" || interval === "1mo"
        ? aggregateReferences(rawPoints, interval).map((p) => ({
            date: p.date,
            close: p.close,
            volume: null as number | null,
            knownAt: p.knownAt,
          }))
        : rawPoints;

    const observations: ScanObservation[] = [];
    for (const bar of series) {
      const eventAt = bar.date.includes("T")
        ? bar.date
        : `${bar.date.slice(0, 10)}T10:00:00.000Z`;
      if (options.eventCutoff && Date.parse(eventAt) > cutoffMs) continue;
      // Strictly close + optional volume — NEVER fabricate open/high/low!
      observations.push({
        eventAt,
        knownAt: hist.retrievedAtUTC,
        close: bar.close,
        ...(bar.volume !== null ? { volume: bar.volume } : {}),
      });
    }

    if (observations.length === 0) {
      excluded.push({
        id,
        kind: "unavailable",
        reason: "No IndianAPI observations available within the requested lookback.",
      });
      continue;
    }

    datasets.push({
      instrumentId: id,
      currency: hist.entry.currency,
      source: "IndianAPI · NSE Daily Close & Volume",
      frequency: "DAILY_CLOSE",
      permitted: true,
      observations,
      maxAgeMs:
        interval === "1mo"
          ? 45 * 86_400_000
          : interval === "1wk"
            ? 21 * 86_400_000
            : 14 * 86_400_000,
    });
    lineage.push({
      instrumentId: id,
      provider: "IndianAPI",
      eventAt: observations.at(-1)!.eventAt,
      retrievedAt: hist.retrievedAtUTC,
      adjustment: "RAW",
      displayAllowed: true,
      derivedDisplayAllowed: true,
      rightsExpiresAt: null,
      attribution: { label: "IndianAPI", url: INDIANAPI_DOCS_URL },
      interval,
      periodPolicy: "DAILY_CLOSE_ONLY",
    });
  }

  let latestKnownMs = Date.now();
  for (const d of datasets) {
    for (const o of d.observations) {
      const k = Date.parse(o.knownAt);
      if (Number.isFinite(k) && k > latestKnownMs) latestKnownMs = k;
    }
  }
  const finalAsOf = new Date(latestKnownMs).toISOString();

  return {
    datasets,
    excluded,
    discoveredCount: targetIds.length,
    authorizedCount: datasets.length,
    source: `Nifty 500 (${datasets.length}/${targetIds.length} loaded · IndianAPI Daily Close)`,
    pointInTime: false,
    adjusted: false,
    rights: { analysis: datasets.length > 0, storage: datasets.length > 0 },
    asOf: finalAsOf,
    lineage,
    diagnostics: {
      traceId: options.traceId ?? null,
      preset: options.universePreset ?? "MARKET",
      interval,
      catalogCount: targetIds.length,
      authorizedCount: datasets.length,
      historyFetchedCount: datasets.length,
      excludedCount: excluded.length,
      failureCategory: datasets.length > 0 ? "OK" : "NO_ELIGIBLE_HISTORY",
    },
  };
}

export async function chartLayout(subject: string, id: string): Promise<ChartLayout> {
  const r = await database()
    .prepare(
      "SELECT version,payload,updated_at FROM x2_chart_layouts WHERE subject=? AND instrument_id=?",
    )
    .bind(subject, id)
    .first<{ version: number; payload: string; updated_at: string }>();
  return r
    ? {
        version: r.version,
        payload: JSON.parse(r.payload),
        updatedAt: r.updated_at,
      }
    : {
        version: 0,
        payload: { mode: "line", interval: "1d", indicators: [], drawings: [] },
        updatedAt: null,
      };
}

export type MarketQuote = Omit<
  DataPoint,
  "assetClass" | "provider" | "frequency"
> & {
  assetClass: "EQUITY" | "INDEX" | "FUTURE";
  provider: string;
  frequency: "DAILY_OHLC" | "DAILY_CLOSE";
};

export async function loadExtendedMarketData(subject: string, ids?: string[]) {
  if (
    ids &&
    (ids.length > 8 ||
      ids.some((id) => typeof id !== "string" || id.length > 80))
  ) {
    throw new HttpError(400, "Choose at most eight exact market instruments.");
  }
  const wanted = ids && ids.length > 0 ? ids : [...DEFAULT_EIGHT_CARD_IDS];
  const access = canAccessExchangeMarketData(Boolean(subject && subject !== "guest"), environment());
  const [reference, quoteMap] = await Promise.all([
    loadOfficialReferences(),
    access.allowed
      ? getMarketQuotes(wanted, { cacheOnly: true, concurrency: 4, timeoutMs: 4_500 }).catch(() => new Map())
      : Promise.resolve(new Map()),
  ]);

  const marketQuotes: MarketQuote[] = [];
  for (const id of wanted) {
    if (id.startsWith("ECB:") || id.startsWith("UST:")) continue;
    const q = quoteMap.get(id);
    if (!q) continue;
    marketQuotes.push({
      id: q.id,
      label: q.name,
      assetClass: q.assetClass === "FX" ? "INDEX" : q.assetClass,
      value: q.price,
      unit: q.unit,
      currency: q.currency,
      provider: q.source,
      sourceUrl: INDIANAPI_DOCS_URL,
      rightsUrl: "https://indianapi.in/legal/terms",
      eventAt: q.marketTimeUTC,
      sourceDate: q.marketTimeUTC.slice(0, 10),
      eventTimePrecision: "DATE",
      retrievedAt: q.retrievedAtUTC,
      state: q.stale ? "STALE" : "PUBLISHED_EOD",
      frequency: q.lineage.hasOhlc ? "DAILY_OHLC" : "DAILY_CLOSE",
      reason: q.stale ? "Last cached IndianAPI close." : "Latest IndianAPI observation.",
      derivation: q.contractLabel ?? null,
      change: q.changePct,
      changeUnit: "%",
      canAnalyze: q.assetClass === "EQUITY",
    });
  }

  return {
    ...reference,
    quotes: [...reference.quotes, ...marketQuotes],
    marketQuotes,
  };
}

function requestKey(v: unknown): string {
  if (typeof v !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(v)) {
    throw new HttpError(400, "Valid requestKey required.");
  }
  return v;
}

export function validateDrawing(v: unknown): Drawing {
  const d = v as Drawing;
  if (
    !d ||
    !["level", "trend", "ray", "fibonacci"].includes(d.type) ||
    typeof d.id !== "string" ||
    d.id.length > 80 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(d.date1) ||
    !Number.isFinite(d.value1)
  ) {
    throw new HttpError(400, "Use a price/date anchored drawing.");
  }
  if (
    d.type !== "level" &&
    (!d.date2 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(d.date2) ||
      !Number.isFinite(d.value2))
  ) {
    throw new HttpError(400, "Two anchors are required.");
  }
  return {
    id: d.id,
    type: d.type,
    date1: d.date1,
    value1: d.value1,
    ...(d.type === "level" ? {} : { date2: d.date2, value2: d.value2 }),
  };
}

export async function saveChartLayout(
  subject: string,
  input: Record<string, unknown>,
) {
  const id = String(input.id ?? ""),
    key = requestKey(input.requestKey),
    expected = Number(input.version),
    payload = input.payload as ChartLayout["payload"];
  if (
    !/^[A-Za-z0-9:^._-]{3,80}$/.test(id) ||
    !Number.isInteger(expected) ||
    expected < 0 ||
    !payload ||
    !["line", "candles", "ohlc"].includes(payload.mode) ||
    !["30m", "1h", "3h", "6h", "1d", "1wk", "1mo"].includes(payload.interval) ||
    !Array.isArray(payload.indicators) ||
    payload.indicators.length > 10 ||
    payload.indicators.some(
      (x) =>
        ![
          "SMA20",
          "EMA20",
          "RSI14",
          "MACD",
          "BB20",
          "ATR14",
          "DRAWDOWN",
        ].includes(x),
    ) ||
    !Array.isArray(payload.drawings) ||
    payload.drawings.length > 20
  ) {
    throw new HttpError(400, "Invalid chart layout.");
  }
  const clean = {
      mode: payload.mode,
      interval: payload.interval,
      indicators: [...new Set(payload.indicators)],
      drawings: payload.drawings.map(validateDrawing),
    },
    serialized = JSON.stringify(clean),
    db = database();
  await rate(subject + ":x2chart", 60, 60000);
  const prior = await db
    .prepare(
      "SELECT version,payload,last_write FROM x2_chart_layouts WHERE subject=? AND instrument_id=?",
    )
    .bind(subject, id)
    .first<{ version: number; payload: string; last_write: string }>();
  if (prior?.last_write === key) {
    if (prior.payload !== serialized) {
      throw new HttpError(409, "Request ID reused with another layout.");
    }
    return chartLayout(subject, id);
  }
  if (prior ? prior.version !== expected : expected !== 0) {
    throw new HttpError(
      409,
      "Chart layout changed in another session. Reload before saving.",
    );
  }
  const now = new Date().toISOString();
  if (prior) {
    const u = await db
      .prepare(
        "UPDATE x2_chart_layouts SET version=version+1,payload=?,last_write=?,updated_at=? WHERE subject=? AND instrument_id=? AND version=?",
      )
      .bind(serialized, key, now, subject, id, expected)
      .run();
    if (!u.meta.changes) {
      throw new HttpError(409, "Chart layout updated concurrently.");
    }
  } else {
    const ins = await db
      .prepare(
        "INSERT OR IGNORE INTO x2_chart_layouts (subject,instrument_id,version,payload,last_write,updated_at) VALUES (?,?,1,?,?,?)",
      )
      .bind(subject, id, serialized, key, now)
      .run();
    if (!ins.meta.changes) {
      const winner = await db
        .prepare(
          "SELECT version,payload,last_write FROM x2_chart_layouts WHERE subject=? AND instrument_id=?",
        )
        .bind(subject, id)
        .first<{ version: number; payload: string; last_write: string }>();
      if (winner?.last_write === key) {
        if (winner.payload !== serialized) {
          throw new HttpError(409, "Request ID reused with another layout.");
        }
        return chartLayout(subject, id);
      }
      throw new HttpError(409, "Chart layout created concurrently.");
    }
  }
  return chartLayout(subject, id);
}
