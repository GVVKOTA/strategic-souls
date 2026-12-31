/**
 * Strategic Souls — Strategy Scan Execution Endpoint.
 * Runs Classic, Advanced (Build / Discover NL-to-AST / Draw), and Watchlist Soul Scans
 * synchronously against real cached IndianAPI Daily Close + Volume data from src/lib/marketData.ts.
 */
import { getAuthenticatedUser } from "../../../../backend/auth/session";
import {
  account,
  database,
  rate,
} from "../../../../database/queries/repository";
import { istCalendarDay } from "../../../../backend/services/research/scan-quota";
import {
  assertAdultConsent,
  body,
  HttpError,
  protectMutation,
} from "../../../../backend/middleware/security";
import {
  ScanActionError,
  cancelMarketScan,
  listActiveMarketScans,
  marketScanStatus,
} from "../../../../backend/services/research/market-scan-jobs";
import {
  captureFrozenSoulMemory,
  runLiveSoulMemoryEvaluation,
} from "../../../../backend/services/research/soul-memory";
import { getScanLineage } from "../../../../backend/services/research/reproducible-research";
import { mutateWorkspace } from "../../../../backend/services/research/workspace";
import {
  compileFormula,
  evaluateScan,
  FormulaError,
  requiredScanBars,
  type ScanReport,
} from "../../../../backend/engines/scan";
import { researchUniverse } from "../../../../backend/services/market-data/data-service";
import { evaluateNifty50PackedScan } from "../../../../backend/services/market-data/nifty50-pack-scan";
import {
  getSectorFilterSymbolSet,
  normalizeSectorFilterKey,
  resolveSectorFilter,
} from "../../../../backend/engines/macro-exposure";
import { getLatestSyncHealth } from "../../../../backend/services/market-data/eod-sync-validator";
import {
  getActiveMarketRegimeFromD1,
  getSilentMoneyRotationFromD1,
  getUserGraveyardForensics,
  loadLatestEodIndicatorsFromD1,
  recordGraveyardDnaVector,
} from "../../../../backend/services/market-data/phase5-edge-service";
import {
  buildSixFactorDnaVector,
  computeNearestMissesFromIndicators,
  computeSetupAlignmentScore,
  SOUL_SCAN_EDUCATIONAL_DISCLAIMER,
  tryEvaluateFastIndicatorScan,
} from "../../../../backend/engines/graveyard-dna";
import {
  buildPublicCacheHeaders,
  withPublicEdgeCache,
} from "../../../../backend/middleware/edge-cache";
import type { Interval } from "../../../../backend/services/market-data/data-types";
import {
  canAccessExchangeMarketData,
  FEATURED_NIFTY50_CACHE_KEY,
  isPublicExchangeRedistributionEnabled,
  readMetaCache,
  writeMetaCache,
} from "../../../../src/lib/marketData";

export const dynamic = "force-dynamic";
const MAX_SCAN_BODY_BYTES = 524_288;
const FEATURED_CACHE_KEY = FEATURED_NIFTY50_CACHE_KEY;
const FEATURED_CACHE_TTL_MS = 120_000;
const PUBLIC_CACHE_HEADERS = buildPublicCacheHeaders(["eod-market"]);

const DAILY_FEATURED_SCANS = Object.freeze([
  {
    id: "ema20-breakout",
    label: "EMA 20 Breakout",
    presetId: "classic-01-close-cross-above-ema20",
    formula: "crossesAbove(close, ema(close, 20))",
  },
  {
    id: "rsi-oversold-30",
    label: "RSI Oversold < 30",
    presetId: "classic-25-rsi14-below-30",
    formula: "rsi(close, 14) < 30",
  },
  {
    id: "volume-surge-15x",
    label: "Volume Surge 1.5x",
    presetId: "classic-11-volume-surge-1-5x",
    formula: "volume >= lag(sma(volume, 20), 1) * 1.5",
  },
  {
    id: "macd-bullish-cross",
    label: "MACD Bullish Cross",
    presetId: "classic-07-macd-bullish-crossover",
    formula: "crossesAbove(macd(close, 12, 26), macdsignal(close, 12, 26, 9))",
  },
]);

