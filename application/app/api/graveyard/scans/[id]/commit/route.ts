import { getAuthenticatedUser } from "../../../../../../backend/auth/session";
import {
  body,
  HttpError,
  protectMutation,
} from "../../../../../../backend/middleware/security";
import {
  commitGraveyardThesis,
  GraveyardServiceError,
  type InvalidationRule,
} from "../../../../../../backend/services/graveyard/scanService";
import { database, rate } from "../../../../../../database/queries/repository";

export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    protectMutation(request, 4096);
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json(
        { error: "Sign in to commit a research thesis." },
        { status: 401, headers: HEADERS },
      );
    }

    await rate(`graveyard:commit:${user.userId}`, 40, 60 * 60 * 1000);
    const { id } = await context.params;
    const scanId = typeof id === "string" ? id.trim() : "";
    if (!scanId || scanId.length > 64) {
      return Response.json(
        { error: "Invalid scan identifier." },
        { status: 400, headers: HEADERS },
      );
    }

    const input = await body(request, 4096);
    const rawRule =
      typeof input.invalidation_rule === "string"
        ? input.invalidation_rule.trim().toUpperCase()
        : "MANUAL";
    if (
      rawRule !== "PRICE_BREACH" &&
      rawRule !== "BELOW_50DMA" &&
      rawRule !== "MANUAL"
    ) {
      return Response.json(
        {
          error:
            "invalidation_rule must be PRICE_BREACH, BELOW_50DMA, or MANUAL.",
        },
        { status: 400, headers: HEADERS },
      );
    }

    const thesisNote =
      typeof input.thesis_note === "string" ? input.thesis_note.trim() : null;
    if (thesisNote && thesisNote.length > 180) {
      return Response.json(
        { error: "Thesis note must be 180 characters or fewer." },
        { status: 400, headers: HEADERS },
      );
    }

    const result = await commitGraveyardThesis({
      db: database(),
      userId: user.userId,
      scanId,
      setupTag: typeof input.setup_tag === "string" ? input.setup_tag : null,
      thesisNote,
      invalidationPrice:
        input.invalidation_price === null ||
        input.invalidation_price === undefined ||
        input.invalidation_price === ""
          ? null
          : Number(input.invalidation_price),
      invalidationRule: rawRule as InvalidationRule,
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
      { error: "Unable to commit thesis right now." },
      { status: 500, headers: HEADERS },
    );
  }
}
