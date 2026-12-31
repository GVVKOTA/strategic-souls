"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Bell,
  ChevronRight,
  HelpCircle,
  Info,
  KeyRound,
  LogOut,
  MonitorSmartphone,
  Shield,
  UserRound,
} from "lucide-react";
import type { ActiveSessionItem } from "../../../backend/auth/session";
import type {
  PortfolioBackdropSettings,
  UiPreferences,
  UserProfileSnapshot,
} from "../../../backend/services/profile/profile";
import type {
  AccentTintId,
  AvatarMode,
  HoldingNoteEntry,
  OnMyDeskItem,
  PortfolioShowcaseMode,
} from "../../../backend/services/profile/identity-engine";
import { APP_RELEASE } from "../../../backend/services/release-meta";
import type { AuthSessionResponse } from "../auth/auth-panel";
import { triggerGoFeedback } from "../../components/workspace/go-feedback";
import { api, type Notice } from "../../components/workspace/shared";
import { getCachedSWR, setCachedSWR } from "../../lib/tab-swr-cache";
import AvatarStudio from "./avatar-studio";
import type { SettingsSection } from "./account-quick-panel";
import SettingsProfileSection from "./settings/settings-profile-section";
import {
  SettingsSecuritySection,
  SettingsSessionsSection,
  type EmailStatus,
} from "./settings/settings-security-section";
import SettingsPrivacySection from "./settings/settings-privacy-section";
import {
  SettingsAboutSection,
  SettingsHelpSection,
  SettingsNotificationsSection,
} from "./settings/settings-info-section";

type Props = {
  initialSection?: SettingsSection | null;
  initialUser?: AuthSessionResponse["user"] | null;
  notify: Notice;
  onProfileSynced: (profile: UserProfileSnapshot) => void;
  onSignOut: () => void;
  onOpenNotification?: (id: string) => void;
  onOpenPriceAlerts?: () => void;
};

type ActiveSettingsCategory =
  | "profile"
  | "notifications"
  | "security"
  | "privacy"
  | "sessions"
  | "help"
  | "about";

type SettingsNavItem = {
  id: ActiveSettingsCategory | "logout";
  label: string;
  desc: string;
  icon: typeof UserRound;
  danger?: boolean;
};

const PROFILE_SWR_KEY = "profile:self:v1";

const SEED_PORTFOLIO_BACKDROP: PortfolioBackdropSettings = {
  presetId: "pb01",
  position: "center",
  overlay: 0.72,
  blur: 4,
};

const SEED_UI_PREFERENCES: UiPreferences = {
  motion: "system",
  density: "comfortable",
  earthQuality: "auto",
  privateTickerEnabled: false,
  privateTickerMode: "HOLDINGS",
};

const SETTINGS_GROUPS: readonly {
  readonly label: string;
  readonly items: readonly SettingsNavItem[];
}[] = [
  {
    label: "Personal",
    items: [
      {
        id: "profile",
        label: "Edit Profile",
        desc: "Look, @handle, bio, desk radar & showcase privacy",
        icon: UserRound,
      },
      {
        id: "notifications",
        label: "Notifications",
        desc: "In-app room, Soul, scan & alert activity",
        icon: Bell,
      },
    ],
  },
  {
    label: "Security & Privacy",
    items: [
      {
        id: "security",
        label: "Password & Security",
        desc: "Change password, email verification & recovery",
        icon: KeyRound,
      },
      {
        id: "privacy",
        label: "Privacy",
        desc: "Visibility, messaging, blocks, data export & deletion",
        icon: Shield,
      },
      {
        id: "sessions",
        label: "Active Sessions",
        desc: "Review and sign out active devices",
        icon: MonitorSmartphone,
      },
    ],
  },
  {
    label: "Information & Support",
    items: [
      {
        id: "help",
        label: "Help & Support",
        desc: "Verified support email & workspace glossary",
        icon: HelpCircle,
      },
      {
        id: "about",
        label: "About Strategic Souls",
        desc: APP_RELEASE.versionLabel,
        icon: Info,
      },
      {
        id: "logout",
        label: "Log Out",
        desc: "Sign out on this device",
        icon: LogOut,
        danger: true,
      },
    ],
  },
];

function resolveInitialCategory(
  raw: SettingsSection | null | undefined,
): ActiveSettingsCategory | null {
  if (!raw) return null;
  if (raw === "account") return "privacy";
  if (raw === "appearance" || raw === "data") return "profile";
  return raw;
}

