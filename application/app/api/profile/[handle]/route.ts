import { getAuthenticatedUser } from "../../../../backend/auth/session";
import { HttpError } from "../../../../backend/middleware/security";
import { getCanonicalPublicProfile } from "../../../../backend/services/profile/public-profile";

export const dynamic = "force-dynamic";

function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ handle: string }> },
): Promise<Response> {
  try {
    const { handle } = await context.params;
    const url = new URL(request.url);
    const viewAsPublic = url.searchParams.get("asPublic") === "1";
    const user = await getAuthenticatedUser(request).catch(() => null);
    const payload = await getCanonicalPublicProfile(
      user?.userId ?? null,
      handle,
      { viewAsPublic },
    );
    return json(payload, 200);
  } catch (error) {
    if (error instanceof HttpError) {
      return json({ error: error.message }, error.status);
    }
    return json({ error: "Profile is currently unavailable." }, 503);
  }
}
