/**
 * Strategic Souls — D1-Only EOD Cache Reader for Soul Graveyard & Graveyard Echo.
 * HARD RULE: Reads EXCLUSIVELY from centralized Cloudflare D1 `market_data_cache`.
 * NEVER triggers live IndianAPI calls. Ready for Nifty 50 now and Nifty 500 with zero rewrite.
 */
import { NIFTY_50_BY_ID } from "../../../src/lib/nifty50-universe";

export type CachedDailyBar = {
  date: string;
  close: number;
  volume: number | null;
  high: number | null;
  low: number | null;
};

export type CapTier = "LARGE" | "MID" | "SMALL";
export type RegimeLabel = "BULL" | "CHOP" | "BEAR";
export type VolatilityState = "LOW" | "NORMAL" | "HIGH";

export type DailyMarketRegimeRow = {
  trade_date: string;
  benchmark_symbol: string;
  benchmark_close: number;
  universe_count: number;
  pct_above_50dma: number | null;
  pct_above_200dma: number | null;
  volatility_state: VolatilityState;
  regime_label: RegimeLabel;
  computed_at: string;
};

export function normalizeNseSymbol(raw: string): string {
  const trimmed = raw.trim().toUpperCase();
  const stripped = trimmed.includes(":") ? trimmed.split(":", 2)[1] : trimmed;
  return stripped.replace(/[^A-Z0-9&-]/g, "");
}

export function lookupUniverseMeta(rawSymbol: string): {
  symbol: string;
  canonicalId: string;
  name: string;
  sector: string;
  capTier: CapTier;
} {
  const symbol = normalizeNseSymbol(rawSymbol);
  const canonicalId = `NSE:${symbol}`;
  const meta = NIFTY_50_BY_ID.get(canonicalId);
  if (meta) {
    return {
      symbol: meta.symbol,
      canonicalId: meta.id,
      name: meta.name,
      sector: meta.sector.split("·")[0]?.trim() || meta.sector,
      capTier: "LARGE",
    };
  }
  return {
    symbol,
    canonicalId,
    name: symbol,
    sector: "Broad Market",
    capTier: "MID",
  };
}

function normalizeBarArray(raw: unknown): CachedDailyBar[] {
  if (!Array.isArray(raw)) return [];
  const byDate = new Map<string, CachedDailyBar>();
  for (const item of raw) {
    if (Array.isArray(item)) {
      const date = typeof item[0] === "string" ? item[0].slice(0, 10) : "";
      const close = Number(item[1]);
      const vol = item[2] === null || item[2] === undefined ? null : Number(item[2]);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(close) && close > 0) {
        byDate.set(date, {
          date,
          close,
          volume: vol !== null && Number.isFinite(vol) && vol >= 0 ? vol : null,
          high: null,
          low: null,
        });
      }
      continue;
    }
    if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>;
      const date = typeof obj.date === "string" ? obj.date.slice(0, 10) : "";
      const close = Number(obj.close);
      const vol = obj.volume === null || obj.volume === undefined ? null : Number(obj.volume);
      const high = obj.high === null || obj.high === undefined ? null : Number(obj.high);
      const low = obj.low === null || obj.low === undefined ? null : Number(obj.low);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(close) && close > 0) {
        byDate.set(date, {
          date,
          close,
          volume: vol !== null && Number.isFinite(vol) && vol >= 0 ? vol : null,
          high: high !== null && Number.isFinite(high) && high > 0 ? high : null,
          low: low !== null && Number.isFinite(low) && low > 0 ? low : null,
        });
      }
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export async function readCachedSymbolBarsFromD1(
  db: D1Database,
  rawSymbol: string,
): Promise<CachedDailyBar[]> {
  const symbol = normalizeNseSymbol(rawSymbol);
  if (!symbol) return [];
  const key = `indianapi:history:NSE:${symbol}:1d`;
  try {
    const row = await db
      .prepare("SELECT payload FROM market_data_cache WHERE cache_key = ? LIMIT 1")
      .bind(key)
      .first<{ payload: string }>();
    if (row?.payload) {
      const parsed = JSON.parse(row.payload) as { bars?: unknown };
      const bars = normalizeBarArray(parsed?.bars);
      if (bars.length > 0) return bars;
    }
  } catch {
    // Fall through to packed shard read
  }
  try {
    const shard = await db
      .prepare(
        "SELECT payload FROM market_data_cache WHERE cache_key = 'indianapi:nifty50_pack_full:0' LIMIT 1",
      )
      .first<{ payload: string }>();
    if (shard?.payload) {
      const parsed = JSON.parse(shard.payload) as {
        stocks?: Record<string, unknown>;
      };
      const tuples = parsed?.stocks?.[`NSE:${symbol}`];
      const bars = normalizeBarArray(tuples);
      if (bars.length > 0) return bars;
    }
  } catch {
    // Graceful empty return; never call live upstream
  }
  return [];
}

