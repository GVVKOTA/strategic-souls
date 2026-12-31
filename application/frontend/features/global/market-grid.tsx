"use client";
import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  GripVertical,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import {
  DEFAULT_EIGHT_CARD_IDS,
  reconcileGlobalMarketIds,
  type MarketLayoutRecord,
  type MarketOverviewCard,
} from "../../../backend/services/market-data/nine-card-types";
import { registryInstrument } from "../../../backend/services/market-data/instrument-registry";
import { getIndianExchangeSession } from "../../../backend/services/market-data/exchange-calendar";
import { DASHBOARD_MARKET_CARDS } from "../../../backend/integrations/tradingview";
import type { MarketRegimeSnapshot } from "../../../backend/engines/market-regime";
import { api, Modal, type Notice } from "../../components/workspace/shared";
import { getCachedSWR, setCachedSWR } from "../../lib/tab-swr-cache";

type OverviewResponse = {
  asOf: string;
  layout: MarketLayoutRecord;
  cards: MarketOverviewCard[];
};

type Props = {
  authenticated: boolean;
  onOpenAsset: (id: string) => void;
  onRequireAuth?: () => void;
  onOpenStrategyScan?: () => void;
  onLaunchPulseScan?: (formula: string) => void;
  onCelebration?: (label: string, mutationId: string) => void;
  notify: Notice;
};

type FeaturedPulseItem = {
  id: string;
  label: string;
  presetId: string;
  formula: string;
  matched: number;
  eligible: number;
};

type SyncHealthBadge = {
  verifiedCount: number;
  expectedCount: number;
  cachedCount?: number;
  status: "VERIFIED" | "PARTIAL" | "DEGRADED" | "UNVERIFIED";
  tradeDate: string | null;
  badgeLabel: string;
};

type GuestMoverPreview = {
  id: string;
  symbol: string;
  value: number;
  pctChange: number;
};

const GUEST_STORAGE_KEY = "ss-v3-guest-market-grid-v2";
const OVERVIEW_TIMEOUT_MS = 10_000;
const OVERVIEW_SWR_KEY = "overview:cards:v1";
const PULSE_SWR_KEY = "overview:pulse:v1";

function guestMarketIds(): string[] {
  try {
    const saved =
      window.localStorage.getItem(GUEST_STORAGE_KEY) ??
      window.localStorage.getItem("ss-x51-guest-market-grid-v1");
    return reconcileGlobalMarketIds(saved ? JSON.parse(saved) : null);
  } catch {
    return [...DEFAULT_EIGHT_CARD_IDS];
  }
}

function formatCardPrice(card: MarketOverviewCard | undefined): string | null {
  if (!card || card.value === null || !Number.isFinite(card.value)) return null;
  if (card.canonicalId.startsWith("ECB:")) {
    return `₹${card.value.toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    })}`;
  }
  const prefix = card.currency === "USD" ? "$" : "₹";
  return `${prefix}${card.value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function InlineSparklineSvg({
  id,
  points,
  positive,
}: {
  id: string;
  points: readonly number[] | null;
  positive: boolean | null;
}) {
  const width = 220;
  const height = 56;
  const padX = 4;
  const padY = 6;
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "_");
  if (!points || points.length < 2) {
    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="ve-inline-sparkline"
        aria-hidden="true"
      >
        <line
          x1={padX}
          y1={height / 2}
          x2={width - padX}
          y2={height / 2}
          stroke="#27313F"
          strokeWidth="1.25"
          strokeDasharray="3 4"
        />
      </svg>
    );
  }
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    if (p < min) min = p;
    if (p > max) max = p;
  }
  const span = max - min || 1;
  const coords = points.map((p, i) => {
    const x =
      padX + (i / Math.max(1, points.length - 1)) * (width - padX * 2);
    const y =
      height - padY - ((p - min) / span) * (height - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const lastCoord = coords[coords.length - 1].split(",");
  const areaPath = `M ${coords[0]} L ${coords.slice(1).join(" L ")} L ${(
    width - padX
  ).toFixed(1)},${height} L ${padX},${height} Z`;
  const stroke =
    positive === true
      ? "#42CF91"
      : positive === false
        ? "#EF666A"
        : "#76C0FF";
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="ve-inline-sparkline"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`spark-grad-${safeId}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.24" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#spark-grad-${safeId})`} />
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords.join(" ")}
      />
      <circle
        cx={lastCoord[0]}
        cy={lastCoord[1]}
        r="2.4"
        fill={stroke}
      />
    </svg>
  );
}

