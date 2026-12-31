"use client";
import "../../community/profile.css";
import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Image as ImageIcon,
  Lock,
  RotateCcw,
  Shuffle,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import { AVATAR_CATALOG } from "../../../../backend/services/profile/avatars";
import {
  BANNER_PRESETS,
  resolveBannerPreset,
} from "../../../../backend/services/profile/banners";
import type { UserProfileSnapshot } from "../../../../backend/services/profile/profile";
import {
  ACCENT_TINT_CONFIG,
  BANNER_FILTER_GROUPS,
  buildDeterministicDnaWave,
  DESK_STATUS_PRESETS,
  formatFoundingSoulBadge,
  HOLDING_ROLES,
  MAX_BIO_LEN,
  MAX_DISPLAY_NAME_LEN,
  MAX_FOCUS_CHIPS,
  normalizeMonogram,
  ON_MY_DESK_TAGS,
  resolveBannerFilterGroup,
  SEBI_PORTFOLIO_SHOWCASE_DISCLAIMER,
  type AccentTintId,
  type AvatarMode,
  type BannerFilterGroup,
  type HoldingNoteEntry,
  type HoldingRole,
  type OnMyDeskItem,
  type OnMyDeskTag,
  type PortfolioShowcaseMode,
} from "../../../../backend/services/profile/identity-engine";
import { api, type Notice } from "../../../components/workspace/shared";
import AvatarBadge from "../avatar-badge";

const CURATED_INTERESTS = [
  "Indian Equities",
  "NSE Large Cap",
  "Midcap Momentum",
  "MCX Commodities",
  "Gold & Silver",
  "Crude Oil",
  "USD/INR & FX",
  "Technical Analysis",
  "Breakout Setups",
  "Mean Reversion",
  "Swing Research",
  "Macro Regimes",
  "Volatility",
  "Sector Rotation",
  "Index Breadth",
  "Trend Following",
] as const;

const SHUFFLE_COMBOS: readonly {
  bannerId: string;
  avatarId: string;
  accentTint: AccentTintId;
}[] = [
  { bannerId: "b01", avatarId: "a01", accentTint: "ICE" },
  { bannerId: "b02", avatarId: "b04", accentTint: "EMERALD" },
  { bannerId: "b07", avatarId: "c03", accentTint: "SILVER" },
  { bannerId: "b03", avatarId: "d02", accentTint: "ICE" },
  { bannerId: "b05", avatarId: "e05", accentTint: "AMBER" },
  { bannerId: "b08", avatarId: "f01", accentTint: "EMERALD" },
];

type EditTab = "look" | "info" | "privacy";

type Props = {
  profile: UserProfileSnapshot;
  busy: boolean;
  displayName: string;
  setDisplayName: (v: string) => void;
  handle: string;
  setHandle: (v: string) => void;
  bio: string;
  setBio: (v: string) => void;
  avatarId: string;
  setAvatarId: (v: string) => void;
  avatarMode: AvatarMode;
  setAvatarMode: (v: AvatarMode) => void;
  avatarMonogram: string;
  setAvatarMonogram: (v: string) => void;
  accentTint: AccentTintId;
  setAccentTint: (v: AccentTintId) => void;
  bannerPresetId: string;
  setBannerPresetId: (v: string) => void;
  selectedInterests: string[];
  setSelectedInterests: React.Dispatch<React.SetStateAction<string[]>>;
  deskStatus: string;
  setDeskStatus: (v: string) => void;
  onMyDesk: OnMyDeskItem[];
  setOnMyDesk: React.Dispatch<React.SetStateAction<OnMyDeskItem[]>>;
  discoverable: boolean;
  setDiscoverable: (v: boolean) => void;
  messagesSetting: "REQUESTS" | "GROUPS" | "NONE";
  setMessagesSetting: (v: "REQUESTS" | "GROUPS" | "NONE") => void;
  portfolioShowcaseMode: PortfolioShowcaseMode;
  setPortfolioShowcaseMode: (v: PortfolioShowcaseMode) => void;
  showSoulPrintDna: boolean;
  setShowSoulPrintDna: (v: boolean) => void;
  holdingNotes: Record<string, HoldingNoteEntry>;
  setHoldingNotes: React.Dispatch<
    React.SetStateAction<Record<string, HoldingNoteEntry>>
  >;
  onResetDrafts: () => void;
  onOpenAvatarStudio: () => void;
  onSaveProfile: (e: React.FormEvent) => Promise<void>;
  notify: Notice;
};

