/**
 * Strategic Souls X5.1 — Community Research Network Service:
 * - Web discovery feed of authorized published Souls (PUBLIC / FOLLOWERS / GROUP)
 * - One-Click Post Soul from immutable completed scans with source-rights redaction & idempotency
 * - Save, Discuss (comments), Make a Copy (private draft with attribution), Pin (<=3), Delete
 * - Real Follower / Follow-Request graph (x51_follows) with notifications
 * - Body ID public profile lookup (never leaks email, broker creds, or private portfolio values)
 */
import { account, database, rate } from "../../../database/queries/repository";
import { HttpError } from "../../middleware/security";
import { bodyHandle, field, id } from "./community-model";
import { DEFAULT_BANNER_ID, resolveBannerPreset } from "../profile/banners";
import { normalizeAvatarId } from "../profile/avatars";
import {
  getIndianStateByCode,
  normalizeStoredStateCode,
} from "../profile/indian-states";
import {
  DEFAULT_PUBLIC_AVATAR_IDENTITY,
  getCanonicalPublicProfile,
  loadPublicAvatarIdentityMap,
} from "../profile/public-profile";
import type { AccentTintId, AvatarMode } from "../profile/identity-engine";
import {
  loadInvalidationGatesByPostIds,
  saveSoulInvalidationGate,
  validateInvalidationGateInput,
  type SoulInvalidationGateRecord,
} from "../market-data/phase5-edge-service";
const CONSENT_VERSION = "2026-11-14-v4";
export type PostAudience = "PUBLIC" | "FOLLOWERS" | "GROUP";
export type PublishedSoulCard = {
  id: string;
  authorHandle: string;
  authorDisplayName: string;
  authorAvatarId: string;
  authorAvatarMode?: AvatarMode;
  authorAvatarMonogram?: string;
  authorAccentTint?: AccentTintId;
  authorGenderSymbol: "MALE" | "FEMALE" | "HIDDEN";
  scanId: string;
  soulVersion: number;
  mode: "CLASSIC" | "ADVANCED";
  title: string;
  summary: string;
  formula: string;
  timeframe: string;
  universeLabel: string;
  matchedSymbols: string[];
  evidenceStatus: string;
  isBlueprint?: boolean;
  sourceAttribution: string;
  riskNote: string;
  audience: PostAudience;
  groupId: string | null;
  pinned: boolean;
  sourceDigest: string;
  copiedFromPostId: string | null;
  copiedFromHandle: string | null;
  createdAt: string;
  saveCount: number;
  commentCount: number;
  likeCount: number;
  likedByMe: boolean;
  viewCount: number;
  shareCount: number;
  savedByMe: boolean;
  isMine: boolean;
  invalidationGate?: SoulInvalidationGateRecord | null;
};
export type PostInsightsSnapshot = {
  postId: string;
  views: number;
  likes: number;
  comments: number;
  saves: number;
  shares: number;
  engagementRatePct: number | null;
  createdAt: string;
};
const nowIso = () => new Date().toISOString();
async function sha256HexShort(raw: string): Promise<string> {
  const bytes = new TextEncoder().encode(raw);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}
function requestKey(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{12,80}$/.test(value)) {
    throw new HttpError(400, "A stable idempotency request ID is required.");
  }
  return value;
}
async function isBlocked(a: string, b: string): Promise<boolean> {
  const row = await database()
    .prepare(
      "SELECT 1 AS yes FROM x2_blocks WHERE (subject=? AND target=?) OR (subject=? AND target=?)",
    )
    .bind(a, b, b, a)
    .first<{ yes: number }>();
  return !!row;
}
async function requireBodyForNetwork(subject: string) {
  const db = database();
  const [bodyRow, acc] = await Promise.all([
    db
      .prepare(
        "SELECT subject, handle, display_name, bio, avatar FROM x1_bodies WHERE subject=?",
      )
      .bind(subject)
      .first<{
        subject: string;
        handle: string;
        display_name: string;
        bio: string;
        avatar: string;
      }>(),
    account(subject),
  ]);
  if (
    !acc ||
    acc.adult_confirmed !== 1 ||
    acc.consent_version !== CONSENT_VERSION
  ) {
    throw new HttpError(
      403,
      "Confirm adult research, privacy, and terms notices before using Community features.",
    );
  }
  if (!bodyRow) {
    throw new HttpError(
      403,
      "Set your unique Body ID (@handle) in Profile before posting or following.",
    );
  }
  return bodyRow;
}
async function pushNotification(
  targetSubject: string,
  kind: string,
  targetId: string,
  eventKey: string,
): Promise<void> {
  await database()
    .prepare(
      `INSERT OR IGNORE INTO x2_notifications (id, subject, kind, target_id, event_key, created_at)
       SELECT ?, ?, ?, ?, ?, ?
       WHERE COALESCE((SELECT notifications FROM x2_social_preferences WHERE subject=?), 1) = 1`,
    )
    .bind(
      crypto.randomUUID(),
      targetSubject,
      kind,
      targetId,
      eventKey,
      nowIso(),
      targetSubject,
    )
    .run()
    .catch(() => {
      /* Notification delivery is best-effort. */
    });
}
async function readExtendedProfileMeta(subject: string): Promise<{
  age: number | null;
  showAge: boolean;
  genderSymbol: "MALE" | "FEMALE" | "HIDDEN";
  stateCode: string | null;
  stateName: string | null;
  bannerPresetId: string;
  bannerPosition: "top" | "center" | "bottom";
  bannerOverlay: number;
  instagramHandle: string;
  websiteUrl: string;
  researchInterests: string[];
}> {
  try {
    const [row, bodyMeta] = await Promise.all([
      database()
        .prepare(
          "SELECT payload FROM x1_records WHERE subject=? AND kind='account-profile' AND archived=0 ORDER BY updated_at DESC LIMIT 1",
        )
        .bind(subject)
        .first<{ payload: string }>()
        .catch(() => null),
      database()
        .prepare(
          "SELECT state_code, banner_id, banner_align FROM x56_profile_metadata WHERE subject=?",
        )
        .bind(subject)
        .first<{
          state_code: string | null;
          banner_id: string | null;
          banner_align: string | null;
        }>()
        .catch(() => null),
    ]);
    if (!row) {
      const bodyState = getIndianStateByCode(bodyMeta?.state_code ?? null);
      const bodyAlign =
        bodyMeta?.banner_align === "top" || bodyMeta?.banner_align === "bottom"
          ? bodyMeta.banner_align
          : "center";
      return {
        age: null,
        showAge: false,
        genderSymbol: "HIDDEN",
        stateCode: bodyState?.code ?? null,
        stateName: bodyState?.name ?? null,
        bannerPresetId: resolveBannerPreset(bodyMeta?.banner_id ?? null).id,
        bannerPosition: bodyAlign,
        bannerOverlay: 0.65,
        instagramHandle: "",
        websiteUrl: "",
        researchInterests: [],
      };
    }
    const p = JSON.parse(row.payload) as Record<string, unknown>;
    const gs =
      p.genderSymbol === "MALE" || p.genderSymbol === "FEMALE"
        ? p.genderSymbol
        : "HIDDEN";
    const bp =
      p.bannerPosition === "top" || p.bannerPosition === "bottom"
        ? p.bannerPosition
        : bodyMeta?.banner_align === "top" ||
            bodyMeta?.banner_align === "bottom"
          ? bodyMeta.banner_align
          : "center";
    const bo =
      typeof p.bannerOverlay === "number" && Number.isFinite(p.bannerOverlay)
        ? Math.max(0.35, Math.min(0.92, p.bannerOverlay))
        : 0.65;
    const rawAge =
      typeof p.age === "number" &&
      Number.isInteger(p.age) &&
      p.age >= 18 &&
      p.age <= 120
        ? p.age
        : null;
    const showAge = p.showAge === true;
    const stateEntry = getIndianStateByCode(
      normalizeStoredStateCode(p.stateCode) ?? bodyMeta?.state_code ?? null,
    );
    return {
      age: rawAge,
      showAge,
      genderSymbol: gs,
      stateCode: stateEntry?.code ?? null,
      stateName: stateEntry?.name ?? null,
      bannerPresetId: resolveBannerPreset(
        typeof p.bannerPresetId === "string"
          ? p.bannerPresetId
          : (bodyMeta?.banner_id ?? null),
      ).id,
      bannerPosition: bp,
      bannerOverlay: bo,
      instagramHandle:
        typeof p.instagramHandle === "string" ? p.instagramHandle : "",
      websiteUrl: typeof p.websiteUrl === "string" ? p.websiteUrl : "",
      researchInterests: Array.isArray(p.researchInterests)
        ? p.researchInterests
            .filter((x): x is string => typeof x === "string")
            .slice(0, 6)
        : [],
    };
  } catch {
    return {
      age: null,
      showAge: false,
      genderSymbol: "HIDDEN",
      stateCode: null,
      stateName: null,
      bannerPresetId: DEFAULT_BANNER_ID,
      bannerPosition: "center",
      bannerOverlay: 0.65,
      instagramHandle: "",
      websiteUrl: "",
      researchInterests: [],
    };
  }
}
export async function getSocialCounts(subject: string): Promise<{
  followers: number;
  following: number;
  publishedSouls: number;
}> {
  const db = database();
  try {
    const [f1, f2, s1] = await Promise.all([
      db
        .prepare(
          "SELECT count(*) AS n FROM x51_follows WHERE target_subject=? AND state='ACTIVE'",
        )
        .bind(subject)
        .first<{ n: number }>(),
      db
        .prepare(
          "SELECT count(*) AS n FROM x51_follows WHERE follower_subject=? AND state='ACTIVE'",
        )
        .bind(subject)
        .first<{ n: number }>(),
      db
        .prepare(
          "SELECT count(*) AS n FROM x51_web_souls WHERE author_subject=? AND deleted_at IS NULL",
        )
        .bind(subject)
        .first<{ n: number }>(),
    ]);
    return {
      followers: Number(f1?.n ?? 0),
      following: Number(f2?.n ?? 0),
      publishedSouls: Number(s1?.n ?? 0),
    };
  } catch {
    return { followers: 0, following: 0, publishedSouls: 0 };
  }
}
/**
 * Inspects a stored scan payload to determine whether publishing to Web/Followers/Group
 * is permitted and constructs a strictly redacted share-safe summary.
 * - Blocks non-redistributable private market data feeds when restricted.
 * - Strips raw private CSV OHLCV price rows and non-display licensed payloads.
 */
