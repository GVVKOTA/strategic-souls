import { projectResearchSnapshot } from "./scan-projection";
import { archivalScanRows } from "./scan-retention";
import { database } from "../../../database/queries/repository";
import { digest } from "../../engines/engine";
import {
  compileFormula,
  computeScanMetrics,
  evaluateScan,
  requiredScanBars,
  type ScanReport,
  type ScanResult,
} from "../../engines/scan";
import {
  matchDrawnPattern,
  validateStrokePoints,
  type DrawPoint,
  type DrawScanReport,
} from "../../engines/pattern-draw";
import { HttpError } from "../../middleware/security";
import type { SharedErrorCode } from "../market-data/data-types";
import { ScanActionError } from "./scan-error";
export { ScanActionError } from "./scan-error";
import {
  researchUniverse,
  type ResearchUniverse,
} from "../market-data/data-service";
import { EXPLICIT_SCOPE_VERSION, niftyUniverse, niftyUniverseRightsActive } from "../market-data/nifty-500";
import {
  canScanExchange,
  scanScopeInstruments,
  sharedUniverseReadiness,
} from "../market-data/shared-history";
import {
  historyWindowForInterval,
  isIntradayInterval,
} from "../market-data/timeframes";
import {
  isScanUniversePreset,
  MAX_SCAN_INSTRUMENTS,
  scanUniverseForPreset,
  validateResearch,
  validateScanRequestScope,
  type ResearchDefinition,
} from "./research";
import {
  getScanQuotaSummary,
  istCalendarDay,
  releaseScanReservation,
  reserveScanSlot,
  type ScanQuotaTier,
} from "./scan-quota";
import {
  buildReproducibilityRecord,
  persistScanLineage,
  type RerunMode,
} from "./reproducible-research";
import {
  captureFrozenSoulMemory,
  computeRuleSignature,
  inferSignalDirection,
  rankMatchesWithSoulMemory,
  recordCompletedScanObservations,
} from "./soul-memory";

const DEFAULT_BATCH_SIZE = 50;
const JOB_MS = 4 * 60 * 60_000;
const WORKER_LEASE_MS = 60_000;
const MAX_ATTEMPTS = 3;
const MAX_ACTIVE_JOBS_PER_USER = 3;
const ACTIVE_JOB_COUNT = `SELECT count(*) AS n FROM x78_market_scan_jobs
  WHERE subject=? AND state IN ('QUEUED','RUNNING') AND deadline>?`;

function activeJobLimitError() {
  return new HttpError(
    429,
    `You already have ${MAX_ACTIVE_JOBS_PER_USER} active market scans in progress. Wait for one to finish or cancel an active scan before starting another.`,
  );
}

type Input = {
  definition: ResearchDefinition;
  origin: "CLASSIC" | "BUILD" | "DISCOVER" | "DRAW";
  draw?: { points: DrawPoint[]; windowBars: number; minPatternFit: number };
  referenceSnapshot?: ResearchUniverse;
  rerunOfScanId?: string;
  rerunMode?: RerunMode;
};
type State = "QUEUED" | "RUNNING" | "COMPLETE" | "PARTIAL" | "FAILED" | "CANCELLED";
type Job = {
  id: string;
  subject: string;
  request_key: string;
  reservation_id: string;
  request_digest: string;
  universe_version: string;
  input: string;
  cutoff: string;
  deadline: string;
  state: State;
  cursor: number;
  evaluated: number;
  selected_count: number;
  scope_members: string | null;
  coverage: string | null;
  lease: string | null;
  attempts: number;
  scan_id: string | null;
};
type Classification = "matched" | "unmatched" | "insufficient" | "deniedOrFailed" | "deferred";
type Coverage = Record<Classification, number> & { selected: number; evaluated: number };
type Outcome = ScanResult & { patternFit?: number; classification?: Classification };
type Batch = { rows: Outcome[]; lineage: ResearchUniverse["lineage"]; drawReport?: DrawScanReport };

const startingCoverage = (selected: number): Coverage => ({
  selected,
  evaluated: 0,
  matched: 0,
  unmatched: 0,
  insufficient: 0,
  deniedOrFailed: 0,
  deferred: selected,
});

function recordCoverage(coverage: Coverage, rows: Outcome[]): Coverage {
  const next = { ...coverage };
  for (const row of rows) {
    const group =
      row.classification ??
      (row.status === "PASS" ? "matched" : row.status === "FAIL" ? "unmatched" : "insufficient");
    if (group !== "deferred") next[group]++;
  }
  next.evaluated = next.matched + next.unmatched;
  next.deferred = next.selected - next.evaluated - next.insufficient - next.deniedOrFailed;
  return next;
}

async function jobStatus(job: Job) {
  const coverage: Coverage = job.coverage ? JSON.parse(job.coverage) : startingCoverage(job.selected_count);
  const { matched, unmatched, ...counts } = coverage;
  let derivedVisible = false;
  let redactionMode: "NONE" | "DERIVED_ONLY" | "WITHHELD" = "NONE";
  if (job.scan_id) {
    const record = await database()
      .prepare("SELECT payload FROM x1_scans WHERE id=? AND subject=?")
      .bind(job.scan_id, job.subject)
      .first<{ payload: string }>();
    if (record) {
      const view = await projectResearchSnapshot(JSON.parse(record.payload), false);
      derivedVisible = view.redaction.derivedInstrumentIds.length === 0;
      redactionMode = !view.redaction.applied
        ? "NONE"
        : derivedVisible
          ? "DERIVED_ONLY"
          : "WITHHELD";
    }
  }
  const processed = Math.max(0, coverage.selected - coverage.deferred);
  const unavailable = coverage.insufficient + coverage.deniedOrFailed;
  return {
    jobId: job.id,
    state: job.state,
    universeVersion: job.universe_version,
    cutoff: job.cutoff,
    redactionMode,
    progress: coverage.selected > 0
      ? Math.round((processed * 100) / coverage.selected)
      : 100,
    coverage: {
      ...counts,
      requested: coverage.selected,
      eligible: coverage.evaluated,
      processed,
      unavailable,
      ...(derivedVisible ? { matched, unmatched, nonmatched: unmatched } : {}),
    },
    ...(job.scan_id ? { id: job.scan_id } : {}),
  };
}

