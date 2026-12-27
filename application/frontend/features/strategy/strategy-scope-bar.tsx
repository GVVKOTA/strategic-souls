"use client";
import type { ScanUniversePreset } from "../../../backend/services/research/research";
import type { UniverseReadinessView } from "./market-scan-client";

export type X3Timeframe = "30m" | "1h" | "3h" | "6h" | "1d";

export const X3_TIMEFRAME_OPTIONS: readonly {
  readonly value: X3Timeframe;
  readonly label: string;
  readonly windowHint: string;
}[] = [
  { value: "30m", label: "30m", windowHint: "7 days" },
  { value: "1h", label: "1H", windowHint: "14 days" },
  { value: "3h", label: "3H", windowHint: "1 month" },
  { value: "6h", label: "6H", windowHint: "2 months" },
  { value: "1d", label: "1D", windowHint: "12 months" },
];

export const CLASSIC_TIMEFRAME_OPTIONS: readonly {
  readonly value: X3Timeframe;
  readonly label: string;
  readonly windowHint: string;
}[] = [
  { value: "30m", label: "30m", windowHint: "7 days" },
  { value: "1h", label: "1H", windowHint: "14 days" },
  { value: "1d", label: "1D", windowHint: "12 months" },
];

type WatchlistSummary = {
  id: string;
  name: string;
  payload: { items?: string[] };
};

type Props = {
  scanTier?: "CLASSIC" | "ADVANCED";
  scanSource: ScanUniversePreset;
  onSelectSource: (next: "MARKET" | "MY_WATCHLIST") => void;
  interval: X3Timeframe;
  onSelectInterval: (next: X3Timeframe) => void;
  dailyOnlyScope: boolean;
  exchangeScopeUnavailable: boolean;
  universeReadiness: UniverseReadinessView | null;
  watchlists: WatchlistSummary[];
  activeWatchlist: WatchlistSummary | null;
  watchlistItemCount: number;
  onSelectWatchlistId: (id: string) => void;
  onOpenWatchlist?: () => void;
  authenticated: boolean;
};

export default function StrategyScopeBar({
  scanTier = "CLASSIC",
  scanSource,
  onSelectSource,
  interval,
  onSelectInterval,
  dailyOnlyScope,
  exchangeScopeUnavailable,
  universeReadiness,
  watchlists,
  activeWatchlist,
  watchlistItemCount,
  onSelectWatchlistId,
  onOpenWatchlist,
  authenticated,
}: Props) {
  const isWatchlist = scanSource === "MY_WATCHLIST";
  const isClassic = scanTier === "CLASSIC";
  const timeframeOptions = isClassic
    ? CLASSIC_TIMEFRAME_OPTIONS
    : X3_TIMEFRAME_OPTIONS;

  return (
    <div
      className={
        isClassic ? "ve-scope-compact-stack" : "ve-scope-advanced-stack"
      }
    >
      <div className="x54-field-group">
        {!isClassic && (
          <div className="x54-field-label">
            <span>Universe</span>
            {isWatchlist && (
              <span className="x1-caption">
                {watchlistItemCount} instrument
                {watchlistItemCount === 1 ? "" : "s"}
              </span>
            )}
          </div>
        )}
        <div
          className="ss-x3-source-grid-2"
          role="group"
          aria-label="Scan universe"
        >
          <button
            type="button"
            aria-pressed={!isWatchlist}
            className={"ss-v3-seg-btn" + (!isWatchlist ? " is-active" : "")}
            onClick={() => onSelectSource("MARKET")}
          >
            Nifty 50
          </button>
          <button
            type="button"
            aria-pressed={isWatchlist}
            className={"ss-v3-seg-btn" + (isWatchlist ? " is-active" : "")}
            onClick={() => onSelectSource("MY_WATCHLIST")}
          >
            <span>Watchlist</span>
            {isWatchlist && watchlistItemCount > 0
              ? ` (${watchlistItemCount})`
              : ""}
          </button>
        </div>
        {!isWatchlist &&
          (exchangeScopeUnavailable ||
            universeReadiness?.planBlocker ||
            universeReadiness?.quota?.circuitOpen) && (
            <div className="x1-callout" role="status">
              <span>
                {universeReadiness?.planBlocker ||
                  universeReadiness?.reason ||
                  "IndianAPI Nifty 50 cache is warming. Retry in a moment."}
              </span>
            </div>
          )}
        {!isWatchlist && universeReadiness?.coverage && (
          <p
            className="x1-caption"
            style={{ margin: "4px 0 0", fontSize: "0.75rem" }}
          >
            {universeReadiness.source || "IndianAPI"} ·{" "}
            {universeReadiness.coverage.loaded ??
              universeReadiness.coverage.fetched ??
              0}
            /
            {universeReadiness.coverage.mapped ??
              universeReadiness.coverage.expected ??
              50}{" "}
            Nifty 50 cached
            {universeReadiness.coverage.latestDate
              ? ` · Latest ${universeReadiness.coverage.latestDate}`
              : ""}
            {" · Daily Close + Volume"}
          </p>
        )}
        {isWatchlist && watchlists.length > 1 && (
          <select
            id="ss-v31-watchlist-select"
            name="watchlistId"
            aria-label="Choose watchlist"
            className="x54-name-input"
            value={activeWatchlist?.id ?? ""}
            onChange={(e) => onSelectWatchlistId(e.target.value)}
          >
            {watchlists.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({w.payload.items?.length ?? 0})
              </option>
            ))}
          </select>
        )}
        {isWatchlist && authenticated && watchlistItemCount === 0 && (
          <div className="x54-quota-popover" role="note">
            <div>
              Your Watchlist is empty. Add symbols or switch to Nifty 50.
            </div>
            <div className="x1-actions" style={{ marginTop: 8, gap: 8 }}>
              <button
                type="button"
                className="x1-secondary"
                onClick={() => onSelectSource("MARKET")}
              >
                Use Nifty 50
              </button>
              {onOpenWatchlist && (
                <button
                  type="button"
                  className="x1-secondary"
                  onClick={onOpenWatchlist}
                >
                  Open Watchlist
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      <div className="x54-field-group">
        {!isClassic && (
          <div className="x54-field-label">
            <span>Timeframe</span>
          </div>
        )}
        <div
          className={isClassic ? "ss-x3-tf-grid-3" : "ss-x3-tf-grid-5"}
          role="group"
          aria-label="Scan timeframe"
        >
          {timeframeOptions.map((tf) => {
            const disabled = dailyOnlyScope && tf.value !== "1d";
            return (
              <button
                key={tf.value}
                type="button"
                disabled={disabled}
                aria-pressed={interval === tf.value}
                title={
                  disabled
                    ? "Daily (1D) on current plan"
                    : `${tf.label} (${tf.windowHint})`
                }
                className={
                  "ss-v3-seg-btn" + (interval === tf.value ? " is-active" : "")
                }
                onClick={() => onSelectInterval(tf.value)}
              >
                {tf.label}
              </button>
            );
          })}
        </div>
        {dailyOnlyScope && (
          <p
            className="x1-caption"
            style={{ margin: "4px 0 0", fontSize: "0.74rem" }}
          >
            Daily (1D) on current plan
          </p>
        )}
      </div>
    </div>
  );
}