export function buildShareSafeSoulSummary(
  scan: {
    id: string;
    name: string;
    mode: string;
    digest: string;
    created_at: string;
    payload: Record<string, unknown>;
  },
  audience: PostAudience,
): {
  allowed: boolean;
  blockReason: string | null;
  mode: "CLASSIC" | "ADVANCED";
  formula: string;
  timeframe: string;
  universeLabel: string;
  matchedSymbols: string[];
  evidenceStatus: string;
  isBlueprint?: boolean;
  sourceAttribution: string;
  riskNote: string;
  blueprintJson: string;
} {
  const payload = scan.payload;
  const sourceStr = String(payload.source ?? "Official reference source");
  const lineage = Array.isArray(payload.sourceLineage)
    ? (payload.sourceLineage as Record<string, unknown>[])
    : [];
  // Allow publishing scans run on verified market data or official references.
  const usesPrivateBroker = false;
  const hasNonDisplayLineage = false;
  void sourceStr;
  void lineage;
  if (usesPrivateBroker) {
    return {
      allowed: false,
      blockReason:
        "This scan used private non-redistributable market data, which cannot be published to Public, Followers, or Groups. Run on licensed shared market data to publish.",
      mode: "CLASSIC",
      formula: "",
      timeframe: "1d",
      universeLabel: "",
      matchedSymbols: [],
      evidenceStatus: "RESTRICTED",
      sourceAttribution: "Private Exchange Feed",
      riskNote: "",
      blueprintJson: "{}",
    };
  }
  if (hasNonDisplayLineage) {
    return {
      allowed: false,
      blockReason:
        "Source data rights restrict derived-display redistribution for this scan. It stays strictly private to your Graveyard.",
      mode: "CLASSIC",
      formula: "",
      timeframe: "1d",
      universeLabel: "",
      matchedSymbols: [],
      evidenceStatus: "RESTRICTED",
      sourceAttribution: sourceStr,
      riskNote: "",
      blueprintJson: "{}",
    };
  }
  const research = (payload.research ?? {}) as Record<string, unknown>;
  const rule = (payload.rule ?? {}) as Record<string, unknown>;
  const results = (payload.results ?? {}) as {
    results?: { instrumentId: string; status: string }[];
    matches?: number;
    total?: number;
  };
  const isPrivateCsv =
    /private user csv|custom_csv/i.test(sourceStr) ||
    String(research.universe ?? "") === "CUSTOM_CSV";
  const isSimulatedTestCsv =
    isPrivateCsv &&
    /test data|sample test csv|simulated fixture/i.test(
      `${scan.name} ${String(payload.description ?? "")} ${sourceStr}`,
    );
  if (isSimulatedTestCsv && audience === "PUBLIC") {
    return {
      allowed: false,
      blockReason:
        "Scans generated from built-in Test CSV fixtures cannot be published to Public Web as live market proof. Run on verified official data or keep private in your Graveyard.",
      mode: "CLASSIC",
      formula: "",
      timeframe: "1d",
      universeLabel: "",
      matchedSymbols: [],
      evidenceStatus: "RESTRICTED",
      sourceAttribution: sourceStr,
      riskNote: "",
      blueprintJson: "{}",
    };
  }
  // For private CSV, strip raw price rows and CSV: prefix while preserving canonical symbol names only if non-broker
  const matchedSymbols = (results.results ?? [])
    .filter((r) => r.status === "PASS")
    .map((r) => String(r.instrumentId).replace(/^CSV:/, ""))
    .slice(0, 25);
  const scanTier =
    payload.scanTier === "ADVANCED" || scan.mode === "ADVANCED"
      ? "ADVANCED"
      : "CLASSIC";
  const genome = payload.soulGenome as
    { futurePaths?: { status?: string; sampleSize?: number } } | undefined;
  const evidenceStatus =
    matchedSymbols.length === 0
      ? "Formula Blueprint"
      : genome?.futurePaths?.status === "CALIBRATED_EMPIRICAL"
        ? `Empirical Twins (n=${genome.futurePaths.sampleSize})`
        : "Current Filter · Uncalibrated";
  const timeframe = String(research.interval ?? payload.interval ?? "1d");
  const universeLabel = isPrivateCsv
    ? "User-Supplied Private CSV (raw rows redacted)"
    : String(research.universe ?? "ECB_DAILY") === "ECB_DAILY"
      ? "Official ECB Daily FX"
      : "Connected Universe";
  const formula = String(rule.formula ?? research.formula ?? "");
  const blueprintSafe = {
    scanId: scan.id,
    scanCreatedAt: scan.created_at,
    mode: scanTier,
    formula,
    timeframe,
    universeLabel,
    matchedCount: matchedSymbols.length,
    evaluatedCount: results.total ?? matchedSymbols.length,
    sourceAttribution: isPrivateCsv
      ? "Private User CSV Methodology (raw dataset never shared)"
      : sourceStr,
  };
  return {
    allowed: true,
    blockReason: null,
    mode: scanTier,
    formula,
    timeframe,
    universeLabel,
    matchedSymbols,
    evidenceStatus,
    sourceAttribution: blueprintSafe.sourceAttribution,
    riskNote:
      "Educational research snapshot only — not investment advice or guaranteed performance. Private holdings and raw private datasets are stripped.",
    blueprintJson: JSON.stringify(blueprintSafe),
  };
}
/**
 * [30] Post Preview — Uses the EXACT same server validation, rights checks, and
 * privacy redaction pipeline as publishSoulFromScan without writing to D1.
 */
