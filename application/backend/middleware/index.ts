import handler from "vinext/server/fetch-handler";
import { refreshSharedHistory } from "../services/market-data/shared-history";
import { loadOfficialReferences } from "../services/market-data/official-references";
import { runPostEodIndicatorsAndValidation } from "../services/market-data/eod-sync-validator";
import { refreshEconomicCalendarInD1 } from "../services/market-data/economic-calendar";
import {
  processMarketScanBatch,
  reapExpiredScanJobs,
} from "../services/research/market-scan-jobs";
import {
  recordSystemHeartbeat,
  resetExpiredSoulMemoryDailyState,
  runLiveSoulMemoryEvaluation,
} from "../services/research/soul-memory";
import { clearExpiredReports } from "../services/market-data/company-reports";
import {
  getNifty50CacheStatus,
  maybeRunLockedBootstrapRefresh,
} from "../../src/lib/marketData";
import { runGraveyardAutoGraderCron } from "../services/graveyard/autoGraderCron";
import {
  autoPruneOldUnpinnedGraveyardScans,
  computeAndPersistMarketRegime,
  evaluateActiveSoulInvalidationGates,
} from "../services/market-data/phase5-edge-service";
import { database } from "../../database/queries/repository";
import {
  purgePublicEdgeCache,
  type WorkersExecutionContextLike,
} from "./edge-cache";

const PUBLIC_RATE_WINDOW_MS = 60_000;
const PUBLIC_RATE_MAX = 120;
const PUBLIC_RATE_BUCKETS = new Map<string, { count: number; expiresAt: number }>();