function guestRateKey(request: Request): string {
  const ip =
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "guest";
  return `guest-scan:${ip.slice(0, 48)}`;
}

async function computeFeaturedDailyCounts(subject = "guest") {
  const nowMs = Date.now();
  const cached = await readMetaCache<{
    asOf: string;
    universeCount: number;
    items: {
      id: string;
      label: string;
      presetId: string;
      formula: string;
      matched: number;
      eligible: number;
    }[];
  }>(FEATURED_CACHE_KEY);
  if (
    cached &&
    nowMs - cached.updatedAt < FEATURED_CACHE_TTL_MS &&
    cached.value.universeCount > 0
  ) {
    return cached.value;
  }
  const compiledPresets = DAILY_FEATURED_SCANS.map((preset) => ({
    preset,
    rule: compileFormula(preset.formula),
  }));
  const maxMinBars = Math.max(
    ...compiledPresets.map((c) => requiredScanBars(c.rule.ast)),
  );
  const packed = await evaluateNifty50PackedScan(
    compiledPresets.map((c) => c.rule),
    { minimumBars: maxMinBars, includeResults: false },
  );
  if (packed) {
    const items = compiledPresets.map(({ preset }, idx) => {
      const report = packed.reports[idx];
      return {
        id: preset.id,
        label: preset.label,
        presetId: preset.presetId,
        formula: preset.formula,
        matched: report?.matches ?? 0,
        eligible: report?.eligible ?? packed.universeCount,
      };
    });
    const computed = {
      asOf: packed.asOf,
      universeCount: packed.universeCount,
      items,
    };
    await writeMetaCache(
      FEATURED_CACHE_KEY,
      "FEATURED_NIFTY50",
      computed,
      nowMs,
    ).catch(() => {});
    return computed;
  }

  const data = await researchUniverse(
    subject === "guest" ? "public-read" : subject,
    {
      interval: "1d",
      universePreset: "MARKET",
      limit: 50,
      cacheOnly: true,
    },
  );
  const asOf = data.asOf;
  const items = compiledPresets.map(({ preset, rule }) => {
    try {
      const report = evaluateScan(rule, data.datasets, asOf);
      return {
        id: preset.id,
        label: preset.label,
        presetId: preset.presetId,
        formula: preset.formula,
        matched: report.matches,
        eligible: report.eligible,
      };
    } catch {
      return {
        id: preset.id,
        label: preset.label,
        presetId: preset.presetId,
        formula: preset.formula,
        matched: 0,
        eligible: data.datasets.length,
      };
    }
  });
  const computed = { asOf, universeCount: data.datasets.length, items };
  if (data.datasets.length > 0) {
    await writeMetaCache(
      FEATURED_CACHE_KEY,
      "FEATURED_NIFTY50",
      computed,
      nowMs,
    ).catch(() => {});
  }
  return computed;
}

async function buildReconciledSoulMemory(userId: string) {
  await runLiveSoulMemoryEvaluation(userId).catch(() => null);
  const nowMs = Date.now();
  const istDay = istCalendarDay(nowMs);
  const [mem, completedRow] = await Promise.all([
    captureFrozenSoulMemory(userId, nowMs),
    database()
      .prepare(
        `SELECT count(*) AS n FROM x51_scan_reservations
         WHERE subject=? AND state='COMPLETED' AND ist_day=?`,
      )
      .bind(userId, istDay)
      .first<{ n: number }>()
      .catch(() => null),
  ]);
  const completedToday = Number(completedRow?.n ?? 0);
  const reconciledScans = Math.max(mem.scansAnalyzed, completedToday);
  const reconciledStatus =
    mem.status === "BASELINE" && reconciledScans > 0 ? "LEARNING" : mem.status;
  return {
    version: mem.scoreVersion,
    istDay: mem.istDay,
    stateVersion: mem.stateVersion,
    status: reconciledStatus,
    scansAnalyzed: reconciledScans,
    distinctSignals: mem.distinctSignals,
    evaluatedOutcomes: mem.evaluatedOutcomes,
    instrumentsEvaluated: mem.instrumentsEvaluated ?? 0,
    asOfCutoff: mem.asOfCutoff,
    resetsAtUtc: mem.resetsAtUtc,
    resetLabel: "Resets 00:00 IST",
    note: "Point-in-time bounded 0–100 daily research ranking (no look-ahead). Resets at 00:00 IST without modifying your Scan History archive.",
  };
}

