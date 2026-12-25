import { env } from "cloudflare:workers";
import { database, rate } from "../../../database/queries/repository";
import { HttpError } from "../../middleware/security";
import {
  aggregateCandles,
  aggregateReferences,
  calendarPeriodKey,
} from "../../engines/chart-analytics";
import type { ScanDataset, ScanObservation } from "../../engines/scan";
import type { ScanSourceExclusion, ScanUniversePreset } from "../research/research";
import type { DataPoint } from "./market-data";
import { loadOfficialReferences } from "./official-references";
import {
  getHistoricalOHLCV,
  getMarketQuote,
  getMarketQuotes,
  getStarterScanOHLCV,
  MARKET_REGISTRY,
  resolveMarketSymbol,
  STARTER_SCAN_UNIVERSE,
  clearMarketDataCache,
  yahooRangeForStartDate,
} from "../../../src/lib/marketData";
import { DEFAULT_EIGHT_CARD_IDS } from "./nine-card-types";
import { isIntradayInterval } from "./timeframes";
import type {
  AssetResearch,
  Candle,
  ChartLayout,
  Drawing,
  Interval,
  Market,
  ProviderConfig,
} from "./data-types";

function toMarketCode(exchange: string): Market {
  return exchange === "NSE" || exchange === "BSE" || exchange === "MCX" ? exchange : "GLOBAL";
}

export const PRIVATE_EXCHANGE_FEED_LABEL = "Market Data Feed";
export const SHARED_EXCHANGE_FEED_LABEL = "Market Data Feed";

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

export async function exchangeScanAvailable(_subject?: string): Promise<boolean> {
  void _subject;
  return true;
}

export async function canScanExchange(_subject?: string, _interval?: Interval): Promise<boolean> {
  void _subject;
  void _interval;
  return true;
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
    availabilityState: "DATA_CONNECTED" as const,
  }));
}

function emptyAsset(id: string, interval: Interval): AssetResearch {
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
          providerSymbol: entry.yahooSymbol,
          market: toMarketCode(entry.exchange),
          mic: entry.mic,
          type: entry.assetClass,
          currency: entry.currency,
          unit: entry.unit,
          timezone: entry.timezone,
        }
      : null,
    provider: "Market Data",
    sourceUrl: entry?.sourceUrl ?? "",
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
    limitations: ["Market data is temporarily unavailable for this instrument."],
  };
}

