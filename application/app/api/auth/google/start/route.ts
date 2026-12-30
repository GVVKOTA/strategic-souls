import { buildGoogleStartResponse } from "../../../../../backend/auth/google-oauth";
import { sha256Hex } from "../../../../../backend/auth/session";
import { HttpError } from "../../../../../backend/middleware/security";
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
    const ipHash = await sha256Hex(`g-start:${clientIpFrom(request)}`);
    await rate(`auth:gstart:${ipHash.slice(0, 24)}`, 30, 900_000);
    return await buildGoogleStartResponse(request);
  } catch (err) {
    if (err instanceof HttpError && err.status === 429) {
      return Response.json(
        { error: err.message },
        {
          status: 429,
          headers: {
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    }
    const origin = new URL(request.url).origin;
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${origin}/signin?error=google_failed`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
}
