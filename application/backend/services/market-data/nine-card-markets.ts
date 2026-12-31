/**
 * Strategic Souls — Eight-Tile Global Market Overview & D1 Layout Persistence.
 * Enforces the strict 8-instrument Global allowlist:
 *   NIFTY 50, SENSEX, BANK NIFTY, Nifty Midcap Select, MCX Gold, MCX Silver, MCX Crude Oil, USD/INR.
 * Sole exchange provider: IndianAPI (MCX INR commodities + NSE equities). Official ECB FX remains public.
 * Indian indices honestly report unavailable on the current IndianAPI plan.
 */
import { database, rate } from "../../../database/queries/repository";
import { HttpError } from "../../middleware/security";
import { registryInstrument } from "./instrument-registry";
import {
  ECB_HISTORY_URL,
  marketSnapshot,
  type MarketSnapshot,
  type OfficialReferenceCache,
} from "./market-data";
import { loadOfficialReferences } from "./official-references";
import {
  canAccessExchangeMarketData,
  getMarketQuotes,
  isPublicExchangeRedistributionEnabled,
  OVERVIEW_BATCH_CACHE_KEYS,
  parseMcxQuotesFromBatchRow,
  type MarketHistoryResult,
  type MarketQuote,
  type PackedNifty50Shard,
} from "../../../src/lib/marketData";
import {
  getIndianExchangeSession,
  getNymexGlobexSession,
} from "./exchange-calendar";
import type {
  DataQualityState,
  ExchangeSessionState,
  NormalizedMarketQuote,
} from "./data-types";
import {
  ALLOWED_GLOBAL_MARKET_IDS,
  DEFAULT_EIGHT_CARD_IDS,
  DEFAULT_NINE_CARD_IDS,
  normalizeMarketTileId,
  reconcileGlobalMarketIds,
  type MarketLayoutRecord,
  type MarketOverviewCard,
  type MarketSessionState,
  type QuoteQuality,
} from "./nine-card-types";
export {
  ALLOWED_GLOBAL_MARKET_IDS,
  DEFAULT_EIGHT_CARD_IDS,
  DEFAULT_NINE_CARD_IDS,
  reconcileGlobalMarketIds,
  type MarketLayoutRecord,
  type MarketOverviewCard,
  type MarketSessionState,
  type QuoteQuality,
};
export const MARKET_LAYOUT_RECORD_KIND = "market-layout";
const BROKER_QUOTE_QUALITY: Record<DataQualityState, QuoteQuality | null> = {
  VERIFIED_REAL_LIVE: "REAL_TIME",
  VERIFIED_REAL_DELAYED: "DELAYED",
  VERIFIED_LAST_AVAILABLE: "LAST_AVAILABLE",
  MARKET_CLOSED_LAST: "LAST_AVAILABLE",
  REAL_BUT_STALE: "STALE",
  NO_DATA: null,
  DEMO: null,
};
const BROKER_SESSIONS: Record<
  ExchangeSessionState,
  { state: MarketSessionState; label: string }
