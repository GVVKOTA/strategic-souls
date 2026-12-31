import { getAuthenticatedUser } from "../../../../backend/auth/session";
import {
  buildPublicCacheHeaders,
  PRIVATE_NO_STORE_HEADERS,
  withPublicEdgeCache,
} from "../../../../backend/middleware/edge-cache";
import { HttpError } from "../../../../backend/middleware/security";
import {
  NSE_SECTOR_INDICES,
  type NseSectorIndex,
} from "../../../../backend/services/market-data/sectors-and-ecosystem";
import {
  canAccessExchangeMarketData,
  getHistoricalDailyPrices,
  getMarketQuotes,
  isPublicExchangeRedistributionEnabled,
  mapWithConcurrency,
  MARKET_REGISTRY,
  STARTER_SCAN_UNIVERSE,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";

function buildStarterSectorGroups(
  cachedIds?: ReadonlySet<string>,
): NseSectorIndex[] {
  const bySector = new Map<
    string,
    { id: string; symbol: string; name: string; weightApproxNote: string }[]
  >();
  const starterSet = new Set(STARTER_SCAN_UNIVERSE);
  for (const entry of MARKET_REGISTRY) {
    if (entry.assetClass !== "EQUITY" || entry.exchange !== "NSE") continue;
    if (!starterSet.has(entry.id)) continue;
    if (cachedIds && cachedIds.size > 0 && !cachedIds.has(entry.id)) continue;
    const rawSector = (entry.sector || "NSE Equities").split("·")[0].trim();
    const list = bySector.get(rawSector) ?? [];
    list.push({
      id: entry.id,
      symbol: entry.symbol,
      name: entry.name.replace(/\s*\(NSE\)$/i, ""),
      weightApproxNote: "NSE Core",
    });
    bySector.set(rawSector, list);
  }
  const today = new Date().toISOString().slice(0, 10);
  return [...bySector.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, constituents], idx) => ({
      groupType: "industry" as const,
      id: `STARTER:${idx}:${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`,
      indexSymbol: name.toUpperCase(),
      name,
      shortName: name,
      description: `Equal-weighted NSE stocks in ${name} from cached IndianAPI daily closes.`,
      reviewDate: today,
      sourceName: "IndianAPI · NSE Equities",
      sourceUrl: "https://indianapi.in/",
      constituents,
      macroDrivers: [],
    }));
}

const RECENT_CLOSED_SESSION_MAX_AGE_MS = 10 * 86_400_000;

function isRecentCompletedSession(
  isoDateOrTs: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!isoDateOrTs) return false;
  const ms = Date.parse(
    isoDateOrTs.includes("T") ? isoDateOrTs : `${isoDateOrTs}T10:00:00.000Z`,
  );
  return Number.isFinite(ms) && nowMs - ms <= RECENT_CLOSED_SESSION_MAX_AGE_MS;
}

