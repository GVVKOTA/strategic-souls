import { getAuthenticatedUser } from "../../../../backend/auth/session";
import { database, rate } from "../../../../database/queries/repository";
import {
  body,
  HttpError,
  protectMutation,
} from "../../../../backend/middleware/security";

export const dynamic = "force-dynamic";

const SCAN_ID_RE = /^[A-Za-z0-9_-]{4,120}$/;
const MAX_BULK_DELETE = 100;

function isZeroMatchPayload(rawPayload: string): boolean {
  try {
    const parsed = JSON.parse(rawPayload) as {
      results?: { matches?: number | null };
    };
    return parsed?.results?.matches === 0;
  } catch {
    return false;
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    protectMutation(request, 65_536);
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json(
        { error: "Sign in to delete saved scans." },
        { status: 401, headers },
      );
    }
    await rate(`scan-bulk-delete:${user.userId}`, 15, 60_000);
    const input = await body(request, 65_536);
    const mode = typeof input.mode === "string" ? input.mode.trim() : "";
    const db = database();
    let targetIds: string[] = [];

    if (mode === "zero-match") {
      const rows = await db
        .prepare(
          "SELECT id, payload FROM x1_scans WHERE subject = ? ORDER BY created_at DESC LIMIT 500",
        )
        .bind(user.userId)
        .all<{ id: string; payload: string }>();
      for (const row of rows.results ?? []) {
        if (isZeroMatchPayload(row.payload)) {
          targetIds.push(row.id);
          if (targetIds.length >= MAX_BULK_DELETE) break;
        }
      }
    } else if (Array.isArray(input.ids)) {
      if (input.ids.length === 0) {
        return Response.json(
          { error: "Provide at least one scan ID to delete." },
          { status: 400, headers },
        );
      }
      if (input.ids.length > MAX_BULK_DELETE) {
        return Response.json(
          { error: `Delete at most ${MAX_BULK_DELETE} scans at once.` },
          { status: 400, headers },
        );
      }
      const unique = new Set<string>();
      for (const raw of input.ids) {
        if (typeof raw !== "string" || !SCAN_ID_RE.test(raw.trim())) {
          return Response.json(
            { error: "Invalid scan identifier in bulk delete list." },
            { status: 400, headers },
          );
        }
        unique.add(raw.trim());
      }
      const candidateIds = [...unique];
      const placeholders = candidateIds.map(() => "?").join(", ");
      const owned = await db
        .prepare(
          `SELECT id FROM x1_scans WHERE subject = ? AND id IN (${placeholders})`,
        )
        .bind(user.userId, ...candidateIds)
        .all<{ id: string }>();
      targetIds = (owned.results ?? []).map((r) => r.id);
    } else {
      return Response.json(
        { error: "Specify { ids: string[] } or { mode: 'zero-match' }." },
        { status: 400, headers },
      );
    }

    if (targetIds.length > 0) {
      const placeholders = targetIds.map(() => "?").join(", ");
      await db
        .prepare(
          `DELETE FROM x1_scans WHERE subject = ? AND id IN (${placeholders})`,
        )
        .bind(user.userId, ...targetIds)
        .run();
    }

    return Response.json(
      { deleted: true, deletedIds: targetIds, count: targetIds.length },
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
      { error: "Could not delete saved scans." },
      { status: 500, headers },
    );
  }
}
