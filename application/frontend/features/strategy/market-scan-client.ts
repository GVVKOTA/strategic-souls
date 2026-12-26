import { api } from "../../components/workspace/shared";
import { confirmedScanId } from "./scan-helpers";
import type { ResearchDefinition, ScanUniversePreset } from "../../../backend/services/research/research";
export type MarketScanCoverage = {
  selected: number;
  evaluated: number;
  matched?: number;
  unmatched?: number;
  insufficient: number;
  deniedOrFailed: number;
  deferred: number;
};
export type MarketScanProgress = {
  coverage?: MarketScanCoverage;
  results?: { matches?: number | null; unknown?: number | null };
  jobId?: string;
  id?: string;
  name?: string;
  interval?: ResearchDefinition["interval"];
  universePreset?: ScanUniversePreset;
  universeVersion?: string;
  redactionMode?: "NONE" | "DERIVED_ONLY" | "WITHHELD";
  state?: "QUEUED" | "RUNNING" | "COMPLETE" | "PARTIAL" | "FAILED" | "CANCELLED";
  progress?: number;
};
export type UniverseReadinessView = {
  universe: string;
  name?: string;
  source?: string;
  membership: {
    version: string;
    effectiveDate: string | null;
    expectedCount?: number;
    distinctCount?: number;
    count: number;
  } | null;
  scanReadiness?: { public?: boolean; signedIn: boolean };
  coverage?: {
    expected: number;
    mapped: number;
    loaded?: number;
    fetched: number;
    ready: number;
    eligible?: number;
    fresh?: number;
    stale: number;
    excluded?: number;
    unavailable: number;
    latestDate?: string | null;
    pct: number;
  };
  eligibleTimeframes?: string[];
  capabilities?: {
    dailyCloseAndVolume: boolean;
    ohlc: boolean;
    intraday: boolean;
  };
  rightsMode?: "DISPLAY_AND_DERIVED" | "DERIVED_ONLY" | "NONE";
  sourceQuality?: string;
  warming?: boolean;
  lastRefreshAt?: string | null;
  nextRefreshAt?: string | null;
  pausedUntil?: string | null;
  planBlocker?: string | null;
  quota?: {
    callsMade: number;
    estimatedRemaining: number;
    safetyFloorRemaining: number;
    usageEndpointSupported: boolean;
    circuitOpen: boolean;
    circuitOpenUntil: string | null;
    circuitReason: string | null;
  } | null;
  attribution?: { label: string; url: string } | null;
  status: string;
  reasonCode?: string | null;
  reason?: string;
};
// Match the server's four-hour job lifetime, with time for the final poll.
const POLL_LIMIT_MS = 4 * 60 * 60_000 + 60_000;
const SCAN_ENDPOINT = "/api/strategy/scan";
export class MarketScanStoppedError extends Error {
  constructor(public readonly state: "FAILED" | "CANCELLED") {
    super(state === "FAILED"
      ? "The scan could not save an eligible result. Your scan quota was not charged."
      : "Scan cancelled. Your scan quota was not charged.");
  }
}
export async function waitForMarketScan<T extends MarketScanProgress>(
  initial: T,
  signal: AbortSignal,
  update: (status: MarketScanProgress) => void,
) {
  let job: MarketScanProgress = initial;
  const jobId = initial.jobId;
  const started = performance.now();
  signal.throwIfAborted();
  while (job.state === "QUEUED" || job.state === "RUNNING") {
    if (!jobId) throw new Error("The active scan could not be confirmed.");
    if (performance.now() - started >= POLL_LIMIT_MS) {
      throw new Error("The scan is taking too long. Check your saved scans before trying again.");
    }
    update(job);
    await new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, 2500);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    job = await api<MarketScanProgress>(SCAN_ENDPOINT + "?jobId=" + encodeURIComponent(jobId), undefined, { signal });
    signal.throwIfAborted();
    if (job.jobId !== jobId) throw new Error("The active scan could not be confirmed.");
  }
  if (job.state === "FAILED" || job.state === "CANCELLED") throw new MarketScanStoppedError(job.state);
  const id = confirmedScanId(job);
  if (jobId) update(job);
  return { ...initial, ...job, id };
}
export function cancelMarketScan(jobId: string) {
  return api<MarketScanProgress>(SCAN_ENDPOINT, { action: "cancel", jobId });
}
export async function fetchActiveMarketScans(): Promise<MarketScanProgress[]> {
  const res = await api<{ jobs?: MarketScanProgress[] }>(SCAN_ENDPOINT);
  return Array.isArray(res.jobs) ? res.jobs : [];
}
export async function fetchUniverseReadiness(): Promise<UniverseReadinessView | null> {
  try {
    const res = await fetch("/api/strategy/universe", { credentials: "same-origin" });
    if (!res.ok) return null;
    return (await res.json()) as UniverseReadinessView;
  } catch {
    return null;
  }
}
