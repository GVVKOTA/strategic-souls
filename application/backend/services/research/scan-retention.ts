import { SHARED_HISTORY_LABEL } from "../market-data/data-types";
import type { ScanDataset, ScanResult } from "../../engines/scan";

export const isSharedExchangeDataset = (dataset: ScanDataset) =>
  dataset.source === SHARED_HISTORY_LABEL;

export function archivalScanRows<T extends ScanResult>(rows: readonly T[]): T[] {
  return [...rows];
}
