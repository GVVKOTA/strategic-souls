import { env } from "cloudflare:workers";
import { evaluateHealthReadiness } from "../../../backend/services/health";
import { resolveIndianApiConfig } from "../../../backend/services/market-data/providers";
import {
  getIndianApiUsageState,
  getNifty500CacheStatus,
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
        cachedNifty500: number;
        freshNifty500: number;
        totalNifty500: number;
        circuitOpen: boolean;
        estimatedRemainingCredits: number;
      }
    | undefined;
  if (mode === "ready") {
    const config = resolveIndianApiConfig();
    const [cache, usage] = await Promise.all([
      getNifty500CacheStatus().catch(() => null),
      getIndianApiUsageState().catch(() => null),
    ]);
    marketData = {
      provider: "IndianAPI",
      configured: config.configured,
      host: config.host,
      cachedNifty500: cache?.cachedTotal ?? 0,
      freshNifty500: cache?.cachedFresh ?? 0,
      totalNifty500: cache?.totalUniverse ?? 500,
      circuitOpen: Boolean(usage?.circuitOpen),
      estimatedRemainingCredits: usage?.estimatedRemaining ?? 0,
    };
  }
  const result = await evaluateHealthReadiness({
    mode,
    db: env.DB ?? null,
    buildCommit,
    workerVersionId,
    includeHeartbeats: true,
    marketData,
  });
  return Response.json(result.body, {
    status: result.statusCode,
    headers: HEADERS,
  });
}
