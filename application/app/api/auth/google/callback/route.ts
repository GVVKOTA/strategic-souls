import {
  clearOAuthStateCookie,
  handleGoogleCallbackRequest,
} from "../../../../../backend/auth/google-oauth";
import { sha256Hex } from "../../../../../backend/auth/session";
import { rate } from "../../../../../database/queries/repository";

export const dynamic = "force-dynamic";

function clientIpFrom(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local"
  ).slice(0, 64);
}

export async function GET(request: Request): Promise<Response> {
  try {
    const ipHash = await sha256Hex(`g-cb:${clientIpFrom(request)}`);
    await rate(`auth:gcb:${ipHash.slice(0, 24)}`, 30, 900_000);
    return await handleGoogleCallbackRequest(request);
  } catch {
    const origin = new URL(request.url).origin;
    const headers = new Headers({
      Location: `${origin}/signin?error=google_failed`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    headers.append("Set-Cookie", clearOAuthStateCookie(request));
    return new Response(null, { status: 302, headers });
  }
}
