import { getAuthenticatedUser } from "../../../../backend/auth/session";
import { HttpError } from "../../../../backend/middleware/security";
import { getGraveyardOverview } from "../../../../backend/services/graveyard/scanService";
import { database } from "../../../../database/queries/repository";

export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json(
        { error: "Sign in to view your Soul Graveyard Vault." },
        { status: 401, headers: HEADERS },
      );
    }

    const url = new URL(request.url);
    const rawTab = url.searchParams.get("tab") ?? "buried";
    const tab =
      rawTab === "active" || rawTab === "buried" || rawTab === "committed"
        ? rawTab
        : "buried";
    const regime = url.searchParams.get("regime");
    const invalidatedOnly = url.searchParams.get("invalidated") === "1";
    const rawSort = url.searchParams.get("sort") ?? "newest";
    const sort =
      rawSort === "newest" ||
      rawSort === "best_alpha" ||
      rawSort === "worst_alpha"
        ? rawSort
        : "newest";
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const summaryOnly = url.searchParams.get("summary") === "1";

    const result = await getGraveyardOverview({
      db: database(),
      userId: user.userId,
      tab,
      regime,
      invalidatedOnly,
      sort,
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
      summaryOnly,
    });

    return Response.json(result, { status: 200, headers: HEADERS });
  } catch (err) {
    if (err instanceof HttpError) {
      return Response.json(
        { error: err.message },
        { status: err.status, headers: HEADERS },
      );
    }
    return Response.json(
      { error: "Unable to load Soul Graveyard overview right now." },
      { status: 500, headers: HEADERS },
    );
  }
}