export async function readAllCachedUniverseBarsFromD1(
  db: D1Database,
): Promise<Map<string, CachedDailyBar[]>> {
  const out = new Map<string, CachedDailyBar[]>();
  try {
    const shard = await db
      .prepare(
        "SELECT payload FROM market_data_cache WHERE cache_key = 'indianapi:nifty50_pack_full:0' LIMIT 1",
      )
      .first<{ payload: string }>();
    if (shard?.payload) {
      const parsed = JSON.parse(shard.payload) as {
        stocks?: Record<string, unknown>;
      };
      if (parsed?.stocks && typeof parsed.stocks === "object") {
        for (const [id, tuples] of Object.entries(parsed.stocks)) {
          const sym = normalizeNseSymbol(id);
          const bars = normalizeBarArray(tuples);
          if (sym && bars.length > 0) out.set(sym, bars);
        }
      }
    }
  } catch {
    // Fall through to per-symbol history scan
  }
  if (out.size > 0) return out;

  try {
    const rows = await db
      .prepare(
        "SELECT symbol, payload FROM market_data_cache WHERE cache_key LIKE 'indianapi:history:NSE:%:1d' LIMIT 550",
      )
      .all<{ symbol: string; payload: string }>();
    for (const row of rows.results ?? []) {
      const sym = normalizeNseSymbol(row.symbol);
      if (!sym) continue;
      try {
        const parsed = JSON.parse(row.payload) as { bars?: unknown };
        const bars = normalizeBarArray(parsed?.bars);
        if (bars.length > 0) out.set(sym, bars);
      } catch {
        // Skip corrupt row
      }
    }
  } catch {
    // Return whatever was loaded safely
  }
  return out;
}

function smaAt(values: number[], endIdx: number, period: number): number | null {
  if (endIdx < period - 1) return null;
  let sum = 0;
  for (let i = endIdx - period + 1; i <= endIdx; i++) sum += values[i];
  return sum / period;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Computes honest daily market regime & equal-weight composite benchmark (`NIFTY50`)
 * strictly from D1 cached constituent close series (0 live IndianAPI calls, 0 fabricated index levels).
 */
export function computeMarketRegimeSeries(
  universeBars: Map<string, CachedDailyBar[]>,
  nowIso = new Date().toISOString(),
): DailyMarketRegimeRow[] {
  if (universeBars.size === 0) return [];

  // Precompute per-stock close map & rolling 50DMA/200DMA flags by date
  const allDatesSet = new Set<string>();
  const stockByDate = new Map<
    string,
    Map<string, { close: number; above50: boolean | null; above200: boolean | null; ret1d: number | null }>
  >();

  for (const [sym, bars] of universeBars.entries()) {
    const closes = bars.map((b) => b.close);
    const map = new Map<
      string,
      { close: number; above50: boolean | null; above200: boolean | null; ret1d: number | null }
    >();
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      allDatesSet.add(b.date);
      const sma50 = smaAt(closes, i, 50);
      const sma200 = smaAt(closes, i, 200);
      const ret1d =
        i > 0 && closes[i - 1] > 0 ? (b.close - closes[i - 1]) / closes[i - 1] : null;
      map.set(b.date, {
        close: b.close,
        above50: sma50 !== null ? b.close > sma50 : null,
        above200: sma200 !== null ? b.close > sma200 : null,
        ret1d,
      });
    }
    stockByDate.set(sym, map);
  }

  const dates = [...allDatesSet].sort((a, b) => a.localeCompare(b));
  const compositeCloses: number[] = [];
  const compositeReturns: number[] = [];
  let compositeLevel = 1000;
  const rows: DailyMarketRegimeRow[] = [];

  for (let dIdx = 0; dIdx < dates.length; dIdx++) {
    const date = dates[dIdx];
    let activeCount = 0;
    let retSum = 0;
    let retCount = 0;
    let above50Count = 0;
    let eligible50 = 0;
    let above200Count = 0;
    let eligible200 = 0;

    for (const map of stockByDate.values()) {
      const rec = map.get(date);
      if (!rec) continue;
      activeCount++;
      if (rec.ret1d !== null && Math.abs(rec.ret1d) < 0.35) {
        retSum += rec.ret1d;
        retCount++;
      }
      if (rec.above50 !== null) {
        eligible50++;
        if (rec.above50) above50Count++;
      }
      if (rec.above200 !== null) {
        eligible200++;
        if (rec.above200) above200Count++;
      }
    }

    if (activeCount === 0) continue;
    const avgDailyRet = retCount > 0 ? retSum / retCount : 0;
    if (compositeCloses.length > 0) {
      compositeLevel = compositeLevel * (1 + avgDailyRet);
    }
    compositeCloses.push(compositeLevel);
    compositeReturns.push(avgDailyRet);

    const cIdx = compositeCloses.length - 1;
    const benchSma200 = smaAt(compositeCloses, cIdx, 200);
    const benchSma50 = smaAt(compositeCloses, cIdx, 50);
    const benchRef = benchSma200 ?? benchSma50;
    const benchAboveLong = benchRef !== null ? compositeLevel > benchRef : null;
    const benchBelowLong = benchRef !== null ? compositeLevel < benchRef : null;

    const pct50 = eligible50 > 0 ? round2((above50Count / eligible50) * 100) : null;
    const pct200 = eligible200 > 0 ? round2((above200Count / eligible200) * 100) : null;

    // 20D realized volatility of composite daily returns
    let volState: VolatilityState = "NORMAL";
    if (compositeReturns.length >= 20) {
      const slice = compositeReturns.slice(-20);
      const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
      const variance =
        slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length;
      const annualizedPct = Math.sqrt(variance) * Math.sqrt(252) * 100;
      if (annualizedPct >= 22) volState = "HIGH";
      else if (annualizedPct <= 11) volState = "LOW";
    }

    let regime: RegimeLabel = "CHOP";
    if (pct50 !== null && pct50 >= 60 && benchAboveLong === true) {
      regime = "BULL";
    } else if (pct50 !== null && pct50 <= 35 && benchBelowLong === true) {
      regime = "BEAR";
    }

    rows.push({
      trade_date: date,
      benchmark_symbol: "NIFTY50",
      benchmark_close: round2(compositeLevel),
      universe_count: activeCount,
      pct_above_50dma: pct50,
      pct_above_200dma: pct200,
      volatility_state: volState,
      regime_label: regime,
      computed_at: nowIso,
    });
  }

  return rows;
}
