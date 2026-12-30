import { getAuthenticatedUser } from "../../../../backend/auth/session";
import {
  body,
  HttpError,
  protectMutation,
} from "../../../../backend/middleware/security";
import {
  GraveyardServiceError,
  recordNormalGraveyardScan,
} from "../../../../backend/services/graveyard/scanService";
import { database, rate } from "../../../../database/queries/repository";

export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(request: Request): Promise<Response> {
  try {
    protectMutation(request, 4096);
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json(
        { error: "Sign in to record scans in your Soul Graveyard." },
        { status: 401, headers: HEADERS },
      );
    }

    await rate(`graveyard:scan:normal:${user.userId}`, 60, 60 * 60 * 1000);
    const input = await body(request, 4096);
    const symbol = typeof input.symbol === "string" ? input.symbol.trim() : "";
    if (!symbol) {
      return Response.json(
        { error: "Symbol is required." },
        { status: 400, headers: HEADERS },
      );
    }

    const result = await recordNormalGraveyardScan({
      db: database(),
      userId: user.userId,
      symbol,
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
      { error: "Unable to record normal scan snapshot right now." },
      { status: 500, headers: HEADERS },
    );
  }
}
