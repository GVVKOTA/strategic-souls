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
import { captureFrozenSoulMemory } from "../../../../backend/services/research/soul-memory";
import { getScanLineage } from "../../../../backend/services/research/reproducible-research";
import { mutateWorkspace } from "../../../../backend/services/research/workspace";

export const dynamic = "force-dynamic";
const MAX_SCAN_BODY_BYTES = 524_288;

async function handle(request: Request): Promise<Response> {
  const traceId = crypto.randomUUID();
  const started = Date.now();
  const headers = { "Cache-Control": "private, no-store", "X-Scan-Trace-Id": traceId };
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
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
      const searchParams = new URL(request.url).searchParams;
      const jobId = searchParams.get("jobId");
      if (jobId) {
        return Response.json(await marketScanStatus(user.userId, jobId, true), { headers });
      }
      const lineageScanId = searchParams.get("lineage");
      if (lineageScanId && /^[a-zA-Z0-9_-]{8,80}$/.test(lineageScanId)) {
        return Response.json(await getScanLineage(user.userId, lineageScanId), { headers });
      }
      if (searchParams.get("soulMemory") === "1") {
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
              asOfCutoff: mem.asOfCutoff,
              resetsAtUtc: mem.resetsAtUtc,
              resetLabel: "Resets 00:00 IST",
              note: "Point-in-time bounded 0–100 daily research ranking (no look-ahead). Resets at 00:00 IST without modifying your GRAVEYARD archive.",
            },
          },
          { headers },
        );
      }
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
            asOfCutoff: mem.asOfCutoff,
            resetsAtUtc: mem.resetsAtUtc,
            resetLabel: "Resets 00:00 IST",
            note: "Point-in-time bounded 0–100 daily research ranking (no look-ahead). Resets at 00:00 IST without modifying your GRAVEYARD archive.",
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
