import { account, database, rate, visibleNotices } from "../../../database/queries/repository";
import { HttpError } from "../../middleware/security";
import { bodyHandle, field } from "../community/community-model";
import {
  DEFAULT_AVATAR_ID,
  isValidAvatarPresetId,
  normalizeAvatarId,
  pickRandomAvatarId,
} from "./avatars";
import {
  DEFAULT_BANNER_ID,
  DEFAULT_PORTFOLIO_BACKDROP_ID,
  isValidBannerPresetId,
  resolveBannerPreset,
  resolvePortfolioBackdropPreset,
} from "./banners";
import {
  getIndianStateByCode,
  normalizeStoredStateCode,
  parseIndianStateCode,
} from "./indian-states";
import {
  checkHandleCooldown,
  FOUNDING_SOUL_CAP,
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
  type HoldingNoteEntry,
  type OnMyDeskItem,
  type PortfolioShowcaseMode,
} from "./identity-engine";
async function getSocialCounts(subject: string): Promise<{
  followers: number;
  following: number;
  publishedSouls: number;
}> {
  const db = database();
  try {
    const [followersRow, followingRow, soulsRow] = await Promise.all([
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
      followers: Number(followersRow?.n ?? 0),
      following: Number(followingRow?.n ?? 0),
      publishedSouls: Number(soulsRow?.n ?? 0),
    };
  } catch {
    return { followers: 0, following: 0, publishedSouls: 0 };
  }
}
const CONSENT_VERSION = "2026-11-14-v4";
const PROFILE_RECORD_KIND = "account-profile";
export type MotionPreference = "system" | "minimal" | "full";
export type DensityPreference = "comfortable" | "compact";
export type EarthQualityPreference = "auto" | "balanced" | "reduced";
export type GenderSymbolOption = "MALE" | "FEMALE" | "HIDDEN";
export type BannerPosition = "top" | "center" | "bottom";
export type PortfolioBackdropSettings = {
  presetId: string;
  position: BannerPosition;
  overlay: number;
  blur: number;
};
export type UiPreferences = {
  motion: MotionPreference;
  density: DensityPreference;
  earthQuality: EarthQualityPreference;
  privateTickerEnabled?: boolean;
  privateTickerMode?: "HOLDINGS" | "WATCHLIST";
};
export type StoredProfileRecord = {
  avatarKind: "preset";
  avatarPresetId: string;
  avatarMode?: AvatarMode;
  avatarMonogram?: string;
  accentTint?: AccentTintId;
  deskStatusText?: string;
  deskStatusUpdatedAt?: string | null;
  onMyDesk?: OnMyDeskItem[];
  onMyDeskUpdatedAt?: string | null;
  portfolioShowcaseMode?: PortfolioShowcaseMode;
  showSoulPrintDna?: boolean;
  pinnedSoulId?: string | null;
  handleChangedAt?: string | null;
  foundingSoulNumber?: number | null;
  holdingNotes?: Record<string, HoldingNoteEntry>;
  bannerPresetId?: string;
  bannerPosition?: BannerPosition;
  bannerOverlay?: number;
  stateCode?: string | null;
  age?: number | null;
  showAge?: boolean;
  genderSymbol?: GenderSymbolOption;
  instagramHandle?: string;
  websiteUrl?: string;
  researchInterests?: string[];
  portfolioBackdrop?: PortfolioBackdropSettings;
  defaultPostAudience?: "PUBLIC" | "FOLLOWERS" | "GROUP";
  preferences: UiPreferences;
  updatedAt: string;
};
export type SocialSettingsSnapshot = {
  discoverable: boolean;
  messages: "REQUESTS" | "GROUPS" | "NONE";
  receipts: boolean;
  notifications: boolean;
};
export type UserProfileSnapshot = {
  displayName: string;
  email: string;
  authProvider: "email" | "google";
  handle: string | null;
  bio: string;
  avatarKind: "preset";
  avatarId: string;
  avatarMode: AvatarMode;
  avatarMonogram: string;
  accentTint: AccentTintId;
  deskStatus: string;
  deskStatusUpdatedAt: string | null;
  onMyDesk: OnMyDeskItem[];
  onMyDeskUpdatedAt: string | null;
  portfolioShowcaseMode: PortfolioShowcaseMode;
  showSoulPrintDna: boolean;
  pinnedSoulId: string | null;
  handleChangedAt: string | null;
  handleCooldownDaysRemaining: number;
  foundingSoulNumber: number | null;
  holdingNotes: Record<string, HoldingNoteEntry>;
  watchlistSymbols: string[];
  portfolioSymbols: string[];
  bannerPresetId: string;
  bannerPosition: BannerPosition;
  bannerOverlay: number;
  stateCode: string | null;
  stateName: string | null;
  age: number | null;
  showAge: boolean;
  genderSymbol: GenderSymbolOption;
  instagramHandle: string;
  websiteUrl: string;
  researchInterests: string[];
  portfolioBackdrop: PortfolioBackdropSettings;
  defaultPostAudience: "PUBLIC" | "FOLLOWERS" | "GROUP";
  counts: {
    followers: number;
    following: number;
    publishedSouls: number;
  };
  hasCommunityProfile: boolean;
  legacyPrivateProfile: boolean;
  preferences: UiPreferences;
  social: SocialSettingsSnapshot;
  unreadNotifications: number;
  notifications: {
    id: string;
    kind: string;
    targetId: string;
    createdAt: string;
    readAt: string | null;
  }[];
  blocked: { handle: string; displayName: string }[];
  updatedAt: string | null;
};
export const DEFAULT_PORTFOLIO_BACKDROP: PortfolioBackdropSettings = {
  presetId: DEFAULT_PORTFOLIO_BACKDROP_ID,
  position: "center",
  overlay: 0.72,
  blur: 4,
};
export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  motion: "system",
  density: "comfortable",
  earthQuality: "auto",
  privateTickerEnabled: false,
  privateTickerMode: "HOLDINGS",
};
const DEFAULT_SOCIAL: SocialSettingsSnapshot = {
  discoverable: false,
  messages: "REQUESTS",
  receipts: false,
  notifications: true,
};
function parsePreferences(raw: unknown): UiPreferences {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_UI_PREFERENCES };
  const obj = raw as Record<string, unknown>;
  const motion: MotionPreference =
    obj.motion === "minimal" || obj.motion === "full" ? obj.motion : "system";
  const density: DensityPreference =
    obj.density === "compact" ? "compact" : "comfortable";
  const earthQuality: EarthQualityPreference =
    obj.earthQuality === "balanced" || obj.earthQuality === "reduced"
      ? obj.earthQuality
      : "auto";
  const privateTickerEnabled = obj.privateTickerEnabled === true;
  const privateTickerMode =
    obj.privateTickerMode === "WATCHLIST" ? "WATCHLIST" : "HOLDINGS";
  return {
    motion,
    density,
    earthQuality,
    privateTickerEnabled,
    privateTickerMode,
  };
}
function parseGenderSymbol(raw: unknown): GenderSymbolOption {
  return raw === "MALE" || raw === "FEMALE" ? raw : "HIDDEN";
}
function parseAge(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isInteger(n) || n < 18 || n > 120) {
    throw new HttpError(400, "Age must be a whole number between 18 and 120 (or left blank).");
  }
  return n;
}
function parseStoredAge(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isInteger(raw)) return null;
  return raw >= 18 && raw <= 120 ? raw : null;
}
function parseBannerPosition(raw: unknown): BannerPosition {
  return raw === "top" || raw === "bottom" ? raw : "center";
}
function sanitizeInstagram(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().replace(/^@/, "");
  if (!cleaned) return "";
  if (!/^[A-Za-z0-9._]{1,30}$/.test(cleaned)) {
    throw new HttpError(
      400,
      "Instagram handle may contain 1–30 letters, numbers, dots, or underscores.",
    );
  }
  return cleaned;
}
function sanitizeWebsite(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  const trimmed = raw.trim();
  if (trimmed.length > 200) {
    throw new HttpError(400, "Website URL must be 200 characters or fewer.");
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      throw new Error("HTTPS required");
    }
    return parsed.toString();
  } catch {
    throw new HttpError(400, "Website link must be a valid https:// URL.");
  }
}
function sanitizeInterests(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(
      raw
        .filter((x): x is string => typeof x === "string")
        .map((x) => x.trim().slice(0, 28))
        .filter((x) => x.length >= 2),
    ),
  ].slice(0, 6);
}
function parsePortfolioBackdrop(raw: unknown): PortfolioBackdropSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PORTFOLIO_BACKDROP };
  const o = raw as Record<string, unknown>;
  const overlay =
    typeof o.overlay === "number" && Number.isFinite(o.overlay)
      ? Math.max(0.4, Math.min(0.92, o.overlay))
      : DEFAULT_PORTFOLIO_BACKDROP.overlay;
  const blur =
    typeof o.blur === "number" && Number.isFinite(o.blur)
      ? Math.max(0, Math.min(16, Math.round(o.blur)))
      : DEFAULT_PORTFOLIO_BACKDROP.blur;
  return {
    presetId: resolvePortfolioBackdropPreset(
      typeof o.presetId === "string" ? o.presetId : null,
    ).id,
    position: parseBannerPosition(o.position),
    overlay,
    blur,
  };
}
function profileRecordId(subject: string): string {
  return "profile:" + subject;
}
async function readStoredProfileRecord(
  subject: string,
): Promise<StoredProfileRecord | null> {
  try {
    const row = await database()
      .prepare(
        "SELECT payload, updated_at FROM x1_records WHERE subject = ? AND kind = ? AND archived = 0 ORDER BY updated_at DESC LIMIT 1",
      )
      .bind(subject, PROFILE_RECORD_KIND)
      .first<{ payload: string; updated_at: string }>();
    if (!row) return null;
    const parsed = JSON.parse(row.payload) as Record<string, unknown>;
    return {
      avatarKind: "preset",
      avatarPresetId: normalizeAvatarId(parsed.avatarPresetId),
      avatarMode: normalizeAvatarMode(parsed.avatarMode),
      avatarMonogram: normalizeMonogram(parsed.avatarMonogram),
      accentTint: normalizeAccentTint(parsed.accentTint),
      deskStatusText:
        typeof parsed.deskStatusText === "string"
          ? parsed.deskStatusText.trim().slice(0, 64)
          : "",
      deskStatusUpdatedAt:
        typeof parsed.deskStatusUpdatedAt === "string"
          ? parsed.deskStatusUpdatedAt
          : null,
      onMyDesk: normalizeOnMyDesk(parsed.onMyDesk),
      onMyDeskUpdatedAt:
        typeof parsed.onMyDeskUpdatedAt === "string"
          ? parsed.onMyDeskUpdatedAt
          : null,
      portfolioShowcaseMode: normalizeShowcaseMode(parsed.portfolioShowcaseMode),
      showSoulPrintDna: parsed.showSoulPrintDna !== false,
      pinnedSoulId:
        typeof parsed.pinnedSoulId === "string" ? parsed.pinnedSoulId : null,
      handleChangedAt:
        typeof parsed.handleChangedAt === "string"
          ? parsed.handleChangedAt
          : null,
      foundingSoulNumber:
        typeof parsed.foundingSoulNumber === "number"
          ? parsed.foundingSoulNumber
          : null,
      holdingNotes: normalizeHoldingNotes(parsed.holdingNotes),
      bannerPresetId: resolveBannerPreset(
        typeof parsed.bannerPresetId === "string" ? parsed.bannerPresetId : null,
      ).id,
      bannerPosition: parseBannerPosition(parsed.bannerPosition),
      bannerOverlay:
        typeof parsed.bannerOverlay === "number" &&
        Number.isFinite(parsed.bannerOverlay)
          ? Math.max(0.35, Math.min(0.92, parsed.bannerOverlay))
          : 0.65,
      stateCode: normalizeStoredStateCode(parsed.stateCode),
      age: parseStoredAge(parsed.age),
      showAge: parsed.showAge === true,
      genderSymbol: parseGenderSymbol(parsed.genderSymbol),
      instagramHandle:
        typeof parsed.instagramHandle === "string" ? parsed.instagramHandle : "",
      websiteUrl:
        typeof parsed.websiteUrl === "string" ? parsed.websiteUrl : "",
      researchInterests: sanitizeInterests(parsed.researchInterests),
      portfolioBackdrop: parsePortfolioBackdrop(parsed.portfolioBackdrop),
      defaultPostAudience:
        parsed.defaultPostAudience === "FOLLOWERS" ||
        parsed.defaultPostAudience === "GROUP"
          ? parsed.defaultPostAudience
          : "PUBLIC",
      preferences: parsePreferences(parsed.preferences),
      updatedAt:
        typeof parsed.updatedAt === "string" ? parsed.updatedAt : row.updated_at,
    };
  } catch {
    return null;
  }
}
async function upsertStoredProfileRecord(
  subject: string,
  next: StoredProfileRecord,
): Promise<void> {
  const db = database();
  const id = profileRecordId(subject);
  const now = next.updatedAt;
  const payload = JSON.stringify(next);
  await db
    .prepare(
      `INSERT INTO x1_records (id, subject, kind, name, payload, version, archived, last_write, created_at, updated_at)
       VALUES (?, ?, ?, 'Account Profile', ?, 1, 0, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         payload = excluded.payload,
         version = x1_records.version + 1,
         last_write = excluded.last_write,
         updated_at = excluded.updated_at`,
    )
    .bind(
      id,
      subject,
      PROFILE_RECORD_KIND,
      payload,
      crypto.randomUUID(),
      now,
      now,
    )
    .run();
}
async function ensureConsentAccount(
  subject: string,
  fallbackDisplayName: string,
): Promise<void> {
  const current = await account(subject);
  if (
    !current ||
    current.adult_confirmed !== 1 ||
    current.consent_version !== CONSENT_VERSION
  ) {
    throw new HttpError(
      403,
      "Confirm the adult research, privacy, and terms notices before saving profile changes.",
    );
  }
  void fallbackDisplayName;
}
async function resolveOrBackfillAvatarId(
  subject: string,
  storedAvatar?: string | null,
  bodyAvatar?: string | null,
): Promise<string> {
  if (storedAvatar && isValidAvatarPresetId(storedAvatar.trim().toLowerCase())) {
    return normalizeAvatarId(storedAvatar);
  }
  if (bodyAvatar && isValidAvatarPresetId(bodyAvatar.trim().toLowerCase())) {
    return normalizeAvatarId(bodyAvatar);
  }
  const db = database();
  const authRow = await db
    .prepare("SELECT avatar_id FROM auth_users WHERE id = ?")
    .bind(subject)
    .first<{ avatar_id: string | null }>()
    .catch(() => null);
  if (
    authRow?.avatar_id &&
    isValidAvatarPresetId(authRow.avatar_id.trim().toLowerCase())
  ) {
    return normalizeAvatarId(authRow.avatar_id);
  }
  // Safe, idempotent one-time backfill for existing accounts without a stored avatar.
  const assigned = pickRandomAvatarId();
  const now = new Date().toISOString();
  await db
    .prepare(
      "UPDATE auth_users SET avatar_id = COALESCE(avatar_id, ?) WHERE id = ?",
    )
    .bind(assigned, subject)
    .run()
    .catch(() => {});
  const initialRecord: StoredProfileRecord = {
    avatarKind: "preset",
    avatarPresetId: assigned,
    bannerPresetId: DEFAULT_BANNER_ID,
    bannerPosition: "center",
    bannerOverlay: 0.65,
    stateCode: null,
    preferences: { ...DEFAULT_UI_PREFERENCES },
    updatedAt: now,
  };
  await db
    .prepare(
      `INSERT OR IGNORE INTO x1_records (id, subject, kind, name, payload, version, archived, last_write, created_at, updated_at)
       VALUES (?, ?, ?, 'Account Profile', ?, 1, 0, ?, ?, ?)`,
    )
    .bind(
      profileRecordId(subject),
      subject,
      PROFILE_RECORD_KIND,
      JSON.stringify(initialRecord),
      crypto.randomUUID(),
      now,
      now,
    )
    .run()
    .catch(() => {});
  const afterAuth = await db
    .prepare("SELECT avatar_id FROM auth_users WHERE id = ?")
    .bind(subject)
    .first<{ avatar_id: string | null }>()
    .catch(() => null);
  if (
    afterAuth?.avatar_id &&
    isValidAvatarPresetId(afterAuth.avatar_id.trim().toLowerCase())
  ) {
    return normalizeAvatarId(afterAuth.avatar_id);
  }
  return assigned;
}
export async function ensureFoundingSoulNumber(
  subject: string,
): Promise<number | null> {
  const db = database();
  try {
    const existing = await db
      .prepare("SELECT seq FROM phase3_founding_souls WHERE subject = ? LIMIT 1")
      .bind(subject)
      .first<{ seq: number }>();
    if (existing && Number.isInteger(existing.seq)) {
      return existing.seq <= FOUNDING_SOUL_CAP ? existing.seq : null;
    }
    await db
      .prepare(
        `INSERT OR IGNORE INTO phase3_founding_souls (subject, assigned_at)
         SELECT ?, ?
         WHERE (SELECT count(*) FROM phase3_founding_souls) < ?`,
      )
      .bind(subject, new Date().toISOString(), FOUNDING_SOUL_CAP)
      .run();
    const row = await db
      .prepare("SELECT seq FROM phase3_founding_souls WHERE subject = ? LIMIT 1")
      .bind(subject)
      .first<{ seq: number }>();
    if (!row || row.seq > FOUNDING_SOUL_CAP) return null;
    return row.seq;
  } catch {
    return null;
  }
}