export default function MarketOverviewGrid({
  authenticated,
  onOpenAsset,
  onRequireAuth,
  onOpenStrategyScan,
  onLaunchPulseScan,
  onCelebration,
  notify,
}: Props) {
  const cachedOverview = getCachedSWR<OverviewResponse>(OVERVIEW_SWR_KEY)?.data ?? null;
  const cachedPulse = getCachedSWR<{
    items: FeaturedPulseItem[];
    syncHealth: SyncHealthBadge | null;
    regime?: MarketRegimeSnapshot | null;
  }>(PULSE_SWR_KEY)?.data ?? null;
  const [layout, setLayout] = useState<MarketLayoutRecord>(
    cachedOverview?.layout ?? {
      ids: [...DEFAULT_EIGHT_CARD_IDS],
      version: 0,
      updatedAt: null,
      isDefault: true,
    },
  );
  const [cardsById, setCardsById] = useState<Record<string, MarketOverviewCard>>(
    () => {
      const map: Record<string, MarketOverviewCard> = {};
      for (const c of cachedOverview?.cards ?? []) map[c.canonicalId] = c;
      return map;
    },
  );
  const [nowMs, setNowMs] = useState<number>(0);
  const [refreshingOverview, setRefreshingOverview] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [draftIds, setDraftIds] = useState<string[]>([
    ...DEFAULT_EIGHT_CARD_IDS,
  ]);
  const [activeSlot, setActiveSlot] = useState<number>(0);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveBadge, setSaveBadge] = useState("");
  const [showAllMarkets, setShowAllMarkets] = useState(false);
  const [pulseItems, setPulseItems] = useState<FeaturedPulseItem[]>(
    cachedPulse?.items ?? [],
  );
  const [syncHealth, setSyncHealth] = useState<SyncHealthBadge | null>(
    cachedPulse?.syncHealth ?? null,
  );
  const [regime, setRegime] = useState<MarketRegimeSnapshot | null>(
    cachedPulse?.regime ?? null,
  );
  const [pulseLoading, setPulseLoading] = useState(!cachedPulse);
  const [overviewAsOf, setOverviewAsOf] = useState<string | null>(
    cachedOverview?.asOf ?? null,
  );
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [guestMovers, setGuestMovers] = useState<GuestMoverPreview[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const loadPulse = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await api<{
        regime?: MarketRegimeSnapshot | null;
        featured?: {
          items?: FeaturedPulseItem[];
          syncHealth?: SyncHealthBadge | null;
          regime?: MarketRegimeSnapshot | null;
        };
      }>("/api/pulse", undefined, { signal, timeoutMs: OVERVIEW_TIMEOUT_MS });
      if (signal?.aborted) return;
      const items = Array.isArray(res.featured?.items)
        ? res.featured.items.slice(0, 3)
        : [];
      const health = res.featured?.syncHealth ?? null;
      const nextRegime = res.regime ?? res.featured?.regime ?? null;
      setPulseItems(items);
      setSyncHealth(health);
      setRegime(nextRegime);
      setCachedSWR(
        PULSE_SWR_KEY,
        { items, syncHealth: health, regime: nextRegime },
        { staleAfterMs: 120_000, isPrivate: false },
      );
    } catch {
      // Keep cached pulse state on transient failure.
    } finally {
      if (!signal?.aborted) setPulseLoading(false);
    }
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    queueMicrotask(() => {
      if (!ctrl.signal.aborted) void loadPulse(ctrl.signal);
    });
    return () => ctrl.abort();
  }, [loadPulse]);

  useEffect(() => {
    if (authenticated) return;
    const ctrl = new AbortController();
    void api<{
      quotes?: Array<{
        id: string;
        value: number | null;
        pctChange: number | null;
      }>;
    }>("/api/market/sector-quotes", undefined, {
      signal: ctrl.signal,
      timeoutMs: OVERVIEW_TIMEOUT_MS,
    })
      .then((res) => {
        if (ctrl.signal.aborted || !Array.isArray(res.quotes)) return;
        const ranked = res.quotes
          .filter(
            (q): q is { id: string; value: number; pctChange: number } =>
              typeof q.id === "string" &&
              q.id.startsWith("NSE:") &&
              typeof q.value === "number" &&
              Number.isFinite(q.value) &&
              typeof q.pctChange === "number" &&
              Number.isFinite(q.pctChange),
          )
          .sort((a, b) => Math.abs(b.pctChange) - Math.abs(a.pctChange))
          .slice(0, 6)
          .map((q) => ({
            id: q.id,
            symbol: q.id.slice(4),
            value: q.value,
            pctChange: q.pctChange,
          }));
        setGuestMovers(ranked);
      })
      .catch((err) => {
        if ((err as Error)?.name === "AbortError" || ctrl.signal.aborted) return;
        setGuestMovers([]);
      });
    return () => ctrl.abort();
  }, [authenticated]);

  useEffect(() => {
    const syncClock = () => setNowMs(Date.now());
    queueMicrotask(syncClock);
    const timer = window.setInterval(syncClock, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!saveBadge) return;
    const timer = window.setTimeout(() => setSaveBadge(""), 4000);
    return () => window.clearTimeout(timer);
  }, [saveBadge]);

  const loadOverview = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRefreshingOverview(true);
    try {
      const endpoint = authenticated
        ? "/api/market/overview"
        : "/api/market/overview?source=public-cache";
      const res = await api<OverviewResponse>(endpoint, undefined, {
        signal: ctrl.signal,
        timeoutMs: OVERVIEW_TIMEOUT_MS,
      });
      if (ctrl.signal.aborted) return;
      const orderedIds = authenticated
        ? reconcileGlobalMarketIds(res.layout?.ids)
        : guestMarketIds();
      const nextLayout: MarketLayoutRecord = authenticated
        ? { ...res.layout, ids: orderedIds }
        : {
            ids: orderedIds,
            version: 0,
            updatedAt: null,
            isDefault: orderedIds.every(
              (id, i) => id === DEFAULT_EIGHT_CARD_IDS[i],
            ),
          };
      setLayout(nextLayout);
      setDraftIds(orderedIds);
      const nextMap: Record<string, MarketOverviewCard> = {};
      for (const c of res.cards ?? []) {
        nextMap[c.canonicalId] = c;
      }
      setCardsById(nextMap);
      setOverviewAsOf(res.asOf ?? null);
      setOverviewError(null);
      setCachedSWR(
        OVERVIEW_SWR_KEY,
        { asOf: res.asOf, layout: nextLayout, cards: res.cards ?? [] },
        { staleAfterMs: 120_000, isPrivate: authenticated },
      );
    } catch (err) {
      if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
      setOverviewError("Could not refresh D1 EOD market snapshots. Showing cached view.");
      if (!authenticated) {
        const ids = guestMarketIds();
        setLayout({
          ids,
          version: 0,
          updatedAt: null,
          isDefault: ids.every((id, i) => id === DEFAULT_EIGHT_CARD_IDS[i]),
        });
        setDraftIds(ids);
      }
    } finally {
      if (!ctrl.signal.aborted) setRefreshingOverview(false);
    }
  }, [authenticated]);

  useEffect(() => {
    let alive = true;
    queueMicrotask(() => {
      if (alive) void loadOverview();
    });
    return () => {
      alive = false;
      abortRef.current?.abort();
    };
  }, [loadOverview]);

  const nseSession = nowMs > 0 ? getIndianExchangeSession("NSE", nowMs) : null;
  const sessionText =
    nseSession?.state === "OPEN"
      ? "NSE Open · IST"
      : nseSession?.state === "PRE_OPEN"
        ? "Pre-Open · IST"
        : nseSession?.state === "HOLIDAY"
          ? "Closed (Holiday) · IST"
          : /weekend/i.test(
                `${nseSession?.label ?? ""} ${nseSession?.reason ?? ""}`,
              )
            ? "Closed (Weekend) · IST"
            : "Closed · IST";
  const isLiveSession = nseSession?.state === "OPEN";
  const eodDateLabel = useMemo(() => {
    const tradeDate = syncHealth?.tradeDate ?? regime?.tradeDate ?? null;
    if (tradeDate) return `EOD ${tradeDate}`;
    if (overviewAsOf) {
      const parsed = Date.parse(overviewAsOf);
      if (Number.isFinite(parsed)) {
        return `As of ${new Intl.DateTimeFormat("en-IN", {
          timeZone: "Asia/Kolkata",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(parsed))} IST`;
      }
    }
    return "EOD timestamp unavailable";
  }, [syncHealth?.tradeDate, regime?.tradeDate, overviewAsOf]);

  const orderedCards = useMemo(
    () =>
      layout.ids.map((id) => ({
        id,
        meta: DASHBOARD_MARKET_CARDS[id] ?? {
          canonicalId: id,
          tvSymbol: id,
          title: registryInstrument(id)?.label ?? id,
          venue: id.split(":")[0] ?? "MARKET",
        },
        card: cardsById[id],
      })),
    [layout.ids, cardsById],
  );

  function openCustomize() {
    setDraftIds([...layout.ids]);
    setActiveSlot(0);
    setEditOpen(true);
  }

  function swapSlots(from: number, to: number) {
    const maxIdx = DEFAULT_EIGHT_CARD_IDS.length - 1;
    if (from === to || from < 0 || to < 0 || from > maxIdx || to > maxIdx)
      return;
    setDraftIds((prev) => {
      const next = [...prev];
      const temp = next[from];
      next[from] = next[to];
      next[to] = temp;
      return next;
    });
    setActiveSlot(to);
  }

  async function saveLayout(idsToSave: string[], isReset = false) {
    if (saving) return;
    const cleanIds = reconcileGlobalMarketIds(idsToSave);
    if (!authenticated) {
      try {
        window.localStorage.removeItem("ss-x51-guest-market-grid-v1");
        if (isReset) {
          window.localStorage.removeItem(GUEST_STORAGE_KEY);
        } else {
          window.localStorage.setItem(
            GUEST_STORAGE_KEY,
            JSON.stringify(cleanIds),
          );
        }
      } catch {
        /* Storage optional */
      }
      setLayout({
        ids: cleanIds,
        version: 0,
        updatedAt: null,
        isDefault: cleanIds.every((id, i) => id === DEFAULT_EIGHT_CARD_IDS[i]),
      });
      setDraftIds(cleanIds);
      setEditOpen(false);
      setSaveBadge(isReset ? "Reset locally" : "Order saved");
      notify("Saved locally in this browser. Sign in to sync across devices.");
      return;
    }
    setSaving(true);
    try {
      const res = await api<{ ok: boolean; layout: MarketLayoutRecord }>(
        "/api/market/overview",
        {
          action: isReset ? "reset" : "save",
          ids: cleanIds,
          expectedVersion: layout.version,
          layoutOnly: true,
        },
      );
      const orderedIds = reconcileGlobalMarketIds(res.layout.ids);
      setLayout({ ...res.layout, ids: orderedIds });
      setDraftIds(orderedIds);
      setSaveBadge(isReset ? "Reset to defaults" : "Order saved");
      setEditOpen(false);
      onCelebration?.(
        isReset ? "Grid reset" : "Market order saved",
        `market-layout-${res.layout.version}-${Date.now()}`,
      );
      notify(
        isReset
          ? "Market tiles reset to defaults."
          : "Market tile order saved.",
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not save market grid.";
      notify(msg, true);
      if (/updated elsewhere|409|conflict/i.test(msg)) {
        await loadOverview();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="x53-dashboard-hero"
      aria-labelledby="x53-dashboard-title"
    >
      <div className="x53-dashboard-head">
        <div className="ss-market-overview-lead">
          <h1
            id="x53-dashboard-title"
            className="x53-dashboard-title ss-v31-page-title"
          >
            Strategic Dashboard
          </h1>
          <a className="ss-market-atlas" href="#x53-globe-heading">
            <Image
              src="/data/strategic-atlas.webp"
              width={420}
              height={252}
              alt=""
              unoptimized
            />
            <span>
              Strategic Globe <ArrowUpRight size={14} aria-hidden="true" />
            </span>
          </a>
        </div>
        <div className="x53-dashboard-bar">
          <div className="x53-dashboard-meta" aria-live="polite">
            {saveBadge ? (
              <span className="x54-ephemeral-pill ss-v31-teal-pill">
                {saveBadge}
              </span>
            ) : overviewError ? (
              <span className="x1-caption" role="status">
                {overviewError}
              </span>
            ) : (
              <span
                className="x1-caption ve-tabular"
                title="D1 EOD cache snapshots · Session clock shown separately"
              >
                D1 EOD · {eodDateLabel}
              </span>
            )}
          </div>
          <div className="x1-actions x53-dashboard-actions">
            <button
              type="button"
              className="x1-secondary x53-toolbar-btn ss-x3-refresh-btn"
              onClick={() => {
                setNowMs(Date.now());
                void loadOverview();
                void loadPulse();
              }}
              disabled={refreshingOverview}
              aria-label="Refresh market overview snapshots"
            >
              <RefreshCw
                size={14}
                aria-hidden="true"
                className="ss-x3-spin-icon"
              />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              className="x1-secondary x53-toolbar-btn ss-v31-teal-btn"
              onClick={openCustomize}
              aria-label="Reorder 8 market tiles"
            >
              <SlidersHorizontal size={14} aria-hidden="true" />
              <span>Reorder</span>
            </button>
          </div>
        </div>
      </div>

      {/* Zone 1: Instant Native D1 Market Strip (zero blocking third-party iframes) */}
      <div
        className="ve-market-pulse-bar ve-native-ticker-bar"
        role="region"
        aria-label="Today's Market Pulse"
      >
        {nowMs === 0 ? (
          <span
            className="ve-skel"
            style={{
              display: "inline-block",
              width: 120,
              height: 26,
              borderRadius: 999,
              flexShrink: 0,
            }}
            aria-label="Checking market session"
          />
        ) : (
          <span
            className={"ve-session-pill" + (isLiveSession ? "" : " is-closed")}
            title={
              nseSession?.holidayName
                ? `${nseSession.holidayName} (NSE/BSE Holiday)`
                : nseSession?.reason
            }
          >
            <span aria-hidden="true">{isLiveSession ? "●" : "○"}</span>{" "}
            <span>{sessionText}</span>
          </span>
        )}
        <div className="ve-ticker-mask-wrap">
          <div
            className="ve-native-ticker-strip"
            role="list"
            aria-label="Overview market strip"
          >
            {orderedCards.map(({ id, meta, card }) => {
              const priceLabel = formatCardPrice(card);
              const delta =
                card?.percentChange !== null && card?.percentChange !== undefined
                  ? card.percentChange
                  : card?.sparklineReturnPct ?? null;
              return (
                <button
                  key={`ticker-${id}`}
                  type="button"
                  role="listitem"
                  className="ve-native-ticker-chip"
                  onClick={() => onOpenAsset(id)}
                  title={`Open ${meta.title} interactive chart`}
                >
                  <span className="ve-native-ticker-name">{meta.title}</span>
                  {priceLabel ? (
                    <span className="ve-tabular ve-native-ticker-val">
                      {priceLabel}
                    </span>
                  ) : null}
                  {delta !== null && Number.isFinite(delta) ? (
                    <span
                      className={
                        "ve-tabular ve-native-ticker-chg " +
                        (delta >= 0 ? "is-pos" : "is-neg")
                      }
                    >
                      {delta >= 0 ? "+" : ""}
                      {delta.toFixed(2)}%
                    </span>
                  ) : (
                    <span className="ve-native-ticker-sub">Chart ↗</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <span className="ve-tv-attr-pill" aria-label="Cached D1 EOD snapshots">
          D1 EOD
        </span>
      </div>

      {/* Guest Welcome Banner: Clear 1-line value prop + read-only Nifty 50 setup preview */}
      {!authenticated && (
        <section
          className="ve-guest-welcome-bar"
          aria-label="Strategic Souls overview"
        >
          <div className="ve-guest-welcome-top">
            <div className="ve-guest-welcome-copy">
              <span className="ve-hero-pulse-kicker">
                Nifty 50 Technical Scanner &amp; Market Intelligence
              </span>
              <p className="ve-guest-value-prop">
                Screen all 50 NSE Nifty 50 stocks with deterministic rules,
                0–100 educational Rule Alignment scores, and global market
                reference cues — zero fabricated prices.
              </p>
            </div>
            <div className="ve-guest-welcome-actions">
              {onOpenStrategyScan && (
                <button
                  type="button"
                  className="x1-secondary ve-primary-emerald"
                  onClick={onOpenStrategyScan}
                >
                  <span>Preview Soul Scan</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              )}
              {onRequireAuth && (
                <button
                  type="button"
                  className="x1-primary"
                  onClick={onRequireAuth}
                >
                  <span>Sign In / Sign Up</span>
                </button>
              )}
            </div>
          </div>
          {guestMovers.length > 0 && (
            <div
              className="ve-guest-movers-strip"
              aria-label="Top Nifty 50 daily movers preview"
            >
              <span className="x1-caption" style={{ whiteSpace: "nowrap" }}>
                Nifty 50 EOD Preview:
              </span>
              <div className="ve-guest-movers-pills">
                {guestMovers.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className="ve-guest-mover-chip"
                    onClick={() => onOpenAsset(m.id)}
                    title={`Inspect ${m.symbol} interactive chart`}
                  >
                    <strong>{m.symbol}</strong>
                    <span className="ve-tabular">
                      ₹
                      {m.value.toLocaleString("en-IN", {
                        maximumFractionDigits: 2,
                      })}
                    </span>
                    <span
                      className={
                        "ve-tabular " + (m.pctChange >= 0 ? "is-pos" : "is-neg")
                      }
                    >
                      {m.pctChange >= 0 ? "+" : ""}
                      {m.pctChange.toFixed(2)}%
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Zone 2: Hero Command Strip (Today's Nifty 50 Pulse + Verified EOD Badge + Launch Soul Scan CTA) */}
      <div
        className="ve-hero-command-strip"
        role="region"
        aria-label="Today's Nifty 50 Pulse"
      >
        <div className="ve-hero-pulse-group">
          <div className="ve-hero-pulse-header">
            <span className="ve-hero-pulse-kicker">
              Today&apos;s Nifty 50 Pulse
            </span>
            {syncHealth && (
              <span
                className={
                  "ve-sync-verified-pill ve-tabular " +
                  (syncHealth.status === "VERIFIED"
                    ? "is-verified"
                    : "is-partial")
                }
                title={
                  syncHealth.tradeDate
                    ? `Post-EOD completeness check for ${syncHealth.tradeDate}`
                    : "Post-EOD completeness check"
                }
              >
                <CheckCircle2 size={12} aria-hidden="true" />
                <span>{syncHealth.badgeLabel}</span>
              </span>
            )}
            {regime && (
              <span
                className={
                  "p5-regime-badge ve-tabular " +
                  (regime.regimeState
                    ? `is-${regime.regimeState.toLowerCase()}`
                    : "is-muted")
                }
                title={regime.summaryText}
                data-regime={regime.regimeState ?? "INSUFFICIENT"}
              >
                {regime.badgeLabel}
              </span>
            )}
          </div>
          <div className="ve-hero-pulse-pills">
            {pulseLoading ? (
              <>
                <span className="ve-skel ve-hero-pill-skel" />
                <span className="ve-skel ve-hero-pill-skel" />
                <span className="ve-skel ve-hero-pill-skel" />
              </>
            ) : pulseItems.length > 0 ? (
              pulseItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="ve-hero-kpi-pill"
                  onClick={() =>
                    onLaunchPulseScan
                      ? onLaunchPulseScan(item.formula)
                      : onOpenStrategyScan?.()
                  }
                  title={`Open ${item.label} in Soul Scan (${item.matched} of ${item.eligible} evaluated Nifty 50 stocks)`}
                >
                  <span className="ve-hero-kpi-label">{item.label}</span>
                  <strong className="ve-hero-kpi-val ve-tabular">
                    {item.matched}/{item.eligible || 50}
                  </strong>
                </button>
              ))
            ) : (
              <button
                type="button"
                className="ve-hero-kpi-pill"
                onClick={() => onOpenStrategyScan?.()}
              >
                <span className="ve-hero-kpi-label">Nifty 50 Daily Setups</span>
                <strong className="ve-hero-kpi-val">Ready</strong>
              </button>
            )}
          </div>
        </div>
        {onOpenStrategyScan && (
          <button
            type="button"
            className="x1-secondary ve-primary-emerald ve-hero-launch-cta"
            onClick={onOpenStrategyScan}
          >
            <span>Launch Soul Scan →</span>
          </button>
        )}
      </div>

      {/* Zone 3: Instant Inline SVG Sparkline Market Cards Grid (zero blocking iframes; TradingView mounts ONLY on Chart tap) */}
      <div
        className={
          "x51-market-grid ss-v3-market-grid-8 ve-tv-card-grid" +
          (showAllMarkets ? "" : " x11-markets-collapsed")
        }
        id="x11-market-cards"
        aria-label="Market overview tiles"
      >
        {orderedCards.map(({ id, meta, card }, idx) => {
          const priceLabel = formatCardPrice(card);
          const dailyDelta =
            card?.percentChange !== null && card?.percentChange !== undefined
              ? card.percentChange
              : null;
          const sparkDelta =
            dailyDelta !== null
              ? dailyDelta
              : card?.sparklineReturnPct !== null &&
                  card?.sparklineReturnPct !== undefined
                ? card.sparklineReturnPct
                : null;
          const isPositive =
            sparkDelta !== null ? sparkDelta >= 0 : null;
          const periodLabel =
            card?.sparklinePeriodLabel ??
            (card?.sourceObservedAtUTC
              ? card.sourceObservedAtUTC.slice(0, 10)
              : "D1 EOD");
          return (
            <article
              key={id}
              className="x51-mcard ss-v3-mcard ss-v31-mcard ss-x3-tilt-card ve-tv-mcard ve-svg-mcard"
              style={{ "--stagger-i": Math.min(idx, 7) } as React.CSSProperties}
            >
              <button
                type="button"
                className="ve-tv-mcard-overlay"
                aria-label={`Open ${meta.title} interactive chart`}
                onClick={() => onOpenAsset(id)}
              />
              <div className="ve-tv-mcard-head ve-svg-mcard-head">
                <div className="ve-tv-mcard-id ve-svg-mcard-heading-group">
                  <strong className="ve-svg-mcard-title">{meta.title}</strong>
                  <span className="x51-mcard-venue ve-svg-mcard-venue-sub">
                    {meta.venue} ·{" "}
                    <span className="ve-svg-mcard-period ve-tabular">
                      {periodLabel}
                    </span>
                  </span>
                </div>
                <span className="ve-tv-mcard-open" aria-hidden="true">
                  <span>Chart</span>
                  <ArrowUpRight size={13} aria-hidden="true" />
                </span>
              </div>
              <div className="ve-svg-mcard-body">
                <div className="ve-svg-mcard-price-row">
                  {priceLabel ? (
                    <span className="ve-svg-mcard-price ve-tabular">
                      {priceLabel}
                    </span>
                  ) : (
                    <span className="ve-svg-mcard-price is-sub ve-tabular">
                      {sparkDelta !== null
                        ? `${sparkDelta >= 0 ? "+" : ""}${sparkDelta.toFixed(2)}%`
                        : "EOD Chart"}
                    </span>
                  )}
                  {priceLabel && sparkDelta !== null ? (
                    <span
                      className={
                        "ve-svg-mcard-delta ve-tabular " +
                        (sparkDelta >= 0 ? "is-pos" : "is-neg")
                      }
                    >
                      {sparkDelta >= 0 ? "+" : ""}
                      {sparkDelta.toFixed(2)}%
                    </span>
                  ) : !priceLabel ? (
                    <span className="ve-svg-mcard-caption">
                      {card?.sparkline
                        ? card.sparklinePeriodLabel?.includes("Proxy")
                          ? "Nifty 50 EW proxy"
                          : "D1 EOD"
                        : "Tap Chart ↗"}
                    </span>
                  ) : null}
                </div>
                <InlineSparklineSvg
                  id={id}
                  points={card?.sparkline ?? null}
                  positive={isPositive}
                />
              </div>
            </article>
          );
        })}
      </div>

      <button
        type="button"
        className="x1-secondary x11-market-expand"
        aria-expanded={showAllMarkets}
        aria-controls="x11-market-cards"
        onClick={() => setShowAllMarkets((show) => !show)}
      >
        {showAllMarkets ? "Show fewer markets" : "Show all 8 markets"}
      </button>

      {editOpen && (
        <Modal title="Reorder Market Tiles" onClose={() => setEditOpen(false)}>
          <p className="x1-caption" style={{ marginTop: 0 }}>
            Drag tiles or use the arrows to arrange your 8 Global market tiles.
            {!authenticated && (
              <>
                {" "}
                <button
                  type="button"
                  className="x1-text-button"
                  onClick={() => {
                    setEditOpen(false);
                    onRequireAuth?.();
                  }}
                >
                  Sign in to sync across devices
                </button>
                .
              </>
            )}
          </p>
          <div
            className="x51-slot-grid ss-v3-slot-grid-8"
            role="list"
            aria-label="8 reorderable market tiles"
          >
            {draftIds.map((id, idx) => {
              const meta = DASHBOARD_MARKET_CARDS[id];
              const info = registryInstrument(id);
              const label = meta?.title ?? info?.label ?? id;
              const venue = meta?.venue ?? info?.market ?? "GLOBAL";
              return (
                <div
                  key={`${id}-${idx}`}
                  role="listitem"
                  draggable
                  onDragStart={() => setDragIndex(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null) swapSlots(dragIndex, idx);
                    setDragIndex(null);
                  }}
                  className={
                    "x51-slot-item" +
                    (activeSlot === idx
                      ? " is-selected ss-v31-teal-selected"
                      : "")
                  }
                  onClick={() => setActiveSlot(idx)}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 4,
                    }}
                  >
                    <span className="x1-caption ve-tabular">#{idx + 1}</span>
                    <GripVertical size={13} aria-hidden="true" />
                  </div>
                  <strong
                    style={{
                      fontSize: "0.82rem",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {label}
                  </strong>
                  <span
                    className="x1-caption"
                    style={{
                      fontSize: "0.72rem",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {venue}
                  </span>
                  <div className="x51-slot-controls">
                    <button
                      type="button"
                      aria-label={`Move ${label} left`}
                      disabled={idx === 0}
                      style={{
                        opacity: idx === 0 ? 0.35 : 1,
                        cursor: idx === 0 ? "not-allowed" : "pointer",
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        swapSlots(idx, idx - 1);
                      }}
                    >
                      <ArrowLeft size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${label} right`}
                      disabled={idx === DEFAULT_EIGHT_CARD_IDS.length - 1}
                      style={{
                        opacity:
                          idx === DEFAULT_EIGHT_CARD_IDS.length - 1 ? 0.35 : 1,
                        cursor:
                          idx === DEFAULT_EIGHT_CARD_IDS.length - 1
                            ? "not-allowed"
                            : "pointer",
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        swapSlots(idx, idx + 1);
                      }}
                    >
                      <ArrowRight size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div
            className="x1-actions"
            style={{ justifyContent: "space-between", flexWrap: "wrap" }}
          >
            <button
              type="button"
              className="x1-secondary"
              disabled={saving}
              onClick={() => void saveLayout([...DEFAULT_EIGHT_CARD_IDS], true)}
            >
              <RotateCcw size={14} />
              <span>Reset Order</span>
            </button>
            <div className="x1-actions">
              <button
                type="button"
                className="x1-secondary"
                onClick={() => setEditOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="x1-primary x1-motion-button"
                disabled={saving}
                onClick={() => void saveLayout(draftIds, false)}
              >
                {saving ? "Saving…" : "Save Order"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