function buildSeedProfile(
  initialUser: AuthSessionResponse["user"] | null | undefined,
): UserProfileSnapshot | null {
  const cached = getCachedSWR<UserProfileSnapshot>(PROFILE_SWR_KEY)?.data;
  if (cached) return cached;
  if (!initialUser) return null;
  return {
    displayName: initialUser.displayName,
    email: initialUser.email,
    authProvider: initialUser.authProvider,
    handle: initialUser.handle ?? null,
    bio: initialUser.bio ?? "",
    avatarKind: "preset",
    avatarId: initialUser.avatarId ?? "a01",
    avatarMode: initialUser.avatarMode ?? "PRESET",
    avatarMonogram: initialUser.avatarMonogram ?? "",
    accentTint: initialUser.accentTint ?? "EMERALD",
    deskStatus: initialUser.deskStatus ?? "",
    deskStatusUpdatedAt: null,
    onMyDesk: initialUser.onMyDesk ?? [],
    onMyDeskUpdatedAt: null,
    portfolioShowcaseMode: initialUser.portfolioShowcaseMode ?? "PRIVATE",
    showSoulPrintDna: initialUser.showSoulPrintDna !== false,
    pinnedSoulId: null,
    handleChangedAt: null,
    handleCooldownDaysRemaining: initialUser.handleCooldownDaysRemaining ?? 0,
    foundingSoulNumber: initialUser.foundingSoulNumber ?? null,
    holdingNotes: {},
    watchlistSymbols: [],
    portfolioSymbols: [],
    bannerPresetId: initialUser.bannerPresetId ?? "b01",
    bannerPosition: "center",
    bannerOverlay: 0.65,
    stateCode: null,
    stateName: null,
    age: null,
    showAge: false,
    genderSymbol: initialUser.genderSymbol ?? "HIDDEN",
    instagramHandle: initialUser.instagramHandle ?? "",
    websiteUrl: "",
    researchInterests: (initialUser.researchInterests ?? []).slice(0, 5),
    portfolioBackdrop:
      initialUser.portfolioBackdrop ?? { ...SEED_PORTFOLIO_BACKDROP },
    defaultPostAudience: initialUser.defaultPostAudience ?? "PUBLIC",
    counts: initialUser.counts ?? {
      followers: 0,
      following: 0,
      publishedSouls: 0,
    },
    hasCommunityProfile: Boolean(initialUser.handle),
    legacyPrivateProfile: Boolean(initialUser.legacyPrivateProfile),
    preferences: initialUser.preferences ?? { ...SEED_UI_PREFERENCES },
    social: {
      discoverable: initialUser.discoverable !== false,
      messages: "REQUESTS",
      receipts: false,
      notifications: true,
    },
    unreadNotifications: initialUser.unreadNotifications ?? 0,
    notifications: [],
    blocked: [],
    updatedAt: null,
  };
}

