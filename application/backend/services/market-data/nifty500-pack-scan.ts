/**
 * Strategic Souls — Worker-Safe Streaming Nifty 500 Packed Shard Evaluator.
 * Streams compact columnar daily OHLCV shards (1 shard in RAM at a time) so peak
 * Cloudflare Worker memory stays well under 25 MB and never hits Error 1102.
 */
import {
  compileFormula,
  evaluateScan,
  type ScanDataset,
  type ScanObservation,
  type ScanReport,
  type ScanResult,
} from "../../engines/scan";
import {
  NIFTY500_FULL_SHARDS,
  NIFTY500_SHORT_SHARDS,
  readNifty500PackShard,
  type PackedBarTuple,
  type PackedNifty500Tier,
} from "../../../src/lib/marketData";

function unpackTuplesToDataset(
  instrumentId: string,
  tuples: readonly PackedBarTuple[],
  knownAtIso: string,
): ScanDataset {
  const observations: ScanObservation[] = new Array(tuples.length);
  for (let i = 0; i < tuples.length; i++) {
    const t = tuples[i];
    observations[i] = {
      eventAt: `${t[0]}T10:00:00.000Z`,
      knownAt: knownAtIso,
      open: t[1],
      high: t[2],
      low: t[3],
      close: t[4],
      ...(t[5] !== null ? { volume: t[5] } : {}),
    };
  }
  return {
    instrumentId,
    currency: "INR",
    source: "Yahoo Finance · Nifty 500",
    frequency: "DAILY",
    permitted: true,
    observations,
    maxAgeMs: 14 * 86_400_000,
  };
}

/**
 * Evaluates 1 or more compiled formulas in a single streaming pass over packed D1 shards.
 * Returns null if no packed shards exist yet so callers seamlessly fall back to researchUniverse().
 */
export async function evaluateNifty500PackedScan(
  rules: readonly ReturnType<typeof compileFormula>[],
  options: {
    minimumBars: number;
    asOf?: string;
    includeResults?: boolean;
  },
): Promise<{
  tier: PackedNifty500Tier;
  asOf: string;
  universeCount: number;
  memberIds: string[];
  reports: ScanReport[];
} | null> {
  if (rules.length === 0) return null;
  const tier: PackedNifty500Tier = options.minimumBars > 60 ? "full" : "short";
  const shardCount = tier === "short" ? NIFTY500_SHORT_SHARDS : NIFTY500_FULL_SHARDS;
  const asOf = options.asOf ?? new Date().toISOString();
  const keepRows = options.includeResults !== false;

  const accumulators = rules.map((r) => ({
    version: r.version,
    asOf,
    formula: r.formula,
    total: 0,
    eligible: 0,
    matches: 0,
    failed: 0,
    unknown: 0,
    results: [] as ScanResult[],
  }));

  const memberIds: string[] = [];
  let loadedStocks = 0;

  const processShard = (shard: Awaited<ReturnType<typeof readNifty500PackShard>>) => {
    if (!shard) return;
    const knownAtIso = new Date(shard.updatedAt || Date.now()).toISOString();
    const entries = Object.entries(shard.stocks);
    if (entries.length === 0) return;

    const shardDatasets: ScanDataset[] = [];
    for (const [id, tuples] of entries) {
      if (!Array.isArray(tuples) || tuples.length === 0) continue;
      memberIds.push(id);
      loadedStocks++;
      shardDatasets.push(unpackTuplesToDataset(id, tuples, knownAtIso));
    }
    if (shardDatasets.length === 0) return;

    for (let rIdx = 0; rIdx < rules.length; rIdx++) {
      const sub = evaluateScan(rules[rIdx], shardDatasets, asOf, {
        skipMetrics: !keepRows,
        lightweightFailMetrics: keepRows,
      });
      const acc = accumulators[rIdx];
      acc.total += sub.total;
      acc.eligible += sub.eligible;
      acc.matches += sub.matches;
      acc.failed += sub.failed;
      acc.unknown += sub.unknown;
      if (keepRows) {
        for (const row of sub.results) acc.results.push(row);
      }
    }
  };

  // Short tier (5 x ~375 KB = ~1.87 MB): fetch all 5 in parallel (1 D1 RTT) to keep live latency <1s.
  // Full tier (10 x ~580 KB): fetch in pairs of 2 (5 D1 RTTs) to keep peak Worker RAM well under limit.
  const parallelGroupSize = tier === "short" ? shardCount : 2;
  for (let start = 0; start < shardCount; start += parallelGroupSize) {
    const batchIndices: number[] = [];
    for (let s = start; s < Math.min(shardCount, start + parallelGroupSize); s++) {
      batchIndices.push(s);
    }
    const shards = await Promise.all(
      batchIndices.map((s) => readNifty500PackShard(tier, s)),
    );
    for (const shard of shards) {
      processShard(shard);
    }
  }

  if (loadedStocks === 0) return null;
  return {
    tier,
    asOf,
    universeCount: loadedStocks,
    memberIds,
    reports: accumulators,
  };
}