export async function GET(request: Request) {
  const publicAllowed = isPublicExchangeRedistributionEnabled();
  const user = await getAuthenticatedUser(request).catch(() => null);
  const isPrivate = Boolean(user) && !publicAllowed;
  const headers = isPrivate
    ? PRIVATE_NO_STORE_HEADERS
    : buildPublicCacheHeaders(["eod-market"]);
  return await withPublicEdgeCache(
    request,
    { tags: ["eod-market"], isPrivate },
    async () => {
      try {
        const params = new URL(request.url).searchParams;
        const period = params.get("period") ?? "1D";
        const sectorId = params.get("sector");
        const starterGroups = buildStarterSectorGroups();
        if (!canAccessExchangeMarketData(Boolean(user)).allowed) {
          return Response.json(
            {
              quotes: [],
              groups: starterGroups,
              industryQuotes: [],
              status:
                "Sign in to view IndianAPI NSE sector quotes (public exchange redistribution is disabled).",
            },
            { headers: PRIVATE_NO_STORE_HEADERS },
          );
        }

    if (period !== "1D") {
      if (period !== "1W" && period !== "1M" && period !== "YTD") {
        throw new HttpError(400, "Choose a sector and a historical period.");
      }
      const sector = [...NSE_SECTOR_INDICES, ...starterGroups].find(
        (row) => row.id === sectorId,
      );
      if (!sector) {
        throw new HttpError(400, "Choose a sector and a historical period.");
      }
      const targetIds = sector.constituents.map((stock) => stock.id);
      const histories = await mapWithConcurrency(targetIds, 6, (id) =>
        getHistoricalDailyPrices(id, "1d", { cacheOnly: true }).catch(
          () => null,
        ),
      );
      const quotes = [];
      for (const hist of histories) {
        if (!hist || hist.bars.length < 2) continue;
        const latest = hist.bars.at(-1)!;
        const end = Date.parse(latest.date);
        const start =
          period === "YTD"
            ? `${latest.date.slice(0, 4)}-01-01`
            : new Date(end - (period === "1W" ? 7 : 31) * 86_400_000)
                .toISOString()
                .slice(0, 10);
        const base = hist.bars.findLast((bar) =>
          period === "YTD" ? bar.date < start : bar.date <= start,
        );
        if (!base || base.close <= 0 || latest.close <= 0) continue;
        const recentSession = isRecentCompletedSession(latest.date);
        quotes.push({
          id: hist.entry.id,
          value: latest.close,
          pctChange:
            Math.round((latest.close / base.close - 1) * 100 * 100) / 100,
          unit: hist.entry.currency,
          provider: hist.source,
          timestamp: latest.timestampUTC,
          quality: hist.stale && !recentSession ? "STALE" : "DAILY_CLOSE",
          qualityLabel: hist.stale && !recentSession ? "Stale" : "Daily close",
          latestDate: latest.date,
          referenceDate: base.date,
          volume: latest.volume,
          change: Math.round((latest.close - base.close) * 100) / 100,
        });
      }
      return Response.json(
        {
          quotes,
          status: quotes.length
            ? null
            : "Cached IndianAPI historical coverage is unavailable for this sector and period.",
        },
        { headers },
      );
    }

    const constituentIds = [
      ...new Set([
        ...NSE_SECTOR_INDICES.flatMap((sector) =>
          sector.constituents.map((stock) => stock.id),
        ),
        ...STARTER_SCAN_UNIVERSE,
      ]),
    ];
    // Read strictly from cached IndianAPI D1 rows so opening Sector Heatmap never burns 50+ API credits.
    const quoteMap = await getMarketQuotes(constituentIds, {
      cacheOnly: true,
      concurrency: 6,
    });
    const nowMs = Date.now();
    const quotes = constituentIds.flatMap((id) => {
      const q = quoteMap.get(id);
      if (!q) return [];
      const marketClosed =
        q.marketState === "CLOSED" || q.marketState === "HOLIDAY";
      const recentCompleted = isRecentCompletedSession(q.marketTimeUTC, nowMs);
      const quality =
        q.stale && !(recentCompleted && (marketClosed || !q.isLive))
          ? "STALE"
          : q.isLive
            ? "LIVE"
            : marketClosed
              ? "CLOSED"
              : "DAILY_CLOSE";
      const qualityLabel =
        quality === "LIVE"
          ? "Live"
          : quality === "DAILY_CLOSE"
            ? "Daily close"
            : quality === "CLOSED"
              ? "Last close"
              : "Stale";
      return [
        {
          id: q.id,
          value: q.price,
          pctChange: q.changePct,
          unit: q.currency,
          provider: q.source,
          timestamp: q.marketTimeUTC,
          quality,
          qualityLabel,
          isLive: q.isLive,
          marketState: q.marketState,
          latestDate: q.marketTimeUTC.slice(0, 10),
          referenceDate: q.previousClose !== null ? "prev-close" : null,
          volume: q.volume,
          change: q.change,
        },
      ];
    });
    const cachedStarterGroups = buildStarterSectorGroups(
      new Set(quotes.map((q) => q.id)),
    );
    return Response.json(
      {
        quotes,
        groups:
          cachedStarterGroups.length > 0 ? cachedStarterGroups : starterGroups,
        industryQuotes: quotes,
        status:
          quotes.length > 0
            ? null
            : "No cached IndianAPI Nifty 50 quotes available yet. Automated daily refresh is pending.",
      },
      { headers },
    );
      } catch (error) {
        return Response.json(
          {
            error:
              error instanceof HttpError
                ? error.message
                : "Sector quotes unavailable.",
          },
          {
            status: error instanceof HttpError ? error.status : 503,
            headers: PRIVATE_NO_STORE_HEADERS,
          },
        );
      }
    },
  );
}
