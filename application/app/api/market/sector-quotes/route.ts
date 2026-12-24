import { HttpError } from "../../../../backend/middleware/security";
import { NSE_SECTOR_INDICES } from "../../../../backend/services/market-data/sectors-and-ecosystem";
import {
  getHistoricalOHLCV,
  getMarketQuotes,
  mapWithConcurrency,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const headers = {
    "Cache-Control": "public, max-age=60, stale-while-revalidate=120",
    "X-Content-Type-Options": "nosniff",
  };
  try {
    const params = new URL(request.url).searchParams;
    const period = params.get("period") ?? "1D";
    const sectorId = params.get("sector");

    if (period !== "1D") {
      if (period !== "1W" && period !== "1M" && period !== "YTD") {
        throw new HttpError(400, "Choose a sector and a historical period.");
      }
      const sector = NSE_SECTOR_INDICES.find((row) => row.id === sectorId);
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
          quality: hist.stale ? "STALE" : "PUBLISHED_EOD",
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
      ...new Set(
        NSE_SECTOR_INDICES.flatMap((sector) =>
          sector.constituents.map((stock) => stock.id),
        ),
      ),
    ];
    const quoteMap = await getMarketQuotes(constituentIds, { concurrency: 6 });
    const quotes = constituentIds.flatMap((id) => {
      const q = quoteMap.get(id);
      if (!q) return [];
      return [
        {
          id: q.id,
          value: q.price,
          pctChange: q.changePct,
          unit: q.currency,
          provider: q.source,
          timestamp: q.marketTimeUTC,
          quality: q.stale ? "STALE" : "PUBLISHED_EOD",
          latestDate: q.marketTimeUTC.slice(0, 10),
          volume: q.volume,
          change: q.change,
        },
      ];
    });
    return Response.json(
      {
        quotes,
        groups: [],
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
