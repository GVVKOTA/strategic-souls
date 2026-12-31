import {
  clearSessionCookie,
  getAuthenticatedUser,
} from "../../../backend/auth/session";
import { database, account, history, rate } from "../../../database/queries/repository";
import {
  HttpError,
  protectMutation,
  body,
  assertAdultConsent,
  DISABLED_FEATURES,
} from "../../../backend/middleware/security";
import {
  parseFormula,
  validateHolding,
  holdingKey,
  TIMEFRAMES,
} from "../../../backend/services/research/formula-helpers";
import { RELEASE_GATES } from "../../../backend/services/release-gates";
import {
  notebookArchive,
  createNotebook,
  appendNotebookEvent,
} from "../../../database/queries/notebook-repository";
import { workspaceState } from "../../../backend/services/research/workspace";
import {
  exportCommunityData,
  communityPrivacyStatements,
} from "../../../backend/services/community/community";
import { exportSocial, socialEraseStatements } from "../../../backend/services/community/social";
const EXPORT_ROW_CAP = 1000;
async function safeSelectAll(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<unknown[]> {
  try {
    const res = await db.prepare(sql).bind(...params).all();
    return res.results ?? [];
  } catch (err) {
    if (/no such table|no such column/i.test(String(err))) return [];
    throw err;
  }
}
async function boundedSelectAll(
  db: D1Database,
  label: string,
  sqlWithoutLimit: string,
  ...params: unknown[]
): Promise<unknown[]> {
  const rows = await safeSelectAll(
    db,
    `${sqlWithoutLimit} LIMIT ${EXPORT_ROW_CAP + 1}`,
    ...params,
  );
  if (rows.length > EXPORT_ROW_CAP) {
    throw new HttpError(
      413,
      `${label} export exceeds the bounded application export (${EXPORT_ROW_CAP} rows); a complete owner export is required.`,
    );
  }
  return rows;
}
async function sha256HexShort32(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(raw),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}
async function listExistingTables(db: D1Database): Promise<Set<string>> {
  const res = await db
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all<{ name: string }>();
  return new Set((res.results ?? []).map((r) => String(r.name)));
}
export const dynamic = "force-dynamic";
const VERSION = "2026-11-14-v4";
const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
const hash = async (value: unknown) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify(value)),
      ),
    ),
  )
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
async function records(subject: string) {
  const data = await database()
    .prepare(
      "SELECT id,kind,created_at,payload,digest FROM workspace_records WHERE subject=? ORDER BY created_at DESC LIMIT 1001",
    )
    .bind(subject)
    .all<{
      id: string;
      kind: string;
      created_at: string;
      payload: string;
      digest: string;
    }>();
  if (data.results.length > 1000)
    throw new HttpError(
      413,
      "Workspace exceeds the alpha export limit; a complete operator export is required.",
    );
  return data.results.map((r) => ({ ...r, payload: JSON.parse(r.payload) }));
}
async function chartExport(subject: string) {
  const rows = await database()
    .prepare(
      "SELECT instrument_id,version,payload,updated_at FROM x2_chart_layouts WHERE subject=? ORDER BY instrument_id LIMIT 1001",
    )
    .bind(subject)
    .all();
  if (rows.results.length > 1000)
    throw new HttpError(
      413,
      "Chart layout export exceeds the bounded application export; a complete owner export is required.",
    );
  return rows.results;
}
async function handle(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user)
      throw new HttpError(
        401,
        "Sign in to use your private workspace.",
      );
    const subject = user.userId,
      path = new URL(request.url).pathname.replace(/^\/api\//, "");
    if (request.method !== "GET") protectMutation(request);
    if (DISABLED_FEATURES.has(path.split("/")[0]))
      throw new HttpError(
        403,
        "Feature gated pending provider, legal and owner approvals.",
      );
    await rate(subject + ":minute", 180, 60000);
    const current = await account(subject);
    if (path === "session" && request.method === "GET")
      return json({
        authenticated: true,
        accepted: !!current && current.consent_version === VERSION,
        alias: current?.alias ?? "Researcher",
        consentVersion: VERSION,
        gates: RELEASE_GATES,
      });
    const input =
      request.method === "GET"
        ? {}
        : await body(
            request,
            ["notebook", "notebook-event"].includes(path) ? 32768 : 4096,
          );
    if (path === "consent" && request.method === "POST") {
      if (
        input.adult !== true ||
        input.privacy !== true ||
        input.terms !== true
      )
        throw new HttpError(
          400,
          "Confirm age 18+, privacy and terms separately.",
        );
      await database()
        .prepare(
          "INSERT INTO accounts (subject,alias,consent_at,consent_version,adult_confirmed,last_active) VALUES (?,?,?,?,1,?) ON CONFLICT(subject) DO UPDATE SET consent_at=excluded.consent_at,consent_version=excluded.consent_version,adult_confirmed=1,last_active=excluded.last_active",
        )
        .bind(
          subject,
          user.displayName || "Researcher",
          new Date().toISOString(),
          VERSION,
          new Date().toISOString(),
        )
        .run();
      return json({ accepted: true });
    }
    // Privacy access and withdrawal remain available without accepting revised terms.
    const privacyControl =
      (path === "export" && request.method === "GET") ||
      (path === "erase" && request.method === "POST");
    if (!privacyControl)
      assertAdultConsent(
        !!current &&
          current.adult_confirmed === 1 &&
          current.consent_version === VERSION,
      );
    await database()
      .prepare("UPDATE accounts SET last_active=? WHERE subject=?")
      .bind(new Date().toISOString(), subject)
      .run();
    if (["scan", "outcome"].includes(path))
      throw new HttpError(
        503,
        "Live data unavailable — provider/entitlement not connected. No Soul created, no outcome invented and no quota charged.",
      );
    if (path === "notebooks" && request.method === "GET")
      return json(await notebookArchive(subject));
    if (path === "notebook" && request.method === "POST") {
      await rate(subject + ":notebook", 100, 86400000);
      return json({ soul: await createNotebook(subject, input.payload) }, 201);
    }
    if (path === "notebook-event" && request.method === "POST") {
      await rate(subject + ":review", 200, 86400000);
      return json(await appendNotebookEvent(subject, input), 201);
    }
    if (path === "workspace" && request.method === "GET")
      return json({
        records: await records(subject),
        legacyCount: (await history(subject)).length,
      });
    if (path === "souls" && request.method === "GET")
      return json({
        records: [],
        legacyCount: (await history(subject)).length,
        notice:
          "Legacy synthetic records preserved separately; excluded from research and performance.",
      });
    if (path === "save" && request.method === "POST") {
      const kind = String(input.kind);
      let payload: unknown, dedupe: string;
      if (kind === "strategy") {
        const p = input.payload as Record<string, unknown>;
        if (
          !p ||
          typeof p.name !== "string" ||
          p.name.trim().length < 1 ||
          p.name.length > 80 ||
          typeof p.formula !== "string" ||
          typeof p.thesis !== "string" ||
          p.thesis.length > 1000 ||
          typeof p.instrument !== "string" ||
          !p.instrument.trim() ||
          p.instrument.length > 50 ||
          !TIMEFRAMES.includes(String(p.timeframe))
        )
          throw new HttpError(400, "Invalid strategy fields.");
        let parsed;
        try {
          parsed = parseFormula(p.formula);
        } catch (e) {
          throw new HttpError(400, (e as Error).message);
        }
        payload = {
          name: p.name.trim(),
          formula: p.formula,
          thesis: p.thesis,
          instrument: p.instrument.trim(),
          timeframe: p.timeframe,
          ...parsed,
          status: "DRAFT_UNVALIDATED",
          dataFingerprint: null,
          aggregateConsent: false,
        };
        dedupe = await hash(payload);
      } else if (kind === "holding") {
        try {
          payload = validateHolding(input.payload);
        } catch (e) {
          throw new HttpError(400, (e as Error).message);
        }
        dedupe = await hash(
          holdingKey(payload as ReturnType<typeof validateHolding>),
        );
      } else if (kind === "note") {
        const p = input.payload as { text?: unknown };
        if (
          !p ||
          typeof p.text !== "string" ||
          !p.text.trim() ||
          p.text.length > 2000
        )
          throw new HttpError(
            400,
            "Private note must contain 1–2,000 characters.",
          );
        payload = { text: p.text.trim(), visibility: "PRIVATE_DRAFT" };
        dedupe = await hash(payload);
      } else throw new HttpError(400, "Unsupported record kind.");
      await rate(subject + ":save", 200, 86400000);
      const id = crypto.randomUUID();
      await database()
        .prepare(
          "INSERT OR IGNORE INTO workspace_records (id,subject,kind,created_at,payload,digest,dedupe_key) VALUES (?,?,?,?,?,?,?)",
        )
        .bind(
          id,
          subject,
          kind,
          new Date().toISOString(),
          JSON.stringify(payload),
          await hash(payload),
          dedupe,
        )
        .run();
      return json({ saved: true, records: await records(subject) }, 201);
    }
    if (path === "remove" && request.method === "POST") {
      if (typeof input.id !== "string")
        throw new HttpError(400, "Record ID required.");
      const result = await database()
        .prepare(
          "DELETE FROM workspace_records WHERE id=? AND subject=? AND kind IN ('holding','note')",
        )
        .bind(input.id, subject)
        .run();
      if (!result.meta.changes)
        throw new HttpError(
          404,
          "Record not found or immutable strategy version.",
        );
      return json({ removed: true });
    }
    if (path === "profile" && request.method === "POST") {
      if (
        typeof input.alias !== "string" ||
        !input.alias.trim() ||
        input.alias.length > 40
      )
        throw new HttpError(400, "Name must contain 1–40 characters.");
      await database()
        .prepare("UPDATE accounts SET alias=? WHERE subject=?")
        .bind(input.alias.trim(), subject)
        .run();
      return json({ saved: true });
    }
    if (path === "support" && request.method === "POST") {
      if (
        !["privacy", "correction", "grievance", "security", "general"].includes(
          String(input.category),
        ) ||
        typeof input.message !== "string" ||
        input.message.trim().length < 5 ||
        input.message.length > 1000
      )
        throw new HttpError(400, "Enter a category and 5–1,000 characters.");
      await rate(subject + ":support", 5, 86400000);
      const id = crypto.randomUUID();
      await database()
        .prepare(
          "INSERT INTO support_requests (id,subject,category,message,created_at) VALUES (?,?,?,?,?)",
        )
        .bind(
          id,
          subject,
          input.category,
          input.message.trim(),
          new Date().toISOString(),
        )
        .run();
      return json(
        {
          id,
          notice:
            "Recorded privately. No email sent; staffed grievance service awaiting setup.",
        },
        201,
      );
    }
    if (path === "export" && request.method === "GET") {
      // These owner-scoped reads are independent. Avoid one network roundtrip
      // chain across every feature; any failed component still rejects export.
      const db = database();
      const [
        notebooks,
        workspace,
        x1Workspace,
        community,
        social,
        chartLayouts,
        legacySyntheticArchive,
        requests,
        phase3Identity,
        phase3FoundingSoul,
        graveyardScans,
        graveyardOutcomes,
        graveyardProfile,
        graveyardDnaVectors,
        soulInvalidationGates,
        webSouls,
        webSoulComments,
        webSoulSaves,
        postLikes,
        follows,
        contactSubmissions,
        pollVotes,
        searchHistory,
        watchRegions,
        profileMetadata,
        formulaPins,
        sessionsMeta,
        emailVerification,
        priceAlerts,
        accountNotices,
        ledgerCorrections,
        marketScanJobs,
        scanLineage,
        soulMemoryObservations,
        soulMemoryDailyState,
      ] = await Promise.all([
        notebookArchive(subject),
        records(subject),
        workspaceState(subject, { includeSnapshots: true }),
        exportCommunityData(subject),
        exportSocial(subject),
        chartExport(subject),
        history(subject),
        db
          .prepare(
            "SELECT id,category,message,created_at FROM support_requests WHERE subject=?",
          )
          .bind(subject)
          .all(),
        safeSelectAll(
          db,
          "SELECT * FROM phase3_profile_identity WHERE subject=?",
          subject,
        ),
        safeSelectAll(
          db,
          "SELECT * FROM phase3_founding_souls WHERE subject=?",
          subject,
        ),
        boundedSelectAll(
          db,
          "Graveyard scans",
          "SELECT * FROM graveyard_scans WHERE user_id=? ORDER BY created_at DESC",
          subject,
        ),
        boundedSelectAll(
          db,
          "Graveyard outcomes",
          "SELECT * FROM graveyard_outcomes WHERE user_id=?",
          subject,
        ),
        safeSelectAll(
          db,
          "SELECT * FROM user_graveyard_profile WHERE user_id=?",
          subject,
        ),
        boundedSelectAll(
          db,
          "Graveyard DNA vectors",
          "SELECT * FROM graveyard_dna_vectors WHERE user_id=? ORDER BY created_at DESC",
          subject,
        ),
        boundedSelectAll(
          db,
          "Soul invalidation gates",
          "SELECT * FROM soul_invalidation_gates WHERE author_subject=?",
          subject,
        ),
        boundedSelectAll(
          db,
          "Published Web Souls",
          "SELECT * FROM x51_web_souls WHERE author_subject=? ORDER BY created_at DESC",
          subject,
        ),
        boundedSelectAll(
          db,
          "Web Soul comments",
          "SELECT * FROM x51_web_soul_comments WHERE author_subject=? ORDER BY created_at DESC",
          subject,
        ),
        boundedSelectAll(
          db,
          "Saved Web Souls",
          "SELECT post_id,created_at FROM x51_web_soul_saves WHERE subject=? ORDER BY created_at DESC",
          subject,
        ),
        boundedSelectAll(
          db,
          "Web Soul likes",
          "SELECT post_id,created_at FROM v3_post_likes WHERE subject=? ORDER BY created_at DESC",
          subject,
        ),
        boundedSelectAll(
          db,
          "Follow graph",
          "SELECT * FROM x51_follows WHERE follower_subject=? OR target_subject=?",
          subject,
          subject,
        ),
        boundedSelectAll(
          db,
          "Contact submissions",
          "SELECT id,category,name,email,message,created_at FROM contact_submissions WHERE subject=? ORDER BY created_at DESC",
          subject,
        ),
        boundedSelectAll(
          db,
          "Poll votes",
          "SELECT poll_id,choice,created_at,updated_at FROM x52_market_poll_votes WHERE subject=?",
          subject,
        ),
        safeSelectAll(
          db,
          "SELECT * FROM x52_search_history WHERE subject=?",
          subject,
        ),
        safeSelectAll(
          db,
          "SELECT * FROM x52_watch_regions WHERE subject=?",
          subject,
        ),
        safeSelectAll(
          db,
          "SELECT * FROM x56_profile_metadata WHERE subject=?",
          subject,
        ),
        boundedSelectAll(
          db,
          "Formula pins",
          "SELECT formula_id,created_at FROM v3_formula_pins WHERE subject=?",
          subject,
        ),
        boundedSelectAll(
          db,
          "Session metadata",
          "SELECT device_label,created_at,last_seen_at FROM v3_session_meta WHERE user_id=?",
          subject,
        ),
        safeSelectAll(
          db,
          "SELECT verified_email,verified_at,updated_at FROM v3_user_email_verification WHERE user_id=?",
          subject,
        ),
        boundedSelectAll(
          db,
          "Price alerts",
          "SELECT * FROM x1_price_alerts WHERE subject=?",
          subject,
        ),
        boundedSelectAll(
          db,
          "Account notices",
          "SELECT * FROM x1_account_notices WHERE subject=?",
          subject,
        ),
        boundedSelectAll(
          db,
          "Ledger corrections",
          "SELECT * FROM x1_ledger_corrections WHERE subject=?",
          subject,
        ),
        boundedSelectAll(
          db,
          "Market scan jobs",
          "SELECT * FROM x78_market_scan_jobs WHERE subject=?",
          subject,
        ),
        boundedSelectAll(
          db,
          "Scan lineage",
          "SELECT * FROM x9_scan_lineage WHERE subject=?",
          subject,
        ),
        boundedSelectAll(
          db,
          "Soul Memory observations",
          "SELECT * FROM x9_soul_memory_observations WHERE subject=?",
          subject,
        ),
        boundedSelectAll(
          db,
          "Soul Memory daily state",
          "SELECT * FROM x9_soul_memory_daily_state WHERE subject=?",
          subject,
        ),
      ]);
      return json({
        account: current,
        notebooks,
        workspace,
        x1Workspace,
        community,
        social,
        chartLayouts,
        legacySyntheticArchive,
        requests: requests.results,
        phase3Identity,
        phase3FoundingSoul,
        graveyard: {
          profile: graveyardProfile,
          scans: graveyardScans,
          outcomes: graveyardOutcomes,
          dnaVectors: graveyardDnaVectors,
        },
        soulInvalidationGates,
        webSouls,
        webSoulComments,
        webSoulSaves,
        postLikes,
        follows,
        contactSubmissions,
        pollVotes,
        searchHistory,
        watchRegions,
        profileMetadata,
        formulaPins,
        sessionsMeta,
        emailVerification,
        priceAlerts,
        accountNotices,
        ledgerCorrections,
        marketScanJobs,
        soulMemory: {
          lineage: scanLineage,
          observations: soulMemoryObservations,
          dailyState: soulMemoryDailyState,
        },
        notice:
          "Legacy synthetic archive is not market evidence. Export is private user data, not a research report.",
      });
    }
    if (path === "erase" && request.method === "POST") {
      if (input.confirmation !== "DELETE MY DATA")
        throw new HttpError(400, "Exact deletion confirmation required.");
      const db = database();
      const ownedGroups = await db
        .prepare("SELECT count(*) n FROM x1_groups WHERE owner_subject=?")
        .bind(subject)
        .first<{ n: number }>();
      if (
        (ownedGroups?.n || 0) > 0 &&
        input.confirmSharedGroupDeletion !== true
      )
        throw new HttpError(
          400,
          "This account owns private group workspaces. Transfer their ownership first, or explicitly confirm shared group deletion as a separate acknowledgement.",
        );
      const sharedConversations = await db
        .prepare(
          "SELECT count(*) n FROM x2_conversations WHERE first_subject=? OR second_subject=?",
        )
        .bind(subject, subject)
        .first<{ n: number }>();
      if (
        (sharedConversations?.n || 0) > 0 &&
        input.confirmSharedConversationDeletion !== true
      )
        throw new HttpError(
          400,
          "This account participates in private conversations. Deleting this account also removes the paired conversations and participant copies. Confirm shared-conversation deletion separately, or export before continuing.",
        );
      // Discover existing optional tables before the single atomic batch so erasure is all-or-nothing.
      const existingTables = await listExistingTables(db);
      const actorHashKey = await sha256HexShort32(`u:${subject}`);
      const hasWebSouls = existingTables.has("x51_web_souls");
      const hasGraveyardScans = existingTables.has("graveyard_scans");
      const extendedDeleteDefs: Array<[string, string, unknown[]]> = [
        ["soul_invalidation_gates", "DELETE FROM soul_invalidation_gates WHERE author_subject=?", [subject]],
        ["graveyard_dna_vectors", "DELETE FROM graveyard_dna_vectors WHERE user_id=?", [subject]],
        [
          "graveyard_outcomes",
          hasGraveyardScans
            ? "DELETE FROM graveyard_outcomes WHERE user_id=? OR scan_id IN (SELECT id FROM graveyard_scans WHERE user_id=?)"
            : "DELETE FROM graveyard_outcomes WHERE user_id=?",
          hasGraveyardScans ? [subject, subject] : [subject],
        ],
        ["graveyard_scans", "DELETE FROM graveyard_scans WHERE user_id=?", [subject]],
        ["user_graveyard_profile", "DELETE FROM user_graveyard_profile WHERE user_id=?", [subject]],
        ["phase3_profile_identity", "DELETE FROM phase3_profile_identity WHERE subject=?", [subject]],
        ["phase3_founding_souls", "DELETE FROM phase3_founding_souls WHERE subject=?", [subject]],
        ["contact_submissions", "DELETE FROM contact_submissions WHERE subject=?", [subject]],
        [
          "v3_post_likes",
          hasWebSouls
            ? "DELETE FROM v3_post_likes WHERE subject=? OR post_id IN (SELECT id FROM x51_web_souls WHERE author_subject=?)"
            : "DELETE FROM v3_post_likes WHERE subject=?",
          hasWebSouls ? [subject, subject] : [subject],
        ],
        [
          "v3_post_views",
          hasWebSouls
            ? "DELETE FROM v3_post_views WHERE viewer_key=? OR post_id IN (SELECT id FROM x51_web_souls WHERE author_subject=?)"
            : "DELETE FROM v3_post_views WHERE viewer_key=?",
          hasWebSouls ? [actorHashKey, subject] : [actorHashKey],
        ],
        [
          "v3_post_shares",
          hasWebSouls
            ? "DELETE FROM v3_post_shares WHERE actor_key=? OR post_id IN (SELECT id FROM x51_web_souls WHERE author_subject=?)"
            : "DELETE FROM v3_post_shares WHERE actor_key=?",
          hasWebSouls ? [actorHashKey, subject] : [actorHashKey],
        ],
        ["v3_formula_pins", "DELETE FROM v3_formula_pins WHERE subject=?", [subject]],
        ["v3_auth_tokens", "DELETE FROM v3_auth_tokens WHERE user_id=?", [subject]],
        ["v3_session_meta", "DELETE FROM v3_session_meta WHERE user_id=?", [subject]],
        ["v3_user_email_verification", "DELETE FROM v3_user_email_verification WHERE user_id=?", [subject]],
        [
          "x51_web_soul_saves",
          hasWebSouls
            ? "DELETE FROM x51_web_soul_saves WHERE subject=? OR post_id IN (SELECT id FROM x51_web_souls WHERE author_subject=?)"
            : "DELETE FROM x51_web_soul_saves WHERE subject=?",
          hasWebSouls ? [subject, subject] : [subject],
        ],
        [
          "x51_web_soul_comments",
          hasWebSouls
            ? "DELETE FROM x51_web_soul_comments WHERE author_subject=? OR post_id IN (SELECT id FROM x51_web_souls WHERE author_subject=?)"
            : "DELETE FROM x51_web_soul_comments WHERE author_subject=?",
          hasWebSouls ? [subject, subject] : [subject],
        ],
        ["x51_web_souls", "DELETE FROM x51_web_souls WHERE author_subject=?", [subject]],
        ["x51_follows", "DELETE FROM x51_follows WHERE follower_subject=? OR target_subject=?", [subject, subject]],
        ["x51_scan_reservations", "DELETE FROM x51_scan_reservations WHERE subject=?", [subject]],
        ["x52_market_poll_votes", "DELETE FROM x52_market_poll_votes WHERE subject=?", [subject]],
        ["x52_group_pins", "DELETE FROM x52_group_pins WHERE pinned_by=?", [subject]],
        ["x52_search_history", "DELETE FROM x52_search_history WHERE subject=?", [subject]],
        ["x52_watch_regions", "DELETE FROM x52_watch_regions WHERE subject=?", [subject]],
        ["x56_profile_metadata", "DELETE FROM x56_profile_metadata WHERE subject=?", [subject]],
        ["x78_market_scan_jobs", "DELETE FROM x78_market_scan_jobs WHERE subject=?", [subject]],
        ["x1_price_alerts", "DELETE FROM x1_price_alerts WHERE subject=?", [subject]],
        ["x1_account_notices", "DELETE FROM x1_account_notices WHERE subject=?", [subject]],
        ["x1_ledger_corrections", "DELETE FROM x1_ledger_corrections WHERE subject=?", [subject]],
        ["x9_scan_lineage", "DELETE FROM x9_scan_lineage WHERE subject=?", [subject]],
        ["x9_soul_memory_observations", "DELETE FROM x9_soul_memory_observations WHERE subject=?", [subject]],
        ["x9_soul_memory_daily_state", "DELETE FROM x9_soul_memory_daily_state WHERE subject=?", [subject]],
      ];
      const extendedStatements = extendedDeleteDefs
        .filter(([table]) => existingTables.has(table))
        .map(([, sql, params]) => db.prepare(sql).bind(...params));
      await db.batch([
        ...extendedStatements,
        ...socialEraseStatements(subject),
        db
          .prepare("DELETE FROM x2_chart_layouts WHERE subject=?")
          .bind(subject),
        ...communityPrivacyStatements(subject),
        db
          .prepare(
            "DELETE FROM notebook_events WHERE soul_id IN (SELECT id FROM notebook_souls WHERE subject=?)",
          )
          .bind(subject),
        db.prepare("DELETE FROM notebook_souls WHERE subject=?").bind(subject),
        db
          .prepare("DELETE FROM workspace_records WHERE subject=?")
          .bind(subject),
        db.prepare("DELETE FROM ownership WHERE subject=?").bind(subject),
        db
          .prepare("DELETE FROM support_requests WHERE subject=?")
          .bind(subject),
        db.prepare("DELETE FROM accounts WHERE subject=?").bind(subject),
        db.prepare("DELETE FROM auth_sessions WHERE user_id=?").bind(subject),
        db.prepare("DELETE FROM auth_users WHERE id=?").bind(subject),
        db
          .prepare("DELETE FROM rate_limits WHERE key LIKE ?")
          .bind(subject + ":%"),
      ]);
      return Response.json(
        {
          erased: true,
          notice:
            "Personal app records, account credentials, sessions and ownership links deleted. Unlinked legacy synthetic originals and platform backups follow separate retention.",
        },
        {
          status: 200,
          headers: {
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Set-Cookie": clearSessionCookie(request),
          },
        },
      );
    }
    throw new HttpError(404, "Endpoint not found.");
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error("Strategic Souls operation failed", {
      type: e instanceof Error ? e.name : "Unknown",
    });
    return json(
      {
        error:
          "Service unavailable. No successful save is implied; retry safely.",
      },
      503,
    );
  }
}
export const GET = handle;
export const POST = handle;
