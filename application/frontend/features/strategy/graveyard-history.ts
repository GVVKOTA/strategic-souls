"use client";

import { useEffect, useMemo, useState } from "react";
import { api, type ScanRun, type WorkspaceState } from "../../components/workspace/shared";

type HistoryPage = Pick<WorkspaceState, "scans" | "scanHistoryHasMore" | "scanHistoryNextBefore">;
type History = {
  workspace: WorkspaceState;
  olderScans: ScanRun[];
  complete: boolean;
  failed: boolean;
  nextCursor: string | null;
  nonce: number;
};

const MAX_ARCHIVE_PAGES_PER_RUN = 10;

/** Request older private history only while the full archive is open. */
export function useGraveyardHistory(workspace: WorkspaceState | null) {
  const [expanded, setExpanded] = useState(false);
  const [loaded, setLoaded] = useState<History | null>(null);
  const [requestNonce, setRequestNonce] = useState(0);
  // Workspace refreshes can change data rights as well as scan history. Discard the old projection.
  const current = loaded?.workspace === workspace ? loaded : null;
  const hasMore = Boolean(workspace?.scanHistoryHasMore && !current?.complete);
  const failed = Boolean(expanded && hasMore && current?.failed && current.nonce === requestNonce);
  const loading = Boolean(
    expanded &&
      hasMore &&
      (!current || (!current.complete && current.nonce !== requestNonce)),
  );
  const signedOut = workspace === null;

  useEffect(() => {
    if (signedOut) {
      queueMicrotask(() => {
        setExpanded(false);
        setLoaded(null);
      });
    }
  }, [signedOut]);

  useEffect(() => {
    if (!expanded || !workspace || !workspace.scanHistoryHasMore) return;
    if (current && (current.complete || current.nonce === requestNonce)) return;

    const request = new AbortController();
    const olderScans: ScanRun[] = [...(current?.olderScans ?? [])];
    const seen = new Set([
      ...workspace.scans.map((scan) => scan.id),
      ...olderScans.map((scan) => scan.id),
    ]);
    const cursors = new Set<string>();

    async function loadOlder(base: WorkspaceState, startCursor: string | null, nonce: number) {
      let cursor = startCursor;
      let pagesFetched = 0;
      try {
        while (pagesFetched < MAX_ARCHIVE_PAGES_PER_RUN) {
          if (!cursor || cursors.has(cursor)) throw new Error("Invalid scan history cursor.");
          cursors.add(cursor);
          const page = await api<HistoryPage>(
            "/api/x1/workspace?scanBefore=" + encodeURIComponent(cursor),
            undefined,
            { signal: request.signal },
          );
          if (request.signal.aborted) return;
          pagesFetched += 1;
          for (const scan of page.scans) {
            if (seen.has(scan.id)) continue;
            seen.add(scan.id);
            olderScans.push(scan);
          }
          if (!page.scanHistoryHasMore || !page.scanHistoryNextBefore) {
            setLoaded({ workspace: base, olderScans, complete: true, failed: false, nextCursor: null, nonce });
            return;
          }
          cursor = page.scanHistoryNextBefore;
        }
        setLoaded({ workspace: base, olderScans, complete: false, failed: false, nextCursor: cursor, nonce });
      } catch {
        if (!request.signal.aborted) {
          setLoaded({ workspace: base, olderScans, complete: false, failed: true, nextCursor: cursor, nonce });
        }
      }
    }

    const startCursor = current?.nextCursor ?? workspace.scanHistoryNextBefore ?? null;
    void loadOlder(workspace, startCursor, requestNonce);
    return () => request.abort();
  }, [current, expanded, requestNonce, workspace]);

  const scans = useMemo(
    () => (workspace ? [...workspace.scans, ...(current?.olderScans ?? [])] : []),
    [workspace, current],
  );

  return {
    scans,
    expanded,
    setExpanded,
    hasMore,
    loading,
    failed,
    retry: () => setRequestNonce((n) => n + 1),
  };
}
