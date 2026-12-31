import { database } from "../../../database/queries/repository";
import { HttpError } from "../../middleware/security";
import { summarizePortfolio, type Transaction } from "../../engines/portfolio";
import { normalizeAvatarId } from "./avatars";
import { DEFAULT_BANNER_ID, resolveBannerPreset } from "./banners";
import { getIndianStateByCode, normalizeStoredStateCode } from "./indian-states";
import {
  buildDeterministicDnaWave,
  buildSebiSafePortfolioShowcase,
  buildSoulPrint30Days,
  deriveResearcherDnaTag,
  deriveTerminalBadges,
  formatFoundingSoulBadge,
  isFreshWithinDays,
  normalizeAccentTint,
  normalizeAvatarMode,
  normalizeHoldingNotes,
  normalizeMonogram,
  normalizeOnMyDesk,
  normalizeShowcaseMode,
  normalizeStrictHandle,
  type AccentTintId,
  type AvatarMode,
  type DnaWaveResult,
  type HoldingNoteEntry,
  type OnMyDeskItem,
  type PortfolioShowcaseMode,
  type SebiSafePortfolioShowcase,
  type SoulPrintDay,
  type TerminalBadge,
} from "./identity-engine";
import type { PublishedSoulCard } from "../community/research-network";

export type PublicAvatarIdentity = {
  avatarMode: AvatarMode;
  avatarMonogram: string;
  accentTint: AccentTintId;
};

export const DEFAULT_PUBLIC_AVATAR_IDENTITY: PublicAvatarIdentity = {
  avatarMode: "PRESET",
  avatarMonogram: "",
  accentTint: "EMERALD",
};

/**
 * Batch-loads strictly public avatar visual identity fields (avatarMode,
 * avatarMonogram, accentTint) for a set of subjects. Zero PII is selected or
 * returned. Falls back safely to defaults on pre-0029 test schemas.
 */
export async function loadPublicAvatarIdentityMap(
  subjects: readonly string[],
): Promise<Map<string, PublicAvatarIdentity>> {
  const unique = Array.from(
    new Set(subjects.map((s) => s.trim()).filter((s) => s.length > 0)),
  );
  const map = new Map<string, PublicAvatarIdentity>();
  if (!unique.length) return map;
  const db = database();
  try {
    const chunkSize = 80;
    for (let i = 0; i < unique.length; i += chunkSize) {
      const chunk = unique.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "?").join(",");
      const rows = await db
        .prepare(
          `SELECT subject, avatar_mode, avatar_monogram, accent_tint
           FROM phase3_profile_identity
           WHERE subject IN (${placeholders})`,
        )
        .bind(...chunk)
        .all<{
          subject: string;
          avatar_mode: string;
          avatar_monogram: string;
          accent_tint: string;
        }>();
      for (const r of rows.results ?? []) {
        map.set(r.subject, {
          avatarMode: normalizeAvatarMode(r.avatar_mode),
          avatarMonogram: normalizeMonogram(r.avatar_monogram),
          accentTint: normalizeAccentTint(r.accent_tint),
        });
      }
    }
  } catch {
    // Table may not exist in pre-0029 legacy unit test fixtures
  }
  return map;
}

export type CanonicalPublicProfilePayload = {
  handle: string;
  displayName: string;
  bio: string;
  avatarId: string;
  avatarMode: AvatarMode;
  avatarMonogram: string;
  accentTint: AccentTintId;
  stateCode: string | null;
  stateName: string | null;
  age: number | null;
  genderSymbol: "MALE" | "FEMALE" | "HIDDEN";
  bannerPresetId: string;
  bannerPosition: "top" | "center" | "bottom";
  bannerOverlay: number;
  instagramHandle: string;
  websiteUrl: string;
  researchInterests: string[];
  discoverable: boolean;
  isMe: boolean;
  viewAsPublic: boolean;
  followState: "NONE" | "PENDING" | "ACTIVE";
  canMessage: boolean;
  deskStatus: string | null;
  onMyDesk: OnMyDeskItem[];
  showSoulPrintDna: boolean;
  soulPrint30d: SoulPrintDay[];
  dnaWave: DnaWaveResult | null;
  researcherDna: string | null;
  foundingSoulNumber: number | null;
  foundingSoulBadge: string | null;
  terminalBadges: TerminalBadge[];
  portfolioShowcaseMode: PortfolioShowcaseMode;
  portfolioShowcase: SebiSafePortfolioShowcase | null;
  pinnedSoulId: string | null;
  counts: {
    followers: number;
    following: number;
    publishedSouls: number;
  };
  pinnedSouls: PublishedSoulCard[];
  posts: PublishedSoulCard[];
  portfolioValueVisibility: "PRIVATE_HIDDEN";
};

