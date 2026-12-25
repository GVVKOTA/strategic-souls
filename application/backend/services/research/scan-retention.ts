import { SHARED_HISTORY_LABEL } from "../market-data/data-types";
import type { ScanDataset, ScanResult } from "../../engines/scan";

export const isSharedExchangeDataset = (dataset: ScanDataset) =>
  dataset.source === SHARED_HISTORY_LABEL;

/**
 * Shared Yahoo Finance OHLCV histories are already cached in `market_data_cache`.
 * Embedding 50 × ~250 raw OHLCV bar objects inside every `x1_scans.payload` exceeds
 * the 1.5 MB snapshot cap (HTTP 413) and bloats D1. Retain raw bars only for private
 * CSV uploads, official ECB references, and small test fixtures.
 */
export const isRetainableRawDataset = (dataset: ScanDataset) =>
  !isSharedExchangeDataset(dataset) && !/\(Yahoo Finance\)$/i.test(dataset.source ?? "");

export function archivalScanRows<T extends ScanResult>(rows: readonly T[]): T[] {
  return [...rows];
}