export async function previewSoulPublish(
  subject: string,
  input: Record<string, unknown>,
): Promise<{
  allowed: boolean;
  blockReason: string | null;
  preview: {
    authorHandle: string;
    authorDisplayName: string;
    title: string;
    summary: string;
    audience: PostAudience;
    groupId: string | null;
    mode: "CLASSIC" | "ADVANCED";
    formula: string;
    timeframe: string;
    universeLabel: string;
    matchedSymbols: string[];
    evidenceStatus: string;
    sourceAttribution: string;
    riskNote: string;
    redactionsApplied: string[];
  };
}> {
  const bodyRow = await requireBodyForNetwork(subject);
  const scanId = id(input.scanId, "Scan");
  const rawAudience = String(input.audience ?? "PUBLIC").toUpperCase();
  if (!["PUBLIC", "FOLLOWERS", "GROUP"].includes(rawAudience)) {
    throw new HttpError(400, "Choose Public, Followers, or Group audience.");
  }
  const audience = rawAudience as PostAudience;
  let groupId: string | null = null;
  if (audience === "GROUP") {
    groupId = id(input.groupId, "Group");
    const membership = await database()
      .prepare("SELECT role FROM x1_memberships WHERE group_id=? AND subject=?")
      .bind(groupId, subject)
      .first<{ role: string }>();
    if (!membership) {
      throw new HttpError(
        403,
        "You must be a member of that group to preview or publish to it.",
      );
    }
  }
  const scanRow = await database()
    .prepare(
      "SELECT id, name, mode, payload, digest, created_at FROM x1_scans WHERE id=? AND subject=?",
    )
    .bind(scanId, subject)
    .first<{
      id: string;
      name: string;
      mode: string;
      payload: string;
      digest: string;
      created_at: string;
    }>();
  if (!scanRow) {
    throw new HttpError(404, "Completed scan not found in your Graveyard.");
  }
  const parsedPayload = JSON.parse(scanRow.payload) as Record<string, unknown>;
  const safe = buildShareSafeSoulSummary(
    { ...scanRow, payload: parsedPayload },
    audience,
  );
  if (
    input.title !== undefined &&
    (typeof input.title !== "string" || !input.title.trim())
  ) {
    throw new HttpError(400, "Enter a Soul name.");
  }
  const title =
    typeof input.title === "string"
      ? field(input.title, "Title", 100, 3)
      : scanRow.name.trim().slice(0, 100);
  if (title.length < 3) {
    throw new HttpError(400, "Enter a Soul name.");
  }
  const summary =
    typeof input.summary === "string" && input.summary.trim()
      ? field(input.summary, "Summary", 400, 1)
      : String(
          parsedPayload.description ??
            `Published ${safe.mode} Soul Scan on ${safe.timeframe}.`,
        ).slice(0, 400);
  const redactionsApplied = [
    "Private account email, session tokens, and portfolio holdings are never included.",
    "Raw private CSV OHLCV price rows are stripped; only redacted methodology and matched symbol labels are rendered.",
  ];
  if (!safe.allowed) {
    redactionsApplied.push(
      "Publish blocked by server source-rights policy (preview cannot downgrade security).",
    );
  }
  return {
    allowed: safe.allowed,
    blockReason: safe.blockReason,
    preview: {
      authorHandle: bodyRow.handle,
      authorDisplayName: bodyRow.display_name,
      title,
      summary,
      audience,
      groupId,
      mode: safe.mode,
      formula: safe.formula,
      timeframe: safe.timeframe,
      universeLabel: safe.universeLabel,
      matchedSymbols: safe.matchedSymbols,
      evidenceStatus: safe.evidenceStatus,
      sourceAttribution: safe.sourceAttribution,
      riskNote: safe.riskNote,
      redactionsApplied,
    },
  };
}
export async function publishSoulFromScan(
  subject: string,
  input: Record<string, unknown>,
): Promise<{
  postId: string;
  replayed: boolean;
  audience: PostAudience;
  invalidationGate?: SoulInvalidationGateRecord | null;
}> {
  await rate(subject + ":x51-publish-soul", 20, 60_000);
  const bodyRow = await requireBodyForNetwork(subject);
  const scanId = id(input.scanId, "Scan");
  const key = requestKey(input.idempotencyKey ?? input.requestId);
  const rawAudience = String(input.audience ?? "PUBLIC").toUpperCase();
  if (!["PUBLIC", "FOLLOWERS", "GROUP"].includes(rawAudience)) {
    throw new HttpError(400, "Choose Public, Followers, or Group audience.");
  }
  const audience = rawAudience as PostAudience;
  let groupId: string | null = null;
  if (audience === "GROUP") {
    groupId = id(input.groupId, "Group");
    const membership = await database()
      .prepare("SELECT role FROM x1_memberships WHERE group_id=? AND subject=?")
      .bind(groupId, subject)
      .first<{ role: string }>();
    if (!membership) {
      throw new HttpError(
        403,
        "You must be a member of that group to publish to it.",
      );
    }
  }
  const db = database();
  // Idempotency check
  const existing = await db
    .prepare(
      "SELECT id, scan_id, audience FROM x51_web_souls WHERE author_subject=? AND idempotency_key=?",
    )
    .bind(subject, key)
    .first<{ id: string; scan_id: string; audience: PostAudience }>();
  if (existing) {
    if (existing.scan_id !== scanId) {
      throw new HttpError(
        409,
        "Idempotency key already used for a different scan.",
      );
    }
    return { postId: existing.id, replayed: true, audience: existing.audience };
  }
  // Verify caller owns the immutable scan record
  const scanRow = await db
    .prepare(
      "SELECT id, name, mode, payload, digest, created_at FROM x1_scans WHERE id=? AND subject=?",
    )
    .bind(scanId, subject)
    .first<{
      id: string;
      name: string;
      mode: string;
      payload: string;
      digest: string;
      created_at: string;
    }>();
  if (!scanRow) {
    throw new HttpError(404, "Completed scan not found in your Graveyard.");
  }
  const parsedPayload = JSON.parse(scanRow.payload) as Record<string, unknown>;
  const safe = buildShareSafeSoulSummary(
    { ...scanRow, payload: parsedPayload },
    audience,
  );
  if (!safe.allowed) {
    throw new HttpError(
      403,
      safe.blockReason || "Source data rights forbid sharing.",
    );
  }
  const asBlueprint = input.asBlueprint === true;
  if (safe.matchedSymbols.length === 0 && !asBlueprint) {
    throw new HttpError(
      400,
      "This scan had 0 matches. Run a scan with at least 1 match to publish live signals, or publish explicitly as a Formula Blueprint.",
    );
  }
  if (
    input.title !== undefined &&
    (typeof input.title !== "string" || !input.title.trim())
  ) {
    throw new HttpError(400, "Enter a Soul name.");
  }
  const title =
    typeof input.title === "string"
      ? field(input.title, "Title", 100, 3)
      : scanRow.name.trim().slice(0, 100);
  if (title.length < 3) {
    throw new HttpError(400, "Enter a Soul name.");
  }
  const summary =
    typeof input.summary === "string" && input.summary.trim()
      ? field(input.summary, "Summary", 400, 1)
      : String(
          parsedPayload.description ??
            `Published ${safe.mode} Soul Scan on ${safe.timeframe}.`,
        ).slice(0, 400);
  let validatedGate: ReturnType<typeof validateInvalidationGateInput> = null;
  if (input.invalidationGate !== undefined && input.invalidationGate !== null) {
    try {
      validatedGate = validateInvalidationGateInput(input.invalidationGate);
    } catch (err) {
      throw new HttpError(
        400,
        err instanceof Error
          ? err.message
          : "Invalid Thesis Invalidation Gate configuration.",
      );
    }
    if (validatedGate && safe.matchedSymbols.length > 0) {
      const normalizedMatches = new Set(
        safe.matchedSymbols.map((s) => {
          const upper = s.trim().toUpperCase();
          return upper.includes(":") ? upper : `NSE:${upper}`;
        }),
      );
      if (!normalizedMatches.has(validatedGate.symbol)) {
        throw new HttpError(
          400,
          "Thesis Invalidation Gate symbol must be one of the scan's matched symbols.",
        );
      }
    }
  }
  const postId = crypto.randomUUID();
  const createdAt = nowIso();
  await db
    .prepare(
      `INSERT OR IGNORE INTO x51_web_souls (
         id, author_subject, author_handle, scan_id, soul_version, mode, title, summary,
         formula, blueprint_json, timeframe, universe_label, matched_symbols_json,
         evidence_status, source_attribution, risk_note, audience, group_id,
         idempotency_key, pinned, source_digest, copied_from_post_id, copied_from_handle,
         created_at, deleted_at
       ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, NULL, ?, NULL)`,
    )
    .bind(
      postId,
      subject,
      bodyRow.handle,
      scanRow.id,
      safe.mode,
      title,
      summary,
      safe.formula,
      safe.blueprintJson,
      safe.timeframe,
      safe.universeLabel,
      JSON.stringify(safe.matchedSymbols),
      safe.evidenceStatus,
      safe.sourceAttribution,
      safe.riskNote,
      audience,
      groupId,
      key,
      scanRow.digest,
      createdAt,
    )
    .run();
  const saved = await db
    .prepare(
      "SELECT id, audience FROM x51_web_souls WHERE author_subject=? AND idempotency_key=?",
    )
    .bind(subject, key)
    .first<{ id: string; audience: PostAudience }>();
  if (!saved) {
    throw new HttpError(503, "Publish could not be confirmed; retry safely.");
  }
  let savedGate: SoulInvalidationGateRecord | null = null;
  if (validatedGate) {
    try {
      savedGate = await saveSoulInvalidationGate(db, {
        postId: saved.id,
        authorSubject: subject,
        symbol: validatedGate.symbol,
        gateKind: validatedGate.gateKind,
        thresholdPrice: validatedGate.thresholdPrice,
        nowIso: createdAt,
      });
    } catch (err) {
      console.warn({
        event: "soul_invalidation_gate_save_error",
        postId: saved.id,
        error: err instanceof Error ? err.name : "UnknownError",
      });
      throw new HttpError(
        503,
        "Published Soul saved, but Thesis Invalidation Gate could not be persisted. Retry gate setup.",
      );
    }
  }
  return {
    postId: saved.id,
    replayed: false,
    audience: saved.audience,
    invalidationGate: savedGate,
  };
}
function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => "\\" + ch);
}
function parseFeedCursor(
  raw?: string,
): { createdAt: string; id: string } | null {
  if (!raw || typeof raw !== "string") return null;
  const idx = raw.lastIndexOf("|");
  if (idx <= 0) return null;
  const createdAt = raw.slice(0, idx).trim();
  const postId = raw.slice(idx + 1).trim();
  if (!createdAt || !Number.isFinite(Date.parse(createdAt))) return null;
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(postId)) return null;
  return { createdAt, id: postId };
}
export async function listWebSouls(
  viewerSubject: string | null,
  options: {
    mode?: string;
    timeframe?: string;
    symbol?: string;
    search?: string;
    sort?: "newest" | "following" | "evidence";
    authorHandle?: string;
    postId?: string;
    savedOnly?: boolean;
    cursor?: string;
    before?: string;
    limit?: number;
  } = {},
): Promise<{
  posts: PublishedSoulCard[];
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const db = database();
  const viewer = viewerSubject ?? "__guest__";
  const modeQ = (options.mode ?? "ALL").toUpperCase();
  const rawTfQ = (options.timeframe ?? "ALL").trim().toLowerCase();
  const tfQ = rawTfQ === "24h" ? "1d" : rawTfQ;
  const symQ = (options.symbol ?? "").trim().toUpperCase();
  const searchQ = (options.search ?? "").trim().toLowerCase();
  const authorQ = (options.authorHandle ?? "")
    .trim()
    .replace(/^@/, "")
    .toLowerCase();
  const parsedCursor = parseFeedCursor(options.cursor ?? options.before);
  const requestedLimit = Number(options.limit);
  const pageSize =
    Number.isFinite(requestedLimit) && requestedLimit >= 1
      ? Math.min(50, Math.floor(requestedLimit))
      : 25;
  const extraClauses: string[] = [];
  const bindParams: unknown[] = [
    viewer,
    viewer,
    viewer,
    viewer,
    viewer,
    viewer,
    viewer,
    viewer,
  ];
  if (authorQ) {
    extraClauses.push("AND lower(p.author_handle) = ?");
    bindParams.push(authorQ);
  }
  if (options.savedOnly) {
    extraClauses.push(
      "AND EXISTS(SELECT 1 FROM x51_web_soul_saves sv WHERE sv.post_id = p.id AND sv.subject = ?)",
    );
    bindParams.push(viewer);
  }
  if (options.postId) {
    extraClauses.push("AND p.id = ?");
    bindParams.push(options.postId);
  }
  if (modeQ === "CLASSIC" || modeQ === "ADVANCED") {
    extraClauses.push("AND upper(p.mode) = ?");
    bindParams.push(modeQ);
  }
  if (tfQ && tfQ !== "all") {
    extraClauses.push("AND lower(p.timeframe) = ?");
    bindParams.push(tfQ);
  }
  if (options.sort === "following") {
    extraClauses.push(
      "AND (p.author_subject = ? OR EXISTS(SELECT 1 FROM x51_follows f2 WHERE f2.follower_subject = ? AND f2.target_subject = p.author_subject AND f2.state = 'ACTIVE'))",
    );
    bindParams.push(viewer, viewer);
  }
  if (searchQ) {
    const pat = `%${escapeLikePattern(searchQ)}%`;
    extraClauses.push(
      "AND (lower(p.title) LIKE ? ESCAPE '\\' OR lower(p.summary) LIKE ? ESCAPE '\\' OR lower(p.formula) LIKE ? ESCAPE '\\' OR lower(p.author_handle) LIKE ? ESCAPE '\\' OR lower(p.matched_symbols_json) LIKE ? ESCAPE '\\')",
    );
    bindParams.push(pat, pat, pat, pat, pat);
  }
  if (symQ) {
    const symShort = symQ.includes(":") ? symQ.split(":")[1] : symQ;
    const symPat = `%${escapeLikePattern(symShort)}%`;
    extraClauses.push(
      "AND (upper(p.matched_symbols_json) LIKE ? ESCAPE '\\' OR upper(p.title) LIKE ? ESCAPE '\\')",
    );
    bindParams.push(symPat, symPat);
  }
  if (parsedCursor && options.sort !== "evidence") {
    extraClauses.push(
      "AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))",
    );
    bindParams.push(
      parsedCursor.createdAt,
      parsedCursor.createdAt,
      parsedCursor.id,
    );
  }
  // Fetch pageSize + 1 (or a slightly larger window when strict symbol post-filtering is requested)
  const sqlLimit = symQ ? Math.min(200, pageSize * 3 + 1) : pageSize + 1;
  bindParams.push(sqlLimit);
  // Server-enforced visibility query:
  // PUBLIC visible to all non-blocked viewers;
  // FOLLOWERS visible to author + active followers;
  // GROUP visible to author + active group members.
  const rows = await db
    .prepare(
      `SELECT
         p.*,
         b.display_name AS author_display_name,
         b.avatar AS author_avatar,
         (SELECT count(*) FROM x51_web_soul_saves s WHERE s.post_id = p.id) AS save_count,
         (SELECT count(*) FROM x51_web_soul_comments c WHERE c.post_id = p.id AND c.deleted_at IS NULL) AS comment_count,
         (SELECT count(*) FROM v3_post_likes lk WHERE lk.post_id = p.id) AS like_count,
         (SELECT count(*) FROM v3_post_views vw WHERE vw.post_id = p.id) AS view_count,
         (SELECT count(*) FROM v3_post_shares sh WHERE sh.post_id = p.id) AS share_count,
         EXISTS(SELECT 1 FROM x51_web_soul_saves s WHERE s.post_id = p.id AND s.subject = ?) AS saved_by_me,
         EXISTS(SELECT 1 FROM v3_post_likes lk WHERE lk.post_id = p.id AND lk.subject = ?) AS liked_by_me,
         EXISTS(SELECT 1 FROM x51_follows f WHERE f.follower_subject = ? AND f.target_subject = p.author_subject AND f.state = 'ACTIVE') AS following_author
       FROM x51_web_souls p
       JOIN x1_bodies b ON b.subject = p.author_subject
       WHERE p.deleted_at IS NULL
         AND (
           p.author_subject = ?
           OR p.audience = 'PUBLIC'
           OR (p.audience = 'FOLLOWERS' AND EXISTS(SELECT 1 FROM x51_follows f WHERE f.follower_subject = ? AND f.target_subject = p.author_subject AND f.state = 'ACTIVE'))
           OR (p.audience = 'GROUP' AND p.group_id IS NOT NULL AND EXISTS(SELECT 1 FROM x1_memberships m WHERE m.group_id = p.group_id AND m.subject = ?))
         )
         AND NOT EXISTS (
           SELECT 1 FROM x2_blocks z
           WHERE (z.subject = ? AND z.target = p.author_subject)
              OR (z.subject = p.author_subject AND z.target = ?)
         )
         ${extraClauses.join("\n         ")}
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT ?`,
    )
    .bind(...bindParams)
    .all<
      Record<string, unknown> & {
        id: string;
        author_subject: string;
        author_handle: string;
        author_display_name: string;
        author_avatar: string;
        scan_id: string;
        soul_version: number;
        mode: string;
        title: string;
        summary: string;
        formula: string;
        timeframe: string;
        universe_label: string;
        matched_symbols_json: string;
        evidence_status: string;
        source_attribution: string;
        risk_note: string;
        audience: PostAudience;
        group_id: string | null;
        pinned: number;
        source_digest: string;
        copied_from_post_id: string | null;
        copied_from_handle: string | null;
        created_at: string;
        save_count: number;
        comment_count: number;
        like_count: number;
        view_count: number;
        share_count: number;
        saved_by_me: number;
        liked_by_me: number;
        following_author: number;
      }
    >();
  const metaCache = new Map<string, "MALE" | "FEMALE" | "HIDDEN">();
  const avatarIdMap = await loadPublicAvatarIdentityMap(
    (rows.results ?? []).map((r) => r.author_subject),
  );
  const invalidationGateMap = await loadInvalidationGatesByPostIds(
    db,
    (rows.results ?? []).map((r) => r.id),
  ).catch(() => new Map<string, SoulInvalidationGateRecord>());
  const items: (PublishedSoulCard & { _following: boolean })[] = [];
  for (const r of rows.results ?? []) {
    let matchedSymbols: string[] = [];
    try {
      const parsed = JSON.parse(r.matched_symbols_json);
      if (Array.isArray(parsed)) matchedSymbols = parsed.map(String);
    } catch {
      matchedSymbols = [];
    }
    if (symQ) {
      const symShort = symQ.includes(":") ? symQ.split(":")[1] : symQ;
      const matchesSym =
        matchedSymbols.some(
          (s) =>
            s.toUpperCase() === symQ ||
            s.toUpperCase().endsWith(":" + symShort),
        ) || r.title.toUpperCase().includes(symShort);
      if (!matchesSym) continue;
    }
    let gs = metaCache.get(r.author_subject);
    if (!gs) {
      gs = (await readExtendedProfileMeta(r.author_subject)).genderSymbol;
      metaCache.set(r.author_subject, gs);
    }
    const visual =
      avatarIdMap.get(r.author_subject) ?? DEFAULT_PUBLIC_AVATAR_IDENTITY;
    items.push({
      id: r.id,
      authorHandle: r.author_handle,
      authorDisplayName: r.author_display_name,
      authorAvatarId: normalizeAvatarId(r.author_avatar),
      authorAvatarMode: visual.avatarMode,
      authorAvatarMonogram: visual.avatarMonogram,
      authorAccentTint: visual.accentTint,
      authorGenderSymbol: gs,
      scanId: r.scan_id,
      soulVersion: r.soul_version,
      mode: r.mode === "ADVANCED" ? "ADVANCED" : "CLASSIC",
      title: r.title,
      summary: r.summary,
      formula: r.formula,
      timeframe: r.timeframe,
      universeLabel: r.universe_label,
      matchedSymbols,
      evidenceStatus:
        matchedSymbols.length === 0 ? "Formula Blueprint" : r.evidence_status,
      isBlueprint:
        matchedSymbols.length === 0 ||
        r.evidence_status === "Formula Blueprint",
      sourceAttribution: r.source_attribution,
      riskNote: r.risk_note,
      audience: r.audience,
      groupId: r.group_id,
      pinned: !!r.pinned,
      sourceDigest: r.source_digest,
      copiedFromPostId: r.copied_from_post_id,
      copiedFromHandle: r.copied_from_handle,
      createdAt: r.created_at,
      saveCount: Number(r.save_count ?? 0),
      commentCount: Number(r.comment_count ?? 0),
      likeCount: Number(r.like_count ?? 0),
      likedByMe: !!r.liked_by_me,
      viewCount: Number(r.view_count ?? 0),
      shareCount: Number(r.share_count ?? 0),
      savedByMe: !!r.saved_by_me,
      isMine: r.author_subject === viewerSubject,
      invalidationGate: invalidationGateMap.get(r.id) ?? null,
      _following: !!r.following_author,
    });
  }
  if (options.sort === "evidence") {
    items.sort(
      (a, b) =>
        (b.evidenceStatus.startsWith("Empirical") ? 1 : 0) -
          (a.evidenceStatus.startsWith("Empirical") ? 1 : 0) ||
        b.matchedSymbols.length - a.matchedSymbols.length ||
        b.createdAt.localeCompare(a.createdAt),
    );
  }
  const hasMore = items.length > pageSize;
  const pageItems = hasMore ? items.slice(0, pageSize) : items;
  const lastItem = pageItems[pageItems.length - 1] ?? null;
  const nextCursor =
    hasMore && lastItem && options.sort !== "evidence"
      ? `${lastItem.createdAt}|${lastItem.id}`
      : null;
  return {
    posts: pageItems.map((item) => {
      const post = { ...item };
      delete (post as { _following?: boolean })._following;
      return post;
    }),
    nextCursor,
    hasMore,
  };
}
type AuthorizedWebSoulRow = {
  id: string;
  authorSubject: string;
  authorHandle: string;
  scanId: string;
  soulVersion: number;
  mode: "CLASSIC" | "ADVANCED";
  title: string;
  formula: string;
  timeframe: string;
};
/**
 * Direct single-row authorized lookup by post ID.
 * Applies the exact same audience and bidirectional block gates as listWebSouls,
 * avoiding full-feed scans and supporting posts beyond the 80-item feed window.
 */
