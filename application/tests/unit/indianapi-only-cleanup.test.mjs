/**
 * Strategic Souls — Section 6A IndianAPI-Only Architecture, Quota Safety,
 * Honest Close-Only Degradation, Cache Isolation & Live UX Quirk Regression Suite.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { webcrypto, randomUUID } from "node:crypto";
import ts from "typescript";
import { appRoot, d1MigrationsDir } from "../helpers/paths.mjs";

function walkSourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === ".next" ||
      entry.name === "dist"
    )
      continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkSourceFiles(full, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function createIsolatedMarketHarness(envOverrides = {}, customFetch = null) {
  let clockMs = Date.parse("2026-12-23T11:30:00.000Z"); // Wed 17:00 IST (NSE trading day post-close)
  class MutableClock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [clockMs]));
    }
    static now() {
      return clockMs;
    }
  }

  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON;");
  for (const file of readdirSync(d1MigrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    sql.exec(readFileSync(resolve(d1MigrationsDir, file), "utf8"));
  }

  class Statement {
    constructor(query, args = []) {
      this.query = query;
      this.args = args;
    }
    bind(...args) {
      return new Statement(this.query, args);
    }
    async first(col) {
      const row = sql.prepare(this.query).get(...this.args);
      if (!row) return null;
      return col ? (row[col] ?? null) : row;
    }
    async all() {
      return {
        results: sql.prepare(this.query).all(...this.args),
        success: true,
      };
    }
    execute() {
      const r = sql.prepare(this.query).run(...this.args);
      return { success: true, meta: { changes: Number(r.changes ?? 0) } };
    }
    async run() {
      return this.execute();
    }
  }

  const DB = {
    prepare: (q) => new Statement(q),
    async batch(stmts) {
      sql.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.execute());
        sql.exec("COMMIT");
        return out;
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
    },
  };

  const env = {
    DB,
    INDIA_API_KEY: "FIXTURE_INDIANAPI_TEST_KEY_99999",
    INDIA_API_HOST: "stock.indianapi.in",
    MARKET_DATA_MODE: "private",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "false",
    ...envOverrides,
  };

  const fetchCalls = [];
  const fetcher = async (url, init) => {
    fetchCalls.push({ url: String(url), init });
    if (customFetch) return customFetch(url, init);
    return new Response(JSON.stringify({ detail: "Not found" }), {
      status: 404,
    });
  };

  const context = vm.createContext({
    console,
    Date: MutableClock,
    Intl,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    Request,
    Response,
    Headers,
    AbortController,
    setTimeout,
    clearTimeout,
    crypto: {
      subtle: webcrypto.subtle,
      randomUUID,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
    },
    fetch: fetcher,
  });

  const modules = new Map();
  function synthetic(id, values) {
    return new vm.SyntheticModule(
      Object.keys(values),
      function () {
        for (const [k, v] of Object.entries(values)) this.setExport(k, v);
      },
      { context, identifier: id },
    );
  }
  function resolveSpec(spec, from) {
    if (spec === "cloudflare:workers") return "cloudflare:workers";
    const base = resolve(dirname(from), spec);
    for (const c of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.js`,
      `${base}/index.ts`,
    ]) {
      if (existsSync(c)) return c.replaceAll("\\", "/");
    }
    throw new Error(`Cannot resolve ${spec} from ${from}`);
  }
  function moduleFor(file) {
    if (modules.has(file)) return modules.get(file);
    let m;
    if (file === "cloudflare:workers") {
      m = synthetic(file, { env });
    } else if (file.endsWith("/database/queries/repository.ts")) {
      m = synthetic(file, { database: () => DB, rate: async () => {} });
    } else {
      const code = ts.transpileModule(readFileSync(file, "utf8"), {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
        },
      }).outputText;
      m = new vm.SourceTextModule(code, { context, identifier: file });
    }
    modules.set(file, m);
    return m;
  }
  async function load(relPath) {
    const abs = resolve(appRoot, relPath).replaceAll("\\", "/");
    const m = moduleFor(abs);
    if (m.status === "unlinked") {
      await m.link((spec, parent) =>
        moduleFor(resolveSpec(spec, parent.identifier)),
      );
    }
    if (m.status === "linked") await m.evaluate();
    return m.namespace;
  }

  return {
    sql,
    env,
    fetchCalls,
    load,
    setClockMs: (ms) => {
      clockMs = ms;
    },
  };
}

function makeIndianHistoryResponse(count = 65, base = 3500, step = 4) {
  const days = [];
  let cur = Date.parse("2026-12-22T10:00:00.000Z");
  while (days.length < count) {
    const d = new Date(cur);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6)
      days.push(d.toISOString().slice(0, 10));
    cur -= 86_400_000;
  }
  days.reverse();
  return new Response(
    JSON.stringify({
      datasets: [
        {
          metric: "Price",
          label: "Price on NSE",
          values: days.map((d, i) => [d, (base + i * step).toFixed(2)]),
          meta: { is_weekly: false },
        },
        {
          metric: "Volume",
          label: "Volume",
          values: days.map((d, i) => [d, 1_000_000 + i * 20_000]),
          meta: { is_weekly: false },
        },
      ],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

test("Section 2/3 Static Audit: zero retired providers, broker adapters, dead env vars, or Supabase/pglite in active runtime code", () => {
  const forbiddenPatterns = [
    /finance\.yahoo\.com/i,
    /\byahooSymbol\b/,
    /\byahooRangeForStartDate\b/,
    /\bBHARATSTOCK_API_KEY\b/,
    /\bEODHD_API_KEY\b/,
    /\bX2_TRUEDATA_BEARER_TOKEN\b/,
    /\bMARKET_DATA_API_KEY\b/,
    /\bMARKET_DATA_PROVIDER\b/,
    /\bMARKET_ADAPTER_AUTH_TOKEN\b/,
    /\bENABLE_PRIVATE_BROKER_DATA\b/,
    /\bMARKET_DATA_ADAPTER\b/,
    /universal-gateway/,
    /market-data\/angelone\//,
    /@electric-sql\/pglite/,
    /\btruedata\b/i,
    /\beodhd\b/i,
    /\bbharatstock\b/i,
  ];

  for (const folder of ["app", "backend", "frontend", "src"]) {
    const dir = resolve(appRoot, folder);
    for (const file of walkSourceFiles(dir)) {
      const content = readFileSync(file, "utf8");
      for (const rx of forbiddenPatterns) {
        assert.equal(
          rx.test(content),
          false,
          `Retired provider/config reference ${rx} found in active runtime file: ${file}`,
        );
      }
    }
  }

  // Confirm deleted directories & files are gone
  for (const dead of [
    "backend/services/market-data/angelone",
    "backend/services/market-data/universal-gateway.ts",
    "backend/services/v3/supabase.ts",
    "backend/services/v3/model.ts",
    "backend/services/v3/scan-presets.ts",
    "backend/services/legacy",
    "frontend/features/legacy",
    "app/api/v3",
    "app/api/markets",
    "app/legacy",
  ]) {
    assert.equal(
      existsSync(resolve(appRoot, dead)),
      false,
      `Dead path ${dead} must remain deleted`,
    );
  }
});

test("Section 3/4 Cache Isolation: legacy Yahoo D1 cache rows are NEVER read or relabeled as IndianAPI", async () => {
  const h = createIsolatedMarketHarness();
  const now = Date.parse("2026-12-23T11:30:00.000Z");

  // Seed legacy Yahoo-keyed rows into market_data_cache
  h.sql
    .prepare(
      `INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      "ohlcv:v2:NSE:TCS:1d",
      "ohlcv",
      "NSE:TCS",
      JSON.stringify({ bars: [{ date: "2026-12-22", close: 4200 }] }),
      now,
    );
  h.sql
    .prepare(
      `INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      "quote:v2:NSE:TCS",
      "quote",
      "NSE:TCS",
      JSON.stringify({ price: 4200 }),
      now,
    );
  h.sql
    .prepare(
      `INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      "meta:nifty500_pack_short:0",
      "ohlcv",
      "PACK",
      JSON.stringify({ entries: { "NSE:TCS": [] } }),
      now,
    );

  const md = await h.load("src/lib/marketData.ts");
  const sh = await h.load("backend/services/market-data/shared-history.ts");

  const status = await md.getNifty50CacheStatus(now);
  assert.equal(
    status.cachedTotal,
    0,
    "Legacy Yahoo rows must NEVER count toward IndianAPI Nifty 50 coverage",
  );

  const hist = await md.getHistoricalOHLCV("NSE:TCS", "1d", {
    cacheOnly: true,
  });
  assert.equal(
    hist,
    null,
    "cacheOnly IndianAPI lookup must ignore legacy ohlcv:v2:* Yahoo rows",
  );

  const readiness = await sh.sharedUniverseReadiness(now);
  assert.equal(
    readiness.status,
    "WARMING",
    "Empty IndianAPI cache must never falsely report READY",
  );
  assert.equal(readiness.coverage.fetched, 0);
});

test("Section 4/5A Honest Close-Only Degradation: zero OHLC synthesis, OHLC rules UNKNOWN, volume-absent score re-normalizes cleanly", async () => {
  const h = createIsolatedMarketHarness({}, async (url) => {
    if (String(url).includes("/historical_data"))
      return makeIndianHistoryResponse(65);
    return new Response("{}", { status: 404 });
  });
  const md = await h.load("src/lib/marketData.ts");
  const scan = await h.load("backend/engines/scan.ts");
  const score = await h.load("backend/engines/signal-score.ts");

  const hist = await md.getHistoricalOHLCV("NSE:TCS", "1d");
  assert.ok(hist && hist.bars.length === 65);
  assert.equal(hist.hasOhlc, false);
  assert.equal(hist.lineage.provider, "indianapi");
  assert.equal(hist.lineage.hasOhlc, false);
  assert.ok(
    hist.bars.every(
      (b) => b.open === null && b.high === null && b.low === null,
    ),
  );

  // Scan engine detects OHLC-requiring rules and marks close-only datasets UNKNOWN ("Requires OHLC data")
  assert.equal(
    scan.formulaRequiresOhlc(scan.compileFormula("atr(14) > 5").ast),
    true,
  );
  assert.equal(
    scan.formulaRequiresOhlc(scan.compileFormula("close > sma(close, 20)").ast),
    false,
  );

  const closeOnlyDataset = {
    instrumentId: "NSE:TCS",
    currency: "INR",
    source: "IndianAPI",
    permitted: true,
    frequency: "DAILY_CLOSE",
    observations: hist.bars.map((b) => ({
      eventAt: b.timestampUTC,
      knownAt: hist.retrievedAtUTC,
      close: b.close,
      volume: b.volume ?? undefined,
    })),
  };

  const atrReport = scan.evaluateScan(
    scan.compileFormula("atr(14) > 1"),
    [closeOnlyDataset],
    hist.retrievedAtUTC,
  );
  assert.equal(atrReport.results[0].status, "UNKNOWN");
  assert.ok(
    atrReport.results[0].reasons.some((r) => /Requires OHLC data/i.test(r)),
  );

  const closeReport = scan.evaluateScan(
    scan.compileFormula("close > sma(close, 20)"),
    [closeOnlyDataset],
    hist.retrievedAtUTC,
  );
  assert.equal(closeReport.results[0].status, "PASS");
  assert.equal(closeReport.results[0].metrics.hasOhlc, false);

  // Volume-absent signal score re-normalizes weights cleanly with zero NaN
  const analysis = score.computeSignalAnalysis({
    instrumentId: "NSE:TCS",
    status: "PASS",
    metrics: {
      close: 3756,
      sma20: 3680,
      ema20: 3695,
      rsi14: 61,
      volRatio: null,
      volume: null,
      high20: 3756,
      low20: 3580,
      rangePosPct: 100,
      change1dPct: 0.4,
      hasOhlc: false,
      barsEvaluated: 65,
    },
  });
  assert.ok(
    Number.isFinite(analysis.score) &&
      analysis.score >= 0 &&
      analysis.score <= 100,
  );
  assert.equal(analysis.breakdown.volumeRenormalized, true);
});

test("Section 4B Quota Safety Floor, Immediate Circuit Breaker (429/402/403), Single-Flight Dedup, and NSE Holiday Skip", async () => {
  let fetchDelayMs = 15;
  let forceStatus = 200;
  const h = createIsolatedMarketHarness(
    { INDIANAPI_CREDIT_BUDGET: "500", INDIANAPI_CREDIT_SAFETY_FLOOR: "75" },
    async (url) => {
      if (fetchDelayMs > 0)
        await new Promise((r) => setTimeout(r, fetchDelayMs));
      if (forceStatus !== 200)
        return new Response("rate limit", { status: forceStatus });
      if (String(url).includes("/historical_data"))
        return makeIndianHistoryResponse(65);
      return new Response("{}", { status: 404 });
    },
  );
  const md = await h.load("src/lib/marketData.ts");

  // 1. Single-flight deduplication: 10 concurrent calls for NSE:TCS -> strictly 1 upstream fetch
  const parallel = await Promise.all(
    Array.from({ length: 10 }, () => md.getHistoricalOHLCV("NSE:TCS", "1d")),
  );
  assert.ok(parallel.every((r) => r && r.bars.length === 65));
  assert.equal(
    h.fetchCalls.length,
    1,
    "10 concurrent calls must deduplicate into 1 single-flight fetch",
  );

  // 2. Hard safety floor: at <= 75 estimated credits remaining, BOTH background warm AND interactive calls are blocked
  const nearFloorState = {
    ...(await md.getIndianApiUsageState()),
    callsMade: 425,
    estimatedRemaining: 75,
    safetyFloorRemaining: 75,
  };
  assert.equal(
    md.evaluateQuotaGuard(nearFloorState, "background_warm").allowed,
    false,
  );
  assert.equal(
    md.evaluateQuotaGuard(nearFloorState, "background_warm").reasonCode,
    "QUOTA_FLOOR_REACHED",
  );
  assert.equal(
    md.evaluateQuotaGuard(nearFloorState, "interactive").allowed,
    false,
  );
  assert.equal(
    md.evaluateQuotaGuard(nearFloorState, "interactive").reasonCode,
    "QUOTA_FLOOR_REACHED",
  );

  // 3. Immediate circuit breaker on HTTP 429 persisted to D1: blocks follow-up fetch with 0 upstream calls
  fetchDelayMs = 0;
  forceStatus = 429;
  const failed = await md.getHistoricalOHLCV("NSE:INFY", "1d");
  assert.equal(failed, null);
  const callsAfter429 = h.fetchCalls.length;
  const stateAfter429 = await md.getIndianApiUsageState();
  assert.equal(
    stateAfter429.circuitOpen,
    true,
    "HTTP 429 must immediately open D1-persisted circuit breaker",
  );
  assert.equal(stateAfter429.lastHttpStatus, 429);

  // Subsequent fetch while circuit open makes ZERO upstream requests
  forceStatus = 200;
  const blocked = await md.getHistoricalOHLCV("NSE:RELIANCE", "1d");
  assert.equal(blocked, null);
  assert.equal(
    h.fetchCalls.length,
    callsAfter429,
    "Open circuit breaker must block follow-up upstream calls",
  );

  // 4. NSE Holiday (Christmas 2026-12-25) & Weekend (Saturday 2026-12-26) skip background warm when cache is already populated & fresh
  const fullIds = md.NIFTY_50_IDS;
  for (const id of fullIds) {
    h.sql
      .prepare(
        `INSERT OR REPLACE INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, 'ohlcv', ?, ?, ?)`,
      )
      .run(
        `indianapi:history:${id}:1d`,
        id,
        JSON.stringify({
          lineage: { provider: "indianapi", latestBarDate: "2026-12-24" },
          bars: [{ date: "2026-12-24", close: 100 }],
        }),
        Date.parse("2026-12-25T05:00:00.000Z"),
      );
  }
  const christmasWarm = await md.warmNifty50DailyBatch({
    batchSize: 5,
    nowMs: Date.parse("2026-12-25T06:00:00.000Z"),
  });
  assert.equal(christmasWarm.skipped, true);
  assert.equal(christmasWarm.warmed, 0);
  assert.match(
    christmasWarm.skipReason ?? "",
    /holiday|closed|non-trading|fresh/i,
  );

  const weekendWarm = await md.warmNifty50DailyBatch({
    batchSize: 5,
    nowMs: Date.parse("2026-12-26T06:00:00.000Z"),
  });
  assert.equal(weekendWarm.skipped, true);
  assert.equal(weekendWarm.warmed, 0);
  assert.equal(
    h.fetchCalls.length,
    callsAfter429,
    "Holiday/weekend skips must spend 0 IndianAPI credits",
  );
});

test("Global D1 Refresh Lock & Strict Cache-Only Scans prevent duplicate upstream calls", async () => {
  const h = createIsolatedMarketHarness(
    {
      MARKET_DATA_MODE: "public_licensed",
      ENABLE_PUBLIC_EXCHANGE_QUOTES: "true",
    },
    async (url) => {
      await new Promise((r) => setTimeout(r, 25));
      if (String(url).includes("/historical_data"))
        return makeIndianHistoryResponse(65);
      if (String(url).includes("/commodities"))
        return new Response(JSON.stringify({ commodities: [] }), {
          status: 200,
        });
      return new Response("{}", { status: 404 });
    },
  );
  const md = await h.load("src/lib/marketData.ts");

  // 1. Atomic D1 lock: 2 concurrent warmNifty50DailyBatch calls -> exactly 1 runs, 1 skips cleanly
  const [a, b] = await Promise.all([
    md.warmNifty50DailyBatch({
      batchSize: 2,
      concurrency: 1,
      ignoreMarketCalendar: true,
      includeMcx: false,
    }),
    md.warmNifty50DailyBatch({
      batchSize: 2,
      concurrency: 1,
      ignoreMarketCalendar: true,
      includeMcx: false,
    }),
  ]);
  const skippedCount = [a, b].filter(
    (r) => r.skipped && /lock/i.test(r.skipReason ?? ""),
  ).length;
  assert.equal(
    skippedCount,
    1,
    "Second concurrent warm must skip via global D1 lock",
  );
  assert.equal(
    h.fetchCalls.length,
    2,
    "Locked concurrent batch must perform strictly 1 batch (2 calls)",
  );

  // 2. getStarterScanOHLCV defaults strictly to cacheOnly: true (zero upstream calls!)
  const beforeScanCalls = h.fetchCalls.length;
  const rows = await md.getStarterScanOHLCV(
    ["NSE:RELIANCE", "NSE:TCS", "NSE:UNWARMED_XYZ"],
    "1d",
  );
  assert.ok(Array.isArray(rows));
  assert.equal(
    h.fetchCalls.length,
    beforeScanCalls,
    "Scan reads must NEVER trigger upstream IndianAPI calls",
  );

  // 3. No X2_OWNER_SUBJECT / isDataOwner / isOwnerSubject in active runtime code
  const ownerRx =
    /\b(?:X2_OWNER_SUBJECT|isDataOwner|requireDataOwner|isOwnerSubject)\b/;
  for (const folder of ["app", "backend", "frontend", "src"]) {
    for (const file of walkSourceFiles(resolve(appRoot, folder))) {
      assert.equal(
        ownerRx.test(readFileSync(file, "utf8")),
        false,
        `Owner lock left in ${file}`,
      );
    }
  }
});

test("Bulletproof scan math: null volume, flat 20-bar range, single bar, division by zero produce zero NaN/Infinity", async () => {
  const h = createIsolatedMarketHarness();
  const scan = await h.load("backend/engines/scan.ts");
  const score = await h.load("backend/engines/signal-score.ts");

  const flatBars = Array.from({ length: 25 }, (_, i) => ({
    eventAt: `2026-11-${String((i % 28) + 1).padStart(2, "0")}T10:00:00.000Z`,
    knownAt: "2026-12-01T10:00:00.000Z",
    close: 100,
    volume: null,
  }));
  const metrics = scan.computeScanMetrics(flatBars);
  assert.equal(metrics.rangePosPct, 50);
  for (const [k, v] of Object.entries(metrics)) {
    if (typeof v === "number")
      assert.ok(Number.isFinite(v), `Metric ${k} must be finite, got ${v}`);
  }
  const singleBar = scan.computeScanMetrics([flatBars[0]]);
  assert.equal(singleBar.changePct, null);
  assert.equal(singleBar.rsi14, null);
  assert.equal(singleBar.rangePosPct, null);

  const divZero = scan.evaluateScan(
    scan.compileFormula("close / (close - close) > 1"),
    [
      {
        instrumentId: "NSE:TCS",
        source: "IndianAPI",
        permitted: true,
        observations: flatBars,
      },
    ],
    "2026-12-02T10:00:00.000Z",
  );
  assert.equal(divZero.results[0].status, "UNKNOWN");

  const analysis = score.computeSignalAnalysis(
    { close: 100, high20: 100, low20: 100, volRatio: null, rsi14: 50 },
    "close > 0",
  );
  assert.ok(
    Number.isFinite(analysis.score) &&
      analysis.score >= 0 &&
      analysis.score <= 100,
  );
});

test("Section 5A/5B Rights Gating & Both Live UX Quirk Fixes (Scroll Reset + Classic->Advanced Handoff)", async () => {
  const h = createIsolatedMarketHarness();
  const md = await h.load("src/lib/marketData.ts");

  assert.equal(
    md.canAccessExchangeMarketData(false).allowed,
    false,
    "Guests blocked when ENABLE_PUBLIC_EXCHANGE_QUOTES=false",
  );
  assert.equal(
    md.canAccessExchangeMarketData(true).allowed,
    true,
    "Signed-in users allowed",
  );
  assert.equal(
    md.canAccessExchangeMarketData(false, {
      MARKET_DATA_MODE: "public_licensed",
      ENABLE_PUBLIC_EXCHANGE_QUOTES: "true",
    }).allowed,
    true,
  );

  // Quirk 1: Top-level navigation resets scroll to top (0, 0)
  const shellSrc = readFileSync(
    resolve(appRoot, "frontend/components/workspace/workspace.tsx"),
    "utf8",
  );
  assert.match(
    shellSrc,
    /window\.scrollTo\(\{?\s*top:\s*0|window\.scrollTo\(0,\s*0\)/,
  );
  assert.match(
    shellSrc,
    /\[\s*view,\s*globalView,[\s\S]*?strategyPanel,[\s\S]*?communityTab,?\s*\]/,
  );

  // Quirk 2 & DSL typing safety: incomplete formulas return null cleanly without throwing
  const researchMod = await h.load("backend/services/research/research.ts");
  assert.equal(researchMod.treeFromFormula("a"), null);
  assert.equal(researchMod.treeFromFormula("atr("), null);
  assert.equal(researchMod.treeFromFormula("atr(14) > "), null);

  // Quirk 2: Classic -> Advanced tab handoff carries exact active Classic formula, tree & name
  const stratSrc = readFileSync(
    resolve(appRoot, "frontend/features/strategy/workspace.tsx"),
    "utf8",
  );
  const scopeBarSrc = readFileSync(
    resolve(appRoot, "frontend/features/strategy/strategy-scope-bar.tsx"),
    "utf8",
  );
  assert.match(
    stratSrc,
    /const switchingFromClassic = scanTier === "CLASSIC" && nextTier === "ADVANCED"/,
  );
  assert.match(stratSrc, /setAdvancedFormula\(targetFormula\)/);
  assert.match(scopeBarSrc, /Daily \(1D\) on current plan/);
  assert.match(stratSrc, /Requires OHLC data/);

  // Asset terminal forces Daily Close line mode when OHLC candles are absent
  const assetSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/asset-terminal.tsx"),
    "utf8",
  );
  const scoreSrc = readFileSync(
    resolve(appRoot, "backend/engines/signal-score.ts"),
    "utf8",
  );
  assert.match(assetSrc, /Daily Close/);
  assert.match(assetSrc, /Requires OHLC data/);
  assert.match(assetSrc, /techSnapshot\.range20d\.title/);
  assert.match(scoreSrc, /20D Close Range/);
});
