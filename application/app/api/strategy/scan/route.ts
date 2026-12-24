/**
 * Strategic Souls — Strategy Scan Execution Endpoint.
 * Runs Classic, Advanced (Build / Discover NL-to-AST / Draw), and Watchlist Soul Scans
 * synchronously against real cached daily/intraday OHLCV from src/lib/marketData.ts.
 */
import { getAuthenticatedUser } from "../../../../backend/auth/session";
import { account, rate } from "../../../../database/queries/repository";
import {
  assertAdultConsent,
  body,
  HttpError,
  protectMutation,
} from "../../../../backend/middleware/security";
import {
  ScanActionError,
  cancelMarketScan,
  listActiveMarketScans,
  marketScanStatus,
} from "../../../../backend/services/research/market-scan-jobs";
import {
  captureFrozenSoulMemory,
  runLiveSoulMemoryEvaluation,
} from "../../../../backend/services/research/soul-memory";
import { getScanLineage } from "../../../../backend/services/research/reproducible-research";
import { mutateWorkspace } from "../../../../backend/services/research/workspace";
import { compileFormula, evaluateScan } from "../../../../backend/engines/scan";
import { researchUniverse } from "../../../../backend/services/market-data/data-service";
import type { Interval } from "../../../../backend/services/market-data/data-types";

export const dynamic = "force-dynamic";
const MAX_SCAN_BODY_BYTES = 524_288;

const DAILY_FEATURED_SCANS = Object.freeze([
  {
    id: "ema20-breakout",
    label: "EMA 20 Breakout",
    presetId: "classic-01-close-cross-above-ema20",
    formula: "crossesAbove(close, ema(close, 20))",
  },
  {
    id: "rsi-oversold-30",
    label: "RSI Oversold < 30",
    presetId: "classic-05-rsi14-cross-above-30",
    formula: "rsi(close, 14) < 30",
  },
  {
    id: "volume-surge-15x",
    label: "Volume Surge 1.5x",
    presetId: "classic-11-volume-surge-1-5x",
    formula: "volume >= lag(sma(volume, 20), 1) * 1.5",
  },
  {
    id: "macd-bullish-cross",
    label: "MACD Bullish Cross",
    presetId: "classic-07-macd-bullish-crossover",
    formula: "crossesAbove(macd(close, 12, 26), macdsignal(close, 12, 26, 9))",
  },
]);

function guestRateKey(request: Request): string {
  const ip =
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "guest";
  return `guest-scan:${ip.slice(0, 48)}`;
}

async function computeFeaturedDailyCounts() {
  const data = await researchUniverse("guest", {
    interval: "1d",
    universePreset: "MARKET",
    limit: 50,
  });
  const asOf = data.asOf;
  const items = DAILY_FEATURED_SCANS.map((preset) => {
    try {
      const rule = compileFormula(preset.formula);
      const report = evaluateScan(rule, data.datasets, asOf);
      return {
        id: preset.id,
        label: preset.label,
        presetId: preset.presetId,
        formula: preset.formula,
        matched: report.matches,
        eligible: report.eligible,
      };
    } catch {
      return {
        id: preset.id,
        label: preset.label,
        presetId: preset.presetId,
        formula: preset.formula,
        matched: 0,
        eligible: data.datasets.length,
      };
    }
  });
  return { asOf, universeCount: data.datasets.length, items };
}

