"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, X, CheckCircle2, AlertTriangle } from "lucide-react";
import { NIFTY_50_UNIVERSE } from "../../../src/lib/nifty50-universe";
import "./graveyard.css";

type BackfillRowDraft = {
  id: string;
  symbol: string;
  approximate_date: string;
  setup_tag: string;
};

type BackfillResponse = {
  ok: boolean;
  processed: number;
  buried_added: number;
  insufficient_count: number;
  results: Array<
    | {
        symbol: string;
        requested_date: string;
        status: "buried" | "active_watch";
        scan_id: string;
        snapped_date: string;
        entry_price: number;
        ret_30d: number | null;
        alpha_30d: number | null;
        mae_30d: number | null;
      }
    | {
        symbol: string;
        requested_date: string;
        status: "insufficient_cached_history";
        reason: string;
      }
  >;
  profile: {
    total_scans: number;
    buried_scans: number;
    depth_tier: "SHALLOW" | "PATTERN_LOCK" | "FULL_FORENSICS";
    overall_win_rate_30d: number | null;
    avg_alpha_30d: number | null;
    top_pattern_note: string;
  };
  disclaimer: string;
  error?: string;
};

function monthsAgoIso(months: number): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

const SETUP_TAGS = [
  "",
  "Breakout",
  "Pullback",
  "Momentum",
  "Mean Reversion",
  "Consolidation",
];

function makeInitialRows(): BackfillRowDraft[] {
  return [
    {
      id: "r1",
      symbol: "RELIANCE",
      approximate_date: monthsAgoIso(3),
      setup_tag: "Breakout",
    },
    {
      id: "r2",
      symbol: "TCS",
      approximate_date: monthsAgoIso(3),
      setup_tag: "Pullback",
    },
    {
      id: "r3",
      symbol: "HDFCBANK",
      approximate_date: monthsAgoIso(6),
      setup_tag: "Momentum",
    },
  ];
}

