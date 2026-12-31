"use client";
import "./social.css";
import "./profile.css";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowUpRight,
  BarChart2,
  Bookmark,
  Eye,
  Flag,
  Heart,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  Send,
  Share2,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from "lucide-react";
import type {
  PostInsightsSnapshot,
  PublicResearcherSearchItem,
  PublishedSoulCard,
} from "../../../backend/services/community/research-network";
import type { UserProfileSnapshot } from "../../../backend/services/profile/profile";
import {
  Empty,
  Modal,
  WorkspaceSkeleton,
  api,
  copyTextSafe,
  moment,
  type Notice,
  type ScanRun,
} from "../../components/workspace/shared";
import {
  IconChats,
  IconRooms,
  IconSoulFeed,
} from "../../components/workspace/ss-icons";
import AvatarBadge from "../account/avatar-badge";
import type { SettingsSection } from "../account/account-quick-panel";
import PublicProfileSheet from "./public-profile-sheet";
import type { SocialView } from "./social-workspace";
const CommunityGroupsWorkspace = lazy(() => import("./dashboard"));
const SocialWorkspace = lazy(() =>
  import("./social-workspace").then((m) => ({ default: m.SocialWorkspace })),
);
type PrimaryCommunityTab = "web" | "chats" | "groups";
const COMM_TAB_ORDER: PrimaryCommunityTab[] = ["chats", "web", "groups"];
function formatFeedTimeframe(tf: string): string {
  const lower = tf.toLowerCase();
  if (lower === "30m") return "30m";
  if (lower === "1h") return "1H";
  if (lower === "3h") return "3H";
  if (lower === "6h") return "6H";
  if (lower === "1d" || lower === "24h") return "1D";
  if (lower === "1wk") return "Weekly";
  if (lower === "1mo") return "Monthly";
  return tf;
}
function deriveStrategyTag(
  formula: string,
): "Momentum" | "Mean Reversion" | "Volume" | "Pattern" {
  const f = formula.toLowerCase();
  if (/drawpattern/i.test(f)) return "Pattern";
  if (/volume\s*>=?|sma\(\s*volume/i.test(f)) return "Volume";
  if (/rsi\([^)]*\)\s*<=?\s*[1234]\d|bblower/i.test(f)) return "Mean Reversion";
  return "Momentum";
}
/**
 * Observes card visibility (>=50% visible for >=1.2s) and records at most
 * one real post view per card per page session. Never fires for the post's author.
 */