function parseInput(raw: Record<string, unknown>): Input {
  const chosen = raw.universePreset ?? (raw.universe === "NIFTY_500" ? "NIFTY_500" : "MARKET");
  if (!isScanUniversePreset(chosen)) throw new HttpError(400, "Choose a supported scan scope.");
  const definitionInput = {
    ...raw,
    universe: scanUniverseForPreset(chosen),
    universePreset: chosen,
    watchlistId: chosen === "MY_WATCHLIST" ? raw.watchlistId : undefined,
    customCsv: undefined,
    partialPolicy: raw.partialPolicy ?? "ALLOW_UNKNOWN",
  };
  try {
    validateScanRequestScope(raw);
    if (chosen === "CUSTOM_CSV") throw new Error("Use the private CSV research workflow.");
    if (raw.action === "run-draw-scan") {
      if (!Array.isArray(raw.strokePoints) || raw.strokePoints.length > 400)
        throw new Error("Draw a shape or choose a pattern template.");
      const points = validateStrokePoints(raw.strokePoints as DrawPoint[]);
      const windowBars = Number(raw.windowBars ?? 20);
      const minPatternFit = Number(raw.minPatternFit ?? 75);
      if (
        !Number.isInteger(windowBars) || windowBars < 8 || windowBars > 60 ||
        !Number.isFinite(minPatternFit) || minPatternFit < 35 || minPatternFit > 95
      )
        throw new Error("Use an 8–60 bar lookback and 35–95% similarity.");
      const definition = validateResearch({
        ...definitionInput,
        mode: "ADVANCED",
        formula: "close > 0",
        outcome: { family: "POSITIVE_RETURN", horizon: 10, threshold: 0, target: 5, stop: 3, costBps: 0 },
      });
      matchDrawnPattern(points, [], { windowBars, minPatternFit });
      return { definition, origin: "DRAW", draw: { points, windowBars, minPatternFit } };
    }
    const definition = validateResearch(definitionInput);
    const rerunOfScanId =
      typeof raw.rerunOfScanId === "string" && /^[a-zA-Z0-9_-]{8,80}$/.test(raw.rerunOfScanId)
        ? raw.rerunOfScanId
        : undefined;
    const rerunMode: RerunMode | undefined =
      raw.rerunMode === "RERUN_LATEST" || raw.rerunMode === "REPRODUCE_ORIGINAL"
        ? raw.rerunMode
        : rerunOfScanId
          ? "RERUN_LATEST"
          : undefined;
    const origin =
      definition.mode === "SIMPLE"
        ? "CLASSIC"
        : raw.origin === "DISCOVER"
          ? "DISCOVER"
          : "BUILD";
    return {
      definition,
      origin,
      ...(rerunOfScanId ? { rerunOfScanId, rerunMode } : {}),
    };
  } catch (err) {
    throw new HttpError(400, (err as Error).message);
  }
}

