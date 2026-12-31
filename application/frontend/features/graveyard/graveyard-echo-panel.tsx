"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  ExternalLink,
  History,
  Layers,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { NIFTY_50_UNIVERSE } from "../../../src/lib/nifty50-universe";
import { downloadAutopsyCardPng } from "./autopsy-card-canvas";
import BuryYourPastModal from "./bury-your-past-modal";
import "./graveyard.css";

type EchoResponse = {
  ok: true;
  scan_id: string;
  symbol: string;
  name: string;
  sector: string;
  scan_date: string;
  entry_price: number;
  verdict_badge: "UNCHARTED" | "PROVEN_EDGE" | "REPEAT_TRAP" | "MIXED_SIGNAL";
  depth_tier: "SHALLOW" | "PATTERN_LOCK" | "FULL_FORENSICS";
  buried_count: number;
  summary_line: string;
  includes_backfill: boolean;
  same_stock_delta: Array<{
    scan_id: string;
    scan_date: string;
    scan_mode: "NORMAL" | "ADVANCED" | "BACKFILL";
    entry_price: number;
    ret_7d: number | null;
    ret_30d: number | null;
    alpha_30d: number | null;
    mae_30d: number | null;
    dna_changes: Array<{ factor: string; then: string; now: string }>;
  }>;
  ghost_twins: Array<{
    scan_id: string;
    symbol: string;
    sector: string;
    scan_date: string;
    scan_mode: "NORMAL" | "ADVANCED" | "BACKFILL";
    similarity_score: number;
    matched_factors: string[];
    entry_price: number;
    ret_7d: number | null;
    ret_30d: number | null;
    alpha_30d: number | null;
    mfe_30d: number | null;
    mae_30d: number | null;
    setup_tag: string | null;
    is_committed: boolean;
  }>;
  ghost_summary: {
    match_count: number;
    live_match_count: number;
    backfill_match_count: number;
    win_rate_30d: number | null;
    alpha_win_rate_30d: number | null;
    avg_ret_7d: number | null;
    avg_ret_30d: number | null;
    avg_alpha_30d: number | null;
    median_max_pain_30d: number | null;
    median_peak_upside_30d: number | null;
  };
  bias_flags: Array<{
    code: string;
    title: string;
    severity: "INFO" | "CAUTION" | "ALERT";
    receipt: string;
    sample_size: number;
  }>;
  dna_fingerprint: {
    dna_regime: string;
    dna_trend: string;
    dna_momentum: string;
    dna_volume: string;
    dna_cap_tier: string;
    dna_sector: string;
  };
  metrics: {
    rsi14: number | null;
    pct_from_50dma: number | null;
    pct_from_200dma: number | null;
    ret_5d: number | null;
    ret_20d: number | null;
    vol_ratio_20d: number | null;
    data_quality: "FULL" | "PARTIAL";
    bars_used: number;
  };
  disclaimer: string;
};

type ReceiptPayload = {
  scan_id: string;
  symbol: string;
  name: string;
  sector: string;
  scan_mode: string;
  scan_date: string;
  entry_price: number;
  lifecycle_status: string;
  dna_fingerprint: Record<string, string>;
  thesis: {
    is_committed: boolean;
    setup_tag: string | null;
    thesis_note: string | null;
    invalidation_price: number | null;
    invalidation_rule: string | null;
    thesis_status: string;
  };
  outcomes: {
    h7: { ret: number | null; alpha: number | null; mfe: number | null; mae: number | null };
    h30: { ret: number | null; alpha: number | null; mfe: number | null; mae: number | null };
    h90: { ret: number | null; alpha: number | null; mfe: number | null; mae: number | null };
  };
  summary_line: string;
  disclaimer: string;
};