export default function SettingsView({
  initialSection = null,
  initialUser = null,
  notify,
  onProfileSynced,
  onSignOut,
  onOpenNotification,
  onOpenPriceAlerts,
}: Props) {
  const router = useRouter();
  const seed = useMemo(() => buildSeedProfile(initialUser), [initialUser]);
  const [section, setSection] = useState<ActiveSettingsCategory | null>(() =>
    resolveInitialCategory(initialSection),
  );
  const [profile, setProfile] = useState<UserProfileSnapshot | null>(seed);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [studioOpen, setStudioOpen] = useState(false);
  // Editable Profile draft state (hydrated immediately from seed — zero skeleton flash)
  const [displayName, setDisplayName] = useState(seed?.displayName ?? "");
  const [handle, setHandle] = useState(seed?.handle ?? "");
  const [bio, setBio] = useState(seed?.bio ?? "");
  const [avatarId, setAvatarId] = useState(seed?.avatarId ?? "a01");
  const [avatarMode, setAvatarMode] = useState<AvatarMode>(
    seed?.avatarMode ?? "PRESET",
  );
  const [avatarMonogram, setAvatarMonogram] = useState(
    seed?.avatarMonogram ?? "",
  );
  const [accentTint, setAccentTint] = useState<AccentTintId>(
    seed?.accentTint ?? "EMERALD",
  );
  const [bannerPresetId, setBannerPresetId] = useState(
    seed?.bannerPresetId ?? "b01",
  );
  const [selectedInterests, setSelectedInterests] = useState<string[]>(
    seed?.researchInterests ?? [],
  );
  const [deskStatus, setDeskStatus] = useState(seed?.deskStatus ?? "");
  const [onMyDesk, setOnMyDesk] = useState<OnMyDeskItem[]>(
    seed?.onMyDesk ?? [],
  );
  const [discoverable, setDiscoverable] = useState(
    seed?.social.discoverable ?? true,
  );
  const [messagesSetting, setMessagesSetting] = useState<
    "REQUESTS" | "GROUPS" | "NONE"
  >(seed?.social.messages ?? "REQUESTS");
  const [portfolioShowcaseMode, setPortfolioShowcaseMode] =
    useState<PortfolioShowcaseMode>(seed?.portfolioShowcaseMode ?? "PRIVATE");
  const [showSoulPrintDna, setShowSoulPrintDna] = useState(
    seed?.showSoulPrintDna !== false,
  );
  const [holdingNotes, setHoldingNotes] = useState<
    Record<string, HoldingNoteEntry>
  >(seed?.holdingNotes ?? {});
  // Security & Sessions state
  const [emailStatus, setEmailStatus] = useState<EmailStatus | null>(null);
  const [sessions, setSessions] = useState<ActiveSessionItem[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);

  const applyProfileToDrafts = useCallback((p: UserProfileSnapshot) => {
    setDisplayName(p.displayName);
    setHandle(p.handle ?? "");
    setBio(p.bio);
    setAvatarId(p.avatarId);
    setAvatarMode(p.avatarMode ?? "PRESET");
    setAvatarMonogram(p.avatarMonogram ?? "");
    setAccentTint(p.accentTint ?? "EMERALD");
    setBannerPresetId(p.bannerPresetId ?? "b01");
    setSelectedInterests((p.researchInterests ?? []).slice(0, 5));
    setDeskStatus(p.deskStatus ?? "");
    setOnMyDesk(p.onMyDesk ?? []);
    setDiscoverable(p.social.discoverable);
    setMessagesSetting(p.social.messages);
    setPortfolioShowcaseMode(p.portfolioShowcaseMode ?? "PRIVATE");
    setShowSoulPrintDna(p.showSoulPrintDna !== false);
    setHoldingNotes(p.holdingNotes ?? {});
  }, []);

  const loadProfile = useCallback(
    async (signal?: AbortSignal, overwriteDrafts = true) => {
      setError("");
      try {
        const res = await api<{ profile: UserProfileSnapshot }>(
          "/api/profile",
          undefined,
          { signal },
        );
        if (signal?.aborted) return;
        setProfile(res.profile);
        setCachedSWR(PROFILE_SWR_KEY, res.profile, {
          staleAfterMs: 300_000,
          isPrivate: true,
        });
        if (overwriteDrafts) {
          applyProfileToDrafts(res.profile);
        }
        onProfileSynced(res.profile);
      } catch (err) {
        if (signal?.aborted) return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not refresh account settings.",
        );
      }
    },
    [applyProfileToDrafts, onProfileSynced],
  );

  const loadSessionsAndSecurity = useCallback(async () => {
    setSessionsLoading(true);
    try {
      const res = await api<{
        sessions: ActiveSessionItem[];
        emailStatus: EmailStatus;
      }>("/api/auth/sessions");
      setSessions(res.sessions ?? []);
      setEmailStatus(res.emailStatus ?? null);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not load active sessions.",
        true,
      );
    } finally {
      setSessionsLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) void loadProfile(controller.signal, true);
    });
    return () => controller.abort();
  }, [loadProfile]);

  useEffect(() => {
    if (section !== "sessions" && section !== "security") return;
    let alive = true;
    queueMicrotask(() => {
      if (alive) void loadSessionsAndSecurity();
    });
    return () => {
      alive = false;
    };
  }, [section, loadSessionsAndSecurity]);

  async function saveProfileFields(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<{ ok: boolean; profile: UserProfileSnapshot }>(
        "/api/profile",
        {
          action: "update-profile",
          displayName: displayName.trim().slice(0, 32),
          handle: handle.trim() || undefined,
          bio: bio.trim().slice(0, 140),
          avatarPresetId: avatarId,
          avatarMode,
          avatarMonogram,
          accentTint,
          bannerPresetId,
          researchInterests: selectedInterests.slice(0, 5),
          deskStatus: deskStatus.trim().slice(0, 64),
          onMyDesk: onMyDesk.slice(0, 3),
          portfolioShowcaseMode,
          showSoulPrintDna,
          holdingNotes,
          social: {
            discoverable,
            messages: messagesSetting,
          },
        },
      );
      setProfile(res.profile);
      setCachedSWR(PROFILE_SWR_KEY, res.profile, {
        staleAfterMs: 300_000,
        isPrivate: true,
      });
      applyProfileToDrafts(res.profile);
      onProfileSynced(res.profile);
      notify("Profile saved across your workspace.");
      triggerGoFeedback("Profile saved", `profile:${crypto.randomUUID()}`, true);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not save profile.";
      setError(msg);
      notify(msg, true);
    } finally {
      setBusy(false);
    }
  }

  async function saveSocialPreference(
    social: Partial<UserProfileSnapshot["social"]>,
    successText: string,
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<{ ok: boolean; profile: UserProfileSnapshot }>(
        "/api/profile",
        {
          action: "update-preferences",
          social,
        },
      );
      setProfile(res.profile);
      setCachedSWR(PROFILE_SWR_KEY, res.profile, {
        staleAfterMs: 300_000,
        isPrivate: true,
      });
      setDiscoverable(res.profile.social.discoverable);
      setMessagesSetting(res.profile.social.messages);
      onProfileSynced(res.profile);
      notify(successText);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not update setting.";
      setError(msg);
      notify(msg, true);
    } finally {
      setBusy(false);
    }
  }

  async function revokeSingleSession(sessionId: string) {
    if (
      busy ||
      !window.confirm("Delete this session and sign out the remote device?")
    )
      return;
    setBusy(true);
    try {
      const res = await api<{ revokedCurrent?: boolean }>(
        "/api/auth/sessions/revoke",
        { sessionId },
      );
      if (res.revokedCurrent) {
        onSignOut();
        return;
      }
      notify("Session deleted.");
      await loadSessionsAndSecurity();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not delete session.",
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function revokeAllOtherSessions() {
    if (
      busy ||
      !window.confirm("Delete all other sessions and sign out those devices?")
    )
      return;
    setBusy(true);
    try {
      const res = await api<{ revokedCount?: number }>(
        "/api/auth/sessions/revoke",
        { allOthers: true },
      );
      notify(
        res.revokedCount
          ? `Signed out ${res.revokedCount} other session${res.revokedCount === 1 ? "" : "s"}.`
          : "No other active sessions to sign out.",
      );
      await loadSessionsAndSecurity();
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : "Could not sign out other devices.",
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function markAllNotificationsRead() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api<{ ok: boolean; profile: UserProfileSnapshot }>(
        "/api/profile",
        { action: "mark-notifications-read" },
      );
      setProfile(res.profile);
      onProfileSynced(res.profile);
      notify("Notifications marked as read.");
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not update notifications.",
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function unblockHandle(targetHandle: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/x2/social", {
        action: "block",
        handle: targetHandle,
        active: false,
      });
      await loadProfile();
      notify(`Unblocked @${targetHandle}.`);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not unblock profile.",
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleEraseAccount(payload: {
    confirmation: string;
    confirmSharedGroupDeletion: boolean;
    confirmSharedConversationDeletion: boolean;
  }) {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/erase", payload);
      notify("Account and personal records erased.");
      router.replace("/");
      router.refresh();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Account erasure failed.",
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="x6-settings ss-x3-settings" aria-label="Settings">
      {error && (
        <div role="alert" className="x1-callout">
          <span>{error}</span>
          <button
            type="button"
            className="x1-text-button"
            onClick={() => void loadProfile()}
          >
            Retry
          </button>
        </div>
      )}
      <div className="x6-settings-layout">
        <nav
          className={"x6-settings-rail" + (section ? "" : " is-mobile-open")}
          aria-label="Settings categories"
        >
          <div className="ss-x3-settings-groups">
            {SETTINGS_GROUPS.map((group) => (
              <div key={group.label} className="ss-x3-settings-group-block">
                <h3 className="ss-x3-settings-group-label">{group.label}</h3>
                <div className="ss-x3-settings-group">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = item.id !== "logout" && section === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={active ? "page" : undefined}
                        className={
                          "ss-x3-settings-row" +
                          (active ? " is-active" : "") +
                          (item.danger ? " is-danger" : "")
                        }
                        onClick={() => {
                          if (item.id === "logout") {
                            onSignOut();
                            return;
                          }
                          setSection(item.id);
                          requestAnimationFrame(() =>
                            document
                              .getElementById("x11-settings-category")
                              ?.focus({ preventScroll: true }),
                          );
                        }}
                      >
                        <span className="ss-v3-settings-row-left">
                          <span className="ss-v3-settings-row-icon">
                            <Icon size={17} />
                          </span>
                          <span className="ss-v3-settings-row-meta">
                            <strong>{item.label}</strong>
                            <small>{item.desc}</small>
                          </span>
                        </span>
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          {item.id === "notifications" &&
                            (profile?.unreadNotifications ?? 0) > 0 && (
                              <span className="x6-unread-pill">
                                {profile!.unreadNotifications}
                              </span>
                            )}
                          <ChevronRight size={15} aria-hidden="true" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </nav>
        {section && (
          <div className="x6-settings-content">
            <button
              type="button"
              id="x11-settings-category"
              className="x6-settings-mobile-switch x1-secondary"
              onClick={() => {
                setSection(null);
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLElement>(".x6-settings-rail button")
                    ?.focus({ preventScroll: true }),
                );
              }}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              <span>All settings</span>
            </button>
            {profile ? (
              <>
                {section === "profile" && (
                  <SettingsProfileSection
                    profile={profile}
                    busy={busy}
                    displayName={displayName}
                    setDisplayName={setDisplayName}
                    handle={handle}
                    setHandle={setHandle}
                    bio={bio}
                    setBio={setBio}
                    avatarId={avatarId}
                    setAvatarId={setAvatarId}
                    avatarMode={avatarMode}
                    setAvatarMode={setAvatarMode}
                    avatarMonogram={avatarMonogram}
                    setAvatarMonogram={setAvatarMonogram}
                    accentTint={accentTint}
                    setAccentTint={setAccentTint}
                    bannerPresetId={bannerPresetId}
                    setBannerPresetId={setBannerPresetId}
                    selectedInterests={selectedInterests}
                    setSelectedInterests={setSelectedInterests}
                    deskStatus={deskStatus}
                    setDeskStatus={setDeskStatus}
                    onMyDesk={onMyDesk}
                    setOnMyDesk={setOnMyDesk}
                    discoverable={discoverable}
                    setDiscoverable={setDiscoverable}
                    messagesSetting={messagesSetting}
                    setMessagesSetting={setMessagesSetting}
                    portfolioShowcaseMode={portfolioShowcaseMode}
                    setPortfolioShowcaseMode={setPortfolioShowcaseMode}
                    showSoulPrintDna={showSoulPrintDna}
                    setShowSoulPrintDna={setShowSoulPrintDna}
                    holdingNotes={holdingNotes}
                    setHoldingNotes={setHoldingNotes}
                    onResetDrafts={() => applyProfileToDrafts(profile)}
                    onOpenAvatarStudio={() => setStudioOpen(true)}
                    onSaveProfile={saveProfileFields}
                    notify={notify}
                  />
                )}
                {section === "notifications" && (
                  <SettingsNotificationsSection
                    profile={profile}
                    busy={busy}
                    onSaveSocial={saveSocialPreference}
                    onMarkAllRead={markAllNotificationsRead}
                    onOpenNotification={onOpenNotification}
                    onOpenPriceAlerts={onOpenPriceAlerts}
                  />
                )}
                {section === "security" && (
                  <SettingsSecuritySection
                    profile={profile}
                    emailStatus={emailStatus}
                    busy={busy}
                    setBusy={setBusy}
                    onReloadAll={async () => {
                      await Promise.all([
                        loadProfile(),
                        loadSessionsAndSecurity(),
                      ]);
                    }}
                    notify={notify}
                  />
                )}
                {section === "privacy" && (
                  <SettingsPrivacySection
                    profile={profile}
                    busy={busy}
                    onSaveSocial={saveSocialPreference}
                    onUnblock={unblockHandle}
                    onEraseAccount={handleEraseAccount}
                  />
                )}
                {section === "sessions" && (
                  <SettingsSessionsSection
                    sessions={sessions}
                    sessionsLoading={sessionsLoading}
                    busy={busy}
                    onRevokeSingle={revokeSingleSession}
                    onRevokeAllOthers={revokeAllOtherSessions}
                    onSignOut={onSignOut}
                  />
                )}
                {section === "help" && <SettingsHelpSection notify={notify} />}
                {section === "about" && <SettingsAboutSection />}
              </>
            ) : null}
          </div>
        )}
      </div>
      {profile && (
        <AvatarStudio
          open={studioOpen}
          currentAvatarId={avatarId}
          displayName={profile.displayName}
          handle={profile.handle}
          onClose={() => setStudioOpen(false)}
          onSaved={(updated) => {
            setProfile(updated);
            setAvatarId(updated.avatarId);
            setAvatarMode("PRESET");
            onProfileSynced(updated);
            notify("Profile picture updated across Strategic Souls.");
          }}
        />
      )}
    </section>
  );
}