async function resolveScope(subject: string, definition: ResearchDefinition) {
  const preset = definition.universePreset ?? "MARKET";
  if (preset === "NIFTY_500") {
    const universe = await niftyUniverse();
    if (!universe) {
      throw new ScanActionError(
        503,
        "The authorized Nifty 500 constituent snapshot is not yet imported on this deployment. No scan allowance was used.",
        "NIFTY_UNIVERSE_UNAVAILABLE",
        false,
      );
    }
    const constituentIds = universe.constituents.map((row) => row.id);
    const requested = new Set(definition.instrumentIds.map((id) => id.toUpperCase()));
    const members = requested.size ? constituentIds.filter((id) => requested.has(id)) : constituentIds;
    if (requested.size && members.length !== requested.size) {
      throw new HttpError(422, "Every requested instrument must belong to the authorized Nifty 500 snapshot. No scan allowance was used.");
    }
    return {
      version: universe.version,
      members,
      storeExplicitMembers: requested.size > 0,
    };
  }
  if (preset === "MARKET" && definition.instrumentIds.length === 0) {
    // Unified default Markets scope (R06): Nifty 500 default equity universe + all active
    // authorized compatible instruments (indices, MCX/global futures, equities) deduplicated
    // by canonical uppercase ID within the 1,000-instrument execution budget.
    const [universe, authorizedExtra] = await Promise.all([
      niftyUniverse().catch(() => null),
      scanScopeInstruments("MARKET", definition.interval),
    ]);
    const niftyIds = universe ? universe.constituents.map((row) => row.id) : [];
    const unified = [...new Set([...niftyIds, ...authorizedExtra].map((id) => id.trim().toUpperCase()).filter(Boolean))];
    if (!unified.length) {
      throw new ScanActionError(
        503,
        "The authorized Nifty 500 constituent snapshot is not yet imported on this deployment. No scan allowance was used.",
        "NIFTY_UNIVERSE_UNAVAILABLE",
        false,
      );
    }
    checkScopeBudget(unified);
    const pureNifty =
      !!universe &&
      unified.length === niftyIds.length &&
      unified.every((id, idx) => id === niftyIds[idx]);
    return {
      version: universe ? universe.version : EXPLICIT_SCOPE_VERSION,
      members: pureNifty ? niftyIds : unified.sort(),
      storeExplicitMembers: !pureNifty,
    };
  }
  let members: string[];
  if (preset === "MY_WATCHLIST") {
    const list = await database()
      .prepare(
        "SELECT payload FROM x1_records WHERE subject=? AND kind='watchlist' AND archived=0 AND (? IS NULL OR id=?) ORDER BY created_at,id LIMIT 1",
      )
      .bind(subject, definition.watchlistId ?? null, definition.watchlistId ?? null)
      .first<{ payload: string }>();
    if (!list && definition.watchlistId) throw new HttpError(404, "Watchlist not found.");
    const items = list ? JSON.parse(list.payload).items : [];
    members = Array.isArray(items)
      ? items.filter((id: unknown): id is string =>
          typeof id === "string" && /^[A-Z0-9]+:[A-Z0-9._&^-]{1,60}$/.test(id),
        )
      : [];
    if (definition.instrumentIds.length) {
      const selected = new Set(definition.instrumentIds.map((id) => id.toUpperCase()));
      members = [...new Set(members)].filter((id) => selected.has(id));
      if (members.length !== selected.size) {
        throw new HttpError(422, "Every requested instrument must belong to the selected watchlist. No scan allowance was used.");
      }
    }
  } else if (definition.instrumentIds.length > 0) {
    members = definition.instrumentIds;
  } else {
    members = await scanScopeInstruments(preset, definition.interval);
  }
  members = [...new Set(members)].sort();
  if (!members.length) {
    throw new ScanActionError(
      422,
      preset === "MY_WATCHLIST"
        ? "Your selected watchlist is empty. Add at least one instrument before scanning. Your scan quota was not charged."
        : "No eligible instruments are mapped to this scope. Your scan quota was not charged.",
      "MISSING_PERMISSION",
      false,
    );
  }
  checkScopeBudget(members);
  return { version: EXPLICIT_SCOPE_VERSION, members, storeExplicitMembers: true };
}

function checkScopeBudget(members: readonly string[]) {
  if (members.length > MAX_SCAN_INSTRUMENTS) {
    throw new HttpError(422, "This scope exceeds the supported 1,000-instrument budget. Choose a smaller scope. No scan allowance was used.");
  }
}

async function assertExchangeHistory(definition: ResearchDefinition, members: string[]) {
  if (members.some((id) => !id.startsWith("ECB:")) && await canScanExchange(definition.interval, members)) return;
  const readiness = await sharedUniverseReadiness();
  const intraday = isIntradayInterval(definition.interval);
  const intervalSupported = readiness.eligibleIntervals.includes(definition.interval);
  if (intraday && readiness.eligibleIntervals.length > 0 && !intervalSupported) {
    throw new ScanActionError(
      422,
      `Intraday ${definition.interval} candles are not supported by the active shared market-data feed. Choose 24H (Daily). Your scan quota was not charged.`,
      "INTRADAY_NOT_SUPPORTED",
      false,
    );
  }
  const warming = intraday && intervalSupported && readiness.status === "READY";
  const code: SharedErrorCode = warming
    ? "PENDING_INITIAL_INGEST"
    : readiness.reasonCode ?? (readiness.status === "READY" ? "INSUFFICIENT_HISTORY" : "MISSING_PERMISSION");
  const retryable = code === "PENDING_INITIAL_INGEST" || code === "PROVIDER_RATE_LIMITED" || code === "SOURCE_DELAYED";
  const reason = warming
    ? `Intraday ${definition.interval} snapshots are still warming for this universe. Retry shortly.`
    : readiness.status === "READY"
      ? "Completed, entitled history is unavailable for the selected instruments and timeframe."
      : readiness.reason;
  throw new ScanActionError(503, `${reason} No scan allowance was used.`, code, retryable, {
    coverage: readiness.coverage,
    status: readiness.status,
    pausedUntil: readiness.pausedUntil,
  });
}

export async function preflightNiftyScan(subject: string, raw: Record<string, unknown>) {
  const input = parseInput(raw);
  const { definition } = input;
  if (definition.universePreset !== "NIFTY_500") throw new HttpError(400, "Choose the Nifty 500 scope.");
  const scope = await resolveScope(subject, definition);
  await assertExchangeHistory(definition, scope.members);
  const rule = compileFormula(definition.formula);
  const quota = await getScanQuotaSummary(database(), subject);
  const allowance = input.origin === "CLASSIC" ? quota.classic : quota.advanced;
  return {
    preflight: {
      check: "CACHED_HISTORY_AVAILABLE",
      universeVersion: scope.version,
      requested: scope.members.length,
      timeframe: definition.interval,
      partialPolicy: definition.partialPolicy,
      eligible: null,
      minimumBars: requiredScanBars(rule.ast),
      requiredFields: rule.dependencies,
      quotaRemaining: allowance.remaining,
      blocked: allowance.remaining === 0,
      reason: allowance.remaining === 0
        ? "Your scan allowance is in use or exhausted. No scan allowance was used."
        : "Entitled cached history exists in the selected scope. Rule coverage is determined during the scan.",
    },
  };
}

