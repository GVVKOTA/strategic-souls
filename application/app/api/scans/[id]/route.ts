import { getAuthenticatedUser } from "../../../../backend/auth/session";
import { database } from "../../../../database/queries/repository";
import {
  HttpError,
  protectMutation,
} from "../../../../backend/middleware/security";

export const dynamic = "force-dynamic";

const SCAN_ID_RE = /^[A-Za-z0-9_-]{4,120}$/;

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    protectMutation(request, 4096);
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json(
        { error: "Sign in to delete saved scans." },
        { status: 401, headers },
      );
    }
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
