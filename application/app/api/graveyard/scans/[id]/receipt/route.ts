import { getAuthenticatedUser } from "../../../../../../backend/auth/session";
import { HttpError } from "../../../../../../backend/middleware/security";
import {
  getGraveyardReceipt,
  GraveyardServiceError,
} from "../../../../../../backend/services/graveyard/scanService";
import { database } from "../../../../../../database/queries/repository";

export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json(
        { error: "Sign in to view this Graveyard receipt." },
        { status: 401, headers: HEADERS },
      );
    }

    const { id } = await context.params;
    const scanId = typeof id === "string" ? id.trim() : "";
    if (!scanId || scanId.length > 64) {
      return Response.json(
        { error: "Invalid scan identifier." },
        { status: 400, headers: HEADERS },
      );
    }

    const result = await getGraveyardReceipt({
      db: database(),
      userId: user.userId,
      scanId,
    });
    return Response.json(result, { status: 200, headers: HEADERS });
  } catch (err) {
    if (err instanceof GraveyardServiceError) {
      return Response.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: HEADERS },
      );
    }
    if (err instanceof HttpError) {
      return Response.json(
        { error: err.message },
        { status: err.status, headers: HEADERS },
      );
    }
    return Response.json(
      { error: "Unable to load Graveyard receipt right now." },
      { status: 500, headers: HEADERS },
    );
  }
}
