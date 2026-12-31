"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Download,
  Layers,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import { downloadAutopsyCardPng } from "./autopsy-card-canvas";
import BuryYourPastModal from "./bury-your-past-modal";
import "./graveyard.css";

type OverviewScan = {
  id: string;
  symbol: string;
  sector: string;
  scan_mode: "NORMAL" | "ADVANCED" | "BACKFILL";
  scan_date: string;
  entry_price: number;
  dna_regime: string;
  dna_trend: string;
  dna_momentum: string;
  dna_volume: string;
  dna_cap_tier: string;
  dna_sector: string;
  is_committed: boolean;
  setup_tag: string | null;
  thesis_note: string | null;
  invalidation_price: number | null;
  invalidation_rule: string | null;
  thesis_status: string;
  lifecycle_status: string;
  ret_7d: number | null;
  ret_30d: number | null;
  alpha_30d: number | null;
  mfe_30d: number | null;
  mae_30d: number | null;
  ret_90d: number | null;
  split_anomaly_flag: boolean;
};

type ClusterInsight = {
  label: string;
  sample_size: number;
  win_rate_30d: number;
  avg_alpha_30d: number | null;
  avg_mae_30d: number | null;
};

type OverviewPayload = {
  ok: true;
  profile: {
    total_scans: number;
    buried_scans: number;
    live_scans_count: number;
    backfill_scans_count: number;
    depth_tier: "SHALLOW" | "PATTERN_LOCK" | "FULL_FORENSICS";
    next_milestone: number;
    overall_win_rate_30d: number | null;
    avg_alpha_30d: number | null;
    avg_max_pain_30d: number | null;
    committed_vs_casual: {
      committed_count: number;
      committed_avg_alpha: number | null;
      casual_count: number;
      casual_avg_alpha: number | null;
      alpha_delta: number | null;
    };
  };
  strongest_dna: ClusterInsight | null;
  costliest_trap: ClusterInsight | null;
  bias_flags: Array<{
    code: string;
    title: string;
    severity: "INFO" | "CAUTION" | "ALERT";
    receipt: string;
    sample_size: number;
  }>;
  tab_counts: { active: number; buried: number; committed: number };
  scans: OverviewScan[];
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
    invalidated_at: string | null;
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

export default function GraveyardVault({
  initialAuthenticated = false,
}: {
  initialAuthenticated?: boolean;
}) {
  const [tab, setTab] = useState<"active" | "buried" | "committed">("buried");
  const [regime, setRegime] = useState<string>("");
  const [invalidatedOnly, setInvalidatedOnly] = useState(false);
  const [sort, setSort] = useState<"newest" | "best_alpha" | "worst_alpha">("newest");

  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(initialAuthenticated);
  const [unauthenticated, setUnauthenticated] = useState(!initialAuthenticated);
  const [error, setError] = useState("");
  const [backfillOpen, setBackfillOpen] = useState(false);
  const [drawerReceipt, setDrawerReceipt] = useState<ReceiptPayload | null>(null);

  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!initialAuthenticated) return;
    let cancelled = false;
    const qs = new URLSearchParams({ tab, sort });
    if (regime) qs.set("regime", regime);
    if (invalidatedOnly) qs.set("invalidated", "1");
    void fetch(`/api/graveyard/overview?${qs}`, {
      credentials: "same-origin",
    })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) {
          setUnauthenticated(true);
          setData(null);
          setLoading(false);
          return;
        }
        const json = (await res.json().catch(() => null)) as
          | (OverviewPayload & { error?: string })
          | null;
        if (cancelled) return;
        if (!res.ok || !json?.ok) {
          setError(json?.error || "Unable to load Soul Graveyard Vault.");
          setLoading(false);
          return;
        }
        setUnauthenticated(false);
        setError("");
        setData(json);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setError("Network error while loading Soul Graveyard Vault.");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialAuthenticated, invalidatedOnly, regime, sort, tab, reloadNonce]);

  const openReceipt = useCallback(async (scanId: string) => {
    const res = await fetch(
      `/api/graveyard/scans/${encodeURIComponent(scanId)}/receipt`,
      { credentials: "same-origin" },
    );
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      receipt?: ReceiptPayload;
    } | null;
    if (res.ok && json?.ok && json.receipt) {
      setDrawerReceipt(json.receipt);
    }
  }, []);

  const [receiptError, setReceiptError] = useState("");
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (drawerReceipt) {
      if (!prevFocusRef.current && typeof document !== "undefined") {
        prevFocusRef.current = document.activeElement as HTMLElement | null;
      }
      drawerCloseRef.current?.focus();
    } else if (prevFocusRef.current) {
      prevFocusRef.current.focus?.();
      prevFocusRef.current = null;
    }
  }, [drawerReceipt]);

  useEffect(() => {
    if (!drawerReceipt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setDrawerReceipt(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerReceipt]);

  useEffect(() => {
    if (typeof window === "undefined" || unauthenticated) return;
    const scanId = new URLSearchParams(window.location.search).get("scan");
    if (!scanId) return;
    const ctrl = new AbortController();
    void fetch(
      `/api/graveyard/scans/${encodeURIComponent(scanId)}/receipt`,
      { credentials: "same-origin", signal: ctrl.signal },
    )
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          receipt?: ReceiptPayload;
          error?: string;
        } | null;
        if (ctrl.signal.aborted) return;
        if (res.ok && json?.ok && json.receipt) {
          setDrawerReceipt(json.receipt);
          setReceiptError("");
        } else {
          setReceiptError(json?.error || "Could not load the requested autopsy receipt.");
        }
      })
      .catch((err) => {
        if (ctrl.signal.aborted || (err as Error)?.name === "AbortError") return;
        setReceiptError("Could not load the requested autopsy receipt.");
      });
    return () => {
      ctrl.abort();
    };
  }, [unauthenticated]);

  const depthProgressPct = data
    ? Math.min(100, Math.round((data.profile.buried_scans / 20) * 100))
    : 0;

  return (
    <div className="ge-vault-page">
      <div className="ge-vault-inner">
        <div className="ge-header-row">
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <Link href="/?view=strategy" className="ge-btn">
              <ArrowLeft size={14} />
              <span>Soul Scan</span>
            </Link>
            <div>
              <h1 className="ge-title" style={{ fontSize: "1.4rem" }}>
                Soul Graveyard Vault
              </h1>
              <p className="ge-subtitle">
                Private forensic ledger of your historical scans, committed
                theses, and 7D / 30D / 90D EOD autopsies.
              </p>
            </div>
          </div>

          {!unauthenticated && (
            <button
              type="button"
              className="ge-btn ge-btn-primary"
              onClick={() => setBackfillOpen(true)}
            >
              <Layers size={14} />
              <span>Bury Your Past</span>
            </button>
          )}
        </div>

        <hr className="ge-divider" />

        {unauthenticated ? (
          <div className="ge-card" style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "flex-start" }}>
            <h2 className="ge-title">Sign in to access your private Vault</h2>
            <p className="ge-subtitle">
              Your Soul Graveyard tracks only your personal scans, committed
              theses, and behavioral audit metrics.
            </p>
            <Link href="/?view=global" className="ge-btn ge-btn-primary">
              Return to Strategic Souls &amp; Sign In
            </Link>
          </div>
        ) : loading && !data ? (
          <div className="ge-card">
            <p className="ge-muted" style={{ margin: 0 }}>
              Loading Soul Graveyard Vault…
            </p>
          </div>
        ) : error ? (
          <div className="ge-card">
            <p role="alert" style={{ margin: 0, color: "#f87171" }}>
              {error}
            </p>
          </div>
        ) : data ? (
          <>
            {/* Hero Scorecard & Depth Meter */}
            <div className="ge-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="ge-header-row">
                <div>
                  <span className="ge-kpi-label">Graveyard Depth Meter</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: "1.05rem" }}>
                      {data.profile.depth_tier === "FULL_FORENSICS"
                        ? "Full Forensics"
                        : data.profile.depth_tier === "PATTERN_LOCK"
                          ? "Pattern Lock"
                          : "Shallow Grave"}
                    </strong>
                    <span className="ge-badge ge-badge-subtle ge-num">
                      {data.profile.buried_scans} / 20 buried setups
                    </span>
                  </div>
                </div>
                <span className="ge-muted" style={{ fontSize: "0.78rem" }}>
                  0–5 Shallow · 6–19 Pattern Lock · 20+ Full Forensics
                </span>
              </div>
              <div className="ge-depth-bar" aria-label="Graveyard depth progress">
                <div
                  className="ge-depth-fill"
                  style={{ width: `${depthProgressPct}%` }}
                />
              </div>

              <div className="ge-kpi-grid">
                <div className="ge-kpi-tile">
                  <span className="ge-kpi-label">Buried Autopsies</span>
                  <span className="ge-kpi-value">{data.profile.buried_scans}</span>
                  <span className="ge-kpi-sub">
                    {data.profile.total_scans} total logged
                  </span>
                </div>
                <div className="ge-kpi-tile">
                  <span className="ge-kpi-label">30D Positive Drift</span>
                  <span className="ge-kpi-value">
                    {data.profile.overall_win_rate_30d !== null
                      ? `${data.profile.overall_win_rate_30d.toFixed(0)}%`
                      : "—"}
                  </span>
                  <span className="ge-kpi-sub">Positive 30D return</span>
                </div>
                <div className="ge-kpi-tile">
                  <span className="ge-kpi-label">Avg 30D Alpha</span>
                  <span
                    className={
                      "ge-kpi-value " +
                      (data.profile.avg_alpha_30d !== null
                        ? data.profile.avg_alpha_30d >= 0
                          ? "ge-pos"
                          : "ge-neg"
                        : "")
                    }
                  >
                    {fmtSigned(data.profile.avg_alpha_30d)}
                  </span>
                  <span className="ge-kpi-sub">vs Nifty 50 composite</span>
                </div>
                <div className="ge-kpi-tile">
                  <span className="ge-kpi-label">Committed vs Casual</span>
                  <span
                    className={
                      "ge-kpi-value " +
                      (data.profile.committed_vs_casual.alpha_delta !== null
                        ? data.profile.committed_vs_casual.alpha_delta >= 0
                          ? "ge-pos"
                          : "ge-neg"
                        : "")
                    }
                  >
                    {fmtSigned(data.profile.committed_vs_casual.alpha_delta)}
                  </span>
                  <span className="ge-kpi-sub">
                    Avg Max Pain {fmtSigned(data.profile.avg_max_pain_30d)}
                  </span>
                </div>
              </div>
            </div>

            {/* 2-Card Insight Strip */}
            <div className="ge-two-col">
              <div className="ge-card">
                <div className="ge-header-row" style={{ marginBottom: 8 }}>
                  <span className="ge-kpi-label" style={{ display: "flex", alignItems: "center", gap: 6, color: "#34d399" }}>
                    <TrendingUp size={14} />
                    <span>Strongest Historical DNA</span>
                  </span>
                </div>
                {data.strongest_dna ? (
                  <>
                    <strong style={{ fontSize: "0.96rem" }}>
                      {data.strongest_dna.label}
                    </strong>
                    <p className="ge-subtitle ge-num">
                      {data.strongest_dna.win_rate_30d.toFixed(0)}% positive drift ·{" "}
                      <span className="ge-pos">
                        {fmtSigned(data.strongest_dna.avg_alpha_30d)} alpha
                      </span>{" "}
                      across {data.strongest_dna.sample_size} setups
                    </p>
                  </>
                ) : (
                  <p className="ge-subtitle">
                    Appears once at least 2 graded setups share a positive-alpha DNA
                    cluster.
                  </p>
                )}
              </div>

              <div className="ge-card">
                <div className="ge-header-row" style={{ marginBottom: 8 }}>
                  <span className="ge-kpi-label" style={{ display: "flex", alignItems: "center", gap: 6, color: "#f87171" }}>
                    <TrendingDown size={14} />
                    <span>Costliest Repeat Trap</span>
                  </span>
                </div>
                {data.costliest_trap ? (
                  <>
                    <strong style={{ fontSize: "0.96rem" }}>
                      {data.costliest_trap.label}
                    </strong>
                    <p className="ge-subtitle ge-num">
                      {data.costliest_trap.win_rate_30d.toFixed(0)}% positive drift ·{" "}
                      <span className="ge-neg">
                        {fmtSigned(data.costliest_trap.avg_alpha_30d)} alpha
                      </span>{" "}
                      (avg MAE {fmtSigned(data.costliest_trap.avg_mae_30d)}) across{" "}
                      {data.costliest_trap.sample_size} setups
                    </p>
                  </>
                ) : (
                  <p className="ge-subtitle">
                    No repeat negative-alpha DNA cluster detected yet.
                  </p>
                )}
              </div>
            </div>

            {/* Personal Bias Mirror Strip */}
            {data.bias_flags.length > 0 && (
              <div className="ge-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <h2 className="ge-title" style={{ fontSize: "0.96rem", display: "flex", alignItems: "center", gap: 6 }}>
                  <ShieldAlert size={15} />
                  <span>Personal Bias Mirror</span>
                </h2>
                <div className="ge-bias-list">
                  {data.bias_flags.map((flag) => (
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

            {/* Segmented Ledger */}
            <div className="ge-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="ge-header-row">
                <div className="ge-mode-switch" role="tablist" aria-label="Graveyard ledger views">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "active"}
                    className={"ge-mode-btn" + (tab === "active" ? " is-active" : "")}
                    onClick={() => setTab("active")}
                  >
                    Active Watches ({data.tab_counts.active})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "buried"}
                    className={"ge-mode-btn" + (tab === "buried" ? " is-active" : "")}
                    onClick={() => setTab("buried")}
                  >
                    Buried Autopsies ({data.tab_counts.buried})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "committed"}
                    className={"ge-mode-btn" + (tab === "committed" ? " is-active" : "")}
                    onClick={() => setTab("committed")}
                  >
                    Committed Theses ({data.tab_counts.committed})
                  </button>
                </div>

                <div className="ge-controls-row">
                  <select
                    className="ge-select"
                    aria-label="Filter by market regime"
                    value={regime}
                    onChange={(e) => setRegime(e.target.value)}
                  >
                    <option value="">All Regimes</option>
                    <option value="BULL">BULL</option>
                    <option value="CHOP">CHOP</option>
                    <option value="BEAR">BEAR</option>
                  </select>
                  <select
                    className="ge-select"
                    aria-label="Sort ledger"
                    value={sort}
                    onChange={(e) =>
                      setSort(e.target.value as "newest" | "best_alpha" | "worst_alpha")
                    }
                  >
                    <option value="newest">Newest First</option>
                    <option value="best_alpha">Best 30D Alpha</option>
                    <option value="worst_alpha">Worst 30D Alpha</option>
                  </select>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.8rem", color: "#cbd5e1", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={invalidatedOnly}
                      onChange={(e) => setInvalidatedOnly(e.target.checked)}
                    />
                    <span>Invalidated only</span>
                  </label>
                </div>
              </div>

              {receiptError && (
                <p role="alert" style={{ margin: 0, color: "#f87171", fontSize: "0.84rem" }}>
                  {receiptError}
                </p>
              )}
              {data.scans.length === 0 ? (
                <div style={{ padding: "24px 8px", textAlign: "center" }}>
                  <p className="ge-muted" style={{ margin: "0 0 12px" }}>
                    No records match this tab and filter yet.
                  </p>
                  <button
                    type="button"
                    className="ge-btn"
                    onClick={() => setBackfillOpen(true)}
                  >
                    Seed with Bury Your Past
                  </button>
                </div>
              ) : (
                <div className="ge-table-wrap">
                  <table className="ge-table">
                    <thead>
                      <tr>
                        <th>Symbol</th>
                        <th>Date</th>
                        <th>Entry</th>
                        <th>DNA</th>
                        <th>7D</th>
                        <th>30D</th>
                        <th>30D Alpha</th>
                        <th>Max Pain</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.scans.map((row) => (
                        <tr
                          key={row.id}
                          tabIndex={0}
                          role="button"
                          aria-label={`Open autopsy receipt for ${row.symbol} on ${row.scan_date}`}
                          onClick={() => void openReceipt(row.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              void openReceipt(row.id);
                            }
                          }}
                        >
                          <td>
                            <strong>{row.symbol}</strong>
                            {row.setup_tag && (
                              <div className="ge-muted" style={{ fontSize: "0.72rem" }}>
                                {row.setup_tag}
                              </div>
                            )}
                          </td>
                          <td className="ge-num ge-muted">{row.scan_date}</td>
                          <td className="ge-num">₹{row.entry_price.toFixed(2)}</td>
                          <td style={{ fontSize: "0.75rem", color: "#cbd5e1" }}>
                            {row.dna_regime} · {row.dna_trend} · {row.dna_momentum}
                          </td>
                          <td className={"ge-num " + ((row.ret_7d ?? 0) >= 0 ? "ge-pos" : "ge-neg")}>
                            {fmtSigned(row.ret_7d)}
                          </td>
                          <td className={"ge-num " + ((row.ret_30d ?? 0) >= 0 ? "ge-pos" : "ge-neg")}>
                            {fmtSigned(row.ret_30d)}
                          </td>
                          <td className={"ge-num " + ((row.alpha_30d ?? 0) >= 0 ? "ge-pos" : "ge-neg")}>
                            {fmtSigned(row.alpha_30d)}
                          </td>
                          <td className="ge-num ge-neg">{fmtSigned(row.mae_30d)}</td>
                          <td>
                            {row.thesis_status === "INVALIDATED" ? (
                              <span className="ge-thesis-pill ge-thesis-pill-invalidated" style={{ marginLeft: 0 }}>
                                INVALIDATED
                              </span>
                            ) : row.is_committed ? (
                              <span className="ge-thesis-pill ge-thesis-pill-open" style={{ marginLeft: 0 }}>
                                THESIS OPEN
                              </span>
                            ) : (
                              <span className="ge-badge ge-badge-subtle">
                                {row.scan_mode}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <p className="ge-disclaimer">
              {data.disclaimer} · Max Pain (MAE) values reflect daily closes when OHLC bars are unavailable.
            </p>
          </>
        ) : null}
      </div>

      <BuryYourPastModal
        open={backfillOpen}
        onClose={() => setBackfillOpen(false)}
        onCompleted={() => setReloadNonce((n) => n + 1)}
      />

      {drawerReceipt && (
        <div
          className="ge-drawer-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Autopsy Detail Drawer"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerReceipt(null);
          }}
        >
          <div className="ge-drawer">
            <div className="ge-modal-header">
              <div>
                <h3 className="ge-title">{drawerReceipt.symbol} · Autopsy Receipt</h3>
                <p className="ge-subtitle">
                  {drawerReceipt.scan_date} · Entry ₹
                  <span className="ge-num">{drawerReceipt.entry_price.toFixed(2)}</span>
                </p>
              </div>
              <button
                ref={drawerCloseRef}
                type="button"
                className="ge-btn ge-close-btn"
                aria-label="Close Autopsy Detail"
                onClick={() => setDrawerReceipt(null)}
              >
                <X size={16} />
              </button>
            </div>

            <p style={{ margin: 0, fontSize: "0.88rem", lineHeight: 1.5 }}>
              {drawerReceipt.summary_line}
            </p>

            <div className="ge-dna-strip">
              {[
                ["Regime", drawerReceipt.dna_fingerprint.dna_regime],
                ["Trend", drawerReceipt.dna_fingerprint.dna_trend],
                ["Momentum", drawerReceipt.dna_fingerprint.dna_momentum],
                ["Volume", drawerReceipt.dna_fingerprint.dna_volume],
                ["Cap Tier", drawerReceipt.dna_fingerprint.dna_cap_tier],
                ["Sector", drawerReceipt.dna_fingerprint.dna_sector],
              ].map(([k, v]) => (
                <span key={k} className="ge-dna-pill">
                  <span className="ge-dna-label">{k}</span>
                  <span className="ge-dna-val">{v}</span>
                </span>
              ))}
            </div>

            {drawerReceipt.thesis.is_committed && (
              <div className="ge-card" style={{ background: "#09090b" }}>
                <div className="ge-header-row">
                  <span className="ge-kpi-label">Committed Thesis</span>
                  <span
                    className={
                      "ge-thesis-pill " +
                      (drawerReceipt.thesis.thesis_status === "INVALIDATED"
                        ? "ge-thesis-pill-invalidated"
                        : "ge-thesis-pill-open")
                    }
                  >
                    {drawerReceipt.thesis.thesis_status}
                  </span>
                </div>
                {drawerReceipt.thesis.thesis_note && (
                  <p style={{ margin: "8px 0 0", fontSize: "0.84rem" }}>
                    {drawerReceipt.thesis.thesis_note}
                  </p>
                )}
                <p className="ge-subtitle">
                  Rule: {drawerReceipt.thesis.invalidation_rule || "MANUAL"}
                  {drawerReceipt.thesis.invalidation_price
                    ? ` · Level ₹${drawerReceipt.thesis.invalidation_price.toFixed(2)}`
                    : ""}
                </p>
              </div>
            )}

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
                <span className="ge-kpi-label">90D Return</span>
                <span className="ge-kpi-value">
                  {fmtSigned(drawerReceipt.outcomes.h90.ret)}
                </span>
              </div>
            </div>

            <button
              type="button"
              className="ge-btn ge-btn-primary"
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
              <span>Export Autopsy Card (1080×1350 PNG)</span>
            </button>

            <p className="ge-disclaimer">{drawerReceipt.disclaimer}</p>
          </div>
        </div>
      )}
    </div>
  );
}