export default function BuryYourPastModal({
  open,
  onClose,
  onCompleted,
}: {
  open: boolean;
  onClose: () => void;
  onCompleted?: () => void;
}) {
  const [rows, setRows] = useState<BackfillRowDraft[]>(() => makeInitialRows());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<BackfillResponse | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      prevFocusRef.current =
        typeof document !== "undefined"
          ? (document.activeElement as HTMLElement | null)
          : null;
      closeBtnRef.current?.focus();
    } else if (prevFocusRef.current) {
      prevFocusRef.current.focus?.();
      prevFocusRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  const updateRow = (
    id: string,
    patch: Partial<Omit<BackfillRowDraft, "id">>,
  ) => {
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    );
  };

  const addRow = () => {
    if (rows.length >= 10) return;
    const nextIdx = rows.length % NIFTY_50_UNIVERSE.length;
    setRows((prev) => [
      ...prev,
      {
        id: `r_${Date.now()}_${prev.length}`,
        symbol: NIFTY_50_UNIVERSE[nextIdx]?.symbol ?? "INFY",
        approximate_date: monthsAgoIso(3),
        setup_tag: "",
      },
    ]);
  };

  const removeRow = (id: string) => {
    if (rows.length <= 1) return;
    setRows((prev) => prev.filter((r) => r.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const valid = rows
      .map((r) => ({
        symbol: r.symbol.trim().toUpperCase(),
        approximate_date: r.approximate_date.trim().slice(0, 10),
        setup_tag: r.setup_tag.trim() || null,
      }))
      .filter((r) => r.symbol && /^\d{4}-\d{2}-\d{2}$/.test(r.approximate_date));

    if (valid.length === 0) {
      setError("Enter at least one valid Nifty 50 symbol and date.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/graveyard/backfill", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: valid }),
      });
      const json = (await res.json().catch(() => null)) as BackfillResponse | null;
      if (!res.ok || !json?.ok) {
        setError(json?.error || "Unable to grade past setups right now.");
        return;
      }
      setResult(json);
      onCompleted?.();
    } catch {
      setError("Network error while grading past setups.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="ge-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ge-byp-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="ge-modal">
        <div className="ge-modal-header">
          <div>
            <h2 id="ge-byp-title" className="ge-title">
              Bury Your Past
            </h2>
            <p className="ge-subtitle">
              Log 3 to 10 past Nifty 50 setups you researched to unlock your
              Day-1 Graveyard Echo mirror using cached EOD history.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="ge-btn ge-close-btn"
            aria-label="Close Bury Your Past modal"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div
          className="ge-card"
          style={{
            background: "rgba(245, 158, 11, 0.08)",
            borderColor: "rgba(245, 158, 11, 0.25)",
            padding: "10px 14px",
          }}
        >
          <p
            style={{
              margin: 0,
              fontSize: "0.82rem",
              color: "#fcd34d",
              lineHeight: 1.45,
            }}
          >
            Include both winners and losing trades—selective memory breaks your
            Mirror.
          </p>
        </div>

        {!result ? (
          <form
            onSubmit={handleSubmit}
            style={{ display: "flex", flexDirection: "column", gap: 12 }}
          >
            <datalist id="ge-nifty50-symbols">
              {NIFTY_50_UNIVERSE.map((item) => (
                <option key={item.id} value={item.symbol}>
                  {item.name}
                </option>
              ))}
            </datalist>

            {rows.map((row) => (
              <div key={row.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div className="ge-backfill-row">
                  <input
                    className="ge-input"
                    list="ge-nifty50-symbols"
                    aria-label="Stock symbol"
                    placeholder="Symbol (e.g. RELIANCE)"
                    value={row.symbol}
                    onChange={(e) =>
                      updateRow(row.id, { symbol: e.target.value.toUpperCase() })
                    }
                    required
                  />
                  <input
                    className="ge-input"
                    type="date"
                    aria-label="Approximate research date"
                    value={row.approximate_date}
                    onChange={(e) =>
                      updateRow(row.id, { approximate_date: e.target.value })
                    }
                    required
                  />
                  <select
                    className="ge-select"
                    aria-label="Setup tag"
                    value={row.setup_tag}
                    onChange={(e) =>
                      updateRow(row.id, { setup_tag: e.target.value })
                    }
                  >
                    {SETUP_TAGS.map((tag) => (
                      <option key={tag || "none"} value={tag}>
                        {tag || "Tag (optional)"}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="ge-btn"
                    aria-label="Remove row"
                    disabled={rows.length <= 1}
                    onClick={() => removeRow(row.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <div className="ge-quick-chips">
                  {[
                    { label: "1M ago", months: 1 },
                    { label: "3M ago", months: 3 },
                    { label: "6M ago", months: 6 },
                  ].map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      className="ge-chip-btn"
                      onClick={() =>
                        updateRow(row.id, {
                          approximate_date: monthsAgoIso(chip.months),
                        })
                      }
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}

            {error && (
              <p
                role="alert"
                style={{ margin: 0, fontSize: "0.82rem", color: "#f87171" }}
              >
                {error}
              </p>
            )}

            <div className="ge-header-row">
              <button
                type="button"
                className="ge-btn"
                disabled={rows.length >= 10 || busy}
                onClick={addRow}
              >
                <Plus size={14} />
                <span>Add setup ({rows.length}/10)</span>
              </button>

              <div className="ge-controls-row">
                <button
                  type="button"
                  className="ge-btn"
                  disabled={busy}
                  onClick={onClose}
                >
                  Skip for now
                </button>
                <button
                  type="submit"
                  className="ge-btn ge-btn-primary"
                  disabled={busy}
                >
                  {busy ? "Grading cached EOD…" : "Grade & Unlock Mirror"}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="ge-card" style={{ background: "#09090b" }}>
              <div className="ge-header-row">
                <span className="ge-badge ge-badge-edge">
                  <CheckCircle2 size={14} />
                  <span>
                    Day-1 Reveal · {result.profile.depth_tier.replace("_", " ")}
                  </span>
                </span>
                <span className="ge-num ge-muted" style={{ fontSize: "0.82rem" }}>
                  {result.profile.buried_scans} buried 30D setups
                </span>
              </div>
              <p style={{ margin: "10px 0 0", fontSize: "0.88rem", lineHeight: 1.5 }}>
                {result.profile.top_pattern_note}
              </p>
              <div
                className="ge-kpi-grid"
                style={{ marginTop: 12, gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}
              >
                <div className="ge-kpi-tile">
                  <span className="ge-kpi-label">Buried Added</span>
                  <span className="ge-kpi-value">{result.buried_added}</span>
                </div>
                <div className="ge-kpi-tile">
                  <span className="ge-kpi-label">30D Positive Drift</span>
                  <span className="ge-kpi-value">
                    {result.profile.overall_win_rate_30d !== null
                      ? `${result.profile.overall_win_rate_30d.toFixed(0)}%`
                      : "—"}
                  </span>
                </div>
                <div className="ge-kpi-tile">
                  <span className="ge-kpi-label">Avg 30D Alpha</span>
                  <span
                    className={
                      "ge-kpi-value " +
                      ((result.profile.avg_alpha_30d ?? 0) >= 0 ? "ge-pos" : "ge-neg")
                    }
                  >
                    {result.profile.avg_alpha_30d !== null
                      ? `${result.profile.avg_alpha_30d >= 0 ? "+" : ""}${result.profile.avg_alpha_30d.toFixed(1)}%`
                      : "—"}
                  </span>
                </div>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {result.results.map((item, idx) => (
                <div
                  key={`${item.symbol}-${idx}`}
                  className="ge-card"
                  style={{
                    background: "#09090b",
                    padding: "10px 12px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <strong>{item.symbol}</strong>{" "}
                    <span className="ge-muted" style={{ fontSize: "0.78rem" }}>
                      {item.status === "insufficient_cached_history"
                        ? item.requested_date
                        : `Snapped ${item.snapped_date} · ₹${item.entry_price.toFixed(2)}`}
                    </span>
                  </div>
                  {item.status === "insufficient_cached_history" ? (
                    <span
                      className="ge-badge ge-badge-mixed"
                      title={item.reason}
                    >
                      <AlertTriangle size={12} />
                      <span>Insufficient cached history</span>
                    </span>
                  ) : (
                    <span className="ge-num" style={{ fontSize: "0.82rem" }}>
                      30D:{" "}
                      <strong
                        className={
                          (item.ret_30d ?? 0) >= 0 ? "ge-pos" : "ge-neg"
                        }
                      >
                        {item.ret_30d !== null
                          ? `${item.ret_30d >= 0 ? "+" : ""}${item.ret_30d.toFixed(1)}%`
                          : "Pending"}
                      </strong>
                      {item.alpha_30d !== null && (
                        <span className="ge-muted">
                          {" "}
                          ({item.alpha_30d >= 0 ? "+" : ""}
                          {item.alpha_30d.toFixed(1)}% alpha)
                        </span>
                      )}
                    </span>
                  )}
                </div>
              ))}
            </div>

            <div className="ge-header-row">
              <button
                type="button"
                className="ge-btn"
                onClick={() => {
                  setResult(null);
                  setRows(makeInitialRows());
                }}
              >
                Add more setups
              </button>
              <button
                type="button"
                className="ge-btn ge-btn-primary"
                onClick={onClose}
              >
                Continue to Graveyard Echo
              </button>
            </div>
          </div>
        )}

        <p className="ge-disclaimer">
          Historical self-audit analytics based on your past scans. Not
          investment advice or a SEBI-registered advisory service.
        </p>
      </div>
    </div>
  );
}
