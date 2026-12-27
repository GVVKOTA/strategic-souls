import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { webcrypto, randomUUID } from "node:crypto";
import ts from "typescript";
import { appRoot, d1MigrationsDir } from "../helpers/paths.mjs";

function createMarketHarness(customFetch = null, envOverrides = {}) {
  const clockMs = Date.parse("2026-12-26T08:00:00.000Z");
  class FixedClock extends Date {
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
    INDIA_API_KEY: "FIXTURE_TEST_KEY_TV_UPGRADE",
    INDIA_API_HOST: "stock.indianapi.in",
    MARKET_DATA_MODE: "private",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "false",
    ...envOverrides,
  };
  const fetchCalls = [];
  const context = vm.createContext({
    console,
    Date: FixedClock,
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
    fetch: async (url, init) => {
      fetchCalls.push(String(url));
      if (customFetch) return customFetch(url, init);
      return new Response(JSON.stringify({ detail: "Not found" }), {
        status: 404,
      });
    },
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
  return { sql, env, fetchCalls, load };
}

function makeDailyHistoryPayload(count = 65, startPrice = 1200) {
  const days = [];
  let cur = Date.parse("2026-12-24T10:00:00.000Z");
  while (days.length < count) {
    const d = new Date(cur);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6)
      days.push(d.toISOString().slice(0, 10));
    cur -= 86_400_000;
  }
  days.reverse();
  return {
    datasets: [
      {
        metric: "Price",
        label: "Price on NSE",
        values: days.map((d, i) => [d, (startPrice + i * 2.5).toFixed(2)]),
        meta: { is_weekly: false },
      },
      {
        metric: "Volume",
        label: "Volume",
        values: days.map((d, i) => [d, 100_000 + i * 500]),
        meta: { is_weekly: false },
      },
    ],
  };
}

test("CSP allows TradingView scripts & frames and TradingView integration resolves symbols safely", async () => {
  const middlewareSrc = readFileSync(
    resolve(appRoot, "backend/middleware/index.ts"),
    "utf8",
  );
  assert.match(
    middlewareSrc,
    /script-src[^"]*https:\/\/s3\.tradingview\.com[^"]*https:\/\/www\.tradingview-widget\.com/,
  );
  assert.match(
    middlewareSrc,
    /frame-src[^"]*https:\/\/s3\.tradingview\.com[^"]*https:\/\/www\.tradingview-widget\.com/,
  );

  const h = createMarketHarness();
  const tv = await h.load("backend/integrations/tradingview.ts");
  const cards = Object.values(tv.DASHBOARD_MARKET_CARDS);
  assert.equal(cards.length, 8);
  assert.deepEqual(
    cards.map((c) => c.tvSymbol),
    [
      "BSE:NIFTYBEES",
      "BSE:SENSEX",
      "BSE:BANKBEES",
      "BSE:MID150BEES",
      "TVC:GOLD",
      "TVC:SILVER",
      "TVC:USOIL",
      "FX_IDC:USDINR",
    ],
  );
  assert.equal(tv.resolveTradingViewSymbol("NSE:RELIANCE"), "BSE:RELIANCE");
  assert.equal(tv.resolveTradingViewSymbol("NSE:M&M"), "BSE:M_M");
  assert.equal(tv.resolveTradingViewSymbol("NSE:BAJAJ-AUTO"), "BSE:BAJAJ_AUTO");
  assert.equal(tv.resolveTradingViewSymbol("ECB:USDINR"), "FX_IDC:USDINR");
  assert.equal(tv.resolveTradingViewSymbol("UST:10Y"), "TVC:US10Y");
  assert.equal(tv.resolveTradingViewSymbol("<script>alert(1)</script>"), null);
  assert.equal(tv.resolveTradingViewSymbol("NSE:SBIN;drop"), null);

  const tape = tv.tickerTapeConfig();
  assert.equal(tape.colorTheme, "dark");
  assert.equal(tape.isTransparent, true);
  assert.ok(tape.symbols.length >= 7);

  const mini = tv.miniOverviewConfig("BSE:SENSEX");
  assert.equal(mini.symbol, "BSE:SENSEX");
  assert.equal(mini.dateRange, "12M");
  assert.equal(mini.isTransparent, true);

  const adv = tv.advancedChartConfig("BSE:RELIANCE");
  assert.equal(adv.symbol, "BSE:RELIANCE");
  assert.equal(adv.theme, "dark");
  assert.ok(
    Object.values(tv.EMBED_WIDGET_SCRIPT).every((u) =>
      u.startsWith("https://s3.tradingview.com/external-embedding/"),
    ),
  );

  const embedSrc = readFileSync(
    resolve(appRoot, "frontend/components/tradingview-embed.tsx"),
    "utf8",
  );
  assert.match(embedSrc, /frame\.style\.colorScheme = "light"/);
  const veCss = readFileSync(
    resolve(appRoot, "frontend/styles/visual-excellence.css"),
    "utf8",
  );
  assert.match(veCss, /\.tv-embed-shell iframe[\s\S]*color-scheme:\s*light/);
});

test("Negative-zero protection in Technical Snapshot & Asset Detail Modal", async () => {
  const h = createMarketHarness();
  const sig = await h.load("backend/engines/signal-score.ts");
  const bars = Array.from({ length: 30 }, (_, i) => ({
    date: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
    open: 100 + i,
    high: 100 + i,
    low: 100 + i,
    close: 100 + i,
    volume: 1000,
    ohlcAvailable: false,
  }));
  const snap = sig.computeAssetTechnicalSnapshot(bars);
  assert.ok(snap, "Snapshot should compute for 30 daily close bars");
  assert.ok(
    !Object.is(snap.range20d.resistancePct, -0),
    "resistancePct must never be -0",
  );
  assert.ok(
    !Object.is(snap.range20d.supportPct, -0),
    "supportPct must never be -0",
  );

  const assetSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/asset-terminal.tsx"),
    "utf8",
  );
  assert.match(assetSrc, /EMBED_WIDGET_SCRIPT\.advancedChart/);
  assert.match(assetSrc, /cacheOnly=1/);
  assert.match(
    assetSrc,
    /normalizeZero = \(v: number, eps = 0\.05\) => \(Math\.abs\(v\) < eps \? 0 : v\)/,
  );
});