export async function submitMarketScan(subject: string, raw: Record<string, unknown>) {
  const requestKey = raw.requestId;
  if (typeof requestKey !== "string" || !/^[a-zA-Z0-9_-]{16,80}$/.test(requestKey))
    throw new HttpError(400, "Stable request ID required.");
  const input = parseInput(raw);
  const signature = await digest(input);
  const db = database();
  const prior = () =>
    db
      .prepare("SELECT * FROM x78_market_scan_jobs WHERE subject=? AND request_key=?")
      .bind(subject, requestKey)
      .first<Job>();
  const confirm = (job: Job) => {
    if (job.request_digest !== signature)
      throw new HttpError(409, "This request ID belongs to a different scan.");
    return jobStatus(job);
  };
  const existing = await prior();
  if (existing) return confirm(existing);

  const activeCountRow = await db
    .prepare(ACTIVE_JOB_COUNT)
    .bind(subject, new Date().toISOString())
    .first<{ n: number }>();
  if (Number(activeCountRow?.n ?? 0) >= MAX_ACTIVE_JOBS_PER_USER) {
    const winner = await prior();
    if (winner) return confirm(winner);
    throw activeJobLimitError();
  }

  const scope = await resolveScope(subject, input.definition);
  const isIntraday = isIntradayInterval(input.definition.interval);

  const refInterval = !isIntraday;
  const referenceIds = refInterval ? scope.members.filter((id) => id.startsWith("ECB:")) : [];
  const allowsReference = referenceIds.length > 0;
  const hasExchange = scope.members.some((id) => !id.startsWith("ECB:"));
  if (!allowsReference) await assertExchangeHistory(input.definition, scope.members);

  const tier: ScanQuotaTier = input.origin === "CLASSIC" ? "CLASSIC" : "ADVANCED";
  try {
    const reservation = await reserveScanSlot(db, subject, tier, requestKey);
    if (reservation.reusedCompletedScanId)
      throw new HttpError(409, "This request ID belongs to a previous scan.");
    try {
      if (allowsReference) {
        const source = await researchUniverse(subject, {
          provider: "ECB",
          instrumentIds: referenceIds,
          limit: referenceIds.length,
          interval: input.definition.interval,
        });
        input.referenceSnapshot = source;
        if (!hasExchange && !source.datasets.length)
          throw new ScanActionError(
            503,
            "Completed ECB history is unavailable. Your scan quota was not charged.",
            "TRANSIENT_FAILURE",
            true,
          );
      }
      const acceptedInput = JSON.stringify(input);
      if (new TextEncoder().encode(acceptedInput).byteLength > 1_300_000)
        throw new HttpError(413, "The reference snapshot exceeds the scan storage limit. Choose fewer assets.");
      const cutoff = new Date().toISOString();
      const deadline = new Date(Date.parse(cutoff) + JOB_MS).toISOString();
      const id = crypto.randomUUID();
      const holdUntil = new Date(Date.parse(deadline) + 86_400_000).toISOString();
      const [queued] = await db.batch([
        db
          .prepare(
            `INSERT INTO x78_market_scan_jobs
             (id,subject,request_key,request_digest,reservation_id,universe_version,input,cutoff,deadline,scope_members,selected_count,state)
             SELECT ?,?,?,?,?,?,?,?,?,?,?,'QUEUED' WHERE EXISTS
               (SELECT 1 FROM x51_scan_reservations WHERE id=? AND state='RESERVED' AND lease_expires_at>=?)
               AND (${ACTIVE_JOB_COUNT}) < ?`,
          )
          .bind(
            id,
            subject,
            requestKey,
            signature,
            reservation.id,
            scope.version,
            acceptedInput,
            cutoff,
            deadline,
            scope.storeExplicitMembers ? JSON.stringify(scope.members) : null,
            scope.members.length,
            reservation.id,
            cutoff,
            subject,
            cutoff,
            MAX_ACTIVE_JOBS_PER_USER,
          ),
        db
          .prepare(
            `UPDATE x51_scan_reservations SET lease_expires_at=?
             WHERE id=? AND EXISTS (SELECT 1 FROM x78_market_scan_jobs WHERE id=?)`,
          )
          .bind(holdUntil, reservation.id, id),
      ]);
      if (!queued.meta.changes) {
        const reserved = await db.prepare(
          "SELECT 1 FROM x51_scan_reservations WHERE id=? AND state='RESERVED' AND lease_expires_at>=?",
        ).bind(reservation.id, cutoff).first();
        if (reserved) throw activeJobLimitError();
        throw new HttpError(409, "The scan reservation expired. Retry the request.");
      }
      return {
        jobId: id,
        state: "QUEUED" as const,
        universeVersion: scope.version,
        redactionMode: "NONE" as const,
        progress: 0,
        coverage: startingCoverage(scope.members.length),
      };
    } catch (err) {
      const committed = await prior();
      if (committed) return confirm(committed);
      await releaseScanReservation(db, reservation.id, subject);
      throw err;
    }
  } catch (err) {
    const winner = await prior();
    if (winner) return confirm(winner);
    throw err;
  }
}

export async function marketScanStatus(subject: string, id: unknown, advanceInline = false) {
  const job = await ownedJob(subject, id);
  if (advanceInline && (job.state === "QUEUED" || job.state === "RUNNING")) {
    // Advance up to 2 cached D1 batches bounded under 3 seconds so cached scans complete rapidly even between cron ticks.
    const stopAt = Date.now() + 2_500;
    for (let step = 0; step < 2 && Date.now() < stopAt; step++) {
      const progressed = await processMarketScanBatch(undefined, DEFAULT_BATCH_SIZE, job.id);
      if (!progressed) break;
      const latest = await ownedJob(subject, job.id);
      if (latest.state !== "QUEUED" && latest.state !== "RUNNING") {
        return jobStatus(latest);
      }
    }
    return jobStatus(await ownedJob(subject, job.id));
  }
  return jobStatus(job);
}

