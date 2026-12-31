/**
 * Strategic Souls — Deterministic Pure-TS EOD Indicator Engine.
 * Precomputes daily technical metrics once per trading day for D1 `eod_indicators`.
 * Data honesty contract:
 * - IndianAPI `/historical_data` supplies Daily Close + Volume only (`ohlcComplete = 0`).
 * - When high/low are present on the trailing window, `atr14` uses Wilder True Range (`ohlcComplete = 1`).
 * - When high/low are absent, `atr14` computes Wilder 14D close-to-close range `|C_t - C_{t-1}|`
 *   (mathematically identical to TR when H=L=C) and explicitly sets `ohlcComplete = 0`.
 * - Missing inputs stay strictly `null` (never fabricated as 0).
 */

export interface EodBarInput {
  date: string;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  close: number;
  volume?: number | null;
}

export interface EodIndicatorRow {
  symbol: string;
  tradeDate: string;
  sector: string;
  close: number | null;
  prevClose: number | null;
  changePct: number | null;
  volume: number | null;
  ohlcComplete: 0 | 1;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  atr14: number | null;
  atrPct: number | null;
  volRatio20d: number | null;
  dist52wHighPct: number | null;
  rs5dVsNifty: number | null;
  rs20dVsNifty: number | null;
  updatedAt: string;
}

function cleanNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function posNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

function roundTo(v: number, digits = 4): number | null {
  if (!Number.isFinite(v)) return null;
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

export function computeEmaSeries(
  values: readonly number[],
  period: number,
): number | null {
  if (values.length < period || period < 1) return null;
  let ema = 0;
  for (let i = 0; i < period; i++) ema += values[i];
  ema /= period;
  const alpha = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = alpha * values[i] + (1 - alpha) * ema;
  }
  return Number.isFinite(ema) ? ema : null;
}

export function computeWilderRsi(
  closes: readonly number[],
  period = 14,
): number | null {
  if (closes.length < period + 1 || period < 2) return null;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) avgGain += diff;
    else avgLoss += -diff;
  }
  avgGain /= period;
  avgLoss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgGain === 0 && avgLoss === 0) return 50;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function computeWilderAtr(
  bars: readonly EodBarInput[],
  period = 14,
): { atr: number | null; ohlcComplete: 0 | 1 } {
  if (bars.length < period + 1 || period < 2) {
    return { atr: null, ohlcComplete: 0 };
  }
  const trailing = bars.slice(-(period + 1));
  const hasFullOhlc = trailing.every((b) => {
    const o = posNum(b.open);
    const h = posNum(b.high);
    const l = posNum(b.low);
    return o !== null && h !== null && l !== null && h >= l;
  });
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const prevClose = bars[i - 1].close;
    const cur = bars[i];
    if (hasFullOhlc) {
      const h = posNum(cur.high);
      const l = posNum(cur.low);
      if (h !== null && l !== null && h >= l) {
        trs.push(Math.max(h - l, Math.abs(h - prevClose), Math.abs(l - prevClose)));
        continue;
      }
    }
    trs.push(Math.abs(cur.close - prevClose));
  }
  if (trs.length < period) return { atr: null, ohlcComplete: hasFullOhlc ? 1 : 0 };
  let atr = 0;
  for (let i = 0; i < period; i++) atr += trs[i];
  atr /= period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return {
    atr: Number.isFinite(atr) ? atr : null,
    ohlcComplete: hasFullOhlc ? 1 : 0,
  };
}

export function computeVolRatio20d(bars: readonly EodBarInput[]): number | null {
  if (bars.length < 11) return null;
  const lastVol = posNum(bars[bars.length - 1]?.volume);
  if (lastVol === null) return null;
  const start = Math.max(0, bars.length - 21);
  const end = bars.length - 1;
  let sum = 0;
  let count = 0;
  for (let i = start; i < end; i++) {
    const v = posNum(bars[i]?.volume);
    if (v !== null) {
      sum += v;
      count++;
    }
  }
  const minRequired = Math.min(10, end - start);
  if (count < minRequired || sum <= 0) return null;
  const avg = sum / count;
  return avg > 0 ? lastVol / avg : null;
}