> = {
  OPEN: { state: "OPEN", label: "Open" },
  CLOSED: { state: "CLOSED", label: "Closed" },
  HOLIDAY: { state: "CLOSED", label: "Holiday" },
  PRE_OPEN: { state: "PREMARKET", label: "Pre-open" },
  SCHEDULE_UNKNOWN: { state: "UNKNOWN", label: "Market hours" },
};
function usablePrivateQuote(
  quote: NormalizedMarketQuote | null,
): quote is NormalizedMarketQuote {
  return (
    !!quote &&
    typeof quote.id === "string" &&
    (quote.sourceMode === "INDIANAPI_PRIVATE" ||
      quote.sourceMode === "INDIANAPI_PUBLIC") &&
    ["NSE", "BSE", "MCX"].includes(quote.exchange) &&
    typeof quote.currency === "string" &&
    typeof quote.unit === "string" &&
    typeof quote.ltp === "number" &&
    Number.isFinite(quote.ltp) &&
    quote.ltp > 0 &&
    Object.hasOwn(BROKER_SESSIONS, quote.marketState) &&
    Object.hasOwn(BROKER_QUOTE_QUALITY, quote.quality) &&
    (quote.quality !== "VERIFIED_REAL_LIVE" ||
      (!!quote.exchangeTimestampUTC &&
        Number.isFinite(Date.parse(quote.exchangeTimestampUTC))))
  );
}
function resolveSession(
  canonicalId: string,
  market: string,
  asOfIso: string,
): { state: MarketSessionState; label: string; timezone: string } {
  const nowMs = Date.parse(asOfIso);
  const ts = Number.isFinite(nowMs) ? nowMs : Date.now();
  const upperMarket = market.toUpperCase();
  const upperId = canonicalId.toUpperCase();
  if (upperMarket === "NSE" || upperMarket === "BSE" || upperMarket === "MCX") {
    const info = getIndianExchangeSession(upperMarket, ts);
    const mapped = BROKER_SESSIONS[info.state];
    return {
      state: mapped.state,
      label: info.holidayName ? "Holiday" : mapped.label,
      timezone: "Asia/Kolkata",
    };
  }
  if (upperId === "GLOBAL:CL" || upperMarket === "NYMEX") {
    const info = getNymexGlobexSession(ts);
    const mapped = BROKER_SESSIONS[info.state];
    return {
      state: mapped.state,
      label: info.label,
      timezone: info.timezone,
    };
  }
  if (upperMarket === "ECB" || upperId.startsWith("ECB:")) {
    return {
      state: "UNKNOWN",
      label: "Daily reference",
      timezone: "Europe/Frankfurt",
    };
  }
  return { state: "UNKNOWN", label: "Market hours", timezone: "UTC" };
}
function sparklineReturn(points: readonly number[] | null): number | null {
  if (!points || points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  if (!Number.isFinite(first) || !Number.isFinite(last) || first <= 0)
    return null;
  return Math.round(((last - first) / first) * 10000) / 100;
}
function formatContractMonth(
  expiryIso: string | null | undefined,
): string | null {
  if (!expiryIso || !/^\d{4}-\d{2}-\d{2}$/.test(expiryIso)) return null;
  const ms = Date.parse(`${expiryIso}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(ms));
}
function layoutRecordId(subject: string): string {
  return "market-layout:" + subject;
}
export function validateNineCardIds(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length !== DEFAULT_EIGHT_CARD_IDS.length) {
    throw new HttpError(
      400,
      `Market grid must contain all ${DEFAULT_EIGHT_CARD_IDS.length} unique Global dashboard instruments.`,
    );
  }
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new HttpError(
        400,
        "Each market slot must be a canonical instrument ID.",
      );
    }
    const entry = registryInstrument(normalizeMarketTileId(item));
    if (!entry || !ALLOWED_GLOBAL_MARKET_IDS.has(entry.id)) {
      throw new HttpError(
        400,
        `Instrument "${item}" is not part of the Global dashboard allowlist.`,
      );
    }
    if (seen.has(entry.id)) {
      throw new HttpError(
        400,
        `Duplicate instrument "${entry.id}". All ${DEFAULT_EIGHT_CARD_IDS.length} tiles must be unique.`,
      );
    }
    seen.add(entry.id);
    normalized.push(entry.id);
  }
  return normalized;
}
export async function getUserMarketLayout(
  subject: string | null,
): Promise<MarketLayoutRecord> {
  if (!subject) {
    return {
      ids: [...DEFAULT_EIGHT_CARD_IDS],
      version: 0,
      updatedAt: null,
      isDefault: true,
    };
  }
  try {
    const row = await database()
      .prepare(
        "SELECT payload, version, updated_at FROM x1_records WHERE id=? AND subject=? AND kind=? AND archived=0",
      )
      .bind(layoutRecordId(subject), subject, MARKET_LAYOUT_RECORD_KIND)
      .first<{ payload: string; version: number; updated_at: string }>();
    if (!row) {
      return {
        ids: [...DEFAULT_EIGHT_CARD_IDS],
        version: 0,
        updatedAt: null,
        isDefault: true,
      };
    }
    const parsed = JSON.parse(row.payload) as { ids?: unknown };
    // Automatically reconcile legacy 9-card or superseded layouts onto the strict 8-tile allowlist.
    const ids = reconcileGlobalMarketIds(parsed.ids);
    return {
      ids,
      version: row.version,
      updatedAt: row.updated_at,
      isDefault: ids.every((id, i) => id === DEFAULT_EIGHT_CARD_IDS[i]),
    };
  } catch {
    return {
      ids: [...DEFAULT_EIGHT_CARD_IDS],
      version: 0,
      updatedAt: null,
      isDefault: true,
    };
  }
}
export async function saveUserMarketLayout(
  subject: string,
  expectedVersion: number,
  rawIds: unknown,
): Promise<MarketLayoutRecord> {
  await rate(subject + ":x51-market-layout", 60, 60_000);
  const ids = validateNineCardIds(rawIds);
  if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
    throw new HttpError(400, "A valid expected layout version is required.");
  }
  const db = database();
  const id = layoutRecordId(subject);
  const now = new Date().toISOString();
  const payload = JSON.stringify({ ids, updatedAt: now });
  const existing = await db
    .prepare(
      "SELECT version FROM x1_records WHERE id=? AND subject=? AND kind=? AND archived=0",
    )
    .bind(id, subject, MARKET_LAYOUT_RECORD_KIND)
    .first<{ version: number }>();
  if (!existing) {
    if (expectedVersion !== 0) {
      throw new HttpError(
        409,
        "Market layout changed in another session. Refresh before saving.",
      );
    }
    await db
      .prepare(
        `INSERT OR IGNORE INTO x1_records (id, subject, kind, name, payload, version, archived, last_write, created_at, updated_at)
         VALUES (?, ?, ?, 'Global Market Grid', ?, 1, 0, ?, ?, ?)`,
      )
      .bind(
        id,
        subject,
        MARKET_LAYOUT_RECORD_KIND,
        payload,
        crypto.randomUUID(),
        now,
        now,
      )
      .run();
    const inserted = await db
      .prepare(
        "SELECT version, payload, updated_at FROM x1_records WHERE id=? AND subject=?",
      )
      .bind(id, subject)
      .first<{ version: number; payload: string; updated_at: string }>();
    if (!inserted || inserted.version !== 1) {
      throw new HttpError(
        409,
        "Market layout was created concurrently in another tab. Refresh and retry.",
      );
    }
    return {
      ids,
      version: inserted.version,
      updatedAt: inserted.updated_at,
      isDefault: ids.every((x, i) => x === DEFAULT_EIGHT_CARD_IDS[i]),
    };
  }
  if (existing.version !== expectedVersion) {
    throw new HttpError(
      409,
      "Market layout was updated in another tab/device. Refresh to avoid overwriting changes.",
    );
  }
  const upd = await db
    .prepare(
      "UPDATE x1_records SET payload=?, version=version+1, last_write=?, updated_at=? WHERE id=? AND subject=? AND version=? AND archived=0",
    )
    .bind(payload, crypto.randomUUID(), now, id, subject, expectedVersion)
    .run();
  if (!upd.meta.changes) {
    throw new HttpError(
      409,
      "Concurrent layout edit detected. Reload and retry.",
    );
  }
  return {
    ids,
    version: expectedVersion + 1,
    updatedAt: now,
    isDefault: ids.every((x, i) => x === DEFAULT_EIGHT_CARD_IDS[i]),
  };
}
function mapMarketQuoteToCard(
  canonicalId: string,
  entry: ReturnType<typeof registryInstrument>,
  quote: MarketQuote,
): MarketOverviewCard {
  const sessionMap: Record<
    MarketQuote["marketState"],
    { state: MarketSessionState; label: string }
  > = {
    OPEN: { state: "OPEN", label: "Open" },
    CLOSED: { state: "CLOSED", label: "Closed" },
    HOLIDAY: { state: "CLOSED", label: "Holiday" },
    PRE_OPEN: { state: "PREMARKET", label: "Pre-open" },
    UNKNOWN: { state: "UNKNOWN", label: "Market hours" },
  };
  const session = sessionMap[quote.marketState] ?? sessionMap.UNKNOWN;
  const spark =
    quote.sparkline && quote.sparkline.length >= 2
      ? quote.sparkline.slice(-30)
      : null;
  const quality: QuoteQuality = quote.isLive
    ? "REAL_TIME"
    : session.state === "CLOSED"
      ? "LAST_AVAILABLE"
      : quote.stale
        ? "LAST_AVAILABLE"
        : "DELAYED";
  return {
    canonicalId,
    shortLabel: entry?.label ?? quote.label,
    name: quote.name || entry?.name || canonicalId,
    venue: quote.exchange,
    assetClass: entry?.assetClass ?? quote.assetClass,
    currency: quote.currency,
    quoteUnit: quote.unit,
    value: quote.price,
    absoluteChange: quote.change,
    percentChange: quote.changePct,
    previousClose: quote.previousClose,
    changeUnit: "%",
    sparkline: spark,
    sparklinePeriodLabel: spark ? `${spark.length}D` : null,
    sparklineReturnPct: sparklineReturn(spark),
    contractLabel: quote.contractLabel ?? null,
    marketTimezone: quote.timezone,
    isLive: quote.isLive,
    provider: quote.source,
    sourceUrl: entry?.sourceUrl ?? "https://indianapi.in/",
    sourceObservedAtUTC: quote.marketTimeUTC,
    sourceObservedPrecision: "TIMESTAMP",
    ingestedAtUTC: quote.retrievedAtUTC,
    quality,
    marketSession: session.state,
    sessionLabel: session.label,
    reasonCode: quote.stale
      ? "Last cached IndianAPI quote"
      : quote.isLive
        ? "Live IndianAPI quote"
        : "Latest IndianAPI quote",
    redistributable:
      canonicalId.startsWith("ECB:") || isPublicExchangeRedistributionEnabled(),
  };
}
export function buildMarketOverviewCards(
  ids: readonly string[],
  snapshot: MarketSnapshot,
  privateQuotes: readonly NormalizedMarketQuote[] = [],
  mcxAliasMap: ReadonlyMap<string, string> = new Map(),
  privateSparklines: ReadonlyMap<string, number[]> = new Map(),
  sharedSparklines: ReadonlyMap<string, number[]> = new Map(),
  liveQuotes: ReadonlyMap<string, MarketQuote> = new Map(),
  exchangeAccessPermitted = true,
): MarketOverviewCard[] {
  const reconciled = reconcileGlobalMarketIds(ids);
  const allPoints = [...snapshot.quotes, ...snapshot.yields];
  const pointMap = new Map(allPoints.map((p) => [p.id.toUpperCase(), p]));
  const histMap = new Map(
    snapshot.fxHistory.map((h) => [h.id.toUpperCase(), h]),
  );
  const privateQuoteMap = new Map(
    privateQuotes.filter(usablePrivateQuote).map((quote) => [quote.id, quote]),
  );
  return reconciled.map((canonicalId) => {
    const entry = registryInstrument(canonicalId);
    const liveQuote = liveQuotes.get(canonicalId);
    if (liveQuote && canonicalId !== "ECB:USDINR") {
      return mapMarketQuoteToCard(canonicalId, entry, liveQuote);
    }
    const resolvedQuoteId = mcxAliasMap.get(canonicalId) ?? canonicalId;
    const privateQuote =
      privateQuoteMap.get(canonicalId) ?? privateQuoteMap.get(resolvedQuoteId);
    if (privateQuote && privateQuote.ltp !== null) {
      const quality = BROKER_QUOTE_QUALITY[privateQuote.quality];
      if (quality) {
        const session = BROKER_SESSIONS[privateQuote.marketState];
        const rawSpark =
          privateSparklines.get(canonicalId) ??
          privateSparklines.get(resolvedQuoteId) ??
          null;
        const spark =
          rawSpark && rawSpark.length >= 2 ? rawSpark.slice(-30) : null;
        return {
          canonicalId,
          shortLabel: entry?.label ?? privateQuote.symbol,
          name: entry?.name ?? privateQuote.name,
          venue: privateQuote.exchange,
          assetClass: entry?.assetClass ?? privateQuote.segment,
          currency: privateQuote.currency,
          quoteUnit: privateQuote.unit,
          value: privateQuote.ltp,
          absoluteChange: privateQuote.change,
          percentChange: privateQuote.changePct,
          previousClose: privateQuote.prevClose,
          changeUnit: "%",
          sparkline: spark,
          sparklinePeriodLabel: spark ? `${spark.length}D` : null,
          sparklineReturnPct: sparklineReturn(spark),
          contractLabel: formatContractMonth(privateQuote.expiry),
          marketTimezone: "Asia/Kolkata",
          isLive:
            privateQuote.isLive &&
            quality === "REAL_TIME" &&
            session.state === "OPEN",
          provider: "IndianAPI",
          sourceUrl: entry?.sourceUrl ?? "https://indianapi.in/",
          sourceObservedAtUTC: privateQuote.exchangeTimestampUTC,
          sourceObservedPrecision: privateQuote.exchangeTimestampUTC
            ? "TIMESTAMP"
            : "UNAVAILABLE",
          ingestedAtUTC: privateQuote.retrievalTimestampUTC,
          quality,
          marketSession: session.state,
          sessionLabel: session.label,
          reasonCode:
            typeof privateQuote.freshnessReason === "string"
              ? privateQuote.freshnessReason
              : "IndianAPI observation received.",
          redistributable: privateQuote.sourceMode === "INDIANAPI_PUBLIC",
        };
      }
    }
    const point = pointMap.get(canonicalId.toUpperCase());
    const hist = histMap.get(canonicalId.toUpperCase());
    const market = entry?.market ?? canonicalId.split(":")[0] ?? "GLOBAL";
    const session = resolveSession(canonicalId, market, snapshot.asOf);
    if (point && point.value !== null) {
      const pts =
        hist?.points.map((p) => p.close) ??
        sharedSparklines.get(canonicalId) ??
        null;
      const spark = pts && pts.length >= 10 ? pts.slice(-30) : null;
      // Chart points may skip a trading session. Only the quote source knows the daily basis.
      const prevClose =
        point.previousSessionClose !== undefined
          ? point.previousSessionClose
          : point.change === null
            ? null
            : hist && hist.points.at(-1)?.date === point.sourceDate
              ? (hist.points.at(-2)?.close ?? null)
              : point.changeUnit === "%" && point.change > -100
                ? point.value / (1 + point.change / 100)
                : null;
      const absChange =
        prevClose !== null && Number.isFinite(prevClose)
          ? point.value - prevClose
          : null;
      const quality: QuoteQuality =
        point.state === "STALE"
          ? "STALE"
          : point.frequency === "DAILY_REFERENCE" ||
              point.frequency === "DAILY_YIELD"
            ? "REFERENCE"
            : "PUBLISHED_EOD";
      return {
        canonicalId: entry?.id ?? point.id,
        shortLabel: entry?.label ?? point.label,
        name: entry?.name ?? point.label,
        venue: market,
        assetClass: entry?.assetClass ?? point.assetClass,
        currency: point.currency,
        quoteUnit: point.unit,
        value: point.value,
        absoluteChange:
          absChange !== null ? Math.round(absChange * 10000) / 10000 : null,
        percentChange:
          point.change !== null ? Math.round(point.change * 100) / 100 : null,
        previousClose:
          prevClose !== null ? Math.round(prevClose * 10000) / 10000 : null,
        changeUnit: point.changeUnit,
        sparkline: spark,
        sparklinePeriodLabel: spark ? `${spark.length}D` : null,
        sparklineReturnPct: sparklineReturn(spark),
        contractLabel: point.assetClass === "FUTURE" ? point.derivation : null,
        marketTimezone: session.timezone,
        isLive: false,
        provider: point.provider,
        sourceUrl: point.sourceUrl,
        sourceObservedAtUTC: point.sourceDate ? point.sourceDate : null,
        sourceObservedPrecision: !point.sourceDate
          ? "UNAVAILABLE"
          : point.sourceDate.includes("T")
            ? "TIMESTAMP"
            : "DATE_ONLY",
        ingestedAtUTC: point.retrievedAt ?? snapshot.asOf,
        quality,
        marketSession: session.state,
        sessionLabel: session.label,
        reasonCode: point.reason,
        redistributable: true,
      };
    }
    if (liveQuote) {
      return mapMarketQuoteToCard(canonicalId, entry, liveQuote);
    }
    const upper = (entry?.id ?? canonicalId).toUpperCase();
    const isIndianIndex =
      upper === "NSE:NIFTY" ||
      upper === "BSE:SENSEX" ||
      upper === "NSE:BANKNIFTY" ||
      upper === "NSE:MIDCPNIFTY";
    const isMcxCommodity =
      upper === "MCX:GOLD" ||
      upper === "MCX:SILVER" ||
      upper === "MCX:CRUDEOIL";
    const resolvedUnit = (() => {
      if (entry?.assetClass === "INDEX") return "pts";
      if (upper === "MCX:GOLD") return "INR / 10g";
      if (upper === "MCX:SILVER") return "INR / kg";
      if (upper === "MCX:CRUDEOIL") return "INR / bbl";
      return entry?.currency ?? "INR";
    })();
    const fallbackShortLabel =
      upper === "MCX:GOLD"
        ? "GOLD (MCX)"
        : upper === "MCX:SILVER"
          ? "SILVER (MCX)"
          : upper === "MCX:CRUDEOIL"
            ? "CRUDE OIL (MCX)"
            : (entry?.label ?? canonicalId.split(":")[1] ?? canonicalId);
    const fallbackName =
      upper === "MCX:GOLD"
        ? "MCX Gold Futures (INR)"
        : upper === "MCX:SILVER"
          ? "MCX Silver Futures (INR)"
          : upper === "MCX:CRUDEOIL"
            ? "MCX Crude Oil Futures (INR)"
            : (entry?.name ?? canonicalId);
    const fallbackSparkRaw = sharedSparklines.get(canonicalId) ?? null;
    const fallbackSpark =
      fallbackSparkRaw && fallbackSparkRaw.length >= 2
        ? fallbackSparkRaw.slice(-30)
        : null;
    const isProxySeries =
      canonicalId === "NSE:NIFTY" &&
      fallbackSpark !== null &&
      sharedSparklines.has("__proxy:NSE:NIFTY");
    const reasonCode = isIndianIndex
      ? fallbackSpark
        ? isProxySeries
          ? "Nifty 50 equal-weight constituent proxy (D1 EOD) · Tap Chart for live TradingView view."
          : "D1 EOD ETF series · Tap Chart for live TradingView view."
        : "Indian index quotes are unavailable on the current IndianAPI plan."
      : isMcxCommodity && !exchangeAccessPermitted
        ? "Market data is temporarily unavailable."
        : "Quote temporarily unavailable from IndianAPI.";
    return {
      canonicalId: entry?.id ?? canonicalId,
      shortLabel: fallbackShortLabel,
      name: fallbackName,
      venue: isMcxCommodity ? "MCX" : market,
      assetClass: isMcxCommodity ? "FUTURE" : (entry?.assetClass ?? "INDEX"),
      currency:
        isMcxCommodity || isIndianIndex ? "INR" : (entry?.currency ?? "INR"),
      quoteUnit: resolvedUnit,
      value: null,
      absoluteChange: null,
      percentChange: null,
      previousClose: null,
      changeUnit: "%",
      sparkline: fallbackSpark,
      sparklinePeriodLabel: fallbackSpark
        ? isProxySeries
          ? `${fallbackSpark.length}D EW Proxy`
          : `${fallbackSpark.length}D EOD`
        : null,
      sparklineReturnPct: sparklineReturn(fallbackSpark),
      contractLabel: null,
      marketTimezone: session.timezone,
      isLive: false,
      provider: isIndianIndex || isMcxCommodity ? "IndianAPI" : "Market data",
      sourceUrl: entry?.sourceUrl ?? "https://indianapi.in/",
      sourceObservedAtUTC: null,
      sourceObservedPrecision: "UNAVAILABLE",
      ingestedAtUTC: snapshot.asOf,
      quality: "UNAVAILABLE",
      marketSession: session.state,
      sessionLabel: session.label,
      reasonCode,
      redistributable: false,
    };
  });
}
function computeEqualWeightBasketSeries(
  stocks: Record<string, readonly (readonly [string, number, number | null])[]>,
  limitDays = 30,
): number[] | null {
  const dailyRets = new Map<string, number[]>();
  for (const tuples of Object.values(stocks)) {
    if (!Array.isArray(tuples) || tuples.length < 2) continue;
    const recent = tuples.slice(-(limitDays + 2));
    for (let i = 1; i < recent.length; i++) {
      const prev = recent[i - 1]?.[1];
      const cur = recent[i]?.[1];
      const day = recent[i]?.[0];
      if (
        typeof day !== "string" ||
        typeof prev !== "number" ||
        typeof cur !== "number" ||
        !Number.isFinite(prev) ||
        !Number.isFinite(cur) ||
        prev <= 0
      ) {
        continue;
      }
      const r = (cur - prev) / prev;
      if (!Number.isFinite(r) || Math.abs(r) > 0.5) continue;
      let bucket = dailyRets.get(day);
      if (!bucket) {
        bucket = [];
        dailyRets.set(day, bucket);
      }
      bucket.push(r);
    }
  }
  const dates = [...dailyRets.keys()].sort().slice(-limitDays);
  if (dates.length < 2) return null;
  let level = 100;
  const series: number[] = [100];
  for (const d of dates) {
    const arr = dailyRets.get(d)!;
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    level *= 1 + mean;
    series.push(Math.round(level * 100) / 100);
  }
  return series.slice(-limitDays);
}
function extractOverviewSparklinesFromCache(
  cacheByKey: ReadonlyMap<string, { payload: string; updatedAt: number }>,
): Map<string, number[]> {
  const out = new Map<string, number[]>();
  const directMap: readonly [canonicalId: string, cacheKey: string][] = [
    ["NSE:NIFTY", "indianapi:history:NSE:NIFTYBEES:1d"],
    ["BSE:SENSEX", "indianapi:history:BSE:SENSEX:1d"],
    ["NSE:BANKNIFTY", "indianapi:history:NSE:BANKBEES:1d"],
    ["NSE:MIDCPNIFTY", "indianapi:history:NSE:MID150BEES:1d"],
  ];
  for (const [canonicalId, cacheKey] of directMap) {
    const hit = cacheByKey.get(cacheKey);
    if (!hit) continue;
    try {
      const parsed = JSON.parse(hit.payload) as Partial<MarketHistoryResult>;
      const closes = (parsed.bars ?? [])
        .map((b) => Number(b.close))
        .filter((v) => Number.isFinite(v) && v > 0)
        .slice(-30);
      if (closes.length >= 2) out.set(canonicalId, closes);
    } catch {
      // Ignore malformed cached series
    }
  }
  // Never substitute unlabeled proxies for SENSEX, BANKNIFTY, or MIDCPNIFTY.
  // Only NSE:NIFTY may expose an explicitly labeled equal-weight Nifty 50 constituent proxy when direct NIFTYBEES is absent.
  const packRow = cacheByKey.get("indianapi:nifty50_pack_short:0");
  if (packRow && !out.has("NSE:NIFTY")) {
    try {
      const pack = JSON.parse(packRow.payload) as Partial<PackedNifty50Shard>;
      if (pack?.stocks && typeof pack.stocks === "object") {
        const s = computeEqualWeightBasketSeries(pack.stocks);
        if (s) {
          out.set("NSE:NIFTY", s);
          out.set("__proxy:NSE:NIFTY", [1]);
        }
      }
    } catch {
      // Ignore malformed pack
    }
  }
  return out;
}
function parseLayoutFromRow(
  row: { payload: string; version: number; updated_at: string } | null | undefined,
): MarketLayoutRecord {
  if (!row) {
    return {
      ids: [...DEFAULT_EIGHT_CARD_IDS],
      version: 0,
      updatedAt: null,
      isDefault: true,
    };
  }
  try {
    const parsed = JSON.parse(row.payload) as { ids?: unknown };
    const ids = reconcileGlobalMarketIds(parsed.ids);
    return {
      ids,
      version: row.version,
      updatedAt: row.updated_at,
      isDefault: ids.every((id, i) => id === DEFAULT_EIGHT_CARD_IDS[i]),
    };
  } catch {
    return {
      ids: [...DEFAULT_EIGHT_CARD_IDS],
      version: 0,
      updatedAt: null,
      isDefault: true,
    };
  }
}
export async function getMarketOverviewPayload(
  subject: string | null,
  overrideSnapshot?: MarketSnapshot,
  cacheOnly = true,
) {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const exchangePermitted = canAccessExchangeMarketData(
    Boolean(subject),
  ).allowed;
  let layout: MarketLayoutRecord = {
    ids: [...DEFAULT_EIGHT_CARD_IDS],
    version: 0,
    updatedAt: null,
    isDefault: true,
  };
  let references: MarketSnapshot | null = overrideSnapshot ?? null;
  let liveQuotes = new Map<string, MarketQuote>();
  let sharedSparklines = new Map<string, number[]>();
  let batchSucceeded = false;
  try {
    const db = database();
    if (typeof db.batch === "function") {
      const keyPlaceholders = OVERVIEW_BATCH_CACHE_KEYS.map(() => "?").join(",");
      const stmts: D1PreparedStatement[] = [
        db
          .prepare(
            "SELECT source, document, retrieved_at FROM official_reference_cache WHERE source IN ('ECB', 'UST')",
          ),
        db
          .prepare(
            `SELECT cache_key, payload, updated_at FROM market_data_cache WHERE cache_key IN (${keyPlaceholders})`,
          )
          .bind(...OVERVIEW_BATCH_CACHE_KEYS),
      ];
      if (subject) {
        stmts.push(
          db
            .prepare(
              "SELECT payload, version, updated_at FROM x1_records WHERE id=? AND subject=? AND kind=? AND archived=0",
            )
            .bind(layoutRecordId(subject), subject, MARKET_LAYOUT_RECORD_KIND),
        );
      }
      const batchResults = (await db.batch(stmts)) as Array<{
        results?: Record<string, unknown>[];
      }>;
      if (
        !Array.isArray(batchResults?.[0]?.results) ||
        !Array.isArray(batchResults?.[1]?.results)
      ) {
        throw new Error("D1 batch mock omitted SELECT results");
      }
      const officialRows = batchResults[0].results;
      const cacheRows = batchResults[1].results;
      if (subject) {
        const layoutRow = batchResults[2]?.results?.[0] as
          | { payload: string; version: number; updated_at: string }
          | undefined;
        layout = parseLayoutFromRow(layoutRow);
      }
      const officialBySource = new Map<
        string,
        { text: string; retrievedAt: string }
      >();
      for (const r of officialRows) {
        if (typeof r.source === "string" && typeof r.document === "string") {
          officialBySource.set(r.source, {
            text: r.document,
            retrievedAt: String(r.retrieved_at ?? now),
          });
        }
      }
      if (!references) {
        const batchedRefCache: OfficialReferenceCache = {
          async read(url: string) {
            const key = url === ECB_HISTORY_URL ? "ECB" : "UST";
            return officialBySource.get(key) ?? null;
          },
          async write() {
            // Read-only overview batch never writes upstream references.
          },
        };
        references = await marketSnapshot(fetch, nowMs, batchedRefCache, cacheOnly);
      }
      const cacheByKey = new Map<
        string,
        { payload: string; updatedAt: number }
      >();
      for (const r of cacheRows) {
        if (typeof r.cache_key === "string" && typeof r.payload === "string") {
          cacheByKey.set(r.cache_key, {
            payload: r.payload,
            updatedAt: Number(r.updated_at ?? 0),
          });
        }
      }
      if (exchangePermitted) {
        const mcxRow = cacheByKey.get("indianapi:commodities:mcx");
        if (mcxRow) {
          liveQuotes = parseMcxQuotesFromBatchRow(
            mcxRow.payload,
            mcxRow.updatedAt,
            layout.ids,
            nowMs,
          );
        }
        sharedSparklines = extractOverviewSparklinesFromCache(cacheByKey);
      }
      batchSucceeded = true;
    }
  } catch {
    batchSucceeded = false;
  }
  if (!batchSucceeded) {
    const layoutPromise = getUserMarketLayout(subject);
    const marketQuotesPromise = layoutPromise.then(async ({ ids }) => {
      if (!exchangePermitted) return new Map<string, MarketQuote>();
      try {
        return await getMarketQuotes(ids, {
          includeSparkline: false,
          cacheOnly: true,
          concurrency: 4,
          timeoutMs: 4_800,
        });
      } catch {
        return new Map<string, MarketQuote>();
      }
    });
    const [fallbackLayout, fallbackRefs, fallbackQuotes] = await Promise.all([
      layoutPromise,
      (async () => {
        try {
          return overrideSnapshot ?? (await loadOfficialReferences(cacheOnly));
        } catch {
          return {
            asOf: now,
            quotes: [],
            fxHistory: [],
            yields: [],
            providers: [],
            disclosure: "",
            nextRefreshAfter: now,
          };
        }
      })(),
      marketQuotesPromise,
    ]);
    layout = fallbackLayout;
    references = fallbackRefs;
    liveQuotes = fallbackQuotes;
  }
  if (!references) {
    references = {
      asOf: now,
      quotes: [],
      fxHistory: [],
      yields: [],
      providers: [],
      disclosure: "",
      nextRefreshAfter: now,
    };
  }
  const allowedCatalog = DEFAULT_EIGHT_CARD_IDS.map((id) => {
    const i = registryInstrument(id);
    if (i) {
      return {
        id: i.id,
        label: i.label,
        name: i.name,
        market: i.market,
        assetClass: i.assetClass,
        currency: i.currency ?? "INR",
        mappingStatus: i.mappingStatus,
      };
    }
    return {
      id,
      label: id.split(":")[1] ?? id,
      name: id,
      market: id.split(":")[0] ?? "MCX",
      assetClass: "FUTURE",
      currency: "INR",
      mappingStatus: "VERIFIED_REGISTRY",
    };
  });
  return {
    asOf: new Date().toISOString(),
    layout,
    cards: buildMarketOverviewCards(
      layout.ids,
      references,
      [],
      new Map(),
      new Map(),
      sharedSparklines,
      liveQuotes,
      exchangePermitted,
    ),
    catalog: allowedCatalog,
    disclosure:
      "Official ECB FX, US Treasury yields, MCX INR commodities, and Nifty 50 daily close + volume history are served from D1 cache and refreshed automatically after NSE market close; NSE/BSE index endpoints are unavailable on the current IndianAPI plan.",
  };
}