test("Priority-tiered Nifty 50 warm-up packs pre-cached + new Tier-0 stocks and obeys safety floor", async () => {
  const h = createMarketHarness(async (url) => {
    const u = new URL(String(url));
    if (u.pathname === "/historical_data") {
      return new Response(JSON.stringify(makeDailyHistoryPayload(65, 1400)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ detail: "Not found" }), {
      status: 404,
    });
  });
  const md = await h.load("src/lib/marketData.ts");

  // Pre-seed RELIANCE & HDFCBANK individually before warm with exact IndianAPI cache shape
  const seededBars = Array.from({ length: 80 }, (_, i) => ({
    date: `2026-09-${String((i % 28) + 1).padStart(2, "0")}`,
    timestampUTC: `2026-09-${String((i % 28) + 1).padStart(2, "0")}T10:00:00.000Z`,
    close: 1500 + i,
    open: null,
    high: null,
    low: null,
    volume: 50000,
  }));
  const now = Date.now();
  const fetchedAt = new Date(now).toISOString();
  for (const id of ["NSE:RELIANCE", "NSE:HDFCBANK"]) {
    h.sql
      .prepare(
        "INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, 'ohlcv', ?, ?, ?)",
      )
      .run(
        `indianapi:history:${id}:1d`,
        id,
        JSON.stringify({
          bars: seededBars,
          source: "IndianAPI",
          retrievedAtUTC: fetchedAt,
          hasOhlc: false,
          hasVolume: true,
          lineage: {
            provider: "indianapi",
            fetchedAt,
            latestBarDate: seededBars.at(-1).date,
            barCount: seededBars.length,
            hasVolume: true,
            hasOhlc: false,
          },
        }),
        now,
      );
  }

  const res = await md.warmNifty50DailyBatch({
    batchSize: 5,
    ignoreMarketCalendar: true,
    includeMcx: false,
  });
  assert.equal(res.warmed, 5, "Should warm exactly 5 missing Nifty 50 stocks");
  assert.equal(
    res.cachedTotalAfter,
    7,
    "Total cached should include 2 pre-seeded + 5 newly warmed",
  );
  assert.equal(
    res.usage.callsMade,
    5,
    "Atomic D1 calls_made counter must record all 5 concurrent calls accurately",
  );

  const nifty50Set = new Set(md.NIFTY_50_SCAN_UNIVERSE);
  const packRow = h.sql
    .prepare(
      "SELECT payload FROM market_data_cache WHERE cache_key = 'indianapi:nifty50_pack_short:0'",
    )
    .get();
  assert.ok(packRow, "Packed short shard 0 must be written");
  const pack = JSON.parse(packRow.payload);
  const packedIds = Object.keys(pack.stocks);
  assert.equal(
    packedIds.length,
    7,
    "Packed shard must contain all 7 cached Nifty 50 stocks",
  );
  assert.ok(
    pack.stocks["NSE:RELIANCE"],
    "Pre-seeded NSE:RELIANCE must be included in packed shard",
  );
  assert.ok(
    pack.stocks["NSE:HDFCBANK"],
    "Pre-seeded NSE:HDFCBANK must be included in packed shard",
  );
  for (const id of packedIds) {
    assert.ok(
      nifty50Set.has(id),
      `Expected canonical Nifty 50 stock, got ${id}`,
    );
  }
});