export function computeEqualWeightBenchmarkSeries(
  seriesBySymbol: ReadonlyMap<string, readonly EodBarInput[]>,
): Map<string, number> {
  const dailyReturns = new Map<string, number[]>();
  for (const bars of seriesBySymbol.values()) {
    const valid = bars
      .filter((b) => /^\d{4}-\d{2}-\d{2}/.test(b.date) && posNum(b.close) !== null)
      .map((b) => ({ date: b.date.slice(0, 10), close: b.close }))
      .sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 1; i < valid.length; i++) {
      const prev = valid[i - 1].close;
      const cur = valid[i].close;
      if (prev <= 0) continue;
      const ret = (cur - prev) / prev;
      if (!Number.isFinite(ret) || Math.abs(ret) > 0.5) continue;
      let list = dailyReturns.get(valid[i].date);
      if (!list) {
        list = [];
        dailyReturns.set(valid[i].date, list);
      }
      list.push(ret);
    }
  }
  const dates = [...dailyReturns.keys()].sort();
  const out = new Map<string, number>();
  let indexLevel = 100;
  for (const date of dates) {
    const rets = dailyReturns.get(date)!;
    if (rets.length === 0) continue;
    const meanRet = rets.reduce((acc, r) => acc + r, 0) / rets.length;
    indexLevel *= 1 + meanRet;
    const rounded = roundTo(indexLevel, 4);
    if (rounded !== null && rounded > 0) {
      out.set(date, rounded);
    }
  }
  return out;
}

function relativeStrengthPp(
  bars: readonly EodBarInput[],
  lookback: number,
  benchmarkByDate: ReadonlyMap<string, number> | undefined,
): number | null {
  if (!benchmarkByDate || bars.length <= lookback) return null;
  const latest = bars[bars.length - 1];
  const past = bars[bars.length - 1 - lookback];
  if (!latest || !past || past.close <= 0) return null;
  const latestBench = benchmarkByDate.get(latest.date.slice(0, 10));
  const pastBench = benchmarkByDate.get(past.date.slice(0, 10));
  if (
    latestBench === undefined ||
    pastBench === undefined ||
    pastBench <= 0
  ) {
    return null;
  }
  const stockRetPct = ((latest.close - past.close) / past.close) * 100;
  const benchRetPct = ((latestBench - pastBench) / pastBench) * 100;
  return roundTo(stockRetPct - benchRetPct, 2);
}

export function computeEodIndicatorsForSymbol(input: {
  symbol: string;
  sector: string;
  bars: readonly EodBarInput[];
  benchmarkByDate?: ReadonlyMap<string, number>;
  updatedAt?: string;
}): EodIndicatorRow | null {
  const deduped = new Map<string, EodBarInput>();
  for (const b of input.bars) {
    const day = typeof b.date === "string" ? b.date.slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    if (posNum(b.close) === null) continue;
    deduped.set(day, { ...b, date: day });
  }
  const sorted = [...deduped.values()].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  if (sorted.length === 0) return null;
  const last = sorted[sorted.length - 1];
  const prev = sorted.length >= 2 ? sorted[sorted.length - 2] : null;
  const closes = sorted.map((b) => b.close);
  const ema20Raw = computeEmaSeries(closes, 20);
  const ema50Raw = computeEmaSeries(closes, 50);
  const ema200Raw = computeEmaSeries(closes, 200);
  const rsi14Raw = computeWilderRsi(closes, 14);
  const { atr: atr14Raw, ohlcComplete } = computeWilderAtr(sorted, 14);
  const volRatioRaw = computeVolRatio20d(sorted);
  const window52w = sorted.slice(-252);
  let high52w = 0;
  if (window52w.length >= 20) {
    for (const b of window52w) {
      const candidate = posNum(b.high) ?? b.close;
      if (candidate > high52w) high52w = candidate;
    }
  }
  const dist52wHighPct =
    high52w > 0 ? roundTo(((last.close - high52w) / high52w) * 100, 2) : null;
  const changePct =
    prev && prev.close > 0
      ? roundTo(((last.close - prev.close) / prev.close) * 100, 2)
      : null;
  const atrPct =
    atr14Raw !== null && last.close > 0
      ? roundTo((atr14Raw / last.close) * 100, 2)
      : null;
  return {
    symbol: input.symbol,
    tradeDate: last.date,
    sector: input.sector || "Unclassified",
    close: roundTo(last.close, 4),
    prevClose: prev ? roundTo(prev.close, 4) : null,
    changePct,
    volume: cleanNum(last.volume) !== null && Number(last.volume) >= 0
      ? Math.round(Number(last.volume))
      : null,
    ohlcComplete,
    ema20: ema20Raw !== null ? roundTo(ema20Raw, 4) : null,
    ema50: ema50Raw !== null ? roundTo(ema50Raw, 4) : null,
    ema200: ema200Raw !== null ? roundTo(ema200Raw, 4) : null,
    rsi14: rsi14Raw !== null ? roundTo(rsi14Raw, 2) : null,
    atr14: atr14Raw !== null ? roundTo(atr14Raw, 4) : null,
    atrPct,
    volRatio20d: volRatioRaw !== null ? roundTo(volRatioRaw, 2) : null,
    dist52wHighPct,
    rs5dVsNifty: relativeStrengthPp(sorted, 5, input.benchmarkByDate),
    rs20dVsNifty: relativeStrengthPp(sorted, 20, input.benchmarkByDate),
    updatedAt: input.updatedAt ?? new Date().toISOString(),
  };
}