async function handle(request: Request): Promise<Response> {
  const traceId = crypto.randomUUID();
  const started = Date.now();
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Scan-Trace-Id": traceId,
  };
  try {
    const searchParams = new URL(request.url).searchParams;
    if (request.method === "GET" && searchParams.get("featured") === "1") {
      await rate(guestRateKey(request) + ":featured", 60, 60_000).catch(
        () => {},
      );
      const maybeUser = await getAuthenticatedUser(request).catch(() => null);
      if (!canAccessExchangeMarketData(Boolean(maybeUser)).allowed) {
        return Response.json(
          {
            ok: true,
            gated: true,
            featured: {
              asOf: new Date().toISOString(),
              universeCount: 0,
              source: "IndianAPI",
              gated: true,
              message:
                "IndianAPI Nifty 50 daily setups are temporarily unavailable.",
              items: [],
            },
          },
          { headers },
        );
      }
      const publicAllowed = isPublicExchangeRedistributionEnabled();
      return await withPublicEdgeCache(
        request,
        {
          tags: ["eod-market"],
          isPrivate: Boolean(maybeUser) && !publicAllowed,
        },
        async () => {
          // prettier-ignore
          const featured = await computeFeaturedDailyCounts(maybeUser?.userId ?? "guest");
          const [syncHealth, regime, rotationMatrix] = await Promise.all([
            (async () => {
              try {
                return await getLatestSyncHealth(database());
              } catch {
                return null;
              }
            })(),
            (async () => {
              try {
                return await getActiveMarketRegimeFromD1(database());
              } catch {
                return null;
              }
            })(),
            (async () => {
              try {
                return await getSilentMoneyRotationFromD1(database());
              } catch {
                return null;
              }
            })(),
          ]);
          const expectedCount = syncHealth?.expectedCount ?? 50;
          const healthPayload = syncHealth
            ? {
                verifiedCount: syncHealth.verifiedCount,
                expectedCount,
                cachedCount: featured.universeCount,
                status: syncHealth.status,
                tradeDate: syncHealth.tradeDate,
                badgeLabel:
                  syncHealth.status === "VERIFIED"
                    ? `${syncHealth.verifiedCount}/${expectedCount} verified · EOD`
                    : `${syncHealth.verifiedCount}/${expectedCount} partial · EOD`,
              }
            : {
                verifiedCount: 0,
                expectedCount,
                cachedCount: featured.universeCount,
                status: "UNVERIFIED" as const,
                tradeDate: null,
                badgeLabel: `${featured.universeCount}/${expectedCount} cached · EOD`,
              };
          return Response.json(
            {
              ok: true,
              regime,
              rotationMatrix,
              featured: {
                ...featured,
                source: "IndianAPI",
                syncHealth: healthPayload,
                regime,
              },
            },
            {
              headers: {
                ...PUBLIC_CACHE_HEADERS,
                "X-Scan-Trace-Id": traceId,
              },
            },
          );
        },
      );
    }

    const user = await getAuthenticatedUser(request);
    if (!user) {
      if (request.method === "POST") {
        protectMutation(request, MAX_SCAN_BODY_BYTES);
        const guestInput = await body(request, MAX_SCAN_BODY_BYTES);
        if (String(guestInput.action ?? "") === "preview-classic") {
          if (!canAccessExchangeMarketData(false).allowed) {
            throw new HttpError(
              401,
              "Sign in to run IndianAPI Soul Scans (public exchange redistribution is disabled on the current plan).",
            );
          }
          await rate(guestRateKey(request) + ":preview", 30, 60_000);
          const rawFormula = String(guestInput.formula ?? "").trim();
          if (!rawFormula || rawFormula.length > 600) {
            throw new HttpError(400, "Enter a valid Classic scan formula.");
          }
          const rawIv = String(guestInput.interval ?? "1d").trim();
          if (["30m", "1h", "3h", "6h"].includes(rawIv)) {
            throw new HttpError(
              400,
              "Intraday scan intervals are unavailable on the current IndianAPI plan. Select Daily (1D).",
            );
          }
          const interval: Interval = "1d";
          let rule;
          try {
            rule = compileFormula(rawFormula);
          } catch (err) {
            throw new HttpError(
              400,
              err instanceof Error
                ? err.message
                : "Enter a valid Classic scan formula.",
            );
          }
          const minBars = requiredScanBars(rule.ast);
          const sectorFilterKey =
            typeof guestInput.sectorFilter === "string" &&
            guestInput.sectorFilter.trim()
              ? normalizeSectorFilterKey(guestInput.sectorFilter)
              : null;
          if (
            typeof guestInput.sectorFilter === "string" &&
            guestInput.sectorFilter.trim() &&
            !sectorFilterKey
          ) {
            throw new HttpError(400, "Choose a supported sector filter.");
          }
          const sectorMeta = resolveSectorFilter(sectorFilterKey);
          const sectorSymbolSet = getSectorFilterSymbolSet(sectorFilterKey);
          const expectedCount = sectorMeta ? sectorMeta.symbols.length : 50;
          const [indicatorSnap, regime] = await Promise.all([
            loadLatestEodIndicatorsFromD1(database()).catch(() => ({
              latestDate: null,
              latestRows: [],
              priorRows: [],
            })),
            getActiveMarketRegimeFromD1(database()).catch(() => null),
          ]);
          const scopedIndicators = sectorSymbolSet
            ? indicatorSnap.latestRows.filter((row) =>
                sectorSymbolSet.has(row.symbol.toUpperCase()),
              )
            : indicatorSnap.latestRows;
          const fastPath =
            scopedIndicators.length > 0
              ? tryEvaluateFastIndicatorScan(rawFormula, scopedIndicators)
              : null;

          let report: ScanReport | null = null;
          let sourceLabel = "IndianAPI Nifty 50";
          let shortCircuited = false;
          if (
            fastPath &&
            scopedIndicators.length >= Math.min(10, expectedCount) &&
            indicatorSnap.latestDate
          ) {
            const matchedSet = new Set(
              fastPath.matchedSymbols.map((s) => s.toUpperCase()),
            );
            const asOfDate = indicatorSnap.latestDate;
            const rows = scopedIndicators.map((ind) => {
              const isMatch = matchedSet.has(ind.symbol.toUpperCase());
              const hasClose =
                ind.close !== null && Number.isFinite(ind.close) && ind.close > 0;
              const status = !hasClose
                ? ("UNKNOWN" as const)
                : isMatch
                  ? ("PASS" as const)
                  : ("FAIL" as const);
              const aboveEma20 =
                hasClose && ind.ema20 !== null && Number.isFinite(ind.ema20)
                  ? ind.close! > ind.ema20
                    ? 1
                    : 0
                  : undefined;
              const changeDirection =
                ind.changePct !== null && Number.isFinite(ind.changePct)
                  ? ind.changePct > 0
                    ? 1
                    : ind.changePct < 0
                      ? -1
                      : 0
                  : undefined;
              return {
                instrumentId: ind.symbol,
                status,
                asOf: ind.tradeDate || asOfDate,
                timestamp: ind.tradeDate || asOfDate,
                latestEventAt: ind.tradeDate || asOfDate,
                source: "D1 EOD Indicators",
                value: ind.close ?? undefined,
                reasons: [
                  status === "UNKNOWN"
                    ? "Insufficient EOD close data to evaluate indicator rule"
                    : isMatch
                      ? "Matched precomputed EOD indicator rule"
                      : "Did not satisfy precomputed EOD indicator rule",
                ],
                metrics: {
                  close: hasClose ? ind.close! : null,
                  prevClose: ind.prevClose,
                  changePct: ind.changePct,
                  open: null,
                  high: null,
                  low: null,
                  volume: ind.volume,
                  volRatio: ind.volRatio20d,
                  rsi14: ind.rsi14,
                  ema20: ind.ema20,
                  aboveEma20: aboveEma20 ?? null,
                  ema50: ind.ema50,
                  aboveEma50:
                    hasClose && ind.ema50 !== null && Number.isFinite(ind.ema50)
                      ? ind.close! > ind.ema50
                        ? 1
                        : 0
                      : null,
                  changeDirection: changeDirection ?? null,
                  sma20: null,
                  sma50: null,
                  distEma20Pct:
                    hasClose && ind.ema20 !== null && ind.ema20 > 0
                      ? Math.round(((ind.close! - ind.ema20) / ind.ema20) * 10000) /
                        100
                      : null,
                  distSma50Pct: null,
                  atr14: ind.atr14,
                  atrPct: ind.atrPct,
                  high20: null,
                  low20: null,
                  rangePosPct: null,
                  hasOhlc: ind.ohlcComplete === 1,
                  barsEvaluated: null,
                },
              };
            });
            rows.sort(
              (a, b) =>
                (a.status === "PASS" ? 0 : a.status === "FAIL" ? 1 : 2) -
                  (b.status === "PASS" ? 0 : b.status === "FAIL" ? 1 : 2) ||
                a.instrumentId.localeCompare(b.instrumentId),
            );
            const matchedCount = rows.filter((r) => r.status === "PASS").length;
            const failedCount = rows.filter((r) => r.status === "FAIL").length;
            const unknownCount = rows.filter((r) => r.status === "UNKNOWN").length;
            report = {
              version: "x1-rule-1",
              formula: rawFormula,
              asOf: asOfDate,
              total: rows.length,
              eligible: rows.length - unknownCount,
              matches: matchedCount,
              failed: failedCount,
              unknown: unknownCount,
              results: rows,
            };
            sourceLabel = sectorMeta
              ? `IndianAPI Nifty 50 · ${sectorMeta.shortLabel} (${rows.length} / ${expectedCount} D1 EOD indicators)`
              : `IndianAPI Nifty 50 (${rows.length} / 50 D1 EOD indicators)`;
            shortCircuited = true;
          }

          if (!report) {
            const packed = await evaluateNifty50PackedScan([rule], {
              minimumBars: minBars,
              ...(sectorSymbolSet ? { allowedSymbols: sectorSymbolSet } : {}),
            });
            report = packed ? packed.reports[0] : null;
            sourceLabel = packed
              ? sectorMeta
                ? `IndianAPI Nifty 50 · ${sectorMeta.shortLabel} (${packed.universeCount} / ${expectedCount} cached NSE stocks)`
                : `IndianAPI Nifty 50 (${packed.universeCount} / 50 cached NSE stocks)`
              : "IndianAPI Nifty 50";
          }
          if (!report) {
            const data = await researchUniverse("public-read", {
              interval,
              universePreset: "MARKET",
              limit: 50,
              formulaDependencies: rule.dependencies,
              traceId,
              cacheOnly: true,
            });
            const filteredDatasets = sectorSymbolSet
              ? data.datasets.filter((d) =>
                  sectorSymbolSet.has(d.instrumentId.toUpperCase()),
                )
              : data.datasets;
            report = evaluateScan(rule, filteredDatasets, data.asOf);
            sourceLabel = sectorMeta
              ? `${data.source} · ${sectorMeta.shortLabel}`
              : data.source;
          }
          // Public read-only Nifty 50 preview: breadth summary + all evaluated rows (<= 50 rows), zero DB writes.
          const evaluatedRows = report.results.filter(
            (r) => r.status === "PASS" || r.status === "FAIL",
          );
          let up = 0,
            down = 0,
            flat = 0,
            aboveEma20 = 0,
            emaTotal = 0,
            rsiSum = 0,
            rsiCount = 0;
          for (const row of evaluatedRows) {
            const m = row.metrics;
            if (!m) continue;
            if (m.changeDirection === 1) up++;
            else if (m.changeDirection === -1) down++;
            else if (m.changeDirection === 0) flat++;
            if (m.aboveEma20 === 1 || m.aboveEma20 === 0) {
              emaTotal++;
              if (m.aboveEma20 === 1) aboveEma20++;
            }
            if (typeof m.rsi14 === "number" && Number.isFinite(m.rsi14)) {
              rsiSum += m.rsi14;
              rsiCount++;
            }
          }
          const nearestMisses =
            report.matches === 0 && scopedIndicators.length > 0
              ? computeNearestMissesFromIndicators(rawFormula, scopedIndicators, 3)
              : [];
          const indicatorBySymbol = new Map(
            scopedIndicators.map((row) => [row.symbol.toUpperCase(), row]),
          );
          const alignmentScores = report.results
            .filter((r) => r.status === "PASS")
            .slice(0, 8)
            .map((r) => {
              const ind = indicatorBySymbol.get(r.instrumentId.toUpperCase());
              if (!ind) return null;
              const vec = buildSixFactorDnaVector(ind);
              const alignment = computeSetupAlignmentScore(
                vec,
                regime?.regimeState ?? null,
              );
              return {
                symbol: ind.symbol,
                sector: ind.sector,
                ...alignment,
              };
            })
            .filter(Boolean);
          return Response.json(
            {
              ok: true,
              preview: true,
              id: `preview-${traceId.slice(0, 12)}`,
              results: { ...report, results: report.results.slice(0, 50) },
              breadth: {
                up,
                down,
                flat,
                aboveEma20,
                emaTotal,
                avgRsi:
                  rsiCount > 0
                    ? Math.round((rsiSum / rsiCount) * 10) / 10
                    : null,
              },
              source: sourceLabel,
              regime,
              fastPath: fastPath
                ? {
                    matched: fastPath.matchedSymbols.length,
                    evaluated: fastPath.evaluatedCount,
                    durationMs: fastPath.durationMs,
                    tradeDate: indicatorSnap.latestDate,
                    shortCircuited,
                  }
                : null,
              nearestMisses,
              alignmentScores,
              disclaimer: SOUL_SCAN_EDUCATIONAL_DISCLAIMER,
            },
            { headers },
          );
        }
      }
      throw new HttpError(401, "Sign in to run Soul Scans.");
    }
    await rate(user.userId + ":x51-scan-req", 90, 60_000);
    const clientIp =
      request.headers.get("cf-connecting-ip") ??
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      "";
    if (clientIp) {
      await rate(`scan-ip:${clientIp.slice(0, 48)}`, 60, 60_000);
    }
    const current = await account(user.userId);
    assertAdultConsent(
      !!current &&
        current.adult_confirmed === 1 &&
        current.consent_version === "2026-11-14-v4",
    );
    if (request.method === "GET") {
      const jobId = searchParams.get("jobId");
      if (jobId) {
        return Response.json(await marketScanStatus(user.userId, jobId, true), {
          headers,
        });
      }
      const lineageScanId = searchParams.get("lineage");
      if (lineageScanId && /^[a-zA-Z0-9_-]{8,80}$/.test(lineageScanId)) {
        return Response.json(await getScanLineage(user.userId, lineageScanId), {
          headers,
        });
      }
      if (searchParams.get("soulMemory") === "1") {
        const soulMemory = await buildReconciledSoulMemory(user.userId);
        return Response.json({ soulMemory }, { headers });
      }
      if (searchParams.get("forensics") === "1") {
        const db = database();
        const [regime, forensics] = await Promise.all([
          getActiveMarketRegimeFromD1(db).catch(() => null),
          getUserGraveyardForensics(db, user.userId).catch(() => null),
        ]);
        return Response.json(
          {
            ok: true,
            regime,
            biasMirror: forensics?.biasMirror ?? null,
            ghostTwins: forensics?.ghostTwins ?? [],
            disclaimer: SOUL_SCAN_EDUCATIONAL_DISCLAIMER,
          },
          { headers },
        );
      }
      const [jobs, soulMemory] = await Promise.all([
        listActiveMarketScans(user.userId),
        buildReconciledSoulMemory(user.userId),
      ]);
      return Response.json({ jobs, soulMemory }, { headers });
    }

    protectMutation(request, MAX_SCAN_BODY_BYTES);
    const input = await body(request, MAX_SCAN_BODY_BYTES);
    const action = String(input.action ?? "");
    if (
      ![
        "preflight-scan",
        "run-scan",
        "parse-discover",
        "run-draw-scan",
        "cancel",
        "run-watchlist-scan",
        "run-watchlist-draw",
      ].includes(action)
    ) {
      throw new HttpError(400, "Unsupported strategy scan action.");
    }
    if (action === "cancel") {
      return Response.json(await cancelMarketScan(user.userId, input.jobId), {
        headers,
      });
    }

    if (
      input.universePreset === "NIFTY_500" ||
      input.universe === "NIFTY_500"
    ) {
      throw new HttpError(
        400,
        "NIFTY_500 universe is not available on the current IndianAPI plan. Select Nifty 50 (MARKET) or My Watchlist.",
      );
    }

    const normalizedInput: Record<string, unknown> =
      action === "run-watchlist-scan" || action === "run-watchlist-draw"
        ? {
            ...input,
            action:
              action === "run-watchlist-scan" ? "run-scan" : "run-draw-scan",
            universe: "CONNECTED_MARKETS",
            universePreset: "MY_WATCHLIST",
          }
        : input.universePreset === "NIFTY_50" ||
            input.universe === "NIFTY_50"
          ? {
              ...input,
              universe: "CONNECTED_MARKETS",
              universePreset: "MARKET",
            }
          : input;

    const result = await mutateWorkspace(user.userId, normalizedInput, traceId);
    let phase5Enrichment: Record<string, unknown> = {};
    if (
      action === "run-scan" ||
      action === "run-watchlist-scan" ||
      action === "run-draw-scan" ||
      action === "run-watchlist-draw"
    ) {
      try {
        const db = database();
        const [indicatorSnap, regime] = await Promise.all([
          loadLatestEodIndicatorsFromD1(db),
          getActiveMarketRegimeFromD1(db),
        ]);
        const rawFormula = String(normalizedInput.formula ?? "").trim();
        const secKey =
          typeof normalizedInput.sectorFilter === "string" &&
          normalizedInput.sectorFilter.trim()
            ? normalizeSectorFilterKey(normalizedInput.sectorFilter)
            : null;
        const secSet = getSectorFilterSymbolSet(secKey);
        const scopedIndicators = secSet
          ? indicatorSnap.latestRows.filter((row) =>
              secSet.has(row.symbol.toUpperCase()),
            )
          : indicatorSnap.latestRows;
        const fastPath =
          rawFormula && scopedIndicators.length > 0
            ? tryEvaluateFastIndicatorScan(rawFormula, scopedIndicators)
            : null;
        const resObj = result as Record<string, unknown>;
        const scanReport = resObj.results as
          | {
              matches?: number;
              results?: { instrumentId?: string; status?: string }[];
            }
          | undefined;
        const passRows = Array.isArray(scanReport?.results)
          ? scanReport.results.filter((r) => r.status === "PASS")
          : [];
        const nearestMisses =
          (scanReport?.matches ?? passRows.length) === 0 &&
          rawFormula &&
          scopedIndicators.length > 0
            ? computeNearestMissesFromIndicators(rawFormula, scopedIndicators, 3)
            : [];
        const indBySym = new Map(
          scopedIndicators.map((row) => [row.symbol.toUpperCase(), row]),
        );
        const alignmentScores = passRows
          .slice(0, 8)
          .map((r) => {
            const sym = String(r.instrumentId ?? "").toUpperCase();
            const ind = indBySym.get(sym);
            if (!ind) return null;
            const vec = buildSixFactorDnaVector(ind);
            const alignment = computeSetupAlignmentScore(
              vec,
              regime.regimeState,
            );
            return {
              symbol: ind.symbol,
              sector: ind.sector,
              ...alignment,
            };
          })
          .filter(Boolean);

        const topPassSym = passRows[0]?.instrumentId
          ? String(passRows[0].instrumentId).toUpperCase()
          : null;
        const topIndicator = topPassSym ? (indBySym.get(topPassSym) ?? null) : null;
        const scanId =
          typeof resObj.id === "string" && resObj.id ? resObj.id : null;
        if (scanId && topIndicator) {
          const vec = buildSixFactorDnaVector(topIndicator);
          const align = computeSetupAlignmentScore(vec, regime.regimeState);
          await recordGraveyardDnaVector(db, {
            scanId,
            userId: user.userId,
            symbol: topIndicator.symbol,
            sector: topIndicator.sector,
            scanDate: topIndicator.tradeDate,
            regimeState: regime.regimeState ?? "CHOP",
            vector: vec,
            alignmentScore: align.score,
          });
        }
        const forensics = await getUserGraveyardForensics(db, user.userId, {
          queryIndicator: topIndicator,
          excludeScanId: scanId ?? undefined,
          currentRegime: regime.regimeState,
        });
        phase5Enrichment = {
          regime,
          fastPath: fastPath
            ? {
                matched: fastPath.matchedSymbols.length,
                evaluated: fastPath.evaluatedCount,
                durationMs: fastPath.durationMs,
                tradeDate: indicatorSnap.latestDate,
              }
            : null,
          nearestMisses,
          alignmentScores,
          ghostTwins: forensics.ghostTwins,
          biasMirror: forensics.biasMirror,
          disclaimer: SOUL_SCAN_EDUCATIONAL_DISCLAIMER,
        };
      } catch {
        // Non-blocking Phase 5 enrichment
      }
    }
    console.info({
      event: "soul_scan_request",
      traceId,
      action,
      status: 200,
      durationMs: Date.now() - started,
    });
    return Response.json(
      { ok: true, ...result, ...phase5Enrichment },
      { headers },
    );
  } catch (err) {
    const status =
      err instanceof HttpError
        ? err.status
        : err instanceof FormulaError
          ? 400
          : 503;
    const errorCode =
      err instanceof ScanActionError ? err.errorCode : undefined;
    const retryable =
      err instanceof ScanActionError ? err.retryable : status >= 500;
    const details = err instanceof ScanActionError ? err.details : undefined;
    console.warn({
      event: "soul_scan_request",
      traceId,
      status,
      errorCode,
      durationMs: Date.now() - started,
    });
    return Response.json(
      {
        error:
          err instanceof HttpError || err instanceof FormulaError
            ? err.message
            : "Strategy scan unavailable. Retry with the same request to confirm its result.",
        ...(errorCode ? { errorCode } : {}),
        retryable,
        traceId,
        ...(details ? { details } : {}),
      },
      { status, headers },
    );
  }
}

export const GET = handle;
export const POST = handle;