test("Formula Lab Historical Investment reads cached indianapi:history:*:1d with 0 API calls across >1yr date range", async () => {
  const h = createMarketHarness();
  const md = await h.load("src/lib/marketData.ts");

  const days = [];
  let cur = Date.parse("2026-12-24T10:00:00.000Z");
  while (days.length < 247) {
    const d = new Date(cur);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6)
      days.push(d.toISOString().slice(0, 10));
    cur -= 86_400_000;
  }
  days.reverse();
  const bars = days.map((date, i) => ({
    date,
    timestampUTC: `${date}T10:00:00.000Z`,
    close: 1200 + i * 1.5,
    open: null,
    high: null,
    low: null,
    volume: 1_000_000,
  }));
  const fetchedAt = new Date().toISOString();
  h.sql
    .prepare(
      "INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, 'ohlcv', ?, ?, ?)",
    )
    .run(
      "indianapi:history:NSE:RELIANCE:1d",
      "NSE:RELIANCE",
      JSON.stringify({
        entry: md.resolveMarketSymbol("NSE:RELIANCE"),
        interval: "1d",
        bars,
        quote: null,
        source: "IndianAPI",
        retrievedAtUTC: fetchedAt,
        cached: true,
        stale: false,
        hasOhlc: false,
        hasVolume: true,
        lineage: {
          provider: "indianapi",
          fetchedAt,
          latestBarDate: "2026-12-24",
          barCount: bars.length,
          hasVolume: true,
          hasOhlc: false,
        },
      }),
      Date.now(),
    );

  const result = await md.getHistoricalOHLCV("NSE:RELIANCE", "1d", {
    from: "2025-01-01",
    to: "2026-12-24",
    cacheOnly: true,
    preferPrimaryCache: true,
  });
  assert.equal(
    h.fetchCalls.length,
    0,
    "Cache-backed Reliance lookup must spend 0 IndianAPI credits",
  );
  assert.equal(
    result.bars.length,
    247,
    "Must return all 247 cached daily observations",
  );
  assert.equal(result.bars[0].date, days[0]);
  assert.equal(result.bars.at(-1).date, "2026-12-24");
});

test("Soul Scan sync, zero-credit dashboard, Community setups, Search, Notifications & Watchlist contracts", () => {
  const overviewRoute = readFileSync(
    resolve(appRoot, "app/api/market/overview/route.ts"),
    "utf8",
  );
  assert.match(overviewRoute, /layoutOnly/);

  const dataService = readFileSync(
    resolve(appRoot, "backend/services/market-data/data-service.ts"),
    "utf8",
  );
  assert.match(dataService, /cacheOnly:\s*true/);

  const sharedHistory = readFileSync(
    resolve(appRoot, "backend/services/market-data/shared-history.ts"),
    "utf8",
  );
  assert.doesNotMatch(sharedHistory, /MCX:GOLD.*MCX:SILVER.*MCX:CRUDEOIL/);

  const stratSrc = readFileSync(
    resolve(appRoot, "frontend/features/strategy/workspace.tsx"),
    "utf8",
  );
  assert.match(stratSrc, /draftHydratedRef/);
  assert.match(stratSrc, /syncRuleTree/);
  assert.match(stratSrc, /ve-synced-rule-box/);

  const scanRoute = readFileSync(
    resolve(appRoot, "app/api/strategy/scan/route.ts"),
    "utf8",
  );
  assert.match(
    scanRoute,
    /computeFeaturedDailyCounts\(maybeUser\?\.userId \?\? "guest"\)/,
  );

  const commSrc = readFileSync(
    resolve(appRoot, "frontend/features/community/research-network-shell.tsx"),
    "utf8",
  );
  assert.match(commSrc, /of \{denom\} matched/);
  assert.match(commSrc, /item\.eligible > 0/);

  const searchSrc = readFileSync(
    resolve(appRoot, "frontend/components/workspace/universal-search.tsx"),
    "utf8",
  );
  assert.match(searchSrc, /pending && totalCount === 0/);

  const wsSrc = readFileSync(
    resolve(appRoot, "frontend/components/workspace/workspace.tsx"),
    "utf8",
  );
  assert.doesNotMatch(wsSrc, /const snippet =[^;]*\|\| eventLabel/);

  const dashSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/dashboard.tsx"),
    "utf8",
  );
  assert.match(dashSrc, /scopedQuotesLoading/);

  const labSrc = readFileSync(
    resolve(appRoot, "frontend/features/strategy/formula-lab.tsx"),
    "utf8",
  );
  assert.match(labSrc, /catalogLoading/);
});