export async function listActiveMarketScans(subject: string) {
  const rows = await database()
    .prepare("SELECT * FROM x78_market_scan_jobs WHERE subject=? AND state IN ('QUEUED','RUNNING') ORDER BY cutoff")
    .bind(subject)
    .all<Job>();
  return Promise.all(
    rows.results.map(async (job) => {
      const status = await jobStatus(job);
      try {
        const { name, interval, universePreset } = (JSON.parse(job.input) as Input).definition;
        return { ...status, name, interval, universePreset };
      } catch {
        return status;
      }
    }),
  );
}

async function ownedJob(subject: string, id: unknown) {
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id))
    throw new HttpError(404, "Scan job not found.");
  const job = await database()
    .prepare("SELECT * FROM x78_market_scan_jobs WHERE id=? AND subject=?")
    .bind(id, subject)
    .first<Job>();
  if (!job) throw new HttpError(404, "Scan job not found.");
  return job;
}

export async function cancelMarketScan(subject: string, id: unknown) {
  const job = await ownedJob(subject, id);
  const db = database();
  await db.batch([
    db
      .prepare(
        `UPDATE x78_market_scan_jobs SET state='CANCELLED',lease=NULL,lease_until=NULL,input='{}'
         WHERE id=? AND subject=? AND state IN ('QUEUED','RUNNING')`,
      )
      .bind(job.id, subject),
    db
      .prepare(
        `UPDATE x51_scan_reservations
         SET state='CANCELLED', completed_at=NULL
         WHERE id=? AND subject=? AND state IN ('RESERVED','RUNNING')
           AND EXISTS (SELECT 1 FROM x78_market_scan_jobs WHERE id=? AND state='CANCELLED')`,
      )
      .bind(job.reservation_id, subject, job.id),
    db
      .prepare(
        "DELETE FROM x78_market_scan_batches WHERE job_id=? AND EXISTS (SELECT 1 FROM x78_market_scan_jobs WHERE id=? AND state='CANCELLED')",
      )
      .bind(job.id, job.id),
  ]);
  return marketScanStatus(subject, job.id);
}

export function evaluateMarketBatch(
  ids: string[],
  input: Input,
  data: ResearchUniverse,
  cutoff: string,
): Batch {
  const members = new Set(ids);
  const cut = Date.parse(cutoff);
  const datasets = data.datasets
    .filter((d) => members.has(d.instrumentId))
    .map((d) => ({
      ...d,
      observations: d.observations.filter(
        (bar) => Date.parse(bar.eventAt) <= cut && Date.parse(bar.knownAt) <= cut,
      ),
    }));
  const bySource = new Map(data.excluded.map((item) => [item.id, item]));
  const rows = new Map<string, Outcome>();
  let drawReport: DrawScanReport | undefined;
  if (input.draw) {
    const { points, windowBars, minPatternFit } = input.draw;
    drawReport = matchDrawnPattern(points, datasets, { windowBars, minPatternFit, asOf: cutoff });
    const matches = new Map(drawReport.matches.map((row) => [row.instrumentId, row]));
    const excluded = new Map(drawReport.excluded.map((row) => [row.instrumentId, row.reason]));
    for (const dataset of datasets) {
      const id = dataset.instrumentId;
      const match = matches.get(id);
      const reason = excluded.get(id);
      rows.set(id, {
        instrumentId: id,
        status: reason ? "UNKNOWN" : match ? "PASS" : "FAIL",
        reasons: [reason ?? match?.explanation ?? "The completed window is below the similarity threshold."],
        latestEventAt: dataset.observations.at(-1)?.eventAt ?? null,
        source: dataset.source,
        ...(match ? { patternFit: match.patternFit, metrics: computeScanMetrics(dataset.observations) } : {}),
      });
    }
  } else {
    const result = evaluateScan(compileFormula(input.definition.formula), datasets, cutoff);
    for (const row of result.results) rows.set(row.instrumentId, row);
  }
  return {
    rows: ids.map((id) =>
      rows.get(id) ?? {
        instrumentId: id,
        status: "UNKNOWN",
        reasons: [bySource.get(id)?.reason ?? "Completed market history was unavailable."],
        classification:
          bySource.get(id)?.kind === "denied" || bySource.get(id)?.kind === "error"
            ? "deniedOrFailed"
            : "insufficient",
        latestEventAt: null,
        source: data.source,
      },
    ),
    lineage: data.lineage
      .filter((row) => members.has(row.instrumentId))
      .map((row) => ({
        ...row,
        eventAt: rows.get(row.instrumentId)?.latestEventAt ?? null,
      })),
    ...(drawReport ? { drawReport } : {}),
  };
}

function summarize(rows: Outcome[], formula: string, asOf: string): ScanReport {
  const matches = rows.filter((row) => row.status === "PASS").length;
  const failed = rows.filter((row) => row.status === "FAIL").length;
  return {
    version: "x1-rule-1",
    formula,
    asOf,
    total: rows.length,
    results: rows,
    matches,
    failed,
    eligible: matches + failed,
    unknown: rows.length - matches - failed,
  };
}

