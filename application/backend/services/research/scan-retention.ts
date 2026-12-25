import { SHARED_HISTORY_LABEL } from "../market-data/data-types";
import type { ScanDataset, ScanResult } from "../../engines/scan";

export const isSharedExchangeDataset = (dataset: ScanDataset) =>
  dataset.source === SHARED_HISTORY_LABEL || /\bIndianAPI\b/i.test(dataset.source ?? "");

/**
 * Shared IndianAPI daily histories are already cached in `market_data_cache`.
 * Embedding 500 × ~250 raw daily bar objects inside every `x1_scans.payload` exceeds
 * the D1 compactness budget (<40 KB) and bloats D1. Retain raw bars only for private
 * CSV uploads, official ECB references, and small test fixtures.
 */
export const isRetainableRawDataset = (dataset: ScanDataset) =>
  !isSharedExchangeDataset(dataset);

export function archivalScanRows<T extends ScanResult>(rows: readonly T[]): T[] {
  return [...rows];
}
