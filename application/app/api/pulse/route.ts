import { getAuthenticatedUser } from "../../../backend/auth/session";
import { isPublicExchangeRedistributionEnabled } from "../../../src/lib/marketData";
import { withPublicEdgeCache } from "../../../backend/middleware/edge-cache";
import { GET as strategyScanGet } from "../strategy/scan/route";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const publicAllowed = isPublicExchangeRedistributionEnabled();
  const user = publicAllowed
    ? null
    : await getAuthenticatedUser(request).catch(() => null);
  const url = new URL(request.url);
  url.searchParams.set("featured", "1");
  const forwarded = new Request(url.toString(), {
    method: "GET",
    headers: request.headers,
  });
  return await withPublicEdgeCache(
    request,
    { tags: ["eod-market"], isPrivate: !publicAllowed && Boolean(user) },
    async () => strategyScanGet(forwarded),
  );
}