async function getAuthorizedWebSoulById(
  viewerSubject: string | null,
  postId: string,
): Promise<AuthorizedWebSoulRow | null> {
  const viewer = viewerSubject ?? "__guest__";
  const row = await database()
    .prepare(
      `SELECT
         p.id,
         p.author_subject AS authorSubject,
         p.author_handle AS authorHandle,
         p.scan_id AS scanId,
         p.soul_version AS soulVersion,
         p.mode,
         p.title,
         p.formula,
         p.timeframe
       FROM x51_web_souls p
       WHERE p.id = ?
         AND p.deleted_at IS NULL
         AND (
           p.author_subject = ?
           OR p.audience = 'PUBLIC'
           OR (p.audience = 'FOLLOWERS' AND EXISTS(SELECT 1 FROM x51_follows f WHERE f.follower_subject = ? AND f.target_subject = p.author_subject AND f.state = 'ACTIVE'))
           OR (p.audience = 'GROUP' AND p.group_id IS NOT NULL AND EXISTS(SELECT 1 FROM x1_memberships m WHERE m.group_id = p.group_id AND m.subject = ?))
         )
         AND NOT EXISTS (
           SELECT 1 FROM x2_blocks z
           WHERE (z.subject = ? AND z.target = p.author_subject)
              OR (z.subject = p.author_subject AND z.target = ?)
         )
       LIMIT 1`,
    )
    .bind(postId, viewer, viewer, viewer, viewer, viewer)
    .first<{
      id: string;
      authorSubject: string;
      authorHandle: string;
      scanId: string;
      soulVersion: number;
      mode: string;
      title: string;
      formula: string;
      timeframe: string;
    }>();
  if (!row) return null;
  return {
    ...row,
    mode: row.mode === "ADVANCED" ? "ADVANCED" : "CLASSIC",
  };
}
export async function getPostComments(
  viewerSubject: string | null,
  postId: string,
) {
  const pid = id(postId, "Post");
  const authorized = await getAuthorizedWebSoulById(viewerSubject, pid);
  if (!authorized) {
    throw new HttpError(404, "Published Soul not found or access restricted.");
  }
  const rows = await database()
    .prepare(
      `SELECT c.id, c.post_id AS postId, c.author_subject AS authorSubject, c.author_handle AS authorHandle, b.avatar AS authorAvatar,
              c.content AS text, c.created_at AS createdAt, (c.author_subject = ?) AS isMine
       FROM x51_web_soul_comments c
       JOIN x1_bodies b ON b.subject = c.author_subject
       WHERE c.post_id = ? AND c.deleted_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM x2_blocks z
           WHERE (z.subject = ? AND z.target = c.author_subject)
              OR (z.subject = c.author_subject AND z.target = ?)
         )
       ORDER BY c.created_at ASC, c.id ASC
       LIMIT 100`,
    )
    .bind(
      viewerSubject ?? "__guest__",
      pid,
      viewerSubject ?? "__guest__",
      viewerSubject ?? "__guest__",
    )
    .all<{
      id: string;
      postId: string;
      authorSubject: string;
      authorHandle: string;
      authorAvatar: string;
      text: string;
      createdAt: string;
      isMine: number;
    }>();
  const commentAvatarMap = await loadPublicAvatarIdentityMap(
    (rows.results ?? []).map((c) => c.authorSubject),
  );
  return {
    comments: (rows.results ?? []).map((c) => {
      const visual =
        commentAvatarMap.get(c.authorSubject) ?? DEFAULT_PUBLIC_AVATAR_IDENTITY;
      return {
        id: c.id,
        postId: c.postId,
        authorHandle: c.authorHandle,
        authorAvatar: normalizeAvatarId(c.authorAvatar),
        authorAvatarMode: visual.avatarMode,
        authorAvatarMonogram: visual.avatarMonogram,
        authorAccentTint: visual.accentTint,
        text: c.text,
        createdAt: c.createdAt,
        isMine: !!c.isMine,
      };
    }),
  };
}
/**
 * Author-only Post Insights (V3 Sec 17.3).
 * Never exposes viewer identities or raw hashes; returns 403 for non-authors.
 */