async function handle(request: Request): Promise<Response> {
  const traceId = crypto.randomUUID();
  const started = Date.now();
  const headers = { "Cache-Control": "private, no-store", "X-Scan-Trace-Id": traceId };
  try {
    const searchParams = new URL(request.url).searchParams;
    if (request.method === "GET" && searchParams.get("featured") === "1") {
      await rate(guestRateKey(request) + ":featured", 60, 60_000).catch(() => {});
      const featured = await computeFeaturedDailyCounts();
      return Response.json(
        { ok: true, featured },
        {
          headers: {
            "Cache-Control": "public, max-age=60, stale-while-revalidate=120",
            "X-Scan-Trace-Id": traceId,
          },
        },
      );
    }

    const user = await getAuthenticatedUser(request);
    if (!user) {
      if (request.method === "POST") {
        protectMutation(request, MAX_SCAN_BODY_BYTES);
        const guestInput = await body(request, MAX_SCAN_BODY_BYTES);
        if (String(guestInput.action ?? "") === "preview-classic") {
          await rate(guestRateKey(request) + ":preview", 30, 60_000);
          const rawFormula = String(guestInput.formula ?? "").trim();
          if (!rawFormula || rawFormula.length > 600) {
            throw new HttpError(400, "Enter a valid Classic scan formula.");
          }
          const rawIv = String(guestInput.interval ?? "1d").trim();
          const interval: Interval = ["30m", "1h", "3h", "6h", "1d"].includes(rawIv)
            ? (rawIv as Interval)
            : "1d";
          const rule = compileFormula(rawFormula);
          const data = await researchUniverse("guest", {
            interval,
            universePreset: "MARKET",
            limit: 50,
            formulaDependencies: rule.dependencies,
            traceId,
          });
          const report = evaluateScan(rule, data.datasets, data.asOf);
          return Response.json(
            {
              ok: true,
              preview: true,
              id: `preview-${traceId.slice(0, 12)}`,
              results: report,
              source: data.source,
            },
            { headers },
          );
        }
      }
      throw new HttpError(401, "Sign in to run Soul Scans.");
    }
    await rate(user.userId + ":x51-scan-req", 90, 60_000);
    const current = await account(user.userId);
    assertAdultConsent(
      !!current &&
        current.adult_confirmed === 1 &&
        current.consent_version === "2026-11-14-v4",
    );
    if (request.method === "GET") {
      const jobId = searchParams.get("jobId");
      if (jobId) {
        return Response.json(await marketScanStatus(user.userId, jobId, true), { headers });
      }
      const lineageScanId = searchParams.get("lineage");
      if (lineageScanId && /^[a-zA-Z0-9_-]{8,80}$/.test(lineageScanId)) {
        return Response.json(await getScanLineage(user.userId, lineageScanId), { headers });
      }
      if (searchParams.get("soulMemory") === "1") {
        await runLiveSoulMemoryEvaluation(user.userId).catch(() => null);
        const mem = await captureFrozenSoulMemory(user.userId, Date.now());
        return Response.json(
          {
            soulMemory: {
              version: mem.scoreVersion,
              istDay: mem.istDay,
              stateVersion: mem.stateVersion,
              status: mem.status,
              scansAnalyzed: mem.scansAnalyzed,
              distinctSignals: mem.distinctSignals,
              evaluatedOutcomes: mem.evaluatedOutcomes,
              instrumentsEvaluated: mem.instrumentsEvaluated ?? 0,
              asOfCutoff: mem.asOfCutoff,
              resetsAtUtc: mem.resetsAtUtc,
              resetLabel: "Resets 00:00 IST",
              note: "Point-in-time bounded 0–100 daily research ranking (no look-ahead). Resets at 00:00 IST without modifying your Scan History archive.",
            },
          },
          { headers },
        );
      }
      await runLiveSoulMemoryEvaluation(user.userId).catch(() => null);
      const [jobs, mem] = await Promise.all([
        listActiveMarketScans(user.userId),
        captureFrozenSoulMemory(user.userId, Date.now()),
      ]);
      return Response.json(
        {
          jobs,
          soulMemory: {
            version: mem.scoreVersion,
            istDay: mem.istDay,
            stateVersion: mem.stateVersion,
            status: mem.status,
            scansAnalyzed: mem.scansAnalyzed,
            distinctSignals: mem.distinctSignals,
            evaluatedOutcomes: mem.evaluatedOutcomes,
            instrumentsEvaluated: mem.instrumentsEvaluated ?? 0,
            asOfCutoff: mem.asOfCutoff,
            resetsAtUtc: mem.resetsAtUtc,
            resetLabel: "Resets 00:00 IST",
            note: "Point-in-time bounded 0–100 daily research ranking (no look-ahead). Resets at 00:00 IST without modifying your Scan History archive.",
          },
        },
        { headers },
      );
    }

    protectMutation(request, MAX_SCAN_BODY_BYTES);
    const input = await body(request, MAX_SCAN_BODY_BYTES);
    const action = String(input.action ?? "");
    if (
      ![
        "preflight-scan",
        "run-scan",
        "parse-discover",
        "run-draw-scan",
        "cancel",
        "run-watchlist-scan",
        "run-watchlist-draw",
      ].includes(action)
    ) {
      throw new HttpError(400, "Unsupported strategy scan action.");
    }
    if (action === "cancel") {
      return Response.json(await cancelMarketScan(user.userId, input.jobId), { headers });
    }

    const normalizedInput: Record<string, unknown> =
      action === "run-watchlist-scan" || action === "run-watchlist-draw"
        ? {
            ...input,
            action: action === "run-watchlist-scan" ? "run-scan" : "run-draw-scan",
            universe: "CONNECTED_MARKETS",
            universePreset: "MY_WATCHLIST",
          }
        : input.universePreset === "NIFTY_500" || input.universe === "NIFTY_500"
          ? {
              ...input,
              universe: "CONNECTED_MARKETS",
              universePreset: "MARKET",
            }
          : input;

    const result = await mutateWorkspace(user.userId, normalizedInput, traceId);
    console.info({ event: "soul_scan_request", traceId, action, status: 200, durationMs: Date.now() - started });
    return Response.json({ ok: true, ...result }, { headers });
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 503;
    const errorCode = err instanceof ScanActionError ? err.errorCode : undefined;
    const retryable = err instanceof ScanActionError ? err.retryable : status >= 500;
    const details = err instanceof ScanActionError ? err.details : undefined;
    console.warn({ event: "soul_scan_request", traceId, status, errorCode, durationMs: Date.now() - started });
    return Response.json(
      {
        error:
          err instanceof HttpError
            ? err.message
            : "Strategy scan unavailable. Retry with the same request to confirm its result.",
        ...(errorCode ? { errorCode } : {}),
        retryable,
        traceId,
        ...(details ? { details } : {}),
      },
      { status, headers },
    );
  }
}

export const GET = handle;
export const POST = handle;