function fmtSigned(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function verdictMeta(badge: EchoResponse["verdict_badge"]) {
  if (badge === "PROVEN_EDGE") {
    return {
      label: "HISTORICAL POSITIVE DRIFT",
      cls: "ge-badge-edge",
      tone: "edge" as const,
    };
  }
  if (badge === "REPEAT_TRAP") {
    return { label: "REPEAT TRAP", cls: "ge-badge-trap", tone: "trap" as const };
  }
  if (badge === "MIXED_SIGNAL") {
    return { label: "MIXED SIGNAL", cls: "ge-badge-mixed", tone: "mixed" as const };
  }
  return { label: "UNCHARTED", cls: "ge-badge-uncharted", tone: "uncharted" as const };
}

export default function GraveyardEchoPanel({
  authenticated,
  defaultSymbol,
  onRequireAuth,
}: {
  authenticated: boolean;
  defaultSymbol?: string;
  onRequireAuth?: () => void;
}) {
  const cleanDefault =
    defaultSymbol?.replace(/^NSE:/i, "").trim().toUpperCase() || "RELIANCE";
  const normalizedDefault = NIFTY_50_UNIVERSE.some((u) => u.symbol === cleanDefault)
    ? cleanDefault
    : "RELIANCE";
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const symbol = selectedSymbol ?? normalizedDefault;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [echo, setEcho] = useState<EchoResponse | null>(null);
  const [backfillOpen, setBackfillOpen] = useState(false);

  // Commit Thesis bottom sheet state
  const [commitOpen, setCommitOpen] = useState(false);
  const [setupTag, setSetupTag] = useState("Breakout");
  const [thesisNote, setThesisNote] = useState("");
  const [invRule, setInvRule] = useState<"PRICE_BREACH" | "BELOW_50DMA" | "MANUAL">("BELOW_50DMA");
  const [invPrice, setInvPrice] = useState("");
  const [commitBusy, setCommitBusy] = useState(false);
  const [commitStatus, setCommitStatus] = useState("");
  const [committedScanId, setCommittedScanId] = useState<string | null>(null);

  // Ghost Twin Autopsy Drawer
  const [drawerReceipt, setDrawerReceipt] = useState<ReceiptPayload | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const drawerReqIdRef = useRef(0);
  const commitCloseRef = useRef<HTMLButtonElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const drawerOpen = drawerLoading || Boolean(drawerReceipt);

  const closeDrawer = useCallback(() => {
    drawerReqIdRef.current += 1;
    setDrawerLoading(false);
    setDrawerReceipt(null);
  }, []);

  useEffect(() => {
    const anyOpen = commitOpen || drawerOpen;
    if (anyOpen && !prevFocusRef.current && typeof document !== "undefined") {
      prevFocusRef.current = document.activeElement as HTMLElement | null;
    }
    if (commitOpen) {
      commitCloseRef.current?.focus();
    } else if (drawerOpen) {
      drawerCloseRef.current?.focus();
    } else if (prevFocusRef.current) {
      prevFocusRef.current.focus?.();
      prevFocusRef.current = null;
    }
  }, [commitOpen, drawerOpen]);

  useEffect(() => {
    if (!commitOpen && !drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (commitOpen) setCommitOpen(false);
        else if (drawerOpen) closeDrawer();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [commitOpen, drawerOpen, closeDrawer]);

  const runEcho = useCallback(
    async (targetSymbol?: string) => {
      if (!authenticated) {
        onRequireAuth?.();
        return;
      }
      const sym = (targetSymbol ?? symbol).trim().toUpperCase();
      if (!sym) return;
      setLoading(true);
      setError("");
      setCommitStatus("");
      try {
        const res = await fetch("/api/scan/advanced", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ symbol: sym }),
        });
        const data = (await res.json().catch(() => null)) as
          | (EchoResponse & { error?: string })
          | null;
        if (!res.ok || !data?.ok) {
          setError(data?.error || "Unable to run Graveyard Echo.");
          return;
        }
        setEcho(data);
        setCommittedScanId(null);
      } catch {
        setError("Network error while evaluating Graveyard Echo.");
      } finally {
        setLoading(false);
      }
    },
    [authenticated, onRequireAuth, symbol],
  );

  const openTwinReceipt = async (scanId: string) => {
    const reqId = ++drawerReqIdRef.current;
    setDrawerLoading(true);
    try {
      const res = await fetch(`/api/graveyard/scans/${encodeURIComponent(scanId)}/receipt`, {
        credentials: "same-origin",
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        receipt?: ReceiptPayload;
      } | null;
      if (drawerReqIdRef.current === reqId && res.ok && json?.ok && json.receipt) {
        setDrawerReceipt(json.receipt);
      }
    } finally {
      if (drawerReqIdRef.current === reqId) {
        setDrawerLoading(false);
      }
    }
  };

  const handleCommitSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!echo) return;
    setCommitBusy(true);
    setCommitStatus("");
    try {
      const res = await fetch(
        `/api/graveyard/scans/${encodeURIComponent(echo.scan_id)}/commit`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            setup_tag: setupTag,
            thesis_note: thesisNote.trim() || null,
            invalidation_rule: invRule,
            invalidation_price:
              invRule === "PRICE_BREACH" ? Number(invPrice) : null,
          }),
        },
      );
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        setCommitStatus(data?.error || "Unable to commit thesis.");
        return;
      }
      setCommittedScanId(echo.scan_id);
      setCommitOpen(false);
      setCommitStatus("Thesis committed and tracked in your Graveyard Vault.");
    } catch {
      setCommitStatus("Network error while committing thesis.");
    } finally {
      setCommitBusy(false);
    }
  };

  const exportEchoCard = () => {
    if (!echo) return;
    const vm = verdictMeta(echo.verdict_badge);
    const s = echo.ghost_summary;
    downloadAutopsyCardPng({
      symbol: echo.symbol,
      name: echo.name,
      scan_date: echo.scan_date,
      entry_price: echo.entry_price,
      verdict_label: vm.label,
      verdict_tone: vm.tone,
      dna_pills: [
        { label: "Regime", value: echo.dna_fingerprint.dna_regime },
        { label: "Trend", value: echo.dna_fingerprint.dna_trend },
        { label: "Momentum", value: echo.dna_fingerprint.dna_momentum },
        { label: "Volume", value: echo.dna_fingerprint.dna_volume },
        { label: "Cap Tier", value: echo.dna_fingerprint.dna_cap_tier },
        { label: "Sector", value: echo.dna_fingerprint.dna_sector },
      ],
      stats: [
        {
          label: "30D Positive Drift",
          value: s.win_rate_30d !== null ? `${s.win_rate_30d.toFixed(0)}%` : "—",
          tone:
            s.win_rate_30d !== null
              ? s.win_rate_30d >= 50
                ? "pos"
                : "neg"
              : "neutral",
        },
        {
          label: "Avg 30D Alpha",
          value: fmtSigned(s.avg_alpha_30d),
          tone:
            s.avg_alpha_30d !== null
              ? s.avg_alpha_30d >= 0
                ? "pos"
                : "neg"
              : "neutral",
        },
        {
          label: "Median Max Pain",
          value: fmtSigned(s.median_max_pain_30d),
          tone:
            s.median_max_pain_30d !== null && s.median_max_pain_30d < 0
              ? "neg"
              : "neutral",
        },
        {
          label: "Ghost Twins",
          value: `${s.match_count}`,
          tone: "neutral",
        },
      ],
      summary_line: echo.summary_line,
      disclaimer: echo.disclaimer,
    });
  };

  return (
    <section
      className="ge-shell"
      aria-label="Advanced Scan Graveyard Echo"
    >
      <div className="ge-header-row">
        <div>
          <h3 className="ge-title">Graveyard Echo · Personal Forensic Mirror</h3>
          <p className="ge-subtitle">
            Matches today&apos;s 6-factor technical DNA strictly against your own
            graded historical setups. Zero external advice.
          </p>
        </div>
        <div className="ge-controls-row">
          <Link href="/graveyard" className="ge-btn">
            <History size={14} />
            <span>Open Graveyard Vault</span>
            <ExternalLink size={12} />
          </Link>
          {authenticated && (
            <button
              type="button"
              className="ge-btn"
              onClick={() => setBackfillOpen(true)}
            >
              <Layers size={14} />
              <span>Bury Your Past</span>
            </button>
          )}
        </div>
      </div>

      <hr className="ge-divider" />

      {!authenticated ? (
        <div className="ge-card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
          <div>
            <strong>Sign in to unlock your personal Graveyard Echo</strong>
            <p className="ge-subtitle">
              Graveyard Echo compares EOD Nifty 50 technical DNA exclusively against
              your private scan history and committed theses.
            </p>
          </div>
          <button
            type="button"
            className="ge-btn ge-btn-primary"
            onClick={() => onRequireAuth?.()}
          >
            Sign in
          </button>
        </div>
      ) : (
        <>
          <div className="ge-controls-row">
            <label htmlFor="ge-symbol-select" className="ge-muted" style={{ fontSize: "0.82rem", fontWeight: 600 }}>
              Nifty 50 Symbol
            </label>
            <select
              id="ge-symbol-select"
              className="ge-select"
              value={symbol}
              onChange={(e) => setSelectedSymbol(e.target.value)}
            >
              {NIFTY_50_UNIVERSE.map((u) => (
                <option key={u.id} value={u.symbol}>
                  {u.symbol} · {u.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ge-btn ge-btn-primary"
              disabled={loading}
              onClick={() => void runEcho()}
            >
              <Sparkles size={14} />
              <span>{loading ? "Evaluating Echo…" : "Run Graveyard Echo"}</span>
            </button>
          </div>

          {error && (
            <p role="alert" style={{ margin: 0, color: "#f87171", fontSize: "0.84rem" }}>
              {error}
            </p>
          )}

          {commitStatus && (
            <p role="status" style={{ margin: 0, color: "#34d399", fontSize: "0.84rem" }}>
              {commitStatus}
            </p>
          )}

          {echo && (
            <>
              {/* 6-Factor DNA Pill Strip */}
              <div>
                <div className="ge-header-row" style={{ marginBottom: 8 }}>
                  <span className="ge-kpi-label">
                    6-Factor DNA · {echo.symbol} ({echo.scan_date} · ₹
                    <span className="ge-num">{echo.entry_price.toFixed(2)}</span>)
                  </span>
                  {echo.metrics.data_quality === "PARTIAL" && (
                    <span className="ge-badge ge-badge-subtle">
                      Partial lookback ({echo.metrics.bars_used} bars)
                    </span>
                  )}
                </div>
                <div className="ge-dna-strip">
                  {[
                    ["Regime", echo.dna_fingerprint.dna_regime],
                    ["Trend", echo.dna_fingerprint.dna_trend],
                    ["Momentum", echo.dna_fingerprint.dna_momentum],
                    ["Volume", echo.dna_fingerprint.dna_volume],
                    ["Cap Tier", echo.dna_fingerprint.dna_cap_tier],
                    ["Sector", echo.dna_fingerprint.dna_sector],
                  ].map(([label, val]) => (
                    <span key={label} className="ge-dna-pill">
                      <span className="ge-dna-label">{label}</span>
                      <span className="ge-dna-val">{val}</span>
                    </span>
                  ))}
                </div>
              </div>

              {/* Hero Verdict Card */}
              <div className="ge-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div className="ge-header-row">
                  <div className="ge-controls-row">
                    <span className={`ge-badge ${verdictMeta(echo.verdict_badge).cls}`}>
                      {verdictMeta(echo.verdict_badge).label}
                    </span>
                    <span className="ge-badge ge-badge-subtle">
                      Depth: {echo.depth_tier.replace("_", " ")} ({echo.buried_count} buried)
                    </span>
                    {echo.includes_backfill && (
                      <span className="ge-badge ge-badge-subtle">
                        Includes backfilled past setups
                      </span>
                    )}
                    {committedScanId === echo.scan_id && (
                      <span className="ge-thesis-pill ge-thesis-pill-open">
                        THESIS OPEN
                      </span>
                    )}
                  </div>
                  <div className="ge-controls-row">
                    <button
                      type="button"
                      className="ge-btn ge-btn-emerald"
                      onClick={() => setCommitOpen(true)}
                    >
                      Commit Thesis
                    </button>
                    <button
                      type="button"
                      className="ge-btn"
                      onClick={exportEchoCard}
                    >
                      <Download size={14} />
                      <span>Export Autopsy Card</span>
                    </button>
                  </div>
                </div>

                <p style={{ margin: 0, fontSize: "0.92rem", color: "#e8edf2", lineHeight: 1.5 }}>
                  {echo.summary_line}
                </p>

                <div className="ge-kpi-grid">
                  <div className="ge-kpi-tile">
                    <span className="ge-kpi-label">30D Positive Drift</span>
                    <span className="ge-kpi-value">
                      {echo.ghost_summary.win_rate_30d !== null
                        ? `${echo.ghost_summary.win_rate_30d.toFixed(0)}%`
                        : "—"}
                    </span>
                    <span className="ge-kpi-sub">
                      {echo.ghost_summary.match_count} Ghost Twins
                    </span>
                  </div>
                  <div className="ge-kpi-tile">
                    <span className="ge-kpi-label">Avg 30D Alpha</span>
                    <span
                      className={
                        "ge-kpi-value " +
                        (echo.ghost_summary.avg_alpha_30d !== null
                          ? echo.ghost_summary.avg_alpha_30d >= 0
                            ? "ge-pos"
                            : "ge-neg"
                          : "")
                      }
                    >
                      {fmtSigned(echo.ghost_summary.avg_alpha_30d)}
                    </span>
                    <span className="ge-kpi-sub">vs Nifty 50 composite</span>
                  </div>
                  <div className="ge-kpi-tile">
                    <span className="ge-kpi-label">Median Max Pain</span>
                    <span className="ge-kpi-value ge-neg">
                      {fmtSigned(echo.ghost_summary.median_max_pain_30d)}
                    </span>
                    <span className="ge-kpi-sub">30D drawdown (MAE)</span>
                  </div>
                  <div className="ge-kpi-tile">
                    <span className="ge-kpi-label">Median Peak Upside</span>
                    <span className="ge-kpi-value ge-pos">
                      {fmtSigned(echo.ghost_summary.median_peak_upside_30d)}
                    </span>
                    <span className="ge-kpi-sub">30D excursion (MFE)</span>
                  </div>
                </div>
              </div>

              {/* SHALLOW Inline CTA */}
              {echo.depth_tier === "SHALLOW" && (
                <div
                  className="ge-card"
                  style={{
                    borderColor: "rgba(118, 192, 255, 0.3)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 12,
                  }}
                >
                  <div>
                    <strong>Unlock Pattern Lock on Day 1</strong>
                    <p className="ge-subtitle">
                      Your Graveyard needs 6 graded 30D setups to leave Shallow
                      mode ({echo.buried_count}/6). Backfill past setups from
                      cached EOD history in 30 seconds.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="ge-btn ge-btn-primary"
                    onClick={() => setBackfillOpen(true)}
                  >
                    Bury Your Past
                  </button>
                </div>
              )}

              {/* Same-Stock "Then vs. Now" Delta */}
              {echo.same_stock_delta.length > 0 && (
                <div className="ge-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <h4 className="ge-title" style={{ fontSize: "0.94rem" }}>
                    Same-Stock History · Then vs. Now ({echo.symbol})
                  </h4>
                  <div className="ge-bias-list">
                    {echo.same_stock_delta.map((entry) => (
                      <div key={entry.scan_id} className="ge-bias-row">
                        <div className="ge-bias-head">
                          <span className="ge-num" style={{ fontWeight: 600 }}>
                            {entry.scan_date} · ₹{entry.entry_price.toFixed(2)}
                          </span>
                          <span className="ge-num" style={{ fontSize: "0.82rem" }}>
                            30D:{" "}
                            <strong
                              className={
                                (entry.ret_30d ?? 0) >= 0 ? "ge-pos" : "ge-neg"
                              }
                            >
                              {fmtSigned(entry.ret_30d)}
                            </strong>{" "}
                            · Alpha {fmtSigned(entry.alpha_30d)}
                          </span>
                        </div>
                        <p className="ge-bias-receipt">
                          {entry.dna_changes.length > 0
                            ? entry.dna_changes
                                .map((c) => `${c.factor}: ${c.then} → ${c.now}`)
                                .join(" · ")
                            : "Identical 6-factor technical DNA to your prior scan."}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Top 5 Ghost Twins Table */}
              {echo.ghost_twins.length > 0 && (
                <div className="ge-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div className="ge-header-row">
                    <h4 className="ge-title" style={{ fontSize: "0.94rem" }}>
                      Top Ghost Twins (Click any row for Autopsy)
                    </h4>
                    <span className="ge-muted" style={{ fontSize: "0.78rem" }}>
                      Similarity ≥ 65/100
                    </span>
                  </div>
                  <div className="ge-table-wrap">
                    <table className="ge-table">
                      <thead>
                        <tr>
                          <th>Symbol</th>
                          <th>Date</th>
                          <th>Match</th>
                          <th>30D Return</th>
                          <th>30D Alpha</th>
                          <th>Max Pain</th>
                          <th>Origin</th>
                        </tr>
                      </thead>
                      <tbody>
                        {echo.ghost_twins.map((twin) => (
                          <tr
                            key={twin.scan_id}
                            onClick={() => void openTwinReceipt(twin.scan_id)}
                          >
                            <td>
                              <strong>{twin.symbol}</strong>
                            </td>
                            <td className="ge-num ge-muted">{twin.scan_date}</td>
                            <td className="ge-num">
                              <strong>{twin.similarity_score}/100</strong>
                            </td>
                            <td
                              className={
                                "ge-num " +
                                ((twin.ret_30d ?? 0) >= 0 ? "ge-pos" : "ge-neg")
                              }
                            >
                              {fmtSigned(twin.ret_30d)}
                            </td>
                            <td
                              className={
                                "ge-num " +
                                ((twin.alpha_30d ?? 0) >= 0 ? "ge-pos" : "ge-neg")
                              }
                            >
                              {fmtSigned(twin.alpha_30d)}
                            </td>
                            <td className="ge-num ge-neg">
                              {fmtSigned(twin.mae_30d)}
                            </td>
                            <td>
                              <span className="ge-badge ge-badge-subtle">
                                {twin.scan_mode === "BACKFILL" ? "BACKFILL" : "LIVE"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Personal Bias Mirror (Max 3) */}
              {echo.bias_flags.length > 0 && (
                <div className="ge-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <h4 className="ge-title" style={{ fontSize: "0.94rem", display: "flex", alignItems: "center", gap: 6 }}>
                    <ShieldAlert size={15} />
                    <span>Personal Bias Mirror</span>
                  </h4>
                  <div className="ge-bias-list">
                    {echo.bias_flags.slice(0, 3).map((flag) => (
                      <div key={flag.code} className="ge-bias-row">
                        <div className="ge-bias-head">
                          <span className="ge-bias-title">{flag.title}</span>
                          <span
                            className={
                              "ge-badge " +
                              (flag.severity === "ALERT"
                                ? "ge-badge-trap"
                                : flag.severity === "CAUTION"
                                  ? "ge-badge-mixed"
                                  : "ge-badge-uncharted")
                            }
                          >
                            {flag.severity} · n={flag.sample_size}
                          </span>
                        </div>
                        <p className="ge-bias-receipt">{flag.receipt}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      <p className="ge-disclaimer">
        Historical self-audit analytics based on your past scans (MFE/MAE max-pain
        figures use daily closes when OHLC bars are unavailable). Not investment
        advice or a SEBI-registered advisory service.
      </p>

      {/* Bury Your Past Modal */}
      <BuryYourPastModal
        open={backfillOpen}
        onClose={() => setBackfillOpen(false)}
        onCompleted={() => {
          if (echo) void runEcho(echo.symbol);
        }}
      />

      {/* Commit Thesis 2-Step Modal */}
      {commitOpen && echo && (
        <div
          className="ge-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Commit Research Thesis"
          onClick={(e) => {
            if (e.target === e.currentTarget && !commitBusy) setCommitOpen(false);
          }}
        >
          <div className="ge-modal" style={{ maxWidth: 500 }}>
            <div className="ge-modal-header">
              <div>
                <h3 className="ge-title">Commit Research Thesis · {echo.symbol}</h3>
                <p className="ge-subtitle">
                  Separate disciplined research commitments from casual scans in
                  your Graveyard audit.
                </p>
              </div>
              <button
                ref={commitCloseRef}
                type="button"
                className="ge-btn ge-close-btn"
                aria-label="Close Commit Thesis modal"
                onClick={() => setCommitOpen(false)}
              >
                <X size={16} />
              </button>
            </div>

            <form
              onSubmit={handleCommitSubmit}
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span className="ge-kpi-label">Setup Tag</span>
                <select
                  className="ge-select"
                  value={setupTag}
                  onChange={(e) => setSetupTag(e.target.value)}
                >
                  <option value="Breakout">Breakout</option>
                  <option value="Pullback">Pullback</option>
                  <option value="Momentum">Momentum</option>
                  <option value="Mean Reversion">Mean Reversion</option>
                  <option value="Base Formation">Base Formation</option>
                </select>
              </label>

              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span className="ge-kpi-label">
                  Thesis Note ({thesisNote.length}/180)
                </span>
                <textarea
                  className="ge-textarea"
                  rows={3}
                  maxLength={180}
                  placeholder="Why does this technical structure stand out in your research log?"
                  value={thesisNote}
                  onChange={(e) => setThesisNote(e.target.value)}
                />
              </label>

              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span className="ge-kpi-label">Invalidation Rule</span>
                <select
                  className="ge-select"
                  value={invRule}
                  onChange={(e) =>
                    setInvRule(
                      e.target.value as "PRICE_BREACH" | "BELOW_50DMA" | "MANUAL",
                    )
                  }
                >
                  <option value="BELOW_50DMA">Daily close below 50 DMA</option>
                  <option value="PRICE_BREACH">Daily close at or below custom level</option>
                  <option value="MANUAL">Manual review only</option>
                </select>
              </label>

              {invRule === "PRICE_BREACH" && (
                <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <span className="ge-kpi-label">Invalidation Level (₹)</span>
                  <input
                    className="ge-input"
                    type="number"
                    step="0.05"
                    min="0.05"
                    required
                    placeholder={(echo.entry_price * 0.94).toFixed(2)}
                    value={invPrice}
                    onChange={(e) => setInvPrice(e.target.value)}
                  />
                </label>
              )}

              <div className="ge-header-row" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="ge-btn"
                  onClick={() => setCommitOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="ge-btn ge-btn-primary"
                  disabled={commitBusy}
                >
                  {commitBusy ? "Saving…" : "Commit Thesis"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Ghost Twin Autopsy Detail Drawer */}
      {drawerOpen && (
        <div
          className="ge-drawer-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Ghost Twin Autopsy Detail"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDrawer();
          }}
        >
          <div className="ge-drawer">
            <div className="ge-modal-header">
              <div>
                <h3 className="ge-title">
                  {drawerReceipt
                    ? `${drawerReceipt.symbol} · Autopsy Receipt`
                    : "Loading receipt…"}
                </h3>
              </div>
              <button
                ref={drawerCloseRef}
                type="button"
                className="ge-btn ge-close-btn"
                aria-label="Close Ghost Twin Autopsy Drawer"
                onClick={closeDrawer}
              >
                <X size={16} />
              </button>
            </div>
            {drawerReceipt && (
              <>
                <p className="ge-subtitle">
                  {drawerReceipt.scan_date} · Entry ₹
                  <span className="ge-num">{drawerReceipt.entry_price.toFixed(2)}</span>{" "}
                  · {drawerReceipt.scan_mode}
                </p>
                <p style={{ margin: 0, fontSize: "0.88rem", lineHeight: 1.5 }}>
                  {drawerReceipt.summary_line}
                </p>
                <div className="ge-kpi-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
                  <div className="ge-kpi-tile">
                    <span className="ge-kpi-label">7D Return</span>
                    <span className="ge-kpi-value">
                      {fmtSigned(drawerReceipt.outcomes.h7.ret)}
                    </span>
                  </div>
                  <div className="ge-kpi-tile">
                    <span className="ge-kpi-label">30D Return</span>
                    <span className="ge-kpi-value">
                      {fmtSigned(drawerReceipt.outcomes.h30.ret)}
                    </span>
                  </div>
                  <div className="ge-kpi-tile">
                    <span className="ge-kpi-label">30D Alpha</span>
                    <span className="ge-kpi-value">
                      {fmtSigned(drawerReceipt.outcomes.h30.alpha)}
                    </span>
                  </div>
                  <div className="ge-kpi-tile">
                    <span className="ge-kpi-label">30D Max Pain</span>
                    <span className="ge-kpi-value ge-neg">
                      {fmtSigned(drawerReceipt.outcomes.h30.mae)}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="ge-btn"
                  onClick={() =>
                    downloadAutopsyCardPng({
                      symbol: drawerReceipt.symbol,
                      name: drawerReceipt.name,
                      scan_date: drawerReceipt.scan_date,
                      entry_price: drawerReceipt.entry_price,
                      verdict_label: drawerReceipt.lifecycle_status,
                      verdict_tone:
                        (drawerReceipt.outcomes.h30.alpha ?? 0) >= 0 ? "edge" : "trap",
                      dna_pills: [
                        { label: "Regime", value: drawerReceipt.dna_fingerprint.dna_regime },
                        { label: "Trend", value: drawerReceipt.dna_fingerprint.dna_trend },
                        { label: "Momentum", value: drawerReceipt.dna_fingerprint.dna_momentum },
                        { label: "Volume", value: drawerReceipt.dna_fingerprint.dna_volume },
                        { label: "Cap Tier", value: drawerReceipt.dna_fingerprint.dna_cap_tier },
                        { label: "Sector", value: drawerReceipt.dna_fingerprint.dna_sector },
                      ],
                      stats: [
                        { label: "7D Return", value: fmtSigned(drawerReceipt.outcomes.h7.ret) },
                        { label: "30D Return", value: fmtSigned(drawerReceipt.outcomes.h30.ret) },
                        { label: "30D Alpha", value: fmtSigned(drawerReceipt.outcomes.h30.alpha) },
                        { label: "30D Max Pain", value: fmtSigned(drawerReceipt.outcomes.h30.mae), tone: "neg" },
                      ],
                      summary_line: drawerReceipt.summary_line,
                      disclaimer: drawerReceipt.disclaimer,
                    })
                  }
                >
                  <Download size={14} />
                  <span>Export Autopsy Card (PNG)</span>
                </button>
                <p className="ge-disclaimer">{drawerReceipt.disclaimer}</p>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
