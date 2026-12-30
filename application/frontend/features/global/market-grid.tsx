"use client";
import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  GripVertical,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import {
  DEFAULT_EIGHT_CARD_IDS,
  reconcileGlobalMarketIds,
  type MarketLayoutRecord,
} from "../../../backend/services/market-data/nine-card-types";
import { registryInstrument } from "../../../backend/services/market-data/instrument-registry";
import { getIndianExchangeSession } from "../../../backend/services/market-data/exchange-calendar";
import {
  DASHBOARD_MARKET_CARDS,
  EMBED_WIDGET_SCRIPT,
  miniOverviewConfig,
  tickerTapeConfig,
  widgetSource,
} from "../../../backend/integrations/tradingview";
import { TradingViewEmbed } from "../../components/tradingview-embed";
import { api, Modal, type Notice } from "../../components/workspace/shared";

type LayoutResponse = {
  asOf: string;
  layout: MarketLayoutRecord;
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

type GuestMoverPreview = {
  id: string;
  symbol: string;
  value: number;
  pctChange: number;
};

const GUEST_STORAGE_KEY = "ss-v3-guest-market-grid-v2";
const OVERVIEW_TIMEOUT_MS = 10_000;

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

export default function MarketOverviewGrid({
  authenticated,
  onOpenAsset,
  onRequireAuth,
  onOpenStrategyScan,
  onLaunchPulseScan,
  onCelebration,
  notify,
}: Props) {
  const [layout, setLayout] = useState<MarketLayoutRecord>({
    ids: [...DEFAULT_EIGHT_CARD_IDS],
    version: 0,
    updatedAt: null,
    isDefault: true,
  });
  const [nowMs, setNowMs] = useState<number>(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [editOpen, setEditOpen] = useState(false);
  const [draftIds, setDraftIds] = useState<string[]>([
    ...DEFAULT_EIGHT_CARD_IDS,
  ]);
  const [activeSlot, setActiveSlot] = useState<number>(0);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveBadge, setSaveBadge] = useState("");
  const [showAllMarkets, setShowAllMarkets] = useState(false);
  const [pulseItems, setPulseItems] = useState<FeaturedPulseItem[]>([]);
  const [pulseLoading, setPulseLoading] = useState(true);
  const [guestMovers, setGuestMovers] = useState<GuestMoverPreview[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    void api<{ featured?: { items?: FeaturedPulseItem[] } }>(
      "/api/strategy/scan?featured=1",
      undefined,
      { signal: ctrl.signal, timeoutMs: OVERVIEW_TIMEOUT_MS },
    )
      .then((res) => {
        if (!ctrl.signal.aborted && Array.isArray(res.featured?.items)) {
          setPulseItems(res.featured.items.slice(0, 3));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!ctrl.signal.aborted) setPulseLoading(false);
      });
    return () => ctrl.abort();
  }, []);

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
      .catch(() => {});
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

  const loadLayout = useCallback(async () => {
    abortRef.current?.abort();
    if (!authenticated) {
      const ids = guestMarketIds();
      setLayout({
        ids,
        version: 0,
        updatedAt: null,
        isDefault: ids.every((id, i) => id === DEFAULT_EIGHT_CARD_IDS[i]),
      });
      setDraftIds(ids);
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await api<LayoutResponse>(
        "/api/market/overview?layoutOnly=1",
        undefined,
        {
          signal: ctrl.signal,
          timeoutMs: OVERVIEW_TIMEOUT_MS,
        },
      );
      if (ctrl.signal.aborted) return;
      const orderedIds = reconcileGlobalMarketIds(res.layout?.ids);
      setLayout({ ...res.layout, ids: orderedIds });
      setDraftIds(orderedIds);
    } catch {
      // Keep current layout cleanly if layout fetch fails
    }
  }, [authenticated]);

  useEffect(() => {
    let alive = true;
    queueMicrotask(() => {
      if (alive) void loadLayout();
    });
    return () => {
      alive = false;
      abortRef.current?.abort();
    };
  }, [loadLayout]);

  const pulseConfig = useMemo(() => tickerTapeConfig(), []);
  const nseSession = nowMs > 0 ? getIndianExchangeSession("NSE", nowMs) : null;
  const sessionText =
    nseSession?.state === "OPEN"
      ? "Live · IST"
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
        await loadLayout();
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
            ) : nowMs > 0 ? (
              <span
                className="x1-caption"
                title="Official TradingView live display widgets"
              >
                TradingView ·{" "}
                {new Date(nowMs).toLocaleTimeString("en-IN", {
                  timeZone: "Asia/Kolkata",
                  hour: "2-digit",
                  minute: "2-digit",
                })}{" "}
                IST
              </span>
            ) : null}
          </div>
          <div className="x1-actions x53-dashboard-actions">
            <button
              type="button"
              className="x1-secondary x53-toolbar-btn ss-x3-refresh-btn"
              onClick={() => {
                setNowMs(Date.now());
                setReloadKey((k) => k + 1);
              }}
              aria-label="Refresh TradingView market widgets"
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

      {/* Zone 1: Market Pulse Bar & Unclipped Ticker Tape */}
      <div
        className="ve-market-pulse-bar ve-tv-pulse-bar"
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
        <div className="ve-tv-ticker-wrap">
          <div className="ve-tv-ticker-clip">
            <TradingViewEmbed
              scriptUrl={EMBED_WIDGET_SCRIPT.tickerTape}
              config={pulseConfig}
              title="Market Pulse Ticker Tape"
              height={48}
              compact
              nonInteractive
              reloadKey={reloadKey}
              fallbackHref="https://www.tradingview.com/markets/"
              fallbackLabel="TradingView Markets"
            />
          </div>
        </div>
        <span
          className="ve-tv-attr-pill"
          aria-label="Market tape display by TradingView"
        >
          TradingView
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
                0–100 Conviction scores, and live global market cues — zero
                fabricated prices.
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
                      ₹{m.value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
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

      {/* Zone 2: Hero Command Strip (Today's Nifty 50 Pulse + Launch Soul Scan CTA) */}
      <div
        className="ve-hero-command-strip"
        role="region"
        aria-label="Today's Nifty 50 Pulse"
      >
        <div className="ve-hero-pulse-group">
          <span className="ve-hero-pulse-kicker">
            Today&apos;s Nifty 50 Pulse
          </span>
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
                  title={`Open ${item.label} in Soul Scan (${item.matched} of ${item.eligible} Nifty 50 stocks)`}
                >
                  <span className="ve-hero-kpi-label">{item.label}</span>
                  <strong className="ve-hero-kpi-val">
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

      {/* Zone 3: Market Cards Grid (4x2 desktop, 2x4 tablet, 1-col mobile; zero duplicate titles) */}
      <div
        className={
          "x51-market-grid ss-v3-market-grid-8 ve-tv-card-grid" +
          (showAllMarkets ? "" : " x11-markets-collapsed")
        }
        id="x11-market-cards"
        aria-label="Market overview tiles"
      >
        {layout.ids.map((id, idx) => {
          const meta = DASHBOARD_MARKET_CARDS[id] ?? {
            canonicalId: id,
            tvSymbol: id,
            title: registryInstrument(id)?.label ?? id,
            venue: id.split(":")[0] ?? "MARKET",
          };
          return (
            <article
              key={id}
              className="x51-mcard ss-v3-mcard ss-v31-mcard ss-x3-tilt-card ve-tv-mcard"
              style={{ "--stagger-i": Math.min(idx, 7) } as React.CSSProperties}
            >
              <button
                type="button"
                className="ve-tv-mcard-overlay"
                aria-label={`Open ${meta.title} interactive chart`}
                onClick={() => onOpenAsset(id)}
              />
              <div className="ve-tv-mcard-head">
                <div className="ve-tv-mcard-id">
                  <span className="x51-mcard-venue">{meta.venue}</span>
                </div>
                <span className="ve-tv-mcard-open" aria-hidden="true">
                  <span>Chart</span>
                  <ArrowUpRight size={13} aria-hidden="true" />
                </span>
              </div>
              <div className="ve-tv-mcard-body">
                <TradingViewEmbed
                  scriptUrl={EMBED_WIDGET_SCRIPT.miniOverview}
                  config={miniOverviewConfig(meta.tvSymbol)}
                  title={`${meta.title} (${meta.tvSymbol})`}
                  height={166}
                  nonInteractive
                  reloadKey={reloadKey}
                  fallbackHref={widgetSource("chart", meta.tvSymbol)}
                  fallbackLabel="Open chart"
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
                    <span className="x1-caption">#{idx + 1}</span>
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