async function readPhase3Identity(subject: string, fallback: StoredProfileRecord | null) {
  const db = database();
  const row = await db
    .prepare(
      `SELECT avatar_mode, avatar_monogram, accent_tint, desk_status_text,
              desk_status_updated_at, on_my_desk_json, on_my_desk_updated_at,
              portfolio_showcase_mode, show_soul_print_dna, pinned_soul_id,
              handle_changed_at, founding_soul_number, holding_notes_json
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
      handle_changed_at: string | null;
      founding_soul_number: number | null;
      holding_notes_json: string;
    }>()
    .catch(() => null);
  const parseJson = (raw: string | undefined): unknown => {
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  };
  const rawDesk = String(row?.desk_status_text ?? fallback?.deskStatusText ?? "").trim().slice(0, 64);
  const rawDeskAt = row?.desk_status_updated_at ?? fallback?.deskStatusUpdatedAt ?? null;
  const rawOnDesk = normalizeOnMyDesk(
    row ? parseJson(row.on_my_desk_json) : fallback?.onMyDesk,
  );
  const rawOnDeskAt = row?.on_my_desk_updated_at ?? fallback?.onMyDeskUpdatedAt ?? null;
  const nowMs = Date.now();
  const foundingNum =
    row?.founding_soul_number ??
    fallback?.foundingSoulNumber ??
    (await ensureFoundingSoulNumber(subject));
  const handleChangedAt = row?.handle_changed_at ?? fallback?.handleChangedAt ?? null;
  const cooldown = checkHandleCooldown(handleChangedAt, nowMs);
  return {
    avatarMode: normalizeAvatarMode(row?.avatar_mode ?? fallback?.avatarMode),
    avatarMonogram: normalizeMonogram(row?.avatar_monogram ?? fallback?.avatarMonogram),
    accentTint: normalizeAccentTint(row?.accent_tint ?? fallback?.accentTint),
    deskStatus: rawDesk && isFreshWithinDays(rawDeskAt, 7, nowMs) ? rawDesk : "",
    deskStatusUpdatedAt: rawDesk && isFreshWithinDays(rawDeskAt, 7, nowMs) ? rawDeskAt : null,
    onMyDesk: rawOnDesk.length > 0 && isFreshWithinDays(rawOnDeskAt, 7, nowMs) ? rawOnDesk : [],
    onMyDeskUpdatedAt:
      rawOnDesk.length > 0 && isFreshWithinDays(rawOnDeskAt, 7, nowMs) ? rawOnDeskAt : null,
    portfolioShowcaseMode: normalizeShowcaseMode(
      row?.portfolio_showcase_mode ?? fallback?.portfolioShowcaseMode,
    ),
    showSoulPrintDna:
      row !== null
        ? row.show_soul_print_dna !== 0
        : fallback?.showSoulPrintDna !== false,
    pinnedSoulId: row?.pinned_soul_id ?? fallback?.pinnedSoulId ?? null,
    handleChangedAt,
    handleCooldownDaysRemaining: cooldown.daysRemaining,
    foundingSoulNumber: foundingNum,
    holdingNotes: normalizeHoldingNotes(
      row ? parseJson(row.holding_notes_json) : fallback?.holdingNotes,
    ),
  };
}

async function upsertPhase3Identity(
  subject: string,
  values: {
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
    handleChangedAt: string | null;
    foundingSoulNumber: number | null;
    holdingNotes: Record<string, HoldingNoteEntry>;
    updatedAt: string;
  },
): Promise<void> {
  await database()
    .prepare(
      `INSERT INTO phase3_profile_identity (
         subject, avatar_mode, avatar_monogram, accent_tint,
         desk_status_text, desk_status_updated_at,
         on_my_desk_json, on_my_desk_updated_at,
         portfolio_showcase_mode, show_soul_print_dna, pinned_soul_id,
         handle_changed_at, founding_soul_number, holding_notes_json, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(subject) DO UPDATE SET
         avatar_mode = excluded.avatar_mode,
         avatar_monogram = excluded.avatar_monogram,
         accent_tint = excluded.accent_tint,
         desk_status_text = excluded.desk_status_text,
         desk_status_updated_at = excluded.desk_status_updated_at,
         on_my_desk_json = excluded.on_my_desk_json,
         on_my_desk_updated_at = excluded.on_my_desk_updated_at,
         portfolio_showcase_mode = excluded.portfolio_showcase_mode,
         show_soul_print_dna = excluded.show_soul_print_dna,
         pinned_soul_id = excluded.pinned_soul_id,
         handle_changed_at = excluded.handle_changed_at,
         founding_soul_number = COALESCE(phase3_profile_identity.founding_soul_number, excluded.founding_soul_number),
         holding_notes_json = excluded.holding_notes_json,
         updated_at = excluded.updated_at`,
    )
    .bind(
      subject,
      values.avatarMode,
      values.avatarMonogram,
      values.accentTint,
      values.deskStatusText,
      values.deskStatusUpdatedAt,
      JSON.stringify(values.onMyDesk),
      values.onMyDeskUpdatedAt,
      values.portfolioShowcaseMode,
      values.showSoulPrintDna ? 1 : 0,
      values.pinnedSoulId,
      values.handleChangedAt,
      values.foundingSoulNumber,
      JSON.stringify(values.holdingNotes),
      values.updatedAt,
    )
    .run()
    .catch(() => {
      // Older minimal test fixtures without 0029 fall back cleanly to x1_records payload
    });
}

async function loadOwnerDeskAndPortfolioSymbols(subject: string): Promise<{
  watchlistSymbols: string[];
  portfolioSymbols: string[];
}> {
  const db = database();
  const [wlRes, txRes] = await Promise.all([
    db
      .prepare(
        "SELECT payload FROM x1_records WHERE subject = ? AND kind = 'watchlist' AND archived = 0 LIMIT 15",
      )
      .bind(subject)
      .all<{ payload: string }>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        "SELECT payload FROM x1_effective_ledger WHERE subject = ? LIMIT 500",
      )
      .bind(subject)
      .all<{ payload: string }>()
      .catch(() => ({ results: [] })),
  ]);
  const wl = new Set<string>();
  for (const r of wlRes.results ?? []) {
    try {
      const p = JSON.parse(r.payload) as { items?: unknown };
      if (Array.isArray(p.items)) {
        for (const s of p.items) {
          if (typeof s === "string" && s.trim()) wl.add(s.trim().toUpperCase());
        }
      }
    } catch {
      // ignore
    }
  }
  const pf = new Set<string>();
  for (const r of txRes.results ?? []) {
    try {
      const p = JSON.parse(r.payload) as { kind?: string; symbol?: string };
      if (p.kind === "BUY" && typeof p.symbol === "string" && p.symbol.trim()) {
        pf.add(p.symbol.trim().toUpperCase());
      }
    } catch {
      // ignore
    }
  }
  return {
    watchlistSymbols: [...wl].slice(0, 60),
    portfolioSymbols: [...pf].slice(0, 60),
  };
}

export async function checkHandleAvailability(
  rawHandle: string,
  viewerSubject: string | null,
): Promise<{
  valid: boolean;
  available: boolean;
  normalized: string;
  reason?: string;
}> {
  const cleaned = rawHandle.trim().replace(/^@+/, "").toLowerCase();
  const normalized = normalizeStrictHandle(cleaned);
  if (!normalized) {
    return {
      valid: false,
      available: false,
      normalized: cleaned,
      reason: "Use 3–20 lowercase letters, numbers, or underscores.",
    };
  }
  const row = await database()
    .prepare("SELECT subject FROM x1_bodies WHERE lower(handle) = ? LIMIT 1")
    .bind(normalized)
    .first<{ subject: string }>()
    .catch(() => null);
  if (!row || (viewerSubject && row.subject === viewerSubject)) {
    return { valid: true, available: true, normalized };
  }
  return {
    valid: true,
    available: false,
    normalized,
    reason: "That @handle is already claimed.",
  };
}

/** Fast summary used by /api/auth/session so top-right header renders real persisted avatar immediately. */
export async function getSessionProfileMeta(subject: string): Promise<{
  avatarId: string;
  avatarMode: AvatarMode;
  avatarMonogram: string;
  accentTint: AccentTintId;
  handle: string | null;
  bio: string;
  discoverable: boolean;
  legacyPrivateProfile: boolean;
  unreadNotifications: number;
  stateCode: string | null;
  stateName: string | null;
  age: number | null;
  showAge: boolean;
  genderSymbol: GenderSymbolOption;
  instagramHandle: string;
  bannerPresetId: string;
  bannerPosition: BannerPosition;
  portfolioBackdrop: PortfolioBackdropSettings;
  defaultPostAudience: "PUBLIC" | "FOLLOWERS" | "GROUP";
  deskStatus: string;
  onMyDesk: OnMyDeskItem[];
  portfolioShowcaseMode: PortfolioShowcaseMode;
  showSoulPrintDna: boolean;
  foundingSoulNumber: number | null;
  researchInterests: string[];
  handleCooldownDaysRemaining: number;
  counts: { followers: number; following: number; publishedSouls: number };
  preferences: UiPreferences;
}> {
  const db = database();
  const [bodyRow, stored, prefsRow, unreadRow, counts] = await Promise.all([
    db
      .prepare("SELECT handle, bio, avatar FROM x1_bodies WHERE subject = ?")
      .bind(subject)
      .first<{ handle: string; bio: string; avatar: string }>()
      .catch(() => null),
    readStoredProfileRecord(subject),
    db
      .prepare(
        "SELECT discoverable FROM x2_social_preferences WHERE subject = ?",
      )
      .bind(subject)
      .first<{ discoverable: number }>()
      .catch(() => null),
    db
      .prepare(
        "SELECT count(*) AS count FROM x1_visible_notices WHERE subject = ? AND read_at IS NULL",
      )
      .bind(subject)
      .first<{ count: number }>()
      .catch(() => null),
    getSocialCounts(subject),
  ]);
  const [avatarId, p3] = await Promise.all([
    resolveOrBackfillAvatarId(subject, stored?.avatarPresetId, bodyRow?.avatar),
    readPhase3Identity(subject, stored),
  ]);
  const stateEntry = getIndianStateByCode(stored?.stateCode ?? null);
  return {
    avatarId,
    avatarMode: p3.avatarMode,
    avatarMonogram: p3.avatarMonogram,
    accentTint: p3.accentTint,
    handle: bodyRow?.handle ?? null,
    bio: bodyRow?.bio ?? "",
    discoverable: !!prefsRow?.discoverable,
    legacyPrivateProfile: !!bodyRow && !prefsRow?.discoverable,
    unreadNotifications: Number(unreadRow?.count ?? 0),
    stateCode: stateEntry?.code ?? null,
    stateName: stateEntry?.name ?? null,
    age: stored?.age ?? null,
    showAge: stored?.showAge === true,
    genderSymbol: stored?.genderSymbol ?? "HIDDEN",
    instagramHandle: stored?.instagramHandle ?? "",
    bannerPresetId: stored?.bannerPresetId ?? DEFAULT_BANNER_ID,
    bannerPosition: stored?.bannerPosition ?? "center",
    portfolioBackdrop:
      stored?.portfolioBackdrop ?? { ...DEFAULT_PORTFOLIO_BACKDROP },
    defaultPostAudience: stored?.defaultPostAudience ?? "PUBLIC",
    deskStatus: p3.deskStatus,
    onMyDesk: p3.onMyDesk,
    portfolioShowcaseMode: p3.portfolioShowcaseMode,
    showSoulPrintDna: p3.showSoulPrintDna,
    foundingSoulNumber: p3.foundingSoulNumber,
    researchInterests: (stored?.researchInterests ?? []).slice(0, 5),
    handleCooldownDaysRemaining: p3.handleCooldownDaysRemaining,
    counts,
    preferences: stored?.preferences ?? { ...DEFAULT_UI_PREFERENCES },
  };
}
/** Private owner-only profile & settings view for the authenticated user. */
export async function getPrivateProfile(user: {
  userId: string;
  displayName: string;
  email: string;
  authProvider: "email" | "google";
}): Promise<UserProfileSnapshot> {
  const db = database();
  const subject = user.userId;
  const [acc, bodyRow, stored, socialRow, notificationsRes, blockedRes, counts] =
    await Promise.all([
      account(subject).catch(() => null),
      db
        .prepare(
          "SELECT handle, display_name, bio, avatar, updated_at FROM x1_bodies WHERE subject = ?",
        )
        .bind(subject)
        .first<{
          handle: string;
          display_name: string;
          bio: string;
          avatar: string;
          updated_at: string;
        }>()
        .catch(() => null),
      readStoredProfileRecord(subject),
      db
        .prepare(
          "SELECT discoverable, messages, receipts, notifications FROM x2_social_preferences WHERE subject = ?",
        )
        .bind(subject)
        .first<{
          discoverable: number;
          messages: string;
          receipts: number;
          notifications: number;
        }>()
        .catch(() => null),
      visibleNotices(subject, 40),
      db
        .prepare(
          "SELECT b.handle, b.display_name AS displayName FROM x2_blocks z JOIN x1_bodies b ON b.subject = z.target WHERE z.subject = ? ORDER BY b.handle LIMIT 100",
        )
        .bind(subject)
        .all<{ handle: string; displayName: string }>()
        .catch(() => ({ results: [] })),
      getSocialCounts(subject),
    ]);
  const [avatarId, p3, ownerSymbols] = await Promise.all([
    resolveOrBackfillAvatarId(subject, stored?.avatarPresetId, bodyRow?.avatar),
    readPhase3Identity(subject, stored),
    loadOwnerDeskAndPortfolioSymbols(subject),
  ]);
  const stateEntry = getIndianStateByCode(stored?.stateCode ?? null);
  const social: SocialSettingsSnapshot = socialRow
    ? {
        discoverable: !!socialRow.discoverable,
        messages:
          socialRow.messages === "GROUPS" || socialRow.messages === "NONE"
            ? socialRow.messages
            : "REQUESTS",
        receipts: !!socialRow.receipts,
        notifications: !!socialRow.notifications,
      }
    : { ...DEFAULT_SOCIAL };
  return {
    displayName: bodyRow?.display_name ?? acc?.alias ?? user.displayName,
    email: user.email,
    authProvider: user.authProvider,
    handle: bodyRow?.handle ?? null,
    bio: bodyRow?.bio ?? "",
    avatarKind: "preset",
    avatarId,
    avatarMode: p3.avatarMode,
    avatarMonogram: p3.avatarMonogram,
    accentTint: p3.accentTint,
    deskStatus: p3.deskStatus,
    deskStatusUpdatedAt: p3.deskStatusUpdatedAt,
    onMyDesk: p3.onMyDesk,
    onMyDeskUpdatedAt: p3.onMyDeskUpdatedAt,
    portfolioShowcaseMode: p3.portfolioShowcaseMode,
    showSoulPrintDna: p3.showSoulPrintDna,
    pinnedSoulId: p3.pinnedSoulId,
    handleChangedAt: p3.handleChangedAt,
    handleCooldownDaysRemaining: p3.handleCooldownDaysRemaining,
    foundingSoulNumber: p3.foundingSoulNumber,
    holdingNotes: p3.holdingNotes,
    watchlistSymbols: ownerSymbols.watchlistSymbols,
    portfolioSymbols: ownerSymbols.portfolioSymbols,
    bannerPresetId: stored?.bannerPresetId ?? DEFAULT_BANNER_ID,
    bannerPosition: stored?.bannerPosition ?? "center",
    bannerOverlay: stored?.bannerOverlay ?? 0.65,
    stateCode: stateEntry?.code ?? null,
    stateName: stateEntry?.name ?? null,
    age: stored?.age ?? null,
    showAge: stored?.showAge === true,
    genderSymbol: stored?.genderSymbol ?? "HIDDEN",
    instagramHandle: stored?.instagramHandle ?? "",
    websiteUrl: stored?.websiteUrl ?? "",
    researchInterests: stored?.researchInterests ?? [],
    portfolioBackdrop:
      stored?.portfolioBackdrop ?? { ...DEFAULT_PORTFOLIO_BACKDROP },
    defaultPostAudience: stored?.defaultPostAudience ?? "PUBLIC",
    counts,
    hasCommunityProfile: !!bodyRow,
    legacyPrivateProfile: !!bodyRow && !social.discoverable,
    preferences: stored?.preferences ?? { ...DEFAULT_UI_PREFERENCES },
    social,
    ...notificationsRes,
    blocked: blockedRes.results ?? [],
    updatedAt: stored?.updatedAt ?? bodyRow?.updated_at ?? null,
  };
}
/**
 * Strictly self-owned profile mutations.
 * Never trusts an incoming userId or subject field — always binds to the authenticated session user.
 */
export async function mutatePrivateProfile(
  user: {
    userId: string;
    displayName: string;
    email: string;
    authProvider: "email" | "google";
  },
  input: Record<string, unknown>,
): Promise<UserProfileSnapshot> {
  const subject = user.userId;
  await rate(subject + ":x6-profile-write", 45, 60_000);
  await ensureConsentAccount(subject, user.displayName);
  const action = String(input.action ?? "");
  const db = database();
  const now = new Date().toISOString();
  const existingRecord = await readStoredProfileRecord(subject);
  if (action === "update-avatar") {
    const candidate =
      typeof input.avatarPresetId === "string"
        ? input.avatarPresetId
        : typeof input.avatarId === "string"
          ? input.avatarId
          : "";
    const rawId = candidate.trim().toLowerCase();
    if (!isValidAvatarPresetId(rawId)) {
      throw new HttpError(
        400,
        "Choose one of the 60 official Strategic Souls avatar presets (a01–f10).",
      );
    }
    const nextRecord: StoredProfileRecord = {
      ...(existingRecord ?? {
        avatarKind: "preset",
        avatarPresetId: DEFAULT_AVATAR_ID,
        preferences: { ...DEFAULT_UI_PREFERENCES },
        updatedAt: now,
      }),
      avatarKind: "preset",
      avatarPresetId: rawId,
      updatedAt: now,
    };
    await upsertStoredProfileRecord(subject, nextRecord);
    // Keep auth_users.avatar_id and Community x1_bodies.avatar synchronized
    await Promise.all([
      db
        .prepare("UPDATE auth_users SET avatar_id = ?, updated_at = ? WHERE id = ?")
        .bind(rawId, now, subject)
        .run()
        .catch(() => {}),
      db
        .prepare(
          "UPDATE x1_bodies SET avatar = ?, updated_at = ? WHERE subject = ?",
        )
        .bind(rawId, now, subject)
        .run(),
    ]);
    return getPrivateProfile(user);
  }
  if (action === "update-profile") {
    const displayName = field(input.displayName, "Display name", 40, 1);
    const bio =
      input.bio !== undefined ? field(input.bio, "Bio", 320, 0) : undefined;
    const rawHandle =
      typeof input.handle === "string" && input.handle.trim().length > 0
        ? bodyHandle(input.handle)
        : null;
    const existingBody = await db
      .prepare(
        "SELECT handle, bio, avatar FROM x1_bodies WHERE subject = ?",
      )
      .bind(subject)
      .first<{ handle: string; bio: string; avatar: string }>();
    const currentAvatarId =
      input.avatarPresetId !== undefined
        ? normalizeAvatarId(input.avatarPresetId)
        : await resolveOrBackfillAvatarId(
            subject,
            existingRecord?.avatarPresetId,
            existingBody?.avatar,
          );
    if (
      input.avatarPresetId !== undefined &&
      !isValidAvatarPresetId(
        String(input.avatarPresetId).trim().toLowerCase(),
      )
    ) {
      throw new HttpError(
        400,
        "Choose one of the 60 official Strategic Souls avatar presets.",
      );
    }
    const existingP3 = await readPhase3Identity(subject, existingRecord);
    let nextHandleChangedAt = existingP3.handleChangedAt;
    if (existingBody && rawHandle && existingBody.handle !== rawHandle) {
      if (!normalizeStrictHandle(rawHandle)) {
        throw new HttpError(
          400,
          "Handle must be 3–20 lowercase letters, numbers, or underscores.",
        );
      }
      const cooldown = checkHandleCooldown(existingP3.handleChangedAt);
      if (!cooldown.allowed) {
        throw new HttpError(
          429,
          `You can change your @handle once every 14 days. Try again in ${cooldown.daysRemaining} day${cooldown.daysRemaining === 1 ? "" : "s"}.`,
        );
      }
      nextHandleChangedAt = now;
    } else if (!existingBody && rawHandle) {
      if (!normalizeStrictHandle(rawHandle)) {
        throw new HttpError(
          400,
          "Handle must be 3–20 lowercase letters, numbers, or underscores.",
        );
      }
    }
    await db.batch([
      db
        .prepare("UPDATE accounts SET alias = ?, last_active = ? WHERE subject = ?")
        .bind(displayName, now, subject),
      db
        .prepare("UPDATE auth_users SET display_name = ?, updated_at = ? WHERE id = ?")
        .bind(displayName, now, subject),
    ]);
    if (rawHandle || existingBody) {
      const targetHandle = rawHandle ?? existingBody!.handle;
      const targetBio = bio ?? existingBody?.bio ?? "";
      try {
        await db
          .prepare(
            `INSERT INTO x1_bodies (subject, handle, display_name, bio, avatar, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(subject) DO UPDATE SET
               handle = excluded.handle,
               display_name = excluded.display_name,
               bio = excluded.bio,
               avatar = excluded.avatar,
               updated_at = excluded.updated_at`,
          )
          .bind(
            subject,
            targetHandle,
            displayName,
            targetBio,
            currentAvatarId,
            now,
            now,
          )
          .run();
      } catch (err) {
        if (
          /UNIQUE constraint failed: x1_bodies\.handle|x1_body_handle_unique/i.test(
            String(err),
          )
        ) {
          throw new HttpError(
            409,
            "That @handle is already taken by another researcher. Choose a different handle.",
          );
        }
        throw err;
      }
      // New Body ID creation defaults to a public discoverable researcher profile without altering legacy users' explicit choices.
      if (!existingBody && rawHandle) {
        try {
          await db
            .prepare(
              `INSERT OR IGNORE INTO x2_social_preferences (subject, discoverable, messages, receipts, notifications, updated_at)
               VALUES (?, 1, 'REQUESTS', 0, 1, ?)`,
            )
            .bind(subject, now)
            .run();
        } catch {
          /* Optional in X1-only fixtures. */
        }
      }
      // If handle changed on an existing Body, keep Web Soul & comment author_handle references synchronized.
      if (existingBody && existingBody.handle !== targetHandle) {
        await Promise.all([
          db
            .prepare(
              "UPDATE x51_web_souls SET author_handle = ? WHERE author_subject = ?",
            )
            .bind(targetHandle, subject)
            .run()
            .catch(() => {}),
          db
            .prepare(
              "UPDATE x51_web_soul_comments SET author_handle = ? WHERE author_subject = ?",
            )
            .bind(targetHandle, subject)
            .run()
            .catch(() => {}),
        ]);
      }
    }
    const nextBannerId =
      input.bannerPresetId !== undefined
        ? isValidBannerPresetId(input.bannerPresetId)
          ? input.bannerPresetId.trim().toLowerCase()
          : (() => {
              throw new HttpError(
                400,
                "Choose a supported Strategic Souls banner preset (b01–b30).",
              );
            })()
        : existingRecord?.bannerPresetId ?? DEFAULT_BANNER_ID;
    const nextBannerPos =
      input.bannerPosition !== undefined
        ? parseBannerPosition(input.bannerPosition)
        : existingRecord?.bannerPosition ?? "center";
    const nextBannerOverlay =
      typeof input.bannerOverlay === "number" &&
      Number.isFinite(input.bannerOverlay)
        ? Math.max(0.35, Math.min(0.92, input.bannerOverlay))
        : existingRecord?.bannerOverlay ?? 0.65;
    const nextAge =
      input.age !== undefined ? parseAge(input.age) : existingRecord?.age ?? null;
    const nextShowAge =
      typeof input.showAge === "boolean"
        ? input.showAge
        : existingRecord?.showAge === true;
    const nextGenderSymbol =
      input.genderSymbol !== undefined
        ? parseGenderSymbol(input.genderSymbol)
        : existingRecord?.genderSymbol ?? "HIDDEN";
    const nextInstagram =
      input.instagramHandle !== undefined
        ? sanitizeInstagram(input.instagramHandle)
        : existingRecord?.instagramHandle ?? "";
    const nextWebsite =
      input.websiteUrl !== undefined
        ? sanitizeWebsite(input.websiteUrl)
        : existingRecord?.websiteUrl ?? "";
    const nextInterests =
      input.researchInterests !== undefined
        ? sanitizeInterests(input.researchInterests)
        : existingRecord?.researchInterests ?? [];
    let nextStateCode: string | null = existingRecord?.stateCode ?? null;
    if (input.stateCode !== undefined) {
      try {
        nextStateCode = parseIndianStateCode(input.stateCode);
      } catch (err) {
        throw new HttpError(
          400,
          err instanceof Error
            ? err.message
            : "Choose a valid Indian State or Union Territory, or select 'Prefer not to show'.",
        );
      }
    }
    const nextAvatarMode =
      input.avatarMode !== undefined
        ? normalizeAvatarMode(input.avatarMode)
        : existingP3.avatarMode;
    const nextAvatarMonogram =
      input.avatarMonogram !== undefined
        ? normalizeMonogram(input.avatarMonogram)
        : existingP3.avatarMonogram;
    if (nextAvatarMode === "MONOGRAM" && nextAvatarMonogram.length < 1) {
      throw new HttpError(
        400,
        "Enter 1–3 uppercase letters or numbers for your Monogram avatar.",
      );
    }
    const nextAccentTint =
      input.accentTint !== undefined
        ? normalizeAccentTint(input.accentTint)
        : existingP3.accentTint;
    const nextDeskStatusText =
      input.deskStatus !== undefined
        ? String(input.deskStatus ?? "").trim().replace(/\s+/g, " ").slice(0, 64)
        : existingP3.deskStatus;
    const nextDeskStatusUpdatedAt =
      input.deskStatus !== undefined
        ? nextDeskStatusText
          ? now
          : null
        : existingP3.deskStatusUpdatedAt;
    const nextOnMyDesk =
      input.onMyDesk !== undefined
        ? normalizeOnMyDesk(input.onMyDesk)
        : existingP3.onMyDesk;
    const nextOnMyDeskUpdatedAt =
      input.onMyDesk !== undefined
        ? nextOnMyDesk.length > 0
          ? now
          : null
        : existingP3.onMyDeskUpdatedAt;
    const nextShowcaseMode =
      input.portfolioShowcaseMode !== undefined
        ? normalizeShowcaseMode(input.portfolioShowcaseMode)
        : existingP3.portfolioShowcaseMode;
    const nextShowSoulPrintDna =
      typeof input.showSoulPrintDna === "boolean"
        ? input.showSoulPrintDna
        : existingP3.showSoulPrintDna;
    const nextPinnedSoulId =
      input.pinnedSoulId !== undefined
        ? typeof input.pinnedSoulId === "string" && input.pinnedSoulId.trim()
          ? input.pinnedSoulId.trim().slice(0, 80)
          : null
        : existingP3.pinnedSoulId;
    const nextHoldingNotes =
      input.holdingNotes !== undefined
        ? normalizeHoldingNotes(input.holdingNotes)
        : existingP3.holdingNotes;
    const foundingNumber =
      existingP3.foundingSoulNumber ?? (await ensureFoundingSoulNumber(subject));
    await Promise.all([
      db
        .prepare("UPDATE auth_users SET avatar_id = ?, updated_at = ? WHERE id = ?")
        .bind(currentAvatarId, now, subject)
        .run()
        .catch(() => {}),
      db
        .prepare(
          `INSERT INTO x56_profile_metadata (subject, state_code, banner_id, banner_align, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(subject) DO UPDATE SET
             state_code = excluded.state_code,
             banner_id = excluded.banner_id,
             banner_align = excluded.banner_align,
             updated_at = excluded.updated_at`,
        )
        .bind(subject, nextStateCode, nextBannerId, nextBannerPos, now)
        .run()
        .catch(() => {}),
      upsertPhase3Identity(subject, {
        avatarMode: nextAvatarMode,
        avatarMonogram: nextAvatarMonogram,
        accentTint: nextAccentTint,
        deskStatusText: nextDeskStatusText,
        deskStatusUpdatedAt: nextDeskStatusUpdatedAt,
        onMyDesk: nextOnMyDesk,
        onMyDeskUpdatedAt: nextOnMyDeskUpdatedAt,
        portfolioShowcaseMode: nextShowcaseMode,
        showSoulPrintDna: nextShowSoulPrintDna,
        pinnedSoulId: nextPinnedSoulId,
        handleChangedAt: nextHandleChangedAt,
        foundingSoulNumber: foundingNumber,
        holdingNotes: nextHoldingNotes,
        updatedAt: now,
      }),
    ]);
    await upsertStoredProfileRecord(subject, {
      ...(existingRecord ?? {
        avatarKind: "preset",
        avatarPresetId: currentAvatarId,
        preferences: { ...DEFAULT_UI_PREFERENCES },
        updatedAt: now,
      }),
      avatarKind: "preset",
      avatarPresetId: currentAvatarId,
      avatarMode: nextAvatarMode,
      avatarMonogram: nextAvatarMonogram,
      accentTint: nextAccentTint,
      deskStatusText: nextDeskStatusText,
      deskStatusUpdatedAt: nextDeskStatusUpdatedAt,
      onMyDesk: nextOnMyDesk,
      onMyDeskUpdatedAt: nextOnMyDeskUpdatedAt,
      portfolioShowcaseMode: nextShowcaseMode,
      showSoulPrintDna: nextShowSoulPrintDna,
      pinnedSoulId: nextPinnedSoulId,
      handleChangedAt: nextHandleChangedAt,
      foundingSoulNumber: foundingNumber,
      holdingNotes: nextHoldingNotes,
      bannerPresetId: nextBannerId,
      bannerPosition: nextBannerPos,
      bannerOverlay: nextBannerOverlay,
      stateCode: nextStateCode,
      age: nextAge,
      showAge: nextShowAge,
      genderSymbol: nextGenderSymbol,
      instagramHandle: nextInstagram,
      websiteUrl: nextWebsite,
      researchInterests: nextInterests,
      updatedAt: now,
    });
    if (
      input.social &&
      typeof input.social === "object" &&
      !Array.isArray(input.social)
    ) {
      const s = input.social as Record<string, unknown>;
      const currentSocial = await db
        .prepare(
          "SELECT discoverable, messages, receipts, notifications FROM x2_social_preferences WHERE subject = ?",
        )
        .bind(subject)
        .first<{
          discoverable: number;
          messages: string;
          receipts: number;
          notifications: number;
        }>()
        .catch(() => null);
      const discoverable =
        typeof s.discoverable === "boolean"
          ? s.discoverable
          : !!(currentSocial?.discoverable ?? 1);
      const messages =
        s.messages === "REQUESTS" ||
        s.messages === "GROUPS" ||
        s.messages === "NONE"
          ? s.messages
          : currentSocial?.messages ?? "REQUESTS";
      const receipts =
        typeof s.receipts === "boolean"
          ? s.receipts
          : !!(currentSocial?.receipts ?? 0);
      const notifications =
        typeof s.notifications === "boolean"
          ? s.notifications
          : !!(currentSocial?.notifications ?? 1);
      await db
        .prepare(
          `INSERT INTO x2_social_preferences (subject, discoverable, messages, receipts, notifications, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(subject) DO UPDATE SET
             discoverable = excluded.discoverable,
             messages = excluded.messages,
             receipts = excluded.receipts,
             notifications = excluded.notifications,
             updated_at = excluded.updated_at`,
        )
        .bind(
          subject,
          discoverable ? 1 : 0,
          messages,
          receipts ? 1 : 0,
          notifications ? 1 : 0,
          now,
        )
        .run()
        .catch(() => {});
    }
    return getPrivateProfile({ ...user, displayName });
  }
  if (action === "update-preferences") {
    const nextPrefs = parsePreferences({
      ...(existingRecord?.preferences ?? DEFAULT_UI_PREFERENCES),
      ...(typeof input.motion === "string" ? { motion: input.motion } : {}),
      ...(typeof input.density === "string" ? { density: input.density } : {}),
      ...(typeof input.earthQuality === "string"
        ? { earthQuality: input.earthQuality }
        : {}),
      ...(typeof input.privateTickerEnabled === "boolean"
        ? { privateTickerEnabled: input.privateTickerEnabled }
        : {}),
      ...(typeof input.privateTickerMode === "string"
        ? { privateTickerMode: input.privateTickerMode }
        : {}),
    });
    const nextPortfolioBackdrop =
      input.portfolioBackdrop !== undefined
        ? parsePortfolioBackdrop(input.portfolioBackdrop)
        : existingRecord?.portfolioBackdrop ?? { ...DEFAULT_PORTFOLIO_BACKDROP };
    const nextAudience =
      input.defaultPostAudience === "PUBLIC" ||
      input.defaultPostAudience === "FOLLOWERS" ||
      input.defaultPostAudience === "GROUP"
        ? input.defaultPostAudience
        : existingRecord?.defaultPostAudience ?? "PUBLIC";
    const currentPrefAvatarId = await resolveOrBackfillAvatarId(
      subject,
      existingRecord?.avatarPresetId,
      null,
    );
    await upsertStoredProfileRecord(subject, {
      ...(existingRecord ?? {
        avatarKind: "preset",
        avatarPresetId: currentPrefAvatarId,
        preferences: nextPrefs,
        updatedAt: now,
      }),
      avatarKind: "preset",
      avatarPresetId: currentPrefAvatarId,
      portfolioBackdrop: nextPortfolioBackdrop,
      defaultPostAudience: nextAudience,
      preferences: nextPrefs,
      updatedAt: now,
    });
    // If social privacy/notification settings were sent and user has an x1_bodies row, persist them in x2_social_preferences.
    if (
      input.social &&
      typeof input.social === "object" &&
      !Array.isArray(input.social)
    ) {
      const bodyExists = await db
        .prepare("SELECT 1 AS ok FROM x1_bodies WHERE subject = ?")
        .bind(subject)
        .first<{ ok: number }>();
      if (bodyExists) {
        const s = input.social as Record<string, unknown>;
        const currentSocial = await db
          .prepare(
            "SELECT discoverable, messages, receipts, notifications FROM x2_social_preferences WHERE subject = ?",
          )
          .bind(subject)
          .first<{
            discoverable: number;
            messages: string;
            receipts: number;
            notifications: number;
          }>();
        const discoverable =
          typeof s.discoverable === "boolean"
            ? s.discoverable
            : !!(currentSocial?.discoverable ?? 0);
        const receipts =
          typeof s.receipts === "boolean"
            ? s.receipts
            : !!(currentSocial?.receipts ?? 0);
        const notifications =
          typeof s.notifications === "boolean"
            ? s.notifications
            : !!(currentSocial?.notifications ?? 1);
        const messages =
          s.messages === "REQUESTS" ||
          s.messages === "GROUPS" ||
          s.messages === "NONE"
            ? s.messages
            : currentSocial?.messages ?? "REQUESTS";
        await db
          .prepare(
            `INSERT INTO x2_social_preferences (subject, discoverable, messages, receipts, notifications, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(subject) DO UPDATE SET
               discoverable = excluded.discoverable,
               messages = excluded.messages,
               receipts = excluded.receipts,
               notifications = excluded.notifications,
               updated_at = excluded.updated_at`,
          )
          .bind(
            subject,
            discoverable ? 1 : 0,
            messages,
            receipts ? 1 : 0,
            notifications ? 1 : 0,
            now,
          )
          .run();
      }
    }
    return getPrivateProfile(user);
  }
  if (action === "mark-notifications-read") {
    await db.batch([
      db
        .prepare(
          "UPDATE x2_notifications SET read_at = COALESCE(read_at, ?) WHERE subject = ?",
        )
        .bind(now, subject),
      db
        .prepare(
          "UPDATE x1_account_notices SET read_at = COALESCE(read_at, ?) WHERE subject = ?",
        )
        .bind(now, subject),
    ]);
    return getPrivateProfile(user);
  }
  throw new HttpError(400, "Unsupported profile settings action.");
}
