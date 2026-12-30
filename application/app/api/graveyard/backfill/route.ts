import { getAuthenticatedUser } from "../../../../backend/auth/session";
import {
  body,
  HttpError,
  protectMutation,
} from "../../../../backend/middleware/security";
import {
  runGraveyardBackfill,
  type BackfillInputItem,
} from "../../../../backend/services/graveyard/backfillEngine";
import { database, rate } from "../../../../database/queries/repository";

export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(request: Request): Promise<Response> {
  try {
    protectMutation(request, 16384);
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json(
        { error: "Sign in to seed your Soul Graveyard with past research." },
        { status: 401, headers: HEADERS },
      );
    }

    await rate(`graveyard:backfill:${user.userId}`, 10, 60 * 60 * 1000);
    const input = await body(request, 16384);
    const rawItems = input.items;
    if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 10) {
      return Response.json(
        { error: "Provide between 1 and 10 historical research items." },
        { status: 400, headers: HEADERS },
      );
    }

    const items: BackfillInputItem[] = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== "object") {
        return Response.json(
          { error: "Each item must include a symbol and approximate_date." },
          { status: 400, headers: HEADERS },
        );
      }
      const obj = raw as Record<string, unknown>;
      const symbol = typeof obj.symbol === "string" ? obj.symbol.trim() : "";
      const approxDate =
        typeof obj.approximate_date === "string"
          ? obj.approximate_date.trim().slice(0, 10)
          : "";
      if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(approxDate)) {
        return Response.json(
          {
            error:
              "Each item requires a valid symbol and YYYY-MM-DD approximate_date.",
          },
          { status: 400, headers: HEADERS },
        );
      }
      items.push({
        symbol,
        approximate_date: approxDate,
        setup_tag:
          typeof obj.setup_tag === "string"
            ? obj.setup_tag.trim().slice(0, 48)
            : null,
        thesis_note:
          typeof obj.thesis_note === "string"
            ? obj.thesis_note.trim().slice(0, 180)
            : null,
      });
    }

    const result = await runGraveyardBackfill({
      db: database(),
      userId: user.userId,
      items,
    });

    return Response.json({ ok: true, ...result }, { status: 200, headers: HEADERS });
  } catch (err) {
    if (err instanceof HttpError) {
      return Response.json(
        { error: err.message },
        { status: err.status, headers: HEADERS },
      );
    }
    return Response.json(
      { error: "Unable to process historical backfill right now." },
      { status: 500, headers: HEADERS },
    );
  }
}