function checkPublicReadRateLimit(request: Request, pathname: string): Response | null {
  if (request.method !== "GET") return null;
  const isRateLimitedRead =
    pathname.startsWith("/api/market/") ||
    pathname === "/api/overview" ||
    pathname === "/api/pulse" ||
    pathname === "/api/calendar" ||
    pathname === "/api/calendar/events" ||
    pathname === "/api/instruments" ||
    pathname === "/api/scan/presets" ||
    pathname === "/api/globe/snapshot" ||
    pathname === "/api/strategy/universe" ||
    pathname === "/api/strategy/scan" ||
    pathname === "/api/compare" ||
    pathname === "/api/community/network" ||
    pathname === "/api/community/public" ||
    pathname === "/api/graveyard/overview" ||
    pathname.startsWith("/api/graveyard/scans/") ||
    pathname === "/api/health";
  if (!isRateLimitedRead) return null;

  const ip = (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local"
  ).slice(0, 64);
  const now = Date.now();
  if (PUBLIC_RATE_BUCKETS.size > 2000) {
    for (const [k, v] of PUBLIC_RATE_BUCKETS) {
      if (v.expiresAt <= now) PUBLIC_RATE_BUCKETS.delete(k);
    }
    if (PUBLIC_RATE_BUCKETS.size >= 2500) {
      let evict = PUBLIC_RATE_BUCKETS.size - 2000;
      for (const k of PUBLIC_RATE_BUCKETS.keys()) {
        PUBLIC_RATE_BUCKETS.delete(k);
        if (--evict <= 0) break;
      }
    }
  }
  const bucketScope = pathname.startsWith("/api/graveyard/scans/")
    ? "/api/graveyard/scans/*"
    : pathname;
  const key = `${ip}:${bucketScope}`;
  const existing = PUBLIC_RATE_BUCKETS.get(key);
  if (!existing || existing.expiresAt <= now) {
    PUBLIC_RATE_BUCKETS.set(key, { count: 1, expiresAt: now + PUBLIC_RATE_WINDOW_MS });
    return null;
  }
  if (existing.count >= PUBLIC_RATE_MAX) {
    return Response.json(
      { error: "Too many requests. Please wait a moment and retry." },
      {
        status: 429,
        headers: {
          "Retry-After": "60",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  }
  existing.count += 1;
  return null;
}

const worker = {
  async scheduled(
    controller: ScheduledController,
    env?: Cloudflare.Env,
    ctx?: ExecutionContext,
  ) {
    const startedAt = new Date().toISOString();
    const typedCtx = ctx as unknown as WorkersExecutionContextLike | undefined;
    const rawEnv = env as unknown as Record<string, string | undefined> | undefined;
    if (controller.cron === "30 18 * * *") {
      // 00:00 Asia/Kolkata (IST) daily active SOUL MEMORY reset + calendar pruning; preserves GRAVEYARD archive.
      await resetExpiredSoulMemoryDailyState(Date.now());
      const calRes = await refreshEconomicCalendarInD1(database()).catch(() => null);
      if (calRes) {
        await purgePublicEdgeCache({
          tags: ["calendar"],
          ctx: typedCtx,
          zoneId: rawEnv?.CF_ZONE_ID,
          purgeToken: rawEnv?.CF_CACHE_PURGE_TOKEN,
        }).catch(() => {});
        await recordSystemHeartbeat("calendar_refresh", {
          status: "OK",
          startedAt,
          succeededAt: new Date().toISOString(),
          detail: calRes,
        }).catch(() => {});
      }
      await recordSystemHeartbeat("soul_memory_ist_midnight_reset", {
        status: "OK",
        startedAt,
        succeededAt: new Date().toISOString(),
      }).catch(() => {});
      return;
    }
    if (controller.cron === "15,20,25 10 * * 1-5") {
      // Daily post-NSE-close automated Nifty 50 refresh (15:45, 15:50, 15:55 IST Mon–Fri).
      // 3 staggered waves keep each Worker invocation safely under the 50-subrequest limit.
      try {
        await refreshSharedHistory();
        const cacheStatus = await getNifty50CacheStatus().catch(() => null);
        const scheduledMinute = new Date(
          typeof controller.scheduledTime === "number" && Number.isFinite(controller.scheduledTime)
            ? controller.scheduledTime
            : Date.now(),
        ).getUTCMinutes();
        const shouldFinalizePostEod =
          scheduledMinute >= 25 ||
          (cacheStatus !== null &&
            cacheStatus.cachedTotal >= cacheStatus.totalUniverse &&
            cacheStatus.laggingCount === 0 &&
            cacheStatus.cachedFresh >= cacheStatus.totalUniverse);
        if (!shouldFinalizePostEod) {
          await recordSystemHeartbeat("shared_history_refresh", {
            status: "OK",
            startedAt,
            succeededAt: new Date().toISOString(),
            detail: {
              wave: "warming",
              scheduledMinute,
              cachedTotal: cacheStatus?.cachedTotal ?? null,
              totalUniverse: cacheStatus?.totalUniverse ?? 50,
            },
          });
          return;
        }
        const eodSummary = await runPostEodIndicatorsAndValidation(
          database(),
        ).catch(() => null);
        const regimeSummary = await computeAndPersistMarketRegime(
          database(),
        ).catch(() => null);
        if (regimeSummary) {
          await recordSystemHeartbeat("market_regime_engine", {
            status: "OK",
            startedAt,
            succeededAt: new Date().toISOString(),
            detail: {
              status: regimeSummary.status,
              regimeState: regimeSummary.regimeState,
              tradeDate: regimeSummary.tradeDate,
              universeCount: regimeSummary.universeCount,
            },
          }).catch(() => {});
        }
        const invalidationSummary = await evaluateActiveSoulInvalidationGates(
          database(),
        ).catch(() => null);
        if (invalidationSummary) {
          await recordSystemHeartbeat("soul_invalidation_engine", {
            status: "OK",
            startedAt,
            succeededAt: new Date().toISOString(),
            detail: invalidationSummary,
          }).catch(() => {});
        }
        const pruneSummary = await autoPruneOldUnpinnedGraveyardScans(
          database(),
        ).catch(() => null);
        if (pruneSummary) {
          await recordSystemHeartbeat("graveyard_auto_prune", {
            status: "OK",
            startedAt,
            succeededAt: new Date().toISOString(),
            detail: pruneSummary,
          }).catch(() => {});
        }
        const calendarSummary = await refreshEconomicCalendarInD1(
          database(),
        ).catch(() => null);
        if (calendarSummary) {
          await recordSystemHeartbeat("calendar_refresh", {
            status: "OK",
            startedAt,
            succeededAt: new Date().toISOString(),
            detail: calendarSummary,
          }).catch(() => {});
        }
        await runLiveSoulMemoryEvaluation().catch(() => null);
        const graveyardSummary = await runGraveyardAutoGraderCron(database()).catch(
          () => null,
        );
        if (graveyardSummary) {
          await recordSystemHeartbeat("graveyard_auto_grader", {
            status: "OK",
            startedAt,
            succeededAt: new Date().toISOString(),
            detail: graveyardSummary,
          }).catch(() => {});
        }
        await clearExpiredReports();
        // Surgical edge cache purge strictly AFTER D1 writes complete.
        await purgePublicEdgeCache({
          tags: ["eod-market", "calendar", "instruments", "presets", "globe"],
          ctx: typedCtx,
          zoneId: rawEnv?.CF_ZONE_ID,
          purgeToken: rawEnv?.CF_CACHE_PURGE_TOKEN,
        }).catch(() => {});
        await recordSystemHeartbeat("shared_history_refresh", {
          status: "OK",
          startedAt,
          succeededAt: new Date().toISOString(),
          detail: eodSummary
            ? {
                verifiedCount: eodSummary.health.verifiedCount,
                expectedCount: eodSummary.health.expectedCount,
                status: eodSummary.health.status,
                tradeDate: eodSummary.health.tradeDate,
              }
            : undefined,
        });
      } catch (err) {
        await recordSystemHeartbeat("shared_history_refresh", {
          status: "ERROR",
          startedAt,
          succeededAt: null,
          detail: { error: err instanceof Error ? err.name : "UnknownError" },
        });
      }
      return;
    }
    // Periodic 15-minute housekeeping: reap scan jobs, refresh keyless official ECB/UST references,
    // and run at most one locked bootstrap wave ONLY if Nifty 50 cache is empty/stale/incomplete.
    try {
      const reaped = await reapExpiredScanJobs(startedAt);
      const deadline = Date.now() + 25_000;
      let batchesProcessed = 0;
      for (let batch = 0; batch < 10 && Date.now() < deadline; batch++) {
        if (!(await processMarketScanBatch(undefined, 50))) break;
        batchesProcessed++;
      }
      await loadOfficialReferences().catch(() => null);
      const bootstrap = await maybeRunLockedBootstrapRefresh({ forceCheck: true }).catch(() => null);
      // Zero-credit D1-only self-heal: if Phase 5 derived tables (eod_indicators / regime /
      // sync_health / economic_calendar_events) are empty while Nifty 50 EOD cache is already
      // populated (e.g., first deploy after weekday 15:55 IST cron window), materialize them now.
      let phase5Backfilled = false;
      try {
        const db = database();
        const counts = await db
          .prepare(
            `SELECT
               (SELECT COUNT(*) FROM eod_indicators) AS ind_cnt,
               (SELECT COUNT(*) FROM eod_market_regime_daily) AS reg_cnt,
               (SELECT COUNT(*) FROM sync_health) AS sync_cnt,
               (SELECT COUNT(*) FROM economic_calendar_events) AS cal_cnt`,
          )
          .first<{ ind_cnt: number; reg_cnt: number; sync_cnt: number; cal_cnt: number }>();
        const needsEod =
          !counts || Number(counts.ind_cnt) === 0 || Number(counts.reg_cnt) === 0 || Number(counts.sync_cnt) === 0;
        const needsCal = !counts || Number(counts.cal_cnt) === 0;
        if (needsEod) {
          const cacheStatus = await getNifty50CacheStatus().catch(() => null);
          if (cacheStatus && cacheStatus.cachedTotal > 0) {
            await runPostEodIndicatorsAndValidation(db).catch(() => null);
            await computeAndPersistMarketRegime(db).catch(() => null);
            phase5Backfilled = true;
          }
        }
        if (needsCal) {
          await refreshEconomicCalendarInD1(db).catch(() => null);
          phase5Backfilled = true;
        }
        if (phase5Backfilled) {
          await purgePublicEdgeCache({
            tags: ["eod-market", "calendar", "globe"],
            ctx: typedCtx,
            zoneId: rawEnv?.CF_ZONE_ID,
            purgeToken: rawEnv?.CF_CACHE_PURGE_TOKEN,
          }).catch(() => {});
        }
      } catch {
        // Non-fatal: weekday post-EOD cron will retry automatically.
      }
      await clearExpiredReports().catch(() => {});
      await recordSystemHeartbeat("market_scan_worker", {
        status: "OK",
        startedAt,
        succeededAt: new Date().toISOString(),
        detail: {
          batchesProcessed,
          reaped,
          bootstrapTriggered: Boolean(bootstrap?.triggered),
          phase5Backfilled,
        },
      });
      await recordSystemHeartbeat("shared_history_refresh", {
        status: "OK",
        startedAt,
        succeededAt: new Date().toISOString(),
        detail: { mode: "housekeeping", bootstrapTriggered: Boolean(bootstrap?.triggered) },
      });
    } catch (err) {
      await recordSystemHeartbeat("market_scan_worker", {
        status: "ERROR",
        startedAt,
        succeededAt: null,
        detail: { error: err instanceof Error ? err.name : "UnknownError" },
      });
    }
  },
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext) {
    const startedAt = Date.now();
    const requestId = crypto.randomUUID().slice(0, 12);
    const url = new URL(request.url);
    const isApi = url.pathname.startsWith("/api/");

    // Lightweight in-isolate IP rate limiting for public read GET routes (protects D1 quota).
    const limited = checkPublicReadRateLimit(request, url.pathname);
    if (limited) return limited;

    // Quota-locked data architecture: zero end-user HTTP requests may ever trigger live
    // IndianAPI calls. All EOD market-data ingestion runs strictly inside scheduled Cron.
    let response: Response;
    try {
      response = await handler.fetch(request, env, ctx);
    } catch (err) {
      const durationMs = Math.max(0, Date.now() - startedAt);
      console.error(
        JSON.stringify({
          event: "ss_worker_unhandled_error",
          requestId,
          method: request.method,
          path: url.pathname,
          durationMs,
          errorName: err instanceof Error ? err.name : "UnknownError",
        }),
      );
      throw err;
    }
    const durationMs = Math.max(0, Date.now() - startedAt);
    const secured = new Response(response.body, response);
    const correlationId = secured.headers.get("X-Scan-Trace-Id") ?? requestId;
    secured.headers.set("X-Request-Id", correlationId);
    secured.headers.set("X-Content-Type-Options", "nosniff");
    secured.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    secured.headers.set(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), payment=()",
    );
    if (
      isApi ||
      url.pathname === "/signin" ||
      url.pathname.startsWith("/auth")
    ) {
      secured.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    }
    secured.headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://s3.tradingview.com https://www.tradingview-widget.com" +
        (import.meta.env.DEV ? " 'unsafe-eval'" : "") +
        "; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://gibs.earthdata.nasa.gov; font-src 'self'; connect-src 'self' https://gibs.earthdata.nasa.gov" +
        (import.meta.env.DEV ? " ws: wss:" : "") +
        "; frame-src https://s3.tradingview.com https://www.tradingview.com https://www.tradingview-widget.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
    );
    if (url.protocol === "https:") {
      secured.headers.set(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains",
      );
    }
    if (isApi) {
      secured.headers.set("Server-Timing", `app;dur=${durationMs}`);
      const existingCc = secured.headers.get("Cache-Control") ?? "";
      const hasSessionCookie = /\b__ss_session=/.test(
        request.headers.get("cookie") ?? "",
      );
      const isPublicEdgeCached =
        request.method === "GET" &&
        secured.status === 200 &&
        /\bpublic\b/i.test(existingCc) &&
        !(url.pathname.startsWith("/api/compare") && hasSessionCookie) &&
        !url.pathname.startsWith("/api/release") &&
        !url.pathname.startsWith("/api/health") &&
        !url.pathname.startsWith("/api/auth/") &&
        !url.pathname.startsWith("/api/x1/") &&
        !url.pathname.startsWith("/api/x2/");
      if (!isPublicEdgeCached) {
        secured.headers.set("Cache-Control", "private, no-store");
      }
    }
    // Low-noise, privacy-safe operational signal ONLY for 5xx, rate-limits, or slow API handlers.
    // Never logs query strings, Body IDs, cookies, message content, or secrets.
    if (
      secured.status >= 500 ||
      secured.status === 429 ||
      (isApi && durationMs > 1500)
    ) {
      console.warn(
        JSON.stringify({
          event: "ss_api_signal",
          requestId: correlationId,
          method: request.method,
          path: url.pathname,
          status: secured.status,
          durationMs,
        }),
      );
    }
    return secured;
  },
};
export default worker;