async function finalize(job: Job, input: Input, ids: string[], now: string) {
  const db = database();
  const { results: prior } = await db
    .prepare("SELECT payload FROM x78_market_scan_batches WHERE job_id=? ORDER BY cursor")
    .bind(job.id)
    .all<{ payload: string }>();
  const batches = prior.map((row) => JSON.parse(row.payload) as Batch);
  const outcomes = new Map(batches.flatMap((batch) => batch.rows.map((row) => [row.instrumentId, row] as const)));
  const definition = input.definition;
  const formula = input.draw
    ? `drawPattern(window=${input.draw.windowBars}, minFit=${input.draw.minPatternFit})`
    : definition.formula;
  const results = summarize(
    ids.map(
      (id) =>
        outcomes.get(id) ?? {
          instrumentId: id,
          status: "UNKNOWN",
          reasons: ["The scan could not reach this instrument before its processing deadline."],
          latestEventAt: null,
          source: "Unavailable",
          classification: "deferred",
        },
    ),
    formula,
    job.cutoff,
  );
  const coverage = recordCoverage(startingCoverage(ids.length), results.results);
  const disallowsUnknown = definition.partialPolicy === "STRICT" && results.unknown > 0;
  const state: State = !results.eligible || disallowsUnknown ? "FAILED" : results.unknown ? "PARTIAL" : "COMPLETE";
  const id = state === "FAILED" ? null : job.id;
  const chargeQuota = state === "COMPLETE";
  const reports = batches.flatMap((batch) => (batch.drawReport ? [batch.drawReport] : []));
  const drawReport = reports[0] && {
    ...reports[0],
    evaluated: results.eligible,
    insufficientBarsCount: results.unknown,
    matches: reports
      .flatMap((report) => report.matches)
      .sort((a, b) => b.patternFit - a.patternFit)
      .slice(0, 12),
    excluded: [],
  };
  const cutoffMs = Date.parse(job.cutoff) || Date.now();
  const historyWindow = historyWindowForInterval(definition.interval, cutoffMs);
  const direction = inferSignalDirection(formula);
  const ruleSignature = await computeRuleSignature(
    formula,
    input.origin,
    definition.interval,
    direction,
  );
  const frozenMemory = await captureFrozenSoulMemory(job.subject, cutoffMs);
  const originalMatches = results.results.filter((r) => r.status === "PASS");
  const soulMemory = rankMatchesWithSoulMemory({
    matches: originalMatches,
    frozen: frozenMemory,
    ruleSignature,
    timeframe: definition.interval,
    direction,
  });
  const lineageEntries = batches.flatMap((batch) => batch.lineage);
  const derivedOnlyRun = lineageEntries.some(
    (entry) => entry.derivedDisplayAllowed && !entry.displayAllowed,
  );
  const reproducibility = id
    ? await buildReproducibilityRecord({
        scanId: id,
        rerunOfScanId: input.rerunOfScanId ?? null,
        rerunMode: input.rerunMode ?? "ORIGINAL",
        formulaVersion: String(results.version),
        formula,
        universeVersion: job.universe_version,
        memberIds: ids,
        timeframe: definition.interval,
        cutoffIso: job.cutoff,
        dataFreshness: state === "COMPLETE" ? "COMPLETED_BARS" : state,
        rightsMode: derivedOnlyRun ? "DERIVED_ONLY" : "DISPLAY_AND_DERIVED",
        rawCandlesRetained: false,
        soulMemoryDay: frozenMemory.istDay,
        soulMemoryVersion: frozenMemory.stateVersion,
        createdAt: now,
      })
    : null;
  const payload = {
    scanTier: input.origin === "CLASSIC" ? "CLASSIC" : "ADVANCED",
    origin: input.origin,
    research: definition,
    rule: { version: results.version, formula },
    description: definition.description,
    universeVersion: job.universe_version,
    runState: state,
    completedAt: now,
    historyWindow: {
      interval: historyWindow.interval,
      nativeInterval: historyWindow.nativeInterval,
      startIso: historyWindow.startIso,
      cutoffIso: historyWindow.cutoffIso,
      policyLabel: historyWindow.policyLabel,
    },
    ...(reproducibility ? { reproducibility } : {}),
    soulMemory,
    results: { ...results, results: archivalScanRows(results.results) },
    coverage: {
      ...coverage,
      requested: coverage.selected,
      eligible: coverage.evaluated,
      processed: coverage.selected - coverage.deferred,
      nonmatched: coverage.unmatched,
      unavailable: coverage.insufficient + coverage.deniedOrFailed,
    },
    sourceSnapshot: job.cutoff,
    source: "Shared licensed market history",
    sourceLineage: lineageEntries,
    knownAtPolicy: "Completed observations whose event and availability times are at or before scan acceptance.",
    ...(input.draw ? { patternRecipe: input.draw } : {}),
    ...(drawReport ? { drawReport } : {}),
    requestDigest: job.request_digest,
    billing: { charged: chargeQuota ? 1 : 0 },
  };
  await db.batch([
    db
      .prepare(
        `INSERT INTO x1_scans (id,subject,request_key,mode,name,payload,digest,created_at)
         SELECT ?,?,?,?,?,?,?,? WHERE ? IS NOT NULL AND EXISTS
         (SELECT 1 FROM x78_market_scan_jobs WHERE id=? AND lease=? AND state='RUNNING')`,
      )
      .bind(
        id,
        job.subject,
        job.request_key,
        definition.mode,
        definition.name,
        JSON.stringify(payload),
        await digest(payload),
        now,
        id,
        job.id,
        job.lease,
      ),
    db
      .prepare(
        `UPDATE x51_scan_reservations SET state=?,completed_at=?,scan_id=?,ist_day=COALESCE(?,ist_day)
         WHERE id=? AND EXISTS (SELECT 1 FROM x78_market_scan_jobs WHERE id=? AND lease=? AND state='RUNNING')`,
      )
      .bind(
        chargeQuota ? "COMPLETED" : "FAILED",
        chargeQuota ? now : null,
        chargeQuota ? id : null,
        chargeQuota ? istCalendarDay(Date.parse(now)) : null,
        job.reservation_id,
        job.id,
        job.lease,
      ),
    db
      .prepare(
        `UPDATE x78_market_scan_jobs SET state=?,scan_id=?,cursor=?,evaluated=?,coverage=?,lease=NULL,lease_until=NULL,input='{}'
         WHERE id=? AND lease=? AND state='RUNNING'`,
      )
      .bind(state, id, ids.length, results.eligible, JSON.stringify(coverage), job.id, job.lease),
    db
      .prepare(
        `DELETE FROM x78_market_scan_batches WHERE job_id=? AND EXISTS
           (SELECT 1 FROM x78_market_scan_jobs WHERE id=? AND state IN ('COMPLETE','PARTIAL','FAILED'))`,
      )
      .bind(job.id, job.id),
  ]);
  if (id && state === "COMPLETE") {
    if (reproducibility) {
      await persistScanLineage(job.subject, reproducibility);
    }
    await recordCompletedScanObservations({
      subject: job.subject,
      scanId: id,
      requestDigest: job.request_digest,
      formula,
      origin: input.origin,
      timeframe: definition.interval,
      cutoffIso: job.cutoff,
      dataVersion: job.universe_version,
      matches: originalMatches,
    });
  } else if (id && reproducibility) {
    await persistScanLineage(job.subject, reproducibility);
  }
  console.info({
    event: "market_scan_finished",
    jobId: job.id,
    state,
    total: ids.length,
    evaluated: results.eligible,
    matched: results.matches,
    unavailable: results.unknown,
    elapsedMs: Date.parse(now) - Date.parse(job.cutoff),
    universeVersion: job.universe_version,
  });
}

