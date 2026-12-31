/**
 * Strategic Souls — Phase 1 Regression Suite (Performance, Edge Caching & EOD Data Integrity).
 * Verifies 1.1 Edge Caching + D1 batch(), 1.2 Zero Overview Iframes & 2D-default Globe,
 * 1.3 SWR Tab Switching & Accurate Labels, and 1.4 Precomputed eod_indicators, Post-EOD
 * Completeness Validator, 50/50 Pulse Denominator Fix, Calendar Cron & /api/health Diagnostics.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { webcrypto, randomUUID } from "node:crypto";
import ts from "typescript";
import { appRoot, d1MigrationsDir } from "../helpers/paths.mjs";

function createInMemoryEdgeCache() {
  const store = new Map();
  return {
    store,
    async match(req) {
      const key = typeof req === "string" ? req : req.url;
      const hit = store.get(key);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      const key = typeof req === "string" ? req : req.url;
      store.set(key, res.clone());
    },
    async delete(req) {
      const key = typeof req === "string" ? req : req.url;
      return store.delete(key);
    },
  };
}

function createPhase1Harness(envOverrides = {}) {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON;");
  for (const file of readdirSync(d1MigrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    sql.exec(readFileSync(resolve(d1MigrationsDir, file), "utf8"));
  }
  let batchCalls = 0;
  let singleQueryCalls = 0;
  class Statement {
    constructor(query, args = []) {
      this.query = query;
      this.args = args;
    }
    bind(...args) {
      return new Statement(this.query, args);
    }
    async first(col) {
      singleQueryCalls++;
      const row = sql.prepare(this.query).get(...this.args);
      if (!row) return null;
      return col ? (row[col] ?? null) : row;
    }
    async all() {
      singleQueryCalls++;
      return {
        results: sql.prepare(this.query).all(...this.args),
        success: true,
      };
    }
    async run() {
      singleQueryCalls++;
      const r = sql.prepare(this.query).run(...this.args);
      return { success: true, meta: { changes: Number(r.changes ?? 0) } };
    }
    execSyncForBatch() {
      const trimmed = this.query.trim().toUpperCase();
      if (trimmed.startsWith("SELECT")) {
        return {
          results: sql.prepare(this.query).all(...this.args),
          success: true,
        };
      }
      const r = sql.prepare(this.query).run(...this.args);
      return {
        results: [],
        success: true,
        meta: { changes: Number(r.changes ?? 0) },
      };
    }
  }
  const DB = {
    prepare: (q) => new Statement(q),
    async batch(stmts) {
      batchCalls++;
      sql.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.execSyncForBatch());
        sql.exec("COMMIT");
        return out;
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
    },
  };
  const edgeCache = createInMemoryEdgeCache();
  let currentUser = null;
  const env = {
    DB,
    INDIA_API_KEY: "FIXTURE_PHASE1_KEY",
    INDIA_API_HOST: "stock.indianapi.in",
    MARKET_DATA_MODE: "public_licensed",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "true",
    ...envOverrides,
  };
  const context = vm.createContext({
    console,
    Date,
    Intl,
    Math,
    JSON,
    Map,
    Set,
    WeakMap,
    WeakSet,
    URL,
    URLSearchParams,
    Request,
    Response,
    Headers,
    AbortController,
    TextEncoder,
    TextDecoder,
    performance,
    setTimeout,
    clearTimeout,
    caches: { default: edgeCache },
    crypto: {
      subtle: webcrypto.subtle,
      randomUUID,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
    },
    fetch: async () => new Response("{}", { status: 404 }),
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
      m = synthetic(file, {
        database: () => DB,
        rate: async () => {},
        account: async () => null,
      });
    } else if (file.endsWith("/backend/auth/session.ts")) {
      m = synthetic(file, {
        getAuthenticatedUser: async () => currentUser,
      });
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
    DB,
    env,
    edgeCache,
    setUser(u) {
      currentUser = u;
    },
    getCounts() {
      return { batchCalls, singleQueryCalls };
    },
    resetCounts() {
      batchCalls = 0;
      singleQueryCalls = 0;
    },
    load,
  };
}

function generateTradingDays(count, endDate = "2026-12-30") {
  const days = [];
  let cur = Date.parse(`${endDate}T10:00:00.000Z`);
  while (days.length < count) {
    const d = new Date(cur);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
      days.push(d.toISOString().slice(0, 10));
    }
    cur -= 86_400_000;
  }
  days.reverse();
  return days;
}

test("Phase 1.1: Workers Edge Cache HIT/MISS, strict private isolation, surgical Cron purge, public aliases, and Overview single db.batch()", async () => {
  const h = createPhase1Harness();
  const edge = await h.load("backend/middleware/edge-cache.ts");
  let hits = 0;
  const req = new Request("https://strategic-souls.test/api/scan/presets?probe=edge");
  const r1 = await edge.withPublicEdgeCache(
    req,
    { tags: ["eod-market", "presets"], isPrivate: false },
    async () => {
      hits++;
      return Response.json({ count: 50, n: hits });
    },
  );
  assert.equal(r1.headers.get("X-Edge-Cache"), "MISS");
  assert.equal(
    r1.headers.get("Cache-Control"),
    "public, max-age=300, stale-while-revalidate=3600",
  );
  assert.equal(r1.headers.get("Cache-Tag"), "eod-market,presets");
  assert.equal((await r1.json()).n, 1);

  const r2 = await edge.withPublicEdgeCache(
    req,
    { tags: ["eod-market", "presets"], isPrivate: false },
    async () => {
      hits++;
      return Response.json({ count: 50, n: hits });
    },
  );
  assert.equal(r2.headers.get("X-Edge-Cache"), "HIT");
  assert.equal(hits, 1, "Second public GET must serve from Workers Cache");
  assert.equal((await r2.json()).n, 1);

  // Authenticated/private responses MUST NEVER read or write shared cache
  const rPriv = await edge.withPublicEdgeCache(
    req,
    { tags: ["eod-market", "presets"], isPrivate: true },
    async () => {
      hits++;
      return Response.json({ privateUser: "alice", n: hits });
    },
  );
  assert.equal(rPriv.headers.get("X-Edge-Cache"), "PRIVATE");
  assert.equal(rPriv.headers.get("Cache-Control"), "private, no-store");
  assert.equal(rPriv.headers.get("Cache-Tag"), null);
  assert.equal(hits, 2);

  // Surgical purge deletes cached URLs and invokes ctx.cache.purge hook
  let purgedHookTags = null;
  const purgeRes = await edge.purgePublicEdgeCache({
    tags: ["presets"],
    origin: "https://strategic-souls.test",
    ctx: {
      cache: {
        purge: async (tags) => {
          purgedHookTags = [...tags];
        },
      },
    },
  });
  assert.deepEqual(purgedHookTags, ["presets"]);
  assert.ok(purgeRes.deletedUrls >= 1);

  const r3 = await edge.withPublicEdgeCache(
    req,
    { tags: ["eod-market", "presets"], isPrivate: false },
    async () => {
      hits++;
      return Response.json({ count: 50, n: hits });
    },
  );
  assert.equal(r3.headers.get("X-Edge-Cache"), "MISS");
  assert.equal(hits, 3, "Post-purge GET must miss and refresh");

  // Verify public alias routes return 200 with Cache-Control + Cache-Tag
  const presetsRoute = await h.load("app/api/scan/presets/route.ts");
  const presetsRes = await presetsRoute.GET(
    new Request("https://strategic-souls.test/api/scan/presets"),
  );
  assert.equal(presetsRes.status, 200);
  assert.match(
    presetsRes.headers.get("Cache-Control") ?? "",
    /public, max-age=300, stale-while-revalidate=3600/,
  );
  assert.match(presetsRes.headers.get("Cache-Tag") ?? "", /presets/);
  const presetsJson = await presetsRes.json();
  assert.equal(presetsJson.total, 50);

  const globeRoute = await h.load("app/api/globe/snapshot/route.ts");
  const globeRes = await globeRoute.GET(
    new Request("https://strategic-souls.test/api/globe/snapshot"),
  );
  assert.equal(globeRes.status, 200);
  assert.match(globeRes.headers.get("Cache-Tag") ?? "", /globe/);
  const globeJson = await globeRes.json();
  assert.equal(globeJson.mode, "2d-vector-default");
  assert.equal(globeJson.hubs.length, 6);

  const calAlias = await h.load("app/api/calendar/route.ts");
  const calRes = await calAlias.GET(
    new Request("https://strategic-souls.test/api/calendar"),
  );
  assert.equal(calRes.status, 200);
  assert.match(calRes.headers.get("Cache-Tag") ?? "", /calendar/);

  const instAlias = await h.load("app/api/instruments/route.ts");
  const instRes = await instAlias.GET(
    new Request("https://strategic-souls.test/api/instruments?q=RELIANCE"),
  );
  assert.equal(instRes.status, 200);
  assert.match(instRes.headers.get("Cache-Tag") ?? "", /instruments/);

  // Overview db.batch() single D1 round-trip + D1 EOD sparklines
  const days = generateTradingDays(40, "2026-12-30");
  const stocks = {};
  for (const sym of ["NSE:RELIANCE", "NSE:HDFCBANK", "NSE:TCS", "NSE:TRENT"]) {
    stocks[sym] = days.map((d, i) => [d, 1000 + i * 5, 500_000]);
  }
  h.sql
    .prepare(
      "INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, 'ohlcv', ?, ?, ?)",
    )
    .run(
      "indianapi:nifty50_pack_short:0",
      "INDIANAPI_NIFTY50_PACK_SHORT_0",
      JSON.stringify({
        v: 3,
        provider: "indianapi",
        hasOhlc: false,
        tier: "short",
        shard: 0,
        updatedAt: Date.now(),
        stocks,
      }),
      Date.now(),
    );
  const nineCard = await h.load("backend/services/market-data/nine-card-markets.ts");
  h.resetCounts();
  const overview = await nineCard.getMarketOverviewPayload(null, undefined, true);
  const counts = h.getCounts();
  assert.equal(
    counts.batchCalls,
    1,
    "Overview D1 read must consolidate into exactly 1 db.batch() round-trip",
  );
  assert.equal(
    counts.singleQueryCalls,
    0,
    "Overview batch path must perform 0 sequential D1 queries",
  );
  const niftyCard = overview.cards.find((c) => c.canonicalId === "NSE:NIFTY");
  assert.equal(niftyCard?.value, null, "Direct index quote stays honestly null");
  assert.ok(
    Array.isArray(niftyCard?.sparkline) && niftyCard.sparkline.length >= 20,
    "NSE:NIFTY card must receive inline D1 EOD proxy sparkline array",
  );
  assert.match(
    niftyCard?.sparklinePeriodLabel ?? "",
    /EW Proxy/,
    "NSE:NIFTY proxy sparkline must be explicitly labeled as EW Proxy",
  );
  // Audit fix #1: SENSEX, BANKNIFTY, MIDCPNIFTY must NEVER display unlabeled synthetic proxy baskets
  for (const id of ["BSE:SENSEX", "NSE:BANKNIFTY", "NSE:MIDCPNIFTY"]) {
    const card = overview.cards.find((c) => c.canonicalId === id);
    assert.equal(
      card?.sparkline,
      null,
      `${id} must remain sparkline=null when direct index/ETF cache is absent`,
    );
    assert.equal(card?.sparklineReturnPct, null);
  }

  // Audit fix #2: /api/pulse with empty sync_health MUST report UNVERIFIED / 'cached · EOD', NEVER 'verified · EOD'
  const pulseRoute = await h.load("app/api/pulse/route.ts");
  const pulseUnverifiedRes = await pulseRoute.GET(
    new Request("https://strategic-souls.test/api/pulse?probe=unverified"),
  );
  assert.equal(pulseUnverifiedRes.status, 200);
  const pulseUnverified = await pulseUnverifiedRes.json();
  assert.equal(pulseUnverified.featured.syncHealth.status, "UNVERIFIED");
  assert.match(
    pulseUnverified.featured.syncHealth.badgeLabel,
    /cached · EOD$/,
  );
  assert.doesNotMatch(
    pulseUnverified.featured.syncHealth.badgeLabel,
    /verified/i,
  );

  // Quota lock (Guardrail #3): middleware must not call maybeRunLockedBootstrapRefresh in fetch()
  const mwSrc = readFileSync(resolve(appRoot, "backend/middleware/index.ts"), "utf8");
  const fetchIdx = mwSrc.indexOf("async fetch(");
  assert.ok(fetchIdx > 0);
  assert.doesNotMatch(
    mwSrc.slice(fetchIdx),
    /maybeRunLockedBootstrapRefresh/,
    "End-user HTTP fetch handler must never trigger IndianAPI bootstrap refreshes",
  );
  assert.match(mwSrc, /runPostEodIndicatorsAndValidation/);
  assert.match(mwSrc, /purgePublicEdgeCache/);
});

test("Phase 1.2 & 1.3: Zero Overview iframes, 2D Vector Globe default, accurate tab loading labels & SWR pane persistence", () => {
  const gridSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/market-grid.tsx"),
    "utf8",
  );
  assert.doesNotMatch(gridSrc, /TradingViewEmbed/, "Overview must mount 0 TradingView iframes");
  assert.match(gridSrc, /InlineSparklineSvg/);
  assert.match(gridSrc, /ve-sync-verified-pill/);
  assert.match(gridSrc, /ve-tabular/);

  const assetSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/asset-terminal.tsx"),
    "utf8",
  );
  assert.match(
    assetSrc,
    /TradingViewEmbed/,
    "Interactive TradingView chart must mount on demand inside AssetDialog/AssetTerminal",
  );

  const globeSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/strategic-globe.tsx"),
    "utf8",
  );
  assert.match(globeSrc, /const \[render3D, setRender3D\] = useState\(false\)/);
  assert.match(globeSrc, /const active3DMode = focused && render3D && !isMobileViewport/);
  assert.match(globeSrc, /<VectorGlobe2D/);

  const wsSrc = readFileSync(
    resolve(appRoot, "frontend/components/workspace/workspace.tsx"),
    "utf8",
  );
  assert.doesNotMatch(
    wsSrc,
    /Opening \$\{view\} workspace/,
    "Must never flash misleading 'Opening Community workspace…' label",
  );
  assert.doesNotMatch(
    wsSrc,
    /<div\s+key=\{view\}/,
    "Must not remount/wipe tab trees via key={view}",
  );
  assert.match(wsSrc, /TAB_LOADING_LABELS/);
  assert.match(wsSrc, /scheduleIdlePrefetch/);
  assert.match(wsSrc, /clearPrivateSwrCache/);
});

test("Phase 1.4: Pure-TS eod_indicators math, 50/50 Pulse volume denominator fix, Post-EOD validator, Calendar Cron & /api/health diagnostics", async () => {
  const h = createPhase1Harness();
  const indMod = await h.load("backend/engines/eod-indicators.ts");
  const scanMod = await h.load("backend/engines/scan.ts");
  const valMod = await h.load("backend/services/market-data/eod-sync-validator.ts");
  const calMod = await h.load("backend/services/market-data/economic-calendar.ts");
  const healthMod = await h.load("backend/services/health.ts");
  const niftyMod = await h.load("src/lib/nifty50-universe.ts");

  // 1. Deterministic indicator math (Close+Volume only vs full OHLC)
  const days220 = generateTradingDays(220, "2026-12-30");
  const closeOnlyBars = days220.map((d, i) => ({
    date: d,
    open: null,
    high: null,
    low: null,
    close: 100 + i * 0.5,
    volume: i === 219 ? 2_000_000 : 1_000_000,
  }));
  const benchMap = new Map(days220.map((d, i) => [d, 100 + i * 0.2]));
  const rowCloseOnly = indMod.computeEodIndicatorsForSymbol({
    symbol: "NSE:RELIANCE",
    sector: "Energy & Conglomerate",
    bars: closeOnlyBars,
    benchmarkByDate: benchMap,
  });
  assert.ok(rowCloseOnly);
  assert.equal(rowCloseOnly.ohlcComplete, 0);
  assert.ok(rowCloseOnly.ema20 > rowCloseOnly.ema50 && rowCloseOnly.ema50 > rowCloseOnly.ema200);
  assert.equal(rowCloseOnly.rsi14, 100);
  assert.equal(rowCloseOnly.atr14, 0.5);
  assert.equal(rowCloseOnly.volRatio20d, 2);
  assert.equal(rowCloseOnly.dist52wHighPct, 0);
  assert.ok(rowCloseOnly.rs5dVsNifty > 0 && rowCloseOnly.rs20dVsNifty > 0);

  const ohlcBars = days220.map((d, i) => ({
    date: d,
    open: 100 + i * 0.5 - 0.5,
    high: 100 + i * 0.5 + 2,
    low: 100 + i * 0.5 - 2,
    close: 100 + i * 0.5,
    volume: 1_000_000,
  }));
  const rowOhlc = indMod.computeEodIndicatorsForSymbol({
    symbol: "NSE:TCS",
    sector: "Information Technology",
    bars: ohlcBars,
  });
  assert.equal(rowOhlc.ohlcComplete, 1);
  assert.equal(rowOhlc.atr14, 4);

  // 2. Pulse 0/48 denominator bug fix: 50 stocks where 2 have 1 isolated 0-volume holiday bar in 20D lookback
  const days30 = generateTradingDays(30, "2026-12-30");
  const pulseDatasets = niftyMod.NIFTY_50_IDS.map((id, idx) => ({
    instrumentId: id,
    source: "IndianAPI",
    permitted: true,
    observations: days30.map((d, j) => ({
      eventAt: `${d}T10:00:00.000Z`,
      knownAt: `${d}T10:00:00.000Z`,
      close: 500 + j,
      volume:
        idx < 2 && j === 15
          ? 0
          : j === 29 && idx === 0
            ? 2_000_000
            : 1_000_000,
    })),
  }));
  const volRule = scanMod.compileFormula("volume >= lag(sma(volume, 20), 1) * 1.5");
  const volReport = scanMod.evaluateScan(volRule, pulseDatasets, "2026-12-31T00:00:00.000Z");
  assert.equal(volReport.total, 50);
  assert.equal(
    volReport.eligible,
    50,
    "Isolated historical 0-volume bar must not drop Nifty 50 Pulse denominator from 50 to 48",
  );
  assert.equal(volReport.matches, 1);

  // Audit fix #4: sma(volume, 20) strictly rejects stocks with >= 3 missing/zero volume bars in 20D lookback
  const degradedVolDs = {
    instrumentId: "NSE:HALTED",
    source: "IndianAPI",
    permitted: true,
    observations: days30.map((d, j) => ({
      eventAt: `${d}T10:00:00.000Z`,
      knownAt: `${d}T10:00:00.000Z`,
      close: 500 + j,
      volume: j >= 12 && j <= 15 ? 0 : 1_000_000,
    })),
  };
  const degradedReport = scanMod.evaluateScan(
    volRule,
    [degradedVolDs],
    "2026-12-31T00:00:00.000Z",
  );
  assert.equal(
    degradedReport.eligible,
    0,
    "4 missing/zero volume bars inside 20D SMA window must remain UNKNOWN",
  );
  assert.equal(degradedReport.unknown, 1);

  // 3. Post-EOD Completeness Validator writes 50/50 VERIFIED into eod_indicators + sync_health
  const fullMap = new Map();
  for (const id of niftyMod.NIFTY_50_IDS) {
    fullMap.set(id, closeOnlyBars);
  }
  const verifiedRun = await valMod.runPostEodIndicatorsAndValidation(h.DB, {
    nowMs: Date.parse("2026-12-30T10:30:00.000Z"),
    barsBySymbol: fullMap,
  });
  assert.equal(verifiedRun.health.verifiedCount, 50);
  assert.equal(verifiedRun.health.expectedCount, 50);
  assert.equal(verifiedRun.health.status, "VERIFIED");
  assert.equal(verifiedRun.health.gaps.length, 0);

  const indCountRow = h.sql.prepare("SELECT count(*) AS cnt FROM eod_indicators").get();
  assert.equal(indCountRow.cnt, 50);

  // Honest PARTIAL check when 2 stocks genuinely lack volume/data (never fabricates 50/50)
  const partialMap = new Map(fullMap);
  partialMap.delete("NSE:TCS");
  partialMap.set(
    "NSE:INFY",
    closeOnlyBars.map((b, i) => (i === closeOnlyBars.length - 1 ? { ...b, volume: 0 } : b)),
  );
  const partialRun = await valMod.runPostEodIndicatorsAndValidation(h.DB, {
    nowMs: Date.parse("2026-12-30T10:35:00.000Z"),
    barsBySymbol: partialMap,
  });
  assert.equal(partialRun.health.verifiedCount, 48);
  assert.equal(partialRun.health.status, "PARTIAL");
  assert.equal(partialRun.health.gaps.length, 2);

  // 4. Automated Economic Calendar Cron refresh + past-event pruning + live countdown
  h.sql
    .prepare(
      `INSERT INTO economic_calendar_events (
        event_id, canonical_source_id, source_agency, primary_source_url, country, category,
        title, description, scheduled_at_utc, scheduled_date, source_timezone,
        announced_date_only, importance, status, previous, revision_note,
        last_verified_at_utc, updated_at
      ) VALUES ('stale-2025-01-01', 'RBI', 'RBI', 'https://www.rbi.org.in/', 'IN', 'CENTRAL_BANK',
        'Old Event', 'Past', '2025-01-01T04:30:00.000Z', '2025-01-01', 'Asia/Kolkata',
        0, 'HIGH', 'RELEASED', NULL, NULL, '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z')`,
    )
    .run();
  const calRefresh = await calMod.refreshEconomicCalendarInD1(h.DB, {
    nowMs: Date.parse("2026-12-31T08:00:00.000Z"),
  });
  assert.ok(calRefresh.upserted > 0);
  assert.ok(calRefresh.pruned >= 1, "Past calendar events must be auto-pruned");
  // Audit fix #3: Mutating D1 rows (RESCHEDULED + deleted event) must be reflected by getEconomicCalendarEventsFromD1
  h.sql
    .prepare(
      "UPDATE economic_calendar_events SET status = 'RESCHEDULED', revision_note = 'Rescheduled in D1' WHERE event_id = 'bls-nfp-2027-01-08'",
    )
    .run();
  h.sql
    .prepare(
      "DELETE FROM economic_calendar_events WHERE event_id = 'rbi-mpc-2027-02-05'",
    )
    .run();
  const calData = await calMod.getEconomicCalendarEventsFromD1(h.DB, {
    range: "upcoming",
    nowMs: Date.parse("2026-12-31T08:00:00.000Z"),
  });
  const mutatedRow = calData.events.find(
    (e) => e.eventId === "bls-nfp-2027-01-08",
  );
  assert.equal(mutatedRow?.status, "RESCHEDULED");
  assert.equal(mutatedRow?.revisionNote, "Rescheduled in D1");
  assert.equal(
    calData.events.some((e) => e.eventId === "rbi-mpc-2027-02-05"),
    false,
    "Deleted D1 event must not reappear from static fallback",
  );
  assert.ok(calData.nextRelease, "Must compute live Next release countdown");
  assert.match(calData.nextRelease.label, /^Next release (today|in \d+d)$/);

  // 5. /api/health diagnostics (D1 counts, completeness, cron status, zero secrets)
  const healthRes = await healthMod.evaluateHealthReadiness({
    mode: "ready",
    db: h.DB,
    includeHeartbeats: true,
    includeDiagnostics: true,
    buildCommit: null,
    workerVersionId: null,
  });
  assert.equal(healthRes.statusCode, 200);
  assert.ok(healthRes.body.diagnostics);
  assert.equal(healthRes.body.diagnostics.nifty50Completeness.verifiedCount, 48);
  assert.equal(healthRes.body.diagnostics.nifty50Completeness.gapCount, 2);
  assert.equal(healthRes.body.diagnostics.d1TableCounts.eodIndicators, 50);
  assert.ok(healthRes.body.diagnostics.d1TableCounts.economicCalendarEvents > 0);
  assert.doesNotMatch(JSON.stringify(healthRes.body), /FIXTURE_PHASE1_KEY/);
});
