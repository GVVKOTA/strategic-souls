import { getAuthenticatedUser } from "../../../../backend/auth/session";
import { HttpError } from "../../../../backend/middleware/security";
import { checkHandleAvailability } from "../../../../backend/services/profile/profile";
import { rate } from "../../../../database/queries/repository";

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

export async function GET(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request).catch(() => null);
    const ip =
      request.headers.get("cf-connecting-ip") ||
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "local";
    const bucket = user?.userId
      ? `handle-check:${user.userId}`
      : `handle-check:ip:${ip.slice(0, 48)}`;
    await rate(bucket, 60, 60_000);
    const rawHandle = new URL(request.url).searchParams.get("handle") ?? "";
    const result = await checkHandleAvailability(
      rawHandle,
      user?.userId ?? null,
    );
    return json(result, 200);
  } catch (error) {
    if (error instanceof HttpError) {
      return json({ error: error.message }, error.status);
    }
    return json({ error: "Could not verify handle availability." }, 503);
  }
}
