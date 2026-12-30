import { getAuthenticatedUser } from "../../../../backend/auth/session";
import { database, rate } from "../../../../database/queries/repository";
import { HttpError } from "../../../../backend/middleware/security";

export const dynamic = "force-dynamic";

const SCAN_ID_RE = /^[A-Za-z0-9_-]{4,120}$/;

function protectScanDelete(request: Request, maxBytes = 4096): void {
  const expectedOrigin = new URL(request.url).origin;
  const secFetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (
    secFetchSite &&
    secFetchSite !== "same-origin" &&
    secFetchSite !== "none"
  ) {
    throw new HttpError(403, "Cross-origin request rejected.");
  }
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  if (origin) {
    if (origin !== expectedOrigin) {
      throw new HttpError(403, "Cross-origin request rejected.");
    }
  } else if (referer) {
    let refOrigin = "";
    try {
      refOrigin = new URL(referer).origin;
    } catch {
      refOrigin = "";
    }
    if (refOrigin !== expectedOrigin) {
      throw new HttpError(403, "Cross-origin request rejected.");
    }
  } else {
    throw new HttpError(403, "Cross-origin request rejected.");
  }
  const length = Number(request.headers.get("content-length") || 0);
  if (length > maxBytes) {
    throw new HttpError(413, "Request too large.");
  }
  const contentType = request.headers.get("content-type")?.trim().toLowerCase();
  if (
    (contentType && !contentType.startsWith("application/json")) ||
    (length > 0 && !contentType)
  ) {
    throw new HttpError(415, "JSON content type required.");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    protectScanDelete(request, 4096);
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json(
        { error: "Sign in to delete saved scans." },
        { status: 401, headers },
      );
    }
    await rate(`scan-delete:${user.userId}`, 40, 60_000);
    const { id } = await context.params;
    const cleanId = typeof id === "string" ? id.trim() : "";
    if (!SCAN_ID_RE.test(cleanId)) {
      return Response.json(
        { error: "Invalid scan identifier." },
        { status: 400, headers },
      );
    }
    const result = await database()
      .prepare("DELETE FROM x1_scans WHERE id = ? AND subject = ?")
      .bind(cleanId, user.userId)
      .run();
    const deletedCount = Number(result?.meta?.changes ?? 0);
    if (deletedCount === 0) {
      return Response.json(
        { error: "Saved scan not found." },
        { status: 404, headers },
      );
    }
    return Response.json(
      { deleted: true, id: cleanId },
      { status: 200, headers },
    );
  } catch (error) {
    if (error instanceof HttpError) {
      return Response.json(
        { error: error.message },
        { status: error.status, headers },
      );
    }
    return Response.json(
      { error: "Could not delete saved scan." },
      { status: 500, headers },
    );
  }
}