export default function SettingsProfileSection({
  profile,
  busy,
  displayName,
  setDisplayName,
  handle,
  setHandle,
  bio,
  setBio,
  avatarId,
  setAvatarId,
  avatarMode,
  setAvatarMode,
  avatarMonogram,
  setAvatarMonogram,
  accentTint,
  setAccentTint,
  bannerPresetId,
  setBannerPresetId,
  selectedInterests,
  setSelectedInterests,
  deskStatus,
  setDeskStatus,
  onMyDesk,
  setOnMyDesk,
  discoverable,
  setDiscoverable,
  messagesSetting,
  setMessagesSetting,
  portfolioShowcaseMode,
  setPortfolioShowcaseMode,
  showSoulPrintDna,
  setShowSoulPrintDna,
  holdingNotes,
  setHoldingNotes,
  onResetDrafts,
  onOpenAvatarStudio,
  onSaveProfile,
  notify,
}: Props) {
  const [activeTab, setActiveTab] = useState<EditTab>("look");
  const [bannerFilter, setBannerFilter] = useState<BannerFilterGroup>("Aurora");
  const [shuffleIdx, setShuffleIdx] = useState(0);
  const [handleCheck, setHandleCheck] = useState<{
    status: "idle" | "checking" | "available" | "taken" | "invalid";
    reason?: string;
  }>({ status: "idle" });

  const activeBanner = resolveBannerPreset(bannerPresetId);
  const tintCfg = ACCENT_TINT_CONFIG[accentTint] ?? ACCENT_TINT_CONFIG.EMERALD;
  const foundingLabel = formatFoundingSoulBadge(profile.foundingSoulNumber);
  const dnaWave = useMemo(
    () =>
      buildDeterministicDnaWave({
        seed: handle || profile.displayName || "researcher",
        scanCount: profile.counts.publishedSouls + 3,
        advancedCount: 1,
        focusChips: selectedInterests,
      }),
    [handle, profile.displayName, profile.counts.publishedSouls, selectedInterests],
  );

  const visibleBanners = useMemo(
    () =>
      BANNER_PRESETS.filter(
        (b) => resolveBannerFilterGroup(b) === bannerFilter,
      ),
    [bannerFilter],
  );

  // 400ms debounced server @handle availability check
  useEffect(() => {
    const clean = handle.trim().replace(/^@+/, "").toLowerCase();
    const original = (profile.handle ?? "").toLowerCase();
    if (!clean || clean === original) {
      queueMicrotask(() => setHandleCheck({ status: "idle" }));
      return;
    }
    if (!/^[a-z0-9_]{3,20}$/.test(clean)) {
      queueMicrotask(() =>
        setHandleCheck({
          status: "invalid",
          reason: "3–20 lowercase letters, numbers, or _",
        }),
      );
      return;
    }
    queueMicrotask(() => setHandleCheck({ status: "checking" }));
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api<{ valid: boolean; available: boolean; reason?: string }>(
        `/api/profile/handle-check?handle=${encodeURIComponent(clean)}`,
        undefined,
        { signal: controller.signal },
      )
        .then((res) => {
          if (controller.signal.aborted) return;
          if (!res.valid) {
            setHandleCheck({ status: "invalid", reason: res.reason });
          } else if (res.available) {
            setHandleCheck({ status: "available" });
          } else {
            setHandleCheck({
              status: "taken",
              reason: res.reason || "Already taken",
            });
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setHandleCheck({ status: "idle" });
        });
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [handle, profile.handle]);

  const isDirty = useMemo(() => {
    const eqArr = (a: readonly string[], b: readonly string[]) =>
      a.length === b.length && a.every((v, i) => v === b[i]);
    const eqDesk =
      JSON.stringify(onMyDesk) === JSON.stringify(profile.onMyDesk ?? []);
    const eqNotes =
      JSON.stringify(holdingNotes) ===
      JSON.stringify(profile.holdingNotes ?? {});
    return (
      displayName.trim() !== profile.displayName.trim() ||
      handle.trim().toLowerCase() !== (profile.handle ?? "").toLowerCase() ||
      bio.trim() !== (profile.bio ?? "").trim() ||
      avatarId !== profile.avatarId ||
      avatarMode !== (profile.avatarMode ?? "PRESET") ||
      normalizeMonogram(avatarMonogram) !==
        normalizeMonogram(profile.avatarMonogram ?? "") ||
      accentTint !== (profile.accentTint ?? "EMERALD") ||
      bannerPresetId !== (profile.bannerPresetId ?? "b01") ||
      !eqArr(selectedInterests, (profile.researchInterests ?? []).slice(0, 5)) ||
      deskStatus.trim() !== (profile.deskStatus ?? "").trim() ||
      !eqDesk ||
      discoverable !== profile.social.discoverable ||
      messagesSetting !== profile.social.messages ||
      portfolioShowcaseMode !== (profile.portfolioShowcaseMode ?? "PRIVATE") ||
      showSoulPrintDna !== (profile.showSoulPrintDna === true) ||
      !eqNotes
    );
  }, [
    accentTint,
    avatarId,
    avatarMode,
    avatarMonogram,
    bannerPresetId,
    bio,
    deskStatus,
    discoverable,
    displayName,
    handle,
    holdingNotes,
    messagesSetting,
    onMyDesk,
    portfolioShowcaseMode,
    profile,
    selectedInterests,
    showSoulPrintDna,
  ]);

  function toggleInterest(tag: string) {
    setSelectedInterests((prev) => {
      if (prev.some((x) => x.toLowerCase() === tag.toLowerCase())) {
        return prev.filter((x) => x.toLowerCase() !== tag.toLowerCase());
      }
      if (prev.length >= MAX_FOCUS_CHIPS) {
        notify(`Select up to ${MAX_FOCUS_CHIPS} focus areas.`, true);
        return prev;
      }
      return [...prev, tag];
    });
  }

  function handleShuffleLook() {
    let nextIdx = (shuffleIdx + 1) % SHUFFLE_COMBOS.length;
    for (let step = 0; step < SHUFFLE_COMBOS.length; step++) {
      const candidate = SHUFFLE_COMBOS[nextIdx];
      if (
        candidate.bannerId !== bannerPresetId ||
        candidate.accentTint !== accentTint
      ) {
        break;
      }
      nextIdx = (nextIdx + 1) % SHUFFLE_COMBOS.length;
    }
    const combo = SHUFFLE_COMBOS[nextIdx];
    setShuffleIdx(nextIdx);
    setBannerPresetId(combo.bannerId);
    setAccentTint(combo.accentTint);
    if (avatarMode === "PRESET") {
      setAvatarId(combo.avatarId);
    }
  }

  function toggleOnMyDeskSymbol(symbol: string) {
    const clean = symbol.trim().toUpperCase();
    setOnMyDesk((prev) => {
      if (prev.some((x) => x.symbol === clean)) {
        return prev.filter((x) => x.symbol !== clean);
      }
      if (prev.length >= 3) {
        notify("Pin up to 3 symbols on your Desk radar.", true);
        return prev;
      }
      return [...prev, { symbol: clean, tag: "Watching" }];
    });
  }

  function updateOnMyDeskTag(symbol: string, tag: OnMyDeskTag) {
    setOnMyDesk((prev) =>
      prev.map((x) => (x.symbol === symbol ? { ...x, tag } : x)),
    );
  }

  function updateHoldingNote(
    symbol: string,
    patch: Partial<{ role: HoldingRole; note: string }>,
  ) {
    setHoldingNotes((prev) => {
      const curr = prev[symbol] ?? { role: "Core" as HoldingRole, note: "" };
      return {
        ...prev,
        [symbol]: {
          role: patch.role ?? curr.role,
          note: patch.note !== undefined ? patch.note.slice(0, 120) : curr.note,
        },
      };
    });
  }

  const deskWatchlistChoices = useMemo(() => {
    const defaults = [
      "NSE:RELIANCE",
      "NSE:HDFCBANK",
      "NSE:TCS",
      "NSE:ICICIBANK",
      "NSE:INFY",
      "NSE:SBIN",
    ];
    return [
      ...new Set([...(profile.watchlistSymbols ?? []), ...defaults]),
    ].slice(0, 12);
  }, [profile.watchlistSymbols]);

  const cooldownLocked =
    Boolean(profile.handle) && profile.handleCooldownDaysRemaining > 0;

  return (
    <div className="x1-panel x54-settings-panel ss-x3-settings-pane p3-edit-shell">
      {/* Pinned Live Preview Card (zero debug preset subtitle, max-h banner locked) */}
      <div
        className="p3-edit-preview-card"
        style={{ borderColor: tintCfg.border }}
      >
        <div
          className="p3-edit-preview-banner"
          style={{
            backgroundImage: activeBanner.gradient,
            backgroundSize: "cover",
            backgroundPosition: "center",
          }}
        >
          <div
            className="x54-settings-banner-veil"
            style={{ background: activeBanner.safeZoneScrim }}
          />
          {showSoulPrintDna && (
            <svg
              className="p3-dna-wave-overlay"
              viewBox="0 0 600 60"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path
                d={dnaWave.svgPath}
                fill="none"
                stroke={tintCfg.hex}
                strokeOpacity="0.45"
                strokeWidth="1.2"
              />
            </svg>
          )}
        </div>
        <div className="p3-edit-preview-body">
          <div className="p3-edit-preview-avatar">
            <AvatarBadge
              avatarId={avatarId}
              avatarMode={avatarMode}
              avatarMonogram={avatarMonogram}
              accentTint={accentTint}
              size={58}
              ring
              alt={`${displayName || profile.displayName} avatar`}
            />
          </div>
          <div className="p3-edit-preview-meta">
            <div className="p3-edit-preview-title-row">
              <strong>{displayName || profile.displayName}</strong>
              {foundingLabel && (
                <span className="p3-terminal-badge is-founding ve-tabular">
                  {foundingLabel}
                </span>
              )}
            </div>
            <span className="p3-edit-preview-handle">
              {handle ? `@${handle}` : "Choose your @handle"}
            </span>
            {deskStatus.trim() && (
              <span className="p3-desk-status-pill">{deskStatus.trim()}</span>
            )}
          </div>
        </div>
      </div>

      {/* 3 Compact Tabs: Look | Info | Privacy */}
      <div
        className="p3-edit-tabs"
        role="tablist"
        aria-label="Edit profile sections"
      >
        {(
          [
            ["look", "Look", Sparkles],
            ["info", "Info", UserRound],
            ["privacy", "Privacy", Lock],
          ] as const
        ).map(([tabId, label, Icon]) => (
          <button
            key={tabId}
            type="button"
            role="tab"
            aria-selected={activeTab === tabId}
            className={"p3-edit-tab" + (activeTab === tabId ? " is-active" : "")}
            onClick={() => setActiveTab(tabId)}
          >
            <Icon size={14} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <form
        className="x1-form x54-settings-form p3-edit-form"
        onSubmit={(e) => void onSaveProfile(e)}
      >
        {/* TAB 1: LOOK */}
        {activeTab === "look" && (
          <div className="p3-tab-stack">
            <div className="p3-look-head-row">
              <div
                className="p3-seg-inline"
                role="group"
                aria-label="Avatar mode"
              >
                <button
                  type="button"
                  aria-pressed={avatarMode === "PRESET"}
                  className={
                    "p3-pill-btn" + (avatarMode === "PRESET" ? " is-active" : "")
                  }
                  onClick={() => setAvatarMode("PRESET")}
                >
                  Terminal Icons
                </button>
                <button
                  type="button"
                  aria-pressed={avatarMode === "MONOGRAM"}
                  className={
                    "p3-pill-btn" +
                    (avatarMode === "MONOGRAM" ? " is-active" : "")
                  }
                  onClick={() => {
                    setAvatarMode("MONOGRAM");
                    if (!avatarMonogram) {
                      const seedLetters = normalizeMonogram(
                        (displayName || handle || "SS").replace(/\s+/g, ""),
                      );
                      setAvatarMonogram(seedLetters.slice(0, 2) || "SS");
                    }
                  }}
                >
                  Monogram
                </button>
              </div>
              <button
                type="button"
                className="p3-pill-btn p3-shuffle-btn"
                onClick={handleShuffleLook}
              >
                <Shuffle size={13} aria-hidden="true" />
                <span>Shuffle Look</span>
              </button>
            </div>

            {avatarMode === "MONOGRAM" ? (
              <label className="p3-compact-field">
                <span>Monogram (1–3 uppercase chars)</span>
                <input
                  type="text"
                  value={avatarMonogram}
                  maxLength={3}
                  onChange={(e) =>
                    setAvatarMonogram(normalizeMonogram(e.target.value))
                  }
                  placeholder="GVV"
                  style={{ maxWidth: 140, textTransform: "uppercase" }}
                />
              </label>
            ) : (
              <div className="p3-avatar-quick-row">
                <div className="p3-avatar-quick-grid">
                  {AVATAR_CATALOG.slice(0, 12).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={
                        "p3-avatar-tile" +
                        (avatarId === preset.id ? " is-selected" : "")
                      }
                      aria-label={preset.name}
                      aria-pressed={avatarId === preset.id}
                      onClick={() => setAvatarId(preset.id)}
                    >
                      <AvatarBadge
                        avatarId={preset.id}
                        accentTint={accentTint}
                        size={36}
                        alt=""
                      />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="x54-strip-btn"
                  onClick={onOpenAvatarStudio}
                >
                  <ImageIcon size={13} aria-hidden="true" />
                  <span>All 60 Icons</span>
                </button>
              </div>
            )}

            <div className="p3-section-block">
              <div className="p3-section-label">1px Accent Tint</div>
              <div
                className="p3-tint-row"
                role="group"
                aria-label="Profile accent tint"
              >
                {(
                  Object.keys(ACCENT_TINT_CONFIG) as AccentTintId[]
                ).map((tid) => {
                  const cfg = ACCENT_TINT_CONFIG[tid];
                  return (
                    <button
                      key={tid}
                      type="button"
                      aria-pressed={accentTint === tid}
                      className={
                        "p3-pill-btn" + (accentTint === tid ? " is-active" : "")
                      }
                      onClick={() => setAccentTint(tid)}
                    >
                      <span
                        className="p3-tint-dot"
                        style={{ background: cfg.hex }}
                        aria-hidden="true"
                      />
                      <span>{cfg.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p3-section-block">
              <div className="p3-section-label">
                Banner Presets ({BANNER_PRESETS.length})
              </div>
              <div
                className="p3-filter-row"
                role="group"
                aria-label="Filter banner presets"
              >
                {BANNER_FILTER_GROUPS.map((grp) => (
                  <button
                    key={grp}
                    type="button"
                    aria-pressed={bannerFilter === grp}
                    className={
                      "p3-pill-btn" + (bannerFilter === grp ? " is-active" : "")
                    }
                    onClick={() => setBannerFilter(grp)}
                  >
                    {grp}
                  </button>
                ))}
              </div>
              <div className="p3-banner-grid">
                {visibleBanners.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    aria-pressed={bannerPresetId === b.id}
                    title={b.name}
                    className={
                      "p3-banner-swatch" +
                      (bannerPresetId === b.id ? " is-selected" : "")
                    }
                    style={{
                      backgroundImage: b.gradient,
                      backgroundSize: "cover",
                      backgroundPosition: "center",
                    }}
                    onClick={() => setBannerPresetId(b.id)}
                  >
                    <span className="p3-banner-swatch-name">{b.name}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: INFO (Strictly 4 core fields + zero-typing Desk Status & On My Desk) */}
        {activeTab === "info" && (
          <div className="p3-tab-stack">
            <label className="p3-compact-field">
              <span className="p3-field-head">
                <span>Display Name</span>
                <small className="ve-tabular">
                  {displayName.length}/{MAX_DISPLAY_NAME_LEN}
                </small>
              </span>
              <input
                type="text"
                value={displayName}
                maxLength={MAX_DISPLAY_NAME_LEN}
                required
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your researcher name"
              />
            </label>

            <label className="p3-compact-field">
              <span className="p3-field-head">
                <span>@handle</span>
                {cooldownLocked ? (
                  <small className="p3-handle-status is-warn ve-tabular">
                    Cooldown: {profile.handleCooldownDaysRemaining}d left
                  </small>
                ) : handleCheck.status === "checking" ? (
                  <small className="p3-handle-status">Checking…</small>
                ) : handleCheck.status === "available" ? (
                  <small className="p3-handle-status is-ok">Available</small>
                ) : handleCheck.status === "taken" ||
                  handleCheck.status === "invalid" ? (
                  <small className="p3-handle-status is-err">
                    {handleCheck.reason}
                  </small>
                ) : (
                  <small>3–20 chars · 14d cooldown</small>
                )}
              </span>
              <input
                type="text"
                value={handle}
                maxLength={20}
                disabled={cooldownLocked}
                onChange={(e) =>
                  setHandle(
                    e.target.value
                      .replace(/^@+/, "")
                      .toLowerCase()
                      .replace(/[^a-z0-9_]/g, "")
                      .slice(0, 20),
                  )
                }
                placeholder="e.g. nifty_desk"
              />
            </label>

            <label className="p3-compact-field">
              <span className="p3-field-head">
                <span>1-Line Bio</span>
                <small className="ve-tabular">
                  {bio.length}/{MAX_BIO_LEN}
                </small>
              </span>
              <input
                type="text"
                value={bio}
                maxLength={MAX_BIO_LEN}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Markets, horizons, or setups you study"
              />
            </label>

            <div className="p3-section-block">
              <div className="p3-field-head">
                <span className="p3-section-label">
                  Focus Chips ({selectedInterests.length}/{MAX_FOCUS_CHIPS})
                </span>
              </div>
              {selectedInterests.length > 0 && (
                <div className="p3-pinned-chips" aria-label="Selected focus chips">
                  {selectedInterests.map((tag) => (
                    <button
                      key={`sel-${tag}`}
                      type="button"
                      className="p3-pill-btn is-active"
                      onClick={() => toggleInterest(tag)}
                    >
                      <span>{tag}</span>
                      <X size={11} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
              <div
                className="p3-focus-pool"
                role="group"
                aria-label="Choose focus areas"
              >
                {CURATED_INTERESTS.filter(
                  (tag) =>
                    !selectedInterests.some(
                      (x) => x.toLowerCase() === tag.toLowerCase(),
                    ),
                ).map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className="p3-pill-btn"
                    onClick={() => toggleInterest(tag)}
                  >
                    <span>{tag}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="p3-section-block">
              <div className="p3-field-head">
                <span className="p3-section-label">
                  Desk Status Pill (auto-clears in 7d)
                </span>
                {deskStatus && (
                  <button
                    type="button"
                    className="x1-text-button"
                    onClick={() => setDeskStatus("")}
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="p3-filter-row">
                {DESK_STATUS_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={deskStatus === preset}
                    className={
                      "p3-pill-btn" + (deskStatus === preset ? " is-active" : "")
                    }
                    onClick={() =>
                      setDeskStatus(deskStatus === preset ? "" : preset)
                    }
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={deskStatus}
                maxLength={64}
                onChange={(e) => setDeskStatus(e.target.value)}
                placeholder="Or custom status (max 64 chars)…"
                aria-label="Custom desk status"
              />
            </div>

            <div className="p3-section-block">
              <div className="p3-field-head">
                <span className="p3-section-label">
                  On My Desk ({onMyDesk.length}/3 · auto-fades in 7d)
                </span>
              </div>
              <div className="p3-filter-row">
                {deskWatchlistChoices.map((sym) => {
                  const shortSym = sym.includes(":") ? sym.split(":")[1] : sym;
                  const active = onMyDesk.some((x) => x.symbol === sym);
                  return (
                    <button
                      key={sym}
                      type="button"
                      aria-pressed={active}
                      className={"p3-pill-btn" + (active ? " is-active" : "")}
                      onClick={() => toggleOnMyDeskSymbol(sym)}
                    >
                      {shortSym}
                    </button>
                  );
                })}
              </div>
              {onMyDesk.length > 0 && (
                <div className="p3-desk-selected-list">
                  {onMyDesk.map((item) => (
                    <div key={item.symbol} className="p3-desk-selected-row">
                      <strong>
                        {item.symbol.includes(":")
                          ? item.symbol.split(":")[1]
                          : item.symbol}
                      </strong>
                      <select
                        aria-label={`Tag for ${item.symbol}`}
                        value={item.tag}
                        onChange={(e) =>
                          updateOnMyDeskTag(
                            item.symbol,
                            e.target.value as OnMyDeskTag,
                          )
                        }
                      >
                        {ON_MY_DESK_TAGS.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="x1-icon-button"
                        aria-label={`Remove ${item.symbol}`}
                        onClick={() => toggleOnMyDeskSymbol(item.symbol)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: PRIVACY */}
        {activeTab === "privacy" && (
          <div className="p3-tab-stack">
            <div className="p3-section-block">
              <div className="p3-section-label">Account Visibility</div>
              <div className="p3-seg-inline" role="group" aria-label="Account visibility">
                <button
                  type="button"
                  aria-pressed={discoverable}
                  className={"p3-pill-btn" + (discoverable ? " is-active" : "")}
                  onClick={() => setDiscoverable(true)}
                >
                  Public
                </button>
                <button
                  type="button"
                  aria-pressed={!discoverable}
                  className={"p3-pill-btn" + (!discoverable ? " is-active" : "")}
                  onClick={() => setDiscoverable(false)}
                >
                  Private
                </button>
              </div>
            </div>

            <div className="p3-section-block">
              <div className="p3-section-label">Direct Messages</div>
              <div className="p3-seg-inline" role="group" aria-label="Direct messages">
                {(
                  [
                    ["REQUESTS", "Everyone"],
                    ["GROUPS", "Followers Only"],
                    ["NONE", "Off"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    aria-pressed={messagesSetting === val}
                    className={
                      "p3-pill-btn" +
                      (messagesSetting === val ? " is-active" : "")
                    }
                    onClick={() => setMessagesSetting(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p3-section-block">
              <div className="p3-section-label">
                Portfolio Showcase (SEBI-Safe Weights Only)
              </div>
              <div
                className="p3-seg-inline"
                role="group"
                aria-label="Portfolio showcase visibility"
              >
                {(
                  [
                    ["PRIVATE", "Private (Default)"],
                    ["ALLOCATION_ONLY", "Allocation Only"],
                    ["WEIGHTS_AND_NOTES", "Weights & Notes"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    aria-pressed={portfolioShowcaseMode === val}
                    className={
                      "p3-pill-btn" +
                      (portfolioShowcaseMode === val ? " is-active" : "")
                    }
                    onClick={() => setPortfolioShowcaseMode(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="x1-caption" style={{ margin: "4px 0 0" }}>
                {SEBI_PORTFOLIO_SHOWCASE_DISCLAIMER}
              </p>
              {portfolioShowcaseMode === "WEIGHTS_AND_NOTES" &&
                (profile.portfolioSymbols?.length ?? 0) > 0 && (
                  <div className="p3-holding-notes-list">
                    {profile.portfolioSymbols.slice(0, 8).map((sym) => {
                      const entry = holdingNotes[sym] ?? {
                        role: "Core" as HoldingRole,
                        note: "",
                      };
                      const shortSym = sym.includes(":")
                        ? sym.split(":")[1]
                        : sym;
                      return (
                        <div key={sym} className="p3-holding-note-row">
                          <strong>{shortSym}</strong>
                          <select
                            aria-label={`Role for ${shortSym}`}
                            value={entry.role}
                            onChange={(e) =>
                              updateHoldingNote(sym, {
                                role: e.target.value as HoldingRole,
                              })
                            }
                          >
                            {HOLDING_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            maxLength={120}
                            value={entry.note}
                            onChange={(e) =>
                              updateHoldingNote(sym, { note: e.target.value })
                            }
                            placeholder="1-line research thesis note…"
                            aria-label={`Thesis note for ${shortSym}`}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
            </div>

            <label className="x1-checkbox">
              <input
                type="checkbox"
                checked={showSoulPrintDna}
                onChange={(e) => setShowSoulPrintDna(e.target.checked)}
              />
              <span>
                Opt in to show 30-Day Soul Print barcode &amp; Researcher DNA on
                your public profile (off by default)
              </span>
            </label>
          </div>
        )}

        {/* Sticky Dirty-State Footer Bar — appears ONLY when edits are made */}
        {isDirty && (
          <div
            className="x1-actions ve-sticky-modal-actions p3-dirty-footer"
            role="status"
            aria-live="polite"
          >
            <span className="p3-dirty-label">Unsaved changes</span>
            <div className="p3-dirty-btns">
              <button
                type="button"
                className="x1-secondary"
                disabled={busy}
                onClick={onResetDrafts}
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>Reset</span>
              </button>
              <button
                type="submit"
                className="x1-primary x1-motion-button"
                disabled={
                  busy ||
                  handleCheck.status === "taken" ||
                  handleCheck.status === "invalid"
                }
                aria-busy={busy}
              >
                <Check size={15} aria-hidden="true" />
                <span>{busy ? "Saving…" : "Save Profile"}</span>
              </button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}
