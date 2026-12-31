export type HealthMode = "live" | "ready";
export type HeartbeatTaskStatus = {
  taskName: string;
  lastStatus: string;
  lastRunAt: string;
  lastOkAt: string | null;
  ageMinutes: number | null;
  maxAgeMinutes: number;
  stale: boolean;
};
export type MarketDataHealthStatus = {
  provider: "IndianAPI";
  configured: boolean;
  host: string;
  cachedNifty50: number;
  freshNifty50: number;
  onLatestBarDateCount?: number;
  laggingNifty50?: number;
  latestBarDate?: string | null;
  totalNifty50: number;
  circuitOpen: boolean;
  estimatedRemainingCredits: number;
};
export type D1TableCounts = {
  marketDataCache: number | null;
  eodIndicators: number | null;
  syncHealth: number | null;
  economicCalendarEvents: number | null;
  graveyardScans: number | null;
  x1Scans: number | null;
};
export type HealthDiagnostics = {
  lastEodSyncAt: string | null;
  nifty50Completeness: {
    verifiedCount: number;
    expectedCount: number;
    status: "VERIFIED" | "PARTIAL" | "DEGRADED" | "UNKNOWN";
    tradeDate: string | null;
    gapCount: number;
  };
  d1TableCounts: D1TableCounts;
  lastCronStatus: Record<
    string,
    { status: string; lastRunAt: string; lastOkAt: string | null }
  >;
};
export type HealthCheckPayload = {
  status: "ok" | "degraded";
  service: "strategic-souls";
  mode: HealthMode;
  checkedAtUtc: string;
  releaseVersion?: string;
  buildCommit: string | null;
  workerVersionId: string | null;
  provenance: "IDENTIFIED" | "UNAVAILABLE";
  diagnostics?: HealthDiagnostics;
  checks: {
    worker: { ok: true };
    database: { checked: boolean; ok: boolean; latencyMs: number | null };
    heartbeats?: {
      checked: boolean;
      ok: boolean;
      staleCount: number;
      tasks: HeartbeatTaskStatus[];
    };
    marketData?: MarketDataHealthStatus;
  };
};
type MinimalD1Statement = {
  first: <T = Record<string, unknown>>() => Promise<T | null>;
  all?: <T = Record<string, unknown>>() => Promise<{ results?: T[] }>;
};
type MinimalD1Like = {
  prepare: (sql: string) => MinimalD1Statement;
};
const HEARTBEAT_MAX_AGE_MINUTES: Record<string, number> = {
  soul_memory_ist_midnight_reset: 26 * 60, // Daily at 00:00 IST with 2h grace
  shared_history_refresh: 80 * 60, // Post-NSE-close Mon–Fri + weekend grace
  market_scan_worker: 45, // Periodic 15m scan worker / reaper
  calendar_refresh: 26 * 60, // Daily automated economic calendar refresh & prune
};
const DEFAULT_HEARTBEAT_MAX_AGE_MINUTES = 120;
async function safeCount(
  db: MinimalD1Like,
  table: string,
): Promise<number | null> {
  try {
    const row = await db
      .prepare(`SELECT count(*) AS cnt FROM ${table}`)
      .first<{ cnt: number }>();
    return typeof row?.cnt === "number" && Number.isFinite(row.cnt)
      ? row.cnt
      : null;
  } catch {
    return null;
  }
}
async function inspectDiagnostics(
  db: MinimalD1Like,
  heartbeats: HealthCheckPayload["checks"]["heartbeats"],
  marketData?: MarketDataHealthStatus,
): Promise<HealthDiagnostics> {
  const [
    marketDataCache,
    eodIndicators,
    syncHealthCount,
    economicCalendarEvents,
    graveyardScans,
    x1Scans,
    latestSyncRow,
  ] = await Promise.all([
    safeCount(db, "market_data_cache"),
    safeCount(db, "eod_indicators"),
    safeCount(db, "sync_health"),
    safeCount(db, "economic_calendar_events"),
    safeCount(db, "graveyard_scans"),
    safeCount(db, "x1_scans"),
    (async () => {
      try {
        return await db
          .prepare(
            `SELECT trade_date, expected_count, verified_count, status, gaps_json, checked_at
             FROM sync_health
             WHERE sync_type = 'NIFTY50_EOD'
             ORDER BY checked_at DESC
             LIMIT 1`,
          )
          .first<{
            trade_date: string;
            expected_count: number;
            verified_count: number;
            status: "VERIFIED" | "PARTIAL" | "DEGRADED";
            gaps_json: string;
            checked_at: string;
          }>();
      } catch {
        return null;
      }
    })(),
  ]);
  const lastCronStatus: HealthDiagnostics["lastCronStatus"] = {};
  for (const task of heartbeats?.tasks ?? []) {
    lastCronStatus[task.taskName] = {
      status: task.lastStatus,
      lastRunAt: task.lastRunAt,
      lastOkAt: task.lastOkAt,
    };
  }
  let gapCount = 0;
  if (latestSyncRow?.gaps_json) {
    try {
      const parsed = JSON.parse(latestSyncRow.gaps_json);
      if (Array.isArray(parsed)) gapCount = parsed.length;
    } catch {
      gapCount = 0;
    }
  }
  const eodHeartbeat = heartbeats?.tasks.find(
    (t) => t.taskName === "shared_history_refresh",
  );
  const verifiedCount = latestSyncRow
    ? Number(latestSyncRow.verified_count ?? 0)
    : Number(marketData?.onLatestBarDateCount ?? marketData?.cachedNifty50 ?? 0);
  const expectedCount = latestSyncRow
    ? Number(latestSyncRow.expected_count ?? 50)
    : Number(marketData?.totalNifty50 ?? 50);
  const status: HealthDiagnostics["nifty50Completeness"]["status"] = latestSyncRow
    ? latestSyncRow.status
    : verifiedCount >= expectedCount && expectedCount > 0
      ? "VERIFIED"
      : verifiedCount > 0
        ? "PARTIAL"
        : "UNKNOWN";
  return {
    lastEodSyncAt:
      latestSyncRow?.checked_at ?? eodHeartbeat?.lastOkAt ?? null,
    nifty50Completeness: {
      verifiedCount,
      expectedCount,
      status,
      tradeDate: latestSyncRow?.trade_date ?? marketData?.latestBarDate ?? null,
      gapCount,
    },
    d1TableCounts: {
      marketDataCache,
      eodIndicators,
      syncHealth: syncHealthCount,
      economicCalendarEvents,
      graveyardScans,
      x1Scans,
    },
    lastCronStatus,
  };
}
async function inspectHeartbeats(
  db: MinimalD1Like,
  nowMs: number,
): Promise<NonNullable<HealthCheckPayload["checks"]["heartbeats"]>> {
  try {
    const stmt = db.prepare(
      "SELECT job_key, last_started_at, last_succeeded_at, last_status FROM x9_system_heartbeats ORDER BY job_key ASC",
    );
    if (typeof stmt.all !== "function") {
      return { checked: false, ok: true, staleCount: 0, tasks: [] };
    }
    const res = await stmt.all<{
      job_key: string;
      last_started_at: string;
      last_succeeded_at: string | null;
      last_status: string;
    }>();
    const rows = Array.isArray(res?.results) ? res.results : [];
    const tasks: HeartbeatTaskStatus[] = rows.map((row) => {
      const taskName = String(row.job_key ?? "unknown");
      const maxAgeMinutes =
        HEARTBEAT_MAX_AGE_MINUTES[taskName] ?? DEFAULT_HEARTBEAT_MAX_AGE_MINUTES;
      const lastOkMs = row.last_succeeded_at
        ? Date.parse(row.last_succeeded_at)
        : NaN;
      const ageMinutes = Number.isFinite(lastOkMs)
        ? Math.max(0, Math.round((nowMs - lastOkMs) / 60_000))
        : null;
      const stale =
        row.last_status !== "OK" ||
        ageMinutes === null ||
        ageMinutes > maxAgeMinutes;
      return {
        taskName,
        lastStatus: String(row.last_status ?? "UNKNOWN"),
        lastRunAt: String(row.last_started_at ?? ""),
        lastOkAt: row.last_succeeded_at ? String(row.last_succeeded_at) : null,
        ageMinutes,
        maxAgeMinutes,
        stale,
      };
    });
    const staleCount = tasks.filter((t) => t.stale).length;
    return {
      checked: true,
      ok: staleCount === 0,
      staleCount,
      tasks,
    };
  } catch {
    // Graceful fallback if x9_system_heartbeats migration (0021) is not yet applied
    return { checked: false, ok: true, staleCount: 0, tasks: [] };
  }
}
/**
 * Evaluates sanitized Worker liveness, D1 readiness, and optional scheduled cron heartbeats
 * without triggering external market-data quotas or exposing credentials, stack traces, or user data.
 */