export async function assetResearch(
  id: string,
  _subject: string,
  interval: Interval = "1d",
  _includeDetails = true,
  fromDate?: string,
): Promise<AssetResearch> {
  void _subject;
  void _includeDetails;
  if (id.startsWith("ECB:") || id.startsWith("UST:") || id.startsWith("TREASURY:")) {
    const m = await loadOfficialReferences();
    const q = [...m.quotes, ...m.yields].find((p) => p.id === id);
    const h = m.fxHistory.find((p) => p.id === id);
    if (!q) return emptyAsset(id, interval);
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

  const resolved = resolveMarketSymbol(id);
  if (!resolved) return emptyAsset(id, interval);

  const rangeOverride =
    interval === "1d" && fromDate ? yahooRangeForStartDate(fromDate) : undefined;
  const [history, quote] = await Promise.all([
    getHistoricalOHLCV(
      resolved.id,
      interval,
      rangeOverride && rangeOverride !== "1y" ? { rangeOverride } : undefined,
    ).catch(() => null),
    getMarketQuote(resolved.id).catch(() => null),
  ]);
  if (!history || history.bars.length === 0) {
    return emptyAsset(resolved.id, interval);
  }

  const intraday = isIntradayInterval(interval);
  const rawCandles: Candle[] = history.bars.map((bar) => ({
    date: bar.date,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    adjustedClose: null,
    volume: bar.volume,
    openInterest: null,
    knownAt: history.retrievedAtUTC,
    adjustment: "RAW",
    provider: history.source,
  }));
  const candles =
    !intraday && (interval === "1wk" || interval === "1mo")
      ? aggregateCandles(rawCandles, interval)
      : rawCandles;

  return {
    schemaVersion: "x2-data-1",
    id: resolved.id,
    name: resolved.name,
    instrument: {
      id: resolved.id,
      name: resolved.name,
      symbol: resolved.symbol,
      providerSymbol: resolved.yahooSymbol,
      market: toMarketCode(resolved.exchange),
      mic: resolved.mic,
      type: resolved.assetClass,
      currency: resolved.currency,
      unit: resolved.unit,
      timezone: resolved.timezone,
    },
    provider: history.source,
    sourceUrl: resolved.sourceUrl,
    state: history.stale ? "STALE" : quote?.isLive ? "LIVE" : "PUBLISHED_EOD",
    asOf: quote?.marketTimeUTC ?? history.retrievedAtUTC,
    retrievedAt: history.retrievedAtUTC,
    unit: resolved.unit,
    currency: resolved.currency,
    interval,
    pointInTime: false,
    references: candles.map((c) => ({
      date: c.date,
      close: c.close,
      knownAt: c.knownAt,
    })),
    candles,
    fundamentals: [],
    statements: [],
    events: [],
    options: [],
    coverage: {
      firstDate: candles[0].date.slice(0, 10),
      lastDate: candles[candles.length - 1].date.slice(0, 10),
      bars: candles.length,
    },
    capabilities: {
      chart: true,
      candles: true,
      volume: candles.some((c) => c.volume !== null && c.volume > 0),
      fundamentals: false,
      events: false,
      options: false,
      analysis: true,
      derivedDisplay: true,
      storage: true,
    },
    limitations: [],
  };
}

export async function currentDisplayRights(
  _instrumentId: string,
  _provider: string,
  _configuration?: Map<string, Promise<ProviderConfig[]>>,
  _version?: number,
) {
  void _instrumentId;
  void _provider;
  void _configuration;
  void _version;
  return {
    displayAllowed: true,
    derivedDisplayAllowed: true,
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
  _subject: string,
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
  void _subject;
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
  const histories = await getStarterScanOHLCV(targetIds, interval, {
    concurrency: 6,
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
    const hist = historyMap.get(id);
    if (!hist || hist.bars.length === 0) {
      excluded.push({
        id,
        kind: "unavailable",
        reason: "Historical OHLCV is currently unavailable for this symbol.",
      });
      continue;
    }

    const rawCandles: Candle[] = hist.bars.map((b) => ({
      date: b.date,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      adjustedClose: null,
      volume: b.volume,
      openInterest: null,
      knownAt: hist.retrievedAtUTC,
      adjustment: "RAW",
      provider: hist.source,
    }));

    const bars =
      !intraday && (interval === "1wk" || interval === "1mo")
        ? aggregateCandles(rawCandles, interval)
        : rawCandles;

    const observations: ScanObservation[] = [];
    for (const bar of bars) {
      const eventAt = bar.date.includes("T")
        ? bar.date
        : `${bar.date.slice(0, 10)}T00:00:00.000Z`;
      if (options.eventCutoff && Date.parse(eventAt) > cutoffMs) continue;
      observations.push({
        eventAt,
        knownAt: hist.retrievedAtUTC,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        ...(bar.volume !== null ? { volume: bar.volume } : {}),
      });
    }

    if (observations.length === 0) {
      excluded.push({
        id,
        kind: "unavailable",
        reason: "No OHLCV observations available within the requested lookback.",
      });
      continue;
    }

    datasets.push({
      instrumentId: id,
      currency: hist.entry.currency,
      source: intraday
        ? `NSE ${interval.toUpperCase()} Intraday OHLCV (Yahoo Finance)`
        : "NSE Daily OHLCV (Yahoo Finance)",
      frequency: intraday ? "INTRADAY_OHLCV" : "DAILY_OHLCV",
      permitted: true,
      observations,
      maxAgeMs:
        interval === "1mo"
          ? 45 * 86_400_000
          : interval === "1wk"
            ? 21 * 86_400_000
            : intraday
              ? 7 * 86_400_000
              : 14 * 86_400_000,
    });
    lineage.push({
      instrumentId: id,
      provider: hist.source,
      eventAt: observations.at(-1)!.eventAt,
      retrievedAt: hist.retrievedAtUTC,
      adjustment: "RAW",
      displayAllowed: true,
      derivedDisplayAllowed: true,
      rightsExpiresAt: null,
      attribution: { label: hist.source, url: hist.entry.sourceUrl },
      interval,
      periodPolicy: intraday ? "INTRADAY_OHLCV" : "DAILY_OHLCV",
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
    source: `Nifty 500 (${datasets.length} NSE stocks · OHLCV)`,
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
      authorizedCount: targetIds.length,
      historyFetchedCount: datasets.length,
      excludedCount: excluded.length,
      failureCategory: datasets.length > 0 ? "OK" : "UPSTREAM_UNAVAILABLE",
    },
  };
}

export async function chartLayout(
  subject: string,
  id: string,
): Promise<ChartLayout> {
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
        payload: { mode: "candles", interval: "1d", indicators: [], drawings: [] },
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

export async function loadExtendedMarketData(_subject: string, ids?: string[]) {
  void _subject;
  if (
    ids &&
    (ids.length > 8 ||
      ids.some((id) => typeof id !== "string" || id.length > 80))
  ) {
    throw new HttpError(400, "Choose at most eight exact market instruments.");
  }
  const wanted = ids && ids.length > 0 ? ids : [...DEFAULT_EIGHT_CARD_IDS];
  const [reference, quoteMap] = await Promise.all([
    loadOfficialReferences(),
    getMarketQuotes(wanted, { concurrency: 6, timeoutMs: 6_500 }).catch(() => new Map()),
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
      sourceUrl: resolveMarketSymbol(q.id)?.sourceUrl ?? "",
      rightsUrl: resolveMarketSymbol(q.id)?.sourceUrl ?? "",
      eventAt: q.marketTimeUTC,
      sourceDate: q.marketTimeUTC.slice(0, 10),
      eventTimePrecision: "DATE",
      retrievedAt: q.retrievedAtUTC,
      state: q.stale ? "STALE" : "PUBLISHED_EOD",
      frequency: "DAILY_OHLC",
      reason: q.stale ? "Last cached market close." : "Latest market quote.",
      derivation: null,
      change: q.changePct,
      changeUnit: "%",
      canAnalyze: true,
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
      "Chart changed in another tab. Reload before saving.",
    );
  }
  if (!prior) {
    const count = await db
      .prepare("SELECT count(*) n FROM x2_chart_layouts WHERE subject=?")
      .bind(subject)
      .first<{ n: number }>();
    if ((count?.n ?? 0) >= 100) {
      throw new HttpError(413, "Chart layout limit reached.");
    }
  }
  await db
    .prepare(
      "INSERT INTO x2_chart_layouts (subject,instrument_id,version,payload,last_write,updated_at) SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM x2_chart_layouts WHERE subject=?)<100 OR EXISTS(SELECT 1 FROM x2_chart_layouts WHERE subject=? AND instrument_id=?) ON CONFLICT(subject,instrument_id) DO UPDATE SET version=excluded.version,payload=excluded.payload,last_write=excluded.last_write,updated_at=excluded.updated_at WHERE x2_chart_layouts.version=?",
    )
    .bind(
      subject,
      id,
      expected + 1,
      serialized,
      key,
      new Date().toISOString(),
      subject,
      subject,
      id,
      expected,
    )
    .run();
  const saved = await db
    .prepare(
      "SELECT last_write,payload FROM x2_chart_layouts WHERE subject=? AND instrument_id=?",
    )
    .bind(subject, id)
    .first<{ last_write: string; payload: string }>();
  if (saved?.last_write !== key || saved.payload !== serialized) {
    throw new HttpError(409, "Another layout save won. Reload your chart.");
  }
  return chartLayout(subject, id);
}
