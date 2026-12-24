import { HttpError } from "../../../../backend/middleware/security";
import {
  NSE_SECTOR_INDICES,
  type NseSectorIndex,
} from "../../../../backend/services/market-data/sectors-and-ecosystem";
import {
  getHistoricalOHLCV,
  getMarketQuotes,
  mapWithConcurrency,
  MARKET_REGISTRY,
  STARTER_SCAN_UNIVERSE,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";

function buildStarterSectorGroups(): NseSectorIndex[] {
  const bySector = new Map<string, { id: string; symbol: string; name: string; weightApproxNote: string }[]>();
  const starterSet = new Set(STARTER_SCAN_UNIVERSE);
  for (const entry of MARKET_REGISTRY) {
    if (entry.assetClass !== "EQUITY" || entry.exchange !== "NSE") continue;
    if (!starterSet.has(entry.id)) continue;
    const rawSector = (entry.sector || "NSE Equities").split("·")[0].trim();
    const list = bySector.get(rawSector) ?? [];
    list.push({
      id: entry.id,
      symbol: entry.symbol,
      name: entry.name.replace(/\s*\(NSE\)$/i, ""),
      weightApproxNote: "NSE Starter",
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
      description: `Equal-weighted NSE starter universe stocks in ${name}.`,
      reviewDate: today,
      sourceName: "Yahoo Finance · NSE Starter Universe",
      sourceUrl: "https://finance.yahoo.com/",
      constituents,
      macroDrivers: [],
    }));
}

export async function GET(request: Request) {
  const headers = {
    "Cache-Control": "public, max-age=60, stale-while-revalidate=120",
    "X-Content-Type-Options": "nosniff",
  };
  try {
    const params = new URL(request.url).searchParams;
    const period = params.get("period") ?? "1D";
    const sectorId = params.get("sector");
    const starterGroups = buildStarterSectorGroups();

    if (period !== "1D") {
      if (period !== "1W" && period !== "1M" && period !== "YTD") {
        throw new HttpError(400, "Choose a sector and a historical period.");
      }
      const sector = [...NSE_SECTOR_INDICES, ...starterGroups].find((row) => row.id === sectorId);
      if (!sector) {
        throw new HttpError(400, "Choose a sector and a historical period.");
      }
      const targetIds = sector.constituents.map((stock) => stock.id);
      const histories = await mapWithConcurrency(targetIds, 6, (id) =>
        getHistoricalOHLCV(id, "1d").catch(() => null),
      );
      const quotes = [];
      for (const hist of histories) {
        if (!hist || hist.bars.length < 2) continue;
        const latest = hist.bars.at(-1)!;
        const end = Date.parse(latest.date);
        const start =
          period === "YTD"
            ? `${latest.date.slice(0, 4)}-01-01`
            : new Date(end - (period === "1W" ? 7 : 31) * 86_400_000).toISOString().slice(0, 10);
        const base = hist.bars.findLast((bar) =>
          period === "YTD" ? bar.date < start : bar.date <= start,
        );
        if (!base || base.close <= 0 || latest.close <= 0) continue;
        quotes.push({
          id: hist.entry.id,
          value: latest.close,
          pctChange: Math.round(((latest.close / base.close - 1) * 100) * 100) / 100,
          unit: hist.entry.currency,
          provider: hist.source,
          timestamp: latest.timestampUTC,
          quality: hist.stale ? "STALE" : "DAILY_CLOSE",
          qualityLabel: hist.stale ? "Stale" : "Daily close",
          latestDate: latest.date,
          referenceDate: base.date,
          volume: latest.volume,
          change: Math.round((latest.close - base.close) * 100) / 100,
        });
      }
      return Response.json(
        {
          quotes,
          status: quotes.length ? null : "Historical coverage unavailable for this sector and period.",
        },
        { headers },
      );
    }

    const constituentIds = [
      ...new Set([
        ...NSE_SECTOR_INDICES.flatMap((sector) => sector.constituents.map((stock) => stock.id)),
        ...STARTER_SCAN_UNIVERSE,
      ]),
    ];
    const quoteMap = await getMarketQuotes(constituentIds, { concurrency: 6 });
    const quotes = constituentIds.flatMap((id) => {
      const q = quoteMap.get(id);
      if (!q) return [];
      const quality = q.stale ? "STALE" : q.isLive ? "LIVE" : q.marketState === "CLOSED" ? "CLOSED" : "DELAYED";
      const qualityLabel =
        quality === "LIVE"
          ? "Live"
          : quality === "DELAYED"
            ? "Delayed"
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
    return Response.json(
      {
        quotes,
        groups: starterGroups,
        industryQuotes: quotes,
        status: quotes.length > 0 ? null : "Sector quotes temporarily unavailable.",
      },
      { headers },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof HttpError ? error.message : "Sector quotes unavailable." },
      { status: error instanceof HttpError ? error.status : 503, headers },
    );
  }
}
