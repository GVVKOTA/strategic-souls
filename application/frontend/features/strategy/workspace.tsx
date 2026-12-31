"use client";
import Link from "next/link";
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  BookmarkPlus,
  Check,
  Compass,
  Download,
  Info,
  Layers,
  LineChart,
  PenTool,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import {
  compileFormula,
  formulaRequiresOhlc,
  requiredScanBars,
} from "../../../backend/engines/scan";
import { computeSignalAnalysis } from "../../../backend/engines/signal-score";
import { normalizeSectorFilterKey } from "../../../backend/engines/macro-exposure";
import type { MarketRegimeSnapshot } from "../../../backend/engines/market-regime";
import {
  SOUL_SCAN_EDUCATIONAL_DISCLAIMER,
  type GhostTwinMatch,
  type NearestMissItem,
  type RegimeBiasMirrorReceipt,
  type SetupAlignmentResult,
} from "../../../backend/engines/graveyard-dna";
import { NIFTY_50_BY_ID } from "../../../src/lib/nifty50-universe";
import {
  CLASSIC_50_PRESETS,
  findClassicPresetByFormula,
  findClassicPresetById,
  searchClassicPresets,
  type ClassicPreset,
  type ClassicPresetCategory,
} from "../../../backend/services/research/classic-presets";
import {
  DISCOVER_EXAMPLES,
  parseDiscoverQuery,
  type DiscoverBlueprint,
} from "../../../backend/services/research/discover-parser";
import {
  RESEARCH_GLOSSARY,
  SCAN_REQUEST_VERSION,
  compileTree,
  scanUniverseForPreset,
  treeFromFormula,
  validateResearch,
  type OutcomeDefinition,
  type ResearchDefinition,
  type RuleTree,
  type ScanUniversePreset,
} from "../../../backend/services/research/research";
import { formatIstTime } from "../../../backend/services/research/scan-quota";
import { TradingViewWidget } from "../../components/tradingview-widget";
import {
  Empty,
  Modal,
  Panel,
  SourceLink,
  WorkspaceSkeleton,
  api,
  moment,
  type Notice,
  type ScanRun,
  type WorkspaceState,
} from "../../components/workspace/shared";
import type { SoulScanSubView } from "../../components/workspace/global-menu";
import { IconPin, IconStrategy } from "../../components/workspace/ss-icons";
import { triggerGoFeedback } from "../../components/workspace/go-feedback";
import { ResearchInfo, RuleEditor } from "./controls";
import FormulaPickerModal from "./formula-picker-modal";
import GraveyardPanel from "./graveyard-panel";
import { useGraveyardHistory } from "./graveyard-history";
import EvaluatedSnapshot from "./evaluated-snapshot";
import SoulMemoryStrip from "./soul-memory-strip";
import StrategyScopeBar, { type X3Timeframe } from "./strategy-scope-bar";
import {
  cancelMarketScan,
  fetchActiveMarketScans,
  fetchUniverseReadiness,
  MarketScanStoppedError,
  waitForMarketScan,
  type MarketScanProgress,
  type UniverseReadinessView,
} from "./market-scan-client";
import {
  ADVANCED_PRO_PRESETS,
  cleanDrawTemplateName,
  computeNearMisses,
  deriveSoulNameFromFormula,
  exportScanResultsCsv,
  extractClassicPresetParameters,
  formatScanBarTimestamp,
  formatScanPrice,
  formatSignedPct,
  loosenFormulaThresholds,
  normalizeScanDisplayName,
  replaceFormulaToken,
  resultPhase,
  selectScan,
  sortScanRows,
  sourceBadgeLabel,
  type ScanSortKey,
} from "./scan-helpers";
import "./research.css";
import "./scanner-x54.css";
import "./strategy-workspace.css";
import "../graveyard/graveyard.css";
const FormulaLab = lazy(() => import("./formula-lab"));
const PatternDrawCanvas = lazy(() => import("./draw-canvas"));
const GraveyardEchoPanel = lazy(
  () => import("../graveyard/graveyard-echo-panel"),
);
type Props = {
  workspace: WorkspaceState | null;
  authenticated?: boolean;
  sessionPending: boolean;
  onRequireAuth?: () => void;
  reload: () => Promise<void>;
  notify: Notice;
  openAsset: (id: string) => void;
  onOpenCommunityWeb?: () => void;
  onOpenWatchlist?: () => void;
  initialFormula: string;
  initialInstrument?: string;
  initialUniversePreset?: ScanUniversePreset;
  initialWatchlistId?: string;
  initialSectorFilter?: string;
  onSectorFilterChange?: (next: string | null) => void;
  initialRunId?: string;
  panel: StrategyTab;
  onPanelChange: (panel: StrategyTab) => void;
  hidePanelSwitcher?: boolean;
  soulScanSub?: SoulScanSubView;
  onSoulScanSubChange?: (sub: SoulScanSubView) => void;
};
type StrategyTab = "scan" | "lab";
type ScanTierMode = "CLASSIC" | "ADVANCED";
type AdvancedEntryMode = "BUILD" | "DISCOVER" | "DRAW";
type UserTimeframe = X3Timeframe;
type ScanPhase =
  | "IDLE"
  | "RUNNING"
  | "COMPLETE"
  | "PARTIAL"
  | "NO_MATCHES"
  | "BLOCKED"
  | "FAILED"
  | "CANCELED";
