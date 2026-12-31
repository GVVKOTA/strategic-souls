import { env } from "cloudflare:workers";
import { evaluateHealthReadiness } from "../../../backend/services/health";
import { resolveIndianApiConfig } from "../../../backend/services/market-data/providers";
import { APP_RELEASE } from "../../../backend/services/release-meta";
import {
  getIndianApiUsageState,
  getNifty50CacheStatus,
} from "../../../src/lib/marketData";
export const dynamic = "force-dynamic";
const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
export async function GET(request: Request): Promise<Response> {
  const mode = new URL(request.url).searchParams.get("mode") === "live" ? "live" : "ready";
  const buildCommit =
    typeof process === "undefined" ? null : process.env.STRATEGIC_SOULS_BUILD_SHA ?? null;
  const workerVersionId = env.CF_VERSION_METADATA?.id ?? null;
  let marketData:
    | {
        provider: "IndianAPI";
        configured: boolean;
        host: string;
        cachedNifty50: number;
        freshNifty50: number;
        onLatestBarDateCount: number;
        laggingNifty50: number;
        latestBarDate: string | null;
        totalNifty50: number;
        circuitOpen: boolean;
        estimatedRemainingCredits: number;
      }
    | undefined;
  if (mode === "ready") {
    const config = resolveIndianApiConfig();
    const [cache, usage] = await Promise.all([
      getNifty50CacheStatus().catch(() => null),
      getIndianApiUsageState().catch(() => null),
    ]);
    marketData = {
      provider: "IndianAPI",
      configured: config.configured,
      host: config.host,
      cachedNifty50: cache?.cachedTotal ?? 0,
      freshNifty50: cache?.cachedFresh ?? 0,
      onLatestBarDateCount: cache?.onLatestBarDateCount ?? 0,
      laggingNifty50: cache?.laggingCount ?? 0,
      latestBarDate: cache?.latestBarDate ?? null,
      totalNifty50: cache?.totalUniverse ?? 50,
      circuitOpen: Boolean(usage?.circuitOpen),
      estimatedRemainingCredits: usage?.estimatedRemaining ?? 0,
    };
  }
  const result = await evaluateHealthReadiness({
    mode,
    db: env.DB ?? null,
    releaseVersion: APP_RELEASE.versionLabel,
    buildCommit,
    workerVersionId,
    includeHeartbeats: true,
    includeDiagnostics: true,
    marketData,
  });
  return Response.json(result.body, {
    status: result.statusCode,
    headers: HEADERS,
  });
}
