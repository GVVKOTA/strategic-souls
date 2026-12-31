/**
 * Strategic Souls — Worker-Safe Single-Row Nifty 50 Packed Shard Evaluator (IndianAPI-Only).
 * Reads a single compact columnar daily Close+Volume row (`indianapi:nifty50_pack_*`)
 * so every scan costs strictly 1 D1 row read and never fabricates OHLC bars.
 */
import {
  compileFormula,
  evaluateScan,
  type Ast,
  type ScanDataset,
  type ScanObservation,
  type ScanReport,
  type ScanResult,
} from "../../engines/scan";
import {
  NIFTY50_FULL_SHARDS,
  NIFTY50_SHORT_SHARDS,
  readNifty50PackShard,
  type PackedCloseTuple,
  type PackedNifty50Tier,
} from "../../../src/lib/marketData";

function unpackTuplesToDataset(
  instrumentId: string,
  tuples: readonly PackedCloseTuple[],
  knownAtIso: string,
): ScanDataset {
  const observations: ScanObservation[] = [];
  for (let i = 0; i < tuples.length; i++) {
    const t = tuples[i];
    if (
      !t ||
      typeof t[0] !== "string" ||
      typeof t[1] !== "number" ||
      !Number.isFinite(t[1]) ||
      t[1] <= 0
    ) {
      continue;
    }
    const vol =
      typeof t[2] === "number" && Number.isFinite(t[2]) && t[2] >= 0
        ? t[2]
        : null;
    observations.push({
      eventAt: `${t[0].slice(0, 10)}T10:00:00.000Z`,
      knownAt: knownAtIso,
      close: t[1],
      ...(vol !== null ? { volume: vol } : {}),
    });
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

const RECURSIVE_IIR_FUNCTIONS = new Set([
  "ema",
  "rsi",
  "macd",
  "macdsignal",
  "macdhist",
  "atr",
  "adx",
  "plusdi",
  "minusdi",
  "supertrend",
  "supertrenddir",
]);

export function ruleUsesRecursiveIndicator(node: Ast): boolean {
  if (node.kind === "unary") return ruleUsesRecursiveIndicator(node.arg);
  if (node.kind === "binary") {
    return (
      ruleUsesRecursiveIndicator(node.left) ||
      ruleUsesRecursiveIndicator(node.right)
    );
  }
  if (node.kind === "call") {
    if (RECURSIVE_IIR_FUNCTIONS.has(node.name)) return true;
    return node.args.some(ruleUsesRecursiveIndicator);
  }
  return false;
}

export function selectPackedNifty50Tier(
  rules: readonly { ast: Ast }[],
  minimumBars: number,
): PackedNifty50Tier {
  if (minimumBars > 60) return "full";
  if (rules.some((r) => ruleUsesRecursiveIndicator(r.ast))) return "full";
  return "short";
}

export async function loadNifty50PackedDatasets(
  tier: PackedNifty50Tier = "full",
): Promise<{
  tier: PackedNifty50Tier;
  asOf: string;
  latestDate: string | null;
  datasets: ScanDataset[];
} | null> {
  const shardCount =
    tier === "short" ? NIFTY50_SHORT_SHARDS : NIFTY50_FULL_SHARDS;
  const asOf = new Date().toISOString();
  const datasets: ScanDataset[] = [];
  let latestDate: string | null = null;
  for (let s = 0; s < shardCount; s++) {
    const shard = await readNifty50PackShard(tier, s);
    if (!shard) continue;
    const knownAtIso = new Date(shard.updatedAt || Date.now()).toISOString();
    for (const [id, tuples] of Object.entries(shard.stocks)) {
      if (!Array.isArray(tuples) || tuples.length === 0) continue;
      const ds = unpackTuplesToDataset(id, tuples, knownAtIso);
      if (ds.observations.length === 0) continue;
      const lastDay = ds.observations[
        ds.observations.length - 1
      ]?.eventAt.slice(0, 10);
      if (lastDay && (!latestDate || lastDay > latestDate))
        latestDate = lastDay;
      datasets.push(ds);
    }
  }
  if (datasets.length === 0) return null;
  return { tier, asOf, latestDate, datasets };
}

export async function evaluateNifty50PackedScan(
  rules: readonly ReturnType<typeof compileFormula>[],
  options: {
    minimumBars: number;
    asOf?: string;
    includeResults?: boolean;
    allowedSymbols?: ReadonlySet<string>;
  },
): Promise<{
  tier: PackedNifty50Tier;
  asOf: string;
  latestDate: string | null;
  universeCount: number;
  memberIds: string[];
  reports: ScanReport[];
} | null> {
  if (rules.length === 0) return null;
  const tier: PackedNifty50Tier = selectPackedNifty50Tier(
    rules,
    options.minimumBars,
  );
  const shardCount =
    tier === "short" ? NIFTY50_SHORT_SHARDS : NIFTY50_FULL_SHARDS;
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

  for (let s = 0; s < shardCount; s++) {
    const shard = await readNifty50PackShard(tier, s);
    if (!shard) continue;
    const knownAtIso = new Date(shard.updatedAt || Date.now()).toISOString();
    const entries = Object.entries(shard.stocks);
    if (entries.length === 0) continue;

    const shardDatasets: ScanDataset[] = [];
    for (const [id, tuples] of entries) {
      if (
        options.allowedSymbols &&
        !options.allowedSymbols.has(id.toUpperCase())
      ) {
        continue;
      }
      if (!Array.isArray(tuples) || tuples.length === 0) continue;
      const ds = unpackTuplesToDataset(id, tuples, knownAtIso);
      if (ds.observations.length === 0) continue;
      memberIds.push(id);
      loadedStocks++;
      const lastDay = ds.observations[
        ds.observations.length - 1
      ]?.eventAt.slice(0, 10);
      if (lastDay && (!latestDate || lastDay > latestDate))
        latestDate = lastDay;
      shardDatasets.push(ds);
    }
    if (shardDatasets.length === 0) continue;

    for (let rIdx = 0; rIdx < rules.length; rIdx++) {
      const sub = evaluateScan(rules[rIdx], shardDatasets, asOf, {
        skipMetrics: !keepRows,
        lightweightFailMetrics: false,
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