function PostViewObserver({
  postId,
  isMine,
  recordedSet,
  onViewRecorded,
}: {
  postId: string;
  isMine: boolean;
  recordedSet: React.MutableRefObject<Set<string>>;
  onViewRecorded: (postId: string, viewCount: number) => void;
}) {
  const markerRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (isMine || recordedSet.current.has(postId)) return;
    const node = markerRef.current?.parentElement;
    if (!node || typeof IntersectionObserver === "undefined") return;
    let dwellTimer: number | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          if (dwellTimer === null && !recordedSet.current.has(postId)) {
            dwellTimer = window.setTimeout(async () => {
              if (recordedSet.current.has(postId)) return;
              recordedSet.current.add(postId);
              try {
                const res = await api<{ viewCount?: number }>(
                  "/api/community/network",
                  { action: "record-view", postId },
                );
                if (typeof res.viewCount === "number") {
                  onViewRecorded(postId, res.viewCount);
                }
              } catch {
                /* Best-effort telemetry never disrupts reading */
              }
            }, 1200);
          }
        } else if (dwellTimer !== null) {
          window.clearTimeout(dwellTimer);
          dwellTimer = null;
        }
      },
      { threshold: [0.5] },
    );
    observer.observe(node);
    return () => {
      if (dwellTimer !== null) window.clearTimeout(dwellTimer);
      observer.disconnect();
    };
  }, [postId, isMine, recordedSet, onViewRecorded]);
  return (
    <span ref={markerRef} aria-hidden="true" style={{ display: "none" }} />
  );
}
type SoulComment = {
  id: string;
  postId: string;
  authorHandle: string;
  authorAvatar: string;
  authorAvatarMode?: "PRESET" | "MONOGRAM";
  authorAvatarMonogram?: string;
  authorAccentTint?: "EMERALD" | "SILVER" | "AMBER" | "ICE";
  text: string;
  createdAt: string;
  isMine: boolean;
};
type Props = {
  authenticated: boolean;
  onRequireAuth?: () => void;
  notify: Notice;
  sharedFormula: string;
  searchQuery: string;
  currentUser?: {
    displayName?: string;
    avatarId?: string;
    avatarMode?: "PRESET" | "MONOGRAM";
    avatarMonogram?: string;
    accentTint?: "EMERALD" | "SILVER" | "AMBER" | "ICE";
    handle?: string | null;
    bio?: string;
    discoverable?: boolean;
    legacyPrivateProfile?: boolean;
    genderSymbol?: "MALE" | "FEMALE" | "HIDDEN";
    instagramHandle?: string;
    bannerPresetId?: string;
    counts?: { followers: number; following: number; publishedSouls: number };
  } | null;
  profileRevision?: number;
  initialTab?: PrimaryCommunityTab;
  initialProfileHandle?: string | null;
  initialThread?: string;
  initialRoom?: string;
  initialPost?: string;
  initialAnchor?: string;
  onOpenNotification?: (id: string) => void;
  savedOnlyRequested?: boolean;
  onSavedOnlyChange?: (saved: boolean) => void;
  tabNonce?: number;
  onOpenSettings: (section: SettingsSection) => void;
  onOpenAsset: (symbol: string) => void;
  onCopyToStrategy: (formula: string) => void;
  onClearSearch?: () => void;
  onMobileChatActive?: (active: boolean) => void;
  onSelectTab?: (tab: PrimaryCommunityTab) => void;
  savedScans?: readonly ScanRun[];
};
export default function ResearchNetworkShell({
  authenticated,
  onRequireAuth,
  notify,
  sharedFormula,
  searchQuery,
  currentUser,
  profileRevision = 0,
  initialTab = "web",
  initialProfileHandle = null,
  initialThread = "",
  initialRoom = "",
  initialPost = "",
  initialAnchor = "",
  onOpenNotification,
  savedOnlyRequested = false,
  onSavedOnlyChange,
  tabNonce = 0,
  onOpenSettings,
  onOpenAsset,
  onCopyToStrategy,
  onClearSearch,
  onMobileChatActive,
  onSelectTab,
  savedScans = [],
}: Props) {
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [publishScanId, setPublishScanId] = useState("");
  const [publishTitle, setPublishTitle] = useState("");
  const [publishThesis, setPublishThesis] = useState("");
  const [publishAudience, setPublishAudience] = useState<
    "PUBLIC" | "FOLLOWERS"
  >("PUBLIC");
  const [publishGateKind, setPublishGateKind] = useState<
    "NONE" | "CLOSE_BELOW_EMA50" | "CLOSE_BELOW_PRICE"
  >("NONE");
  const [publishGateSymbol, setPublishGateSymbol] = useState("");
  const [publishGatePrice, setPublishGatePrice] = useState("");
  const [publishingSetup, setPublishingSetup] = useState(false);
  const [confirmDeletePostId, setConfirmDeletePostId] = useState<string | null>(
    null,
  );
  const [tab, setTab] = useState<PrimaryCommunityTab>(initialTab);
  const [tabTransitioning, setTabTransitioning] = useState(false);
  const tabTransitionTimer = useRef<number | null>(null);
  const [niftySetups, setNiftySetups] = useState<
    {
      id: string;
      label: string;
      formula: string;
      matched: number;
      eligible: number;
    }[]
  >([]);
  const [niftyUniverseCount, setNiftyUniverseCount] = useState<number>(0);
  const [niftySetupsLoading, setNiftySetupsLoading] = useState(true);
  const [niftySetupsError, setNiftySetupsError] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<{
    kind: "soul" | "comment";
    id: string;
    label: string;
  } | null>(null);
  const [reportCategory, setReportCategory] = useState<string>(
    "Misleading claim or investment advice",
  );
  const [reportDetails, setReportDetails] = useState<string>("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    void api<{
      featured?: {
        universeCount?: number;
        items?: {
          id: string;
          label: string;
          formula: string;
          matched: number;
          eligible: number;
        }[];
      };
    }>("/api/strategy/scan?featured=1", undefined, { signal: ctrl.signal })
      .then((res) => {
        if (!ctrl.signal.aborted && Array.isArray(res.featured?.items)) {
          const valid = res.featured.items.filter((item) => item.eligible > 0);
          setNiftySetups(valid);
          setNiftyUniverseCount(
            res.featured.universeCount ?? valid[0]?.eligible ?? 0,
          );
          setNiftySetupsError(null);
        }
      })
      .catch((err) => {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
        setNiftySetupsError("Daily EOD scan highlights are temporarily unavailable.");
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setNiftySetupsLoading(false);
      });
    return () => {
      ctrl.abort();
      if (tabTransitionTimer.current)
        window.clearTimeout(tabTransitionTimer.current);
    };
  }, []);
  const submitReport = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!reportTarget) return;
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    const details = reportDetails.trim();
    const reason = details
      ? `${reportCategory}: ${details}`.slice(0, 300)
      : reportCategory;
    setReportSubmitting(true);
    try {
      if (reportTarget.kind === "soul") {
        await api("/api/community/network", {
          action: "report-soul",
          postId: reportTarget.id,
          reason,
        });
      } else {
        await api("/api/community/network", {
          action: "report-comment",
          commentId: reportTarget.id,
          reason,
        });
      }
      notify("Report submitted for moderation review.");
      setReportTarget(null);
      setReportDetails("");
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not submit report.",
        true,
      );
    } finally {
      setReportSubmitting(false);
    }
  };
  const [chatUnreadCount, setChatUnreadCount] = useState(0);
  const [chatView, setChatView] = useState<SocialView>("Messages");
  const [pendingThreadId, setPendingThreadId] = useState("");
  const [modeFilter, setModeFilter] = useState<"ALL" | "CLASSIC" | "ADVANCED">(
    "ALL",
  );
  const [tfFilter, setTfFilter] = useState("ALL");
  const [sort, setSort] = useState<"newest" | "following">("newest");
  const [savedOnly, setSavedOnly] = useState(savedOnlyRequested);
  const [posts, setPosts] = useState<PublishedSoulCard[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshingFeed, setRefreshingFeed] = useState(false);
  const [pullOffset, setPullOffset] = useState(0);
  const [feedError, setFeedError] = useState("");
  const lastFeedFetchAtRef = useRef(0);
  const pullStartRef = useRef<{ x: number; y: number } | null>(null);
  const [myProfile, setMyProfile] = useState<UserProfileSnapshot | null>(null);
  // Author-only Post Insights modal
  const [insightsPost, setInsightsPost] = useState<PublishedSoulCard | null>(
    null,
  );
  const [insightsData, setInsightsData] = useState<PostInsightsSnapshot | null>(
    null,
  );
  const [insightsLoading, setInsightsLoading] = useState(false);
  const recordedViewsRef = useRef<Set<string>>(new Set());
  const tabRefs = useRef<Record<PrimaryCommunityTab, HTMLButtonElement | null>>(
    {
      web: null,
      chats: null,
      groups: null,
    },
  );
  const selectCommunityTab = useCallback(
    (nextTab: PrimaryCommunityTab) => {
      if (nextTab !== tab) {
        setTabTransitioning(true);
        if (tabTransitionTimer.current)
          window.clearTimeout(tabTransitionTimer.current);
        tabTransitionTimer.current = window.setTimeout(
          () => setTabTransitioning(false),
          160,
        );
      }
      setTab(nextTab);
      onSelectTab?.(nextTab);
      try {
        localStorage.setItem("ss-community-tab", nextTab);
      } catch {
        /* URL still records the choice. */
      }
      const url = new URL(window.location.href);
      url.searchParams.set("view", "community");
      url.searchParams.set(
        "tab",
        nextTab === "web" ? "souls" : nextTab === "groups" ? "rooms" : "chats",
      );
      if (nextTab !== "web") url.searchParams.delete("saved");
      window.history.replaceState(window.history.state, "", url);
      window.scrollTo({ top: 0, behavior: "instant" });
    },
    [onSelectTab, tab],
  );
  // Compact researcher search results
  const [researchers, setResearchers] = useState<PublicResearcherSearchItem[]>(
    [],
  );
  const [searchingResearchers, setSearchingResearchers] = useState(false);
  const [lastSearchedQuery, setLastSearchedQuery] = useState("");
  const feedSeqRef = useRef(0);
  const feedAbortRef = useRef<AbortController | null>(null);
  const searchSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const commentsSeqRef = useRef(0);
  const commentsAbortRef = useRef<AbortController | null>(null);
  // ONE canonical public researcher profile surface
  const [activeProfileHandle, setActiveProfileHandle] = useState<string | null>(
    initialProfileHandle
      ? initialProfileHandle.trim().replace(/^@+/, "").toLowerCase()
      : null,
  );
  const pushedProfileHistoryRef = useRef(false);
  // Comments modal
  const [discussPost, setDiscussPost] = useState<PublishedSoulCard | null>(
    null,
  );
  const [comments, setComments] = useState<SoulComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [actionBusy, setActionBusy] = useState("");
  const [noticePost, setNoticePost] = useState<PublishedSoulCard | null>(null);
  const [noticePostError, setNoticePostError] = useState("");
  useEffect(() => {
    queueMicrotask(() => setTab(initialTab));
  }, [initialTab]);
  const clearPendingThread = useCallback(() => setPendingThreadId(""), []);
  const openComments = useCallback(
    async (post: PublishedSoulCard) => {
      commentsAbortRef.current?.abort();
      const controller = new AbortController();
      commentsAbortRef.current = controller;
      const seq = ++commentsSeqRef.current;
      setDiscussPost(post);
      setCommentText("");
      setComments([]);
      setCommentsLoading(true);
      try {
        const res = await api<{ comments: SoulComment[] }>(
          `/api/community/network?view=comments&postId=${encodeURIComponent(post.id)}`,
          undefined,
          { signal: controller.signal },
        );
        if (controller.signal.aborted || seq !== commentsSeqRef.current) return;
        setComments(res.comments ?? []);
      } catch (err) {
        if (controller.signal.aborted || seq !== commentsSeqRef.current) return;
        notify(
          err instanceof Error ? err.message : "Could not load discussion.",
          true,
        );
      } finally {
        if (!controller.signal.aborted && seq === commentsSeqRef.current) {
          setCommentsLoading(false);
        }
      }
    },
    [notify],
  );
  useEffect(() => {
    if (!initialPost) return;
    const controller = new AbortController();
    void api<{ post: PublishedSoulCard }>(
      "/api/community/network?view=post&postId=" +
        encodeURIComponent(initialPost),
      undefined,
      { signal: controller.signal },
    )
      .then(({ post }) => {
        if (!controller.signal.aborted) {
          setNoticePost(post);
          setNoticePostError("");
          if (initialAnchor) void openComments(post);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setNoticePostError("This Soul is unavailable.");
      });
    return () => controller.abort();
  }, [initialPost, initialAnchor, authenticated, openComments]);
  useEffect(() => {
    if (initialPost && noticePost?.id === initialPost && !initialAnchor)
      document
        .getElementById("ss-linked-soul")
        ?.scrollIntoView({ block: "center" });
  }, [initialPost, initialAnchor, noticePost]);
  useEffect(() => {
    if (!initialAnchor || !discussPost || commentsLoading) return;
    document
      .getElementById("ss-comment-" + initialAnchor)
      ?.scrollIntoView({ block: "nearest" });
  }, [initialAnchor, discussPost, commentsLoading]);
  useEffect(() => {
    if (tabNonce <= 0) return;
    queueMicrotask(() => {
      selectCommunityTab(initialTab);
      setSavedOnly(savedOnlyRequested);
    });
  }, [initialTab, savedOnlyRequested, tabNonce, selectCommunityTab]);
  // Real unread chat count badge sync (fetched on mount when signed in + updated live from SocialWorkspace)
  useEffect(() => {
    if (!authenticated) {
      queueMicrotask(() => setChatUnreadCount(0));
      return;
    }
    let alive = true;
    const onUnread = (e: Event) => {
      const n = Number((e as CustomEvent<number>).detail ?? 0);
      if (alive && Number.isFinite(n)) setChatUnreadCount(Math.max(0, n));
    };
    window.addEventListener("ss-chat-unread-synced", onUnread);
    api<{ inbox?: { unread?: number }[] }>("/api/x2/social?view=home")
      .then((res) => {
        if (!alive) return;
        const total = (res.inbox ?? []).reduce(
          (sum, t) => sum + Math.max(0, Number(t.unread || 0)),
          0,
        );
        setChatUnreadCount(total);
      })
      .catch(() => {
        /* Leave badge at 0 until chats sync */
      });
    return () => {
      alive = false;
      window.removeEventListener("ss-chat-unread-synced", onUnread);
    };
  }, [authenticated]);
  const loadMyProfile = useCallback(async () => {
    if (!authenticated) {
      setMyProfile(null);
      return;
    }
    try {
      const res = await api<{ profile: UserProfileSnapshot }>("/api/profile");
      setMyProfile(res.profile);
    } catch {
      /* Session meta fallback stays active */
    }
  }, [authenticated]);
  useEffect(() => {
    let alive = true;
    queueMicrotask(() => {
      if (alive) void loadMyProfile();
    });
    return () => {
      alive = false;
    };
  }, [loadMyProfile, profileRevision]);
  const loadWebFeed = useCallback(
    async (opts?: {
      silent?: boolean;
      cursor?: string | null;
      append?: boolean;
    }) => {
      const append = Boolean(opts?.append && opts?.cursor);
      const silent = Boolean(opts?.silent);
      if (!append) feedAbortRef.current?.abort();
      const controller = new AbortController();
      if (!append) feedAbortRef.current = controller;
      const seq = append ? feedSeqRef.current : ++feedSeqRef.current;
      if (!silent && !append) setFeedError("");
      if (append) setLoadingMore(true);
      else if (silent) setRefreshingFeed(true);
      else setLoadingFeed(true);
      try {
        const qs = new URLSearchParams({
          view: "web",
          mode: modeFilter,
          timeframe: tfFilter,
          sort,
          limit: "25",
        });
        if (savedOnly) qs.set("saved", "1");
        if (searchQuery.trim()) qs.set("q", searchQuery.trim());
        if (append && opts?.cursor) qs.set("cursor", opts.cursor);
        const res = await api<{
          posts: PublishedSoulCard[];
          nextCursor?: string | null;
          hasMore?: boolean;
        }>(`/api/community/network?${qs}`, undefined, {
          signal: controller.signal,
        });
        if (controller.signal.aborted || seq !== feedSeqRef.current) return;
        const incoming = res.posts ?? [];
        setPosts((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((p) => p.id));
          return [...prev, ...incoming.filter((p) => !seen.has(p.id))];
        });
        setNextCursor(res.nextCursor ?? null);
        setHasMore(Boolean(res.hasMore && res.nextCursor));
        setFeedError("");
        lastFeedFetchAtRef.current = Date.now();
      } catch (err) {
        if (controller.signal.aborted || seq !== feedSeqRef.current) return;
        if (!silent) {
          setFeedError(
            err instanceof Error ? err.message : "Please try again.",
          );
        }
      } finally {
        if (!controller.signal.aborted && seq === feedSeqRef.current) {
          setLoadingFeed(false);
          setLoadingMore(false);
          setRefreshingFeed(false);
        }
      }
    },
    [modeFilter, tfFilter, sort, savedOnly, searchQuery],
  );
  useEffect(() => {
    if (tab !== "web") return;
    let alive = true;
    queueMicrotask(() => {
      if (alive) void loadWebFeed();
    });
    return () => {
      alive = false;
      feedAbortRef.current?.abort();
    };
  }, [tab, loadWebFeed]);
  // Active-tab Soul Feed freshness: periodic refresh (~45s with jitter) + focus/visibility sync (15s floor)
  useEffect(() => {
    if (tab !== "web") return;
    let alive = true;
    let timer: number | null = null;
    const scheduleNext = () => {
      const jitterMs = Math.floor(Math.random() * 10_000) - 5_000;
      timer = window.setTimeout(() => {
        if (!alive) return;
        if (document.visibilityState === "visible") {
          void loadWebFeed({ silent: true });
        }
        scheduleNext();
      }, 45_000 + jitterMs);
    };
    const maybeRefreshOnFocus = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastFeedFetchAtRef.current < 15_000) return;
      void loadWebFeed({ silent: true });
    };
    scheduleNext();
    document.addEventListener("visibilitychange", maybeRefreshOnFocus);
    window.addEventListener("focus", maybeRefreshOnFocus);
    return () => {
      alive = false;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", maybeRefreshOnFocus);
      window.removeEventListener("focus", maybeRefreshOnFocus);
    };
  }, [tab, loadWebFeed]);
  // Real debounced public researcher search — never flashes stale results or false empty states during debounce
  const trimmedSearch = searchQuery.trim().replace(/^@+/, "");
  useEffect(() => {
    searchAbortRef.current?.abort();
    if (trimmedSearch.length < 1) {
      queueMicrotask(() => {
        setResearchers([]);
        setLastSearchedQuery("");
        setSearchingResearchers(false);
      });
      return;
    }
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const seq = ++searchSeqRef.current;
    const targetQ = trimmedSearch;
    const timer = window.setTimeout(async () => {
      if (controller.signal.aborted || seq !== searchSeqRef.current) return;
      setSearchingResearchers(true);
      try {
        const res = await api<{ researchers: PublicResearcherSearchItem[] }>(
          `/api/community/network?view=search&q=${encodeURIComponent(targetQ)}`,
          undefined,
          { signal: controller.signal },
        );
        if (controller.signal.aborted || seq !== searchSeqRef.current) return;
        setResearchers(res.researchers ?? []);
        setLastSearchedQuery(targetQ);
      } catch {
        if (controller.signal.aborted || seq !== searchSeqRef.current) return;
        setResearchers([]);
        setLastSearchedQuery(targetQ);
      } finally {
        if (!controller.signal.aborted && seq === searchSeqRef.current) {
          setSearchingResearchers(false);
        }
      }
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedSearch]);
  const isSearchingResearchers =
    trimmedSearch.length >= 1 &&
    (searchingResearchers || lastSearchedQuery !== trimmedSearch);
  const visibleResearchers =
    trimmedSearch.length >= 1 && lastSearchedQuery === trimmedSearch
      ? researchers
      : [];
  // Deep-link synchronization & browser Back button support for canonical PublicProfileSheet
  const openResearcherProfile = useCallback((rawHandle: string) => {
    const clean = rawHandle.trim().replace(/^@+/, "").toLowerCase();
    if (!clean) return;
    setActiveProfileHandle(clean);
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("view", "community");
        url.searchParams.set("profile", clean);
        url.searchParams.delete("handle");
        window.history.pushState(
          { x54Profile: clean },
          "",
          url.pathname + url.search,
        );
        pushedProfileHistoryRef.current = true;
      } catch {
        /* Ignore history restrictions */
      }
    }
  }, []);
  const closeResearcherProfile = useCallback(() => {
    setActiveProfileHandle(null);
    pushedProfileHistoryRef.current = false;
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete("profile");
        url.searchParams.delete("handle");
        window.history.replaceState(null, "", url.pathname + url.search);
      } catch {
        /* Ignore */
      }
    }
  }, []);
  useEffect(() => {
    if (!initialProfileHandle) return;
    const clean = initialProfileHandle.trim().replace(/^@+/, "").toLowerCase();
    if (clean) {
      queueMicrotask(() => setActiveProfileHandle(clean));
    }
  }, [initialProfileHandle, tabNonce]);
  useEffect(() => {
    const onPop = () => {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = params.get("profile") || params.get("handle");
      pushedProfileHistoryRef.current = false;
      setActiveProfileHandle(
        fromUrl ? fromUrl.trim().replace(/^@+/, "").toLowerCase() : null,
      );
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  async function handleMessageFromProfile(targetHandle: string) {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    try {
      const res = await api<{ threadId?: string }>("/api/x2/social", {
        action: "start-thread",
        handle: targetHandle,
      });
      if (res.threadId) {
        setActiveProfileHandle(null);
        pushedProfileHistoryRef.current = false;
        try {
          const url = new URL(window.location.href);
          url.searchParams.delete("profile");
          url.searchParams.delete("handle");
          window.history.replaceState(null, "", url.pathname + url.search);
        } catch {
          /* Ignore */
        }
        selectCommunityTab("chats");
        setChatView("Messages");
        setPendingThreadId(res.threadId);
      }
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : `Could not message @${targetHandle}.`,
        true,
      );
    }
  }
  async function quickFollowFromSearch(person: PublicResearcherSearchItem) {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    const wantFollow = person.followState === "NONE";
    setActionBusy("follow:" + person.handle);
    try {
      const res = await api<{
        state: "NONE" | "PENDING" | "ACTIVE";
        counts?: { followers: number };
      }>("/api/community/network", {
        action: "follow",
        handle: person.handle,
        active: wantFollow,
      });
      setResearchers((prev) =>
        prev.map((r) =>
          r.handle === person.handle
            ? {
                ...r,
                followState: res.state,
                followers: res.counts?.followers ?? r.followers,
              }
            : r,
        ),
      );
      void loadMyProfile();
      notify(
        res.state === "ACTIVE"
          ? `Following @${person.handle}.`
          : res.state === "PENDING"
            ? `Follow request sent to @${person.handle}.`
            : `Unfollowed @${person.handle}.`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Follow failed.", true);
    } finally {
      setActionBusy("");
    }
  }
  async function toggleSaveSoul(post: PublishedSoulCard) {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    const prevSaved = post.savedByMe;
    const prevCount = post.saveCount;
    const next = !prevSaved;
    setActionBusy("save:" + post.id);
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? {
              ...p,
              savedByMe: next,
              saveCount: Math.max(0, prevCount + (next ? 1 : -1)),
            }
          : p,
      ),
    );
    try {
      await api("/api/community/network", {
        action: "save-soul",
        postId: post.id,
        active: next,
      });
      notify(next ? "Saved to your bookmarks." : "Removed from Saved.");
    } catch (err) {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id
            ? { ...p, savedByMe: prevSaved, saveCount: prevCount }
            : p,
        ),
      );
      notify(err instanceof Error ? err.message : "Could not save Soul.", true);
    } finally {
      setActionBusy("");
    }
  }
  async function toggleLikeSoul(post: PublishedSoulCard) {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    const prevLiked = post.likedByMe;
    const prevCount = post.likeCount;
    const next = !prevLiked;
    setActionBusy("like:" + post.id);
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? {
              ...p,
              likedByMe: next,
              likeCount: Math.max(0, prevCount + (next ? 1 : -1)),
            }
          : p,
      ),
    );
    try {
      const res = await api<{ liked: boolean; likeCount: number }>(
        "/api/community/network",
        {
          action: "like-post",
          postId: post.id,
          active: next,
        },
      );
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id
            ? { ...p, likedByMe: res.liked, likeCount: res.likeCount }
            : p,
        ),
      );
    } catch (err) {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id
            ? { ...p, likedByMe: prevLiked, likeCount: prevCount }
            : p,
        ),
      );
      notify(
        err instanceof Error ? err.message : "Could not update like.",
        true,
      );
    } finally {
      setActionBusy("");
    }
  }
  async function shareSoul(post: PublishedSoulCard) {
    const shareUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}/?view=community&tab=souls&post=${encodeURIComponent(post.id)}`
        : "";
    let channel: "NATIVE" | "COPY" = "COPY";
    let completed = false;
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function"
    ) {
      try {
        await navigator.share({
          title: `${post.title} — Strategic Souls`,
          text: `${post.title} by @${post.authorHandle}`,
          url: shareUrl,
        });
        channel = "NATIVE";
        completed = true;
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
      }
    }
    if (!completed) {
      const copied = await copyTextSafe(shareUrl);
      if (!copied) {
        notify("Unable to copy share link on this browser.", true);
        return;
      }
      channel = "COPY";
      completed = true;
    }
    if (!completed) return;
    const prevShareCount = post.shareCount;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id ? { ...p, shareCount: prevShareCount + 1 } : p,
      ),
    );
    notify(channel === "NATIVE" ? "Soul shared." : "Share link copied.");
    try {
      const res = await api<{ shareCount?: number }>("/api/community/network", {
        action: "record-share",
        postId: post.id,
        channel,
      });
      if (typeof res.shareCount === "number") {
        setPosts((prev) =>
          prev.map((p) =>
            p.id === post.id ? { ...p, shareCount: res.shareCount! } : p,
          ),
        );
      }
    } catch {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id ? { ...p, shareCount: prevShareCount } : p,
        ),
      );
    }
  }
  async function openPostInsights(post: PublishedSoulCard) {
    if (!post.isMine) return;
    setInsightsPost(post);
    setInsightsData(null);
    setInsightsLoading(true);
    try {
      const res = await api<{ insights: PostInsightsSnapshot }>(
        `/api/community/network?view=insights&postId=${encodeURIComponent(post.id)}`,
      );
      setInsightsData(res.insights);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not load Post Insights.",
        true,
      );
      setInsightsPost(null);
    } finally {
      setInsightsLoading(false);
    }
  }
  const handleViewRecorded = useCallback(
    (postId: string, viewCount: number) => {
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, viewCount } : p)),
      );
    },
    [],
  );
  async function togglePinSoul(post: PublishedSoulCard) {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    setActionBusy("pin:" + post.id);
    try {
      const next = !post.pinned;
      await api("/api/community/network", {
        action: "pin-soul",
        postId: post.id,
        pinned: next,
      });
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, pinned: next } : p)),
      );
      notify(next ? "Pinned Soul to your profile." : "Unpinned Soul.");
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not update pin.",
        true,
      );
    } finally {
      setActionBusy("");
    }
  }
  async function deletePublishedSoul(post: PublishedSoulCard) {
    setActionBusy("del:" + post.id);
    try {
      await api("/api/community/network", {
        action: "delete-soul",
        postId: post.id,
      });
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
      setConfirmDeletePostId(null);
      void loadMyProfile();
      notify(
        "Published Soul deleted. Your saved scan remains in Scan History.",
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not delete Soul.",
        true,
      );
    } finally {
      setActionBusy("");
    }
  }
  const publishableScans = savedScans.filter(
    (s) => (s.payload.results?.matches ?? 0) > 0,
  );
  function openPublishSetupModal() {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    const first = publishableScans[0];
    setPublishScanId(first?.id ?? "");
    setPublishTitle(first?.name ?? "");
    setPublishThesis("");
    setPublishAudience("PUBLIC");
    setPublishGateKind("NONE");
    const firstMatchSym =
      first?.payload.results?.results?.find((r) => r.status === "PASS")
        ?.instrumentId ?? "";
    setPublishGateSymbol(firstMatchSym);
    setPublishGatePrice("");
    setPublishModalOpen(true);
  }
  async function handlePublishSetupSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!publishScanId || !publishTitle.trim() || publishingSetup) return;
    let invalidationGate:
      | {
          symbol: string;
          gateKind: "CLOSE_BELOW_EMA50" | "CLOSE_BELOW_PRICE";
          thresholdPrice?: number;
        }
      | undefined;
    if (publishGateKind !== "NONE") {
      const cleanSym = publishGateSymbol.trim().toUpperCase();
      if (!cleanSym) {
        notify("Select a symbol for the Thesis Invalidation Gate.", true);
        return;
      }
      if (publishGateKind === "CLOSE_BELOW_PRICE") {
        const numPrice = Number(publishGatePrice);
        if (!Number.isFinite(numPrice) || numPrice <= 0) {
          notify("Enter a positive price threshold for the Invalidation Gate.", true);
          return;
        }
        invalidationGate = {
          symbol: cleanSym,
          gateKind: "CLOSE_BELOW_PRICE",
          thresholdPrice: numPrice,
        };
      } else {
        invalidationGate = {
          symbol: cleanSym,
          gateKind: "CLOSE_BELOW_EMA50",
        };
      }
    }
    setPublishingSetup(true);
    try {
      await api<{ postId: string; replayed: boolean }>(
        "/api/community/network",
        {
          action: "publish-soul",
          scanId: publishScanId,
          title: publishTitle.trim(),
          summary:
            publishThesis.trim() ||
            `Published setup from ${publishTitle.trim()}.`,
          audience: publishAudience,
          ...(invalidationGate ? { invalidationGate } : {}),
          idempotencyKey: `pub_${publishScanId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 28)}_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`,
        },
      );
      setPublishModalOpen(false);
      notify("Setup published to Soul Feed.");
      void loadWebFeed({ silent: true });
      void loadMyProfile();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not publish setup.",
        true,
      );
    } finally {
      setPublishingSetup(false);
    }
  }
  function tryPublishedFormula(post: PublishedSoulCard) {
    notify(
      `Loaded "${post.title}" by @${post.authorHandle} into Strategy Builder.`,
    );
    onCopyToStrategy(post.formula);
  }
  async function submitComment(e: React.FormEvent) {
    e.preventDefault();
    if (!discussPost || !commentText.trim() || actionBusy) return;
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    setActionBusy("comment");
    try {
      await api("/api/community/network", {
        action: "comment-soul",
        postId: discussPost.id,
        text: commentText.trim(),
        requestId: crypto.randomUUID().replaceAll("-", "_"),
      });
      setCommentText("");
      await openComments(discussPost);
      setPosts((prev) =>
        prev.map((p) =>
          p.id === discussPost.id
            ? { ...p, commentCount: p.commentCount + 1 }
            : p,
        ),
      );
      notify("Comment posted.");
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not post comment.",
        true,
      );
    } finally {
      setActionBusy("");
    }
  }
  const displayName =
    myProfile?.displayName ?? currentUser?.displayName ?? "Researcher";
  const handle = myProfile?.handle ?? currentUser?.handle ?? null;
  const avatarId = myProfile?.avatarId ?? currentUser?.avatarId ?? "a01";
  const counts = myProfile?.counts ??
    currentUser?.counts ?? { followers: 0, following: 0, publishedSouls: 0 };
  return (
    <div className="x51-global-stack" style={{ gap: 12 }}>
      <header className="ss-v3-comm-header ve-comm-header-bar">
        <div>
          <h1>Community</h1>
          <span className="x1-caption">
            Direct chats, published Souls, and private research rooms
          </span>
        </div>
        <button
          type="button"
          className="ve-primary-emerald ve-publish-setup-cta"
          onClick={openPublishSetupModal}
        >
          <Plus size={15} aria-hidden="true" />
          <span>Publish a Setup</span>
        </button>
      </header>
      {/* 1. COMPACT MY PROFILE STRIP (tapping identity opens canonical Profile; Edit opens Settings) */}
      <div className="x54-my-strip" aria-label="Your researcher identity">
        {authenticated ? (
          <>
            <button
              type="button"
              className="x54-my-strip-main"
              onClick={() =>
                handle
                  ? openResearcherProfile(handle)
                  : onOpenSettings("profile")
              }
            >
              <AvatarBadge
                avatarId={avatarId}
                avatarMode={currentUser?.avatarMode ?? "PRESET"}
                avatarMonogram={currentUser?.avatarMonogram ?? ""}
                accentTint={currentUser?.accentTint ?? "EMERALD"}
                displayName={displayName}
                size={40}
                ring
              />
              <span className="x54-my-strip-text">
                <span className="x54-my-strip-name">{displayName}</span>
                <span className="x54-my-strip-sub">
                  {handle
                    ? `@${handle} · ${counts.publishedSouls} ${counts.publishedSouls === 1 ? "Soul" : "Souls"} · ${counts.followers} ${counts.followers === 1 ? "Follower" : "Followers"}`
                    : "Choose your @handle"}
                </span>
              </span>
            </button>
            <div className="x54-my-strip-actions">
              <button
                type="button"
                className="x54-strip-btn"
                aria-label={handle ? "Edit profile" : "Choose @handle"}
                onClick={() => onOpenSettings("profile")}
              >
                <Pencil size={13} aria-hidden="true" />
                <span>{handle ? "Edit" : "Choose @handle"}</span>
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="x54-my-strip-text">
              <span className="x54-my-strip-name">Soul Network</span>
              <span className="x54-my-strip-sub">
                Explore Souls · Sign in to claim @handle
              </span>
            </div>
            {tab === "web" && (
              <button
                type="button"
                className="x54-btn-primary"
                onClick={onRequireAuth}
              >
                Sign in
              </button>
            )}
          </>
        )}
      </div>
      {/* 2. COMPACT RESEARCHER SEARCH RESULTS */}
      {trimmedSearch.length >= 1 && (
        <section
          className="x54-search-results"
          aria-label="Matching researchers"
        >
          <div className="x54-search-results-head">
            <span>
              {isSearchingResearchers
                ? `Searching "${trimmedSearch}"…`
                : `Researchers (${visibleResearchers.length})`}
            </span>
          </div>
          {visibleResearchers.map((person) => (
            <div className="x54-search-row" key={person.handle}>
              <button
                type="button"
                className="x54-search-row-tap"
                onClick={() => openResearcherProfile(person.handle)}
              >
                <AvatarBadge
                  avatarId={person.avatarId}
                  avatarMode={person.avatarMode}
                  avatarMonogram={person.avatarMonogram}
                  accentTint={person.accentTint}
                  displayName={person.displayName}
                  size={38}
                />
                <span className="x54-search-row-meta">
                  <strong>{person.displayName}</strong>
                  <span className="x54-search-row-handle">
                    @{person.handle} · {person.followers}{" "}
                    {person.followers === 1 ? "follower" : "followers"} ·{" "}
                    {person.publishedSouls}{" "}
                    {person.publishedSouls === 1 ? "Soul" : "Souls"}
                  </span>
                </span>
              </button>
              {!person.isMe && (
                <button
                  type="button"
                  className={
                    person.followState === "NONE"
                      ? "x54-btn-primary"
                      : "x54-btn-ghost"
                  }
                  disabled={actionBusy === "follow:" + person.handle}
                  onClick={(e) => {
                    e.stopPropagation();
                    void quickFollowFromSearch(person);
                  }}
                >
                  {person.followState === "ACTIVE" ? (
                    <>
                      <UserCheck size={13} aria-hidden="true" />
                      <span>Following</span>
                    </>
                  ) : person.followState === "PENDING" ? (
                    <span>Requested</span>
                  ) : (
                    <>
                      <UserPlus size={13} aria-hidden="true" />
                      <span>Follow</span>
                    </>
                  )}
                </button>
              )}
            </div>
          ))}
          {!isSearchingResearchers && visibleResearchers.length === 0 && (
            <div className="x54-search-row">
              <span className="x1-caption">
                No public researcher matched &ldquo;{trimmedSearch}&rdquo;.
              </span>
            </div>
          )}
        </section>
      )}
      {/* 3. REFINED COMMUNITY TABS: CHATS | SOULS | ROOMS (R32, M26) */}
      <div className="ss-v3-comm-tabs-wrap">
        <div
          className="ss-v3-comm-tabs"
          role="tablist"
          aria-label="Community sections"
          style={
            {
              "--comm-tab-index": Math.max(0, COMM_TAB_ORDER.indexOf(tab)),
            } as React.CSSProperties
          }
          onKeyDown={(e) => {
            const idx = COMM_TAB_ORDER.indexOf(tab);
            if (idx < 0) return;
            let nextIdx = idx;
            if (e.key === "ArrowRight")
              nextIdx = (idx + 1) % COMM_TAB_ORDER.length;
            else if (e.key === "ArrowLeft")
              nextIdx =
                (idx - 1 + COMM_TAB_ORDER.length) % COMM_TAB_ORDER.length;
            else if (e.key === "Home") nextIdx = 0;
            else if (e.key === "End") nextIdx = COMM_TAB_ORDER.length - 1;
            else return;
            e.preventDefault();
            const nextTab = COMM_TAB_ORDER[nextIdx];
            selectCommunityTab(nextTab);
            tabRefs.current[nextTab]?.focus();
          }}
        >
          <span className="ss-x3-comm-tab-indicator" aria-hidden="true" />
          <button
            ref={(el) => {
              tabRefs.current.chats = el;
            }}
            type="button"
            role="tab"
            className={"ss-v3-comm-tab" + (tab === "chats" ? " is-active" : "")}
            aria-selected={tab === "chats"}
            tabIndex={tab === "chats" ? 0 : -1}
            onClick={() => selectCommunityTab("chats")}
          >
            <span className="ss-v3-comm-tab-icon">
              <IconChats size={20} />
              {chatUnreadCount > 0 && (
                <span
                  className="ss-v3-comm-badge"
                  aria-label={`${chatUnreadCount} unread messages`}
                >
                  {chatUnreadCount > 99 ? "99+" : chatUnreadCount}
                </span>
              )}
            </span>
            <span>Chats</span>
          </button>
          <button
            ref={(el) => {
              tabRefs.current.web = el;
            }}
            type="button"
            role="tab"
            className={"ss-v3-comm-tab" + (tab === "web" ? " is-active" : "")}
            aria-selected={tab === "web"}
            tabIndex={tab === "web" ? 0 : -1}
            onClick={() => selectCommunityTab("web")}
          >
            <span className="ss-v3-comm-tab-icon">
              <IconSoulFeed size={20} />
            </span>
            <span>Souls</span>
          </button>
          <button
            ref={(el) => {
              tabRefs.current.groups = el;
            }}
            type="button"
            role="tab"
            className={
              "ss-v3-comm-tab" + (tab === "groups" ? " is-active" : "")
            }
            aria-selected={tab === "groups"}
            tabIndex={tab === "groups" ? 0 : -1}
            onClick={() => selectCommunityTab("groups")}
          >
            <span className="ss-v3-comm-tab-icon">
              <IconRooms size={20} />
            </span>
            <span>Rooms</span>
          </button>
        </div>
      </div>
      {tabTransitioning && (
        <div
          className="x55-feed-skeleton"
          aria-busy="true"
          aria-label="Switching community tab"
        >
          <div className="x55-skel-card" style={{ height: 96 }} />
          <div className="x55-skel-card" style={{ height: 148 }} />
        </div>
      )}
      {/* TAB 1: SOUL FEED — Published Souls Discovery Feed */}
      {!tabTransitioning && tab === "web" && (
        <section
          aria-label="Souls"
          onTouchStart={(e) => {
            if (window.scrollY > 0 || e.touches.length !== 1) return;
            const t = e.touches[0];
            pullStartRef.current = { x: t.clientX, y: t.clientY };
          }}
          onTouchMove={(e) => {
            const start = pullStartRef.current;
            if (!start || e.touches.length !== 1 || window.scrollY > 0) {
              pullStartRef.current = null;
              if (pullOffset !== 0) setPullOffset(0);
              return;
            }
            const t = e.touches[0];
            const dx = Math.abs(t.clientX - start.x);
            const dy = t.clientY - start.y;
            if (dx > 28 || dy <= 0) {
              pullStartRef.current = null;
              if (pullOffset !== 0) setPullOffset(0);
              return;
            }
            setPullOffset(Math.min(84, Math.round(dy * 0.55)));
          }}
          onTouchEnd={() => {
            if (pullOffset >= 52 && !refreshingFeed && !loadingFeed) {
              void loadWebFeed({ silent: true });
            }
            pullStartRef.current = null;
            setPullOffset(0);
          }}
        >
          {pullOffset > 12 && (
            <div
              className="x1-caption"
              role="status"
              style={{ textAlign: "center", padding: "4px 0 8px" }}
            >
              {pullOffset >= 52
                ? "Release to refresh Soul Feed"
                : "Pull down to refresh"}
            </div>
          )}
          <div className="ss-x3-feed-toolbar">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <details className="x11-feed-filters">
                <summary>Filter</summary>
                <div className="x51-cal-toolbar x55-feed-toolbar">
                  <div
                    className="x51-chip-row"
                    role="group"
                    aria-label="Feed mode"
                  >
                    {(["ALL", "CLASSIC", "ADVANCED"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={
                          "x51-chip" + (modeFilter === m ? " is-active" : "")
                        }
                        onClick={() => setModeFilter(m)}
                      >
                        {m === "ALL"
                          ? "All"
                          : m === "CLASSIC"
                            ? "Classic"
                            : "Advanced"}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={"x51-chip" + (savedOnly ? " is-active" : "")}
                      aria-pressed={savedOnly}
                      onClick={() => {
                        const next = !savedOnly;
                        setSavedOnly(next);
                        onSavedOnlyChange?.(next);
                      }}
                    >
                      <Bookmark size={12} /> Saved
                    </button>
                  </div>
                  <div className="x55-feed-selects">
                    <select
                      aria-label="Filter by timeframe"
                      className="x55-feed-select"
                      value={tfFilter}
                      onChange={(e) => setTfFilter(e.target.value)}
                    >
                      <option value="ALL">All Timeframes</option>
                      <option value="1d">Daily (1D)</option>
                    </select>
                    <select
                      aria-label="Sort Souls"
                      className="x55-feed-select"
                      value={sort}
                      onChange={(e) =>
                        setSort(e.target.value as "newest" | "following")
                      }
                    >
                      <option value="newest">Newest</option>
                      <option value="following">Following</option>
                    </select>
                  </div>
                </div>
              </details>
              {savedOnly && (
                <button
                  type="button"
                  className="x51-chip is-active"
                  aria-pressed={true}
                  onClick={() => {
                    setSavedOnly(false);
                    onSavedOnlyChange?.(false);
                  }}
                >
                  <Bookmark size={12} aria-hidden="true" />
                  <span>Saved</span>
                  <X size={12} aria-hidden="true" />
                </button>
              )}
            </div>
            <button
              type="button"
              className={
                "x1-secondary ss-x3-refresh-btn" +
                (refreshingFeed ? " is-spinning" : "")
              }
              aria-label="Refresh Soul Feed"
              disabled={loadingFeed || refreshingFeed}
              onClick={() => void loadWebFeed({ silent: posts.length > 0 })}
            >
              <RefreshCw
                size={14}
                aria-hidden="true"
                className="ss-x3-spin-icon"
              />
              <span>{refreshingFeed ? "Refreshing…" : "Refresh"}</span>
            </button>
          </div>
          <div className="ve-soul-feed-layout">
            <div className="ve-soul-feed-main">
              {loadingFeed ? (
                <div
                  className="x55-feed-skeleton"
                  aria-busy="true"
                  aria-label="Loading Souls"
                >
                  <div className="x55-skel-card" />
                  <div className="x55-skel-card" />
                </div>
              ) : feedError ? (
                <div className="x1-callout x11-feed-error" role="alert">
                  <strong>Could not load the feed</strong>
                  <p>{feedError}</p>
                  <button
                    type="button"
                    className="x1-secondary"
                    onClick={() => void loadWebFeed()}
                  >
                    Retry feed
                  </button>
                </div>
              ) : posts.length === 0 ? (
                (() => {
                  const hasActiveFilters =
                    modeFilter !== "ALL" ||
                    tfFilter !== "ALL" ||
                    sort !== "newest" ||
                    searchQuery.trim().length > 0;
                  return (
                    <Empty
                      title={
                        savedOnly
                          ? "No saved Souls yet"
                          : hasActiveFilters
                            ? "No Souls match these filters"
                            : "No published Souls yet"
                      }
                      action={
                        hasActiveFilters || savedOnly ? (
                          <button
                            type="button"
                            className="x1-secondary"
                            onClick={() => {
                              setModeFilter("ALL");
                              setTfFilter("ALL");
                              setSort("newest");
                              setSavedOnly(false);
                              onSavedOnlyChange?.(false);
                              onClearSearch?.();
                            }}
                          >
                            Reset filters
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="ve-primary-emerald ve-publish-setup-cta"
                            onClick={openPublishSetupModal}
                          >
                            <Plus size={14} aria-hidden="true" />
                            <span>Publish a Setup</span>
                          </button>
                        )
                      }
                    >
                      {hasActiveFilters || savedOnly ? (
                        savedOnly ? (
                          "Bookmark Souls from the feed to return to them quickly."
                        ) : (
                          "Try clearing one or more active filters to view all published Souls."
                        )
                      ) : (
                        <>
                          Share a Nifty 50 EOD setup directly with{" "}
                          <strong>Publish a Setup</strong> above.
                        </>
                      )}
                    </Empty>
                  );
                })()
              ) : (
                <div className="ss-x3-feed-list">
                  {posts.map((post, postIdx) => {
                    const strategyTag = deriveStrategyTag(post.formula);
                    const isBlueprintPost =
                      post.isBlueprint || post.matchedSymbols.length === 0;
                    const topThree = post.matchedSymbols.slice(0, 3);
                    const extraMatches = Math.max(
                      0,
                      post.matchedSymbols.length - 3,
                    );
                    return (
                      <article
                        key={post.id}
                        className="x51-soul-card ve-feed-signal-card ss-x3-stagger-item"
                        style={
                          {
                            "--stagger-i": Math.min(postIdx, 10),
                          } as React.CSSProperties
                        }
                      >
                        <PostViewObserver
                          postId={post.id}
                          isMine={post.isMine}
                          recordedSet={recordedViewsRef}
                          onViewRecorded={handleViewRecorded}
                        />
                        <div className="x51-soul-card-head">
                          <button
                            type="button"
                            className="x51-soul-author-btn"
                            onClick={() =>
                              openResearcherProfile(post.authorHandle)
                            }
                          >
                            <AvatarBadge
                              avatarId={post.authorAvatarId}
                              avatarMode={post.authorAvatarMode}
                              avatarMonogram={post.authorAvatarMonogram}
                              accentTint={post.authorAccentTint}
                              size={36}
                              ring
                              alt=""
                            />
                            <div>
                              <strong style={{ fontSize: "0.9rem" }}>
                                {post.authorDisplayName}
                              </strong>
                              <div className="x1-caption">
                                @{post.authorHandle} · {moment(post.createdAt)}
                              </div>
                            </div>
                          </button>
                          <div className="x51-chip-row">
                            {post.pinned && (
                              <span className="x51-pill x51-pill-blue">
                                Pinned
                              </span>
                            )}
                            {post.invalidationGate?.status === "INVALIDATED" && (
                              <span className="p5-invalidated-badge ve-tabular">
                                {post.invalidationGate.badgeLabel ??
                                  `INVALIDATED · ${post.invalidationGate.invalidatedDate ?? "EOD"}`}
                              </span>
                            )}
                            {post.invalidationGate?.status === "ACTIVE" && (
                              <span className="p5-gate-active-pill ve-tabular">
                                Gate:{" "}
                                {post.invalidationGate.gateKind ===
                                "CLOSE_BELOW_EMA50"
                                  ? `${post.invalidationGate.symbol.replace(/^NSE:/, "")} < EMA50`
                                  : `${post.invalidationGate.symbol.replace(/^NSE:/, "")} < ₹${post.invalidationGate.thresholdPrice ?? ""}`}
                              </span>
                            )}
                            <span className="x51-pill ve-strategy-tag-pill">
                              {strategyTag}
                            </span>
                            <span className="x51-pill x51-pill-green">
                              {isBlueprintPost
                                ? "Formula Blueprint"
                                : `Top ${Math.min(8, post.matchedSymbols.length)} · ${post.matchedSymbols.length} match${post.matchedSymbols.length === 1 ? "" : "es"}`}
                            </span>
                            {post.audience !== "PUBLIC" && (
                              <span className="x51-pill">{post.audience}</span>
                            )}
                          </div>
                        </div>
                        <div>
                          <button
                            type="button"
                            className="ve-soul-card-open-btn"
                            onClick={() => void openComments(post)}
                            aria-label={`Open discussion for ${post.title}`}
                          >
                            <h3 style={{ margin: "0 0 4px", fontSize: "1rem" }}>
                              {post.title}
                            </h3>
                            <p
                              className="x1-caption ve-feed-thesis"
                              style={{ margin: 0 }}
                            >
                              {post.summary}
                            </p>
                          </button>
                        </div>
                        <code className="x51-soul-formula">{post.formula}</code>
                        {topThree.length > 0 && (
                          <div
                            className="x51-chip-row"
                            aria-label="Top matched tickers"
                          >
                            {topThree.map((sym) => {
                              const cleanSym = sym.replace(/^CSV:/, "");
                              const shortSym = cleanSym.includes(":")
                                ? cleanSym.split(":", 2)[1]
                                : cleanSym;
                              return (
                                <button
                                  key={sym}
                                  type="button"
                                  className="x51-chip ve-ticker-chip"
                                  onClick={() => onOpenAsset(cleanSym)}
                                >
                                  <strong>{shortSym}</strong>{" "}
                                  <ArrowUpRight size={11} aria-hidden="true" />
                                </button>
                              );
                            })}
                            {extraMatches > 0 && (
                              <span className="x1-caption">
                                +{extraMatches} more
                              </span>
                            )}
                          </div>
                        )}
                        <div className="x1-caption">
                          {post.universeLabel} ·{" "}
                          {formatFeedTimeframe(post.timeframe)}
                        </div>
                        <div
                          className="ss-v3-post-stats"
                          role="group"
                          aria-label="Post actions and metrics"
                        >
                          <button
                            type="button"
                            className={
                              "ss-v3-post-stat-btn" +
                              (post.likedByMe ? " is-liked" : "")
                            }
                            aria-pressed={post.likedByMe}
                            disabled={actionBusy === "like:" + post.id}
                            onClick={() => void toggleLikeSoul(post)}
                          >
                            <Heart
                              size={14}
                              fill={post.likedByMe ? "currentColor" : "none"}
                            />
                            <span>{post.likeCount}</span>
                          </button>
                          <button
                            type="button"
                            className="ss-v3-post-stat-btn"
                            onClick={() => void openComments(post)}
                          >
                            <MessageSquare size={14} />
                            <span>{post.commentCount}</span>
                          </button>
                          <button
                            type="button"
                            className={
                              "ss-v3-post-stat-btn" +
                              (post.savedByMe ? " is-saved" : "")
                            }
                            aria-pressed={post.savedByMe}
                            disabled={actionBusy === "save:" + post.id}
                            onClick={() => void toggleSaveSoul(post)}
                          >
                            <Bookmark
                              size={14}
                              fill={post.savedByMe ? "currentColor" : "none"}
                            />
                            <span>{post.saveCount}</span>
                          </button>
                          <button
                            type="button"
                            className="ss-v3-post-stat-btn ve-clone-scan-btn"
                            onClick={() => tryPublishedFormula(post)}
                          >
                            <Play size={13} />
                            <span>Clone to Scan</span>
                          </button>
                          <button
                            type="button"
                            className="ss-v3-post-stat-btn"
                            onClick={() => void shareSoul(post)}
                          >
                            <Share2 size={14} />
                            <span>{post.shareCount}</span>
                          </button>
                          {!post.isMine && (
                            <button
                              type="button"
                              className="ss-v3-post-stat-btn"
                              aria-label={`Report ${post.title}`}
                              onClick={() => {
                                if (!authenticated) {
                                  onRequireAuth?.();
                                  return;
                                }
                                setReportCategory(
                                  "Misleading claim or investment advice",
                                );
                                setReportDetails("");
                                setReportTarget({
                                  kind: "soul",
                                  id: post.id,
                                  label: post.title,
                                });
                              }}
                            >
                              <Flag size={13} aria-hidden="true" />
                              <span>Report</span>
                            </button>
                          )}
                          {post.isMine && (
                            <>
                              <button
                                type="button"
                                className="ss-v3-post-stat-btn"
                                onClick={() => void openPostInsights(post)}
                              >
                                <BarChart2 size={14} />
                                <span>Insights</span>
                              </button>
                              <button
                                type="button"
                                className={
                                  "ss-v3-post-stat-btn" +
                                  (post.pinned ? " is-saved" : "")
                                }
                                disabled={actionBusy === "pin:" + post.id}
                                onClick={() => void togglePinSoul(post)}
                              >
                                {post.pinned ? (
                                  <PinOff size={14} />
                                ) : (
                                  <Pin size={14} />
                                )}
                                <span>{post.pinned ? "Unpin" : "Pin"}</span>
                              </button>
                              {confirmDeletePostId === post.id ? (
                                <span
                                  className="ve-inline-delete-confirm"
                                  role="group"
                                  aria-label={`Confirm delete ${post.title}`}
                                >
                                  <span className="ve-delete-confirm-label">
                                    Delete?
                                  </span>
                                  <button
                                    type="button"
                                    className="ve-delete-confirm-btn"
                                    disabled={actionBusy === "del:" + post.id}
                                    onClick={() =>
                                      void deletePublishedSoul(post)
                                    }
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    className="x1-secondary ve-delete-cancel-btn"
                                    onClick={() => setConfirmDeletePostId(null)}
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="ss-v3-post-stat-btn"
                                  disabled={actionBusy === "del:" + post.id}
                                  onClick={() =>
                                    setConfirmDeletePostId(post.id)
                                  }
                                  aria-label={`Delete ${post.title}`}
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </>
                          )}
                          <span
                            className="ss-v3-post-views"
                            title="Unique daily views (excludes author)"
                          >
                            <Eye size={14} aria-hidden="true" />
                            <span>{post.viewCount}</span>
                          </span>
                        </div>
                      </article>
                    );
                  })}
                  {hasMore && nextCursor && (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "center",
                        padding: "8px 0",
                      }}
                    >
                      <button
                        type="button"
                        className="x1-secondary"
                        disabled={loadingMore}
                        onClick={() =>
                          void loadWebFeed({ cursor: nextCursor, append: true })
                        }
                      >
                        {loadingMore
                          ? "Loading more Souls…"
                          : "Load more Souls"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
            {/* Compact Right Sidebar: Today's Top Nifty 50 Signals */}
            <aside
              className="ve-soul-feed-sidebar"
              aria-label="Today's Top Nifty 50 Signals"
            >
              <div className="ve-nifty-signals-card">
                <div className="ve-nifty-signals-head">
                  <h2>Today&apos;s Top Nifty 50 Signals</h2>
                  <span className="x51-pill x51-pill-green">1D</span>
                </div>
                <p className="x1-caption" style={{ margin: "2px 0 10px" }}>
                  EOD daily Nifty 50 scan triggers — tap any rule to open in
                  Soul Scan.
                </p>
                {niftySetupsError && (
                  <p className="x1-caption" role="status">
                    {niftySetupsError}
                  </p>
                )}
                {niftySetupsLoading ? (
                  <div className="ve-nifty-signals-list">
                    <div
                      className="ve-skel"
                      style={{ height: 48, borderRadius: 10 }}
                    />
                    <div
                      className="ve-skel"
                      style={{ height: 48, borderRadius: 10 }}
                    />
                    <div
                      className="ve-skel"
                      style={{ height: 48, borderRadius: 10 }}
                    />
                  </div>
                ) : (
                  <div className="ve-nifty-signals-list">
                    {niftySetups.map((item) => {
                      const denom = item.eligible || niftyUniverseCount || 50;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className="ve-nifty-signal-pill"
                          onClick={() => {
                            notify(
                              `Loaded "${item.label}" into Strategy Builder.`,
                            );
                            onCopyToStrategy(item.formula);
                          }}
                        >
                          <span className="ve-nifty-signal-copy">
                            <strong>{item.label}</strong>
                            <small>
                              {item.matched} of {denom} matched
                            </small>
                          </span>
                          <span className="ve-nifty-setup-badge">
                            <Play size={11} aria-hidden="true" />
                            <span>{item.matched}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </aside>
          </div>
          {publishModalOpen && (
            <Modal
              title="Publish a Setup to Soul Feed"
              onClose={() => setPublishModalOpen(false)}
            >
              {publishableScans.length === 0 ? (
                <Empty title="No matching saved scans yet">
                  Run a Soul Scan on Nifty 50 or your Watchlist that produces at
                  least 1 match, then publish your setup here.
                </Empty>
              ) : (
                <form className="x1-form" onSubmit={handlePublishSetupSubmit}>
                  <label>
                    Select a saved scan with matches
                    <select
                      value={publishScanId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setPublishScanId(nextId);
                        const chosen = publishableScans.find(
                          (s) => s.id === nextId,
                        );
                        if (chosen) {
                          setPublishTitle(chosen.name);
                          const sym =
                            chosen.payload.results?.results?.find(
                              (r) => r.status === "PASS",
                            )?.instrumentId ?? "";
                          setPublishGateSymbol(sym);
                        }
                      }}
                    >
                      {publishableScans.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.payload.results?.matches ?? 0} matches)
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Setup title
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={100}
                      value={publishTitle}
                      onChange={(e) => setPublishTitle(e.target.value)}
                      placeholder="e.g. Nifty 50 EMA 20 Momentum Breakout"
                    />
                  </label>
                  <label>
                    Short market thesis
                    <textarea
                      rows={3}
                      maxLength={400}
                      value={publishThesis}
                      onChange={(e) => setPublishThesis(e.target.value)}
                      placeholder="Why does this setup matter right now? (1–2 lines)"
                    />
                  </label>
                  <label>
                    Audience
                    <select
                      value={publishAudience}
                      onChange={(e) =>
                        setPublishAudience(
                          e.target.value as "PUBLIC" | "FOLLOWERS",
                        )
                      }
                    >
                      <option value="PUBLIC">Public Soul Feed</option>
                      <option value="FOLLOWERS">Followers only</option>
                    </select>
                  </label>
                  <div className="p5-gate-box">
                    <div className="p5-gate-head">
                      <strong>Thesis Invalidation Gate (5s Setup)</strong>
                      <span className="x1-caption">
                        Nightly EOD check — marks INVALIDATED without deleting Soul
                      </span>
                    </div>
                    <div className="p5-gate-row">
                      <label className="p5-min0">
                        Rule
                        <select
                          value={publishGateKind}
                          onChange={(e) =>
                            setPublishGateKind(
                              e.target.value as
                                | "NONE"
                                | "CLOSE_BELOW_EMA50"
                                | "CLOSE_BELOW_PRICE",
                            )
                          }
                        >
                          <option value="NONE">No automated gate</option>
                          <option value="CLOSE_BELOW_EMA50">
                            Close &lt; EMA50
                          </option>
                          <option value="CLOSE_BELOW_PRICE">
                            Close &lt; Price (₹)
                          </option>
                        </select>
                      </label>
                      {publishGateKind !== "NONE" && (
                        <label className="p5-min0">
                          NSE Symbol
                          <input
                            type="text"
                            value={publishGateSymbol}
                            onChange={(e) =>
                              setPublishGateSymbol(e.target.value)
                            }
                            placeholder="e.g. NSE:RELIANCE"
                          />
                        </label>
                      )}
                      {publishGateKind === "CLOSE_BELOW_PRICE" && (
                        <label className="p5-min0">
                          Invalidation Price (₹)
                          <input
                            type="number"
                            step="0.05"
                            min="0.05"
                            value={publishGatePrice}
                            onChange={(e) =>
                              setPublishGatePrice(e.target.value)
                            }
                            placeholder="e.g. 1240"
                          />
                        </label>
                      )}
                    </div>
                  </div>
                  <div className="x1-actions">
                    <button
                      type="button"
                      className="x1-secondary"
                      onClick={() => setPublishModalOpen(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="ve-primary-emerald"
                      disabled={
                        publishingSetup ||
                        !publishScanId ||
                        publishTitle.trim().length < 3
                      }
                    >
                      {publishingSetup ? "Publishing…" : "Publish Setup"}
                    </button>
                  </div>
                </form>
              )}
            </Modal>
          )}
        </section>
      )}
      {/* TAB 2: CHATS — Lazy-loaded Direct Messenger */}
      {!tabTransitioning && tab === "chats" && (
        <section aria-label="Direct Chats">
          {authenticated ? (
            <Suspense
              fallback={
                <WorkspaceSkeleton label="Loading chats…" kind="panel" />
              }
            >
              <SocialWorkspace
                view={chatView}
                onView={setChatView}
                notify={notify}
                query={searchQuery}
                initialThreadId={pendingThreadId || initialThread}
                initialMessageId={initialAnchor}
                onClearInitialThread={clearPendingThread}
                onOpenNotification={onOpenNotification}
                onOpenProfile={openResearcherProfile}
                onOpenGroup={() => selectCommunityTab("groups")}
                onMobileChatActive={onMobileChatActive}
                savedScans={savedScans}
                onOpenAsset={onOpenAsset}
                onCloneScan={(formula) => onCopyToStrategy(formula)}
              />
            </Suspense>
          ) : (
            <Empty title="Sign in for Direct Chats">
              <button
                type="button"
                className="x54-btn-primary"
                onClick={onRequireAuth}
              >
                Sign in to access Chats
              </button>
            </Empty>
          )}
        </section>
      )}
      {/* TAB 3: ROOMS — Lazy-loaded Private Research Rooms */}
      {!tabTransitioning && tab === "groups" && (
        <Suspense
          fallback={
            <WorkspaceSkeleton label="Loading Rooms…" kind="workspace" />
          }
        >
          <CommunityGroupsWorkspace
            key={initialRoom || "rooms"}
            authenticated={authenticated}
            onRequireAuth={onRequireAuth}
            notify={notify}
            sharedFormula={sharedFormula}
            currentUserAvatarId={avatarId}
            currentUserDisplayName={displayName}
            profileRevision={profileRevision}
            initialTab={initialRoom ? "rooms" : undefined}
            initialRoom={initialRoom}
            initialAnchor={initialAnchor}
            onOpenSettings={onOpenSettings}
            savedScans={savedScans}
            onOpenAsset={onOpenAsset}
            onCloneScan={(formula) => onCopyToStrategy(formula)}
            onOpenProfile={openResearcherProfile}
          />
        </Suspense>
      )}
      {/* Discuss / Comments Modal — all @handles open canonical PublicProfileSheet */}
      {initialPost && noticePostError && <p role="status">{noticePostError}</p>}
      {initialPost && noticePost?.id === initialPost && !discussPost && (
        <section
          id="ss-linked-soul"
          className="x1-panel"
          aria-label="Linked Soul"
        >
          <h2>{noticePost.title}</h2>
          <p>{noticePost.summary}</p>
          <button
            type="button"
            className="x1-secondary"
            onClick={() => void openComments(noticePost)}
          >
            Open discussion
          </button>
        </section>
      )}
      {discussPost && (
        <Modal
          title={`Discuss · ${discussPost.title}`}
          onClose={() => setDiscussPost(null)}
        >
          <p className="x1-caption" style={{ marginTop: 0 }}>
            By{" "}
            <button
              type="button"
              className="x1-text-button"
              style={{ padding: 0, fontSize: "inherit" }}
              onClick={() => {
                const h = discussPost.authorHandle;
                setDiscussPost(null);
                openResearcherProfile(h);
              }}
            >
              @{discussPost.authorHandle}
            </button>{" "}
            · <code>{discussPost.formula}</code>
          </p>
          {commentsLoading ? (
            <p role="status">Loading discussion…</p>
          ) : comments.length === 0 ? (
            <p className="x1-caption">
              No comments yet. Share a constructive question or critique below.
            </p>
          ) : (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 10,
                marginBottom: 12,
              }}
            >
              {comments.map((c) => (
                <div
                  key={c.id}
                  id={"ss-comment-" + c.id}
                  className={
                    initialAnchor === c.id ? "x1-alert-selected" : undefined
                  }
                  style={{
                    padding: 10,
                    borderRadius: 10,
                    border: "1px solid var(--x51-hairline)",
                    background: "var(--x51-surface-card)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      marginBottom: 4,
                    }}
                  >
                    <button
                      type="button"
                      className="x1-text-button"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        padding: 0,
                      }}
                      onClick={() => {
                        setDiscussPost(null);
                        openResearcherProfile(c.authorHandle);
                      }}
                    >
                      <AvatarBadge
                        avatarId={c.authorAvatar}
                        avatarMode={c.authorAvatarMode}
                        avatarMonogram={c.authorAvatarMonogram}
                        accentTint={c.authorAccentTint}
                        size={24}
                        alt=""
                      />
                      <strong style={{ fontSize: "0.84rem" }}>
                        @{c.authorHandle}
                      </strong>
                    </button>
                    <span className="x1-caption">{moment(c.createdAt)}</span>
                    <button
                      type="button"
                      className="x1-text-button"
                      style={{ marginLeft: "auto", fontSize: "0.75rem" }}
                      aria-label={`Report comment by @${c.authorHandle}`}
                      onClick={() => {
                        if (!authenticated) {
                          onRequireAuth?.();
                          return;
                        }
                        setReportCategory("Spam or abusive content");
                        setReportDetails("");
                        setReportTarget({
                          kind: "comment",
                          id: c.id,
                          label: `comment by @${c.authorHandle}`,
                        });
                      }}
                    >
                      <Flag size={12} aria-hidden="true" /> Report
                    </button>
                  </div>
                  <p style={{ margin: 0, fontSize: "0.88rem" }}>{c.text}</p>
                </div>
              ))}
            </div>
          )}
          <form className="x1-form" onSubmit={submitComment}>
            <label>
              Add comment
              <textarea
                rows={2}
                maxLength={1000}
                required
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Ask about assumptions, coverage, or risk…"
              />
            </label>
            <button
              type="submit"
              className="x54-btn-primary"
              disabled={actionBusy === "comment" || !commentText.trim()}
            >
              <Send size={14} />
              <span>
                {actionBusy === "comment" ? "Posting…" : "Post Comment"}
              </span>
            </button>
          </form>
        </Modal>
      )}
      {reportTarget && (
        <Modal
          title={
            reportTarget.kind === "soul"
              ? "Report published Soul"
              : "Report comment"
          }
          onClose={() => {
            if (!reportSubmitting) setReportTarget(null);
          }}
        >
          <p className="x1-caption" style={{ marginTop: 0 }}>
            Reporting: <strong>{reportTarget.label}</strong>
          </p>
          <form className="x1-form" onSubmit={(ev) => void submitReport(ev)}>
            <label>
              Reason
              <select
                value={reportCategory}
                onChange={(e) => setReportCategory(e.target.value)}
              >
                <option value="Misleading claim or investment advice">
                  Misleading claim or investment advice
                </option>
                <option value="Spam or repetitive promotion">
                  Spam or repetitive promotion
                </option>
                <option value="Spam or abusive content">
                  Abusive or off-topic content
                </option>
                <option value="Other policy concern">
                  Other policy concern
                </option>
              </select>
            </label>
            <label>
              Additional details
              <textarea
                rows={3}
                maxLength={220}
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                placeholder="Briefly describe what needs review…"
              />
            </label>
            <div className="x1-actions">
              <button
                type="button"
                className="x1-secondary"
                disabled={reportSubmitting}
                onClick={() => setReportTarget(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="x54-btn-primary"
                disabled={reportSubmitting}
              >
                <Flag size={14} aria-hidden="true" />
                <span>
                  {reportSubmitting ? "Submitting…" : "Submit report"}
                </span>
              </button>
            </div>
          </form>
        </Modal>
      )}
      {/* Author-only Post Insights Modal (Sec 17.3) */}
      {insightsPost && (
        <Modal
          title={`Post Insights · ${insightsPost.title}`}
          onClose={() => {
            setInsightsPost(null);
            setInsightsData(null);
          }}
        >
          {insightsLoading ? (
            <p role="status" className="x1-caption">
              Loading post metrics…
            </p>
          ) : insightsData ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                  gap: 8,
                }}
              >
                <div className="x1-stat-box">
                  <span>Views</span>
                  <strong>{insightsData.views}</strong>
                </div>
                <div className="x1-stat-box">
                  <span>Likes</span>
                  <strong>{insightsData.likes}</strong>
                </div>
                <div className="x1-stat-box">
                  <span>Comments</span>
                  <strong>{insightsData.comments}</strong>
                </div>
                <div className="x1-stat-box">
                  <span>Saves</span>
                  <strong>{insightsData.saves}</strong>
                </div>
                <div className="x1-stat-box">
                  <span>Shares</span>
                  <strong>{insightsData.shares}</strong>
                </div>
                <div className="x1-stat-box">
                  <span>Engagement</span>
                  <strong>
                    {insightsData.engagementRatePct === null
                      ? "—"
                      : `${insightsData.engagementRatePct}%`}
                  </strong>
                </div>
              </div>
              <p className="x1-caption" style={{ margin: 0 }}>
                Only you can see Post Insights for your published Souls. Views
                are deduplicated per viewer per UTC day and exclude your own
                visits. Individual viewer identities are never exposed.
              </p>
            </div>
          ) : null}
        </Modal>
      )}
      {/* ONE Canonical Public Researcher Profile Surface */}
      {activeProfileHandle && (
        <PublicProfileSheet
          handle={activeProfileHandle}
          authenticated={authenticated}
          onClose={closeResearcherProfile}
          onOpenProfile={openResearcherProfile}
          onMessageUser={handleMessageFromProfile}
          onOpenSettings={() => onOpenSettings("profile")}
          onCopyToStrategy={(f) => {
            closeResearcherProfile();
            onCopyToStrategy(f);
          }}
          onSoulBookmarkChanged={(postId, savedByMe, saveCount) => {
            setPosts((prev) => {
              const updated = prev.map((p) =>
                p.id === postId ? { ...p, savedByMe, saveCount } : p,
              );
              return savedOnly && !savedByMe
                ? updated.filter((p) => p.id !== postId)
                : updated;
            });
          }}
          onRequireAuth={onRequireAuth}
          onProfileMutated={() => {
            void loadMyProfile();
            if (tab === "web") void loadWebFeed();
          }}
          notify={notify}
        />
      )}
    </div>
  );
}