export async function evaluateHealthReadiness(input: {
  mode: HealthMode;
  db?: MinimalD1Like | null;
  releaseVersion?: string;
  buildCommit: string | null;
  workerVersionId: string | null;
  includeHeartbeats?: boolean;
  includeDiagnostics?: boolean;
  marketData?: MarketDataHealthStatus;
  now?: Date;
}): Promise<{ statusCode: 200 | 503; body: HealthCheckPayload }> {
  const nowDate = input.now ?? new Date();
  const checkedAtUtc = nowDate.toISOString();
  const provenance =
    input.buildCommit && input.workerVersionId ? "IDENTIFIED" : "UNAVAILABLE";
  if (input.mode === "live") {
    return {
      statusCode: 200,
      body: {
        status: "ok",
        service: "strategic-souls",
        mode: "live",
        checkedAtUtc,
        ...(input.releaseVersion ? { releaseVersion: input.releaseVersion } : {}),
        buildCommit: input.buildCommit,
        workerVersionId: input.workerVersionId,
        provenance,
        checks: {
          worker: { ok: true },
          database: { checked: false, ok: true, latencyMs: null },
        },
      },
    };
  }
  let dbOk = false;
  let latencyMs: number | null = null;
  if (input.db) {
    const started = performance.now();
    try {
      const row = await input.db.prepare("SELECT 1 AS ok").first<{ ok: number }>();
      latencyMs = Math.max(0, Math.round(performance.now() - started));
      dbOk = row?.ok === 1;
    } catch {
      latencyMs = Math.max(0, Math.round(performance.now() - started));
      dbOk = false;
    }
  }
  const heartbeats =
    dbOk && input.db && input.includeHeartbeats === true
      ? await inspectHeartbeats(input.db, nowDate.getTime())
      : undefined;
  const diagnostics =
    dbOk && input.db && input.includeDiagnostics === true
      ? await inspectDiagnostics(input.db, heartbeats, input.marketData)
      : undefined;
  const healthy =
    dbOk &&
    heartbeats?.ok !== false &&
    input.marketData?.circuitOpen !== true;
  return {
    statusCode: dbOk ? 200 : 503,
    body: {
      status: healthy ? "ok" : "degraded",
      service: "strategic-souls",
      mode: "ready",
      checkedAtUtc,
      ...(input.releaseVersion ? { releaseVersion: input.releaseVersion } : {}),
      buildCommit: input.buildCommit,
      workerVersionId: input.workerVersionId,
      provenance,
      ...(diagnostics ? { diagnostics } : {}),
      checks: {
        worker: { ok: true },
        database: { checked: true, ok: dbOk, latencyMs },
        ...(heartbeats ? { heartbeats } : {}),
        ...(input.marketData ? { marketData: input.marketData } : {}),
      },
    },
  };
}