async function failUnusableJob(job: Job) {
  const db = database();
  const coverage = { ...startingCoverage(job.selected_count), deniedOrFailed: job.selected_count, deferred: 0 };
  await db.batch([
    db
      .prepare(
        `UPDATE x51_scan_reservations SET state='FAILED',completed_at=NULL,scan_id=NULL
         WHERE id=? AND state IN ('RESERVED','RUNNING') AND EXISTS
           (SELECT 1 FROM x78_market_scan_jobs WHERE id=? AND lease=? AND state='RUNNING')`,
      )
      .bind(job.reservation_id, job.id, job.lease),
    db
      .prepare(
        `UPDATE x78_market_scan_jobs SET state='FAILED',evaluated=0,coverage=?,lease=NULL,lease_until=NULL,input='{}'
         WHERE id=? AND lease=? AND state='RUNNING'`,
      )
      .bind(JSON.stringify(coverage), job.id, job.lease),
    db
      .prepare(
        `DELETE FROM x78_market_scan_batches WHERE job_id=? AND EXISTS
         (SELECT 1 FROM x78_market_scan_jobs WHERE id=? AND state='FAILED')`,
      )
      .bind(job.id, job.id),
  ]);
}

/** Take one global worker lease so D1 and provider traffic stay strictly bounded across accounts. */
export async function processMarketScanBatch(
  loadHistory = researchUniverse,
  batchSize = DEFAULT_BATCH_SIZE,
  preferredJobId?: string,
) {
  const db = database();
  const now = new Date().toISOString();
  const lease = crypto.randomUUID();
  const job = await db
    .prepare(
      `UPDATE x78_market_scan_jobs SET state='RUNNING',lease=?,lease_until=?
         WHERE id=(SELECT id FROM x78_market_scan_jobs WHERE state IN ('QUEUED','RUNNING')
           AND (lease_until IS NULL OR lease_until<=?)
           AND (? IS NULL OR id=?)
           ORDER BY COALESCE(last_batch_at,cutoff), cutoff LIMIT 1)
         AND NOT EXISTS (SELECT 1 FROM x78_market_scan_jobs WHERE state='RUNNING' AND lease_until>?)
         RETURNING *`,
    )
    .bind(
      lease,
      new Date(Date.now() + WORKER_LEASE_MS).toISOString(),
      now,
      preferredJobId ?? null,
      preferredJobId ?? null,
      now,
    )
    .first<Job>();
  if (!job) return false;
  try {
    const input = JSON.parse(job.input) as Input;
    if (job.scope_members && job.universe_version !== EXPLICIT_SCOPE_VERSION &&
      !await niftyUniverseRightsActive(job.universe_version)) {
      await failUnusableJob(job);
      return true;
    }
    const ids: string[] | undefined = job.scope_members
      ? JSON.parse(job.scope_members)
      : (await niftyUniverse(job.universe_version))?.constituents.map((row) => row.id);
    if (!Array.isArray(ids) || ids.length !== job.selected_count || !input.definition) {
      await failUnusableJob(job);
      return true;
    }
    if (job.cursor >= ids.length || job.deadline <= now) {
      await finalize(job, input, ids, now);
      return true;
    }
    const budget = Math.max(5, Math.min(100, batchSize));
    const batchIds = ids.slice(job.cursor, job.cursor + budget);
    const minimumBars = input.draw?.windowBars ?? requiredScanBars(compileFormula(input.definition.formula).ast);
    let batch: Batch;
    try {
      const options = {
        limit: batchIds.length,
        interval: input.definition.interval,
        minimumBars,
        traceId: job.id,
        eventCutoff: job.cutoff,
      };
      const reference = batchIds.filter((id) => id.startsWith("ECB:"));
      const exchange = batchIds.filter((id) => !id.startsWith("ECB:"));
      const isNiftyOnly = input.definition.universePreset === "NIFTY_500";
      const isDefaultMarket = input.definition.universePreset === "MARKET" || isNiftyOnly;
      const sources = await Promise.all([
        ...(exchange.length
          ? [
              loadHistory(job.subject, {
                ...options,
                provider: isDefaultMarket ? "SHARED" : "CONNECTED_MARKETS",
                universePreset: isNiftyOnly ? "INDIAN_EQUITIES" : input.definition.universePreset,
                instrumentIds: exchange,
              }),
            ]
          : []),
        ...(reference.length && input.referenceSnapshot ? [Promise.resolve(input.referenceSnapshot)] : []),
      ]);
      const data: ResearchUniverse = {
        ...sources[0],
        datasets: sources.flatMap((source) => source.datasets),
        excluded: sources.flatMap((source) => source.excluded),
        lineage: sources.flatMap((source) => source.lineage),
      };
      if (!sources.length) throw new Error("The reference snapshot is unavailable.");
      if (
        !data.datasets.length &&
        data.diagnostics?.failureCategory === "UPSTREAM_UNAVAILABLE" &&
        job.attempts < MAX_ATTEMPTS - 1
      )
        throw new Error("Market upstream unavailable");
      const evaluated = evaluateMarketBatch(batchIds, input, data, job.cutoff);
      batch = { ...evaluated, rows: archivalScanRows(evaluated.rows) };
    } catch (err) {
      if (job.attempts < MAX_ATTEMPTS - 1) throw err;
      batch = {
        rows: batchIds.map((id) => ({
          instrumentId: id,
          status: "UNKNOWN",
          reasons: ["The market provider failed after retries."],
          latestEventAt: null,
          source: "Unavailable",
          classification: "deniedOrFailed",
        })),
        lineage: [],
      };
    }
    const next = job.cursor + batchIds.length;
    const coverage = recordCoverage(
      job.coverage ? (JSON.parse(job.coverage) as Coverage) : startingCoverage(job.selected_count),
      batch.rows,
    );
    const [stored] = await db.batch([
      db
        .prepare(
          `INSERT INTO x78_market_scan_batches (job_id,cursor,payload) SELECT ?,?,?
           WHERE EXISTS (SELECT 1 FROM x78_market_scan_jobs WHERE id=? AND lease=? AND state='RUNNING' AND lease_until>?)`,
        )
        .bind(job.id, job.cursor, JSON.stringify(batch), job.id, lease, new Date().toISOString()),
      db
        .prepare(
          `UPDATE x78_market_scan_jobs SET cursor=?,evaluated=?,coverage=?,attempts=0,lease=NULL,lease_until=NULL,last_batch_at=?
           WHERE id=? AND lease=? AND EXISTS (SELECT 1 FROM x78_market_scan_batches WHERE job_id=? AND cursor=?)`,
        )
        .bind(next, coverage.evaluated, JSON.stringify(coverage), new Date().toISOString(), job.id, lease, job.id, job.cursor),
    ]);
    return stored.meta.changes > 0;
  } catch (err) {
    console.warn({
      event: "market_scan_batch_retry",
      jobId: job.id,
      cursor: job.cursor,
      attempt: job.attempts + 1,
      error: err instanceof Error ? err.name : "UnknownError",
    });
    if (err instanceof SyntaxError || job.attempts >= MAX_ATTEMPTS - 1 || job.deadline <= now) {
      await failUnusableJob(job);
      return true;
    }
    // CRITICAL FIX (Contract A): Clear BOTH lease AND lease_until on transient retry so
    // a single failed batch never stalls the global worker lease for 60 seconds across all accounts.
    await db
      .prepare(
        `UPDATE x78_market_scan_jobs
         SET state='QUEUED', attempts=attempts+1, lease=NULL, lease_until=NULL, last_batch_at=?
         WHERE id=? AND lease=?`,
      )
      .bind(now, job.id, lease)
      .run();
    return true;
  }
}

