"use client";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { ScanRun } from "../../components/workspace/shared";
import { formatScanPrice, formatSignedPct } from "./scan-helpers";
type Row = ScanRun["payload"]["results"]["results"][number];
const metricLabels = ["Close", "1-bar move", "RSI (14)", "vs EMA20", "Volume", "20-bar range"] as const;
function tone(value: number | null | undefined) {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value > 0) return "is-pos";
    if (value < 0) return "is-neg";
  }
  return "is-flat";
}
function formatCompactVol(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return "—";
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return Math.round(v).toLocaleString("en-IN");
}
function statusLabel(status: string) {
  if (status === "PASS") return "Match";
  if (status === "FAIL") return "No match";
  if (status === "UNKNOWN") return "Insufficient data";
  if (status === "WITHHELD") return "Withheld";
  return status;
}
export default function EvaluatedSnapshot({ title, itemCount, rows, expanded, onToggle, openAsset }: {
  title: string;
  itemCount: string;
  rows: Row[];
  expanded: boolean;
  onToggle: () => void;
  openAsset: (id: string) => void;
}) {
  const id = "ss-strategy-evaluated-snapshot";
  return (
    <div className="ss-v32-snapshot-wrap">
      <button type="button" className="ss-v32-snapshot-toggle" aria-controls={id} aria-expanded={expanded} onClick={onToggle}>
        <span>{title} <span className="x1-caption">({itemCount})</span></span>
        {expanded ? <ChevronUp size={17} aria-hidden="true" /> : <ChevronDown size={17} aria-hidden="true" />}
      </button>
      <div id={id} hidden={!expanded}>
        {expanded && <div className="ss-v32-table-scroll" tabIndex={0} role="region" aria-label="Evaluated market snapshot metrics">
          <table className="ss-v32-table ss-evaluated-table" role="table">
            <thead role="rowgroup"><tr role="row">
              <th scope="col" role="columnheader">Instrument</th>
              <th scope="col" role="columnheader">Status</th>
              {metricLabels.map(label => <th scope="col" role="columnheader" key={label} className="ss-v32-num">{label}</th>)}
            </tr></thead>
            <tbody role="rowgroup">
              {rows.map(row => {
                const [venue, symbol] = row.instrumentId.includes(":") ? row.instrumentId.split(":", 2) : ["MKT", row.instrumentId];
                const metrics = row.metrics;
                const volLabel =
                  typeof metrics?.volRatio === "number"
                    ? `${metrics.volRatio.toFixed(2)}×`
                    : formatCompactVol(metrics?.volume);
                const emaDirTone =
                  metrics?.aboveEma20 === 1
                    ? "is-pos"
                    : metrics?.aboveEma20 === 0
                      ? "is-neg"
                      : tone(metrics?.distEma20Pct);
                const values = [
                  formatScanPrice(row.instrumentId, metrics?.close),
                  formatSignedPct(metrics?.changePct),
                  typeof metrics?.rsi14 === "number" ? metrics.rsi14.toFixed(1) : "—",
                  formatSignedPct(metrics?.distEma20Pct),
                  volLabel,
                  typeof metrics?.rangePosPct === "number" ? `${metrics.rangePosPct.toFixed(0)}%` : "—",
                ];
                const tones = ["", `ss-v31-delta ${tone(metrics?.changePct)}`, "", `ss-v31-delta ${emaDirTone}`, "", ""];
                return <tr key={row.instrumentId} role="row">
                  <td role="cell"><button type="button" className="x1-text-button ss-v32-tbl-sym" title={`Open ${symbol} chart`} onClick={() => openAsset(row.instrumentId)}>
                    <strong>{symbol}</strong><span className="ss-v32-tbl-venue">{venue}</span>
                  </button></td>
                  <td role="cell"><span className={"ss-v32-status-pill" + (row.status === "PASS" ? " is-pass" : "")}>
                    {statusLabel(row.status)}
                  </span></td>
                  {metricLabels.map((label, index) => <td role="cell" key={label} className="ss-v32-num">
                    <span className="ss-evaluated-label" aria-hidden="true">{label}</span>
                    <span className={tones[index]}>{values[index]}</span>
                  </td>)}
                </tr>;
              })}
            </tbody>
          </table>
        </div>}
      </div>
    </div>
  );
}
