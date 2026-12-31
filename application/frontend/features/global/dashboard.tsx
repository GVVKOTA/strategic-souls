"use client";
import "./data.css";
import "../graveyard/graveyard.css";
import Link from "next/link";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Plus,
  Search,
  Trash2,
  MoveUp,
  MoveDown,
  RefreshCw,
  Star,
  Bell,
  Edit3,
  X,
} from "lucide-react";
import { resolvePortfolioBackdropPreset } from "../../../backend/services/profile/banners";
import type {
  PortfolioBackdropSettings,
  UserProfileSnapshot,
} from "../../../backend/services/profile/profile";
import {
  X2_INSTRUMENTS,
  registryInstrument,
  searchCanonicalInstruments,
} from "../../../backend/services/market-data/instrument-registry";
import { INSTRUMENTS } from "../../../backend/services/market-data/instruments";
import type { MarketSnapshot } from "../../../backend/services/market-data/market-data";
import { CURRENCIES } from "../../../backend/engines/portfolio";
import { xirr } from "../../../backend/engines/math";
import {
  Panel,
  Empty,
  SourceLink,
  Modal,
  WorkspaceSkeleton,
  api,
  number,
  formatQuantity,
  formatCurrency,
  moment,
  type WorkspaceState,
  type Notice,
} from "../../components/workspace/shared";
import {
  IconPortfolio,
  IconWatchlist,
} from "../../components/workspace/ss-icons";
import { triggerGoFeedback } from "../../components/workspace/go-feedback";
import { useAssetCatalog } from "../../components/workspace/asset-picker";
import type {
  GlobalView,
  IntelligenceSubView,
} from "../../components/workspace/global-menu";
import MarketOverviewGrid from "./market-grid";
import EconomicCalendar, {
  type EconomicEventChartContext,
} from "./economic-calendar";
import PortfolioAllocation from "./portfolio-allocation";
import PortfolioRiskPanel from "./portfolio-risk-panel";
import MarketIntelligenceNews from "./market-intelligence";
import SectorExplorer from "./sector-explorer";
import DailyMarketPulse from "./daily-pulse";
import StrategicGlobe from "./strategic-globe";
import type {
  CountryProfile,
  DailyBriefingItem,
  NaturalHazardEvent,
  NewsArticle,
  OfficialAgencyPortal,
} from "../../../backend/services/intelligence/news-and-disasters";
import type { GeopoliticalExposurePathway } from "../../../backend/services/market-data/sectors-and-ecosystem";
import type { WatchRegionsState } from "../../../backend/services/user/preferences-store";
type IntelligenceApiPayload = {
  asOfUTC: string;
  news: {
    status: "CONNECTED" | "NOT_CONNECTED" | "UNAVAILABLE";
    providerName: string;
    fetchedAtUTC: string;
    articles: NewsArticle[];
    officialPortals: readonly OfficialAgencyPortal[];
    note: string;
  };
  hazards: {
    events: NaturalHazardEvent[];
    usgsStatus: "CONNECTED" | "UNAVAILABLE";
    eonetStatus: "CONNECTED" | "UNAVAILABLE";
    fetchedAtUTC: string;
  };
  briefing: {
    asOfUTC: string;
    items: DailyBriefingItem[];
    emptyMessage: string;
  };
  countries: readonly CountryProfile[];
  geopoliticsPathways: readonly GeopoliticalExposurePathway[];
  watchRegions: WatchRegionsState | null;
};
const AssetTerminal = lazy(() => import("./asset-terminal"));
const PriceAlerts = lazy(() => import("./price-alerts"));
const NiftyMarketTable = lazy(() => import("./nifty-market-table"));
type Props = {
  data: MarketSnapshot | null;
  workspace: WorkspaceState | null;
  authenticated?: boolean;
  onRequireAuth?: () => void;
  reload: () => Promise<void>;
  notify: Notice;
  analyze: (
    formula?: string,
    instrumentId?: string,
    universePreset?:
      | "INDIAN_EQUITIES"
      | "MCX_FUTURES"
      | "MY_WATCHLIST"
      | "ECB_DAILY"
      | "CUSTOM_CSV",
    watchlistId?: string,
    sectorFilter?: string,
  ) => void;
  openAsset: (id: string, panel?: "alerts") => void;
  openEventChart?: (ctx: EconomicEventChartContext) => void;
  refreshData: () => void;
  refreshing?: boolean;
  globalView: GlobalView;
  onGlobalViewChange: (view: GlobalView, sub?: IntelligenceSubView) => void;
  intelligenceSubView: IntelligenceSubView;
  onIntelligenceSubViewChange: (sub: IntelligenceSubView) => void;
  onNavigate?: (
    view: "Global" | "Strategy" | "Workspace" | "Community",
  ) => void;
  earthQuality?: "auto" | "balanced" | "reduced";
  portfolioBackdrop?: PortfolioBackdropSettings;
  onProfileSynced?: (profile: UserProfileSnapshot) => void;
  selectedAlert?: string;
  selectedEvent?: string;
};
type ResearchQuote = {
  id: string;
  name: string;
  assetClass: string;
  currency: string;
  providerId: string;
  value: number;
  pctChange: number | null;
  changePct?: number | null;
  latestDate: string;
  quality: string;
  attribution: { label: string };
};
export function assetName(id: string, data: MarketSnapshot | null) {
  return (
    [...(data?.quotes || []), ...(data?.yields || [])].find((q) => q.id === id)
      ?.label ||
    registryInstrument(id)?.name ||
    INSTRUMENTS.find((q) => q.id === id)?.name ||
    id
  );
}
export function AssetDialog({
  id,
  data,
  authenticated = true,
  inWatchlist = false,
  watchlistBusy = false,
  onToggleWatchlist,
  eventContext = null,
  onSelectAsset,
  onRequireAuth,
  onClose,
  initialAlerts = false,
  analyze,
  notify,
}: {
  id: string;
  data: MarketSnapshot | null;
  authenticated?: boolean;
  inWatchlist?: boolean;
  watchlistBusy?: boolean;
  onToggleWatchlist?: (instrumentId: string) => void;
  eventContext?: EconomicEventChartContext | null;
  onSelectAsset?: (nextId: string) => void;
  onRequireAuth?: () => void;
  onClose: () => void;
  initialAlerts?: boolean;
  analyze: (formula?: string, instrumentId?: string) => void;
  notify: Notice;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [alertPanel, setAlertPanel] = useState(initialAlerts);
  const showAlertControl = authenticated && id.startsWith("NSE:");
  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheetRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      previousFocusRef.current?.focus?.();
    };
  }, [onClose]);
  return (
    <div
      className="ss-v31-asset-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={sheetRef}
        className="ss-v31-asset-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`${assetName(id, data)} research`}
        tabIndex={-1}
      >
        {showAlertControl && alertPanel && (
          <div className="x1-actions x1-asset-actions">
            <button
              type="button"
              className="x1-secondary"
              aria-expanded={alertPanel}
              onClick={() => setAlertPanel(false)}
            >
              <Bell size={16} aria-hidden="true" /> Back to chart
            </button>
            <button
              type="button"
              className="x1-icon-button"
              aria-label="Close asset research"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
        )}
        <Suspense
          fallback={
            <WorkspaceSkeleton
              label="Loading asset research terminal…"
              kind="terminal"
            />
          }
        >
          {showAlertControl && alertPanel ? (
            <PriceAlerts
              standalone
              instrument={id}
              openAsset={() => setAlertPanel(false)}
            />
          ) : (
            <AssetTerminal
              id={id}
              authenticated={authenticated}
              inWatchlist={inWatchlist}
              watchlistBusy={watchlistBusy}
              onToggleWatchlist={onToggleWatchlist}
              onOpenAlerts={
                showAlertControl ? () => setAlertPanel(true) : undefined
              }
              eventContext={eventContext}
              onSelectAsset={onSelectAsset}
              onRequireAuth={onRequireAuth}
              onClose={onClose}
              onAnalyze={analyze}
              notify={notify}
            />
          )}
        </Suspense>
      </div>
    </div>
  );
}
export default function Global({
  data,
  workspace,
  authenticated = true,
  onRequireAuth,
  reload,
  notify,
  analyze,
  openAsset,
  openEventChart,
  refreshData,
  refreshing = false,
  globalView,
  onGlobalViewChange,
  intelligenceSubView,
  onIntelligenceSubViewChange,
  onNavigate,
  earthQuality = "auto",
  portfolioBackdrop,
  onProfileSynced: _onProfileSynced,
  selectedAlert,
  selectedEvent,
}: Props) {
  void _onProfileSynced;
  const [listId, setListId] = useState(""),
    [search, setSearch] = useState(""),
    [edit, setEdit] = useState<
      "list" | "portfolio" | "transaction" | "rename" | null
    >(null),
    [busy, setBusy] = useState(false),
    [backdropDraft, setBackdropDraft] = useState<PortfolioBackdropSettings>(
      portfolioBackdrop ?? {
        presetId: "b01",
        position: "center",
        overlay: 0.72,
        blur: 4,
      },
    );
  useEffect(() => {
    if (!portfolioBackdrop) return;
    queueMicrotask(() => setBackdropDraft(portfolioBackdrop));
  }, [portfolioBackdrop]);
  const [intel, setIntel] = useState<IntelligenceApiPayload | null>(null);
  const [intelLoading, setIntelLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    queueMicrotask(() => {
      if (alive) setIntelLoading(true);
    });
    api<IntelligenceApiPayload>("/api/intelligence")
      .then((res) => {
        if (alive) setIntel(res);
      })
      .catch(() => {
        /* Fail quietly with component fallbacks */
      })
      .finally(() => {
        if (alive) setIntelLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [authenticated]);
  const lists = workspace?.records.filter((r) => r.kind === "watchlist") || [],
    activeList = lists.find((l) => l.id === listId) || lists[0],
    portfolios = workspace?.portfolios || [],
    [portfolioId, setPortfolioId] = useState("");
  const portfolio =
    portfolios.find((p) => p.id === portfolioId) || portfolios[0];
  const [editingTransaction, setEditingTransaction] = useState<
    WorkspaceState["transactions"][number] | null
  >(null);
  const [removeTransaction, setRemoveTransaction] = useState<
    WorkspaceState["transactions"][number] | null
  >(null);
  const [txSymbol, setTxSymbol] = useState("");
  const totalWatchlistItems = lists.reduce(
    (sum, l) => sum + (l.payload.items?.length ?? 0),
    0,
  );
  const [scopedQuotes, setScopedQuotes] = useState<ResearchQuote[]>([]);
  const [scopedQuotesLoading, setScopedQuotesLoading] = useState(false);
  const [scopedQuotesLoadedKey, setScopedQuotesLoadedKey] = useState("");
  const [scopedQuoteError, setScopedQuoteError] = useState("");
  const quoteKey = [
    ...new Set([
      ...(["DASHBOARD", "WATCHLISTS"].includes(globalView)
        ? (activeList?.payload.items ?? [])
        : []),
      ...(["DASHBOARD", "PORTFOLIO"].includes(globalView)
        ? (portfolio?.summary.holdings.map((holding) => holding.symbol) ?? [])
        : []),
    ]),
  ]
    .filter((id) => /^[A-Z0-9]+:[A-Z0-9._&^-]{1,60}$/.test(id))
    .sort()
    .join(",");
  const quotesHydrating = Boolean(
    authenticated &&
    quoteKey &&
    (scopedQuotesLoading || refreshing || scopedQuotesLoadedKey !== quoteKey),
  );
  const marketAsOf = data?.asOf;
  useEffect(() => {
    if (!authenticated || !quoteKey || refreshing) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) setScopedQuotesLoading(true);
    });
    const ids = quoteKey.split(",");
    const fetchChunk = (start: number) =>
      api<{ quotes: ResearchQuote[] }>(
        "/api/market/quote?" +
          new URLSearchParams({
            scope: "shared",
            ids: ids.slice(start, start + 50).join(","),
          }),
        undefined,
        { signal: controller.signal },
      );
    void Promise.all(
      Array.from({ length: Math.ceil(ids.length / 50) }, (_, index) =>
        fetchChunk(index * 50),
      ),
    )
      .then((responses) => {
        if (!controller.signal.aborted) {
          const fresh = responses.flatMap((response) => response.quotes ?? []);
          if (fresh.length > 0) setScopedQuotes(fresh);
          setScopedQuoteError("");
        }
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) {
          setScopedQuoteError(err.message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setScopedQuotesLoading(false);
          setScopedQuotesLoadedKey(quoteKey);
        }
      });
    return () => controller.abort();
  }, [authenticated, quoteKey, refreshing, marketAsOf]);
  const quotes = new Map<string, ResearchQuote>();
  for (const quote of authenticated ? scopedQuotes : []) {
    quotes.set(quote.id, quote);
    quotes.set(quote.id.toUpperCase(), quote);
  }
  const openHoldings = (portfolio?.summary.holdings ?? []).filter(
    (holding) => holding.quantity > 0,
  );
  const marks = new Map(
    openHoldings.flatMap((holding) => {
      const symU = holding.symbol.trim().toUpperCase();
      const q =
        quotes.get(holding.symbol) ??
        quotes.get(symU) ??
        (symU === "NSE:TATAMOTORS" ? quotes.get("NSE:TMPV") : undefined);
      const validQuality =
        q?.quality === "VERIFIED_REAL_DELAYED" ||
        q?.quality === "MARKET_CLOSED_LAST" ||
        q?.quality === "PUBLISHED_EOD" ||
        q?.quality === "REAL_BUT_STALE";
      const price =
        q &&
        typeof q.value === "number" &&
        Number.isFinite(q.value) &&
        q.value > 0
          ? q.value
          : null;
      const sameCurrency =
        !q?.currency || q.currency === (portfolio?.payload.currency || "INR");
      return q && price !== null && validQuality && sameCurrency
        ? [
            [
              holding.symbol,
              {
                quote: q,
                value: holding.quantity * price,
                basis: holding.basis,
              },
            ] as const,
          ]
        : [];
    }),
  );
  const markDate = [...marks.values()]
    .map(({ quote }) => quote.latestDate)
    .filter(Boolean)
    .sort()
    .at(-1);
  const todayIstDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
  }).format(new Date());
  const matchedTodayIds = new Set<string>();
  for (const scan of workspace?.scans ?? []) {
    const scanAt = scan.created_at ?? scan.payload?.results?.asOf ?? "";
    const scanMs = Date.parse(scanAt);
    const scanIst = Number.isFinite(scanMs)
      ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
          new Date(scanMs),
        )
      : "";
    if (scanIst !== todayIstDay) continue;
    for (const row of scan.payload?.results?.results ?? []) {
      if (row.status === "PASS" && row.instrumentId) {
        matchedTodayIds.add(row.instrumentId.toUpperCase());
      }
    }
  }
  const markedValue = [...marks.values()].reduce(
    (sum, mark) => sum + mark.value,
    0,
  );
  const markedBasis = [...marks.values()].reduce(
    (sum, mark) => sum + mark.basis,
    0,
  );
  const terminalValue =
    marks.size &&
    marks.size === openHoldings.length &&
    portfolio!.summary.cash >= 0
      ? markedValue + portfolio!.summary.cash
      : null;
  const ledger =
    workspace?.transactions.filter(
      (entry) => entry.portfolio_id === portfolio?.id,
    ) ?? [];
  const externalFlows = ledger.flatMap(({ payload }) =>
    payload.kind === "DEPOSIT" || payload.kind === "WITHDRAWAL"
      ? [
          {
            date: payload.date,
            amount: payload.kind === "DEPOSIT" ? -payload.price : payload.price,
          },
        ]
      : [],
  );
  const funded = -externalFlows.reduce((sum, flow) => sum + flow.amount, 0);
  const eligiblePerformance =
    globalView === "PORTFOLIO" &&
    terminalValue !== null &&
    markDate &&
    ledger.every(({ payload }) => payload.date <= markDate);
  let annualized: number | null = null;
  if (
    eligiblePerformance &&
    externalFlows.length &&
    funded > 0 &&
    terminalValue > 0
  ) {
    try {
      annualized =
        xirr([...externalFlows, { date: markDate!, amount: terminalValue }])
          .rate * 100;
    } catch {
      /* XIRR is unavailable for unsupported or ambiguous cash-flow roots. */
    }
  }
  const { instruments: catalog } = useAssetCatalog(
    !!authenticated &&
      (globalView === "WATCHLISTS" || globalView === "PORTFOLIO" || !!edit),
  );
  const registry = useMemo(
    () => [
      ...(authenticated ? catalog : []).map((i) => ({
        id: i.id,
        name: i.name,
        label: i.label ?? i.id,
        kind: i.assetClass ?? "",
        assetClass: i.assetClass ?? "",
        market: i.market,
        sector: i.sector,
        aliases: i.aliases,
      })),
      ...[...(data?.quotes || []), ...(data?.yields || [])].map((q) => ({
        id: q.id,
        label: q.id.split(":")[1] ?? q.id,
        name: q.label,
        kind: q.assetClass,
        assetClass: q.assetClass,
        market: q.provider,
        aliases: [q.label],
      })),
      ...X2_INSTRUMENTS.map((i) => ({
        id: i.id,
        label: i.label,
        name: i.name,
        kind: i.assetClass,
        assetClass: i.assetClass,
        market: i.market,
        aliases: i.aliases,
        sector: i.sector,
      })),
    ],
    [data, authenticated, catalog],
  );
  const [dirCategory, setDirCategory] = useState<
    "INDIA_EQUITY" | "INDICES" | "FX_MACRO"
  >("INDIA_EQUITY");
  const classifyDirectoryItem = (item: {
    id: string;
    kind?: string;
    assetClass?: string;
    market?: string;
  }): "INDIA_EQUITY" | "INDICES" | "FX_MACRO" => {
    const idU = item.id.toUpperCase();
    const cls = `${item.assetClass ?? ""} ${item.kind ?? ""}`.toUpperCase();
    if (
      idU.startsWith("ECB:") ||
      idU.startsWith("UST:") ||
      idU.startsWith("FX:") ||
      /FX|CURRENCY|FOREX|YIELD|TREASURY|BOND|RATE|MACRO|COMMODITY|GOLD|CRUDE|SILVER/.test(
        cls,
      ) ||
      idU.startsWith("MCX:")
    ) {
      return "FX_MACRO";
    }
    if (
      /INDEX|INDICES|ETF/.test(cls) ||
      idU === "NSE:NIFTY" ||
      idU === "BSE:SENSEX" ||
      idU === "NSE:BANKNIFTY" ||
      idU === "NSE:MIDCPNIFTY" ||
      idU.startsWith("INDEX:")
    ) {
      return "INDICES";
    }
    if (idU.startsWith("NSE:") || idU.startsWith("BSE:")) {
      return "INDIA_EQUITY";
    }
    return "FX_MACRO";
  };
  const filtered = useMemo(() => {
    const categoryPool = registry.filter(
      (item) => classifyDirectoryItem(item) === dirCategory,
    );
    const trimmed = search.trim();
    if (!trimmed) {
      const seen = new Set<string>();
      const deduped: typeof categoryPool = [];
      for (const item of categoryPool) {
        const key = item.id.toUpperCase();
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(item);
      }
      return deduped.slice(0, 40);
    }
    const inCategory = searchCanonicalInstruments(trimmed, categoryPool, {
      limit: 40,
    });
    if (inCategory.length > 0) return inCategory;
    return searchCanonicalInstruments(trimmed, registry, { limit: 40 });
  }, [registry, search, dirCategory]);
  const [txDefaultKind, setTxDefaultKind] = useState<string>("BUY");
  const [txQuantity, setTxQuantity] = useState<string>("");
  const [txPrice, setTxPrice] = useState<string>("");
  const [txFees, setTxFees] = useState<string>("0");
  const [txDate, setTxDate] = useState<string>("");
  const [txErrors, setTxErrors] = useState<Record<string, string>>({});
  const [txPickerOpen, setTxPickerOpen] = useState(false);
  const formatWatchlistDate = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return "—";
    const datePart = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
    if (datePart) {
      const year = Number(datePart[1]);
      const month = Number(datePart[2]) - 1;
      const day = Number(datePart[3]);
      const utcDate = new Date(Date.UTC(year, month, day));
      if (!Number.isNaN(utcDate.getTime())) {
        return new Intl.DateTimeFormat("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        }).format(utcDate);
      }
    }
    const parsedMs = Date.parse(trimmed);
    if (Number.isFinite(parsedMs)) {
      return new Intl.DateTimeFormat("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      }).format(new Date(parsedMs));
    }
    return trimmed;
  };
  const todayIstIso = () =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
      new Date(),
    );
  const txSymbolMatches = useMemo(() => {
    const q = txSymbol.trim();
    return catalog.length > 0
      ? searchCanonicalInstruments(q, catalog, { limit: 8 })
      : searchCanonicalInstruments(q, X2_INSTRUMENTS, { limit: 8 });
  }, [txSymbol, catalog]);
  const [welcomeDismissed, setWelcomeDismissed] = useState<boolean>(() => {
    try {
      return (
        typeof window !== "undefined" &&
        window.localStorage.getItem("ss-v3-welcome-dismissed") === "1"
      );
    } catch {
      return false;
    }
  });
  const pendingWrite = useRef<{ signature: string; id: string } | null>(null);
  const [activeTheses, setActiveTheses] = useState<
    Record<
      string,
      {
        scan_id: string;
        symbol: string;
        thesis_status: "OPEN" | "INVALIDATED";
        setup_tag: string | null;
      }
    >
  >({});
  useEffect(() => {
    if (!authenticated) return;
    const ctrl = new AbortController();
    void fetch("/api/graveyard/overview?summary=1", {
      credentials: "same-origin",
      signal: ctrl.signal,
    })
      .then(async (res) => {
        if (!res.ok) return;
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          active_theses_by_symbol?: Record<
            string,
            {
              scan_id: string;
              symbol: string;
              thesis_status: "OPEN" | "INVALIDATED";
              setup_tag: string | null;
            }
          >;
        } | null;
        if (!ctrl.signal.aborted && json?.ok && json.active_theses_by_symbol) {
          setActiveTheses(json.active_theses_by_symbol);
        }
      })
      .catch((err) => {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
        setScopedQuoteError((prev) =>
          prev || "Could not load active thesis markers from Graveyard.",
        );
      });
    return () => ctrl.abort();
  }, [authenticated]);
  const visibleTheses = authenticated ? activeTheses : {};
  const openEditor = (
    kind: "list" | "portfolio" | "transaction" | "rename",
    defaultTxKind = "BUY",
  ) => {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    if (kind === "transaction") {
      setTxDefaultKind(defaultTxKind);
      setEditingTransaction(null);
      setTxSymbol("");
      setTxQuantity(
        defaultTxKind === "DEPOSIT" || defaultTxKind === "WITHDRAWAL"
          ? "0"
          : "",
      );
      setTxPrice("");
      setTxFees("0");
      setTxDate(todayIstIso());
      setTxErrors({});
      setTxPickerOpen(false);
    }
    setEdit(kind);
  };
  async function mutate(input: Record<string, unknown>) {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    if (input.requestId) {
      const signature = JSON.stringify({ ...input, requestId: undefined });
      if (pendingWrite.current?.signature !== signature)
        pendingWrite.current = { signature, id: String(input.requestId) };
      input = { ...input, requestId: pendingWrite.current.id };
    }
    setBusy(true);
    try {
      await api("/api/x1/workspace", input);
      await reload();
      pendingWrite.current = null;
      const action = String(input.action ?? "");
      const goLabel =
        action === "transaction"
          ? "Transaction saved"
          : action === "create-portfolio"
            ? "Portfolio created"
            : action === "list-items"
              ? "Watchlist updated"
              : action === "create-list"
                ? "Watchlist created"
                : "Workspace updated";
      triggerGoFeedback(
        goLabel,
        `workspace-${action}-${crypto.randomUUID()}`,
        action === "list-items",
      );
      notify("Saved to your private workspace.");
      setEdit(null);
      setRemoveTransaction(null);
    } catch (e) {
      notify((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  const updateItems = (items: string[]) =>
    activeList &&
    mutate({
      action: "list-items",
      id: activeList.id,
      version: activeList.version,
      items,
    });
  const focusedHeaderTitle: Record<Exclude<GlobalView, "DASHBOARD">, string> = {
    INTELLIGENCE:
      intelligenceSubView === "CALENDAR"
        ? "Economic Calendar"
        : intelligenceSubView === "MARKET_VOX"
          ? "Market Vox"
          : "Market Intelligence",
    HEATMAP: "Sector Heatmap",
    GLOBE_FOCUS: "Strategic Globe",
    PORTFOLIO: "My Portfolio",
    WATCHLISTS: "Watchlists",
    MARKET_EXPLORER: "Market Explorer",
    COMPARE: "Asset Comparison",
    MOVERS: "Market Movers & Breadth",
    PRICE_ALERTS: "Price Alerts",
  };
  return (
    <>
      {globalView !== "DASHBOARD" && (
        <header className="x53-focused-bar">
          <div className="x53-focused-bar-left">
            <button
              type="button"
              className="x1-secondary x53-back-btn"
              onClick={() => onGlobalViewChange("DASHBOARD")}
            >
              <ArrowLeft size={15} aria-hidden="true" />
              <span>Back to Dashboard</span>
            </button>
            <h1 className="x53-focused-title">
              {focusedHeaderTitle[globalView]}
            </h1>
          </div>
          <div className="x1-actions" style={{ gap: 6 }}>
            <button
              type="button"
              className="x1-secondary"
              style={{ minHeight: 38, fontSize: "0.82rem" }}
              onClick={refreshData}
              disabled={refreshing}
              aria-busy={refreshing}
            >
              <RefreshCw size={14} />
              <span>{refreshing ? "Refreshing…" : "Refresh"}</span>
            </button>
            {globalView === "MARKET_EXPLORER" && onNavigate && (
              <button
                type="button"
                className="x51-accent-btn"
                style={{ minHeight: 38, fontSize: "0.82rem" }}
                onClick={() => onNavigate("Strategy")}
              >
                <span>Soul Scan</span>
                <ArrowRight size={14} />
              </button>
            )}
          </div>
        </header>
      )}
      {/* MAIN GLOBAL OVERVIEW — STRICTLY 4 CONTENT BLOCKS (X5.3 Section 02):
          A. Centered "Strategic Dashboard" + 8 Market Cards
          B. My Portfolio & Watchlist (compact overview; details on click)
          C. Strategic Globe
          D. Redesigned Economic Calendar (at very bottom) */}
      {globalView === "DASHBOARD" && (
        <div className="x53-dashboard-stack" data-global-layout="x53-4-blocks">
          {/* BLOCK A: Centered "Strategic Dashboard" + 8 Market Tiles */}
          <MarketOverviewGrid
            authenticated={authenticated}
            onOpenAsset={openAsset}
            onRequireAuth={onRequireAuth}
            onOpenStrategyScan={() => onNavigate?.("Strategy")}
            onLaunchPulseScan={(formula) => analyze(formula)}
            onCelebration={(label, mutationId) =>
              triggerGoFeedback(label, mutationId)
            }
            notify={notify}
          />
          <section
            className="x53-pw-section"
            aria-labelledby="x53-portfolio-heading"
          >
            {/* Optional first-use checklist within the personal workspace block */}
            {authenticated &&
              !welcomeDismissed &&
              ((workspace?.scans.length ?? 0) === 0 ||
                totalWatchlistItems === 0 ||
                !portfolio) && (
                <details
                  className="ss-v3-welcome-card"
                  aria-label="Getting started checklist"
                >
                  <summary className="x11-welcome-summary">
                    Start with Strategic Souls
                  </summary>
                  <div className="ss-v3-welcome-head">
                    <div>
                      <p className="x1-caption" style={{ margin: 0 }}>
                        Three quick steps to set up your private research
                        workspace.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="x1-icon-button"
                      aria-label="Dismiss getting started checklist"
                      onClick={() => {
                        setWelcomeDismissed(true);
                        try {
                          window.localStorage.setItem(
                            "ss-v3-welcome-dismissed",
                            "1",
                          );
                        } catch {
                          /* Ignore storage failure */
                        }
                      }}
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="ss-v3-welcome-steps">
                    <button
                      type="button"
                      className={
                        "ss-v3-welcome-step" +
                        (totalWatchlistItems > 0 ? " is-done" : "")
                      }
                      onClick={() => onGlobalViewChange("WATCHLISTS")}
                    >
                      <small>
                        {totalWatchlistItems > 0 ? "Done" : "Step 1"}
                      </small>
                      <strong>Build a Watchlist</strong>
                      <span className="x1-caption">
                        Track NIFTY, SENSEX, Gold, or equities you study.
                      </span>
                    </button>
                    <button
                      type="button"
                      className={
                        "ss-v3-welcome-step" +
                        ((workspace?.scans.length ?? 0) > 0 ? " is-done" : "")
                      }
                      onClick={() => onNavigate?.("Strategy")}
                    >
                      <small>
                        {(workspace?.scans.length ?? 0) > 0 ? "Done" : "Step 2"}
                      </small>
                      <strong>Run Your First Soul Scan</strong>
                      <span className="x1-caption">
                        Classic mode is ready in one tap on Strategy.
                      </span>
                    </button>
                    <button
                      type="button"
                      className={
                        "ss-v3-welcome-step" + (portfolio ? " is-done" : "")
                      }
                      onClick={() => onGlobalViewChange("PORTFOLIO")}
                    >
                      <small>{portfolio ? "Done" : "Step 3"}</small>
                      <strong>Set Up My Portfolio</strong>
                      <span className="x1-caption">
                        Private manual ledger with cost-basis allocation.
                      </span>
                    </button>
                  </div>
                </details>
              )}
            {/* BLOCK B: Highlighted My Portfolio + Watchlist Compact Overview */}
            <div className="x53-pw-grid">
              <article className="x53-pw-card ss-v3-pw-card-featured">
                <div className="x53-pw-card-head">
                  <div className="ss-v3-pw-title-row">
                    <span className="ss-v3-icon-badge" aria-hidden="true">
                      <IconPortfolio size={20} />
                    </span>
                    <div>
                      <h2 id="x53-portfolio-heading">My Portfolio</h2>
                      <span className="x1-caption">
                        Private manual ledger · Cost basis &amp; cash flows
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="x51-accent-btn"
                    style={{
                      minHeight: 40,
                      padding: "0 13px",
                      fontSize: "0.84rem",
                    }}
                    onClick={() =>
                      authenticated
                        ? onGlobalViewChange("PORTFOLIO")
                        : onRequireAuth?.()
                    }
                  >
                    <span>{authenticated ? "Open" : "Sign in"}</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
                {authenticated && portfolio ? (
                  <div className="x53-pw-metrics">
                    <div>
                      <small>Holdings</small>
                      <strong>{openHoldings.length}</strong>
                    </div>
                    <div>
                      <small>Cost basis</small>
                      <strong>
                        {formatCurrency(
                          portfolio.summary.investedCost,
                          portfolio.payload.currency,
                        )}
                      </strong>
                    </div>
                    <div className="ve-pw-metric-cell">
                      <small>
                        {portfolio.summary.cash < 0
                          ? "Funding"
                          : "Recorded cash"}
                      </small>
                      {portfolio.summary.cash < 0 ? (
                        <button
                          type="button"
                          className="ve-inline-funding-cta"
                          onClick={() => {
                            onGlobalViewChange("PORTFOLIO");
                            openEditor("transaction", "DEPOSIT");
                          }}
                        >
                          + Log Funding / Trade
                        </button>
                      ) : (
                        <strong>
                          {formatCurrency(
                            portfolio.summary.cash,
                            portfolio.payload.currency,
                          )}
                        </strong>
                      )}
                    </div>
                  </div>
                ) : authenticated ? (
                  <div className="x53-pw-empty">
                    <span className="x1-caption">
                      No portfolio recorded yet.
                    </span>
                    <button
                      type="button"
                      className="x1-text-button"
                      onClick={() => {
                        onGlobalViewChange("PORTFOLIO");
                        setEdit("portfolio");
                      }}
                    >
                      <Plus size={14} /> Create manual portfolio
                    </button>
                  </div>
                ) : (
                  <div className="x53-pw-empty">
                    <span className="x1-caption">
                      Track private manual holdings and cost-basis allocation.
                    </span>
                  </div>
                )}
              </article>
              <article className="x53-pw-card ss-v3-pw-card-watchlist">
                <div className="x53-pw-card-head">
                  <div className="ss-v3-pw-title-row">
                    <span className="ss-v3-icon-badge" aria-hidden="true">
                      <IconWatchlist size={20} />
                    </span>
                    <div>
                      <h2>Watchlist</h2>
                      <span className="x1-caption">
                        Saved instruments &amp; quick Soul Scan source
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="x1-secondary"
                    style={{
                      minHeight: 40,
                      padding: "0 13px",
                      fontSize: "0.84rem",
                    }}
                    onClick={() =>
                      authenticated
                        ? onGlobalViewChange("WATCHLISTS")
                        : onRequireAuth?.()
                    }
                  >
                    <span>{authenticated ? "Manage" : "Sign in"}</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
                {authenticated ? (
                  <>
                    <div className="x53-pw-metrics">
                      <div>
                        <small>Lists</small>
                        <strong>{lists.length}</strong>
                      </div>
                      <div>
                        <small>Tracked symbols</small>
                        <strong>{totalWatchlistItems}</strong>
                      </div>
                      <div>
                        <small>Active list</small>
                        <strong>{activeList ? activeList.name : "None"}</strong>
                      </div>
                    </div>
                    {(activeList?.payload.items?.length ?? 0) > 0 && (
                      <div
                        className="ve-watchlist-quick-list"
                        aria-label="Tracked watchlist EOD marks"
                      >
                        {(activeList?.payload.items ?? [])
                          .slice(0, 5)
                          .map((symId) => {
                            const q =
                              quotes.get(symId) ??
                              quotes.get(symId.toUpperCase());
                            const matchedToday = matchedTodayIds.has(
                              symId.toUpperCase(),
                            );
                            const [exchangePart, symPart] = symId.includes(":")
                              ? symId.split(":", 2)
                              : ["NSE", symId];
                            const rawName =
                              q?.name ??
                              catalog.find((c) => c.id === symId)?.name ??
                              assetName(symId, data);
                            const cleanCompany = rawName
                              .replace(/\s*\((NSE|BSE|MCX|FX|ECB)\)\s*$/i, "")
                              .trim();
                            const rawPct = q?.changePct ?? q?.pctChange;
                            const pct =
                              typeof rawPct === "number" &&
                              Number.isFinite(rawPct)
                                ? rawPct
                                : null;
                            return (
                              <button
                                key={symId}
                                type="button"
                                className="ve-watchlist-quick-row"
                                onClick={() => openAsset(symId)}
                              >
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 8,
                                    minWidth: 0,
                                  }}
                                >
                                  <span
                                    style={{
                                      display: "inline-flex",
                                      flexDirection: "column",
                                      alignItems: "flex-start",
                                      minWidth: 0,
                                    }}
                                  >
                                    <strong
                                      style={{
                                        fontSize: "0.86rem",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      {symPart}
                                    </strong>
                                    <small
                                      className="x1-caption"
                                      style={{
                                        fontSize: "0.74rem",
                                        whiteSpace: "nowrap",
                                        overflow: "hidden",
                                        textOverflow: "ellipsis",
                                        maxWidth: 185,
                                      }}
                                    >
                                      {cleanCompany &&
                                      cleanCompany.toUpperCase() !==
                                        symPart.toUpperCase()
                                        ? `${cleanCompany} · ${exchangePart}`
                                        : exchangePart}
                                    </small>
                                  </span>
                                  {matchedToday && (
                                    <span className="ve-match-badge">
                                      Matched today
                                    </span>
                                  )}
                                </span>
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 8,
                                    fontFamily: '"IBM Plex Mono", monospace',
                                    fontVariantNumeric: "tabular-nums",
                                    whiteSpace: "nowrap",
                                    fontSize: "0.84rem",
                                  }}
                                >
                                  {q && typeof q.value === "number" ? (
                                    <>
                                      <span>
                                        {q.currency === "USD"
                                          ? `$${number(q.value, 2)}`
                                          : `₹${number(q.value, 2)}`}
                                      </span>
                                      {pct !== null && (
                                        <span
                                          className={
                                            pct >= 0 ? "is-pos" : "is-neg"
                                          }
                                        >
                                          {pct >= 0 ? "+" : ""}
                                          {pct.toFixed(2)}%
                                        </span>
                                      )}
                                    </>
                                  ) : quotesHydrating ? (
                                    <span
                                      className="ve-skel"
                                      style={{
                                        display: "inline-block",
                                        width: 72,
                                        height: 14,
                                        borderRadius: 4,
                                      }}
                                      aria-label="Loading quote"
                                    />
                                  ) : (
                                    <span style={{ color: "#9BA3AE" }}>—</span>
                                  )}
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="x53-pw-empty">
                    <span className="x1-caption">
                      Build private watchlists across FX, indices, and equities.
                    </span>
                  </div>
                )}
              </article>
            </div>
          </section>
          {/* BLOCK C: Strategic Globe */}
          <StrategicGlobe
            data={data}
            workspace={workspace}
            hazards={intel?.hazards.events ?? []}
            usgsStatus={intel?.hazards.usgsStatus}
            eonetStatus={intel?.hazards.eonetStatus}
            briefing={intel?.briefing ?? null}
            countries={intel?.countries ?? []}
            geopoliticsPathways={intel?.geopoliticsPathways ?? []}
            watchRegions={intel?.watchRegions ?? null}
            authenticated={authenticated}
            onRequireAuth={onRequireAuth}
            onWatchRegionsChange={(next) =>
              setIntel((prev) =>
                prev ? { ...prev, watchRegions: next } : prev,
              )
            }
            onOpenAsset={openAsset}
            onScanSector={(formula, sectorFilter) =>
              analyze(formula, "", undefined, undefined, sectorFilter)
            }
            earthQuality={earthQuality}
            notify={notify}
          />
          {/* BLOCK D: Redesigned Economic Calendar — ALWAYS LAST BLOCK */}
          <EconomicCalendar
            authenticated={authenticated}
            onRequireAuth={onRequireAuth}
            onOpenEventChart={openEventChart}
            onViewCalendar={() =>
              onGlobalViewChange("INTELLIGENCE", "CALENDAR")
            }
            notify={notify}
          />
        </div>
      )}
      {/* FOCUSED VIEW 2: Market Intelligence / Economic Calendar
          Compact internal tabs: [ Headlines | Calendar | Market Vox ] */}
      {globalView === "INTELLIGENCE" && (
        <div className="x53-focused-stack">
          <div
            className="x53-subtabs"
            role="tablist"
            aria-label="Market Intelligence and Economic Calendar tabs"
          >
            {(
              [
                ["HEADLINES", "Headlines"],
                ["CALENDAR", "Calendar"],
                ["MARKET_VOX", "Market Vox"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={intelligenceSubView === id}
                className={
                  "x53-subtab" +
                  (intelligenceSubView === id ? " is-active" : "")
                }
                onClick={() => onIntelligenceSubViewChange(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {intelligenceSubView === "HEADLINES" && (
            <MarketIntelligenceNews
              news={intel?.news ?? null}
              loading={intelLoading}
              onOpenAsset={openAsset}
            />
          )}
          {intelligenceSubView === "CALENDAR" && (
            <EconomicCalendar
              key={selectedEvent ?? "calendar"}
              initialEventId={selectedEvent}
              compactHeader
              authenticated={authenticated}
              onRequireAuth={onRequireAuth}
              onOpenEventChart={openEventChart}
              notify={notify}
            />
          )}
          {intelligenceSubView === "MARKET_VOX" && (
            <DailyMarketPulse
              compactHeader
              authenticated={authenticated}
              onRequireAuth={onRequireAuth}
              notify={notify}
            />
          )}
        </div>
      )}
      {/* FOCUSED VIEW 3: Heatmap (NSE Sector Explorer & Asset Comparison) */}
      {(globalView === "HEATMAP" || globalView === "COMPARE") && (
        <div className="x53-focused-stack">
          <SectorExplorer
            key={(authenticated ? "member" : "guest") + globalView}
            data={data}
            onOpenAsset={openAsset}
            onScanSector={(formula, sectorKey) =>
              analyze(
                formula,
                undefined,
                "INDIAN_EQUITIES",
                undefined,
                sectorKey,
              )
            }
            initialCompare={globalView === "COMPARE"}
            onCloseInitialCompare={() => onGlobalViewChange("DASHBOARD")}
          />
        </div>
      )}
      {globalView === "MOVERS" && (
        <Suspense fallback={<p role="status">Loading market breadth…</p>}>
          <NiftyMarketTable
            movers
            openAsset={openAsset}
            onScan={(id) => analyze(undefined, id)}
          />
        </Suspense>
      )}
      {globalView === "PRICE_ALERTS" &&
        (authenticated ? (
          <Suspense fallback={<p role="status">Loading price alerts…</p>}>
            <PriceAlerts openAsset={openAsset} selected={selectedAlert} />
          </Suspense>
        ) : (
          <Empty title="Sign in to manage price alerts">
            <button className="x1-primary" onClick={onRequireAuth}>
              Sign in
            </button>
          </Empty>
        ))}
      {/* FOCUSED VIEW 4: Strategic Globe (Immersive Focus on Same ONE 3D Earth) */}
      {globalView === "GLOBE_FOCUS" && (
        <div className="x53-focused-stack">
          <StrategicGlobe
            data={data}
            workspace={workspace}
            hazards={intel?.hazards.events ?? []}
            usgsStatus={intel?.hazards.usgsStatus}
            eonetStatus={intel?.hazards.eonetStatus}
            briefing={intel?.briefing ?? null}
            countries={intel?.countries ?? []}
            geopoliticsPathways={intel?.geopoliticsPathways ?? []}
            watchRegions={intel?.watchRegions ?? null}
            authenticated={authenticated}
            onRequireAuth={onRequireAuth}
            onWatchRegionsChange={(next) =>
              setIntel((prev) =>
                prev ? { ...prev, watchRegions: next } : prev,
              )
            }
            onOpenAsset={openAsset}
            onScanSector={(formula, sectorFilter) =>
              analyze(formula, "", undefined, undefined, sectorFilter)
            }
            earthQuality={earthQuality}
            focused
            notify={notify}
          />
        </div>
      )}
      {globalView === "WATCHLISTS" && (
        <div className="x1-work-grid">
          <Panel
            title="Your lists"
            action={
              <button
                className="x1-secondary x1-motion-button"
                onClick={() => openEditor("list")}
              >
                <Plus size={16} />
                New list
              </button>
            }
          >
            <div className="x1-list-tabs">
              {lists.map((l) => (
                <button
                  key={l.id}
                  aria-pressed={activeList?.id === l.id}
                  onClick={() => setListId(l.id)}
                >
                  <Star size={15} />
                  {l.name}
                </button>
              ))}
            </div>
            {authenticated && workspace === null ? (
              <div
                style={{ display: "grid", gap: 10, padding: "8px 0" }}
                role="status"
                aria-label="Loading watchlists"
              >
                <div
                  className="ve-skel"
                  style={{ height: 42, borderRadius: 10 }}
                />
                <div
                  className="ve-skel"
                  style={{ height: 54, borderRadius: 10 }}
                />
                <div
                  className="ve-skel"
                  style={{ height: 54, borderRadius: 10 }}
                />
              </div>
            ) : activeList ? (
              <>
                <div className="x1-panel-head">
                  <p>
                    {activeList.payload.items?.length || 0} saved{" "}
                    {(activeList.payload.items?.length || 0) === 1
                      ? "instrument"
                      : "instruments"}
                  </p>
                  <div className="x1-actions">
                    <button
                      type="button"
                      className="x1-secondary"
                      disabled={!activeList.payload.items?.length}
                      onClick={() =>
                        analyze(
                          undefined,
                          undefined,
                          "MY_WATCHLIST",
                          activeList.id,
                        )
                      }
                    >
                      Scan this watchlist
                    </button>
                    <button
                      type="button"
                      className="x1-secondary ve-ghost-btn"
                      onClick={() => setEdit("rename")}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className="x1-secondary ve-ghost-btn"
                      onClick={() =>
                        mutate({
                          action: "archive-record",
                          id: activeList.id,
                          version: activeList.version,
                        })
                      }
                    >
                      Archive list
                    </button>
                  </div>
                </div>
                {scopedQuoteError && (
                  <p role="status" className="x1-caption">
                    {scopedQuoteError}
                  </p>
                )}
                {activeList.payload.items?.length ? (
                  activeList.payload.items.map((id, i, items) => {
                    const [exchangeCode, tickerSym] = id.includes(":")
                      ? id.split(":", 2)
                      : ["NSE", id];
                    const rawCompany =
                      quotes.get(id)?.name ??
                      catalog.find((candidate) => candidate.id === id)?.name ??
                      assetName(id, data);
                    const cleanCompany = rawCompany
                      .replace(/\s*\((NSE|BSE|MCX|FX|ECB)\)\s*$/i, "")
                      .trim();
                    const subtitle =
                      cleanCompany &&
                      cleanCompany.toUpperCase() !== tickerSym.toUpperCase()
                        ? `${cleanCompany} · ${exchangeCode}`
                        : exchangeCode;
                    const qItem = quotes.get(id);
                    const thesisPill = visibleTheses[tickerSym.toUpperCase()];
                    return (
                    <div className="x1-list-item" key={id}>
                      <button
                        className="x1-asset-button"
                        onClick={() => openAsset(id)}
                      >
                        <strong style={{ whiteSpace: "nowrap" }}>
                          {tickerSym}
                        </strong>
                        <span>
                          <span>{subtitle}</span> ·{" "}
                          {qItem ? (
                            <span
                              style={{
                                whiteSpace: "nowrap",
                                fontVariantNumeric: "tabular-nums",
                              }}
                            >
                              {qItem.currency === "USD"
                                ? `$${number(qItem.value)}`
                                : qItem.currency === "INR"
                                  ? `₹${number(qItem.value)}`
                                  : `${number(qItem.value)} ${qItem.currency}`}{" "}
                              ·{" "}
                              {formatWatchlistDate(qItem.latestDate ?? "")}
                            </span>
                          ) : quotesHydrating ? (
                            <span
                              className="ve-skel"
                              style={{
                                display: "inline-block",
                                width: 112,
                                height: 13,
                                borderRadius: 4,
                                verticalAlign: "middle",
                              }}
                              aria-label="Loading quote"
                            />
                          ) : (
                            "Quote unavailable"
                          )}
                        </span>
                      </button>
                      <div className="x1-actions">
                        {thesisPill && (
                          <Link
                            href={`/graveyard?scan=${encodeURIComponent(thesisPill.scan_id)}`}
                            className={
                              "ge-thesis-pill " +
                              (thesisPill.thesis_status === "INVALIDATED"
                                ? "ge-thesis-pill-invalidated"
                                : "ge-thesis-pill-open")
                            }
                            style={{ marginLeft: 0 }}
                            title={`Open ${tickerSym} committed thesis in Soul Graveyard`}
                          >
                            {thesisPill.thesis_status === "INVALIDATED"
                              ? "THESIS INVALIDATED"
                              : "THESIS OPEN"}
                          </Link>
                        )}
                        {id.startsWith("NSE:") && (
                          <button
                            className="x1-icon-button"
                            type="button"
                            aria-label={"Price alerts for " + id}
                            onClick={() => openAsset(id, "alerts")}
                          >
                            <Bell size={16} />
                          </button>
                        )}
                        <button
                          className="x1-icon-button"
                          disabled={busy || i === 0}
                          aria-label={"Move " + assetName(id, data) + " up"}
                          onClick={() => {
                            const copy = [...items];
                            [copy[i - 1], copy[i]] = [copy[i], copy[i - 1]];
                            updateItems(copy);
                          }}
                        >
                          <MoveUp size={16} />
                        </button>
                        <button
                          className="x1-icon-button"
                          disabled={busy || i === items.length - 1}
                          aria-label={"Move " + assetName(id, data) + " down"}
                          onClick={() => {
                            const copy = [...items];
                            [copy[i + 1], copy[i]] = [copy[i], copy[i + 1]];
                            updateItems(copy);
                          }}
                        >
                          <MoveDown size={16} />
                        </button>
                        <button
                          className="x1-icon-button"
                          disabled={busy}
                          aria-label={"Remove " + assetName(id, data)}
                          onClick={() =>
                            updateItems(items.filter((x) => x !== id))
                          }
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  );
                  })
                ) : (
                  <Empty title="A clean slate">
                    Search and add an instrument from the registry.
                  </Empty>
                )}
              </>
            ) : (
              <Empty title="Create your first list">
                Your lists are private and saved across sessions.
              </Empty>
            )}
            {(() => {
              const archivedWatchlists = (
                workspace?.archivedRecords ?? []
              ).filter((r) => r.kind === "watchlist");
              if (!archivedWatchlists.length) return null;
              return (
                <details className="x1-small-details">
                  <summary>
                    Archived lists ({archivedWatchlists.length})
                  </summary>
                  {archivedWatchlists.map((r) => (
                    <div className="x1-panel-head" key={r.id}>
                      <span>{r.name}</span>
                      <button
                        className="x1-text-button"
                        disabled={busy}
                        onClick={() =>
                          mutate({
                            action: "restore-record",
                            id: r.id,
                            version: r.version,
                          })
                        }
                      >
                        Restore list
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  ))}
                </details>
              );
            })()}
          </Panel>
          <Panel title="Find an instrument" kicker="Instrument directory">
            <div
              className="ve-dir-tabs"
              role="tablist"
              aria-label="Instrument directory categories"
            >
              {(
                [
                  ["INDIA_EQUITY", "India Equity"],
                  ["INDICES", "Indices"],
                  ["FX_MACRO", "FX & Macro"],
                ] as const
              ).map(([catId, catLabel]) => (
                <button
                  key={catId}
                  type="button"
                  role="tab"
                  aria-selected={dirCategory === catId}
                  className={
                    "ve-dir-tab" + (dirCategory === catId ? " is-active" : "")
                  }
                  onClick={() => setDirCategory(catId)}
                >
                  {catLabel}
                </button>
              ))}
            </div>
            <label className="x1-search">
              <Search size={17} />
              <input
                aria-label="Search instruments"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search NSE Nifty 50, indices, commodities, FX…"
              />
            </label>
            <div className="x1-search-results">
              {filtered.map((i) => (
                <div className="x1-list-item" key={i.id}>
                  <button
                    className="x1-asset-button"
                    onClick={() => openAsset(i.id)}
                  >
                    <strong>{i.name}</strong>
                    <span>
                      {i.id} · {i.kind}
                    </span>
                  </button>
                  <button
                    className="x1-icon-button"
                    aria-label={"Add " + i.name + " to watchlist"}
                    disabled={
                      busy ||
                      !activeList ||
                      activeList.payload.items?.includes(i.id)
                    }
                    onClick={() =>
                      updateItems([...(activeList?.payload.items || []), i.id])
                    }
                  >
                    <Plus size={17} />
                  </button>
                </div>
              ))}
            </div>
            <p className="x1-caption">
              Live and cached market quotes refresh automatically for tracked
              NSE, BSE, and global symbols.
            </p>
          </Panel>
        </div>
      )}
      {globalView === "PORTFOLIO" && (
        <>
          {(() => {
            const activePreset = resolvePortfolioBackdropPreset(
              backdropDraft.presetId,
            );
            return (
              <div className="x51-portfolio-hero">
                <div
                  className="x51-portfolio-backdrop-layer"
                  style={{
                    background: activePreset.gradient,
                    backgroundPosition: backdropDraft.position,
                    filter:
                      backdropDraft.blur > 0
                        ? `blur(${backdropDraft.blur}px)`
                        : undefined,
                  }}
                  aria-hidden="true"
                />
                <div
                  className="x51-portfolio-scrim"
                  style={{
                    background: `rgba(7, 8, 9, ${backdropDraft.overlay})`,
                  }}
                  aria-hidden="true"
                />
                <div className="x51-portfolio-hero-inner">
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 10,
                    }}
                  >
                    <div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          flexWrap: "wrap",
                        }}
                      >
                        <h2
                          style={{ margin: 0, color: "var(--x1-title-blue)" }}
                        >
                          My Portfolio
                        </h2>
                        <span className="x51-pill x51-pill-green">
                          Private Manual Ledger
                        </span>
                      </div>
                      <p className="x1-caption" style={{ margin: "4px 0 0" }}>
                        Private to your account · Cost basis &amp; cash flows
                        only
                      </p>
                    </div>
                    <div
                      className="x1-actions"
                      style={{ gap: 8, flexWrap: "wrap" }}
                    >
                      <button
                        className="x1-secondary x1-motion-button"
                        style={{ minHeight: 40, fontSize: "0.84rem" }}
                        onClick={() => openEditor("portfolio")}
                      >
                        <Plus size={15} aria-hidden="true" />
                        <span>New portfolio</span>
                      </button>
                    </div>
                  </div>
                  <div className="x1-list-tabs">
                    {portfolios.map((p) => (
                      <button
                        key={p.id}
                        aria-pressed={portfolio?.id === p.id}
                        onClick={() => setPortfolioId(p.id)}
                      >
                        {p.name} · {p.payload.currency}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}
          {portfolio ? (
            <>
              <div className="x1-metrics x1-ledger-metrics">
                <div className="x1-data-card">
                  <span>Acquisition cost</span>
                  <strong>
                    {formatCurrency(
                      portfolio.summary.investedCost,
                      portfolio.payload.currency,
                    )}
                  </strong>
                  <span className="x1-caption">Moving-average cost basis</span>
                </div>
                <div className="x1-data-card">
                  <span>Recorded cash</span>
                  <strong>
                    {portfolio.summary.cash < 0
                      ? "—"
                      : formatCurrency(
                          portfolio.summary.cash,
                          portfolio.payload.currency,
                        )}
                  </strong>
                  <span className="x1-caption">
                    {portfolio.summary.cash < 0 ? (
                      <button
                        type="button"
                        className="x1-text-button"
                        style={{ padding: 0, fontSize: "0.78rem" }}
                        onClick={() => openEditor("transaction", "DEPOSIT")}
                      >
                        + Log Funding / Trade
                      </button>
                    ) : (
                      "Net manual cash ledger"
                    )}
                  </span>
                </div>
                <div className="x1-data-card">
                  <span>Realized P/L</span>
                  <strong
                    className={
                      portfolio.summary.realized > 0
                        ? "is-pos"
                        : portfolio.summary.realized < 0
                          ? "is-neg"
                          : undefined
                    }
                  >
                    {portfolio.summary.realized > 0 ? "+" : ""}
                    {formatCurrency(
                      portfolio.summary.realized,
                      portfolio.payload.currency,
                    )}
                  </strong>
                  <span className="x1-caption">Closed positions only</span>
                </div>
              </div>
              <PortfolioAllocation
                currency={portfolio.payload.currency || "INR"}
                cash={portfolio.summary.cash}
                holdings={portfolio.summary.holdings.map((h) => ({
                  symbol: h.symbol,
                  quantity: h.quantity,
                  basis: h.basis,
                }))}
              />
              <PortfolioRiskPanel
                authenticated={authenticated}
                holdingsVersionKey={`${portfolio.id}:${portfolio.summary.holdings.map((h) => `${h.symbol}:${h.quantity}:${h.basis}`).join("|")}`}
              />
              <Panel title="EOD & completed-session valuation">
                {scopedQuoteError && <p role="status">{scopedQuoteError}</p>}
                <p className="x1-caption">
                  {marks.size} of {openHoldings.length} holdings marked
                  {markDate
                    ? ` · ${markDate}${(() => {
                        const labels = [
                          ...new Set(
                            [...marks.values()]
                              .map(
                                ({ quote }) =>
                                  quote.attribution?.label ??
                                  (quote as { provider?: string }).provider ??
                                  "IndianAPI",
                              )
                              .filter(Boolean),
                          ),
                        ];
                        return labels.length ? ` · ${labels.join(", ")}` : "";
                      })()}`
                    : ""}
                </p>
                {marks.size > 0 && (
                  <dl className="x1-data-grid">
                    <div className="x1-data-card">
                      <dt>
                        {marks.size < openHoldings.length
                          ? "Marked subtotal"
                          : "Market value"}
                      </dt>
                      <dd>
                        {formatCurrency(
                          markedValue,
                          portfolio.payload.currency,
                        )}
                      </dd>
                    </div>
                    <div className="x1-data-card">
                      <dt>Unrealized P/L</dt>
                      <dd
                        className={
                          markedValue - markedBasis > 0
                            ? "is-pos"
                            : markedValue - markedBasis < 0
                              ? "is-neg"
                              : undefined
                        }
                      >
                        {markedValue - markedBasis >= 0 ? "+" : ""}
                        {formatCurrency(
                          markedValue - markedBasis,
                          portfolio.payload.currency,
                        )}
                      </dd>
                    </div>
                    <div className="x1-data-card">
                      <dt>Net return on cost</dt>
                      <dd
                        className={
                          markedValue - markedBasis > 0
                            ? "is-pos"
                            : markedValue - markedBasis < 0
                              ? "is-neg"
                              : undefined
                        }
                      >
                        {markedBasis > 0
                          ? `${markedValue - markedBasis >= 0 ? "+" : ""}${number(((markedValue - markedBasis) / markedBasis) * 100)}%`
                          : "—"}
                      </dd>
                    </div>
                  </dl>
                )}
                <p className="x1-caption">
                  Moving average cost includes trade fees. Returns use
                  same-currency cash flows and latest EOD or closing marks.
                </p>
                <dl className="x1-data-grid">
                  <div className="x1-data-card">
                    <dt>Value including cash</dt>
                    <dd>
                      {terminalValue === null
                        ? marks.size > 0
                          ? formatCurrency(
                              markedValue,
                              portfolio.payload.currency,
                            )
                          : "—"
                        : formatCurrency(
                            terminalValue,
                            portfolio.payload.currency,
                          )}
                    </dd>
                  </div>
                  <div className="x1-data-card">
                    <dt>Net gain on contributions</dt>
                    {(() => {
                      const gainPct =
                        eligiblePerformance && funded > 0
                          ? ((terminalValue! - funded) / funded) * 100
                          : marks.size > 0 && markedBasis > 0
                            ? ((markedValue - markedBasis) / markedBasis) * 100
                            : null;
                      return (
                        <dd
                          className={
                            gainPct !== null
                              ? gainPct > 0
                                ? "is-pos"
                                : gainPct < 0
                                  ? "is-neg"
                                  : undefined
                              : undefined
                          }
                        >
                          {gainPct !== null
                            ? `${gainPct >= 0 ? "+" : ""}${number(gainPct)}%`
                            : "—"}
                        </dd>
                      );
                    })()}
                  </div>
                  <div className="x1-data-card">
                    <dt>Annualized return</dt>
                    <dd
                      className={
                        annualized !== null
                          ? annualized > 0
                            ? "is-pos"
                            : annualized < 0
                              ? "is-neg"
                              : undefined
                          : undefined
                      }
                    >
                      {annualized === null
                        ? "—"
                        : `${annualized >= 0 ? "+" : ""}${number(annualized)}%`}
                    </dd>
                  </div>
                </dl>
              </Panel>
              <Panel
                title="Holdings at recorded cost"
                action={
                  <button
                    className="x1-primary x1-motion-button"
                    onClick={() => openEditor("transaction", "BUY")}
                  >
                    <Plus size={16} />
                    Add transaction
                  </button>
                }
              >
                {portfolio.summary.holdings.length ? (
                  <div className="x51-holdings-table">
                    {portfolio.summary.holdings.map((h) => {
                      const cleanSym = h.symbol
                        .replace(/^[A-Z]+:/i, "")
                        .trim()
                        .toUpperCase();
                      const thesisPill = visibleTheses[cleanSym];
                      return (
                      <div
                        key={h.symbol}
                        style={{ display: "flex", alignItems: "center", gap: 8 }}
                      >
                      <button
                        type="button"
                        className="x51-holding-row"
                        style={{ flex: "1 1 auto" }}
                        onClick={() => openAsset(h.symbol)}
                        title={`Inspect ${h.symbol} in Asset Detail`}
                      >
                        <div>
                          <strong>
                            {catalog.find(
                              (candidate) => candidate.id === h.symbol,
                            )?.name ?? h.symbol}
                          </strong>
                          <div className="x1-caption">
                            Tap for Chart &amp; Analysis
                          </div>
                        </div>
                        <span>Qty {formatQuantity(h.quantity, 4)}</span>
                        <span>
                          Avg{" "}
                          {formatCurrency(
                            h.averageCost,
                            portfolio.payload.currency,
                          )}
                        </span>
                        <div>
                          <strong>
                            {formatCurrency(
                              h.basis,
                              portfolio.payload.currency,
                            )}
                          </strong>
                          <div className="x1-caption">
                            Cost basis
                            {marks.has(h.symbol) &&
                              " · Close " +
                                number(marks.get(h.symbol)?.quote.value)}
                          </div>
                        </div>
                      </button>
                      {thesisPill && (
                        <Link
                          href={`/graveyard?scan=${encodeURIComponent(thesisPill.scan_id)}`}
                          className={
                            "ge-thesis-pill " +
                            (thesisPill.thesis_status === "INVALIDATED"
                              ? "ge-thesis-pill-invalidated"
                              : "ge-thesis-pill-open")
                          }
                          style={{ marginLeft: 0, flexShrink: 0 }}
                          title={`Open ${cleanSym} committed thesis in Soul Graveyard`}
                        >
                          {thesisPill.thesis_status === "INVALIDATED"
                            ? "THESIS INVALIDATED"
                            : "THESIS OPEN"}
                        </Link>
                      )}
                      </div>
                      );
                    })}
                  </div>
                ) : (
                  <Empty title="Begin with your first transaction">
                    Record a cash deposit, holding purchase, or dividend. This
                    is your private manual ledger.
                  </Empty>
                )}
                <p className="x1-caption">
                  No automatic currency conversion. Manual cost-basis records
                  only — not a tax statement.
                </p>
              </Panel>
              <Panel title="Transaction history">
                <div className="x1-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Type</th>
                        <th>Instrument</th>
                        <th>Quantity</th>
                        <th>Price / amount</th>
                        <th>Fees</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {workspace?.transactions
                        .filter((t) => t.portfolio_id === portfolio.id)
                        .map((t) => (
                          <tr key={t.id}>
                            <td style={{ whiteSpace: "nowrap" }}>
                              {formatWatchlistDate(t.payload.date)}
                            </td>
                            <td>{t.payload.kind}</td>
                            <td>{t.payload.symbol || "Cash"}</td>
                            <td>{formatQuantity(t.payload.quantity, 4)}</td>
                            <td>
                              {formatCurrency(
                                t.payload.price,
                                portfolio.payload.currency,
                              )}
                            </td>
                            <td>
                              {formatCurrency(
                                t.payload.fees,
                                portfolio.payload.currency,
                              )}
                            </td>
                            <td>
                              <div className="x1-actions">
                                <button
                                  className="x1-icon-button"
                                  type="button"
                                  disabled={busy}
                                  aria-label="Edit transaction"
                                  onClick={() => {
                                    setEditingTransaction(t);
                                    setTxSymbol(t.payload.symbol);
                                    setTxDefaultKind(t.payload.kind);
                                    setTxQuantity(String(t.payload.quantity));
                                    setTxPrice(String(t.payload.price));
                                    setTxFees(String(t.payload.fees));
                                    setTxDate(t.payload.date);
                                    setTxErrors({});
                                    setTxPickerOpen(false);
                                    setEdit("transaction");
                                  }}
                                >
                                  <Edit3 size={16} />
                                </button>
                                <button
                                  className="x1-icon-button"
                                  type="button"
                                  disabled={busy}
                                  aria-label="Delete transaction"
                                  onClick={() => setRemoveTransaction(t)}
                                >
                                  <Trash2 size={16} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </>
          ) : (
            <Panel title="Your first private portfolio">
              <Empty
                title="Bring your holdings into view"
                action={
                  <button
                    className="x1-primary x1-motion-button"
                    onClick={() => openEditor("portfolio")}
                  >
                    {authenticated
                      ? "Create portfolio"
                      : "Sign in to create portfolio"}
                    <ArrowRight size={16} />
                  </button>
                }
              >
                Use a manual ledger with separate base currencies. Broker
                connections remain outside this workspace.
              </Empty>
            </Panel>
          )}
        </>
      )}
      {globalView === "MARKET_EXPLORER" && (
        <>
          <Suspense
            fallback={<p role="status">Loading the instrument universe…</p>}
          >
            <NiftyMarketTable
              openAsset={openAsset}
              onScan={(id) => analyze(undefined, id)}
            />
          </Suspense>
          <MarketExplorer data={data} openAsset={openAsset} analyze={analyze} />
        </>
      )}
      {removeTransaction && portfolio && (
        <Modal
          title="Delete transaction?"
          onClose={() => {
            if (!busy) setRemoveTransaction(null);
          }}
        >
          <p>
            The transaction will be removed from the portfolio calculations. Its
            audit history is retained.
          </p>
          <div className="x1-actions">
            <button
              type="button"
              className="x1-secondary"
              disabled={busy}
              onClick={() => setRemoveTransaction(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="x1-primary"
              disabled={busy}
              onClick={() =>
                void mutate({
                  action: "delete-transaction",
                  transactionId: removeTransaction.id,
                  portfolioId: portfolio.id,
                  version: portfolio.version,
                  requestId: crypto.randomUUID(),
                })
              }
            >
              Delete transaction
            </button>
          </div>
        </Modal>
      )}
      {edit && (
        <Modal
          title={
            edit === "list"
              ? "Create a private watchlist"
              : edit === "portfolio"
                ? "Create a manual portfolio"
                : edit === "rename"
                  ? "Rename watchlist"
                  : editingTransaction
                    ? "Edit transaction"
                    : txDefaultKind === "DEPOSIT"
                      ? "Record a deposit"
                      : txDefaultKind === "WITHDRAWAL"
                        ? "Record a withdrawal"
                        : "Record a transaction"
          }
          onClose={() => setEdit(null)}
        >
          <form
            className="x1-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (edit === "list" || edit === "portfolio") {
                const nm = String(f.get("name") ?? "").trim();
                if (!nm) {
                  setTxErrors({ name: "Enter a name." });
                  return;
                }
                setTxErrors({});
                mutate({
                  action: edit === "list" ? "create-list" : "create-portfolio",
                  name: nm,
                  currency: f.get("currency"),
                  requestId: crypto.randomUUID(),
                });
              } else if (edit === "rename" && activeList) {
                const nm = String(f.get("name") ?? "").trim();
                if (!nm) {
                  setTxErrors({ name: "Enter a watchlist name." });
                  return;
                }
                setTxErrors({});
                mutate({
                  action: "rename",
                  id: activeList.id,
                  version: activeList.version,
                  name: nm,
                });
              } else if (portfolio) {
                const isCashFlow =
                  txDefaultKind === "DEPOSIT" || txDefaultKind === "WITHDRAWAL";
                const errs: Record<string, string> = {};
                const cleanSym = isCashFlow ? "" : txSymbol.trim();
                const qtyNum = isCashFlow ? 0 : Number(txQuantity);
                const priceNum = Number(txPrice);
                const feesNum = isCashFlow ? 0 : Number(txFees || 0);
                if (!isCashFlow && !cleanSym) {
                  errs.symbol = "Instrument is required";
                }
                if (
                  !isCashFlow &&
                  txDefaultKind !== "DIVIDEND" &&
                  (!txQuantity.trim() ||
                    !Number.isFinite(qtyNum) ||
                    qtyNum <= 0)
                ) {
                  errs.quantity = "Enter a valid quantity";
                }
                if (
                  !txPrice.trim() ||
                  !Number.isFinite(priceNum) ||
                  priceNum <= 0
                ) {
                  errs.price = "Enter a valid amount";
                }
                if (!isCashFlow && (!Number.isFinite(feesNum) || feesNum < 0)) {
                  errs.fees = "Fees cannot be negative";
                }
                if (!txDate || !/^\d{4}-\d{2}-\d{2}$/.test(txDate)) {
                  errs.date = "Enter a valid transaction date";
                }
                if (Object.keys(errs).length > 0) {
                  setTxErrors(errs);
                  return;
                }
                setTxErrors({});
                mutate({
                  action: editingTransaction
                    ? "correct-transaction"
                    : "transaction",
                  transactionId: editingTransaction?.id,
                  portfolioId: portfolio.id,
                  version: portfolio.version,
                  requestId: crypto.randomUUID(),
                  transaction: {
                    kind: txDefaultKind,
                    symbol: cleanSym,
                    quantity: Number.isFinite(qtyNum) ? qtyNum : 0,
                    price: priceNum,
                    fees: Number.isFinite(feesNum) ? feesNum : 0,
                    currency: portfolio.payload.currency,
                    date: txDate,
                  },
                });
              }
            }}
          >
            {edit !== "transaction" ? (
              <>
                <label>
                  Name
                  <input
                    name="name"
                    required
                    maxLength={80}
                    defaultValue={edit === "rename" ? activeList?.name : ""}
                    placeholder={
                      edit === "portfolio"
                        ? "Long-term research"
                        : "My research list"
                    }
                  />
                  {txErrors.name && (
                    <span className="ve-field-error" role="alert">
                      {txErrors.name}
                    </span>
                  )}
                </label>
                {edit === "portfolio" && (
                  <label>
                    Base currency
                    <select name="currency">
                      {CURRENCIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            ) : (
              (() => {
                const isCashFlow =
                  txDefaultKind === "DEPOSIT" || txDefaultKind === "WITHDRAWAL";
                const currencySymbol =
                  portfolio?.payload.currency === "USD"
                    ? "$"
                    : portfolio?.payload.currency === "EUR"
                      ? "€"
                      : "₹";
                return (
                  <>
                    <p className="x1-callout">
                      {portfolio?.name} · {portfolio?.payload.currency}. Verify
                      the transaction against your records before saving.
                    </p>
                    <label>
                      Transaction type
                      <select
                        name="kind"
                        value={txDefaultKind}
                        onChange={(event) => {
                          const nextKind = event.target.value;
                          setTxDefaultKind(nextKind);
                          setTxErrors({});
                          if (
                            nextKind === "DEPOSIT" ||
                            nextKind === "WITHDRAWAL"
                          ) {
                            setTxSymbol("");
                            setTxQuantity("0");
                            setTxFees("0");
                            setTxPickerOpen(false);
                          }
                        }}
                      >
                        {[
                          "BUY",
                          "SELL",
                          "DIVIDEND",
                          "DEPOSIT",
                          "WITHDRAWAL",
                        ].map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!isCashFlow && (
                      <div
                        className="ve-tx-autocomplete"
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                        }}
                      >
                        <label htmlFor="ss-tx-symbol-input">
                          Instrument / symbol
                          <input
                            id="ss-tx-symbol-input"
                            name="symbol"
                            maxLength={50}
                            autoComplete="off"
                            value={txSymbol}
                            aria-invalid={txErrors.symbol ? "true" : undefined}
                            onFocus={() => setTxPickerOpen(true)}
                            onChange={(event) => {
                              setTxSymbol(event.target.value);
                              setTxPickerOpen(true);
                              setTxErrors((prev) => {
                                if (!prev.symbol) return prev;
                                const next = { ...prev };
                                delete next.symbol;
                                return next;
                              });
                            }}
                            placeholder="Search NSE/BSE stock, e.g. SBIN, RELIANCE"
                          />
                        </label>
                        {txErrors.symbol && (
                          <span className="ve-field-error" role="alert">
                            {txErrors.symbol}
                          </span>
                        )}
                        {txPickerOpen && txSymbolMatches.length > 0 && (
                          <div
                            className="ve-tx-autocomplete-menu ve-dark-scroll"
                            role="listbox"
                            aria-label="Matching symbols"
                          >
                            {txSymbolMatches.map((entry) => (
                              <button
                                key={entry.id}
                                type="button"
                                role="option"
                                aria-selected={txSymbol === entry.id}
                                className="ve-tx-autocomplete-item"
                                onClick={() => {
                                  setTxSymbol(entry.id);
                                  setTxPickerOpen(false);
                                  setTxErrors((prev) => {
                                    if (!prev.symbol) return prev;
                                    const next = { ...prev };
                                    delete next.symbol;
                                    return next;
                                  });
                                }}
                              >
                                <strong>{entry.name}</strong>
                                <small>
                                  {entry.id} · {entry.market}
                                </small>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    <div className="x1-form-grid">
                      {!isCashFlow && (
                        <label>
                          Quantity
                          <input
                            name="quantity"
                            type="number"
                            step="any"
                            min="0"
                            value={txQuantity}
                            aria-invalid={
                              txErrors.quantity ? "true" : undefined
                            }
                            onChange={(e) => {
                              setTxQuantity(e.target.value);
                              setTxErrors((prev) => {
                                if (!prev.quantity) return prev;
                                const next = { ...prev };
                                delete next.quantity;
                                return next;
                              });
                            }}
                            placeholder="e.g. 10"
                          />
                          {txErrors.quantity && (
                            <span className="ve-field-error" role="alert">
                              {txErrors.quantity}
                            </span>
                          )}
                        </label>
                      )}
                      <label>
                        {isCashFlow
                          ? `Cash amount (${currencySymbol})`
                          : `Unit price (${currencySymbol})`}
                        <input
                          name="price"
                          type="number"
                          step="any"
                          min="0"
                          value={txPrice}
                          aria-invalid={txErrors.price ? "true" : undefined}
                          onChange={(e) => {
                            setTxPrice(e.target.value);
                            setTxErrors((prev) => {
                              if (!prev.price) return prev;
                              const next = { ...prev };
                              delete next.price;
                              return next;
                            });
                          }}
                          placeholder={
                            isCashFlow ? "e.g. 50000" : "e.g. 1420.50"
                          }
                        />
                        {txErrors.price && (
                          <span className="ve-field-error" role="alert">
                            {txErrors.price}
                          </span>
                        )}
                      </label>
                      {!isCashFlow && (
                        <label>
                          Fees ({currencySymbol})
                          <input
                            name="fees"
                            type="number"
                            step="any"
                            min="0"
                            value={txFees}
                            aria-invalid={txErrors.fees ? "true" : undefined}
                            onChange={(e) => {
                              setTxFees(e.target.value);
                              setTxErrors((prev) => {
                                if (!prev.fees) return prev;
                                const next = { ...prev };
                                delete next.fees;
                                return next;
                              });
                            }}
                          />
                          {txErrors.fees && (
                            <span className="ve-field-error" role="alert">
                              {txErrors.fees}
                            </span>
                          )}
                        </label>
                      )}
                      <label>
                        Transaction date (
                        {formatWatchlistDate(txDate || todayIstIso())} IST)
                        <input
                          name="date"
                          type="date"
                          min="1900-01-01"
                          value={txDate}
                          aria-invalid={txErrors.date ? "true" : undefined}
                          onChange={(e) => {
                            setTxDate(e.target.value);
                            setTxErrors((prev) => {
                              if (!prev.date) return prev;
                              const next = { ...prev };
                              delete next.date;
                              return next;
                            });
                          }}
                          max={todayIstIso()}
                        />
                        {txErrors.date && (
                          <span className="ve-field-error" role="alert">
                            {txErrors.date}
                          </span>
                        )}
                      </label>
                    </div>
                    {!isCashFlow && (
                      <p className="x1-caption">
                        For a dividend, enter zero quantity and put the payout
                        amount in the price field.
                      </p>
                    )}
                  </>
                );
              })()
            )}
            <button className="x1-primary x1-motion-button" disabled={busy}>
              {busy ? "Saving…" : "Save privately"}
              <ArrowRight size={16} />
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
const gaps: Record<string, { reason: string; source: string }> = {
  Markets: {
    reason:
      "Use the NSE Starter Universe table above or search any NSE/BSE ticker in the top bar for EOD quotes and daily history.",
    source: "https://www.nseindia.com/",
  },
  Sectors: {
    reason:
      "Use the Sector Heatmap in the Global drawer for NSE EOD sectoral averages and constituent moves.",
    source: "https://www.nseindia.com/products-services/indices-sectoral",
  },
  Capital: {
    reason:
      "Share counts and market-cap rankings are outside the current lightweight quote dataset.",
    source: "https://www.world-exchanges.org/our-work/statistics",
  },
  Flows: {
    reason:
      "Institutional FII/FPI and DII cash-flow summaries are published end-of-day on the exchange portal.",
    source: "https://www.nseindia.com/reports/fii-dii",
  },
  Commodities: {
    reason:
      "Live COMEX Gold, COMEX Silver, and NYMEX WTI Crude Oil futures are available directly on the Global dashboard and Search.",
    source: "https://www.cmegroup.com/market-data.html",
  },
  Crypto: {
    reason:
      "Crypto pairs are not included in this equity and macro research workspace.",
    source: "https://www.tradingview.com/markets/cryptocurrencies/",
  },
  Macro: {
    reason:
      "Official RBI, MoSPI, FOMC, BLS, BEA, EIA, and ECB schedules are available in the Economic Calendar.",
    source: "https://data.rbi.org.in/",
  },
};
function MarketExplorer({
  data,
  openAsset,
  analyze,
}: {
  data: MarketSnapshot | null;
  openAsset: (id: string) => void;
  analyze: (formula?: string, instrumentId?: string) => void;
}) {
  const [tab, setTab] = useState("FX");
  return (
    <>
      <div className="x1-chip-row" aria-label="Market categories">
        {["FX", "Bonds", "Markets", "Commodities", "Macro"].map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      <Panel
        title={
          tab === "FX"
            ? "Official daily currency references"
            : tab === "Bonds"
              ? "US Treasury daily par yields"
              : tab
        }
        kicker="Data Coverage"
      >
        {tab === "FX" || tab === "Bonds" ? (
          <>
            <p className="x1-muted">
              {tab === "FX"
                ? "ECB reference rates are daily information, not executable FX prices. Cross rates disclose their calculation."
                : "US Treasury par yields are daily published percent yields, not bond prices. Changes use basis points."}
            </p>
            <div className="x1-market-grid">
              {(tab === "FX" ? data?.quotes : data?.yields)?.map((q) => (
                <button
                  key={q.id}
                  className="x1-market-item"
                  onClick={() => openAsset(q.id)}
                >
                  <span>
                    <strong>{q.label}</strong>
                    <small>{q.id}</small>
                  </span>
                  <span>
                    <strong>
                      {number(q.value, tab === "FX" ? 4 : 2)}
                      {tab === "Bonds" ? "%" : ""}
                    </strong>
                    <small>
                      {q.state.replaceAll("_", " ")} ·{" "}
                      {q.sourceDate || "No observation"}
                    </small>
                  </span>
                </button>
              ))}
            </div>
            {tab === "FX" && (
              <button
                className="x1-text-button"
                onClick={() => analyze("close > sma(close, 20)")}
              >
                Filter the eligible daily FX universe
                <ArrowRight size={15} />
              </button>
            )}
          </>
        ) : (
          <Empty title="Data coverage note">
            <p>
              {gaps[tab]?.reason ??
                "Official reference data is shown where available."}
            </p>
            {gaps[tab]?.source && (
              <SourceLink href={gaps[tab].source}>
                Official source and methodology
              </SourceLink>
            )}
          </Empty>
        )}
      </Panel>
      <Panel title="Official public feeds" kicker="Reference provenance">
        <div className="x1-provider-list">
          {data?.providers.map((p) => (
            <div key={p.id}>
              <div className="x1-panel-head">
                <h3>{p.label}</h3>
                <span className="x1-badge">{p.state.replaceAll("_", " ")}</span>
              </div>
              <p>{p.reason}</p>
              <p className="x1-caption">
                Observation date: {p.lastDataDate || "Unavailable"} · Last
                successful retrieval: {moment(p.lastSuccessAt)} · {p.frequency}
              </p>
              <SourceLink href={p.sourceUrl}>Provider source</SourceLink>
              <SourceLink href={p.rightsUrl}>Use and rights</SourceLink>
            </div>
          ))}
        </div>
        <p className="x1-caption">
          Official public-data API fees: $0 for the connected datasets. Site
          compute and storage are usage-dependent and unmetered here. No
          subscriptions or billing were activated.
        </p>
      </Panel>
    </>
  );
}
