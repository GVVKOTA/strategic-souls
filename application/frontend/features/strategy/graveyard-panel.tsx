"use client";
import { useState } from "react";
import { ChevronDown, ChevronUp, Search, Send, Trash2 } from "lucide-react";
import { Empty, moment, type ScanRun } from "../../components/workspace/shared";
import { IconGraveyard } from "../../components/workspace/ss-icons";
import { normalizeScanDisplayName, sourceBadgeLabel } from "./scan-helpers";
type GraveyardFilter = "ALL" | "CLASSIC" | "ADVANCED" | "RETIRED";
const recentScanCount = 3;
const filterNames = {
  ALL: "All",
  CLASSIC: "Classic",
  ADVANCED: "Advanced",
  RETIRED: "Retired",
} as const;
type Props = {
  totalSavedCount: number;
  graveyardFilter: GraveyardFilter;
  setGraveyardFilter: (f: GraveyardFilter) => void;
  graveyardQuery: string;
  setGraveyardQuery: (q: string) => void;
  graveyardScans: ScanRun[];
  expanded: boolean;
  hasMore: boolean;
  loadingOlder: boolean;
  olderFailed: boolean;
  onToggleExpanded: () => void;
  onRetryOlder: () => void;
  activeScanId: string | null;
  publishingId: string | null;
  deletingId?: string | null;
  bulkDeleting?: boolean;
  zeroMatchCount?: number;
  timeframeLabel: Record<string, string>;
  onSelectScan: (scanId: string) => void;
  onPublishScan: (scan: ScanRun) => void;
  onOpenReview: (scan: ScanRun) => void;
  onDeleteScan?: (scanId: string) => void;
  onDeleteZeroMatchScans?: () => void;
};
export default function GraveyardPanel({
  totalSavedCount,
  graveyardFilter,
  setGraveyardFilter,
  graveyardQuery,
  setGraveyardQuery,
  graveyardScans,
  expanded,
  hasMore,
  loadingOlder,
  olderFailed,
  onToggleExpanded,
  onRetryOlder,
  activeScanId,
  publishingId,
  deletingId = null,
  bulkDeleting = false,
  zeroMatchCount = 0,
  timeframeLabel,
  onSelectScan,
  onPublishScan,
  onOpenReview,
  onDeleteScan,
  onDeleteZeroMatchScans,
}: Props) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmBulkZero, setConfirmBulkZero] = useState(false);
  const recent = graveyardScans.slice(0, recentScanCount);
  const canExpand = hasMore || graveyardScans.length > recentScanCount;
  const filtered = graveyardFilter !== "ALL" || Boolean(graveyardQuery.trim());
  const olderId = "ss-v31-older-scans";
  function renderScan(scan: ScanRun) {
    const { research, interval, rule, results } = scan.payload;
    const timeframe = research?.interval ?? interval ?? "1d";
    const source = sourceBadgeLabel(
      research?.universePreset,
      (scan.payload as { source?: string }).source,
    );
    const date = moment(scan.created_at);
    const displayName = normalizeScanDisplayName(scan.name);
    const publishing = publishingId === scan.id;
    return (
      <article
        key={scan.id}
        className={
          "x53-graveyard-card" +
          (activeScanId === scan.id ? " is-selected" : "")
        }
      >
        <button
          type="button"
          className="x53-graveyard-main"
          aria-current={activeScanId === scan.id ? "true" : undefined}
          aria-label={`Show results for ${displayName}, ${date}`}
          onClick={() => onSelectScan(scan.id)}
        >
          <div className="x53-graveyard-card-top">
            <strong>{displayName}</strong>
            <time dateTime={scan.created_at}>{date}</time>
          </div>
          <div className="ss-archive-meta">
            <span>
              {scan.mode === "SIMPLE" ? "Classic" : "Advanced"} · {source} ·{" "}
              {timeframeLabel[timeframe] ?? timeframe}
            </span>
            {scan.reviewState && (
              <span className="x51-pill x51-pill-amber">
                {scan.reviewState}
              </span>
            )}
          </div>
          {rule?.formula && (
            <code className="x53-compact-formula">{rule.formula}</code>
          )}
          {Number.isFinite(results?.matches) &&
            Number.isFinite(results?.eligible) && (
              <span className="x1-caption ss-archive-counts">
                {results.matches} matched · {results.eligible} evaluated
              </span>
            )}
        </button>
        <div className="ss-v3-graveyard-actions">
          <button
            type="button"
            className="x1-secondary"
            onClick={() => onOpenReview(scan)}
          >
            Review Scan
          </button>
          <button
            type="button"
            className="x51-accent-btn"
            disabled={publishing || results?.matches === 0}
            title={
              results?.matches === 0
                ? "Run a scan with at least 1 match to publish or export"
                : undefined
            }
            onClick={() => onPublishScan(scan)}
          >
            <Send size={14} aria-hidden="true" />
            <span>{publishing ? "Publishing…" : "Publish Soul"}</span>
          </button>
          {onDeleteScan &&
            (confirmDeleteId === scan.id ? (
              <span
                className="ve-inline-delete-confirm"
                role="group"
                aria-label={`Confirm delete ${displayName}`}
              >
                <span className="ve-delete-confirm-label">Delete?</span>
                <button
                  type="button"
                  className="ve-delete-confirm-btn"
                  disabled={deletingId === scan.id}
                  onClick={() => {
                    setConfirmDeleteId(null);
                    onDeleteScan(scan.id);
                  }}
                >
                  {deletingId === scan.id ? "Deleting…" : "Confirm"}
                </button>
                <button
                  type="button"
                  className="x1-secondary ve-delete-cancel-btn"
                  onClick={() => setConfirmDeleteId(null)}
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="x1-icon-button ve-scan-trash-btn"
                aria-label={`Delete scan ${displayName}`}
                title="Delete saved scan"
                disabled={deletingId === scan.id || bulkDeleting}
                onClick={() => setConfirmDeleteId(scan.id)}
              >
                <Trash2 size={15} aria-hidden="true" />
              </button>
            ))}
        </div>
      </article>
    );
  }
  return (
    <section
      className="x53-graveyard-shell ve-graveyard-fullwidth"
      aria-labelledby="ss-v3-graveyard-heading"
    >
      <div className="x53-graveyard-head">
        <div className="x53-graveyard-title-wrap">
          <span className="x53-graveyard-icon" aria-hidden="true">
            <IconGraveyard size={22} />
          </span>
          <div>
            <h2 id="ss-v3-graveyard-heading" className="x53-graveyard-title">
              Scan History
            </h2>
            <span
              className="x1-caption"
              style={{ display: "block", marginTop: 1 }}
            >
              Saved scans &amp; rule history
            </span>
          </div>
        </div>
        <div className="ve-history-head-actions">
          {onDeleteZeroMatchScans &&
            zeroMatchCount > 0 &&
            (confirmBulkZero ? (
              <span
                className="ve-inline-delete-confirm"
                role="group"
                aria-label="Confirm clean up 0-match scans"
              >
                <span className="ve-delete-confirm-label">
                  Delete {zeroMatchCount} 0-match?
                </span>
                <button
                  type="button"
                  className="ve-delete-confirm-btn"
                  disabled={bulkDeleting}
                  onClick={() => {
                    setConfirmBulkZero(false);
                    onDeleteZeroMatchScans();
                  }}
                >
                  {bulkDeleting ? "Cleaning…" : "Confirm"}
                </button>
                <button
                  type="button"
                  className="x1-secondary ve-delete-cancel-btn"
                  onClick={() => setConfirmBulkZero(false)}
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="x1-secondary ve-cleanup-zero-btn"
                disabled={bulkDeleting}
                onClick={() => setConfirmBulkZero(true)}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Clean up 0-match scans ({zeroMatchCount})</span>
              </button>
            ))}
          <span className="x51-pill x51-pill-blue">
            {totalSavedCount}
            {hasMore ? "+" : ""} saved
          </span>
        </div>
      </div>
      <div
        className="x51-chip-row"
        role="group"
        aria-label="Filter Scan History"
      >
        {(["ALL", "CLASSIC", "ADVANCED", "RETIRED"] as const).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={graveyardFilter === f}
            className={"x51-chip" + (graveyardFilter === f ? " is-active" : "")}
            onClick={() => setGraveyardFilter(f)}
          >
            {filterNames[f]}
          </button>
        ))}
      </div>
      <label className="ss-archive-search" htmlFor="ss-v31-graveyard-search">
        <Search size={17} aria-hidden="true" />
        <input
          id="ss-v31-graveyard-search"
          name="graveyardSearch"
          type="search"
          className="x56-formula-search-input"
          aria-label="Search scan history"
          placeholder="Search saved scans or formulas"
          value={graveyardQuery}
          onChange={(event) => setGraveyardQuery(event.target.value)}
        />
      </label>
      <div className="x53-graveyard-list">
        {recent.length ? (
          recent.map(renderScan)
        ) : (
          <Empty title={filtered ? "No matching scans" : "No saved scans yet"}>
            {filtered
              ? hasMore
                ? "Try viewing older scans or changing the filters."
                : "Try a different search or filter."
              : "Completed scans appear here automatically."}
          </Empty>
        )}
        {(canExpand || (expanded && (loadingOlder || olderFailed))) && (
          <div className="ss-archive-disclosure">
            <span className="x1-caption" aria-live="polite">
              {expanded
                ? `${graveyardScans.length} ${filtered ? (graveyardScans.length === 1 ? "matching scan" : "matching scans") : graveyardScans.length === 1 ? "scan" : "scans"} shown`
                : `Showing ${recent.length} of ${graveyardScans.length}${filtered ? (hasMore ? " loaded matches" : graveyardScans.length === 1 ? " match" : " matches") : hasMore ? "+" : ""}`}
            </span>
            <button
              type="button"
              className="x1-secondary"
              aria-controls={olderId}
              aria-expanded={expanded}
              onClick={onToggleExpanded}
            >
              {expanded
                ? "Show less"
                : hasMore
                  ? "View all scans"
                  : `View all ${graveyardScans.length} scans`}
              {expanded ? (
                <ChevronUp size={16} aria-hidden="true" />
              ) : (
                <ChevronDown size={16} aria-hidden="true" />
              )}
            </button>
          </div>
        )}
        <div id={olderId} className="ss-archive-older" hidden={!expanded}>
          {loadingOlder && (
            <p className="x1-caption" role="status">
              Loading older scans…
            </p>
          )}
          {olderFailed && (
            <div className="x1-callout">
              <span role="status">Some older scans could not be loaded.</span>
              <button
                type="button"
                className="x1-secondary"
                onClick={onRetryOlder}
              >
                Retry
              </button>
            </div>
          )}
          {expanded && graveyardScans.slice(recentScanCount).map(renderScan)}
          {expanded && hasMore && !loadingOlder && !olderFailed && (
            <button
              type="button"
              className="x1-secondary"
              onClick={onRetryOlder}
            >
              Load older scans
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