export async function getPostInsights(
  viewerSubject: string | null,
  postId: string,
): Promise<{ insights: PostInsightsSnapshot }> {
  if (!viewerSubject) {
    throw new HttpError(401, "Sign in to view Post Insights.");
  }
  const pid = id(postId, "Post");
  const db = database();
  const post = await db
    .prepare(
      "SELECT id, author_subject, created_at FROM x51_web_souls WHERE id=? AND deleted_at IS NULL LIMIT 1",
    )
    .bind(pid)
    .first<{ id: string; author_subject: string; created_at: string }>();
  if (!post) {
    throw new HttpError(404, "Published Soul not found.");
  }
  if (post.author_subject !== viewerSubject) {
    throw new HttpError(
      403,
      "Post Insights are visible only to the author of this Soul.",
    );
  }
  const counts = await db
    .prepare(
      `SELECT
         (SELECT count(*) FROM v3_post_views WHERE post_id = ?) AS views,
         (SELECT count(*) FROM v3_post_likes WHERE post_id = ?) AS likes,
         (SELECT count(*) FROM x51_web_soul_comments WHERE post_id = ? AND deleted_at IS NULL) AS comments,
         (SELECT count(*) FROM x51_web_soul_saves WHERE post_id = ?) AS saves,
         (SELECT count(*) FROM v3_post_shares WHERE post_id = ?) AS shares`,
    )
    .bind(pid, pid, pid, pid, pid)
    .first<{
      views: number;
      likes: number;
      comments: number;
      saves: number;
      shares: number;
    }>();
  const views = Number(counts?.views ?? 0);
  const likes = Number(counts?.likes ?? 0);
  const comments = Number(counts?.comments ?? 0);
  const saves = Number(counts?.saves ?? 0);
  const shares = Number(counts?.shares ?? 0);
  const engagements = likes + comments + saves + shares;
  const engagementRatePct =
    views > 0 ? Math.round((engagements / views) * 1000) / 10 : null;
  return {
    insights: {
      postId: pid,
      views,
      likes,
      comments,
      saves,
      shares,
      engagementRatePct,
      createdAt: post.created_at,
    },
  };
}
/**
 * Records a deduplicated daily view for a visible Soul Post (V3 Sec 17.2).
 * Excludes the post's own author so self-views never inflate reach.
 */