const STRATEGY_DRAFT_STORAGE_KEY = "ss-x3-strategy-draft-v1";
const TIMEFRAME_LABEL: Record<string, string> = {
  "30m": "30m",
  "1h": "1H",
  "3h": "3H",
  "6h": "6H",
  "1d": "1D",
  "1wk": "Weekly",
  "1mo": "Monthly",
};
const DEFAULT_OUTCOME: OutcomeDefinition = {
  family: "POSITIVE_RETURN",
  horizon: 10,
  threshold: 0,
  target: 5,
  stop: 3,
  costBps: 0,
};
const DEFAULT_ADVANCED_TREE: RuleTree = {
  kind: "ALL",
  children: [
    {
      kind: "condition",
      rule: { id: "r1", field: "close", op: ">", value: 0 },
    },
    {
      kind: "condition",
      rule: { id: "r2", field: "rsi14", op: "<", value: 70 },
    },
  ],
};
const DEFAULT_ADVANCED_FORMULA = compileTree(DEFAULT_ADVANCED_TREE).formula;
export function FinancialCalendar() {
  return (
    <Panel title="Financial calendar">
      <ResearchInfo label="Source coverage">
        Source-hosted calendars are display only. Structured official schedules
        live in Global → Economic Calendar.
      </ResearchInfo>
      <div className="x1-actions">
        <SourceLink href="https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx">
          RBI
        </SourceLink>
        <SourceLink href="https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm">
          Federal Reserve
        </SourceLink>
        <SourceLink href="https://www.ecb.europa.eu/press/calendars/html/index.en.html">
          ECB
        </SourceLink>
      </div>
      <TradingViewWidget
        kind="calendar"
        title="Financial calendar · TradingView display only"
      />
    </Panel>
  );
}
export default function Strategy({
  workspace,
  authenticated = true,
  sessionPending,
  onRequireAuth,
  reload,
  notify,
  openAsset,
  onOpenCommunityWeb,
  onOpenWatchlist,
  initialFormula,
  initialInstrument,
  initialUniversePreset,
  initialWatchlistId,
  initialSectorFilter,
  onSectorFilterChange,
  initialRunId,
  panel: section,
  onPanelChange,
  hidePanelSwitcher = false,
  soulScanSub,
  onSoulScanSubChange,
}: Props) {
  const [scanTier, setScanTier] = useState<ScanTierMode>("CLASSIC");
  const [marketRegime, setMarketRegime] =
    useState<MarketRegimeSnapshot | null>(null);
  const [phase5NearestMisses, setPhase5NearestMisses] = useState<
    NearestMissItem[]
  >([]);
  const [phase5Alignments, setPhase5Alignments] = useState<
    Array<SetupAlignmentResult & { symbol: string; sector: string }>
  >([]);
  const [phase5GhostTwins, setPhase5GhostTwins] = useState<GhostTwinMatch[]>(
    [],
  );
  const [phase5BiasMirror, setPhase5BiasMirror] =
    useState<RegimeBiasMirrorReceipt | null>(null);
  const [phase5FastMs, setPhase5FastMs] = useState<number | null>(null);
  const [phase5Error, setPhase5Error] = useState<string | null>(null);
  const [sectorFilter, setSectorFilter] = useState<string | null>(() =>
    normalizeSectorFilterKey(initialSectorFilter),
  );
  useEffect(() => {
    const ctrl = new AbortController();
    void api<{ regime?: MarketRegimeSnapshot | null }>("/api/pulse", undefined, {
      signal: ctrl.signal,
      timeoutMs: 12_000,
    })
      .then((res) => {
        if (!ctrl.signal.aborted && res.regime) {
          setMarketRegime(res.regime);
          setPhase5Error(null);
        }
      })
      .catch((err) => {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
        setPhase5Error("Market regime context is temporarily unavailable.");
      });
    if (authenticated) {
      void api<{
        regime?: MarketRegimeSnapshot | null;
        biasMirror?: RegimeBiasMirrorReceipt | null;
        ghostTwins?: GhostTwinMatch[];
      }>("/api/strategy/scan?forensics=1", undefined, {
        signal: ctrl.signal,
        timeoutMs: 12_000,
      })
        .then((res) => {
          if (ctrl.signal.aborted) return;
          if (res.regime) setMarketRegime(res.regime);
          if (res.biasMirror) setPhase5BiasMirror(res.biasMirror);
          if (Array.isArray(res.ghostTwins)) {
            setPhase5GhostTwins(res.ghostTwins);
          }
          setPhase5Error(null);
        })
        .catch((err) => {
          if (ctrl.signal.aborted || (err as Error)?.name === "AbortError")
            return;
          setPhase5Error(
            "Private forensic context could not be loaded. Run a scan or refresh to retry.",
          );
        });
    }
    return () => ctrl.abort();
  }, [authenticated]);
  const [advancedEntry, setAdvancedEntry] =
    useState<AdvancedEntryMode>("BUILD");
  // Classic preset + editable formula state (presets themselves stay immutable!)
  const initialClassic = CLASSIC_50_PRESETS[0];
  const [classicPresetId, setClassicPresetId] = useState<string>(
    initialClassic.id,
  );
  const [classicFormula, setClassicFormula] = useState<string>(
    initialClassic.formula,
  );
  const [formulaPickerOpen, setFormulaPickerOpen] = useState(false);
  const [formulaQuery, setFormulaQuery] = useState("");
  const [formulaCategory, setFormulaCategory] = useState<
    "ALL" | ClassicPresetCategory
  >("ALL");
  const [expandedFormulaId, setExpandedFormulaId] = useState<string | null>(
    null,
  );
  const [activeInfoOpen, setActiveInfoOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  // Per-user D1 formula pins (optimistic with rollback)
  const [pinnedIds, setPinnedIds] = useState<string[]>(
    workspace?.pinnedFormulaIds ?? [],
  );
  const [pinningId, setPinningId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const nameManualRef = useRef(false);
  // Advanced rule tree + formula (single source of truth)
  const [tree, setTree] = useState<RuleTree>(DEFAULT_ADVANCED_TREE);
  const [advancedFormula, setAdvancedFormula] = useState<string>(
    DEFAULT_ADVANCED_FORMULA,
  );
  const [dslTreeSynced, setDslTreeSynced] = useState<boolean>(true);
  const [blockSwitchWarning, setBlockSwitchWarning] = useState<string>("");
  const [drawTemplateLabel, setDrawTemplateLabel] = useState<string>("");
  const [drawInitialRecipe, setDrawInitialRecipe] = useState<
    | {
        points: { x: number; y: number }[];
        windowBars: number;
        minPatternFit: number;
      }
    | undefined
  >(undefined);
  const [drawRecipeNonce, setDrawRecipeNonce] = useState<number>(0);
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [discoverBlueprint, setDiscoverBlueprint] =
    useState<DiscoverBlueprint | null>(null);
  const userInteractedRef = useRef(false);
  const initialScanSyncedRef = useRef(false);
  const [publishDraft, setPublishDraft] = useState<{
    scan: ScanRun;
    title: string;
    audience: "PUBLIC" | "FOLLOWERS";
  } | null>(null);
  const workspaceTopRef = useRef<HTMLDivElement>(null);
  const [scopedInstrument, setScopedInstrument] = useState<string>(
    initialInstrument?.trim() ?? "",
  );
  const [chosenScope, setScanSource] = useState<"MARKET" | "MY_WATCHLIST">(
    initialUniversePreset === "MY_WATCHLIST" ? "MY_WATCHLIST" : "MARKET",
  );
  const [featuredScans, setFeaturedScans] = useState<
    {
      id: string;
      label: string;
      presetId: string;
      formula: string;
      matched: number;
      eligible: number;
    }[]
  >([
    {
      id: "ema20-breakout",
      label: "EMA 20 Breakout",
      presetId: "classic-01-close-cross-above-ema20",
      formula: "crossesAbove(close, ema(close, 20))",
      matched: -1,
      eligible: 50,
    },
    {
      id: "rsi-oversold-30",
      label: "RSI Oversold < 30",
      presetId: "classic-25-rsi14-below-30",
      formula: "rsi(close, 14) < 30",
      matched: -1,
      eligible: 50,
    },
    {
      id: "volume-surge-15x",
      label: "Volume Surge 1.5x",
      presetId: "classic-11-volume-surge-1-5x",
      formula: "volume >= lag(sma(volume, 20), 1) * 1.5",
      matched: -1,
      eligible: 50,
    },
    {
      id: "macd-bullish-cross",
      label: "MACD Bullish Cross",
      presetId: "classic-07-macd-bullish-crossover",
      formula:
        "crossesAbove(macd(close, 12, 26), macdsignal(close, 12, 26, 9))",
      matched: -1,
      eligible: 50,
    },
  ]);
  const [guestPreviewScan, setGuestPreviewScan] = useState<ScanRun | null>(
    null,
  );
  const [classicCustomLabel, setClassicCustomLabel] = useState<string | null>(
    null,
  );
  const [universeReadiness, setUniverseReadiness] =
    useState<UniverseReadinessView | null>(null);
  const [activeJob, setActiveJob] = useState<MarketScanProgress | null>(null);
  const [scanErrorRetryable, setScanErrorRetryable] = useState(false);
  const [soulMemoryEnabled, setSoulMemoryEnabled] = useState(true);
  const [echoMode, setEchoMode] = useState<"NORMAL" | "ECHO">("NORMAL");
  const [soulMemoryRefreshNonce, setSoulMemoryRefreshNonce] = useState(0);
  const niftyReady =
    universeReadiness?.status === "READY" ||
    universeReadiness?.status === "PARTIAL";
  const exchangeAvailable =
    niftyReady ||
    (universeReadiness === null && (workspace?.marketScanAvailable ?? true));
  const scanSource = chosenScope;
  const exchangeScopeUnavailable =
    !exchangeAvailable && scanSource === "MARKET";
  const [watchlistId, setWatchlistId] = useState<string>(
    initialWatchlistId ?? "",
  );
  const [interval, setInterval] = useState<UserTimeframe>("1d");
  const draftHydratedRef = useRef(false);
  useEffect(() => {
    if (!soulScanSub || soulScanSub === "history") return;
    queueMicrotask(() => {
      if (soulScanSub === "quick") {
        setScanTier("CLASSIC");
      } else if (soulScanSub === "advanced") {
        setScanTier("ADVANCED");
        setAdvancedEntry("BUILD");
      } else if (soulScanSub === "ai") {
        setScanTier("ADVANCED");
        setAdvancedEntry("DISCOVER");
      } else if (soulScanSub === "draw") {
        setScanTier("ADVANCED");
        setAdvancedEntry("DRAW");
      }
    });
  }, [soulScanSub]);
  // Hydrate saved draft once on initial mount (never re-overwrites active state on workspace reloads or traps user in stale Advanced draft)
  useEffect(() => {
    if (draftHydratedRef.current) return;
    draftHydratedRef.current = true;
    if (initialFormula || initialInstrument || initialUniversePreset) return;
    try {
      const raw = window.localStorage.getItem(STRATEGY_DRAFT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<{
        classicPresetId: string;
        classicFormula: string;
        chosenScope: "MARKET" | "MY_WATCHLIST";
      }>;
      queueMicrotask(() => {
        const matchedPreset =
          typeof parsed.classicPresetId === "string"
            ? findClassicPresetById(parsed.classicPresetId)
            : null;
        const restoredFormula =
          typeof parsed.classicFormula === "string" &&
          parsed.classicFormula.trim()
            ? parsed.classicFormula.trim()
            : (matchedPreset?.formula ?? initialClassic.formula);
        if (matchedPreset) setClassicPresetId(matchedPreset.id);
        setClassicFormula(restoredFormula);
        setAdvancedFormula(restoredFormula);
        const parsedTree = treeFromFormula(restoredFormula);
        if (parsedTree) {
          setTree(parsedTree);
          setDslTreeSynced(true);
        } else {
          setDslTreeSynced(false);
        }
        if (parsed.chosenScope === "MARKET") {
          setScanSource("MARKET");
        }
      });
    } catch {
      /* Ignore storage failures */
    }
  }, [
    initialFormula,
    initialInstrument,
    initialUniversePreset,
    initialClassic.formula,
  ]);
  // Fetch EOD Nifty 50 match counts for One-Tap Daily Featured Scans
  useEffect(() => {
    const ctrl = new AbortController();
    void api<{
      featured?: {
        items?: {
          id: string;
          label: string;
          presetId: string;
          formula: string;
          matched: number;
          eligible: number;
        }[];
      };
    }>("/api/strategy/scan?featured=1", undefined, { signal: ctrl.signal })
      .then((res) => {
        if (
          !ctrl.signal.aborted &&
          Array.isArray(res.featured?.items) &&
          res.featured.items.length > 0
        ) {
          setFeaturedScans(res.featured.items);
        }
      })
      .catch((err) => {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
        setPhase5Error((prev) =>
          prev || "Daily featured scan counts are temporarily unavailable.",
        );
      });
    return () => ctrl.abort();
  }, []);
  // Persist current Strategy draft across reloads and guest sign-in handoff
  useEffect(() => {
    try {
      window.localStorage.setItem(
        STRATEGY_DRAFT_STORAGE_KEY,
        JSON.stringify({
          scanTier,
          classicPresetId,
          classicFormula,
          advancedFormula,
          chosenScope,
          interval,
          name,
        }),
      );
    } catch {
      /* Ignore storage quota errors */
    }
  }, [
    scanTier,
    classicPresetId,
    classicFormula,
    advancedFormula,
    chosenScope,
    interval,
    name,
  ]);
  // Explicit scan execution lifecycle & cancellation
  const [scanPhase, setScanPhase] = useState<ScanPhase>("IDLE");
  const [busy, setBusy] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [scanError, setScanError] = useState("");
  const [nameError, setNameError] = useState("");
  const [selectedScanId, setSelectedScanId] = useState<string | null>(
    initialRunId || null,
  );
  const [justCompletedId, setJustCompletedId] = useState<string | null>(null);
  const [runningContext, setRunningContext] = useState<{
    name: string;
    sourceLabel: string;
    timeframeLabel: string;
  } | null>(null);
  // Results analysis controls (sorting, top-8 expansion, score breakdown popover, quick watchlist add)
  const [resultSort, setResultSort] = useState<ScanSortKey>("score_desc");
  const [showAllMatches, setShowAllMatches] = useState(false);
  const [openScoreId, setOpenScoreId] = useState<string | null>(null);
  const [universeTableOpen, setUniverseTableOpen] = useState<boolean | null>(
    null,
  );
  const [addingWatchId, setAddingWatchId] = useState<string | null>(null);
  // GRAVEYARD filters & actions
  const [graveyardFilter, setGraveyardFilter] = useState<
    "ALL" | "CLASSIC" | "ADVANCED" | "RETIRED"
  >("ALL");
  const [graveyardQuery, setGraveyardQuery] = useState("");
  const [linkedScan, setLinkedScan] = useState<{
    workspace: WorkspaceState | null;
    id: string;
    scan: ScanRun | null;
  } | null>(null);
  const [paramDrafts, setParamDrafts] = useState<Record<string, string>>({});
  const [review, setReview] = useState<ScanRun | null>(null);
  useEffect(() => {
    if (!authenticated) {
      queueMicrotask(() => {
        setSelectedScanId(null);
        setLinkedScan(null);
      });
    } else if (initialRunId) {
      queueMicrotask(() => {
        setSelectedScanId(initialRunId);
        setJustCompletedId(initialRunId);
      });
    }
  }, [initialRunId, authenticated]);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [deletedScanIds, setDeletedScanIds] = useState<string[]>([]);
  const [deletingScanId, setDeletingScanId] = useState<string | null>(null);
  const [bulkDeletingScans, setBulkDeletingScans] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const lock = useRef(false);
  const runSeqRef = useRef(0);
  const scanAbortRef = useRef<AbortController | null>(null);
  const scanRequestRef = useRef<{ signature: string; id: string } | null>(null);
  const reviewKeyRef = useRef<{ sig: string; id: string } | null>(null);
  const resultsRef = useRef<HTMLElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  // Fetch Nifty 50 universe readiness & recover any in-flight durable job on mount/reload
  useEffect(() => {
    let alive = true;
    void fetchUniverseReadiness().then((status) => {
      if (alive && status) setUniverseReadiness(status);
    });
    if (!authenticated)
      return () => {
        alive = false;
      };
    const ctrl = new AbortController();
    void fetchActiveMarketScans()
      .then(async (jobs) => {
        const running = jobs[0];
        if (!alive || !running?.jobId || lock.current) return;
        const seq = ++runSeqRef.current;
        scanAbortRef.current = ctrl;
        lock.current = true;
        setBusy(true);
        setScanPhase("RUNNING");
        setActiveJob(running);
        setRunningContext({
          name: running.name || "Market Scan",
          sourceLabel: running.universePreset
            ? sourceBadgeLabel(running.universePreset)
            : "Saved scope",
          timeframeLabel: running.interval
            ? (TIMEFRAME_LABEL[running.interval] ?? running.interval)
            : "",
        });
        try {
          const completed = await waitForMarketScan(
            running,
            ctrl.signal,
            (st) => {
              if (alive && seq === runSeqRef.current) setActiveJob(st);
            },
          );
          if (!alive || seq !== runSeqRef.current) return;
          await reload();
          if (!alive || seq !== runSeqRef.current) return;
          setSelectedScanId(completed.id);
          setJustCompletedId(completed.id);
          const phase = resultPhase(completed);
          setScanPhase(phase);
          notify(
            phase === "PARTIAL"
              ? "Partial results saved to Scan History."
              : "Resumed scan completed and saved to Scan History.",
          );
        } catch (err) {
          if (!alive || ctrl.signal.aborted || seq !== runSeqRef.current)
            return;
          setScanPhase(
            err instanceof MarketScanStoppedError && err.state === "CANCELLED"
              ? "CANCELED"
              : "FAILED",
          );
          setScanErrorRetryable(false);
          setScanError(
            err instanceof Error
              ? err.message
              : "Resumed scan did not complete.",
          );
        } finally {
          if (alive && seq === runSeqRef.current) {
            scanAbortRef.current = null;
            lock.current = false;
            setBusy(false);
            setActiveJob(null);
            setRunningContext(null);
          }
        }
      })
      .catch((err) => {
        if (!alive || ctrl.signal.aborted || (err as Error)?.name === "AbortError")
          return;
        setScanError(
          err instanceof Error
            ? err.message
            : "Could not check pending scan job status.",
        );
      });
    return () => {
      alive = false;
      ctrl.abort();
      if (scanAbortRef.current === ctrl) {
        scanAbortRef.current = null;
        lock.current = false;
        setBusy(false);
        setActiveJob(null);
        setRunningContext(null);
        setScanPhase("IDLE");
      }
    };
  }, [authenticated, reload, notify]);
  // Cleanup any in-flight scan abort controller on unmount
  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
    };
  }, []);
  // Sync D1 formula pins from workspace payload
  useEffect(() => {
    const incoming = workspace?.pinnedFormulaIds;
    if (!incoming) return;
    let alive = true;
    queueMicrotask(() => {
      if (alive) setPinnedIds(incoming);
    });
    return () => {
      alive = false;
    };
  }, [workspace?.pinnedFormulaIds]);
  // Sync single-asset scope when launched via "Scan Asset"
  useEffect(() => {
    const clean = (initialInstrument ?? "").trim();
    if (!clean) return;
    let alive = true;
    queueMicrotask(() => {
      if (!alive) return;
      setScopedInstrument(clean);
      setScanSource("MARKET");
    });
    return () => {
      alive = false;
    };
  }, [initialInstrument]);
  // Handle "Try this formula" handoff from Community (never auto-runs!)
  useEffect(() => {
    const clean = initialFormula.trim();
    if (!clean) return;
    let alive = true;
    queueMicrotask(() => {
      if (!alive) return;
      const matched = findClassicPresetByFormula(clean);
      const parsed = treeFromFormula(clean);
      if (parsed) {
        setTree(parsed);
        setDslTreeSynced(true);
      } else {
        setDslTreeSynced(false);
      }
      setAdvancedFormula(clean);
      if (matched) {
        setScanTier("CLASSIC");
        setClassicPresetId(matched.id);
        setClassicFormula(matched.formula);
        setClassicCustomLabel(null);
        nameManualRef.current = false;
        setName(deriveSoulNameFromFormula(matched.formula, matched.label));
      } else {
        setScanTier("ADVANCED");
        setAdvancedEntry("BUILD");
        nameManualRef.current = false;
        setName(deriveSoulNameFromFormula(clean));
      }
    });
    return () => {
      alive = false;
    };
  }, [initialFormula]);
  // Watchlists
  const watchlists = useMemo(
    () => (workspace?.records ?? []).filter((r) => r.kind === "watchlist"),
    [workspace?.records],
  );
  const activeWatchlist = useMemo(
    () => watchlists.find((w) => w.id === watchlistId) ?? watchlists[0] ?? null,
    [watchlists, watchlistId],
  );
  const watchlistItems = activeWatchlist?.payload.items ?? [];
  const activePreset = useMemo(
    () => findClassicPresetById(classicPresetId) ?? CLASSIC_50_PRESETS[0],
    [classicPresetId],
  );
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const filteredPresets = useMemo(() => {
    const matches = searchClassicPresets(formulaQuery, formulaCategory);
    const byAvailability = (list: ClassicPreset[]) => [
      ...list.filter((p) => !p.requiresOhlc),
      ...list.filter((p) => p.requiresOhlc),
    ];
    const pinned = byAvailability(matches.filter((p) => pinnedSet.has(p.id)));
    const unpinned = byAvailability(
      matches.filter((p) => !pinnedSet.has(p.id)),
    );
    return { pinned, unpinned, total: matches.length };
  }, [formulaQuery, formulaCategory, pinnedSet]);
  const isClassicCustomized =
    classicFormula.trim() !== activePreset.formula.trim();
  const displayClassicTitle =
    classicCustomLabel ||
    (isClassicCustomized
      ? `Custom · ${classicFormula.trim().slice(0, 48)}`
      : activePreset.label);
  const editableClassicParams = useMemo(
    () => extractClassicPresetParameters(classicFormula),
    [classicFormula],
  );
  const effectiveFormula =
    scanTier === "CLASSIC" ? classicFormula : advancedFormula;
  const formulaCompile = useMemo(() => {
    try {
      const compiled = compileFormula(effectiveFormula);
      return {
        ok: true as const,
        compiled,
        minBars: requiredScanBars(compiled.ast),
      };
    } catch (e) {
      return { ok: false as const, error: (e as Error).message };
    }
  }, [effectiveFormula]);
  const activeFormulaNeedsOhlc = useMemo(
    () => formulaRequiresOhlc(effectiveFormula),
    [effectiveFormula],
  );
  const dailyOnlyScope = !(
    universeReadiness?.eligibleTimeframes?.some((t) => t !== "1d") ?? false
  );
  useEffect(() => {
    if (dailyOnlyScope && interval !== "1d") {
      queueMicrotask(() => setInterval("1d"));
    }
  }, [dailyOnlyScope, interval]);
  // Select latest scan cleanly, prioritizing explicit completed scan
  const graveyard = useGraveyardHistory(authenticated ? workspace : null);
  const scans = useMemo(
    () =>
      deletedScanIds.length === 0
        ? graveyard.scans
        : graveyard.scans.filter((s) => !deletedScanIds.includes(s.id)),
    [graveyard.scans, deletedScanIds],
  );
  const zeroMatchSavedCount = useMemo(
    () => scans.filter((s) => s.payload.results?.matches === 0).length,
    [scans],
  );
  const linked =
    linkedScan?.workspace === workspace && linkedScan.id === selectedScanId
      ? linkedScan
      : null;
  const activeScan = useMemo(
    () =>
      authenticated
        ? selectScan(scans, selectedScanId, linked?.scan ?? null)
        : guestPreviewScan,
    [authenticated, scans, selectedScanId, linked, guestPreviewScan],
  );
  useEffect(() => {
    if (!authenticated || !selectedScanId || activeScan || linked) return;
    const controller = new AbortController();
    void api<ScanRun>(
      "/api/x1/workspace?scanId=" + encodeURIComponent(selectedScanId),
      undefined,
      { signal: controller.signal },
    )
      .then((scan) => {
        if (controller.signal.aborted) return;
        if (scan.id !== selectedScanId)
          throw new Error("Unexpected saved scan.");
        setLinkedScan({ workspace, id: selectedScanId, scan });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLinkedScan({ workspace, id: selectedScanId, scan: null });
      });
    return () => controller.abort();
  }, [activeScan, authenticated, linked, selectedScanId, workspace]);
  // Smooth-scroll to Scan Results ONLY after an explicit Run Scan completes
  useEffect(() => {
    if (!justCompletedId) return;
    const el = resultsRef.current;
    if (el) {
      const reduced = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      el.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        block: "start",
      });
    }
    const timer = window.setTimeout(() => setJustCompletedId(null), 1500);
    return () => window.clearTimeout(timer);
  }, [justCompletedId]);
  function invalidatePendingRun() {
    if (busy) {
      runSeqRef.current += 1;
      scanAbortRef.current?.abort();
      scanAbortRef.current = null;
      lock.current = false;
      setBusy(false);
      setActiveJob(null);
      setRunningContext(null);
      setScanPhase("CANCELED");
    }
  }
  function scrollStrategyTop() {
    const el = workspaceTopRef.current;
    if (!el) return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    el.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "start",
    });
  }
  function syncRuleTree(formula: string) {
    const parsed = treeFromFormula(formula);
    if (parsed) {
      setTree(parsed);
      setDslTreeSynced(true);
    } else {
      setDslTreeSynced(false);
    }
    setBlockSwitchWarning("");
  }
  function syncLeftPanelFromScan(scan: ScanRun) {
    const formula = scan.payload.rule?.formula?.trim() ?? "";
    const researchMeta = scan.payload.research;
    const presetRaw = researchMeta?.universePreset;
    const nextScope: "MARKET" | "MY_WATCHLIST" =
      presetRaw === "MY_WATCHLIST" ? "MY_WATCHLIST" : "MARKET";
    setScanSource(nextScope);
    if (nextScope === "MY_WATCHLIST" && researchMeta?.watchlistId) {
      setWatchlistId(researchMeta.watchlistId);
    }
    const rawTf = (researchMeta?.interval ??
      scan.payload.interval ??
      "1d") as X3Timeframe;
    setInterval(dailyOnlyScope ? "1d" : rawTf);
    setScanError("");
    setNameError("");
    setBlockSwitchWarning("");
    if (scan.mode === "SIMPLE") {
      setScanTier("CLASSIC");
      const matched =
        (scan.payload.rule?.presetId
          ? findClassicPresetById(scan.payload.rule.presetId)
          : undefined) ??
        (formula ? findClassicPresetByFormula(formula) : undefined);
      const effectiveClassicFormula =
        formula || matched?.formula || initialClassic.formula;
      if (matched) {
        setClassicPresetId(matched.id);
        setClassicCustomLabel(
          scan.name && scan.name.trim() !== matched.label
            ? scan.name.trim()
            : null,
        );
      } else {
        setClassicCustomLabel(scan.name?.trim() || null);
      }
      setClassicFormula(effectiveClassicFormula);
      setAdvancedFormula(effectiveClassicFormula);
      syncRuleTree(effectiveClassicFormula);
      nameManualRef.current = false;
      setName(scan.name || "");
      return;
    }
    setScanTier("ADVANCED");
    const isDrawScan =
      scan.payload.origin === "DRAW" ||
      Boolean(scan.payload.patternRecipe) ||
      /^drawPattern\(/i.test(formula);
    if (isDrawScan) {
      setAdvancedEntry("DRAW");
      if (scan.payload.patternRecipe) {
        setDrawInitialRecipe(scan.payload.patternRecipe);
        setDrawRecipeNonce((n) => n + 1);
      }
      setDrawTemplateLabel(scan.name || "");
      nameManualRef.current = false;
      setName(scan.name || "");
      return;
    }
    const targetAdvFormula =
      formula || researchMeta?.formula || DEFAULT_ADVANCED_FORMULA;
    if (scan.payload.origin === "DISCOVER") {
      setAdvancedEntry("DISCOVER");
      const queryLabel = scan.name?.trim() || targetAdvFormula;
      setDiscoverQuery(queryLabel);
      const reparsed = parseDiscoverQuery(queryLabel);
      if (reparsed.supported && reparsed.formula === targetAdvFormula) {
        setDiscoverBlueprint(reparsed);
      } else {
        setDiscoverBlueprint({
          parserVersion: "x51-discover-deterministic-1",
          originalQuery: queryLabel,
          supported: true,
          formula: targetAdvFormula,
          canonicalRule: null,
          clauses: [],
          assumptions: [],
          unsupportedPhrases: [],
          interpretationConfidence: "HIGH",
          suggestedTimeframe: "1d",
          suggestedHorizon: 10,
          humanSummary: queryLabel,
        });
      }
    } else {
      setAdvancedEntry("BUILD");
    }
    setAdvancedFormula(targetAdvFormula);
    syncRuleTree(targetAdvFormula);
    nameManualRef.current = false;
    setName(scan.name || deriveSoulNameFromFormula(targetAdvFormula));
  }
  useEffect(() => {
    if (
      !authenticated ||
      initialScanSyncedRef.current ||
      userInteractedRef.current ||
      initialFormula ||
      initialInstrument ||
      initialUniversePreset ||
      !activeScan
    ) {
      return;
    }
    initialScanSyncedRef.current = true;
    queueMicrotask(() => {
      syncLeftPanelFromScan(activeScan);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    authenticated,
    activeScan,
    initialFormula,
    initialInstrument,
    initialUniversePreset,
  ]);
  function selectMode(nextTier: ScanTierMode) {
    userInteractedRef.current = true;
    // prettier-ignore
    const switchingFromClassic = scanTier === "CLASSIC" && nextTier === "ADVANCED";
    const switchingFromAdvanced =
      scanTier === "ADVANCED" && nextTier === "CLASSIC";
    setScanTier(nextTier);
    onSoulScanSubChange?.(
      nextTier === "CLASSIC"
        ? "quick"
        : advancedEntry === "DISCOVER"
          ? "ai"
          : advancedEntry === "DRAW"
            ? "draw"
            : "advanced",
    );
    setScanError("");
    setNameError("");
    setBlockSwitchWarning("");
    if (nextTier === "ADVANCED") {
      const targetFormula =
        switchingFromClassic && classicFormula.trim()
          ? classicFormula.trim()
          : advancedFormula;
      if (switchingFromClassic && targetFormula) {
        setAdvancedFormula(targetFormula);
      }
      syncRuleTree(targetFormula);
      if (advancedEntry === "DRAW") {
        if (!nameManualRef.current) {
          setName(
            drawTemplateLabel ? cleanDrawTemplateName(drawTemplateLabel) : "",
          );
        }
      } else if (advancedEntry === "DISCOVER") {
        if (!nameManualRef.current) {
          setName(
            discoverQuery.trim() ? discoverQuery.trim().slice(0, 64) : "",
          );
        }
      } else if (switchingFromClassic) {
        nameManualRef.current = false;
        setName(deriveSoulNameFromFormula(targetFormula, displayClassicTitle));
      } else if (!nameManualRef.current) {
        setName(deriveSoulNameFromFormula(targetFormula));
      }
    } else {
      if (interval === "3h" || interval === "6h") {
        setInterval("1d");
      }
      if (switchingFromAdvanced && advancedFormula.trim()) {
        const matched = findClassicPresetByFormula(advancedFormula.trim());
        if (matched) {
          setClassicPresetId(matched.id);
          setClassicFormula(matched.formula);
          setClassicCustomLabel(null);
        }
      }
      if (!nameManualRef.current) {
        setName("");
      }
    }
    scrollStrategyTop();
  }
  function selectAdvancedEntry(nextEntry: AdvancedEntryMode) {
    userInteractedRef.current = true;
    setAdvancedEntry(nextEntry);
    onSoulScanSubChange?.(
      nextEntry === "DISCOVER"
        ? "ai"
        : nextEntry === "DRAW"
          ? "draw"
          : "advanced",
    );
    setScanError("");
    setNameError("");
    setBlockSwitchWarning("");
    if (nextEntry === "BUILD") {
      syncRuleTree(advancedFormula);
      if (!nameManualRef.current) {
        setName(deriveSoulNameFromFormula(advancedFormula));
      }
    } else if (nextEntry === "DISCOVER") {
      if (!nameManualRef.current) {
        setName(discoverQuery.trim() ? discoverQuery.trim().slice(0, 64) : "");
      }
    } else if (nextEntry === "DRAW") {
      if (!nameManualRef.current) {
        setName(
          drawTemplateLabel ? cleanDrawTemplateName(drawTemplateLabel) : "",
        );
      }
    }
    scrollStrategyTop();
  }
  function applyClassicPreset(preset: ClassicPreset) {
    userInteractedRef.current = true;
    setClassicPresetId(preset.id);
    setClassicCustomLabel(null);
    setParamDrafts({});
    setClassicFormula(preset.formula);
    setAdvancedFormula(preset.formula);
    syncRuleTree(preset.formula);
    setScanError("");
    if (scanTier === "ADVANCED") {
      if (!nameManualRef.current) {
        setName(deriveSoulNameFromFormula(preset.formula, preset.label));
      }
      setAdvancedEntry("BUILD");
      return;
    }
    if (!nameManualRef.current) setName("");
  }
  function handleScopeChange(nextScope: "MARKET" | "MY_WATCHLIST") {
    if (nextScope !== scanSource) setScopedInstrument("");
    setScanSource(nextScope);
    setScanError("");
  }
  async function saveClassicCopy() {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    if (!formulaCompile.ok) {
      setScanError(formulaCompile.error);
      return;
    }
    if (savingDraft) return;
    const cleanName =
      name.trim().length >= 3
        ? name.trim()
        : deriveSoulNameFromFormula(classicFormula, displayClassicTitle);
    if (cleanName.length < 3) {
      setScanError("Enter a Soul name of at least 3 characters before saving.");
      return;
    }
    setSavingDraft(true);
    try {
      await api("/api/x1/workspace", {
        action: "save-scan-draft",
        requestId: crypto.randomUUID(),
        definition: {
          name: cleanName,
          description:
            `Saved private rule copy based on ${activePreset.label}: ${classicFormula}`.slice(
              0,
              1900,
            ),
          formula: classicFormula,
          mode: "SIMPLE",
          universe: scanUniverseForPreset(scanSource),
          universePreset: scanSource,
          interval,
          partialPolicy: "ALLOW_UNKNOWN",
          outcome: DEFAULT_OUTCOME,
          instrumentIds: scopedInstrument ? [scopedInstrument] : [],
        },
      });
      await reload();
      triggerGoFeedback("Formula saved", `draft-${crypto.randomUUID()}`, true);
      notify("Saved private formula copy to your account.");
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not save formula copy.",
        true,
      );
    } finally {
      setSavingDraft(false);
    }
  }
  async function togglePin(presetId: string) {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    if (pinningId) return;
    const currentlyPinned = pinnedSet.has(presetId);
    const optimistic = currentlyPinned
      ? pinnedIds.filter((id) => id !== presetId)
      : [presetId, ...pinnedIds.filter((id) => id !== presetId)];
    setPinnedIds(optimistic);
    setPinningId(presetId);
    try {
      const res = await api<{
        ok: boolean;
        pinned: boolean;
        pinnedFormulaIds: string[];
      }>("/api/x1/workspace", {
        action: currentlyPinned ? "unpin-formula" : "pin-formula",
        formulaId: presetId,
      });
      setPinnedIds(res.pinnedFormulaIds);
      triggerGoFeedback(
        currentlyPinned ? "Formula unpinned" : "Formula pinned",
        `pin-${presetId}-${currentlyPinned ? "off" : "on"}-${crypto.randomUUID()}`,
        true,
      );
    } catch (err) {
      setPinnedIds(pinnedIds);
      notify(
        err instanceof Error ? err.message : "Could not update formula pin.",
        true,
      );
    } finally {
      setPinningId(null);
    }
  }
  function handleDiscoverParse() {
    const trimmed = discoverQuery.trim();
    if (!trimmed) return;
    const blueprint = parseDiscoverQuery(trimmed);
    setDiscoverBlueprint(blueprint);
    setScanError("");
    if (blueprint.formula) {
      setAdvancedFormula(blueprint.formula);
      const parsed = treeFromFormula(blueprint.formula);
      if (parsed) {
        setTree(parsed);
        setDslTreeSynced(true);
      } else {
        setDslTreeSynced(false);
      }
      if (!nameManualRef.current) {
        const suggested = trimmed.slice(0, 64);
        if (suggested.length >= 3) setName(suggested);
      }
    }
  }
  function requireScanName(message: string) {
    setNameError(message);
    nameRef.current?.focus();
  }
  async function handleCancelScan() {
    if (!busy || cancelPending) return;
    const jobId = activeJob?.jobId;
    if (!jobId) {
      invalidatePendingRun();
      setScanErrorRetryable(true);
      setScanError(
        "Stopped waiting in this tab. Retry the same request to confirm whether the scan finished.",
      );
      return;
    }
    const seq = runSeqRef.current;
    setCancelPending(true);
    try {
      const status = await cancelMarketScan(jobId);
      if (seq !== runSeqRef.current || status.state !== "CANCELLED") return;
      invalidatePendingRun();
      scanRequestRef.current = null;
      setScanErrorRetryable(false);
      setScanError("Scan cancelled. Your scan quota was not charged.");
    } catch {
      if (seq === runSeqRef.current)
        notify(
          "Cancellation could not be confirmed. Checking the scan status.",
          true,
        );
    } finally {
      setCancelPending(false);
    }
  }
  async function runGuestPreview(
    overrideFormula?: string,
    overrideTitle?: string,
    overrideInterval?: X3Timeframe,
  ) {
    if (lock.current || busy) return;
    const f = (overrideFormula ?? classicFormula).trim();
    if (!f) return;
    if (!overrideFormula && !formulaCompile.ok) {
      setScanPhase("BLOCKED");
      setScanErrorRetryable(false);
      setScanError(formulaCompile.error);
      return;
    }
    const activeIv = overrideInterval ?? interval;
    lock.current = true;
    setBusy(true);
    setScanPhase("RUNNING");
    setScanError("");
    setRunningContext({
      name: overrideTitle || deriveSoulNameFromFormula(f, displayClassicTitle),
      sourceLabel: "Nifty 50",
      timeframeLabel: TIMEFRAME_LABEL[activeIv] ?? activeIv,
    });
    const seq = ++runSeqRef.current;
    scanAbortRef.current?.abort();
    const ctrl = new AbortController();
    scanAbortRef.current = ctrl;
    try {
      const res = await api<{
        ok: boolean;
        id: string;
        results: ScanRun["payload"]["results"];
        breadth?: ScanRun["payload"]["breadth"];
        source?: string;
        regime?: MarketRegimeSnapshot | null;
        fastPath?: { durationMs: number } | null;
        nearestMisses?: NearestMissItem[];
        alignmentScores?: Array<
          SetupAlignmentResult & { symbol: string; sector: string }
        >;
      }>(
        "/api/strategy/scan",
        {
          action: "preview-classic",
          formula: f,
          interval: activeIv,
          ...(sectorFilter ? { sectorFilter } : {}),
        },
        { signal: ctrl.signal, timeoutMs: 25_000 },
      );
      if (seq !== runSeqRef.current) return;
      if (res.regime) setMarketRegime(res.regime);
      setPhase5FastMs(res.fastPath?.durationMs ?? null);
      setPhase5NearestMisses(
        Array.isArray(res.nearestMisses) ? res.nearestMisses : [],
      );
      setPhase5Alignments(
        Array.isArray(res.alignmentScores) ? res.alignmentScores : [],
      );
      const previewRun: ScanRun = {
        id: res.id || `preview-${seq}`,
        mode: "SIMPLE",
        name:
          overrideTitle || deriveSoulNameFromFormula(f, displayClassicTitle),
        digest: "preview",
        created_at: res.results?.asOf || "",
        payload: {
          interval: activeIv,
          knownAtPolicy: "Deterministic Classic preview on completed bars.",
          rule: { formula: f },
          results: res.results,
          ...(res.breadth ? { breadth: res.breadth } : {}),
        },
      };
      setGuestPreviewScan(previewRun);
      setShowAllMatches(false);
      setOpenScoreId(null);
      setUniverseTableOpen(null);
      setScanPhase(resultPhase(res));
      resultsRef.current?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
    } catch (err) {
      if (seq !== runSeqRef.current || ctrl.signal.aborted) return;
      const typed = err as Error & { status?: number; retryable?: boolean };
      const isClientErr =
        typed.retryable === false ||
        (typeof typed.status === "number" &&
          typed.status >= 400 &&
          typed.status < 500);
      setScanPhase(isClientErr ? "BLOCKED" : "FAILED");
      setScanError(
        err instanceof Error ? err.message : "Preview scan unavailable.",
      );
      setScanErrorRetryable(!isClientErr);
    } finally {
      lock.current = false;
      if (seq === runSeqRef.current) setBusy(false);
    }
  }
  async function executeScan(overrideClassic?: {
    formula: string;
    label: string;
    presetId?: string;
  }) {
    if (sessionPending) return;
    const targetTier: ScanTierMode = overrideClassic ? "CLASSIC" : scanTier;
    const targetFormula = overrideClassic
      ? overrideClassic.formula
      : targetTier === "CLASSIC"
        ? classicFormula
        : advancedFormula;
    const targetSource: ScanUniversePreset = overrideClassic
      ? "MARKET"
      : scanSource;
    const targetInterval: X3Timeframe = overrideClassic ? "1d" : interval;
    if (!overrideClassic && discoverBlocked) {
      setScanPhase("BLOCKED");
      setScanErrorRetryable(false);
      setScanError(
        discoverQuery.trim()
          ? "Click Build to compile your Discover query into a runnable rule before running."
          : "Enter a setup description and click Build first.",
      );
      return;
    }
    // Allow guests zero-friction Classic preset previews on Nifty 50; prompt sign-in for Advanced or Watchlist.
    if (!authenticated) {
      if (targetTier === "CLASSIC" && targetSource === "MARKET") {
        await runGuestPreview(
          targetFormula,
          overrideClassic?.label ?? displayClassicTitle,
          targetInterval,
        );
        return;
      }
      onRequireAuth?.();
      return;
    }
    if (lock.current || busy) return;
    if (exchangeScopeUnavailable && targetSource === "MARKET") {
      setScanPhase("BLOCKED");
      setScanErrorRetryable(
        universeReadiness?.status === "WARMING" ||
          universeReadiness?.status === "RATE_LIMITED",
      );
      setScanError(
        universeReadiness?.reason ??
          "Markets data is unavailable. Check Source for coverage or select Watchlist.",
      );
      return;
    }
    const cleanName =
      targetTier === "CLASSIC"
        ? (
            overrideClassic?.label ??
            deriveSoulNameFromFormula(targetFormula, displayClassicTitle)
          ).trim()
        : (overrideClassic?.label ?? name).trim() ||
          deriveSoulNameFromFormula(targetFormula);
    if ([...cleanName].length < 3) {
      requireScanName(
        cleanName
          ? "Enter a Soul name of at least 3 characters."
          : "Enter a Soul name.",
      );
      return;
    }
    setNameError("");
    if (targetSource === "MY_WATCHLIST" && watchlistItems.length === 0) {
      setScanPhase("BLOCKED");
      setScanError(
        "Your Watchlist is empty. Add instruments or switch to Markets.",
      );
      return;
    }
    if (!overrideClassic && !formulaCompile.ok) {
      setScanPhase("BLOCKED");
      setScanError(formulaCompile.error);
      return;
    }
    const autoDescription =
      targetTier === "CLASSIC"
        ? `${overrideClassic?.label ?? displayClassicTitle}: ${targetFormula}`
        : `Advanced rule evaluation for ${cleanName}: ${targetFormula}`.slice(
            0,
            1900,
          );
    const requestDef: ResearchDefinition = {
      name: cleanName,
      description:
        autoDescription.length >= 10
          ? autoDescription
          : `Deterministic scan evaluation for ${cleanName}.`,
      formula: targetFormula,
      mode: targetTier === "CLASSIC" ? "SIMPLE" : "ADVANCED",
      universe: scanUniverseForPreset(targetSource),
      universePreset: targetSource,
      ...(targetSource === "MY_WATCHLIST" && activeWatchlist
        ? { watchlistId: activeWatchlist.id }
        : {}),
      ...(targetSource !== "MY_WATCHLIST" && sectorFilter
        ? { sectorFilter }
        : {}),
      interval: targetInterval,
      partialPolicy: "ALLOW_UNKNOWN",
      outcome: DEFAULT_OUTCOME,
      instrumentIds:
        scopedInstrument && !overrideClassic ? [scopedInstrument] : [],
    };
    try {
      validateResearch(requestDef as unknown as Record<string, unknown>);
    } catch (err) {
      setScanPhase("BLOCKED");
      setScanError((err as Error).message);
      return;
    }
    lock.current = true;
    setBusy(true);
    setScanPhase("RUNNING");
    setScanError("");
    setRunningContext({
      name: requestDef.name,
      sourceLabel:
        !overrideClassic && scopedInstrument
          ? scopedInstrument
          : sourceBadgeLabel(targetSource),
      timeframeLabel: TIMEFRAME_LABEL[targetInterval] ?? targetInterval,
    });
    const seq = ++runSeqRef.current;
    scanAbortRef.current?.abort();
    const ctrl = new AbortController();
    scanAbortRef.current = ctrl;
    const request = {
      action: "run-scan",
      scanRequestVersion: SCAN_REQUEST_VERSION,
      scanTier: targetTier,
      origin: targetTier === "CLASSIC" ? "CLASSIC" : advancedEntry,
      ...requestDef,
    };
    const signature = JSON.stringify(request);
    if (scanRequestRef.current?.signature !== signature) {
      scanRequestRef.current = { signature, id: crypto.randomUUID() };
    }
    try {
      const initial = await api<
        MarketScanProgress & {
          regime?: MarketRegimeSnapshot | null;
          fastPath?: { durationMs: number } | null;
          nearestMisses?: NearestMissItem[];
          alignmentScores?: Array<
            SetupAlignmentResult & { symbol: string; sector: string }
          >;
          ghostTwins?: GhostTwinMatch[];
          biasMirror?: RegimeBiasMirrorReceipt | null;
        }
      >(
        "/api/strategy/scan",
        { ...request, requestId: scanRequestRef.current.id },
        { signal: ctrl.signal, timeoutMs: 65_000 },
      );
      if (seq !== runSeqRef.current) return;
      if (initial.regime) setMarketRegime(initial.regime);
      setPhase5FastMs(initial.fastPath?.durationMs ?? null);
      setPhase5NearestMisses(
        Array.isArray(initial.nearestMisses) ? initial.nearestMisses : [],
      );
      setPhase5Alignments(
        Array.isArray(initial.alignmentScores) ? initial.alignmentScores : [],
      );
      if (Array.isArray(initial.ghostTwins)) {
        setPhase5GhostTwins(initial.ghostTwins);
      }
      if (initial.biasMirror) setPhase5BiasMirror(initial.biasMirror);
      const res = await waitForMarketScan(initial, ctrl.signal, (status) => {
        if (seq === runSeqRef.current) setActiveJob(status);
      });
      if (seq !== runSeqRef.current) return;
      await reload();
      void fetchUniverseReadiness().then((status) => {
        if (status) setUniverseReadiness(status);
      });
      if (seq !== runSeqRef.current) return;
      scanRequestRef.current = null;
      setSelectedScanId(res.id);
      setJustCompletedId(res.id);
      setShowAllMatches(false);
      setOpenScoreId(null);
      setSoulMemoryRefreshNonce((n) => n + 1);
      setUniverseTableOpen(null);
      const phase = resultPhase(res);
      setScanPhase(phase);
      notify(
        phase === "PARTIAL"
          ? "Partial results saved to Scan History."
          : "Scan completed and saved to Scan History.",
      );
    } catch (err) {
      if (seq !== runSeqRef.current) return;
      const typed = err as Error & {
        errorCode?: string;
        retryable?: boolean;
        status?: number;
      };
      if (
        err instanceof MarketScanStoppedError ||
        (typeof typed.status === "number" &&
          typed.status >= 400 &&
          typed.status < 500 &&
          !typed.retryable)
      ) {
        scanRequestRef.current = null;
      }
      if (err instanceof MarketScanStoppedError && err.state === "CANCELLED") {
        setScanPhase("CANCELED");
        setScanErrorRetryable(false);
        setScanError(err.message);
        return;
      }
      const msg =
        err instanceof Error
          ? err.message
          : "Scan could not complete right now. Please try again.";
      const persistent =
        typed?.errorCode === "MISSING_PERMISSION" ||
        typed?.errorCode === "NIFTY_UNIVERSE_UNAVAILABLE" ||
        typed?.errorCode === "INTRADAY_NOT_SUPPORTED" ||
        typed?.errorCode === "OHLC_UNSUPPORTED_FOR_SOURCE" ||
        typed?.errorCode === "DATA_EXPIRED" ||
        /allowance|not yet active|unavailable|requires|does not publish|not yet imported|expired/i.test(
          msg,
        );
      setScanPhase(persistent ? "BLOCKED" : "FAILED");
      setScanErrorRetryable(
        typeof typed?.retryable === "boolean" ? typed.retryable : !persistent,
      );
      setScanError(msg);
    } finally {
      if (seq === runSeqRef.current) {
        scanAbortRef.current = null;
        lock.current = false;
        setBusy(false);
        setActiveJob(null);
        setRunningContext(null);
      }
    }
  }
  async function quickAddToWatchlist(instrumentId: string) {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    if (addingWatchId) return;
    setAddingWatchId(instrumentId);
    try {
      const targetList = activeWatchlist ?? watchlists[0] ?? null;
      if (!targetList) {
        const created = await api<{ id: string }>("/api/x1/workspace", {
          action: "create-list",
          name: "Primary Watchlist",
          requestId: crypto.randomUUID(),
        });
        await api("/api/x1/workspace", {
          action: "list-items",
          id: created.id,
          version: 1,
          items: [instrumentId],
        });
      } else {
        const existing = targetList.payload.items ?? [];
        if (existing.includes(instrumentId)) {
          notify(`${instrumentId} is already in ${targetList.name}.`);
          return;
        }
        await api("/api/x1/workspace", {
          action: "list-items",
          id: targetList.id,
          version: targetList.version,
          items: [...existing, instrumentId],
        });
      }
      await reload();
      triggerGoFeedback(
        "Added to Watchlist",
        `wl-${instrumentId}-${crypto.randomUUID()}`,
        true,
      );
      notify(`Added ${instrumentId} to Watchlist.`);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : "Could not add instrument to Watchlist.",
        true,
      );
    } finally {
      setAddingWatchId(null);
    }
  }
  const publishKeyRef = useRef<Map<string, string>>(new Map());
  async function publishScanToCommunity(
    scan: ScanRun,
    audience: "PUBLIC" | "FOLLOWERS" = "PUBLIC",
    customTitle?: string,
  ) {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    if (publishingId) return;
    setPublishingId(scan.id);
    const cacheKey = `${scan.id}:${audience}`;
    const existingKey = publishKeyRef.current.get(cacheKey);
    const idempotencyKey =
      existingKey ??
      `pub_${scan.id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 28)}_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
    publishKeyRef.current.set(cacheKey, idempotencyKey);
    try {
      const res = await api<{ postId?: string; replayed?: boolean }>(
        "/api/community/network",
        {
          action: "publish-soul",
          scanId: scan.id,
          title: (customTitle ?? scan.name).trim() || scan.name,
          audience,
          idempotencyKey,
        },
      );
      publishKeyRef.current.delete(cacheKey);
      setPublishDraft(null);
      triggerGoFeedback(
        res.replayed ? "Soul already published" : "Soul published",
        `publish-${scan.id}-${crypto.randomUUID()}`,
      );
      onOpenCommunityWeb?.();
      notify(
        res.replayed
          ? "Soul was already published to Community."
          : "Soul published to Community.",
      );
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : "This scan could not be published.",
        true,
      );
    } finally {
      setPublishingId(null);
    }
  }
  async function deleteSavedScan(scanId: string) {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    const prevSelected = selectedScanId;
    const prevLinked = linkedScan;
    const nextFallback = scans.find((s) => s.id !== scanId)?.id ?? null;
    setDeletedScanIds((prev) =>
      prev.includes(scanId) ? prev : [...prev, scanId],
    );
    setDeletingScanId(scanId);
    if (activeScan?.id === scanId || selectedScanId === scanId) {
      setSelectedScanId(nextFallback);
      setLinkedScan(null);
    }
    try {
      await api<{ deleted: boolean; id: string }>(
        `/api/scans/${encodeURIComponent(scanId)}`,
        {},
        { method: "DELETE" },
      );
      notify("Scan deleted");
      await reload();
    } catch (err) {
      setDeletedScanIds((prev) => prev.filter((id) => id !== scanId));
      if (prevSelected === scanId) {
        setSelectedScanId(prevSelected);
        setLinkedScan(prevLinked);
      }
      notify(
        err instanceof Error ? err.message : "Could not delete saved scan.",
        true,
      );
    } finally {
      setDeletingScanId(null);
    }
  }
  async function deleteZeroMatchScans() {
    if (!authenticated) {
      onRequireAuth?.();
      return;
    }
    const zeroIds = scans
      .filter((s) => s.payload.results?.matches === 0)
      .map((s) => s.id)
      .slice(0, 100);
    if (zeroIds.length === 0) return;
    const prevSelected = selectedScanId;
    const prevLinked = linkedScan;
    const zeroSet = new Set(zeroIds);
    const nextFallback = scans.find((s) => !zeroSet.has(s.id))?.id ?? null;
    setDeletedScanIds((prev) => [...new Set([...prev, ...zeroIds])]);
    setBulkDeletingScans(true);
    if (
      (activeScan && zeroSet.has(activeScan.id)) ||
      (selectedScanId && zeroSet.has(selectedScanId))
    ) {
      setSelectedScanId(nextFallback);
      setLinkedScan(null);
    }
    try {
      const res = await api<{
        deleted: boolean;
        deletedIds: string[];
        count: number;
      }>("/api/scans/bulk", { mode: "zero-match" }, { method: "DELETE" });
      notify(
        res.count > 0
          ? `Deleted ${res.count} zero-match scan${res.count === 1 ? "" : "s"}`
          : "No zero-match scans found.",
      );
      await reload();
    } catch (err) {
      setDeletedScanIds((prev) => prev.filter((id) => !zeroSet.has(id)));
      if (prevSelected && zeroSet.has(prevSelected)) {
        setSelectedScanId(prevSelected);
        setLinkedScan(prevLinked);
      }
      notify(
        err instanceof Error
          ? err.message
          : "Could not clean up zero-match scans.",
        true,
      );
    } finally {
      setBulkDeletingScans(false);
    }
  }
  const graveyardScans = useMemo(() => {
    const q = graveyardQuery.trim().toLowerCase();
    return scans.filter((s) => {
      const isRetired = s.reviewState === "RETIRED";
      const isClassic = s.mode === "SIMPLE";
      if (graveyardFilter === "CLASSIC" && !isClassic) return false;
      if (graveyardFilter === "ADVANCED" && isClassic) return false;
      if (graveyardFilter === "RETIRED" && !isRetired) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.payload.rule?.formula ?? "").toLowerCase().includes(q)
      );
    });
  }, [scans, graveyardFilter, graveyardQuery]);
  const quota = workspace?.scanQuota;
  const quotaLoading = authenticated && workspace === null;
  const classicAllowance = !authenticated
    ? "Free Classic preview · Sign in to save (20/day)"
    : quota
      ? `${quota.classic.remaining} of ${quota.classic.limit} scans left today`
      : "20 scans/day allowance";
  const advancedAllowance = !authenticated
    ? "20 scans/day (00:00 IST reset) · Sign in to run"
    : quota
      ? `${quota.advanced.remaining} of ${quota.advanced.limit} scans left today`
      : "20 scans/day allowance";
  const classicQuotaExhausted =
    authenticated && Boolean(quota && quota.classic.remaining <= 0);
  const advancedQuotaExhausted =
    authenticated && Boolean(quota && quota.advanced.remaining <= 0);
  const activeQuotaExhausted =
    scanTier === "CLASSIC" ? classicQuotaExhausted : advancedQuotaExhausted;
  const activeQuotaResetIst = formatIstTime(
    scanTier === "CLASSIC"
      ? quota?.classic.resetsAtUTC
      : (quota?.advanced.resetsAtUTC ?? quota?.advanced.nextEligibleAtUTC),
  );
  const activeQuotaLimitMessage = activeQuotaExhausted
    ? `${scanTier === "CLASSIC" ? "Classic" : "Advanced"} daily scan limit reached (${scanTier === "CLASSIC" ? (quota?.classic.limit ?? 20) : (quota?.advanced.limit ?? 20)}/${scanTier === "CLASSIC" ? (quota?.classic.limit ?? 20) : (quota?.advanced.limit ?? 20)}). Resets at ${activeQuotaResetIst}.`
    : "";
  const advancedQuotaLimitMessage = advancedQuotaExhausted
    ? `Advanced daily scan limit reached (${quota?.advanced.limit ?? 20}/${quota?.advanced.limit ?? 20}). Resets at ${formatIstTime(quota?.advanced.resetsAtUTC ?? quota?.advanced.nextEligibleAtUTC)}.`
    : "";
  const watchlistEmptyBlocked =
    authenticated &&
    scanSource === "MY_WATCHLIST" &&
    watchlistItems.length === 0;
  const isDrawMode = scanTier === "ADVANCED" && advancedEntry === "DRAW";
  const isDiscoverMode =
    scanTier === "ADVANCED" && advancedEntry === "DISCOVER";
  const discoverQueryTrimmed = discoverQuery.trim();
  const discoverHasMatchingBlueprint =
    Boolean(discoverBlueprint?.supported) &&
    Boolean(discoverBlueprint?.formula) &&
    discoverBlueprint?.originalQuery.trim() === discoverQueryTrimmed;
  const discoverBlocked = isDiscoverMode && !discoverHasMatchingBlueprint;
  const activeScanStale = useMemo(() => {
    if (!activeScan || busy) return false;
    const scanModeTier: ScanTierMode =
      activeScan.mode === "SIMPLE" ? "CLASSIC" : "ADVANCED";
    const researchMeta = (
      activeScan.payload as {
        research?: { universePreset?: string; interval?: string };
      }
    ).research;
    const scanPresetRaw = researchMeta?.universePreset;
    const scanSourceNorm: "MARKET" | "MY_WATCHLIST" =
      scanPresetRaw === "MY_WATCHLIST" ? "MY_WATCHLIST" : "MARKET";
    const scanTf =
      researchMeta?.interval ?? activeScan.payload.interval ?? "1d";
    const rawScanFormula = (activeScan.payload.rule?.formula ?? "").trim();
    const scanIsDraw =
      activeScan.payload.origin === "DRAW" ||
      Boolean(activeScan.payload.patternRecipe) ||
      /^drawPattern\(/i.test(rawScanFormula);
    const activeFormulaCanonical = formulaCompile.ok
      ? formulaCompile.compiled.formula
      : effectiveFormula.trim();
    let scanFormulaCanonical = rawScanFormula;
    if (rawScanFormula && !scanIsDraw) {
      try {
        scanFormulaCanonical = compileFormula(rawScanFormula).formula;
      } catch {
        scanFormulaCanonical = rawScanFormula;
      }
    }
    const formulaChanged =
      !isDrawMode &&
      !scanIsDraw &&
      Boolean(scanFormulaCanonical) &&
      activeFormulaCanonical !== scanFormulaCanonical;
    return (
      scanModeTier !== scanTier ||
      scanSourceNorm !== scanSource ||
      scanTf !== interval ||
      scanIsDraw !== isDrawMode ||
      formulaChanged
    );
  }, [
    activeScan,
    busy,
    scanTier,
    scanSource,
    interval,
    isDrawMode,
    effectiveFormula,
    formulaCompile,
  ]);
  const scopeAndTimeframeControls = (
    <StrategyScopeBar
      scanTier={scanTier}
      scanSource={scanSource}
      onSelectSource={handleScopeChange}
      interval={interval}
      onSelectInterval={(tf) => {
        setInterval(tf);
        setScanError("");
      }}
      dailyOnlyScope={dailyOnlyScope}
      exchangeScopeUnavailable={exchangeScopeUnavailable}
      universeReadiness={universeReadiness}
      watchlists={watchlists}
      activeWatchlist={activeWatchlist}
      watchlistItemCount={watchlistItems.length}
      onSelectWatchlistId={setWatchlistId}
      onOpenWatchlist={onOpenWatchlist}
      authenticated={authenticated}
      sectorFilter={sectorFilter}
      onClearSectorFilter={() => {
        setSectorFilter(null);
        onSectorFilterChange?.(null);
      }}
    />
  );
  const compactQuotaPill = !authenticated
    ? "Preview"
    : quotaLoading
      ? null
      : scanTier === "CLASSIC"
        ? quota
          ? `${quota.classic.remaining} of ${quota.classic.limit} scans left today`
          : "20 scans left today"
        : quota
          ? `${quota.advanced.remaining} of ${quota.advanced.limit} scans left today`
          : "20 scans left today";
  const isActiveRuleNegated =
    (scanTier === "ADVANCED" &&
      advancedEntry === "BUILD" &&
      tree.kind === "NOT") ||
    /^\s*not\s*\(/i.test(effectiveFormula.trim());
  return (
    <div
      ref={workspaceTopRef}
      className="x53-focused-stack ss-strategy-workspace"
    >
      {/* Top Strategy Section Switcher: Soul Scan vs Formula Lab */}
      {!hidePanelSwitcher && (
        <div
          className="x52-full-tabs-2"
          role="tablist"
          aria-label="Strategy tools"
        >
          <button
            type="button"
            role="tab"
            aria-selected={section === "scan"}
            className={
              "x52-full-tab" + (section === "scan" ? " is-active" : "")
            }
            onClick={() => onPanelChange("scan")}
          >
            <IconStrategy size={18} />
            <span>Soul Scan</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === "lab"}
            className={"x52-full-tab" + (section === "lab" ? " is-active" : "")}
            onClick={() => onPanelChange("lab")}
          >
            <SlidersHorizontal size={17} aria-hidden="true" />
            <span>Formula Lab</span>
          </button>
        </div>
      )}
      {section === "lab" ? (
        <Suspense
          fallback={
            <WorkspaceSkeleton label="Opening Formula Lab…" kind="lab" />
          }
        >
          <FormulaLab notify={notify} />
        </Suspense>
      ) : (
        <>
          <div
            className="ve-featured-scans-row"
            role="region"
            aria-label="One-tap daily Nifty 50 scans"
          >
            {featuredScans.map((chip) => (
              <button
                key={chip.id}
                type="button"
                className="ve-featured-chip"
                disabled={busy}
                title={
                  chip.matched >= 0
                    ? `${chip.label} — ${chip.matched} of ${chip.eligible} Nifty 50 stocks matched`
                    : chip.label
                }
                onClick={() => {
                  setScanTier("CLASSIC");
                  setScanSource("MARKET");
                  setInterval("1d");
                  const matchedPreset =
                    findClassicPresetByFormula(chip.formula) ??
                    findClassicPresetById(chip.presetId);
                  if (matchedPreset) setClassicPresetId(matchedPreset.id);
                  setClassicCustomLabel(chip.label);
                  setClassicFormula(chip.formula);
                  setAdvancedFormula(chip.formula);
                  syncRuleTree(chip.formula);
                  nameManualRef.current = false;
                  setName(chip.label);
                  setScanError("");
                  void executeScan({
                    formula: chip.formula,
                    label: chip.label,
                    presetId: chip.presetId,
                  });
                }}
              >
                <span className="ve-featured-chip-label">{chip.label}</span>
                <span className="ve-featured-count">
                  {chip.matched >= 0 ? (
                    `${chip.matched}`
                  ) : (
                    <span
                      className="ve-skel"
                      style={{
                        display: "inline-block",
                        width: 24,
                        height: 14,
                        borderRadius: 999,
                        verticalAlign: "middle",
                      }}
                      aria-label="Loading count"
                    />
                  )}
                </span>
              </button>
            ))}
          </div>
          <div
            className="ge-mode-row"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
              paddingBottom: 8,
              borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
            }}
          >
            <div
              className="ge-mode-switch"
              role="group"
              aria-label="Forensic mirror mode"
            >
              <button
                type="button"
                aria-pressed={echoMode === "NORMAL"}
                className={
                  "ge-mode-btn" + (echoMode === "NORMAL" ? " is-active" : "")
                }
                onClick={() => setEchoMode("NORMAL")}
              >
                Normal
              </button>
              <button
                type="button"
                aria-pressed={echoMode === "ECHO"}
                className={
                  "ge-mode-btn" + (echoMode === "ECHO" ? " is-active" : "")
                }
                onClick={() => setEchoMode("ECHO")}
              >
                Advanced (Graveyard Echo)
              </button>
            </div>
            {echoMode !== "ECHO" && (
              <Link
                href="/graveyard"
                className="ge-btn"
                style={{ fontSize: "0.78rem", padding: "6px 11px" }}
              >
                Open Graveyard Vault
              </Link>
            )}
          </div>
          {echoMode === "ECHO" && (
            <Suspense
              fallback={
                <WorkspaceSkeleton
                  label="Loading Graveyard Echo…"
                  kind="workspace"
                />
              }
            >
              <GraveyardEchoPanel
                authenticated={Boolean(authenticated)}
                defaultSymbol={scopedInstrument || "RELIANCE"}
                onRequireAuth={onRequireAuth}
              />
            </Suspense>
          )}
          <div className="ve-strategy-workstation">
            <section
              className={
                "ss-v3-strategy-card ss-v3-builder-card" +
                (scanTier === "CLASSIC" ? " is-classic-streamlined" : "")
              }
              aria-labelledby="ss-v3-strategy-heading"
            >
              <div className="ss-v3-strategy-head">
                <div className="ss-v3-pw-title-row">
                  <span className="ss-v3-icon-badge" aria-hidden="true">
                    <IconStrategy size={18} />
                  </span>
                  <div className="ve-strategy-head-left">
                    <h2
                      id="ss-v3-strategy-heading"
                      className="ss-v31-heading-white"
                    >
                      Soul Scan
                    </h2>
                    {marketRegime && (
                      <span
                        className={
                          "p5-regime-badge ve-tabular " +
                          (marketRegime.regimeState
                            ? `is-${marketRegime.regimeState.toLowerCase()}`
                            : "is-muted")
                        }
                        title={marketRegime.summaryText}
                        data-regime={marketRegime.regimeState ?? "INSUFFICIENT"}
                      >
                        {marketRegime.badgeLabel}
                      </span>
                    )}
                    {compactQuotaPill ? (
                      <span
                        className="ve-quota-pill"
                        aria-live="polite"
                        title={
                          scanTier === "CLASSIC"
                            ? classicAllowance
                            : advancedAllowance
                        }
                      >
                        {compactQuotaPill}
                      </span>
                    ) : (
                      <span
                        className="ve-skel"
                        style={{
                          display: "inline-block",
                          width: 64,
                          height: 20,
                          borderRadius: 999,
                        }}
                        aria-label="Loading daily scan allowance"
                      />
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  className="x54-quota-info-btn ve-secondary-action"
                  aria-label="Soul Scan Guide and Limits"
                  onClick={() => setGuideOpen(true)}
                >
                  <Info size={14} aria-hidden="true" />
                  <span>Guide</span>
                </button>
              </div>
              <div
                className="ss-v3-seg-row ss-x3-source-grid-2"
                role="group"
                aria-label="Scan mode"
                style={{ marginBottom: 0 }}
              >
                <button
                  type="button"
                  aria-pressed={scanTier === "CLASSIC"}
                  title="Classic: 50 ready-to-run technical setups with quick parameter editing."
                  className={
                    "ss-v3-seg-btn" +
                    (scanTier === "CLASSIC" ? " is-active" : "")
                  }
                  onClick={() => selectMode("CLASSIC")}
                >
                  Classic
                </button>
                <button
                  type="button"
                  aria-pressed={scanTier === "ADVANCED"}
                  title="Advanced: combine multi-condition rules, AI Builder, or Draw price shapes."
                  className={
                    "ss-v3-seg-btn" +
                    (scanTier === "ADVANCED" ? " is-active" : "")
                  }
                  onClick={() => selectMode("ADVANCED")}
                >
                  Advanced
                </button>
              </div>
              {scopeAndTimeframeControls}
              {scanTier === "CLASSIC" ? (
                <div className="ve-classic-rule-card">
                  <div className="ve-classic-rule-top">
                    <span className="ve-classic-rule-title">
                      {displayClassicTitle}
                    </span>
                    <div className="ss-v31-classic-icon-col">
                      <button
                        type="button"
                        className={
                          "ss-v3-pin-btn" +
                          (pinnedSet.has(activePreset.id) ? " is-pinned" : "")
                        }
                        aria-label={
                          pinnedSet.has(activePreset.id)
                            ? `Unpin ${activePreset.label}`
                            : `Pin ${activePreset.label}`
                        }
                        aria-pressed={pinnedSet.has(activePreset.id)}
                        disabled={pinningId === activePreset.id}
                        onClick={() => void togglePin(activePreset.id)}
                      >
                        <IconPin
                          size={16}
                          active={pinnedSet.has(activePreset.id)}
                        />
                      </button>
                      <button
                        type="button"
                        className="ss-v3-pin-btn"
                        aria-label="Inspect rule details"
                        aria-expanded={activeInfoOpen}
                        onClick={() => setActiveInfoOpen((v) => !v)}
                      >
                        <Info size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <div className="ve-classic-rule-controls">
                    {editableClassicParams.length > 0 && (
                      <div
                        className="ve-classic-inline-params"
                        aria-label="Rule parameters"
                      >
                        {editableClassicParams.slice(0, 3).map((param) => {
                          const minBound =
                            param.min ??
                            (/period|lookback|window|bars/i.test(param.label)
                              ? 2
                              : 0);
                          const maxBound =
                            param.max ??
                            (/period|lookback|window|bars/i.test(param.label)
                              ? 250
                              : 1000000);
                          const commitParamValue = (raw: string) => {
                            const updatedFormula = replaceFormulaToken(
                              classicFormula,
                              param,
                              raw,
                            );
                            setClassicFormula(updatedFormula);
                            setAdvancedFormula(updatedFormula);
                            syncRuleTree(updatedFormula);
                            setClassicCustomLabel(null);
                            setScanError("");
                          };
                          return (
                            <label
                              key={param.id}
                              className="ve-classic-param-chip"
                              htmlFor={`ss-v31-${param.id}`}
                            >
                              <span>
                                {param.label.replace(/\bperiod\b/i, "Period")}:
                              </span>
                              <input
                                id={`ss-v31-${param.id}`}
                                name={param.id}
                                type="number"
                                step={param.step ?? "any"}
                                min={minBound}
                                max={maxBound}
                                value={paramDrafts[param.id] ?? param.value}
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  if (
                                    nextVal === "" ||
                                    /^\d*\.?\d*$/.test(nextVal)
                                  ) {
                                    setParamDrafts((prev) => ({
                                      ...prev,
                                      [param.id]: nextVal,
                                    }));
                                    if (/^\d+(?:\.\d+)?$/.test(nextVal)) {
                                      const parsedNum = Number(nextVal);
                                      const validInt =
                                        !param.integer ||
                                        Number.isInteger(parsedNum);
                                      if (
                                        Number.isFinite(parsedNum) &&
                                        parsedNum >= minBound &&
                                        parsedNum <= maxBound &&
                                        validInt
                                      ) {
                                        commitParamValue(nextVal);
                                      }
                                    }
                                  }
                                }}
                                onBlur={() => {
                                  const draft = paramDrafts[param.id];
                                  if (draft !== undefined) {
                                    const parsedNum = Number(draft);
                                    if (
                                      draft.trim() !== "" &&
                                      Number.isFinite(parsedNum)
                                    ) {
                                      let clamped = Math.max(
                                        minBound,
                                        Math.min(maxBound, parsedNum),
                                      );
                                      if (param.integer) {
                                        clamped = Math.round(clamped);
                                      }
                                      const clampedStr = String(clamped);
                                      if (clampedStr !== param.value) {
                                        commitParamValue(clampedStr);
                                      }
                                    }
                                  }
                                  setParamDrafts((prev) => {
                                    if (!(param.id in prev)) return prev;
                                    const copy = { ...prev };
                                    delete copy[param.id];
                                    return copy;
                                  });
                                }}
                              />
                            </label>
                          );
                        })}
                      </div>
                    )}
                    <button
                      type="button"
                      className="ss-v31-browse-cta ve-secondary-action"
                      onClick={() => setFormulaPickerOpen(true)}
                    >
                      <Layers size={15} aria-hidden="true" />
                      <span>Browse 50 Rules</span>
                    </button>
                  </div>
                  {isClassicCustomized && (
                    <div className="ss-v31-formula-edit-actions">
                      <button
                        type="button"
                        className="ss-v31-tool-btn ve-secondary-action"
                        onClick={() => {
                          setParamDrafts({});
                          setClassicFormula(activePreset.formula);
                          setAdvancedFormula(activePreset.formula);
                          syncRuleTree(activePreset.formula);
                          setClassicCustomLabel(null);
                          setScanError("");
                        }}
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                        <span>Reset</span>
                      </button>
                      <button
                        type="button"
                        className="ss-v31-tool-btn ve-secondary-action"
                        disabled={savingDraft || !formulaCompile.ok}
                        onClick={() => void saveClassicCopy()}
                      >
                        <BookmarkPlus size={13} aria-hidden="true" />
                        <span>{savingDraft ? "Saving…" : "Save copy"}</span>
                      </button>
                    </div>
                  )}
                  {activeInfoOpen && (
                    <div className="x56-formula-drawer" role="note">
                      <p className="x56-formula-meaning" style={{ margin: 0 }}>
                        {activePreset.shortDescription}
                      </p>
                    </div>
                  )}
                  {!formulaCompile.ok && (
                    <p
                      className="x54-inline-error"
                      role="alert"
                      style={{ marginTop: 8 }}
                    >
                      {formulaCompile.error}
                    </p>
                  )}
                  {formulaCompile.ok && activeFormulaNeedsOhlc && (
                    <div
                      className="ve-amber-notice"
                      role="status"
                      style={{ marginTop: 8 }}
                    >
                      Requires OHLC data — IndianAPI daily history provides
                      Close + Volume only. Select a Close/Volume rule for EOD
                      scans on the current plan.
                    </div>
                  )}
                </div>
              ) : (
                <div className="x54-advanced-pane">
                  <div
                    className="x52-full-tabs-3"
                    role="group"
                    aria-label="Advanced creation style"
                    style={{ marginBottom: 4 }}
                  >
                    <button
                      type="button"
                      aria-pressed={advancedEntry === "BUILD"}
                      className={
                        "x52-full-tab" +
                        (advancedEntry === "BUILD" ? " is-active" : "")
                      }
                      onClick={() => selectAdvancedEntry("BUILD")}
                    >
                      <SlidersHorizontal size={15} aria-hidden="true" />
                      <span>Rules</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={advancedEntry === "DISCOVER"}
                      className={
                        "x52-full-tab" +
                        (advancedEntry === "DISCOVER" ? " is-active" : "")
                      }
                      onClick={() => selectAdvancedEntry("DISCOVER")}
                    >
                      <Compass size={15} aria-hidden="true" />
                      <span>AI Builder</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={advancedEntry === "DRAW"}
                      className={
                        "x52-full-tab" +
                        (advancedEntry === "DRAW" ? " is-active" : "")
                      }
                      onClick={() => selectAdvancedEntry("DRAW")}
                    >
                      <PenTool size={15} aria-hidden="true" />
                      <span>Draw</span>
                    </button>
                  </div>
                  {advancedEntry === "DISCOVER" && (
                    <div className="x54-field-group">
                      <label
                        className="x54-field-label"
                        htmlFor="ss-v3-discover"
                      >
                        <span>Describe your setup</span>
                      </label>
                      <div
                        style={{
                          display: "flex",
                          gap: 8,
                          alignItems: "stretch",
                        }}
                      >
                        <input
                          id="ss-v3-discover"
                          name="discoverQuery"
                          type="text"
                          className="x54-name-input"
                          style={{ minWidth: 0, flex: "1 1 auto" }}
                          value={discoverQuery}
                          onChange={(e) => setDiscoverQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleDiscoverParse();
                            }
                          }}
                          placeholder="e.g. RSI below 35 and price above 200 SMA"
                        />
                        <button
                          type="button"
                          className="x1-secondary x54-discover-build-btn"
                          style={{ whiteSpace: "nowrap", flexShrink: 0 }}
                          disabled={!discoverQuery.trim()}
                          onClick={() => handleDiscoverParse()}
                        >
                          <Sparkles size={15} aria-hidden="true" />
                          <span>Build</span>
                        </button>
                      </div>
                      <div className="x51-chip-row">
                        {DISCOVER_EXAMPLES.slice(0, 3).map((ex) => (
                          <button
                            key={ex.title}
                            type="button"
                            className="x51-chip"
                            onClick={() => setDiscoverQuery(ex.query)}
                          >
                            {ex.title}
                          </button>
                        ))}
                      </div>
                      {discoverBlocked && (
                        <p
                          className="x1-caption"
                          role="status"
                          style={{ margin: 0 }}
                        >
                          {discoverQueryTrimmed
                            ? discoverBlueprint &&
                              discoverBlueprint.originalQuery.trim() ===
                                discoverQueryTrimmed &&
                              !discoverBlueprint.supported
                              ? "Rephrase your query using supported indicators and click Build to generate a runnable rule."
                              : "Click Build to compile this description into a runnable rule before running."
                            : "Describe your setup or pick an example above, then click Build."}
                        </p>
                      )}
                      {discoverBlueprint && (
                        <div
                          className="x56-formula-drawer"
                          style={{ display: "grid", gap: 8 }}
                        >
                          {discoverBlueprint.formula ? (
                            <>
                              <strong>Generated formula</strong>
                              <code className="x56-formula-drawer-code">
                                {discoverBlueprint.formula}
                              </code>
                              {discoverBlueprint.clauses.length > 0 && (
                                <ul
                                  className="x1-caption"
                                  style={{ margin: 0, paddingLeft: 18 }}
                                >
                                  {discoverBlueprint.clauses.map((c, idx) => (
                                    <li key={idx}>{c.explanation}</li>
                                  ))}
                                </ul>
                              )}
                              {formulaRequiresOhlc(
                                discoverBlueprint.formula,
                              ) && (
                                <div className="ve-amber-notice" role="status">
                                  Requires OHLC data — IndianAPI daily history
                                  provides Close + Volume only, so OHLC
                                  indicators (ATR, ADX, High/Low breakouts,
                                  Stochastic) evaluate as unavailable on EOD
                                  Nifty 50 scans.
                                </div>
                              )}
                            </>
                          ) : (
                            <strong>
                              Could not translate query into a scan rule
                            </strong>
                          )}
                          {discoverBlueprint.unsupportedPhrases.length > 0 && (
                            <div className="ve-amber-notice" role="alert">
                              <strong>Unmapped terms:</strong>{" "}
                              {discoverBlueprint.unsupportedPhrases.join("; ")}.{" "}
                              {discoverBlueprint.formula
                                ? "These phrases were not included in the generated formula — edit the rule expression directly or rephrase using supported indicators (RSI, SMA/EMA, MACD, ADX, Bollinger squeeze, breakout, volume)."
                                : "Rephrase using supported indicators (RSI, SMA/EMA, MACD, ADX, Bollinger squeeze, breakout, high volume)."}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {isDrawMode ? (
                    <>
                      <Suspense
                        fallback={
                          <WorkspaceSkeleton
                            label="Opening Pattern Scan…"
                            kind="draw"
                          />
                        }
                      >
                        <PatternDrawCanvas
                          key={drawRecipeNonce}
                          initialRecipe={drawInitialRecipe}
                          authenticated={authenticated}
                          onRequireAuth={onRequireAuth}
                          onRequireName={requireScanName}
                          scanName={name}
                          universe={scanUniverseForPreset(scanSource)}
                          universePreset={scanSource}
                          watchlistId={
                            scanSource === "MY_WATCHLIST"
                              ? activeWatchlist?.id
                              : undefined
                          }
                          interval={interval}
                          instrumentIds={
                            scopedInstrument ? [scopedInstrument] : undefined
                          }
                          savedPatterns={workspace?.savedPatterns ?? []}
                          onPatternSaved={reload}
                          quotaExhausted={advancedQuotaExhausted}
                          quotaLimitMessage={advancedQuotaLimitMessage}
                          onTemplateSelected={(label) => {
                            const cleanLabel = cleanDrawTemplateName(label);
                            setDrawTemplateLabel(cleanLabel);
                            if (!nameManualRef.current) {
                              setName(cleanLabel);
                            }
                          }}
                          busy={
                            busy ||
                            sessionPending ||
                            (authenticated && exchangeScopeUnavailable) ||
                            watchlistEmptyBlocked
                          }
                          onScanComplete={async (res) => {
                            await reload();
                            setSelectedScanId(res.id);
                            setJustCompletedId(res.id);
                            setSoulMemoryRefreshNonce((n) => n + 1);
                            setScanPhase(
                              resultPhase(res, res.drawReport?.matches?.length),
                            );
                          }}
                          onOpenAsset={openAsset}
                          notify={notify}
                        />
                      </Suspense>
                    </>
                  ) : advancedEntry === "BUILD" ? (
                    <>
                      <div className="ve-pro-presets-wrap">
                        <span className="x54-field-label">
                          <span>Pro Strategy Presets</span>
                        </span>
                        <div className="ve-pro-presets-grid">
                          {ADVANCED_PRO_PRESETS.map((preset) => {
                            const active =
                              advancedFormula.trim().toLowerCase() ===
                              preset.formula.toLowerCase();
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                className={
                                  "ve-pro-preset-btn" +
                                  (active ? " is-active" : "")
                                }
                                onClick={() => {
                                  userInteractedRef.current = true;
                                  setAdvancedFormula(preset.formula);
                                  syncRuleTree(preset.formula);
                                  nameManualRef.current = false;
                                  setName(
                                    deriveSoulNameFromFormula(
                                      preset.formula,
                                      preset.label,
                                    ),
                                  );
                                  setScanError("");
                                  setBlockSwitchWarning("");
                                }}
                              >
                                <strong>{preset.label}</strong>
                                <span>{preset.subtitle}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="x1-actions">
                        <button
                          type="button"
                          className="x1-secondary"
                          onClick={() => setFormulaPickerOpen(true)}
                        >
                          Browse formulas
                        </button>
                        <button
                          type="button"
                          className="x1-secondary"
                          onClick={() => {
                            setTree(DEFAULT_ADVANCED_TREE);
                            setAdvancedFormula(DEFAULT_ADVANCED_FORMULA);
                            setDslTreeSynced(true);
                            if (!nameManualRef.current) {
                              setName(
                                deriveSoulNameFromFormula(
                                  DEFAULT_ADVANCED_FORMULA,
                                ),
                              );
                            }
                            setScanError("");
                          }}
                        >
                          Reset rules
                        </button>
                      </div>
                      {isActiveRuleNegated && (
                        <div className="ve-negate-banner" role="status">
                          Negated rule active — will match stocks that do NOT
                          satisfy the inner condition.
                        </div>
                      )}
                      {dslTreeSynced ? (
                        <RuleEditor
                          tree={tree}
                          onChange={(nextTree) => {
                            setTree(nextTree);
                            setDslTreeSynced(true);
                            setScanError("");
                            try {
                              const compiled = compileTree(nextTree).formula;
                              setAdvancedFormula(compiled);
                              if (!nameManualRef.current) {
                                setName(deriveSoulNameFromFormula(compiled));
                              }
                            } catch {
                              setAdvancedFormula("");
                            }
                          }}
                        />
                      ) : (
                        <div
                          className="ve-synced-rule-box"
                          role="region"
                          aria-label="Synced expression rule"
                        >
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 8,
                              flexWrap: "wrap",
                            }}
                          >
                            <strong
                              style={{ fontSize: "0.86rem", color: "#F0EFEA" }}
                            >
                              Synced rule expression
                            </strong>
                            <button
                              type="button"
                              className="x1-secondary"
                              style={{
                                minHeight: 34,
                                padding: "4px 10px",
                                fontSize: "0.78rem",
                              }}
                              onClick={() => {
                                const parsed = treeFromFormula(advancedFormula);
                                if (parsed) {
                                  setTree(parsed);
                                  setDslTreeSynced(true);
                                  setBlockSwitchWarning("");
                                  setScanError("");
                                } else {
                                  setBlockSwitchWarning(
                                    "This DSL rule uses advanced expressions (such as arithmetic, lag, or custom periods) that cannot be converted into visual blocks. Your active formula is preserved below — edit it directly or click Reset rules to start fresh.",
                                  );
                                }
                              }}
                            >
                              Switch to visual blocks
                            </button>
                          </div>
                          <code className="ve-synced-rule-code">
                            {advancedFormula}
                          </code>
                          {blockSwitchWarning ? (
                            <div
                              className="ve-amber-notice"
                              role="status"
                              style={{ marginTop: 2 }}
                            >
                              {blockSwitchWarning}
                            </div>
                          ) : (
                            <span
                              className="x1-caption"
                              style={{ fontSize: "0.78rem" }}
                            >
                              Synchronized 1:1 with the Rule expression editor
                              below. Edit crossover or multi-indicator formulas
                              directly in DSL.
                            </span>
                          )}
                        </div>
                      )}
                      <div className="x54-field-group">
                        <label
                          className="x54-field-label"
                          htmlFor="ss-v3-adv-formula"
                        >
                          <span>Rule expression</span>
                          <span
                            className={
                              "x51-pill " +
                              (formulaCompile.ok
                                ? "x51-pill-green"
                                : "x51-pill-amber")
                            }
                            style={{ fontSize: "0.75rem" }}
                          >
                            {formulaCompile.ok
                              ? `Valid · ${formulaCompile.minBars} bars min`
                              : "Check syntax"}
                          </span>
                        </label>
                        <textarea
                          id="ss-v3-adv-formula"
                          name="advancedFormula"
                          rows={2}
                          aria-invalid={!formulaCompile.ok}
                          placeholder="e.g. close > ema(close, 20) and rsi(close, 14) < 65"
                          className="x54-name-input ss-v31-mono-input"
                          value={advancedFormula}
                          onChange={(e) => {
                            const nextFormula = e.target.value;
                            userInteractedRef.current = true;
                            setAdvancedFormula(nextFormula);
                            setScanError("");
                            setBlockSwitchWarning("");
                            if (!nameManualRef.current) {
                              setName(deriveSoulNameFromFormula(nextFormula));
                            }
                            const parsedTree = treeFromFormula(nextFormula);
                            if (parsedTree) {
                              setTree(parsedTree);
                              setDslTreeSynced(true);
                            } else {
                              setDslTreeSynced(false);
                            }
                          }}
                        />
                        <span
                          className="x1-caption"
                          style={{ fontSize: "0.78rem" }}
                        >
                          Syntax: <code>close</code>,{" "}
                          <code>ema(close, 20)</code>,{" "}
                          <code>sma(close, 50)</code>,{" "}
                          <code>rsi(close, 14)</code>,{" "}
                          <code>macd(close, 12, 26)</code>,{" "}
                          <code>crossesAbove(a, b)</code>, <code>volume</code>,{" "}
                          <code>lag(x, 1)</code>
                        </span>
                        {!formulaCompile.ok && (
                          <p className="x54-inline-error" role="alert">
                            {formulaCompile.error}
                          </p>
                        )}
                        {formulaCompile.ok && activeFormulaNeedsOhlc && (
                          <div
                            className="ve-amber-notice"
                            role="status"
                            style={{ marginTop: 6 }}
                          >
                            Requires OHLC data — IndianAPI daily history
                            supplies Close + Volume only, so OHLC indicators
                            (ATR, ADX, Stochastic, Supertrend, MFI) evaluate as
                            unavailable on exchange feeds.
                          </div>
                        )}
                      </div>
                    </>
                  ) : null}
                </div>
              )}
              {scanTier === "ADVANCED" && (
                <div className="x54-field-group">
                  <label className="x54-field-label" htmlFor="ss-v3-soul-name">
                    <span>Soul Name</span>
                  </label>
                  <input
                    id="ss-v3-soul-name"
                    ref={nameRef}
                    name="soulName"
                    type="text"
                    className="x54-name-input"
                    value={name}
                    maxLength={100}
                    aria-invalid={nameError ? true : undefined}
                    aria-describedby={
                      nameError ? "ss-v3-soul-name-error" : undefined
                    }
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      nameManualRef.current = nextVal.trim().length > 0;
                      setName(nextVal);
                      setNameError("");
                    }}
                    placeholder="Name your Soul scan"
                  />
                  {nameError && (
                    <p
                      id="ss-v3-soul-name-error"
                      className="x54-inline-error"
                      role="alert"
                    >
                      {nameError}
                    </p>
                  )}
                </div>
              )}
              {!isDrawMode &&
                activeQuotaExhausted &&
                activeQuotaLimitMessage && (
                  <div
                    className="ve-amber-notice"
                    role="status"
                    style={{ margin: 0 }}
                  >
                    {activeQuotaLimitMessage}
                  </div>
                )}
              {scanError && (
                <div className="x1-callout" role="alert" style={{ margin: 0 }}>
                  <div style={{ marginBottom: scanErrorRetryable ? 8 : 0 }}>
                    <strong>
                      {scanPhase === "BLOCKED"
                        ? "Scan unavailable · 0 quota charged"
                        : scanPhase === "CANCELED"
                          ? "Scan wait canceled"
                          : "Scan could not complete"}
                    </strong>
                    <div style={{ marginTop: 4 }}>{scanError}</div>
                  </div>
                  {scanErrorRetryable && (
                    <button
                      type="button"
                      className="x1-secondary"
                      disabled={
                        sessionPending ||
                        busy ||
                        (authenticated && exchangeScopeUnavailable)
                      }
                      onClick={() => void executeScan()}
                    >
                      <RefreshCw size={14} aria-hidden="true" />
                      <span>Retry scan</span>
                    </button>
                  )}
                </div>
              )}
              {(!isDrawMode || busy) && (
                <div className="ss-v31-run-row" data-scan-phase={scanPhase}>
                  <button
                    type="button"
                    className={
                      "ss-v3-run-cta ve-primary-cta" +
                      (busy ? " is-running" : "")
                    }
                    disabled={
                      sessionPending ||
                      busy ||
                      activeQuotaExhausted ||
                      (authenticated && exchangeScopeUnavailable) ||
                      watchlistEmptyBlocked ||
                      (!isDrawMode && !formulaCompile.ok) ||
                      discoverBlocked
                    }
                    title={
                      activeQuotaExhausted
                        ? activeQuotaLimitMessage
                        : watchlistEmptyBlocked
                          ? "Add at least one instrument to your Watchlist or switch Source to Nifty 50"
                          : discoverBlocked
                            ? "Click Build to compile your Discover query into a rule first"
                            : !isDrawMode && !formulaCompile.ok
                              ? formulaCompile.error
                              : undefined
                    }
                    aria-busy={sessionPending || busy}
                    onClick={() => void executeScan()}
                  >
                    {busy && (
                      <RefreshCw
                        size={15}
                        aria-hidden="true"
                        className="ss-x3-spin-icon"
                      />
                    )}
                    <span>
                      {sessionPending
                        ? "Checking session…"
                        : !authenticated
                          ? scanTier === "CLASSIC" && scanSource === "MARKET"
                            ? "Run Scan on Nifty 50"
                            : "Sign in to run this scan"
                          : busy
                            ? "Scanning Nifty 50..."
                            : scanSource === "MY_WATCHLIST"
                              ? "Run Scan on Watchlist"
                              : "Run Scan on Nifty 50"}
                    </span>
                    {!sessionPending && !busy && (
                      <ArrowRight size={17} aria-hidden="true" />
                    )}
                  </button>
                  {busy && (
                    <button
                      type="button"
                      className="x1-secondary ss-v31-cancel-btn"
                      disabled={cancelPending}
                      onClick={() => void handleCancelScan()}
                    >
                      <X size={15} aria-hidden="true" />
                      <span>{cancelPending ? "Cancelling…" : "Cancel"}</span>
                    </button>
                  )}
                </div>
              )}
            </section>
            <div className="ve-strategy-results-col">
              <section
                ref={resultsRef}
                className="ss-v3-results-card"
                aria-labelledby="ss-v3-results-heading"
              >
                <div>
                  <h2
                    id="ss-v3-results-heading"
                    tabIndex={-1}
                    className="ss-v3-results-title ss-v31-heading-white"
                  >
                    Scan Results
                  </h2>
                  {busy && runningContext ? (
                    (() => {
                      const selectedCount = activeJob?.coverage?.selected ?? 0;
                      const checkedCount =
                        selectedCount > 0
                          ? Math.max(
                              0,
                              selectedCount -
                                (activeJob?.coverage?.deferred ?? 0),
                            )
                          : 0;
                      const realPct =
                        selectedCount > 0
                          ? Math.round((checkedCount / selectedCount) * 100)
                          : null;
                      return (
                        <div
                          className="ss-scan-running ve-scan-progress-surface"
                          data-scan-phase={scanPhase}
                        >
                          <div
                            className="ve-scan-progress-head"
                            role="status"
                            aria-live="polite"
                          >
                            <span>
                              Evaluating {runningContext.name} ·{" "}
                              {runningContext.sourceLabel} ·{" "}
                              {runningContext.timeframeLabel}
                            </span>
                            <strong>
                              {realPct !== null
                                ? `${checkedCount}/${selectedCount} (${realPct}%)`
                                : "Evaluating bars…"}
                            </strong>
                          </div>
                          <div
                            className="ve-scan-track"
                            role="progressbar"
                            aria-label="Checked instruments"
                            aria-valuemin={0}
                            aria-valuemax={
                              selectedCount > 0 ? selectedCount : undefined
                            }
                            aria-valuenow={
                              selectedCount > 0 ? checkedCount : undefined
                            }
                          >
                            <div
                              className={
                                "ve-scan-fill" +
                                (realPct === null ? " is-indeterminate" : "")
                              }
                              style={
                                realPct !== null
                                  ? {
                                      width: `${Math.max(4, Math.min(100, realPct))}%`,
                                    }
                                  : undefined
                              }
                            />
                          </div>
                        </div>
                      );
                    })()
                  ) : activeScan ? (
                    (() => {
                      const activeScanIv =
                        (
                          activeScan.payload as {
                            research?: { interval?: string };
                          }
                        ).research?.interval ??
                        activeScan.payload.interval ??
                        "1d";
                      let latestSessionIso: string | null = null;
                      for (const row of activeScan.payload.results?.results ??
                        []) {
                        if (
                          row.latestEventAt &&
                          (!latestSessionIso ||
                            row.latestEventAt > latestSessionIso)
                        ) {
                          latestSessionIso = row.latestEventAt;
                        }
                      }
                      const sessionDateLabel = latestSessionIso
                        ? formatScanBarTimestamp(latestSessionIso, activeScanIv)
                        : "";
                      return (
                        <div className="ss-v3-results-context">
                          <strong>
                            {normalizeScanDisplayName(activeScan.name)}
                          </strong>
                          <p>
                            {activeScan.mode === "SIMPLE"
                              ? "Classic"
                              : "Advanced"}{" "}
                            ·{" "}
                            {sourceBadgeLabel(
                              (
                                activeScan.payload as {
                                  research?: { universePreset?: string };
                                }
                              ).research?.universePreset,
                              (activeScan.payload as { source?: string })
                                .source,
                            )}{" "}
                            · {TIMEFRAME_LABEL[activeScanIv] ?? "Daily"}
                            {sessionDateLabel
                              ? ` · Data as of ${sessionDateLabel}`
                              : ""}{" "}
                            · Run{" "}
                            {moment(
                              activeScan.payload.results?.asOf ??
                                activeScan.created_at,
                            )}
                          </p>
                        </div>
                      );
                    })()
                  ) : (
                    <p className="ss-v3-results-context">
                      {authenticated && selectedScanId
                        ? "Saved scan"
                        : "Run a scan to see matching stocks here."}
                    </p>
                  )}
                </div>
                {busy ? (
                  <WorkspaceSkeleton
                    label="Scanning Nifty 50..."
                    kind="panel"
                  />
                ) : activeScan ? (
                  (() => {
                    const res = activeScan.payload.results;
                    const allRows = res?.results ?? [];
                    const matchedRaw = allRows.filter(
                      (r) => r.status === "PASS",
                    );
                    const evaluatedRows = allRows.filter(
                      (r) => r.status === "PASS" || r.status === "FAIL",
                    );
                    const soulMemoryPayload = (
                      activeScan.payload as {
                        soulMemory?: {
                          status?: string;
                          rankings?: {
                            instrumentId: string;
                            researchRankingIndex?: number;
                            score?: number;
                          }[];
                        };
                      }
                    ).soulMemory;
                    const soulScoreById = new Map<string, number>();
                    for (const rk of soulMemoryPayload?.rankings ?? []) {
                      const score =
                        typeof rk.researchRankingIndex === "number"
                          ? rk.researchRankingIndex
                          : rk.score;
                      if (typeof score === "number" && Number.isFinite(score)) {
                        soulScoreById.set(rk.instrumentId, score);
                      }
                    }
                    const scanFormula = activeScan.payload.rule?.formula ?? "";
                    const activeScanNegated = /^\s*not\s*\(/i.test(
                      scanFormula.trim(),
                    );
                    const analysisById = new Map<
                      string,
                      ReturnType<typeof computeSignalAnalysis>
                    >();
                    for (const row of evaluatedRows) {
                      analysisById.set(
                        row.instrumentId,
                        computeSignalAnalysis(row.metrics, scanFormula),
                      );
                    }
                    const enrichedMatched = matchedRaw.map((row) => ({
                      ...row,
                      signalScore:
                        analysisById.get(row.instrumentId)?.score ?? 50,
                    }));
                    const enrichedEvaluated = evaluatedRows.map((row) => ({
                      ...row,
                      signalScore:
                        analysisById.get(row.instrumentId)?.score ?? 50,
                    }));
                    const sortedMatched = sortScanRows(
                      enrichedMatched,
                      resultSort,
                    );
                    const sortedEvaluated = sortScanRows(
                      enrichedEvaluated,
                      resultSort,
                    );
                    const outcomesWithheld =
                      res?.matches === null ||
                      allRows.some((row) => row.status === "WITHHELD");
                    const nonMatchCount = outcomesWithheld
                      ? evaluatedRows.length - matchedRaw.length
                      : res?.failed;
                    const unknownCount = res?.unknown ?? 0;
                    const topUnknownReason = (() => {
                      const counts = new Map<string, number>();
                      for (const row of allRows) {
                        if (row.status !== "UNKNOWN") continue;
                        const reason = row.reasons?.[0]?.trim();
                        if (!reason) continue;
                        counts.set(reason, (counts.get(reason) ?? 0) + 1);
                      }
                      let best: string | null = null;
                      let bestCount = 0;
                      for (const [reason, count] of counts.entries()) {
                        if (count > bestCount) {
                          best = reason;
                          bestCount = count;
                        }
                      }
                      return best;
                    })();
                    const guestNeedsSignIn =
                      !authenticated &&
                      !(scanTier === "CLASSIC" && scanSource === "MARKET");
                    const totalMatchesCount = outcomesWithheld
                      ? sortedMatched.length
                      : Math.max(sortedMatched.length, res?.matches ?? 0);
                    const evaluatedTotalCount = Math.max(
                      evaluatedRows.length,
                      res?.eligible ?? 0,
                    );
                    const displayedMatched =
                      showAllMatches || sortedMatched.length <= 8
                        ? sortedMatched
                        : sortedMatched.slice(0, 8);
                    const accounting = (
                      activeScan.payload as {
                        preflight?: {
                          accounting?: {
                            discovered?: number;
                            deferred?: number;
                            excluded?: number;
                            coveragePct?: number;
                          };
                        };
                      }
                    ).preflight?.accounting;
                    const deferredCount = accounting?.deferred ?? 0;
                    const excludedCount = Math.max(
                      0,
                      (accounting?.excluded ?? 0) - deferredCount,
                    );
                    const isSingleBarCross =
                      /\bcrosses(?:above|below)\s*\(/i.test(scanFormula);
                    const serverBreadth = activeScan.payload.breadth;
                    // Deterministic market breadth from real evaluated bars (prefer server summary for compacted Nifty 50 scans)
                    let upCount = serverBreadth?.up ?? 0;
                    let downCount = serverBreadth?.down ?? 0;
                    let flatCount = serverBreadth?.flat ?? 0;
                    let aboveEmaCount = serverBreadth?.aboveEma20 ?? 0;
                    let emaTotal = serverBreadth?.emaTotal ?? 0;
                    let rsiSum = 0;
                    let rsiCount = 0;
                    if (!serverBreadth) {
                      for (const row of evaluatedRows) {
                        const m = row.metrics;
                        if (!m) continue;
                        if (m.changeDirection === 1) upCount++;
                        else if (m.changeDirection === -1) downCount++;
                        else if (m.changeDirection === 0) flatCount++;
                        else if (typeof m.changePct === "number") {
                          if (m.changePct > 0) upCount++;
                          else if (m.changePct < 0) downCount++;
                          else flatCount++;
                        }
                        if (m.aboveEma20 === 1 || m.aboveEma20 === 0) {
                          emaTotal++;
                          if (m.aboveEma20 === 1) aboveEmaCount++;
                        } else if (
                          typeof m.close === "number" &&
                          typeof m.ema20 === "number"
                        ) {
                          emaTotal++;
                          if (m.close > m.ema20) aboveEmaCount++;
                        } else if (typeof m.distEma20Pct === "number") {
                          emaTotal++;
                          if (m.distEma20Pct > 0) aboveEmaCount++;
                        }
                        if (typeof m.rsi14 === "number") {
                          rsiSum += m.rsi14;
                          rsiCount++;
                        }
                      }
                    }
                    const avgRsi = serverBreadth
                      ? serverBreadth.avgRsi
                      : rsiCount > 0
                        ? rsiSum / rsiCount
                        : null;
                    const watchlistSet = new Set(watchlistItems);
                    const showSnapshotTable =
                      universeTableOpen ??
                      (sortedMatched.length === 0 &&
                        sortedEvaluated.length > 0);
                    return (
                      <>
                        {activeScanStale && (
                          <div
                            className="ve-amber-notice"
                            role="status"
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 10,
                              flexWrap: "wrap",
                            }}
                          >
                            <span>
                              {guestNeedsSignIn
                                ? "Showing previous scan — sign in to run your updated scan."
                                : "Showing previous scan — click Run Scan to update for your current rule, source, or timeframe."}
                            </span>
                            <button
                              type="button"
                              className="ss-v31-tool-btn ve-secondary-action"
                              disabled={
                                busy ||
                                sessionPending ||
                                activeQuotaExhausted ||
                                watchlistEmptyBlocked ||
                                (authenticated && exchangeScopeUnavailable) ||
                                (!isDrawMode && !formulaCompile.ok) ||
                                discoverBlocked
                              }
                              onClick={() => void executeScan()}
                            >
                              <RefreshCw size={13} aria-hidden="true" />
                              <span>
                                {guestNeedsSignIn
                                  ? "Sign in to run"
                                  : "Run Scan"}
                              </span>
                            </button>
                          </div>
                        )}
                        <div className="ss-v32-results-headline">
                          <div className="ve-picks-head-copy">
                            <div className="ss-v3-results-count">
                              {outcomesWithheld
                                ? "Match totals withheld"
                                : res?.eligible === 0
                                  ? "No eligible instruments"
                                  : sortedMatched.length > 8
                                    ? showAllMatches
                                      ? `All ${sortedMatched.length} Matches`
                                      : "Top 8 Picks"
                                    : sortedMatched.length > 0
                                      ? `Top ${sortedMatched.length} Pick${sortedMatched.length === 1 ? "" : "s"}`
                                      : "0 matches found"}
                            </div>
                            {!outcomesWithheld && sortedMatched.length > 0 && (
                              <p className="ve-picks-sub">
                                {sortedMatched.length > 8 && !showAllMatches
                                  ? `Showing Top 8 of ${totalMatchesCount} matches · Scanned ${evaluatedTotalCount} NSE stocks`
                                  : `Showing ${displayedMatched.length} of ${totalMatchesCount} match${totalMatchesCount === 1 ? "" : "es"} · Scanned ${evaluatedTotalCount} NSE stocks`}
                                {activeScanNegated || isActiveRuleNegated
                                  ? " · Negated rule (NOT)"
                                  : ""}
                              </p>
                            )}
                            {!outcomesWithheld &&
                              sortedMatched.length === 0 &&
                              (activeScanNegated || isActiveRuleNegated) && (
                                <p className="ve-picks-sub">
                                  Negated rule active — showing stocks that do
                                  NOT satisfy the inner condition
                                </p>
                              )}
                          </div>
                          {allRows.some((row) => row.status !== "WITHHELD") && (
                            <div className="ss-v32-results-controls">
                              <label
                                className="ss-v32-sort-wrap"
                                htmlFor="ss-v32-result-sort"
                              >
                                <span className="x2-sr-only">
                                  Sort scan results
                                </span>
                                <select
                                  id="ss-v32-result-sort"
                                  className="ss-v32-sort-select"
                                  value={resultSort}
                                  onChange={(e) =>
                                    setResultSort(e.target.value as ScanSortKey)
                                  }
                                >
                                  <option value="score_desc">
                                    Sort: Rule Alignment (educational)
                                  </option>
                                  <option value="move_desc">
                                    Sort: 1D Move %
                                  </option>
                                  <option value="move_asc">
                                    Sort: Weakest 1D Move %
                                  </option>
                                  <option value="vol_desc">
                                    Sort: Volume Surge
                                  </option>
                                  <option value="rsi_asc">Sort: RSI</option>
                                  <option value="rsi_desc">
                                    Sort: RSI High → Low
                                  </option>
                                  <option value="range_desc">
                                    Sort: Distance from 20D High
                                  </option>
                                  <option value="range_asc">
                                    Sort: Near 20D Low
                                  </option>
                                  <option value="symbol_asc">
                                    Sort: Symbol A–Z
                                  </option>
                                </select>
                              </label>
                              <button
                                type="button"
                                className="ss-v31-tool-btn ve-secondary-action"
                                disabled={totalMatchesCount === 0}
                                title={
                                  totalMatchesCount === 0
                                    ? "Run a scan with at least 1 match to publish or export"
                                    : undefined
                                }
                                onClick={() => {
                                  exportScanResultsCsv(activeScan);
                                  const totalRows =
                                    res?.total ?? allRows.length;
                                  notify(
                                    allRows.length < totalRows
                                      ? `Downloaded CSV with ${allRows.length} saved rows (of ${totalRows} evaluated).`
                                      : "Downloaded CSV with verified scan metrics.",
                                  );
                                }}
                              >
                                <Download size={14} aria-hidden="true" />
                                <span>Export CSV</span>
                              </button>
                              {authenticated &&
                                activeScan.digest !== "preview" && (
                                  <button
                                    type="button"
                                    className="ss-v31-tool-btn ve-primary-emerald"
                                    disabled={
                                      publishingId === activeScan.id ||
                                      totalMatchesCount === 0
                                    }
                                    title={
                                      totalMatchesCount === 0
                                        ? "Run a scan with at least 1 match to publish or export"
                                        : undefined
                                    }
                                    onClick={() =>
                                      setPublishDraft({
                                        scan: activeScan,
                                        title: activeScan.name,
                                        audience: "PUBLIC",
                                      })
                                    }
                                  >
                                    <Share2 size={14} aria-hidden="true" />
                                    <span>
                                      {publishingId === activeScan.id
                                        ? "Publishing…"
                                        : "Publish to Community"}
                                    </span>
                                  </button>
                                )}
                            </div>
                          )}
                        </div>
                        {activeScan.redaction?.applied && (
                          <p
                            className="x1-caption"
                            role="note"
                            style={{ margin: "4px 0 8px" }}
                          >
                            {activeScan.redaction.reason ||
                              "Raw exchange prices are withheld by data licence; showing permitted derived scan outcomes only."}
                          </p>
                        )}
                        {/* Truthful Disjoint Breakdown (never labels non-matches as "Failed"!) */}
                        <div
                          className="ss-v31-breakdown-row"
                          aria-label="Scan coverage breakdown"
                        >
                          {(!outcomesWithheld || sortedMatched.length > 0) && (
                            <span className="ss-v31-stat-chip is-pos">
                              {outcomesWithheld ? "Visible matches" : "Matched"}
                              : {totalMatchesCount}
                            </span>
                          )}
                          {typeof nonMatchCount === "number" &&
                            (!outcomesWithheld || nonMatchCount > 0) && (
                              <span className="ss-v31-stat-chip">
                                {outcomesWithheld
                                  ? "Visible non-matches:"
                                  : "Did not match:"}{" "}
                                {nonMatchCount}
                              </span>
                            )}
                          {unknownCount > 0 && (
                            <span className="ss-v31-stat-chip">
                              Insufficient data: {unknownCount}
                            </span>
                          )}
                          {deferredCount > 0 && (
                            <span className="ss-v31-stat-chip">
                              Deferred: {deferredCount}
                            </span>
                          )}
                          {excludedCount > 0 && (
                            <span className="ss-v31-stat-chip">
                              Unavailable: {excludedCount}
                            </span>
                          )}
                          {typeof accounting?.coveragePct === "number" &&
                            accounting.discovered &&
                            accounting.discovered > 0 && (
                              <span className="ss-v31-stat-chip">
                                Coverage: {accounting.coveragePct.toFixed(0)}% (
                                {res?.eligible ?? 0}/{accounting.discovered})
                              </span>
                            )}
                        </div>
                        {!outcomesWithheld &&
                          res?.eligible === 0 &&
                          topUnknownReason && (
                            <div
                              className="ve-amber-notice"
                              role="status"
                              style={{ marginTop: 4 }}
                            >
                              <strong>Why 0 eligible:</strong>{" "}
                              {topUnknownReason}
                            </div>
                          )}
                        {/* Market Breadth Strip derived strictly from real evaluated bars */}
                        {(upCount + downCount + flatCount > 0 ||
                          emaTotal > 0 ||
                          avgRsi !== null) && (
                          <div
                            className="ss-v32-breadth-bar"
                            aria-label="Scanned universe breadth"
                          >
                            <span className="ss-v32-breadth-label">
                              <Activity size={14} aria-hidden="true" />
                              <span>Universe Breadth</span>
                            </span>
                            {upCount + downCount + flatCount > 0 && (
                              <span className="ss-v32-breadth-item">
                                <strong className="ss-v31-delta is-pos">
                                  {upCount} Up
                                </strong>
                                <span className="x1-caption"> · </span>
                                <strong className="ss-v31-delta is-neg">
                                  {downCount} Down
                                </strong>
                                <span className="x1-caption"> · </span>
                                <strong>{flatCount} Flat</strong>
                              </span>
                            )}
                            {emaTotal > 0 && (
                              <span className="ss-v32-breadth-item">
                                <strong>
                                  {aboveEmaCount}/{emaTotal}
                                </strong>{" "}
                                above EMA(20)
                              </span>
                            )}
                            {avgRsi !== null && (
                              <span className="ss-v32-breadth-item">
                                Avg RSI(14):{" "}
                                <strong>{avgRsi.toFixed(1)}</strong>
                              </span>
                            )}
                          </div>
                        )}
                        {displayedMatched.length > 0 ? (
                          <>
                            {/* Desktop Institutional Top-8 Table */}
                            <div className="ve-top8-table-wrap">
                              <table
                                className="ve-top8-table"
                                aria-label="Ranked top scan matches"
                              >
                                <thead>
                                  <tr>
                                    <th scope="col">#</th>
                                    <th scope="col">Stock</th>
                                    <th scope="col">Close / 1D</th>
                                    <th scope="col">Conviction</th>
                                    <th scope="col">Why It Ranked</th>
                                    <th scope="col">20D Close</th>
                                    <th scope="col">Actions</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {displayedMatched.map((item, matchIdx) => {
                                    const [venue, sym] =
                                      item.instrumentId.includes(":")
                                        ? item.instrumentId.split(":", 2)
                                        : ["NSE", item.instrumentId];
                                    const meta = NIFTY_50_BY_ID.get(
                                      item.instrumentId,
                                    );
                                    const m = item.metrics;
                                    const analysis =
                                      analysisById.get(item.instrumentId) ??
                                      computeSignalAnalysis(m, scanFormula);
                                    const inWatchlist = watchlistSet.has(
                                      item.instrumentId,
                                    );
                                    const scoreExpanded =
                                      openScoreId === item.instrumentId;
                                    const moveTone =
                                      typeof m?.changePct === "number"
                                        ? m.changePct > 0
                                          ? "is-pos"
                                          : m.changePct < 0
                                            ? "is-neg"
                                            : "is-flat"
                                        : "is-flat";
                                    const hasRange =
                                      typeof m?.low20 === "number" &&
                                      typeof m?.high20 === "number" &&
                                      typeof m?.rangePosPct === "number";
                                    const scoreVal = analysis.score ?? 0;
                                    const scoreTone =
                                      scoreVal >= 75
                                        ? "is-strong"
                                        : scoreVal >= 55
                                          ? "is-mid"
                                          : "is-cautious";
                                    const breakdownTooltip =
                                      analysis.score === null
                                        ? "Insufficient verified indicator data"
                                        : analysis.breakdown.volumeRenormalized
                                          ? `Rule Alignment ${analysis.score}/100 (educational, re-normalized) · Rule ${analysis.breakdown.triggerStrength}/40 · Vol: N/A · Range & Trend ${analysis.breakdown.rangeTrendAlignment}/30`
                                          : `Rule Alignment ${analysis.score}/100 (educational) · Rule ${analysis.breakdown.triggerStrength}/40 · Volume ${analysis.breakdown.volumeConfirmation}/30 · Range & Trend ${analysis.breakdown.rangeTrendAlignment}/30`;
                                    return (
                                      <tr
                                        key={`tbl-${item.instrumentId}`}
                                        className="ve-top8-row"
                                      >
                                        <td className="ve-top8-rank-cell">
                                          <span className="ve-rank-pill">
                                            #{matchIdx + 1}
                                          </span>
                                        </td>
                                        <td className="ve-top8-sym-cell">
                                          <button
                                            type="button"
                                            className="x1-text-button ss-v32-sym-btn"
                                            onClick={() =>
                                              openAsset(item.instrumentId)
                                            }
                                          >
                                            <strong>{sym}</strong>
                                          </button>
                                          <span className="ve-top8-sector">
                                            {meta?.sector ?? venue}
                                          </span>
                                        </td>
                                        <td className="ve-top8-price-cell">
                                          <span className="ss-v32-price-val">
                                            {formatScanPrice(
                                              item.instrumentId,
                                              m?.close,
                                            )}
                                          </span>
                                          {typeof m?.changePct === "number" && (
                                            <span
                                              className={`ss-v31-delta ${moveTone}`}
                                            >
                                              {formatSignedPct(m.changePct)}
                                            </span>
                                          )}
                                        </td>
                                        <td className="ve-top8-score-cell">
                                          <button
                                            type="button"
                                            className={`ve-conviction-btn ${scoreTone}`}
                                            aria-expanded={scoreExpanded}
                                            title={breakdownTooltip}
                                            onClick={() =>
                                              setOpenScoreId((prev) =>
                                                prev === item.instrumentId
                                                  ? null
                                                  : item.instrumentId,
                                              )
                                            }
                                          >
                                            <span className="ve-conviction-val">
                                              {analysis.score !== null ? `${analysis.score}/100` : "Insufficient data"}
                                            </span>
                                            <span
                                              className="ve-conviction-track"
                                              aria-hidden="true"
                                            >
                                              <span
                                                className={`ve-conviction-fill ${scoreTone}`}
                                                style={{
                                                  width: `${analysis.score !== null ? Math.max(6, Math.min(100, analysis.score)) : 0}%`,
                                                }}
                                              />
                                            </span>
                                          </button>
                                          {scoreExpanded && (
                                            <div className="ve-top8-score-pop">
                                              Rule{" "}
                                              <strong>
                                                {
                                                  analysis.breakdown
                                                    .triggerStrength
                                                }
                                                /40
                                              </strong>{" "}
                                              · Vol{" "}
                                              <strong>
                                                {analysis.breakdown
                                                  .volumeRenormalized
                                                  ? "N/A"
                                                  : `${analysis.breakdown.volumeConfirmation}/30`}
                                              </strong>{" "}
                                              · Trend{" "}
                                              <strong>
                                                {
                                                  analysis.breakdown
                                                    .rangeTrendAlignment
                                                }
                                                /30
                                              </strong>
                                            </div>
                                          )}
                                        </td>
                                        <td className="ve-top8-why-cell">
                                          <span
                                            className="ve-why-ranked-pill"
                                            title={analysis.whyRankedLine}
                                          >
                                            {analysis.whyRankedLine}
                                          </span>
                                          {analysis.cleanTrendVolume && (
                                            <span className="ve-clean-tag ve-clean-tag-sm">
                                              Clean
                                            </span>
                                          )}
                                        </td>
                                        <td className="ve-top8-range-cell">
                                          {hasRange && m ? (
                                            <div
                                              className="ve-range-compact"
                                              title={`20D Close Range: ${formatScanPrice(item.instrumentId, m.low20)} – ${formatScanPrice(item.instrumentId, m.high20)}`}
                                            >
                                              <div className="ve-range-ends">
                                                <span>
                                                  {formatScanPrice(
                                                    item.instrumentId,
                                                    Math.round(m.low20!),
                                                  ).replace(/\.00$/, "")}
                                                </span>
                                                <span aria-hidden="true">–</span>
                                                <span>
                                                  {formatScanPrice(
                                                    item.instrumentId,
                                                    Math.round(m.high20!),
                                                  ).replace(/\.00$/, "")}
                                                </span>
                                              </div>
                                              <div
                                                className="ve-range-track"
                                                aria-hidden="true"
                                              >
                                                <span
                                                  className="ve-range-fill"
                                                  style={{
                                                    width: `${Math.min(100, Math.max(4, m.rangePosPct!))}%`,
                                                  }}
                                                />
                                                <span
                                                  className="ve-range-dot"
                                                  style={{
                                                    left: `${Math.min(98, Math.max(2, m.rangePosPct!))}%`,
                                                  }}
                                                />
                                              </div>
                                            </div>
                                          ) : (
                                            <span className="x1-caption">
                                              —
                                            </span>
                                          )}
                                        </td>
                                        <td className="ve-top8-actions-cell">
                                          <button
                                            type="button"
                                            className="ss-v31-tool-btn ve-secondary-action"
                                            onClick={() =>
                                              openAsset(item.instrumentId)
                                            }
                                          >
                                            <LineChart
                                              size={13}
                                              aria-hidden="true"
                                            />
                                            <span>Chart</span>
                                          </button>
                                          <button
                                            type="button"
                                            className={
                                              "ss-v31-tool-btn ve-secondary-action" +
                                              (inWatchlist
                                                ? " is-teal-active"
                                                : "")
                                            }
                                            disabled={
                                              addingWatchId ===
                                                item.instrumentId || inWatchlist
                                            }
                                            aria-label={
                                              inWatchlist
                                                ? `${sym} in watchlist`
                                                : `Add ${sym} to watchlist`
                                            }
                                            onClick={() =>
                                              void quickAddToWatchlist(
                                                item.instrumentId,
                                              )
                                            }
                                          >
                                            {inWatchlist ? (
                                              <Check
                                                size={13}
                                                aria-hidden="true"
                                              />
                                            ) : (
                                              <Plus
                                                size={13}
                                                aria-hidden="true"
                                              />
                                            )}
                                          </button>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                            {/* Compact Mobile 2-Line Cards */}
                            <div
                              className="ss-v3-match-list ve-picks-list ve-top8-mobile-list"
                              role="list"
                            >
                              {displayedMatched.map((item, matchIdx) => {
                                const [venue, sym] = item.instrumentId.includes(
                                  ":",
                                )
                                  ? item.instrumentId.split(":", 2)
                                  : ["NSE", item.instrumentId];
                                const meta = NIFTY_50_BY_ID.get(
                                  item.instrumentId,
                                );
                                const m = item.metrics;
                                const analysis =
                                  analysisById.get(item.instrumentId) ??
                                  computeSignalAnalysis(m, scanFormula);
                                const inWatchlist = watchlistSet.has(
                                  item.instrumentId,
                                );
                                const scoreExpanded =
                                  openScoreId === item.instrumentId;
                                const moveTone =
                                  typeof m?.changePct === "number"
                                    ? m.changePct > 0
                                      ? "is-pos"
                                      : m.changePct < 0
                                        ? "is-neg"
                                        : "is-flat"
                                    : "is-flat";
                                const hasRange =
                                  typeof m?.low20 === "number" &&
                                  typeof m?.high20 === "number" &&
                                  typeof m?.rangePosPct === "number";
                                const scoreVal = analysis.score ?? 0;
                                const scoreTone =
                                  scoreVal >= 75
                                    ? "is-strong"
                                    : scoreVal >= 55
                                      ? "is-mid"
                                      : "is-cautious";
                                const breakdownTooltip =
                                  analysis.score === null
                                    ? "Insufficient verified indicator data"
                                    : analysis.breakdown.volumeRenormalized
                                      ? `Rule Alignment ${analysis.score}/100 (educational, re-normalized) · Rule ${analysis.breakdown.triggerStrength}/40 · Vol: N/A · Range & Trend ${analysis.breakdown.rangeTrendAlignment}/30`
                                      : `Rule Alignment ${analysis.score}/100 (educational) · Rule ${analysis.breakdown.triggerStrength}/40 · Volume ${analysis.breakdown.volumeConfirmation}/30 · Range & Trend ${analysis.breakdown.rangeTrendAlignment}/30`;
                                return (
                                  <article
                                    key={item.instrumentId}
                                    role="listitem"
                                    className="ss-v3-match-item ve-pick-card ss-x3-stagger-item"
                                    style={
                                      {
                                        "--stagger-i": Math.min(matchIdx, 10),
                                      } as React.CSSProperties
                                    }
                                  >
                                    <div className="ve-pick-row1">
                                      <div className="ve-pick-identity">
                                        <span className="ve-rank-pill">
                                          #{matchIdx + 1}
                                        </span>
                                        <div className="ve-pick-name-wrap">
                                          <div className="ve-pick-sym-line">
                                            <button
                                              type="button"
                                              className="x1-text-button ss-v32-sym-btn"
                                              onClick={() =>
                                                openAsset(item.instrumentId)
                                              }
                                            >
                                              <strong>{sym}</strong>
                                            </button>
                                            <span className="ve-sector-tag">
                                              {meta?.sector ?? venue}
                                            </span>
                                            {typeof item.patternFit ===
                                              "number" && (
                                              <span className="ss-v31-teal-pill">
                                                Fit {item.patternFit.toFixed(0)}
                                                %
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                      {typeof m?.close === "number" && (
                                        <div className="ss-v32-price-col">
                                          <span className="ss-v32-price-val">
                                            {formatScanPrice(
                                              item.instrumentId,
                                              m.close,
                                            )}
                                          </span>
                                          {typeof m.changePct === "number" && (
                                            <span
                                              className={`ss-v31-delta ${moveTone}`}
                                            >
                                              {formatSignedPct(m.changePct)}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                    <div className="ve-pick-row2">
                                      <span className="ve-why-ranked-pill">
                                        {analysis.whyRankedLine}
                                      </span>
                                      <button
                                        type="button"
                                        className={`ve-conviction-btn ${scoreTone}`}
                                        aria-expanded={scoreExpanded}
                                        title={breakdownTooltip}
                                        onClick={() =>
                                          setOpenScoreId((prev) =>
                                            prev === item.instrumentId
                                              ? null
                                              : item.instrumentId,
                                          )
                                        }
                                      >
                                        <span className="ve-conviction-val">
                                          {analysis.score !== null ? `${analysis.score}/100` : "Insufficient data"}
                                        </span>
                                        <span
                                          className="ve-conviction-track"
                                          aria-hidden="true"
                                        >
                                          <span
                                            className={`ve-conviction-fill ${scoreTone}`}
                                            style={{
                                              width: `${analysis.score !== null ? Math.max(6, Math.min(100, analysis.score)) : 0}%`,
                                            }}
                                          />
                                        </span>
                                      </button>
                                    </div>
                                    {scoreExpanded && (
                                      <div
                                        className="ve-score-breakdown"
                                        role="region"
                                        aria-label="Rule alignment score breakdown"
                                      >
                                        <span>
                                          Rule{" "}
                                          <strong>
                                            {analysis.breakdown.triggerStrength}
                                            /40
                                          </strong>
                                        </span>
                                        <span>
                                          Volume{" "}
                                          <strong>
                                            {analysis.breakdown
                                              .volumeRenormalized
                                              ? "N/A (re-normalized)"
                                              : `${analysis.breakdown.volumeConfirmation}/30`}
                                          </strong>
                                        </span>
                                        <span>
                                          Range &amp; Trend{" "}
                                          <strong>
                                            {
                                              analysis.breakdown
                                                .rangeTrendAlignment
                                            }
                                            /30
                                          </strong>
                                        </span>
                                        {soulMemoryEnabled &&
                                          soulScoreById.has(
                                            item.instrumentId,
                                          ) && (
                                            <span>
                                              Memory{" "}
                                              <strong>
                                                {Math.round(
                                                  soulScoreById.get(
                                                    item.instrumentId,
                                                  )!,
                                                )}
                                              </strong>
                                            </span>
                                          )}
                                      </div>
                                    )}
                                    {hasRange && m && (
                                      <div className="ve-range-check">
                                        <div className="ve-range-labels ve-range-grid-3">
                                          <span>
                                            {!analysis.hasOhlc
                                              ? "20D Close Low"
                                              : "20D Support"}{" "}
                                            <strong>
                                              {formatScanPrice(
                                                item.instrumentId,
                                                m.low20,
                                              )}
                                            </strong>
                                          </span>
                                          <span>
                                            Now{" "}
                                            <strong>
                                              {formatScanPrice(
                                                item.instrumentId,
                                                m.close,
                                              )}
                                            </strong>
                                          </span>
                                          <span>
                                            {!analysis.hasOhlc
                                              ? "20D Close High"
                                              : "20D Resistance"}{" "}
                                            <strong>
                                              {formatScanPrice(
                                                item.instrumentId,
                                                m.high20,
                                              )}
                                            </strong>
                                          </span>
                                        </div>
                                        <div
                                          className="ve-range-track"
                                          aria-hidden="true"
                                        >
                                          <span
                                            className="ve-range-fill"
                                            style={{
                                              width: `${Math.min(100, Math.max(4, m.rangePosPct!))}%`,
                                            }}
                                          />
                                          <span
                                            className="ve-range-dot"
                                            style={{
                                              left: `${Math.min(98, Math.max(2, m.rangePosPct!))}%`,
                                            }}
                                          />
                                        </div>
                                      </div>
                                    )}
                                    <div className="ss-v32-match-actions ve-pick-row4">
                                      <button
                                        type="button"
                                        className="ss-v31-tool-btn ve-secondary-action"
                                        onClick={() =>
                                          openAsset(item.instrumentId)
                                        }
                                      >
                                        <LineChart
                                          size={14}
                                          aria-hidden="true"
                                        />
                                        <span>Chart</span>
                                      </button>
                                      <button
                                        type="button"
                                        className={
                                          "ss-v31-tool-btn ve-secondary-action" +
                                          (inWatchlist ? " is-teal-active" : "")
                                        }
                                        disabled={
                                          addingWatchId === item.instrumentId ||
                                          inWatchlist
                                        }
                                        onClick={() =>
                                          void quickAddToWatchlist(
                                            item.instrumentId,
                                          )
                                        }
                                      >
                                        {inWatchlist ? (
                                          <>
                                            <Check
                                              size={14}
                                              aria-hidden="true"
                                            />
                                            <span>In Watchlist</span>
                                          </>
                                        ) : (
                                          <>
                                            <Plus
                                              size={14}
                                              aria-hidden="true"
                                            />
                                            <span>
                                              {addingWatchId ===
                                              item.instrumentId
                                                ? "Adding…"
                                                : "Watchlist"}
                                            </span>
                                          </>
                                        )}
                                      </button>
                                    </div>
                                  </article>
                                );
                              })}
                            </div>
                            {sortedMatched.length > 8 && (
                              <div className="ve-top8-overflow-bar">
                                <span className="x1-caption">
                                  {showAllMatches
                                    ? `Showing all ${sortedMatched.length} matches`
                                    : `Showing Top 8 of ${sortedMatched.length} matches · Export all`}
                                </span>
                                <div className="ve-top8-overflow-actions">
                                  <button
                                    type="button"
                                    className="ss-v31-tool-btn ve-secondary-action"
                                    onClick={() => {
                                      exportScanResultsCsv(activeScan);
                                      notify(
                                        `Exported all ${sortedMatched.length} matching stocks to CSV.`,
                                      );
                                    }}
                                  >
                                    <Download size={13} aria-hidden="true" />
                                    <span>Export all</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="ve-secondary-action ve-show-all-btn"
                                    onClick={() => setShowAllMatches((v) => !v)}
                                  >
                                    {showAllMatches
                                      ? "Show Top 8 only"
                                      : `Expand all ${sortedMatched.length}`}
                                  </button>
                                </div>
                              </div>
                            )}
                          </>
                        ) : !outcomesWithheld && (res?.eligible ?? 0) > 0 ? (
                          (() => {
                            const nearMisses =
                              phase5NearestMisses.length > 0
                                ? phase5NearestMisses.map((nm) => ({
                                    instrumentId: nm.symbol,
                                    symbol: nm.symbol.replace(/^NSE:/, ""),
                                    close: nm.close,
                                    gapLabel: nm.distanceLabel,
                                  }))
                                : computeNearMisses(
                                    enrichedEvaluated,
                                    scanFormula,
                                    3,
                                  );
                            const loosenedFormula = loosenFormulaThresholds(
                              scanFormula,
                              0.15,
                            );
                            return (
                              <div className="ss-v32-zero-match-box">
                                <div className="ve-zero-match-head">
                                  <p
                                    className="x1-caption"
                                    style={{ margin: 0 }}
                                  >
                                    Checked {res?.eligible ?? 0} eligible
                                    instrument
                                    {(res?.eligible ?? 0) === 1 ? "" : "s"} on
                                    completed bars — none satisfied this exact
                                    rule as of{" "}
                                    {moment(res?.asOf ?? activeScan.created_at)}
                                    .
                                    {isSingleBarCross
                                      ? " Crossover rules only fire on the exact bar of crossing."
                                      : ""}
                                  </p>
                                  {loosenedFormula && (
                                    <button
                                      type="button"
                                      className="ss-v31-tool-btn ve-primary-emerald"
                                      onClick={() => {
                                        userInteractedRef.current = true;
                                        if (scanTier === "CLASSIC") {
                                          setClassicFormula(loosenedFormula);
                                          setClassicCustomLabel(
                                            `${displayClassicTitle} (Loosened 15%)`,
                                          );
                                        }
                                        setAdvancedFormula(loosenedFormula);
                                        syncRuleTree(loosenedFormula);
                                        setScanError("");
                                        notify(
                                          "Loosened rule thresholds by 15% — click Run Scan to evaluate.",
                                        );
                                      }}
                                    >
                                      <Sparkles size={13} aria-hidden="true" />
                                      <span>Loosen Threshold by 15%</span>
                                    </button>
                                  )}
                                </div>
                                {nearMisses.length > 0 && (
                                  <div
                                    className="ve-near-miss-strip"
                                    role="region"
                                    aria-label="Closest 3 near-misses"
                                  >
                                    <strong className="ve-near-miss-title">
                                      Closest 3 Near-Misses
                                    </strong>
                                    <div className="ve-near-miss-grid">
                                      {nearMisses.map((nm) => (
                                        <button
                                          key={nm.instrumentId}
                                          type="button"
                                          className="ve-near-miss-card"
                                          onClick={() =>
                                            openAsset(nm.instrumentId)
                                          }
                                        >
                                          <div className="ve-near-miss-top">
                                            <strong>{nm.symbol}</strong>
                                            <span>
                                              {formatScanPrice(
                                                nm.instrumentId,
                                                nm.close,
                                              )}
                                            </span>
                                          </div>
                                          <span className="ve-near-miss-gap">
                                            {nm.gapLabel}
                                          </span>
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}
                                {isSingleBarCross && (
                                  <div className="ss-v32-pivot-row">
                                    <button
                                      type="button"
                                      className="ss-v31-tool-btn"
                                      onClick={() => {
                                        setScanTier("CLASSIC");
                                        setClassicCustomLabel(
                                          "Close above EMA(20)",
                                        );
                                        setClassicFormula(
                                          "close > ema(close, 20)",
                                        );
                                        setAdvancedFormula(
                                          "close > ema(close, 20)",
                                        );
                                        syncRuleTree("close > ema(close, 20)");
                                        setScanError("");
                                      }}
                                    >
                                      Load trend filter: close &gt; ema(close,
                                      20)
                                    </button>
                                    <button
                                      type="button"
                                      className="ss-v31-tool-btn"
                                      onClick={() => {
                                        setScanTier("CLASSIC");
                                        const matched =
                                          findClassicPresetByFormula(
                                            "rsi(close, 14) < 50",
                                          );
                                        if (matched) {
                                          setClassicPresetId(matched.id);
                                          setClassicCustomLabel(null);
                                        } else {
                                          setClassicCustomLabel(
                                            "RSI(14) below 50",
                                          );
                                        }
                                        setClassicFormula(
                                          "rsi(close, 14) < 50",
                                        );
                                        setAdvancedFormula(
                                          "rsi(close, 14) < 50",
                                        );
                                        syncRuleTree("rsi(close, 14) < 50");
                                        setScanError("");
                                      }}
                                    >
                                      Load pullback: rsi(close, 14) &lt; 50
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })()
                        ) : null}
                        {sortedEvaluated.length > 0 && (
                          <EvaluatedSnapshot
                            title="Evaluated Market Snapshot"
                            itemCount={
                              sortedEvaluated.length < evaluatedTotalCount
                                ? `Saved matches only (${sortedEvaluated.length} of ${evaluatedTotalCount})`
                                : `${sortedEvaluated.length} ${sortedEvaluated.length === 1 ? "instrument" : "instruments"}`
                            }
                            rows={sortedEvaluated}
                            expanded={showSnapshotTable}
                            onToggle={() =>
                              setUniverseTableOpen(!showSnapshotTable)
                            }
                            openAsset={openAsset}
                          />
                        )}
                      </>
                    );
                  })()
                ) : authenticated && selectedScanId && !linked ? (
                  <WorkspaceSkeleton
                    label="Loading the selected scan…"
                    kind="panel"
                  />
                ) : authenticated && selectedScanId ? (
                  <Empty title="Selected scan unavailable">
                    <button
                      type="button"
                      className="x1-secondary"
                      onClick={() => setLinkedScan(null)}
                    >
                      Try again
                    </button>
                  </Empty>
                ) : (
                  <Empty
                    title={
                      exchangeScopeUnavailable
                        ? "Nifty 50 data unavailable"
                        : "Ready for your first scan"
                    }
                  >
                    {!authenticated
                      ? `Scan all 50 Nifty 50 stocks with any Classic preset right now (${TIMEFRAME_LABEL[interval] ?? interval}), or sign in to save scans and run Advanced rules.`
                      : exchangeScopeUnavailable
                        ? "Check Source for the current Nifty 50 readiness and available scope."
                        : `${scanTier === "CLASSIC" ? "Classic" : isDrawMode ? "Pattern Scan" : "Advanced"} mode on ${scanSource === "MY_WATCHLIST" ? "Watchlist" : "Nifty 50"} (${TIMEFRAME_LABEL[interval] ?? interval}) — run a scan to see your Top 8 Picks.`}
                  </Empty>
                )}
                {(phase5Alignments.length > 0 ||
                  phase5GhostTwins.length > 0 ||
                  phase5BiasMirror ||
                  marketRegime) && (
                  <div
                    className="p5-forensics-shell"
                    role="region"
                    aria-label="Soul Scan Forensic Alignment and Bias Mirror"
                  >
                    <div className="p5-section-head">
                      <div className="p5-min0">
                        <span className="p5-kicker">
                          Graveyard DNA Forensics · 6-Factor Alignment
                        </span>
                        <h4 className="p5-title">
                          Regime Context, Alignment &amp; Personal Bias Mirror
                        </h4>
                      </div>
                      {phase5FastMs !== null && (
                        <span className="p5-pill is-muted ve-tabular">
                          Indicator engine · {phase5FastMs.toFixed(1)} ms
                        </span>
                      )}
                    </div>
                    <div className="p5-forensics-grid">
                      {phase5Alignments.length > 0 && (
                        <div className="p5-card">
                          <div className="p5-card-head">
                            <strong className="p5-card-title">
                              Top-{phase5Alignments.length} Alignment Score
                            </strong>
                            <span className="p5-pill is-muted">0–100 Educational</span>
                          </div>
                          <div className="p5-align-list">
                            {phase5Alignments.map((item) => (
                              <div key={item.symbol} className="p5-align-row">
                                <div className="p5-min0">
                                  <strong>{item.symbol.replace(/^NSE:/, "")}</strong>
                                  <span className="p5-stress-meta">
                                    {item.sector} ·{" "}
                                    {item.score === null
                                      ? "Insufficient data"
                                      : item.score >= 70
                                        ? "High Alignment"
                                        : item.score >= 45
                                          ? "Moderate"
                                          : "Developing"}
                                  </span>
                                </div>
                                <strong className="ve-tabular">
                                  {item.score !== null ? `${item.score}/100` : "—"}
                                </strong>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {phase5Error && (
                        <p className="x1-caption" role="status" style={{ margin: "6px 0" }}>
                          {phase5Error}
                        </p>
                      )}
                      {authenticated && (
                        <div className="p5-card">
                          <div className="p5-card-head">
                            <strong className="p5-card-title">
                              Ghost Twins (Private DNA Match)
                            </strong>
                            <span className="p5-pill is-muted ve-tabular">
                              {phase5GhostTwins.length}/3 matches
                            </span>
                          </div>
                          {phase5GhostTwins.length === 0 ? (
                            <p className="p5-summary">
                              No prior personal Graveyard DNA matches yet — run scans to build your private 6-factor history.
                            </p>
                          ) : (
                            <div className="p5-twin-list">
                              {phase5GhostTwins.map((twin) => (
                                <div key={twin.scanId} className="p5-twin-row">
                                  <div className="p5-min0">
                                    <strong>
                                      {twin.symbol.replace(/^NSE:/, "")} ·{" "}
                                      {twin.scanDate}
                                    </strong>
                                    <span className="p5-stress-meta ve-tabular">
                                      Sim {twin.similarityPct}% · {twin.regimeState}
                                    </span>
                                  </div>
                                  <span className="p5-pair-meta ve-tabular">
                                    5D{" "}
                                    {twin.ret5d !== null
                                      ? `${twin.ret5d >= 0 ? "+" : ""}${twin.ret5d.toFixed(1)}%`
                                      : "—"}{" "}
                                    · 10D{" "}
                                    {twin.ret10d !== null
                                      ? `${twin.ret10d >= 0 ? "+" : ""}${twin.ret10d.toFixed(1)}%`
                                      : "—"}{" "}
                                    · 20D{" "}
                                    {twin.ret20d !== null
                                      ? `${twin.ret20d >= 0 ? "+" : ""}${twin.ret20d.toFixed(1)}%`
                                      : "—"}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      {authenticated && phase5BiasMirror && (
                        <div className="p5-card">
                          <div className="p5-card-head">
                            <strong className="p5-card-title">
                              Regime-Aware Personal Bias Mirror
                            </strong>
                            <span className="p5-pill is-muted ve-tabular">
                              n={phase5BiasMirror.sampleSize}
                            </span>
                          </div>
                          <p className="p5-summary">
                            {phase5BiasMirror.receiptText}
                          </p>
                          {phase5BiasMirror.status === "READY" && (
                            <div className="p5-kpi-row">
                              <div className="p5-kpi-cell">
                                <span className="p5-kpi-label">Avg 10D Drift</span>
                                <strong className="p5-kpi-val ve-tabular">
                                  {phase5BiasMirror.avgRet10d !== null
                                    ? `${phase5BiasMirror.avgRet10d >= 0 ? "+" : ""}${phase5BiasMirror.avgRet10d.toFixed(1)}%`
                                    : "—"}
                                </strong>
                              </div>
                              <div className="p5-kpi-cell">
                                <span className="p5-kpi-label">Positive Drift</span>
                                <strong className="p5-kpi-val ve-tabular">
                                  {phase5BiasMirror.positiveDriftPct !== null
                                    ? `${phase5BiasMirror.positiveDriftPct.toFixed(0)}%`
                                    : "—"}
                                </strong>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <p className="p5-disclaimer">
                      <span>{SOUL_SCAN_EDUCATIONAL_DISCLAIMER}</span>
                    </p>
                  </div>
                )}
              </section>
              <details className="ve-soul-memory-footer">
                <summary>
                  Soul Memory · Same-day scan evidence &amp; ranking order
                </summary>
                <div className="ve-soul-memory-footer-body">
                  <SoulMemoryStrip
                    authenticated={authenticated}
                    enabled={soulMemoryEnabled}
                    onToggle={setSoulMemoryEnabled}
                    refreshNonce={soulMemoryRefreshNonce}
                  />
                </div>
              </details>
            </div>
            <GraveyardPanel
              totalSavedCount={scans.length}
              graveyardFilter={graveyardFilter}
              setGraveyardFilter={setGraveyardFilter}
              graveyardQuery={graveyardQuery}
              setGraveyardQuery={setGraveyardQuery}
              graveyardScans={graveyardScans}
              expanded={graveyard.expanded}
              hasMore={graveyard.hasMore}
              loadingOlder={graveyard.loading}
              olderFailed={graveyard.failed}
              onToggleExpanded={() =>
                graveyard.setExpanded(!graveyard.expanded)
              }
              onRetryOlder={graveyard.retry}
              activeScanId={activeScan?.id ?? null}
              publishingId={publishingId}
              deletingId={deletingScanId}
              bulkDeleting={bulkDeletingScans}
              zeroMatchCount={zeroMatchSavedCount}
              timeframeLabel={TIMEFRAME_LABEL}
              onDeleteScan={
                authenticated
                  ? (scanId) => void deleteSavedScan(scanId)
                  : undefined
              }
              onDeleteZeroMatchScans={
                authenticated ? () => void deleteZeroMatchScans() : undefined
              }
              onSelectScan={(scanId) => {
                userInteractedRef.current = true;
                setSelectedScanId(scanId);
                const selected = scans.find((s) => s.id === scanId);
                if (selected) {
                  syncLeftPanelFromScan(selected);
                }
                setUniverseTableOpen(null);
                setShowAllMatches(false);
                setOpenScoreId(null);
                resultsRef.current
                  ?.querySelector<HTMLElement>("h2")
                  ?.focus({ preventScroll: true });
                resultsRef.current?.scrollIntoView({
                  block: "start",
                  behavior: "instant",
                });
              }}
              onPublishScan={(s) => void publishScanToCommunity(s)}
              onOpenReview={setReview}
            />
          </div>
        </>
      )}
      {/* 50-Formula Picker Modal with Pinned Section First */}
      <FormulaPickerModal
        open={formulaPickerOpen}
        onClose={() => setFormulaPickerOpen(false)}
        formulaQuery={formulaQuery}
        setFormulaQuery={setFormulaQuery}
        formulaCategory={formulaCategory}
        setFormulaCategory={setFormulaCategory}
        filteredPresets={filteredPresets}
        classicPresetId={classicPresetId}
        expandedFormulaId={expandedFormulaId}
        setExpandedFormulaId={setExpandedFormulaId}
        pinningId={pinningId}
        onApplyPreset={applyClassicPreset}
        onTogglePin={(id) => void togglePin(id)}
      />
      {/* Consolidated Guide & Limits Modal */}
      {guideOpen && (
        <Modal
          title="Soul Scan Guide & Limits"
          onClose={() => setGuideOpen(false)}
        >
          <div className="x54-quota-popover" style={{ marginBottom: 14 }}>
            <strong>Daily scan allowance</strong>
            <div style={{ marginTop: 4 }}>
              {quota ? (
                <>
                  {classicAllowance} (resets 00:00 IST) · {advancedAllowance}.
                </>
              ) : (
                classicAllowance
              )}
            </div>
            <div className="x1-caption" style={{ marginTop: 4 }}>
              Failed, invalid, or unentitled scans release their reservation and
              never deduct quota. Valid completed scans with 0 matches count as
              1 completed scan.
            </div>
          </div>
          <p className="x1-caption" style={{ marginTop: 0 }}>
            All scans evaluate strictly on completed closed bars across Nifty 50
            or your Watchlist.
          </p>
          <div style={{ marginBottom: 14 }}>
            <SoulMemoryStrip
              authenticated={authenticated}
              enabled={soulMemoryEnabled}
              onToggle={setSoulMemoryEnabled}
              refreshNonce={soulMemoryRefreshNonce}
            />
          </div>
          <div className="x3-glossary-grid">
            {RESEARCH_GLOSSARY.map((item) => (
              <div key={item.term} className="x3-glossary-item">
                <strong>{item.term}</strong>
                <p>{item.meaning}</p>
              </div>
            ))}
          </div>
        </Modal>
      )}
      {/* 1-Click Publish Scan to Community Modal */}
      {publishDraft && (
        <Modal
          title="Publish Soul to Community"
          onClose={() => setPublishDraft(null)}
        >
          <form
            className="x1-form"
            onSubmit={(e) => {
              e.preventDefault();
              void publishScanToCommunity(
                publishDraft.scan,
                publishDraft.audience,
                publishDraft.title,
              );
            }}
          >
            <label>
              Soul title
              <input
                type="text"
                value={publishDraft.title}
                maxLength={100}
                required
                onChange={(e) =>
                  setPublishDraft((prev) =>
                    prev ? { ...prev, title: e.target.value } : null,
                  )
                }
              />
            </label>
            <div
              className="x56-formula-drawer"
              style={{ display: "grid", gap: 6 }}
            >
              <div className="x1-caption">
                <strong>Universe:</strong>{" "}
                {sourceBadgeLabel(
                  (
                    publishDraft.scan.payload as {
                      research?: { universePreset?: string };
                    }
                  ).research?.universePreset,
                  (publishDraft.scan.payload as { source?: string }).source,
                )}{" "}
                · <strong>Matches:</strong>{" "}
                {publishDraft.scan.payload.results?.matches ??
                  (publishDraft.scan.payload.results?.results ?? []).filter(
                    (r) => r.status === "PASS",
                  ).length}
              </div>
              {publishDraft.scan.payload.rule?.formula && (
                <code className="x56-formula-drawer-code">
                  {publishDraft.scan.payload.rule.formula}
                </code>
              )}
            </div>
            <label>
              Audience
              <select
                value={publishDraft.audience}
                onChange={(e) =>
                  setPublishDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          audience: e.target.value as "PUBLIC" | "FOLLOWERS",
                        }
                      : null,
                  )
                }
              >
                <option value="PUBLIC">Public (Soul Feed)</option>
                <option value="FOLLOWERS">Followers only</option>
              </select>
            </label>
            <div className="x1-actions">
              <button
                type="submit"
                className="x1-primary"
                disabled={
                  publishingId === publishDraft.scan.id ||
                  publishDraft.title.trim().length < 3
                }
              >
                <Share2 size={15} aria-hidden="true" />
                <span>
                  {publishingId === publishDraft.scan.id
                    ? "Publishing…"
                    : "Publish Soul"}
                </span>
              </button>
              <button
                type="button"
                className="x1-secondary"
                onClick={() => setPublishDraft(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        </Modal>
      )}
      {/* GRAVEYARD Review Scan Modal */}
      {review && (
        <Modal
          title={`Review Scan · ${review.name}`}
          onClose={() => setReview(null)}
        >
          <p className="x1-caption" style={{ marginTop: 0 }}>
            Reviews append a status event without altering the original archived
            scan snapshot.
          </p>
          <form
            className="x1-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (reviewBusy) return;
              const fields = new FormData(e.currentTarget);
              const kind = String(fields.get("kind") ?? "RETIRED");
              const note = String(fields.get("note") ?? "").trim();
              if (!note) return;
              const sig = JSON.stringify({ id: review.id, kind, note });
              if (reviewKeyRef.current?.sig !== sig) {
                reviewKeyRef.current = { sig, id: crypto.randomUUID() };
              }
              setReviewBusy(true);
              try {
                await api("/api/x1/workspace", {
                  action: "scan-review",
                  scanId: review.id,
                  kind,
                  note,
                  requestId: reviewKeyRef.current.id,
                });
                await reload();
                setReview(null);
                reviewKeyRef.current = null;
                notify("Review saved; original scan preserved.");
              } catch (err) {
                notify(
                  err instanceof Error ? err.message : "Could not save review.",
                  true,
                );
              } finally {
                setReviewBusy(false);
              }
            }}
          >
            <label>
              Status
              <select name="kind">
                <option value="RETIRED">Retired</option>
                <option value="INVALIDATED">Invalidated</option>
                <option value="REVIEWED_FAILURE">Reviewed note</option>
                <option value="RESTORED">Restore active</option>
              </select>
            </label>
            <label>
              Notes
              <textarea name="note" required maxLength={1000} />
            </label>
            <button type="submit" className="x1-primary" disabled={reviewBusy}>
              {reviewBusy ? "Saving…" : "Save review"}
              <Check size={15} />
            </button>
          </form>
          {(workspace?.scanEvents ?? [])
            .filter((e) => e.scan_id === review.id)
            .map((event) => (
              <div className="x1-review-history" key={event.id}>
                <strong>{event.kind}</strong>
                <p>{event.note}</p>
                <span>{moment(event.created_at)}</span>
              </div>
            ))}
        </Modal>
      )}
    </div>
  );
}
