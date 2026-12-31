"use client";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Search,
  X,
  ArrowUpRight,
  UserPlus,
  Clock,
  Star,
  Trash2,
} from "lucide-react";
import { api } from "./shared";
import type { MarketSnapshot } from "../../../backend/services/market-data/market-data";
import {
  X2_INSTRUMENTS,
  searchCanonicalInstruments,
  type SearchableInstrument,
} from "../../../backend/services/market-data/instrument-registry";
import type {
  SearchHistoryEntry,
  SearchHistoryState,
} from "../../../backend/services/user/preferences-store";
type SocialResults = {
  bodies: { handle: string; displayName: string; bio?: string }[];
  groups: { id: string; name: string; handle?: string }[];
  souls: { id: string; title: string; authorHandle?: string }[];
  callerHasBody?: boolean;
  callerDiscoverable?: boolean;
};
type SearchQuoteSnapshot = {
  price: number;
  previousClose: number | null;
  change: number | null;
  changePct: number | null;
  currency: string;
  marketTimeUTC: string;
  marketState: string;
  isLive: boolean;
  stale: boolean;
};
type EnrichedInstrument = SearchableInstrument & {
  quote?: SearchQuoteSnapshot | null;
};
type SearchResult<T> = {
  key: string;
  items: T;
  failed: boolean;
};
const SOCIAL_SCOPES = ["all", "bodies", "groups", "souls"];
const SCOPE_OPTIONS = [
  { id: "all", label: "All" },
  { id: "assets", label: "All Assets" },
  { id: "stocks", label: "Stocks" },
  { id: "indices", label: "Indices" },
  { id: "futures", label: "Futures" },
  { id: "currencies", label: "FX & Yields" },
  { id: "bodies", label: "Researchers (@handle)" },
  { id: "groups", label: "Research Rooms" },
  { id: "souls", label: "Souls" },
] as const;
const GUEST_HISTORY_KEY = "ss-x52-guest-search-history-v1";
function loadGuestHistory(): SearchHistoryState {
  try {
    const raw = window.localStorage.getItem(GUEST_HISTORY_KEY);
    if (!raw)
      return { recents: [], favorites: [], optedOut: false, updatedAt: null };
    const parsed = JSON.parse(raw) as Partial<SearchHistoryState>;
    return {
      recents: Array.isArray(parsed.recents) ? parsed.recents.slice(0, 12) : [],
      favorites: Array.isArray(parsed.favorites)
        ? parsed.favorites.slice(0, 12)
        : [],
      optedOut: parsed.optedOut === true,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
    };
  } catch {
    return { recents: [], favorites: [], optedOut: false, updatedAt: null };
  }
}
function saveGuestHistory(next: SearchHistoryState) {
  try {
    window.localStorage.setItem(GUEST_HISTORY_KEY, JSON.stringify(next));
  } catch {
    /* Storage optional */
  }
}
export default function UniversalSearch({
  data,
  authenticated = false,
  onAsset,
  onCommunity,
}: {
  data: MarketSnapshot | null;
  authenticated?: boolean;
  onAsset: (id: string) => void;
  onCommunity: (query: string) => void;
}) {
  const [query, setQuery] = useState(""),
    [focused, setFocused] = useState(false),
    [selectedScope, setScope] = useState<string>("all"),
    [social, setSocial] = useState<SearchResult<SocialResults> | null>(null),
    [remote, setRemote] = useState<SearchResult<EnrichedInstrument[]> | null>(
      null,
    ),
    [retry, setRetry] = useState(0),
    [history, setHistory] = useState<SearchHistoryState>({
      recents: [],
      favorites: [],
      optedOut: false,
      updatedAt: null,
    });
  const [registry, setRegistry] = useState<SearchableInstrument[]>([
    ...X2_INSTRUMENTS,
  ]);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  // Close dropdown on outside click
  useEffect(() => {
    const onDocClick = (ev: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(ev.target as Node)
      ) {
        setFocused(false);
      }
    };
    document.addEventListener("pointerdown", onDocClick);
    return () => document.removeEventListener("pointerdown", onDocClick);
  }, []);
  // Load Smart Search History [11]
  useEffect(() => {
    let active = true;
    if (authenticated) {
      api<SearchHistoryState>("/api/search/history")
        .then((res) => {
          if (active) setHistory(res);
        })
        .catch(() => {
          /* Ignore transient failure */
        });
    } else {
      queueMicrotask(() => {
        if (active) setHistory(loadGuestHistory());
      });
    }
    return () => {
      active = false;
    };
  }, [authenticated]);
  const recordSearch = useCallback(
    (entry: Omit<SearchHistoryEntry, "id" | "savedAt">) => {
      const nowIso = new Date().toISOString();
      const full: SearchHistoryEntry = {
        ...entry,
        id: `${entry.kind}:${entry.target.toLowerCase()}`,
        savedAt: nowIso,
      };
      if (history.optedOut) return;
      if (!authenticated) {
        setHistory((prev) => {
          const next: SearchHistoryState = {
            ...prev,
            recents: [
              full,
              ...prev.recents.filter((r) => r.id !== full.id),
            ].slice(0, 12),
            updatedAt: nowIso,
          };
          saveGuestHistory(next);
          return next;
        });
        return;
      }
      setHistory((prev) => ({
        ...prev,
        recents: [full, ...prev.recents.filter((r) => r.id !== full.id)].slice(
          0,
          12,
        ),
      }));
      void api<SearchHistoryState & { ok: boolean }>("/api/search/history", {
        action: "record",
        entry: full,
      })
        .then((res) => setHistory(res))
        .catch(() => {});
    },
    [authenticated, history.optedOut],
  );
  const mutateHistory = useCallback(
    async (
      action: "toggle-favorite" | "remove" | "clear" | "set-opt-out",
      payload: Record<string, unknown> = {},
    ) => {
      const nowIso = new Date().toISOString();
      if (!authenticated) {
        setHistory((prev) => {
          let recents = [...prev.recents];
          let favorites = [...prev.favorites];
          let optedOut = prev.optedOut;
          if (action === "toggle-favorite" && payload.entry) {
            const e = payload.entry as SearchHistoryEntry;
            favorites = favorites.some((f) => f.id === e.id)
              ? favorites.filter((f) => f.id !== e.id)
              : [e, ...favorites].slice(0, 12);
          } else if (action === "remove") {
            const eid = String(payload.id ?? "");
            recents = recents.filter((r) => r.id !== eid);
            favorites = favorites.filter((f) => f.id !== eid);
          } else if (action === "clear") {
            recents = [];
          } else if (action === "set-opt-out") {
            optedOut = Boolean(payload.optedOut);
            if (optedOut) recents = [];
          }
          const next = { recents, favorites, optedOut, updatedAt: nowIso };
          saveGuestHistory(next);
          return next;
        });
        return;
      }
      try {
        const res = await api<SearchHistoryState & { ok: boolean }>(
          "/api/search/history",
          { action, ...payload },
        );
        setHistory(res);
      } catch {
        /* Keep local view stable */
      }
    },
    [authenticated],
  );
  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    const load = () =>
      api<{ instruments: SearchableInstrument[] }>(
        "/api/x2/data?view=instruments",
      )
        .then((r) => {
          if (active && Array.isArray(r.instruments))
            setRegistry(r.instruments);
        })
        .catch(() => {});
    load();
    window.addEventListener("x2-data-updated", load);
    return () => {
      active = false;
      window.removeEventListener("x2-data-updated", load);
    };
  }, [authenticated]);
  const q = query.trim();
  const scope =
    !authenticated && ["groups", "souls"].includes(selectedScope)
      ? "all"
      : selectedScope;
  const shouldFetchAssets =
    focused &&
    q.length >= 2 &&
    !q.startsWith("@") &&
    !["bodies", "groups", "souls"].includes(scope);
  const remoteKey = shouldFetchAssets
    ? JSON.stringify([q, authenticated, retry])
    : "";
  const currentRemote = remoteKey && remote?.key === remoteKey ? remote : null;
  useEffect(() => {
    if (!remoteKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const payload = await api<{ instruments: SearchableInstrument[] }>(
          "/api/market/instruments?q=" + encodeURIComponent(q) + "&limit=20",
          undefined,
          { signal: controller.signal, timeoutMs: 3_500 },
        );
        if (!Array.isArray(payload?.instruments))
          throw new Error("Invalid instruments");
        if (!controller.signal.aborted) {
          setRemote({
            key: remoteKey,
            items: payload.instruments,
            failed: false,
          });
        }
      } catch {
        if (!controller.signal.aborted)
          setRemote({ key: remoteKey, items: [], failed: true });
      }
    }, 100);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [q, remoteKey]);
  const connectedIds = useMemo(() => {
    const set = new Set<string>();
    for (const item of [...(data?.quotes || []), ...(data?.yields || [])]) {
      set.add(item.id.toUpperCase());
    }
    const marketQuotes = (data as { marketQuotes?: { id: string }[] } | null)
      ?.marketQuotes;
    if (Array.isArray(marketQuotes)) {
      for (const mq of marketQuotes) set.add(mq.id.toUpperCase());
    }
    return set;
  }, [data]);
  const assets = useMemo(() => {
    if (
      !q ||
      q.startsWith("@") ||
      ["bodies", "groups", "souls"].includes(scope)
    ) {
      return [];
    }
    const livePoints: SearchableInstrument[] = [
      ...(data?.quotes || []),
      ...(data?.yields || []),
    ].map((x) => ({
      id: x.id,
      label: x.id.split(":")[1] ?? x.id,
      name: x.label,
      market: x.provider,
      assetClass: x.assetClass,
      currency: x.currency ?? undefined,
      availabilityState: "DATA_CONNECTED" as const,
    }));
    // Prefer server-verified live registry & prices; filter out stale/unpriced duplicate commodity or legacy IDs.
    const remoteItems = currentRemote?.items ?? [];
    const remoteIds = new Set(remoteItems.map((x) => x.id.toUpperCase()));
    const legacyFilteredX2 = X2_INSTRUMENTS.filter((x) => {
      const idU = x.id.toUpperCase();
      if (
        idU === "NSE:TATAMOTORS" ||
        idU === "MCX:GOLD" ||
        idU === "MCX:SILVER" ||
        idU === "MCX:CRUDEOIL" ||
        idU === "GLOBAL:CLF27"
      ) {
        return false;
      }
      if (remoteIds.has(idU)) return false;
      // Hide unpriced duplicate spot commodities when COMEX/NYMEX live futures already matched
      if (
        (idU === "GLOBAL:XAUUSD" ||
          idU === "GLOBAL:XAGUSD" ||
          idU === "GLOBAL:BRENT") &&
        (remoteIds.has("COMEX:GOLD") ||
          remoteIds.has("COMEX:SILVER") ||
          remoteIds.has("GLOBAL:CL"))
      ) {
        return false;
      }
      return true;
    });
    const combined: SearchableInstrument[] = [
      ...remoteItems,
      ...livePoints,
      ...(authenticated ? registry : []),
      ...legacyFilteredX2,
    ];
    const classFilter =
      scope === "stocks"
        ? "EQUITY"
        : scope === "indices"
          ? "INDEX"
          : scope === "futures"
            ? "FUTURE"
            : undefined;
    const ranked = searchCanonicalInstruments(q, combined, {
      limit: 12,
      assetClass: classFilter,
    });
    if (scope === "currencies") {
      return ranked.filter(
        (x) =>
          ["FX", "BOND_YIELD"].includes(
            (x.assetClass ?? x.segment ?? "").toUpperCase(),
          ) ||
          x.id.startsWith("ECB:") ||
          x.id.startsWith("UST:"),
      );
    }
    return ranked;
  }, [authenticated, currentRemote, data, q, registry, scope]);
  const cleanSocialQ = q.replace(/^@/, "").trim();
  const shouldFetchSocial =
    focused &&
    cleanSocialQ.length >= 1 &&
    SOCIAL_SCOPES.includes(scope) &&
    (authenticated || scope === "all" || scope === "bodies");
  const socialKind = scope === "all" && q.startsWith("@") ? "bodies" : scope;
  const socialKey = shouldFetchSocial
    ? JSON.stringify([socialKind, cleanSocialQ, authenticated, retry])
    : "";
  const currentSocial = socialKey && social?.key === socialKey ? social : null;
  const effectiveSocial = currentSocial?.items;
  useEffect(() => {
    if (!socialKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const wantsBodies = socialKind === "all" || socialKind === "bodies";
      const searchOptions = { signal: controller.signal, timeoutMs: 3_500 };
      const [publicSearch, privateSearch] = await Promise.allSettled([
        wantsBodies
          ? api<{ researchers: SocialResults["bodies"] }>(
              "/api/community/network?view=search&q=" +
                encodeURIComponent(cleanSocialQ),
              undefined,
              searchOptions,
            )
          : Promise.resolve(null),
        authenticated
          ? api<SocialResults>(
              "/api/x2/social?view=search&q=" +
                encodeURIComponent(cleanSocialQ) +
                "&kind=" +
                socialKind,
              undefined,
              searchOptions,
            )
          : Promise.resolve(null),
      ]);
      if (controller.signal.aborted) return;
      const publicResults =
        publicSearch.status === "fulfilled" ? publicSearch.value : null;
      const privateResults =
        privateSearch.status === "fulfilled" ? privateSearch.value : null;
      const publicBodies = Array.isArray(publicResults?.researchers)
        ? publicResults.researchers
        : [];
      const privateBodies = Array.isArray(privateResults?.bodies)
        ? privateResults.bodies
        : [];
      const bodyMap = new Map<string, SocialResults["bodies"][number]>();
      for (const body of [...publicBodies, ...privateBodies]) {
        bodyMap.set(body.handle.toLowerCase(), body);
      }
      setSocial({
        key: socialKey,
        items: {
          bodies: [...bodyMap.values()],
          groups: privateResults?.groups ?? [],
          souls: privateResults?.souls ?? [],
          callerHasBody: privateResults?.callerHasBody,
        },
        failed:
          (wantsBodies && !Array.isArray(publicResults?.researchers)) ||
          (authenticated && privateSearch.status === "rejected"),
      });
    }, 110);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [authenticated, cleanSocialQ, socialKey, socialKind]);
  const pending = Boolean(
    (remoteKey && !currentRemote) || (socialKey && !currentSocial),
  );
  const failed = currentRemote?.failed || currentSocial?.failed;
  const showResults = focused && Boolean(q);
  const openAssetResult = useCallback(
    (id: string, label: string) => {
      recordSearch({ kind: "ASSET", target: id, label });
      onAsset(id);
      setQuery("");
      setFocused(false);
    },
    [onAsset, recordSearch],
  );
  const openCommunityResult = useCallback(
    (
      kind: "BODY" | "GROUP" | "SOUL" | "QUERY",
      target: string,
      label: string,
    ) => {
      recordSearch({ kind, target, label });
      onCommunity(target);
      setQuery("");
      setFocused(false);
    },
    [onCommunity, recordSearch],
  );
  const runHistoryEntry = (entry: SearchHistoryEntry) => {
    if (entry.kind === "ASSET") {
      openAssetResult(entry.target, entry.label);
    } else {
      openCommunityResult(entry.kind, entry.target, entry.label);
    }
  };
  const remoteQuoteMap = useMemo(() => {
    const map = new Map<string, SearchQuoteSnapshot>();
    for (const item of currentRemote?.items ?? []) {
      if (item.quote && Number.isFinite(item.quote.price)) {
        map.set(item.id.toUpperCase(), item.quote);
      }
    }
    return map;
  }, [currentRemote]);
  function availabilityLabel(item: SearchableInstrument): string {
    const id = item.id.toUpperCase();
    const live = remoteQuoteMap.get(id);
    if (live) {
      const sym =
        live.currency === "USD" ? "$" : item.assetClass === "INDEX" ? "" : "₹";
      const priceText = `${sym}${live.price.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      const pctText =
        live.changePct !== null && Number.isFinite(live.changePct)
          ? ` (${live.changePct >= 0 ? "+" : ""}${live.changePct.toFixed(2)}%)`
          : "";
      return `${priceText}${pctText}`;
    }
    if (
      connectedIds.has(id) ||
      id.startsWith("ECB:") ||
      id.startsWith("UST:")
    ) {
      return "Daily reference";
    }
    return "Market data";
  }
  const totalCount =
    assets.length +
    (effectiveSocial?.bodies.length ?? 0) +
    (effectiveSocial?.groups.length ?? 0) +
    (effectiveSocial?.souls.length ?? 0);
  const favIds = useMemo(
    () => new Set(history.favorites.map((f) => f.id)),
    [history.favorites],
  );
  const showHistoryDropdown =
    focused &&
    !q &&
    (history.favorites.length > 0 ||
      history.recents.length > 0 ||
      history.optedOut);
  const portalRef = useRef<HTMLDivElement>(null);
  const [portalStyle, setPortalStyle] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const portalOpen = showHistoryDropdown || showResults;
  const updatePortalPosition = useCallback(() => {
    const anchor = containerRef.current;
    if (!anchor || typeof window === "undefined") return;
    const rect = anchor.getBoundingClientRect();
    const margin = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const desiredWidth = Math.min(Math.max(rect.width, 320), vw - margin * 2);
    const left = Math.max(
      margin,
      Math.min(rect.left, vw - desiredWidth - margin),
    );
    const top = Math.max(margin, rect.bottom + 8);
    const maxHeight = Math.max(200, Math.min(480, vh - top - 16));
    setPortalStyle({ top, left, width: desiredWidth, maxHeight });
  }, []);
  useEffect(() => {
    if (!portalOpen) return;
    queueMicrotask(updatePortalPosition);
    const onResizeOrScroll = () => updatePortalPosition();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (
        containerRef.current?.contains(target) ||
        portalRef.current?.contains(target)
      ) {
        return;
      }
      setFocused(false);
    };
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [portalOpen, updatePortalPosition]);
  const handleDropdownKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === "Escape" && focused) {
        event.preventDefault();
        inputRef.current?.focus();
        setFocused(false);
        return;
      }
      if (
        !showResults ||
        (event.key !== "ArrowDown" && event.key !== "ArrowUp")
      ) {
        return;
      }
      const root = portalRef.current ?? containerRef.current;
      if (!root) return;
      const results = Array.from(
        root.querySelectorAll<HTMLButtonElement>(".x2-search-result"),
      );
      const index = results.indexOf(event.target as HTMLButtonElement);
      if (event.target !== inputRef.current && index === -1) return;
      if (!results.length) return;
      event.preventDefault();
      const next =
        event.key === "ArrowDown"
          ? index + 1
          : index === -1
            ? results.length - 1
            : index - 1;
      (results[next] ?? inputRef.current)?.focus();
    },
    [focused, showResults],
  );
  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
        setFocused(true);
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, []);
  return (
    <div
      className="x2-omnisearch"
      ref={containerRef}
      onBlur={(event) => {
        const nextFocus = event.relatedTarget as Node | null;
        if (
          nextFocus &&
          (event.currentTarget.contains(nextFocus) ||
            portalRef.current?.contains(nextFocus))
        ) {
          return;
        }
        setFocused(false);
      }}
      onKeyDown={handleDropdownKeyDown}
    >
      <Search size={18} aria-hidden="true" />
      <input
        ref={inputRef}
        id="ss-universal-search"
        name="q"
        aria-label="Search Nifty 50, setups, or @handles"
        aria-controls={showResults ? resultsId : undefined}
        placeholder="Search Nifty 50, setups, @handles…"
        type="search"
        autoComplete="off"
        value={query}
        onFocus={() => setFocused(true)}
        onClick={() => setFocused(true)}
        onChange={(e) => {
          setFocused(true);
          setQuery(e.target.value);
        }}
      />
      {!q && (
        <kbd className="ve-cmdk-badge" aria-hidden="true">
          ⌘K
        </kbd>
      )}
      {q && (
        <button
          className="x2-search-clear"
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setQuery("");
            inputRef.current?.focus();
          }}
        >
          <X size={16} />
        </button>
      )}
      {/* [11] Smart Search History & Pinned Favorites portaled to body for zero clipping */}
      {showHistoryDropdown &&
        typeof document !== "undefined" &&
        portalStyle &&
        createPortal(
          <div
            ref={portalRef}
            data-search-portal="true"
            className="x2-search-results ve-search-portal ve-dark-scroll"
            role="region"
            aria-label="Recent searches and favorites"
            style={{
              position: "fixed",
              top: portalStyle.top,
              left: portalStyle.left,
              width: portalStyle.width,
              maxHeight: portalStyle.maxHeight,
              zIndex: 120,
            }}
            onKeyDown={handleDropdownKeyDown}
            onBlur={(event) => {
              const nextFocus = event.relatedTarget as Node | null;
              if (
                nextFocus &&
                (containerRef.current?.contains(nextFocus) ||
                  portalRef.current?.contains(nextFocus))
              ) {
                return;
              }
              setFocused(false);
            }}
          >
          {history.favorites.length > 0 && (
            <div>
              <div className="x52-search-history-head">
                <span>Pinned Favorites</span>
              </div>
              {history.favorites.map((entry) => (
                <div key={`fav-${entry.id}`} className="x52-search-history-row">
                  <button
                    type="button"
                    className="x52-search-history-btn"
                    onClick={() => runHistoryEntry(entry)}
                  >
                    <Star size={14} className="is-fav" />
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      <strong>{entry.label}</strong>{" "}
                      <small className="x1-caption">{entry.target}</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="x52-search-icon-mini is-fav"
                    aria-label={`Unpin ${entry.label}`}
                    onClick={() =>
                      void mutateHistory("toggle-favorite", { entry })
                    }
                  >
                    <Star size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {!history.optedOut && history.recents.length > 0 && (
            <div>
              <div className="x52-search-history-head">
                <span>Recent Searches</span>
                <button
                  type="button"
                  className="x1-text-button"
                  onClick={() => void mutateHistory("clear")}
                >
                  Clear recents
                </button>
              </div>
              {history.recents.slice(0, 6).map((entry) => {
                const isFav = favIds.has(entry.id);
                return (
                  <div
                    key={`rec-${entry.id}`}
                    className="x52-search-history-row"
                  >
                    <button
                      type="button"
                      className="x52-search-history-btn"
                      onClick={() => runHistoryEntry(entry)}
                    >
                      <Clock size={14} />
                      <span
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        <strong>{entry.label}</strong>{" "}
                        <small className="x1-caption">{entry.target}</small>
                      </span>
                    </button>
                    <button
                      type="button"
                      className={
                        "x52-search-icon-mini" + (isFav ? " is-fav" : "")
                      }
                      aria-label={
                        isFav
                          ? `Unpin ${entry.label}`
                          : `Pin ${entry.label} as favorite`
                      }
                      onClick={() =>
                        void mutateHistory("toggle-favorite", { entry })
                      }
                    >
                      <Star size={14} />
                    </button>
                    <button
                      type="button"
                      className="x52-search-icon-mini"
                      aria-label={`Remove ${entry.label} from recents`}
                      onClick={() =>
                        void mutateHistory("remove", { id: entry.id })
                      }
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          <div
            className="x52-search-history-head"
            style={{
              borderTop: "1px solid var(--x51-hairline)",
              paddingTop: 8,
            }}
          >
            <span>
              {history.optedOut
                ? "Search history paused"
                : authenticated
                  ? "Private to your account"
                  : "Stored locally on this device"}
            </span>
            <button
              type="button"
              className="x1-text-button"
              onClick={() =>
                void mutateHistory("set-opt-out", {
                  optedOut: !history.optedOut,
                })
              }
            >
              {history.optedOut ? "Resume history" : "Pause history"}
            </button>
          </div>
          </div>,
          document.body,
        )}
      {showResults &&
        typeof document !== "undefined" &&
        portalStyle &&
        createPortal(
          <div
            ref={portalRef}
            data-search-portal="true"
            className="x2-search-results ve-search-portal ve-dark-scroll"
            id={resultsId}
            role="region"
            aria-label="Universal search results"
            style={{
              position: "fixed",
              top: portalStyle.top,
              left: portalStyle.left,
              width: portalStyle.width,
              maxHeight: portalStyle.maxHeight,
              zIndex: 120,
            }}
            onKeyDown={handleDropdownKeyDown}
            onBlur={(event) => {
              const nextFocus = event.relatedTarget as Node | null;
              if (
                nextFocus &&
                (containerRef.current?.contains(nextFocus) ||
                  portalRef.current?.contains(nextFocus))
              ) {
                return;
              }
              setFocused(false);
            }}
          >
          <div className="x2-scope">
            <span>
              {totalCount} {totalCount === 1 ? "match" : "matches"}
            </span>
            <select
              aria-label="Search scope"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            >
              {SCOPE_OPTIONS.filter(
                (x) => authenticated || !["groups", "souls"].includes(x.id),
              ).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </div>
          {assets.map((x) => {
            const marketBadge = (
              x.market ??
              x.exchange ??
              x.id.split(":")[0] ??
              "ASSET"
            ).toUpperCase();
            const entryId = `ASSET:${x.id.toLowerCase()}`;
            const isFav = favIds.has(entryId);
            return (
              <div key={x.id} className="x2-search-result-row">
                <button
                  className="x2-search-result"
                  type="button"
                  onClick={() => openAssetResult(x.id, x.name)}
                >
                  <span>
                    <strong>{x.name}</strong>
                    <small>
                      {x.id} · {marketBadge} · {availabilityLabel(x)}
                    </small>
                  </span>
                  <ArrowUpRight size={14} />
                </button>
                <button
                  type="button"
                  className={"x52-search-icon-mini" + (isFav ? " is-fav" : "")}
                  aria-label={isFav ? `Unpin ${x.name}` : `Pin ${x.name}`}
                  onClick={() =>
                    void mutateHistory("toggle-favorite", {
                      entry: {
                        id: entryId,
                        kind: "ASSET",
                        target: x.id,
                        label: x.name,
                        savedAt: new Date().toISOString(),
                      },
                    })
                  }
                >
                  <Star size={14} />
                </button>
              </div>
            );
          })}
          {effectiveSocial?.bodies.map((x) => (
            <button
              key={x.handle}
              className="x2-search-result"
              type="button"
              onClick={() =>
                openCommunityResult("BODY", "@" + x.handle, "@" + x.handle)
              }
            >
              <span>
                <strong>@{x.handle}</strong>
                <small>{x.displayName} · Researcher</small>
              </span>
              <ArrowUpRight size={14} />
            </button>
          ))}
          {effectiveSocial?.groups.map((x) => (
            <button
              key={x.id}
              className="x2-search-result"
              type="button"
              onClick={() => openCommunityResult("GROUP", x.name, x.name)}
            >
              <span>
                <strong>{x.name}</strong>
                <small>Research Room</small>
              </span>
              <ArrowUpRight size={14} />
            </button>
          ))}
          {effectiveSocial?.souls.map((x) => (
            <button
              key={x.id}
              className="x2-search-result"
              type="button"
              onClick={() => openCommunityResult("SOUL", x.title, x.title)}
            >
              <span>
                <strong>{x.title}</strong>
                <small>Shared Soul</small>
              </span>
              <ArrowUpRight size={14} />
            </button>
          ))}
          {authenticated &&
            effectiveSocial?.callerHasBody === false &&
            ["groups", "souls"].includes(scope) && (
              <button
                className="x2-search-result"
                type="button"
                onClick={() => openCommunityResult("QUERY", q, q)}
              >
                <span>
                  <strong>Choose a @handle to search private Rooms</strong>
                  <small>Set your @handle in Edit Profile settings.</small>
                </span>
                <UserPlus size={14} />
              </button>
            )}
          {pending && totalCount === 0 && <p role="status">Searching…</p>}
          {failed && (
            <div className="x2-search-recovery">
              <p role="status">
                {currentRemote?.failed && currentSocial?.failed
                  ? "Online search is temporarily unavailable."
                  : currentRemote?.failed
                    ? "Online market search is temporarily unavailable."
                    : "Some community search results may be unavailable."}
              </p>
              <button
                type="button"
                onClick={() => {
                  inputRef.current?.focus();
                  setRetry((attempt) => attempt + 1);
                }}
              >
                Retry
              </button>
            </div>
          )}
          {!pending && !failed && totalCount === 0 && (
            <p role="status">No results found</p>
          )}
          </div>,
          document.body,
        )}
    </div>
  );
}