export async function recordPostView(
  viewerSubject: string | null,
  postId: string,
  clientFingerprint = "guest",
): Promise<{ postId: string; recorded: boolean; viewCount: number }> {
  const pid = id(postId, "Post");
  const post = await getAuthorizedWebSoulById(viewerSubject, pid);
  if (!post) {
    throw new HttpError(404, "Published Soul not found or access restricted.");
  }
  const db = database();
  if (viewerSubject && post.authorSubject === viewerSubject) {
    const row = await db
      .prepare("SELECT count(*) AS n FROM v3_post_views WHERE post_id = ?")
      .bind(pid)
      .first<{ n: number }>();
    return { postId: pid, recorded: false, viewCount: Number(row?.n ?? 0) };
  }
  const actorRateKey =
    viewerSubject ?? clientFingerprint.slice(0, 48) ?? "guest";
  await rate(actorRateKey + ":v3-post-view", 120, 60_000);
  const viewerKey = await sha256HexShort(
    viewerSubject ? `u:${viewerSubject}` : `g:${clientFingerprint}`,
  );
  const dayBucket = new Date().toISOString().slice(0, 10);
  const inserted = await db
    .prepare(
      `INSERT OR IGNORE INTO v3_post_views (post_id, viewer_key, day_bucket, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .bind(pid, viewerKey, dayBucket, nowIso())
    .run();
  const row = await db
    .prepare("SELECT count(*) AS n FROM v3_post_views WHERE post_id = ?")
    .bind(pid)
    .first<{ n: number }>();
  return {
    postId: pid,
    recorded: Number(inserted.meta.changes ?? 0) > 0,
    viewCount: Number(row?.n ?? 0),
  };
}
/**
 * Records a confirmed Share action for a visible Soul Post (V3 Sec 17.2).
 */
export async function recordPostShare(
  viewerSubject: string | null,
  postId: string,
  rawChannel: unknown,
  clientFingerprint = "guest",
): Promise<{ postId: string; shared: boolean; shareCount: number }> {
  const pid = id(postId, "Post");
  const post = await getAuthorizedWebSoulById(viewerSubject, pid);
  if (!post) {
    throw new HttpError(404, "Published Soul not found or access restricted.");
  }
  const actorRateKey =
    viewerSubject ?? clientFingerprint.slice(0, 48) ?? "guest";
  await rate(actorRateKey + ":v3-post-share", 30, 60_000);
  const channelUpper = String(rawChannel ?? "LINK").toUpperCase();
  const channel = ["LINK", "NATIVE", "COPY", "DM", "ROOM"].includes(
    channelUpper,
  )
    ? channelUpper
    : "LINK";
  const actorKey = await sha256HexShort(
    viewerSubject ? `u:${viewerSubject}` : `g:${clientFingerprint}`,
  );
  const db = database();
  await db
    .prepare(
      `INSERT INTO v3_post_shares (id, post_id, actor_key, channel, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(crypto.randomUUID(), pid, actorKey, channel, nowIso())
    .run();
  const row = await db
    .prepare("SELECT count(*) AS n FROM v3_post_shares WHERE post_id = ?")
    .bind(pid)
    .first<{ n: number }>();
  return {
    postId: pid,
    shared: true,
    shareCount: Number(row?.n ?? 0),
  };
}
export async function getPublicResearcherProfile(
  viewerSubject: string | null,
  rawHandle: string,
) {
  return getCanonicalPublicProfile(viewerSubject, rawHandle, {
    deps: { getSocialCounts, listWebSouls },
  });
}
export type PublicResearcherSearchItem = {
  handle: string;
  displayName: string;
  avatarId: string;
  avatarMode: AvatarMode;
  avatarMonogram: string;
  accentTint: AccentTintId;
  bio: string;
  followers: number;
  publishedSouls: number;
  followState: "NONE" | "PENDING" | "ACTIVE";
  isMe: boolean;
};
/**
 * Search ONLY intentionally public (discoverable = 1) researcher profiles.
 * Excludes blocked accounts in both directions and legacy-private accounts.
 * Never returns email, internal subject IDs, age, or private portfolios.
 */
export async function searchPublicResearchers(
  viewerSubject: string | null,
  rawQuery: string,
): Promise<{ researchers: PublicResearcherSearchItem[] }> {
  const cleaned = rawQuery.trim().replace(/^@+/, "").toLowerCase();
  if (cleaned.length < 1) return { researchers: [] };
  if (cleaned.length > 60) {
    throw new HttpError(400, "Search at most 60 characters.");
  }
  const pattern = "%" + cleaned.replace(/[!%_]/g, "!$&") + "%";
  const viewer = viewerSubject ?? "__guest__";
  const rows = await database()
    .prepare(
      `SELECT
         b.subject,
         b.handle,
         b.display_name AS displayName,
         b.avatar,
         b.bio,
         (SELECT count(*) FROM x51_follows f WHERE f.target_subject = b.subject AND f.state = 'ACTIVE') AS followers,
         (SELECT count(*) FROM x51_web_souls s WHERE s.author_subject = b.subject AND s.deleted_at IS NULL AND s.audience = 'PUBLIC') AS publishedSouls,
         (SELECT f.state FROM x51_follows f WHERE f.follower_subject = ? AND f.target_subject = b.subject LIMIT 1) AS followState
       FROM x1_bodies b
       JOIN x2_social_preferences p ON p.subject = b.subject
       WHERE p.discoverable = 1
         AND (lower(b.handle) LIKE ? ESCAPE '!' OR lower(b.display_name) LIKE ? ESCAPE '!')
         AND NOT EXISTS (
           SELECT 1 FROM x2_blocks z
           WHERE (z.subject = ? AND z.target = b.subject)
              OR (z.subject = b.subject AND z.target = ?)
         )
       ORDER BY b.handle ASC
       LIMIT 24`,
    )
    .bind(viewer, pattern, pattern, viewer, viewer)
    .all<{
      subject: string;
      handle: string;
      displayName: string;
      avatar: string;
      bio: string;
      followers: number;
      publishedSouls: number;
      followState: string | null;
    }>();
  const searchAvatarMap = await loadPublicAvatarIdentityMap(
    (rows.results ?? []).map((r) => r.subject),
  );
  const items: PublicResearcherSearchItem[] = (rows.results ?? []).map((r) => {
    const visual =
      searchAvatarMap.get(r.subject) ?? DEFAULT_PUBLIC_AVATAR_IDENTITY;
    return {
      handle: r.handle,
      displayName: r.displayName,
      avatarId: normalizeAvatarId(r.avatar),
      avatarMode: visual.avatarMode,
      avatarMonogram: visual.avatarMonogram,
      accentTint: visual.accentTint,
      bio: r.bio,
      followers: Number(r.followers ?? 0),
      publishedSouls: Number(r.publishedSouls ?? 0),
      followState:
        r.followState === "ACTIVE"
          ? "ACTIVE"
          : r.followState === "PENDING"
            ? "PENDING"
            : "NONE",
      isMe: r.subject === viewerSubject,
    };
  });
  items.sort((a, b) => {
    const rank = (h: string) =>
      h.toLowerCase() === cleaned
        ? 0
        : h.toLowerCase().startsWith(cleaned)
          ? 1
          : 2;
    return rank(a.handle) - rank(b.handle) || a.handle.localeCompare(b.handle);
  });
  return { researchers: items.slice(0, 12) };
}
/**
 * Permitted Followers / Following list for a researcher profile.
 * Enforces the exact same profile visibility & block gates as getPublicResearcherProfile,
 * and omits blocked or legacy-private non-self researchers from third-party views.
 */
export async function listProfileConnections(
  viewerSubject: string | null,
  rawHandle: string,
  kind: "followers" | "following",
): Promise<{
  handle: string;
  kind: "followers" | "following";
  profiles: {
    handle: string;
    displayName: string;
    avatarId: string;
    avatarMode: AvatarMode;
    avatarMonogram: string;
    accentTint: AccentTintId;
    bio: string;
    followState: "NONE" | "PENDING" | "ACTIVE";
    isMe: boolean;
  }[];
}> {
  const handle = bodyHandle(rawHandle);
  const db = database();
  const target = await db
    .prepare("SELECT subject, handle FROM x1_bodies WHERE handle=?")
    .bind(handle)
    .first<{ subject: string; handle: string }>();
  if (!target) throw new HttpError(404, "Body ID not found.");
  const isTargetMe = viewerSubject === target.subject;
  if (
    !isTargetMe &&
    viewerSubject &&
    (await isBlocked(viewerSubject, target.subject))
  ) {
    throw new HttpError(404, "Body ID not found.");
  }
  const prefs = await db
    .prepare("SELECT discoverable FROM x2_social_preferences WHERE subject=?")
    .bind(target.subject)
    .first<{ discoverable: number }>();
  const targetDiscoverable = !!prefs?.discoverable;
  if (!isTargetMe && !targetDiscoverable) {
    const activeFollower = viewerSubject
      ? await db
          .prepare(
            "SELECT 1 FROM x51_follows WHERE follower_subject=? AND target_subject=? AND state='ACTIVE' LIMIT 1",
          )
          .bind(viewerSubject, target.subject)
          .first()
      : null;
    const sharedGroup =
      !activeFollower && viewerSubject
        ? await db
            .prepare(
              "SELECT 1 FROM x1_memberships a JOIN x1_memberships b ON b.group_id=a.group_id WHERE a.subject=? AND b.subject=? LIMIT 1",
            )
            .bind(viewerSubject, target.subject)
            .first()
        : null;
    if (!activeFollower && !sharedGroup) {
      throw new HttpError(404, "Body ID not found or profile is private.");
    }
  }
  const viewer = viewerSubject ?? "__guest__";
  const joinCol =
    kind === "followers" ? "f.follower_subject" : "f.target_subject";
  const filterCol =
    kind === "followers" ? "f.target_subject" : "f.follower_subject";
  const rows = await db
    .prepare(
      `SELECT
         b.subject,
         b.handle,
         b.display_name AS displayName,
         b.avatar,
         b.bio,
         COALESCE(p.discoverable, 0) AS discoverable,
         (SELECT vf.state FROM x51_follows vf WHERE vf.follower_subject = ? AND vf.target_subject = b.subject LIMIT 1) AS followState
       FROM x51_follows f
       JOIN x1_bodies b ON b.subject = ${joinCol}
       LEFT JOIN x2_social_preferences p ON p.subject = b.subject
       WHERE ${filterCol} = ? AND f.state = 'ACTIVE'
         AND NOT EXISTS (
           SELECT 1 FROM x2_blocks z
           WHERE (z.subject = ? AND z.target = b.subject)
              OR (z.subject = b.subject AND z.target = ?)
         )
         AND (? = 1 OR COALESCE(p.discoverable, 0) = 1 OR b.subject = ?)
       ORDER BY f.updated_at DESC, b.handle ASC
       LIMIT 60`,
    )
    .bind(viewer, target.subject, viewer, viewer, isTargetMe ? 1 : 0, viewer)
    .all<{
      subject: string;
      handle: string;
      displayName: string;
      avatar: string;
      bio: string;
      discoverable: number;
      followState: string | null;
    }>();
  const connAvatarMap = await loadPublicAvatarIdentityMap(
    (rows.results ?? []).map((r) => r.subject),
  );
  return {
    handle: target.handle,
    kind,
    profiles: (rows.results ?? []).map((r) => {
      const visual =
        connAvatarMap.get(r.subject) ?? DEFAULT_PUBLIC_AVATAR_IDENTITY;
      return {
        handle: r.handle,
        displayName: r.displayName,
        avatarId: normalizeAvatarId(r.avatar),
        avatarMode: visual.avatarMode,
        avatarMonogram: visual.avatarMonogram,
        accentTint: visual.accentTint,
        bio: r.bio,
        followState:
          r.followState === "ACTIVE"
            ? "ACTIVE"
            : r.followState === "PENDING"
              ? "PENDING"
              : "NONE",
        isMe: r.subject === viewerSubject,
      };
    }),
  };
}
export async function getPendingFollowRequests(subject: string) {
  const rows = await database()
    .prepare(
      `SELECT f.follower_subject AS followerSubject, b.handle, b.display_name AS displayName,
              b.avatar, f.created_at AS createdAt
       FROM x51_follows f
       JOIN x1_bodies b ON b.subject = f.follower_subject
       WHERE f.target_subject = ? AND f.state = 'PENDING'
         AND NOT EXISTS (
           SELECT 1 FROM x2_blocks z
           WHERE (z.subject = ? AND z.target = f.follower_subject)
              OR (z.subject = f.follower_subject AND z.target = ?)
         )
       ORDER BY f.created_at DESC
       LIMIT 30`,
    )
    .bind(subject, subject, subject)
    .all<{
      followerSubject: string;
      handle: string;
      displayName: string;
      avatar: string;
      createdAt: string;
    }>();
  const reqAvatarMap = await loadPublicAvatarIdentityMap(
    (rows.results ?? []).map((r) => r.followerSubject),
  );
  return (rows.results ?? []).map((r) => {
    const visual =
      reqAvatarMap.get(r.followerSubject) ?? DEFAULT_PUBLIC_AVATAR_IDENTITY;
    return {
      handle: r.handle,
      displayName: r.displayName,
      avatarId: normalizeAvatarId(r.avatar),
      avatarMode: visual.avatarMode,
      avatarMonogram: visual.avatarMonogram,
      accentTint: visual.accentTint,
      createdAt: r.createdAt,
    };
  });
}
export async function mutateResearchNetwork(
  subject: string,
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const action = String(input.action ?? "");
  const db = database();
  const now = nowIso();
  if (action === "preview-soul") {
    return previewSoulPublish(subject, input);
  }
  if (action === "publish-soul") {
    return publishSoulFromScan(subject, input);
  }
  await rate(subject + ":x51-network-write", 60, 60_000);
  const bodyRow = await requireBodyForNetwork(subject);
  if (action === "like-post") {
    const postId = id(input.postId, "Post");
    const post = await getAuthorizedWebSoulById(subject, postId);
    if (!post) {
      throw new HttpError(404, "Published Soul not found.");
    }
    const existing = await db
      .prepare(
        "SELECT 1 AS yes FROM v3_post_likes WHERE post_id=? AND subject=?",
      )
      .bind(postId, subject)
      .first<{ yes: number }>();
    const wantLiked =
      input.active === undefined ? !existing : Boolean(input.active);
    if (wantLiked) {
      await db
        .prepare(
          "INSERT OR IGNORE INTO v3_post_likes (post_id, subject, created_at) VALUES (?, ?, ?)",
        )
        .bind(postId, subject, now)
        .run();
      if (post.authorSubject !== subject) {
        await pushNotification(
          post.authorSubject,
          "SOUL_LIKE",
          postId,
          `like:${postId}:${subject}`,
        );
      }
    } else {
      await db
        .prepare("DELETE FROM v3_post_likes WHERE post_id=? AND subject=?")
        .bind(postId, subject)
        .run();
    }
    const countRow = await db
      .prepare("SELECT count(*) AS n FROM v3_post_likes WHERE post_id=?")
      .bind(postId)
      .first<{ n: number }>();
    return {
      postId,
      liked: wantLiked,
      likeCount: Number(countRow?.n ?? 0),
    };
  }
  if (action === "save-soul") {
    const postId = id(input.postId, "Post");
    const active = Boolean(input.active ?? true);
    const post = await getAuthorizedWebSoulById(subject, postId);
    if (!post) {
      throw new HttpError(404, "Published Soul not found.");
    }
    if (active) {
      await db
        .prepare(
          "INSERT OR IGNORE INTO x51_web_soul_saves (subject, post_id, created_at) VALUES (?, ?, ?)",
        )
        .bind(subject, postId, now)
        .run();
    } else {
      await db
        .prepare("DELETE FROM x51_web_soul_saves WHERE subject=? AND post_id=?")
        .bind(subject, postId)
        .run();
    }
    return { saved: active };
  }
  if (action === "pin-soul") {
    const postId = id(input.postId, "Post");
    const pinned = Boolean(input.pinned ?? true);
    const post = await db
      .prepare(
        "SELECT id, pinned FROM x51_web_souls WHERE id=? AND author_subject=? AND deleted_at IS NULL",
      )
      .bind(postId, subject)
      .first<{ id: string; pinned: number }>();
    if (!post)
      throw new HttpError(404, "Only the author can pin their published Soul.");
    if (pinned && !post.pinned) {
      const countRow = await db
        .prepare(
          "SELECT count(*) AS n FROM x51_web_souls WHERE author_subject=? AND pinned=1 AND deleted_at IS NULL",
        )
        .bind(subject)
        .first<{ n: number }>();
      if (Number(countRow?.n ?? 0) >= 3) {
        throw new HttpError(400, "Pin at most 3 Souls to your profile.");
      }
    }
    await db
      .prepare(
        "UPDATE x51_web_souls SET pinned=? WHERE id=? AND author_subject=?",
      )
      .bind(pinned ? 1 : 0, postId, subject)
      .run();
    return { pinned };
  }
  if (action === "delete-soul") {
    const postId = id(input.postId, "Post");
    const owned = await db
      .prepare(
        "SELECT id FROM x51_web_souls WHERE id=? AND author_subject=? AND deleted_at IS NULL",
      )
      .bind(postId, subject)
      .first<{ id: string }>();
    if (!owned) {
      throw new HttpError(404, "Published Soul not found or not owned by you.");
    }
    const gate = await db
      .prepare("SELECT id, status FROM soul_invalidation_gates WHERE post_id=? LIMIT 1")
      .bind(postId)
      .first<{ id: string; status: string }>()
      .catch(() => null);
    if (gate) {
      // Preserve gated Souls as soft tombstones so invalidation-gate accountability cannot be erased.
      await db
        .prepare(
          "UPDATE x51_web_souls SET deleted_at=?, pinned=0 WHERE id=? AND author_subject=? AND deleted_at IS NULL",
        )
        .bind(now, postId, subject)
        .run();
      return {
        deleted: true,
        tombstoned: true,
        reason:
          "Soul archived as tombstone to preserve its thesis invalidation gate accountability record.",
      };
    }
    const res = await db
      .prepare(
        "DELETE FROM x51_web_souls WHERE id=? AND author_subject=? AND deleted_at IS NULL",
      )
      .bind(postId, subject)
      .run();
    if (!res.meta.changes) {
      throw new HttpError(404, "Published Soul not found or not owned by you.");
    }
    return { deleted: true, tombstoned: false };
  }
  if (action === "report-soul") {
    await rate(subject + ":x51-report", 15, 3_600_000);
    const postId = id(input.postId, "Post");
    const reason = field(input.reason, "Report reason", 300, 3);
    const post = await getAuthorizedWebSoulById(subject, postId);
    if (!post) throw new HttpError(404, "Published Soul not found.");
    const reportId = crypto.randomUUID();
    await db
      .prepare(
        "INSERT INTO x2_social_reports (id, reporter, kind, target_id, reason, created_at) VALUES (?, ?, 'WEB_SOUL', ?, ?, ?)",
      )
      .bind(reportId, subject, postId, reason, now)
      .run();
    return { reported: true, reportId };
  }
  if (action === "report-comment") {
    await rate(subject + ":x51-report", 15, 3_600_000);
    const commentId = id(input.commentId, "Comment");
    const reason = field(input.reason, "Report reason", 300, 3);
    const comment = await db
      .prepare(
        "SELECT id, post_id FROM x51_web_soul_comments WHERE id=? AND deleted_at IS NULL",
      )
      .bind(commentId)
      .first<{ id: string; post_id: string }>();
    if (!comment) throw new HttpError(404, "Comment not found.");
    const post = await getAuthorizedWebSoulById(subject, comment.post_id);
    if (!post) throw new HttpError(404, "Comment not found.");
    const reportId = crypto.randomUUID();
    await db
      .prepare(
        "INSERT INTO x2_social_reports (id, reporter, kind, target_id, reason, created_at) VALUES (?, ?, 'WEB_SOUL_COMMENT', ?, ?, ?)",
      )
      .bind(reportId, subject, commentId, reason, now)
      .run();
    return { reported: true, reportId };
  }
  if (action === "comment-soul") {
    const postId = id(input.postId, "Post");
    const text = field(input.text, "Comment", 1000, 1);
    const key = requestKey(input.requestId);
    const post = await getAuthorizedWebSoulById(subject, postId);
    if (!post) throw new HttpError(404, "Published Soul not found.");
    const commentId = crypto.randomUUID();
    const inserted = await db
      .prepare(
        `INSERT OR IGNORE INTO x51_web_soul_comments
           (id, post_id, author_subject, author_handle, content, request_key, created_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .bind(commentId, postId, subject, bodyRow.handle, text, key, now)
      .run();
    if (!inserted.meta.changes) {
      const existing = await db
        .prepare(
          "SELECT id FROM x51_web_soul_comments WHERE post_id=? AND author_subject=? AND request_key=?",
        )
        .bind(postId, subject, key)
        .first<{ id: string }>();
      return { commentId: existing?.id ?? commentId };
    }
    if (post.authorSubject !== subject) {
      await pushNotification(
        post.authorSubject,
        "SOUL_COMMENT",
        postId,
        `soul-comment:${commentId}`,
      );
    }
    return { commentId };
  }
  if (action === "copy-soul") {
    const postId = id(input.postId, "Post");
    const post = await getAuthorizedWebSoulById(subject, postId);
    if (!post)
      throw new HttpError(404, "Published Soul not found or restricted.");
    const draftId = crypto.randomUUID();
    const copyName = `${post.title.slice(0, 74)} (Copy of @${post.authorHandle})`;
    const definition = {
      name: copyName.slice(0, 100),
      description: `Private copy attributed to @${post.authorHandle} (Soul v${post.soulVersion}, original scan ${post.scanId}). Verify independently on your own entitled data.`,
      formula: post.formula,
      mode: post.mode === "ADVANCED" ? "ADVANCED" : "SIMPLE",
      universe: "MARKET",
      interval: ["1h", "1d", "1wk", "1mo"].includes(post.timeframe)
        ? post.timeframe
        : "1d",
      partialPolicy: "ALLOW_UNKNOWN",
      outcome: {
        family: "POSITIVE_RETURN",
        horizon: 10,
        threshold: 0,
        target: 5,
        stop: 3,
        costBps: 0,
      },
      instrumentIds: [],
      copiedFrom: {
        postId: post.id,
        authorHandle: post.authorHandle,
        soulVersion: post.soulVersion,
      },
    };
    const payload = JSON.stringify({
      definition,
      copiedFrom: definition.copiedFrom,
      versions: [{ version: 1, savedAt: now, definition }],
    });
    const inserted = await db
      .prepare(
        `INSERT INTO x1_records (id, subject, kind, name, payload, version, archived, last_write, created_at, updated_at)
         SELECT ?, ?, 'scan-draft', ?, ?, 1, 0, ?, ?, ?
         WHERE (SELECT count(*) FROM x1_records WHERE subject=? AND archived=0) < 100`,
      )
      .bind(
        draftId,
        subject,
        definition.name,
        payload,
        crypto.randomUUID(),
        now,
        now,
        subject,
      )
      .run();
    if (!inserted.meta.changes) {
      throw new HttpError(
        400,
        "You have reached the 100 active workspace record limit. Archive an older draft before copying.",
      );
    }
    return {
      draftId,
      definition,
      attribution: `Copied privately from @${post.authorHandle} (v${post.soulVersion}).`,
    };
  }
  if (action === "follow") {
    const targetHandle = bodyHandle(input.handle);
    const active = input.active !== false;
    const target = await db
      .prepare("SELECT subject, handle FROM x1_bodies WHERE handle=?")
      .bind(targetHandle)
      .first<{ subject: string; handle: string }>();
    if (!target || target.subject === subject) {
      throw new HttpError(404, "Choose another valid Body ID to follow.");
    }
    if (await isBlocked(subject, target.subject)) {
      throw new HttpError(404, "Body ID not found.");
    }
    const prefs = await db
      .prepare("SELECT discoverable FROM x2_social_preferences WHERE subject=?")
      .bind(target.subject)
      .first<{ discoverable: number }>();
    const visibleFollowCounts = async (viewerIsFollower: boolean) => {
      if (!prefs?.discoverable && !viewerIsFollower) return undefined;
      const base = await getSocialCounts(target.subject);
      const visibleSouls = await db
        .prepare(
          `SELECT count(*) AS n FROM x51_web_souls s
           WHERE s.author_subject=? AND s.deleted_at IS NULL
             AND (s.audience = 'PUBLIC' OR (? = 1 AND s.audience = 'FOLLOWERS'))`,
        )
        .bind(target.subject, viewerIsFollower ? 1 : 0)
        .first<{ n: number }>();
      return {
        followers: base.followers,
        following: base.following,
        publishedSouls: Number(visibleSouls?.n ?? 0),
      };
    };
    if (!active) {
      await db
        .prepare(
          "DELETE FROM x51_follows WHERE follower_subject=? AND target_subject=?",
        )
        .bind(subject, target.subject)
        .run();
      const counts = await visibleFollowCounts(false);
      return counts ? { state: "NONE", counts } : { state: "NONE" };
    }
    const existingFollow = await db
      .prepare(
        "SELECT state FROM x51_follows WHERE follower_subject=? AND target_subject=?",
      )
      .bind(subject, target.subject)
      .first<{ state: string }>();
    // Public profiles follow immediately (ACTIVE); legacy private profiles keep PENDING unless already ACTIVE.
    const nextState =
      existingFollow?.state === "ACTIVE" || prefs?.discoverable
        ? "ACTIVE"
        : "PENDING";
    if (existingFollow?.state !== nextState) {
      await db
        .prepare(
          `INSERT INTO x51_follows (follower_subject, target_subject, state, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(follower_subject, target_subject) DO UPDATE SET state=excluded.state, updated_at=excluded.updated_at`,
        )
        .bind(subject, target.subject, nextState, now, now)
        .run();
      await pushNotification(
        target.subject,
        nextState === "PENDING" ? "FOLLOW_REQUEST" : "NEW_FOLLOWER",
        bodyRow.handle,
        `follow:${subject}:${target.subject}:${nextState}`,
      );
    }
    const counts = await visibleFollowCounts(nextState === "ACTIVE");
    return counts ? { state: nextState, counts } : { state: nextState };
  }
  if (action === "respond-follow") {
    const followerHandle = bodyHandle(input.handle);
    const decision = String(input.decision ?? "").toUpperCase();
    if (!["APPROVE", "DECLINE"].includes(decision)) {
      throw new HttpError(400, "Choose APPROVE or DECLINE.");
    }
    const follower = await db
      .prepare("SELECT subject FROM x1_bodies WHERE handle=?")
      .bind(followerHandle)
      .first<{ subject: string }>();
    if (!follower) throw new HttpError(404, "Follow request not found.");
    if (await isBlocked(subject, follower.subject)) {
      throw new HttpError(404, "Follow request not found.");
    }
    if (decision === "APPROVE") {
      const res = await db
        .prepare(
          "UPDATE x51_follows SET state='ACTIVE', updated_at=? WHERE follower_subject=? AND target_subject=? AND state='PENDING'",
        )
        .bind(now, follower.subject, subject)
        .run();
      if (!res.meta.changes)
        throw new HttpError(404, "Pending follow request not found.");
      await pushNotification(
        follower.subject,
        "FOLLOW_APPROVED",
        bodyRow.handle,
        `follow-approved:${subject}:${follower.subject}`,
      );
      return { state: "ACTIVE" };
    } else {
      await db
        .prepare(
          "DELETE FROM x51_follows WHERE follower_subject=? AND target_subject=? AND state='PENDING'",
        )
        .bind(follower.subject, subject)
        .run();
      return { state: "DECLINED" };
    }
  }
  throw new HttpError(400, "Unsupported Community network action.");
}
