import { env } from "cloudflare:workers";
import { resolveIndianApiConfig } from "../../../backend/services/market-data/providers";
import { sharedUniverseReadiness } from "../../../backend/services/market-data/shared-history";
import { AVATAR_CATALOG } from "../../../backend/services/profile/avatars";
import { BANNER_PRESETS } from "../../../backend/services/profile/banners";
import { APP_RELEASE } from "../../../backend/services/release-meta";
import {
  ADVANCED_DAILY_LIMIT,
  ADVANCED_ROLLING_LIMIT,
  CLASSIC_DAILY_LIMIT,
} from "../../../backend/services/research/scan-quota";
import { isPublicExchangeRedistributionEnabled } from "../../../src/lib/marketData";
export const dynamic = "force-dynamic";
export async function GET() {
  const indianApi = resolveIndianApiConfig();
  const readiness = await sharedUniverseReadiness().catch(() => null);
  const publicRedistribution = isPublicExchangeRedistributionEnabled();
  const buildCommit =
    typeof process === "undefined"
      ? null
      : (process.env.STRATEGIC_SOULS_BUILD_SHA ?? null);
  const workerVersionId = env.CF_VERSION_METADATA?.id ?? null;
  const intradayIntervalsSupported = (
    readiness?.eligibleIntervals ?? []
  ).filter(
    (interval): interval is "30m" | "1h" | "3h" | "6h" =>
      interval === "30m" ||
      interval === "1h" ||
      interval === "3h" ||
      interval === "6h",
  );
  return Response.json(
    {
      product: APP_RELEASE.productName,
      organization: APP_RELEASE.organization,
      release: APP_RELEASE.releaseTrack,
      releaseName: APP_RELEASE.versionLabel,
      workspaceExperience: APP_RELEASE.workspaceExperience,
      supportEmail: APP_RELEASE.supportEmail,
      targetLaunchDate: APP_RELEASE.targetLaunchDate,
      revisionMarker: APP_RELEASE.revisionMarker,
      buildCommit,
      workerVersionId,
      provenance: buildCommit && workerVersionId ? "IDENTIFIED" : "UNAVAILABLE",
      dashboards: ["Global", "Strategy", "Workspace", "Community"],
      globalMarketTiles: 8,
      exchangeVenues: 24,
      classicPresets: 50,
      classicDailyLimit: CLASSIC_DAILY_LIMIT,
      advancedDailyLimit: ADVANCED_DAILY_LIMIT,
      advancedRollingLimit: ADVANCED_ROLLING_LIMIT,
      activeTimeframes: ["1d"],
      avatarPresets: AVATAR_CATALOG.length,
      profileBannerPresets: BANNER_PRESETS.length,
      portfolioBackdropPresets: 8,
      indianStatesAndUts: 36,
      earthMapBasemap:
        "2D Vector Macro Map default with opt-in 3D Earth (NASA Blue Marble Next Generation & VIIRS Black Marble, Public Domain)",
      auth: "Session authentication (email/password + optional Google OAuth PKCE)",
      capabilities: {
        publicOfficialReferences: true,
        indianApiConfigured: indianApi.configured,
        sharedCommercialMarketData:
          publicRedistribution &&
          (readiness?.status === "READY" || readiness?.status === "PARTIAL"),
        intradayIntervalsSupported,
        ohlcSupported: false,
        tradingExecutionEnabled: false,
      },
      marketData: {
        provider: "IndianAPI",
        host: indianApi.host,
        universe: "NIFTY_50",
        cronSchedule: "15,20,25 10 * * 1-5",
        publicSources:
          "ECB daily reference FX, US Treasury daily par yields, USGS M4.5+ earthquakes, and NASA EONET open natural events.",
        readOnlyOnly: true,
      },
      data: "ECB daily reference FX, US Treasury daily par yields, USGS/NASA EONET official public feeds, and cached IndianAPI Nifty 50 daily close + volume and MCX INR commodities.",
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