async function isBlockedBetween(a: string, b: string): Promise<boolean> {
  const row = await database()
    .prepare(
      "SELECT 1 AS yes FROM x2_blocks WHERE (subject=? AND target=?) OR (subject=? AND target=?)",
    )
    .bind(a, b, b, a)
    .first<{ yes: number }>()
    .catch(() => null);
  return !!row;
}

async function loadPhase3IdentityRow(subject: string): Promise<{
  avatarMode: AvatarMode;
  avatarMonogram: string;
  accentTint: AccentTintId;
  deskStatusText: string;
  deskStatusUpdatedAt: string | null;
  onMyDesk: OnMyDeskItem[];
  onMyDeskUpdatedAt: string | null;
  portfolioShowcaseMode: PortfolioShowcaseMode;
  showSoulPrintDna: boolean;
  pinnedSoulId: string | null;
  foundingSoulNumber: number | null;
  holdingNotes: Record<string, HoldingNoteEntry>;
}> {
  const db = database();
  const [p3Row, recRow] = await Promise.all([
    db
      .prepare(
        `SELECT avatar_mode, avatar_monogram, accent_tint, desk_status_text,
                desk_status_updated_at, on_my_desk_json, on_my_desk_updated_at,
                portfolio_showcase_mode, show_soul_print_dna, pinned_soul_id,
                founding_soul_number, holding_notes_json
         FROM phase3_profile_identity WHERE subject = ? LIMIT 1`,
      )
      .bind(subject)
      .first<{
        avatar_mode: string;
        avatar_monogram: string;
        accent_tint: string;
        desk_status_text: string;
        desk_status_updated_at: string | null;
        on_my_desk_json: string;
        on_my_desk_updated_at: string | null;
        portfolio_showcase_mode: string;
        show_soul_print_dna: number;
        pinned_soul_id: string | null;
        founding_soul_number: number | null;
        holding_notes_json: string;
      }>()
      .catch(() => null),
    db
      .prepare(
        "SELECT payload FROM x1_records WHERE subject=? AND kind='account-profile' AND archived=0 ORDER BY updated_at DESC LIMIT 1",
      )
      .bind(subject)
      .first<{ payload: string }>()
      .catch(() => null),
  ]);
  const parsed = (() => {
    try {
      return recRow ? (JSON.parse(recRow.payload) as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  })();
  const parseJsonSafe = (raw: string | undefined): unknown => {
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  };
  return {
    avatarMode: normalizeAvatarMode(p3Row?.avatar_mode ?? parsed.avatarMode),
    avatarMonogram: normalizeMonogram(
      p3Row?.avatar_monogram ?? parsed.avatarMonogram,
    ),
    accentTint: normalizeAccentTint(p3Row?.accent_tint ?? parsed.accentTint),
    deskStatusText: String(
      p3Row?.desk_status_text ?? parsed.deskStatusText ?? "",
    )
      .trim()
      .slice(0, 64),
    deskStatusUpdatedAt:
      p3Row?.desk_status_updated_at ??
      (typeof parsed.deskStatusUpdatedAt === "string"
        ? parsed.deskStatusUpdatedAt
        : null),
    onMyDesk: normalizeOnMyDesk(
      p3Row ? parseJsonSafe(p3Row.on_my_desk_json) : parsed.onMyDesk,
    ),
    onMyDeskUpdatedAt:
      p3Row?.on_my_desk_updated_at ??
      (typeof parsed.onMyDeskUpdatedAt === "string"
        ? parsed.onMyDeskUpdatedAt
        : null),
    portfolioShowcaseMode: normalizeShowcaseMode(
      p3Row?.portfolio_showcase_mode ?? parsed.portfolioShowcaseMode,
    ),
    showSoulPrintDna:
      p3Row !== null
        ? p3Row.show_soul_print_dna === 1
        : parsed.showSoulPrintDna === true,
    pinnedSoulId:
      p3Row?.pinned_soul_id ??
      (typeof parsed.pinnedSoulId === "string" ? parsed.pinnedSoulId : null),
    foundingSoulNumber:
      typeof p3Row?.founding_soul_number === "number"
        ? p3Row.founding_soul_number
        : typeof parsed.foundingSoulNumber === "number"
          ? parsed.foundingSoulNumber
          : null,
    holdingNotes: normalizeHoldingNotes(
      p3Row ? parseJsonSafe(p3Row.holding_notes_json) : parsed.holdingNotes,
    ),
  };
}

async function loadOwnerWatchlistSymbols(subject: string): Promise<string[]> {
  const rows = await database()
    .prepare(
      "SELECT payload FROM x1_records WHERE subject=? AND kind='watchlist' AND archived=0 LIMIT 20",
    )
    .bind(subject)
    .all<{ payload: string }>()
    .catch(() => ({ results: [] }));
  const set = new Set<string>();
  for (const r of rows.results ?? []) {
    try {
      const p = JSON.parse(r.payload) as { items?: unknown };
      if (Array.isArray(p.items)) {
        for (const sym of p.items) {
          if (typeof sym === "string" && sym.trim()) {
            set.add(sym.trim().toUpperCase());
          }
        }
      }
    } catch {
      // ignore malformed watchlist payload
    }
  }
  return [...set];
}

/**
 * Computes holdings internally for % weight calculation ONLY.
 * Raw basis/quantity/price values NEVER leave this function; they are passed
 * straight into buildSebiSafePortfolioShowcase which strips all monetary data.
 */
async function loadInternalHoldingsForWeights(
  subject: string,
): Promise<Array<{ symbol: string; quantity: number; basis: number }>> {
  const db = database();
  const [portfoliosRes, ledgerRes] = await Promise.all([
    db
      .prepare(
        "SELECT id, payload FROM x1_records WHERE subject=? AND kind='portfolio' AND archived=0 ORDER BY created_at ASC LIMIT 20",
      )
      .bind(subject)
      .all<{ id: string; payload: string }>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT portfolio_id, payload FROM x1_effective_ledger WHERE subject=?
         ORDER BY json_extract(payload,'$.date'), CAST(json_extract(payload,'$.ledgerSequence') AS INTEGER), id LIMIT 2000`,
      )
      .bind(subject)
      .all<{ portfolio_id: string; payload: string }>()
      .catch(() => ({ results: [] })),
  ]);
  const portfolios = portfoliosRes.results ?? [];
  if (portfolios.length === 0) return [];
  const primary = portfolios[0];
  let currency = "INR";
  try {
    const parsed = JSON.parse(primary.payload) as { currency?: string };
    if (typeof parsed.currency === "string" && parsed.currency.trim()) {
      currency = parsed.currency.trim().toUpperCase();
    }
  } catch {
    // default INR
  }
  const txs: Transaction[] = [];
  for (const row of ledgerRes.results ?? []) {
    if (row.portfolio_id !== primary.id) continue;
    try {
      txs.push(JSON.parse(row.payload) as Transaction);
    } catch {
      // skip invalid tx row
    }
  }
  if (txs.length === 0) return [];
  try {
    const summary = summarizePortfolio(txs, currency);
    return summary.holdings
      .filter((h) => h.quantity > 0 && h.basis > 0)
      .map((h) => ({
        symbol: h.symbol,
        quantity: h.quantity,
        basis: h.basis,
      }));
  } catch {
    return [];
  }
}

async function loadScanMetadataForIdentity(subject: string): Promise<{
  scanDates: string[];
  scanCount: number;
  advancedCount: number;
  scanFormulas: string[];
}> {
  const rows = await database()
    .prepare(
      "SELECT mode, created_at, payload FROM x1_scans WHERE subject=? ORDER BY created_at DESC LIMIT 90",
    )
    .bind(subject)
    .all<{ mode: string; created_at: string; payload: string }>()
    .catch(() => ({ results: [] }));
  const items = rows.results ?? [];
  let advancedCount = 0;
  const formulas: string[] = [];
  for (const row of items) {
    if (String(row.mode).toUpperCase() === "ADVANCED") advancedCount += 1;
    try {
      const p = JSON.parse(row.payload) as {
        rule?: { formula?: string };
        research?: { formula?: string };
      };
      const f = p.rule?.formula ?? p.research?.formula ?? "";
      if (f) formulas.push(f.slice(0, 120));
    } catch {
      // ignore
    }
  }
  return {
    scanDates: items.map((r) => r.created_at),
    scanCount: items.length,
    advancedCount,
    scanFormulas: formulas.slice(0, 20),
  };
}

/**
 * SINGLE CANONICAL PUBLIC PROFILE SERIALIZER (SECURITY-CRITICAL).
 * Used identically by:
 * - GET /api/profile/[handle]
 * - getPublicResearcherProfile (/api/community/network?view=profile&handle=...)
 * - /u/[handle] SSR guest preview
 *
 * Strictly enforces allowlist projection: NEVER returns email, password_hash,
 * internal subject IDs, monetary amounts, share quantities, buy prices, cash, or P&L %.
 */
export type PublicProfileNetworkDeps = {
  getSocialCounts: (subject: string) => Promise<{
    followers: number;
    following: number;
    publishedSouls: number;
  }>;
  listWebSouls: (
    viewerSubject: string | null,
    filters: { authorHandle?: string },
  ) => Promise<{ posts: PublishedSoulCard[] }>;
};

export async function getCanonicalPublicProfile(
  viewerSubject: string | null,
  rawHandle: string,
  options: { viewAsPublic?: boolean; deps?: PublicProfileNetworkDeps } = {},
): Promise<{ profile: CanonicalPublicProfilePayload }> {
  const handle = normalizeStrictHandle(rawHandle);
  if (!handle) {
    throw new HttpError(404, "Body ID not found.");
  }
  const db = database();
  const target = await db
    .prepare(
      "SELECT subject, handle, display_name, bio, avatar FROM x1_bodies WHERE lower(handle)=? LIMIT 1",
    )
    .bind(handle)
    .first<{
      subject: string;
      handle: string;
      display_name: string;
      bio: string;
      avatar: string;
    }>();
  if (!target) throw new HttpError(404, "Body ID not found.");
  const actualIsMe = Boolean(viewerSubject && viewerSubject === target.subject);
  const viewAsPublic = actualIsMe && options.viewAsPublic === true;
  const effectiveViewer = viewAsPublic ? null : viewerSubject;
  const isMe = actualIsMe && !viewAsPublic;
  if (
    !actualIsMe &&
    viewerSubject &&
    (await isBlockedBetween(viewerSubject, target.subject))
  ) {
    throw new HttpError(404, "Body ID not found.");
  }
  const prefs = await db
    .prepare(
      "SELECT discoverable, messages FROM x2_social_preferences WHERE subject=?",
    )
    .bind(target.subject)
    .first<{ discoverable: number; messages: string }>()
    .catch(() => null);
  const discoverable = !!prefs?.discoverable;
  let followState: "NONE" | "PENDING" | "ACTIVE" = "NONE";
  if (effectiveViewer && !isMe) {
    const f = await db
      .prepare(
        "SELECT state FROM x51_follows WHERE follower_subject=? AND target_subject=?",
      )
      .bind(effectiveViewer, target.subject)
      .first<{ state: string }>()
      .catch(() => null);
    if (f?.state === "ACTIVE") followState = "ACTIVE";
    else if (f?.state === "PENDING") followState = "PENDING";
  }
  if (!actualIsMe && !discoverable && followState !== "ACTIVE") {
    const sharedGroup = viewerSubject
      ? await db
          .prepare(
            "SELECT 1 FROM x1_memberships a JOIN x1_memberships b ON b.group_id=a.group_id WHERE a.subject=? AND b.subject=? LIMIT 1",
          )
          .bind(viewerSubject, target.subject)
          .first()
          .catch(() => null)
      : null;
    if (!sharedGroup) {
      throw new HttpError(404, "Body ID not found or profile is private.");
    }
  }
  const netDeps: PublicProfileNetworkDeps =
    options.deps ?? (await import("../community/research-network"));
  const [recRow, bodyMeta, p3, counts, feed, scanMeta, viewerWatchlist] =
    await Promise.all([
      db
        .prepare(
          "SELECT payload FROM x1_records WHERE subject=? AND kind='account-profile' AND archived=0 ORDER BY updated_at DESC LIMIT 1",
        )
        .bind(target.subject)
        .first<{ payload: string }>()
        .catch(() => null),
      db
        .prepare(
          "SELECT state_code, banner_id, banner_align FROM x56_profile_metadata WHERE subject=?",
        )
        .bind(target.subject)
        .first<{
          state_code: string | null;
          banner_id: string | null;
          banner_align: string | null;
        }>()
        .catch(() => null),
      loadPhase3IdentityRow(target.subject),
      netDeps.getSocialCounts(target.subject),
      netDeps.listWebSouls(effectiveViewer, { authorHandle: target.handle }),
      loadScanMetadataForIdentity(target.subject),
      effectiveViewer && !isMe
        ? loadOwnerWatchlistSymbols(effectiveViewer)
        : Promise.resolve([]),
    ]);
  const parsedRec = (() => {
    try {
      return recRow
        ? (JSON.parse(recRow.payload) as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  })();
  const stateEntry = getIndianStateByCode(
    normalizeStoredStateCode(parsedRec.stateCode) ?? bodyMeta?.state_code ?? null,
  );
  const bannerPosition =
    parsedRec.bannerPosition === "top" || parsedRec.bannerPosition === "bottom"
      ? parsedRec.bannerPosition
      : bodyMeta?.banner_align === "top" || bodyMeta?.banner_align === "bottom"
        ? bodyMeta.banner_align
        : "center";
  const bannerOverlay =
    typeof parsedRec.bannerOverlay === "number" &&
    Number.isFinite(parsedRec.bannerOverlay)
      ? Math.max(0.35, Math.min(0.92, parsedRec.bannerOverlay))
      : 0.65;
  const rawAge =
    typeof parsedRec.age === "number" &&
    Number.isInteger(parsedRec.age) &&
    parsedRec.age >= 18 &&
    parsedRec.age <= 120
      ? parsedRec.age
      : null;
  const showAge = parsedRec.showAge === true;
  const genderSymbol: "MALE" | "FEMALE" | "HIDDEN" =
    parsedRec.genderSymbol === "MALE" || parsedRec.genderSymbol === "FEMALE"
      ? parsedRec.genderSymbol
      : "HIDDEN";
  const researchInterests = Array.isArray(parsedRec.researchInterests)
    ? parsedRec.researchInterests
        .filter((x): x is string => typeof x === "string")
        .slice(0, 5)
    : [];
  const nowMs = Date.now();
  const deskStatus =
    p3.deskStatusText && isFreshWithinDays(p3.deskStatusUpdatedAt, 7, nowMs)
      ? p3.deskStatusText
      : null;
  const onMyDesk =
    p3.onMyDesk.length > 0 && isFreshWithinDays(p3.onMyDeskUpdatedAt, 7, nowMs)
      ? p3.onMyDesk
      : [];
  const publishedDates = feed.posts.map((p) => p.createdAt);
  const soulPrint30d = p3.showSoulPrintDna
    ? buildSoulPrint30Days(scanMeta.scanDates, publishedDates, nowMs)
    : [];
  const activeDays30 = soulPrint30d.filter((d) => d.level > 0).length;
  const dnaWave = p3.showSoulPrintDna
    ? buildDeterministicDnaWave({
        seed: target.handle,
        scanCount: scanMeta.scanCount,
        advancedCount: scanMeta.advancedCount,
        focusChips: researchInterests,
      })
    : null;
  const researcherDna = p3.showSoulPrintDna
    ? deriveResearcherDnaTag({
        focusChips: researchInterests,
        scanFormulas: scanMeta.scanFormulas,
        advancedCount: scanMeta.advancedCount,
        scanCount: scanMeta.scanCount,
      })
    : null;
  const terminalBadges = deriveTerminalBadges({
    foundingSoulNumber: p3.foundingSoulNumber,
    scanCount: p3.showSoulPrintDna || isMe ? scanMeta.scanCount : 0,
    publishedSouls: isMe ? counts.publishedSouls : feed.posts.length,
    activeDays30,
  });
  // SEBI-SAFE PORTFOLIO SHOWCASE: Strictly gated by opt-in mode + discoverability
  const allowPortfolioShowcase =
    p3.portfolioShowcaseMode !== "PRIVATE" && (isMe || discoverable);
  let portfolioShowcase: SebiSafePortfolioShowcase | null = null;
  if (allowPortfolioShowcase) {
    const internalHoldings = await loadInternalHoldingsForWeights(
      target.subject,
    );
    portfolioShowcase = buildSebiSafePortfolioShowcase({
      mode: p3.portfolioShowcaseMode,
      holdings: internalHoldings,
      holdingNotes: p3.holdingNotes,
      viewerWatchlistSymbols: viewerWatchlist,
    });
  }
  const pinnedSouls = (() => {
    if (p3.pinnedSoulId) {
      const match = feed.posts.find((p) => p.id === p3.pinnedSoulId);
      if (match) return [match];
    }
    return feed.posts.filter((p) => p.pinned).slice(0, 3);
  })();
  return {
    profile: {
      handle: target.handle,
      displayName: target.display_name,
      bio: target.bio,
      avatarId: normalizeAvatarId(target.avatar),
      avatarMode: p3.avatarMode,
      avatarMonogram: p3.avatarMonogram,
      accentTint: p3.accentTint,
      stateCode: stateEntry?.code ?? null,
      stateName: stateEntry?.name ?? null,
      age: showAge ? rawAge : null,
      genderSymbol,
      bannerPresetId: resolveBannerPreset(
        typeof parsedRec.bannerPresetId === "string"
          ? parsedRec.bannerPresetId
          : (bodyMeta?.banner_id ?? DEFAULT_BANNER_ID),
      ).id,
      bannerPosition,
      bannerOverlay,
      instagramHandle:
        typeof parsedRec.instagramHandle === "string"
          ? parsedRec.instagramHandle
          : "",
      websiteUrl:
        typeof parsedRec.websiteUrl === "string" ? parsedRec.websiteUrl : "",
      researchInterests,
      discoverable,
      isMe,
      viewAsPublic,
      followState,
      canMessage: !isMe && (prefs?.messages ?? "REQUESTS") !== "NONE",
      deskStatus,
      onMyDesk,
      showSoulPrintDna: p3.showSoulPrintDna,
      soulPrint30d,
      dnaWave,
      researcherDna,
      foundingSoulNumber: p3.foundingSoulNumber,
      foundingSoulBadge: formatFoundingSoulBadge(p3.foundingSoulNumber),
      terminalBadges,
      portfolioShowcaseMode: allowPortfolioShowcase
        ? p3.portfolioShowcaseMode
        : "PRIVATE",
      portfolioShowcase,
      pinnedSoulId: pinnedSouls[0]?.id ?? null,
      counts: {
        ...counts,
        publishedSouls: isMe ? counts.publishedSouls : feed.posts.length,
      },
      pinnedSouls,
      posts: feed.posts,
      portfolioValueVisibility: "PRIVATE_HIDDEN",
    },
  };
}
