/**
 * Strategic Souls — Worker-Safe Streaming Nifty 500 Packed Shard Evaluator (IndianAPI-Only).
 * Streams compact columnar daily Close+Volume shards (`indianapi:nifty500_pack_*`)
 * so peak Cloudflare Worker RAM stays <20 MB and never fabricates OHLC bars.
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
  type PackedCloseTuple,
  type PackedNifty500Tier,
} from "../../../src/lib/marketData";

function unpackTuplesToDataset(
  instrumentId: string,
  tuples: readonly PackedCloseTuple[],
  knownAtIso: string,
): ScanDataset {
  const observations: ScanObservation[] = new Array(tuples.length);
  for (let i = 0; i < tuples.length; i++) {
    const t = tuples[i];
    observations[i] = {
      eventAt: `${t[0]}T10:00:00.000Z`,
      knownAt: knownAtIso,
      close: t[1],
      ...(t[2] !== null ? { volume: t[2] } : {}),
    };
  }
  return {
    instrumentId,
    currency: "INR",
    source: "IndianAPI · NSE Daily Close & Volume",
    frequency: "DAILY_CLOSE",
    permitted: true,
    observations,
    maxAgeMs: 14 * 86_400_000,
  };
}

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
  latestDate: string | null;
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
  let latestDate: string | null = null;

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
      const lastDay = tuples[tuples.length - 1]?.[0];
      if (lastDay && (!latestDate || lastDay > latestDate)) latestDate = lastDay;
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
    latestDate,
    universeCount: loadedStocks,
    memberIds,
    reports: accumulators,
  };
}
