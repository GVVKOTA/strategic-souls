"use client";
import { useCallback, useEffect, useState } from "react";
import { Activity, AlertTriangle, RefreshCw, ShieldAlert } from "lucide-react";
import type {
  MacroStressScenarioId,
  MacroStressScenarioReport,
  PortfolioCorrelationRiskReport,
} from "../../../backend/engines/portfolio-risk";
import { api } from "../../components/workspace/shared";

type PortfolioRiskApiResponse = {
  ok: boolean;
  asOf: string;
  correlationRisk: PortfolioCorrelationRiskReport;
  stressScenarios: MacroStressScenarioReport[];
  disclaimer: string;
};

type Props = {
  authenticated: boolean;
  holdingsVersionKey: string;
};

function fmtSignedPct(v: number): string {
  if (!Number.isFinite(v)) return "0.00%";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function fmtCorr(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
}

export default function PortfolioRiskPanel({
  authenticated,
  holdingsVersionKey,
}: Props) {
  const [data, setData] = useState<PortfolioRiskApiResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedShock, setSelectedShock] =
    useState<MacroStressScenarioId>("CRUDE_UP_15");

  const loadRisk = useCallback(async () => {
    if (!authenticated) return;
    setLoading(true);
    setError("");
    try {
      const res = await api<PortfolioRiskApiResponse>("/api/portfolio/risk");
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Portfolio risk diagnostics are temporarily unavailable.",
      );
    } finally {
      setLoading(false);
    }
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated) return;
    let alive = true;
    queueMicrotask(() => {
      if (alive) void loadRisk();
    });
    return () => {
      alive = false;
    };
  }, [authenticated, holdingsVersionKey, loadRisk]);

  if (!authenticated) return null;

  const corr = data?.correlationRisk ?? null;
  const scenarios = data?.stressScenarios ?? [];
  const activeScenario =
    scenarios.find((s) => s.id === selectedShock) ?? scenarios[0] ?? null;

  const clusterBadgeText =
    corr?.status !== "READY"
      ? "Insufficient 60D Overlap"
      : corr.clusterWarning
        ? "Cluster Warning · High Overlap"
        : "Diversified Structure";

  const clusterToneClass =
    corr?.status !== "READY"
      ? "is-muted"
      : corr.clusterWarning
        ? "is-warn"
        : "is-ok";

  return (
    <section
      className="p5-risk-shell"
      aria-label="Private Portfolio Hidden Correlation and Macro Stress Engine"
    >
      <div className="p5-section-head">
        <div className="p5-min0">
          <div className="p5-kicker-row">
            <span className="p5-kicker">
              <ShieldAlert size={13} aria-hidden="true" />
              <span>Private Risk Engine · 60D D1 EOD</span>
            </span>
            <span className="p5-pill is-muted">Private · Never Shared</span>
          </div>
          <h3 className="p5-title">
            Hidden Correlation &amp; Educational Macro Stress Test
          </h3>
        </div>
        <button
          type="button"
          className="x1-secondary p5-refresh-btn"
          disabled={loading}
          onClick={() => void loadRisk()}
        >
          <RefreshCw size={13} aria-hidden="true" />
          <span>{loading ? "Computing…" : "Recalculate"}</span>
        </button>
      </div>

      {error && (
        <p className="x1-caption p5-err" role="status">
          {error}
        </p>
      )}

      {loading && !data ? (
        <p className="x1-caption" role="status">
          Computing 60-day rolling correlation &amp; macro stress sensitivities from cached D1 EOD closes…
        </p>
      ) : data ? (
        <div className="p5-risk-grid">
          <article className="p5-card" aria-label="Hidden Correlation and Cluster Risk">
            <div className="p5-card-head">
              <strong className="p5-card-title">
                Hidden Correlation &amp; Cluster Risk
              </strong>
              <span className={`p5-pill ${clusterToneClass}`}>
                {clusterBadgeText}
              </span>
            </div>

            <div className="p5-kpi-row">
              <div className="p5-kpi-cell">
                <span className="p5-kpi-label">Effective independent bets</span>
                <strong className="p5-kpi-val ve-tabular">
                  {corr?.effectiveIndependentBets !== null &&
                  corr?.effectiveIndependentBets !== undefined
                    ? `~${corr.effectiveIndependentBets.toFixed(1)}`
                    : "—"}
                </strong>
                <span className="p5-kpi-sub ve-tabular">
                  out of {corr?.holdingCount ?? 0} open holding
                  {(corr?.holdingCount ?? 0) === 1 ? "" : "s"}
                </span>
              </div>
              <div className="p5-kpi-cell">
                <span className="p5-kpi-label">Avg Pairwise 60D ρ</span>
                <strong className="p5-kpi-val ve-tabular">
                  {fmtCorr(corr?.avgPairwiseCorr ?? null)}
                </strong>
                <span className="p5-kpi-sub">
                  {corr?.windowDays ?? 60}-day log-return window
                </span>
              </div>
            </div>

            <p className="p5-summary">{corr?.clusterSummary}</p>

            {corr && corr.highestPairs.length > 0 && (
              <div className="p5-subblock">
                <span className="p5-sub-label">
                  Highest Co-Moving Pairs (60D{" "}
                  <span style={{ textTransform: "none" }}>ρ</span>)
                </span>
                <div className="p5-pair-list">
                  {corr.highestPairs.slice(0, 4).map((pair) => (
                    <div
                      key={`${pair.symbolA}-${pair.symbolB}`}
                      className="p5-pair-row"
                    >
                      <span className="p5-pair-syms">
                        {pair.symbolA.replace(/^NSE:/, "")} ×{" "}
                        {pair.symbolB.replace(/^NSE:/, "")}
                      </span>
                      <span className="p5-pair-meta ve-tabular">
                        ρ {fmtCorr(pair.corr)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {corr && corr.matrix && corr.matrix.symbols.length >= 2 && (
              <div className="p5-matrix-wrap">
                <table className="p5-corr-table">
                  <thead>
                    <tr>
                      <th scope="col">60D ρ</th>
                      {corr.matrix.symbols.slice(0, 6).map((sym) => (
                        <th key={sym} scope="col">
                          {sym.replace(/^NSE:/, "")}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {corr.matrix.symbols.slice(0, 6).map((sym, rIdx) => (
                      <tr key={sym}>
                        <th scope="row">{sym.replace(/^NSE:/, "")}</th>
                        {corr.matrix!.symbols.slice(0, 6).map((colSym, cIdx) => {
                          const val = corr.matrix!.values[rIdx]?.[cIdx] ?? null;
                          const isDiag = rIdx === cIdx;
                          const high =
                            !isDiag && val !== null && Math.abs(val) >= 0.65;
                          return (
                            <td
                              key={`${sym}-${colSym}`}
                              className={
                                "ve-tabular " +
                                (isDiag
                                  ? "is-diag"
                                  : high
                                    ? "is-high-corr"
                                    : "")
                              }
                            >
                              {isDiag ? "1.00" : fmtCorr(val)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>

          <article className="p5-card" aria-label="Educational Macro Stress Sliders">
            <div className="p5-card-head">
              <strong className="p5-card-title">
                <Activity size={14} aria-hidden="true" />
                <span>Macro Stress Sliders (1-Tap Scenarios)</span>
              </strong>
              {activeScenario && (
                <span className="p5-pill is-muted ve-tabular">
                  {activeScenario.cushionCount} Cushion ·{" "}
                  {activeScenario.amplifyCount} Amplify
                </span>
              )}
            </div>

            <div
              className="p5-stress-tabs"
              role="tablist"
              aria-label="Macro stress shock scenarios"
            >
              {scenarios.map((sc) => {
                const active = activeScenario?.id === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={"p5-stress-tab" + (active ? " is-active" : "")}
                    onClick={() => setSelectedShock(sc.id)}
                  >
                    <span>{sc.label}</span>
                  </button>
                );
              })}
            </div>

            {activeScenario && (
              <div className="p5-stress-body">
                <div className="p5-stress-kpi">
                  <div className="p5-min0">
                    <span className="p5-kpi-label">
                      Indicative Educational Sensitivity ({activeScenario.shockBadge})
                    </span>
                    <p className="p5-summary" style={{ marginTop: 4 }}>
                      Weighted directional sensitivity across open portfolio holdings under{" "}
                      {activeScenario.label}.
                    </p>
                  </div>
                  <strong
                    className={
                      "p5-stress-delta ve-tabular " +
                      (activeScenario.portfolioImpactPct > 0.1
                        ? "is-pos"
                        : activeScenario.portfolioImpactPct < -0.1
                          ? "is-neg"
                          : "")
                    }
                  >
                    {fmtSignedPct(activeScenario.portfolioImpactPct)}
                  </strong>
                </div>

                {activeScenario.holdings.length === 0 ? (
                  <p className="x1-caption" style={{ margin: 0 }}>
                    Add open holdings to your private Portfolio ledger to inspect which positions cushion or amplify each macro shock.
                  </p>
                ) : (
                  <div className="p5-stress-holdings">
                    {activeScenario.holdings.slice(0, 8).map((h) => (
                      <div key={h.symbol} className="p5-stress-holding-row">
                        <div className="p5-min0">
                          <strong>{h.shortSymbol}</strong>
                          <span className="p5-stress-meta">
                            {h.sector} ·{" "}
                            <span className="ve-tabular">
                              {h.weightPct.toFixed(1)}%
                            </span>{" "}
                            wt · {h.rationale}
                          </span>
                        </div>
                        <div className="p5-stress-right">
                          <span
                            className={
                              "p5-dir-badge " +
                              (h.stance === "CUSHION"
                                ? "is-cushion"
                                : h.stance === "AMPLIFY"
                                  ? "is-amplify"
                                  : "is-neutral")
                            }
                          >
                            {h.stance}
                          </span>
                          <span className="p5-stress-est ve-tabular">
                            {fmtSignedPct(h.sensitivityPct)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </article>
        </div>
      ) : null}

      <p className="p5-disclaimer">
        <AlertTriangle size={12} aria-hidden="true" />
        <span>
          {data?.disclaimer ??
            "Educational research model only — historical 60-day correlations and macro sensitivity scenarios are not financial advice or guaranteed outcomes."}
        </span>
      </p>
    </section>
  );
}
