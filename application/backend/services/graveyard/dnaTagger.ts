/**
 * Strategic Souls — Deterministic 6-Factor Technical DNA Tagger.
 * Zero look-ahead (strictly bars <= scanDate). Handles close-only bars and <200-bar fallback honestly.
 */
import type {
  CachedDailyBar,
  CapTier,
  RegimeLabel,
} from "./eodCacheReader";

export type DnaTrend =
  | "STRONG_UPTREND"
  | "UPTREND"
  | "DOWNTREND"
  | "SIDEWAYS";
export type DnaMomentum = "EXTENDED" | "STRONG" | "OVERSOLD" | "NEUTRAL";
export type DnaVolume = "CLIMAX" | "EXPANSION" | "NORMAL" | "DRY";
export type DnaDataQuality = "FULL" | "PARTIAL";

export type SixFactorDna = {
  dna_regime: RegimeLabel;
  dna_trend: DnaTrend;
  dna_momentum: DnaMomentum;
  dna_volume: DnaVolume;
  dna_cap_tier: CapTier;
  dna_sector: string;
};

export type DnaMetricsSnapshot = {
  rsi14: number | null;
  pct_from_50dma: number | null;
  pct_from_200dma: number | null;
  ret_5d: number | null;
  ret_20d: number | null;
  vol_ratio_20d: number | null;
  data_quality: DnaDataQuality;
  bars_used: number;
};

export type TaggedDnaResult = {
  scanDate: string;
  entryPrice: number;
  dna: SixFactorDna;
  metrics: DnaMetricsSnapshot;
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function computeSma(values: readonly number[], period: number): number | null {
  if (values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i];
  return sum / period;
}

/** Wilder's RSI(14) computed deterministically on close prices. */
export function computeRsi14(closes: readonly number[]): number | null {
  const period = 14;
  if (closes.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += -diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return round2(100 - 100 / (1 + rs));
}

export function tagSixFactorDna(input: {
  bars: readonly CachedDailyBar[];
  scanDate: string;
  regime: RegimeLabel;
  capTier: CapTier;
  sector: string;
}): TaggedDnaResult | null {
  // Zero look-ahead guarantee: strictly slice bars on or before scanDate
  const eligible = input.bars
    .filter((b) => b.date <= input.scanDate && Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (eligible.length === 0) return null;

  const latest = eligible[eligible.length - 1];
  const closes = eligible.map((b) => b.close);
  const price = latest.close;

  const sma20 = computeSma(closes, 20);
  const sma50 = computeSma(closes, 50);
  const sma200 = computeSma(closes, 200);
  const rsi14 = computeRsi14(closes);

  const ret5d =
    closes.length > 5 && closes[closes.length - 6] > 0
      ? round2(((price - closes[closes.length - 6]) / closes[closes.length - 6]) * 100)
      : null;
  const ret20d =
    closes.length > 20 && closes[closes.length - 21] > 0
      ? round2(((price - closes[closes.length - 21]) / closes[closes.length - 21]) * 100)
      : null;

  const pctFrom50 =
    sma50 !== null && sma50 > 0 ? round2(((price - sma50) / sma50) * 100) : null;
  const pctFrom200 =
    sma200 !== null && sma200 > 0 ? round2(((price - sma200) / sma200) * 100) : null;

  // Volume ratio vs trailing 20D average (excluding or including latest cleanly on positive volumes)
  let volRatio20d: number | null = null;
  if (latest.volume !== null && latest.volume > 0) {
    const windowBars = eligible.slice(Math.max(0, eligible.length - 21), eligible.length - 1);
    const validVols = windowBars
      .map((b) => b.volume)
      .filter((v): v is number => v !== null && Number.isFinite(v) && v > 0);
    if (validVols.length >= 5) {
      const avgVol = validVols.reduce((a, b) => a + b, 0) / validVols.length;
      if (avgVol > 0) volRatio20d = round2(latest.volume / avgVol);
    }
  }

  const dataQuality: DnaDataQuality =
    eligible.length >= 200 && sma200 !== null && rsi14 !== null ? "FULL" : "PARTIAL";

  // 1. dna_trend (graceful <200-bar fallback to 50DMA/20DMA)
  let dnaTrend: DnaTrend = "SIDEWAYS";
  if (sma50 !== null && sma200 !== null) {
    if (price > sma50 && sma50 > sma200) dnaTrend = "STRONG_UPTREND";
    else if (price > sma200) dnaTrend = "UPTREND";
    else if (price < sma50 && price < sma200) dnaTrend = "DOWNTREND";
    else dnaTrend = "SIDEWAYS";
  } else if (sma50 !== null && sma20 !== null) {
    if (price > sma20 && sma20 > sma50) dnaTrend = "STRONG_UPTREND";
    else if (price > sma50) dnaTrend = "UPTREND";
    else if (price < sma20 && price < sma50) dnaTrend = "DOWNTREND";
    else dnaTrend = "SIDEWAYS";
  } else if (sma20 !== null) {
    if (price > sma20 * 1.01) dnaTrend = "UPTREND";
    else if (price < sma20 * 0.99) dnaTrend = "DOWNTREND";
    else dnaTrend = "SIDEWAYS";
  }

  // 2. dna_momentum
  let dnaMomentum: DnaMomentum = "NEUTRAL";
  if (
    (rsi14 !== null && rsi14 >= 70) ||
    (ret5d !== null && ret5d >= 10) ||
    (pctFrom50 !== null && pctFrom50 > 15)
  ) {
    dnaMomentum = "EXTENDED";
  } else if (
    rsi14 !== null &&
    rsi14 >= 58 &&
    rsi14 < 70 &&
    ret20d !== null &&
    ret20d > 0
  ) {
    dnaMomentum = "STRONG";
  } else if (
    (rsi14 !== null && rsi14 <= 32) ||
    (ret5d !== null && ret5d <= -8)
  ) {
    dnaMomentum = "OVERSOLD";
  }

  // 3. dna_volume
  let dnaVolume: DnaVolume = "NORMAL";
  if (volRatio20d !== null) {
    if (volRatio20d >= 2.5) dnaVolume = "CLIMAX";
    else if (volRatio20d >= 1.4) dnaVolume = "EXPANSION";
    else if (volRatio20d >= 0.7) dnaVolume = "NORMAL";
    else dnaVolume = "DRY";
  }

  return {
    scanDate: latest.date,
    entryPrice: round2(price),
    dna: {
      dna_regime: input.regime,
      dna_trend: dnaTrend,
      dna_momentum: dnaMomentum,
      dna_volume: dnaVolume,
      dna_cap_tier: input.capTier,
      dna_sector: input.sector,
    },
    metrics: {
      rsi14,
      pct_from_50dma: pctFrom50,
      pct_from_200dma: pctFrom200,
      ret_5d: ret5d,
      ret_20d: ret20d,
      vol_ratio_20d: volRatio20d,
      data_quality: dataQuality,
      bars_used: eligible.length,
    },
  };
}