/**
 * Reaps any abandoned queued/running jobs whose hard deadline has elapsed so no job
 * remains spinning permanently and its quota reservation is cleanly released.
 */
export async function reapExpiredScanJobs(nowIso = new Date().toISOString()): Promise<number> {
  const db = database();
  const expired = await db
    .prepare(
      `SELECT id, reservation_id, selected_count
       FROM x78_market_scan_jobs
       WHERE state IN ('QUEUED','RUNNING') AND deadline <= ? AND (lease_until IS NULL OR lease_until <= ?)
       LIMIT 25`,
    )
    .bind(nowIso, nowIso)
    .all<{ id: string; reservation_id: string; selected_count: number }>();
  let reaped = 0;
  for (const row of expired.results ?? []) {
    const cov = {
      ...startingCoverage(row.selected_count),
      deniedOrFailed: row.selected_count,
      deferred: 0,
    };
    const [upd] = await db.batch([
      db
        .prepare(
          `UPDATE x78_market_scan_jobs
           SET state='FAILED', coverage=?, lease=NULL, lease_until=NULL, input='{}'
           WHERE id=? AND state IN ('QUEUED','RUNNING') AND deadline <= ?`,
        )
        .bind(JSON.stringify(cov), row.id, nowIso),
      db
        .prepare(
          `UPDATE x51_scan_reservations
           SET state='FAILED', completed_at=NULL, scan_id=NULL
           WHERE id=? AND state IN ('RESERVED','RUNNING')`,
        )
        .bind(row.reservation_id),
      db
        .prepare(`DELETE FROM x78_market_scan_batches WHERE job_id=?`)
        .bind(row.id),
    ]);
    if (upd.meta.changes) reaped++;
  }
  return reaped;
}
