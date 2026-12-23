import { SHARED_HISTORY_LABEL } from "../market-data/data-types";
import type { ScanDataset, ScanResult } from "../../engines/scan";
export const OWNER_PRIVATE_INDIANAPI_SOURCE_PREFIX = "Owner Private Daily";
export const isOwnerPrivateIndianApiSource = (source: string | undefined) =>
  typeof source === "string" && source.startsWith(OWNER_PRIVATE_INDIANAPI_SOURCE_PREFIX);
/** Keep raw time-limited or ephemeral exchange candles outside immutable personal D1 scan archives. */
export const isSharedExchangeDataset = (dataset: ScanDataset) =>
  dataset.source === SHARED_HISTORY_LABEL || isOwnerPrivateIndianApiSource(dataset.source);
export function archivalScanRows<T extends ScanResult>(rows: readonly T[]): T[] {
  return rows.map((row) => {
    if (row.source !== SHARED_HISTORY_LABEL || !row.metrics) return row;
    return {
      ...row,
      reasons: row.reasons.slice(0, 1),
      metrics: {
        ...row.metrics,
        close: null,
        prevClose: null,
        open: null,
        high: null,
        low: null,
        volume: null,
        high20: null,
        low20: null,
      },
    };
  });
}
