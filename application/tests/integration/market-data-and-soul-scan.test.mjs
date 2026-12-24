/**
 * Launch-Essentials Integration Suite — Unified Market Data Adapter & End-to-End Soul Scan.
 *
 * Verifies:
 * 1. Static symbol registry (^NSEI, ^BSESN, ^NSEBANK, NIFTY_MID_SELECT.NS, GC=F, SI=F, CL=F, USDINR=X,
 *    Nifty 100 <SYMBOL>.NS, dynamic NSE/BSE fallback) and search ranking.
 * 2. Two-tier caching in D1 (`market_data_cache`):
 *    - 2-minute TTL for quotes
 *    - 24-hour TTL for daily OHLCV
 *    - Graceful fallback to last cached close / OHLCV when markets are closed or upstream fails (503).
 * 3. Live API routes (/api/markets/overview, /api/market/quote, /api/market/instruments,
 *    /api/market/candles, /api/markets/public) return real structured non-empty JSON without
 *    owner-attestation or license walls.
 * 4. End-to-end NL-to-AST Soul Scan (parse-discover -> run-scan) and Classic Soul Scan against
 *    cached daily OHLCV for the starter NSE stock universe return actual matching stocks with
 *    computed indicator values (no mock/empty states).
 * 5. Complete removal of Owner Data Connections UI, /api/x2/providers, /api/market/auth,
 *    REPLACE_WITH_VERIFIED_VENDOR_SYMBOL, INR 3,000 reserve copy, and gated compliance banners.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, webcrypto } from "node:crypto";
import ts from "typescript";
import { appRoot, d1MigrationsDir } from "../helpers/paths.mjs";

const BASE_NOW = Date.parse("2026-12-23T11:30:00.000Z"); // 17:00 IST post-close

function makeYahooChart(symbol, opts = {}) {
  const {
    count = 65,
    basePrice = 1000,
    step = 2.5,
    currency = "INR",
    endMs = BASE_NOW - 3_600_000,
    intervalSec = 86_400,
  } = opts;
  const timestamps = [];
  const open = [];
  const high = [];
  const low = [];
  const close = [];
  const volume = [];
  const dayTimestamps = [];
  let cursorMs = endMs;
  while (dayTimestamps.length < count) {
    const d = new Date(cursorMs);
    if (intervalSec < 86_400 || (d.getUTCDay() !== 0 && d.getUTCDay() !== 6)) {
      dayTimestamps.push(Math.floor(cursorMs / 1000));
    }
    cursorMs -= intervalSec * 1000;
  }
  dayTimestamps.reverse();
  for (let i = 0; i < dayTimestamps.length; i++) {
    const c = Number((basePrice + i * step).toFixed(2));
    timestamps.push(dayTimestamps[i]);
    open.push(Number((c - Math.abs(step) * 0.4).toFixed(2)));
    high.push(Number((c + Math.abs(step) * 0.8 + 4).toFixed(2)));
    low.push(Number((c - Math.abs(step) * 0.8 - 3).toFixed(2)));
    close.push(c);
    volume.push(1_250_000 + i * 15_000);
  }
  const lastClose = close.at(-1);
  const prevClose = close.length >= 2 ? close.at(-2) : lastClose;
  return {
    chart: {
      result: [
        {
          meta: {
            symbol,
            currency,
            regularMarketPrice: lastClose,
            previousClose: prevClose,
            chartPreviousClose: close[0],
            regularMarketTime: timestamps.at(-1),
            regularMarketDayHigh: high.at(-1),
            regularMarketDayLow: low.at(-1),
            regularMarketVolume: volume.at(-1),
          },
          timestamp: timestamps,
          indicators: {
            quote: [{ open, high, low, close, volume }],
          },
        },
      ],
      error: null,
    },
  };
}

function createLaunchHarness() {
  let clockMs = BASE_NOW;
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
  for (const file of readdirSync(d1MigrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    sql.exec(readFileSync(resolve(d1MigrationsDir, file), "utf8"));
  }
  sql
    .prepare("INSERT INTO accounts VALUES (?,?,?,?,?,?)")
    .run("user-launch", "launch_trader", "2026-12-01T00:00:00Z", "2026-11-14-v4", 1, "2026-12-01T00:00:00Z");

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
      return col ? row[col] ?? null : row;
    }
    async all() {
      return { results: sql.prepare(this.query).all(...this.args), success: true };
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

  let activeUser = { userId: "user-launch", displayName: "Launch Trader", email: "launch@example.test" };
  const env = { DB };
  let upstreamMode = "OK";
  const upstreamCalls = [];

  const priceBook = {
    "^NSEI": { basePrice: 24200, step: 15, currency: "INR" },
    "^BSESN": { basePrice: 79800, step: 45, currency: "INR" },
    "^NSEBANK": { basePrice: 51500, step: 30, currency: "INR" },
    "NIFTY_MID_SELECT.NS": { basePrice: 12450, step: 12, currency: "INR" },
    "GC=F": { basePrice: 2620, step: 2.2, currency: "USD" },
    "SI=F": { basePrice: 30.4, step: 0.08, currency: "USD" },
    "CL=F": { basePrice: 70.2, step: 0.15, currency: "USD" },
    "USDINR=X": { basePrice: 84.8, step: 0.01, currency: "INR" },
    "TCS.NS": { basePrice: 4100, step: 6.5, currency: "INR" }, // Uptrend -> PASS
    "INFY.NS": { basePrice: 1850, step: 3.2, currency: "INR" }, // Uptrend -> PASS
    "RELIANCE.NS": { basePrice: 1240, step: 2.4, currency: "INR" }, // Uptrend -> PASS
    "HDFCBANK.NS": { basePrice: 1790, step: -2.5, currency: "INR" }, // Downtrend -> FAIL
    "SBIN.NS": { basePrice: 840, step: -1.6, currency: "INR" }, // Downtrend -> FAIL
  };

  async function mockFetch(url) {
    const href = String(url);
    upstreamCalls.push(href);
    if (upstreamMode === "DOWN") {
      return new Response("upstream unavailable", { status: 503 });
    }
    if (href.includes("finance.yahoo.com/v8/finance/chart/")) {
      const parsed = new URL(href);
      const encodedSym = parsed.pathname.split("/").pop() || "";
      const sym = decodeURIComponent(encodedSym);
      const spec = priceBook[sym] ?? {
        basePrice: 1000,
        step: sym.charCodeAt(0) % 2 === 0 ? 2.1 : -1.8,
        currency: sym.endsWith(".NS") || sym.endsWith(".BO") ? "INR" : "USD",
      };
      const intervalParam = parsed.searchParams.get("interval") || "1d";
      const isIntraday = intervalParam.endsWith("m") || intervalParam.endsWith("h");
      const payload = makeYahooChart(sym, {
        ...spec,
        count: isIntraday ? 40 : 75,
        intervalSec: isIntraday ? 3_600 : 86_400,
        endMs: clockMs - 1_800_000,
      });
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("not mocked", { status: 404 });
  }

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
    fetch: mockFetch,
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
    if (spec === "next/server") return "virtual:next-server";
    const base = resolve(dirname(from), spec);
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`]) {
      if (existsSync(candidate)) return candidate.replaceAll("\\", "/");
    }
    throw new Error(`Cannot resolve ${spec} from ${from}`);
  }
  function moduleFor(file) {
    if (modules.has(file)) return modules.get(file);
    let m;
    if (file === "cloudflare:workers") {
      m = synthetic(file, { env });
    } else if (file === "virtual:next-server") {
      m = synthetic(file, {
        NextResponse: {
          json: (body, init = {}) =>
            new Response(JSON.stringify(body), {
              ...init,
              headers: { "content-type": "application/json", ...(init.headers || {}) },
            }),
        },
      });
    } else if (file.endsWith("/database/queries/repository.ts")) {
      m = synthetic(file, {
        database: () => DB,
        account: async (subject) => sql.prepare("SELECT * FROM accounts WHERE subject=?").get(subject) ?? null,
        rate: async () => {},
      });
    } else if (file.endsWith("/backend/auth/session.ts")) {
      m = synthetic(file, { getAuthenticatedUser: async () => activeUser });
    } else {
      const code = ts.transpileModule(readFileSync(file, "utf8"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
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
      await m.link((spec, parent) => moduleFor(resolveSpec(spec, parent.identifier)));
    }
    if (m.status === "linked") await m.evaluate();
    return m.namespace;
  }

  return {
    sql,
    load,
    upstreamCalls,
    setUser: (u) => {
      activeUser = u;
    },
    setUpstreamMode: (mode) => {
      upstreamMode = mode;
    },
    advanceClockMs: (ms) => {
      clockMs += ms;
    },
  };
}

test("marketData.ts resolves static registry, caches quotes (2m) & daily OHLCV (24h) in D1, and falls back gracefully when upstream fails", async () => {
  const h = createLaunchHarness();
  const md = await h.load("src/lib/marketData.ts");

  assert.equal(md.resolveMarketSymbol("NSE:NIFTY").yahooSymbol, "^NSEI");
  assert.equal(md.resolveMarketSymbol("BSE:SENSEX").yahooSymbol, "^BSESN");
  assert.equal(md.resolveMarketSymbol("NSE:BANKNIFTY").yahooSymbol, "^NSEBANK");
  assert.equal(md.resolveMarketSymbol("NSE:MIDCPNIFTY").yahooSymbol, "NIFTY_MID_SELECT.NS");
  assert.equal(md.resolveMarketSymbol("MCX:GOLD").yahooSymbol, "GC=F");
  assert.equal(md.resolveMarketSymbol("MCX:SILVER").yahooSymbol, "SI=F");
  assert.equal(md.resolveMarketSymbol("GLOBAL:CL").yahooSymbol, "CL=F");
  assert.equal(md.resolveMarketSymbol("NSE:TCS").yahooSymbol, "TCS.NS");
  assert.equal(md.resolveMarketSymbol("NSE:ZOMATO").yahooSymbol, "ETERNAL.NS");
  assert.equal(md.resolveMarketSymbol("NSE:ANYNEWCO").yahooSymbol, "ANYNEWCO.NS");
  assert.equal(md.searchMarketSymbols("zzzzzz").length, 0, "Invalid search query must return 0 matches (no synthetic ticker fallback)");
  assert.equal(md.resolveMarketSymbol("MCX:SILVER").label, "SILVER");
  assert.equal(md.resolveMarketSymbol("MCX:SILVER").exchange, "COMEX");
  assert.equal(md.resolveMarketSymbol("GLOBAL:CL").label, "Crude Oil (WTI)");
  assert.equal(md.resolveMarketSymbol("NSE:TATAMOTORS").id, "NSE:TMPV");
  assert.ok(md.STARTER_SCAN_UNIVERSE.length >= 20, "Starter NSE scan universe has >= 20 stocks");

  // 1. Cold quote fetch populates D1 market_data_cache
  const q1 = await md.getMarketQuote("NSE:TCS");
  assert.ok(q1 && q1.price > 4000, "TCS quote returned real price");
  assert.equal(q1.cached, false);
  assert.equal(q1.stale, false);
  const callsAfterQ1 = h.upstreamCalls.length;
  assert.equal(callsAfterQ1, 1);
  const d1QuoteRow = h.sql.prepare("SELECT cache_key, kind FROM market_data_cache WHERE kind='quote'").get();
  assert.ok(d1QuoteRow, "Quote persisted into D1 market_data_cache");

  // 2. Within 2-minute TTL, repeat quote reads from cache with ZERO upstream fetch
  h.advanceClockMs(60_000);
  const q2 = await md.getMarketQuote("NSE:TCS");
  assert.equal(q2.price, q1.price);
  assert.equal(q2.cached, true);
  assert.equal(h.upstreamCalls.length, callsAfterQ1, "Quote within 2m TTL must not call upstream");

  // 3. Past 2-minute TTL when upstream is DOWN (503 / market outage), gracefully falls back to last cached close!
  h.advanceClockMs(125_000);
  h.setUpstreamMode("DOWN");
  const qFallback = await md.getMarketQuote("NSE:TCS");
  assert.ok(qFallback, "Graceful fallback returns last cached quote");
  assert.equal(qFallback.price, q1.price);
  assert.equal(qFallback.stale, true);
  assert.equal(qFallback.cached, true);

  // 4. Daily OHLCV caches for 24 hours in D1 and falls back gracefully past 24h on upstream outage
  h.setUpstreamMode("OK");
  const h1 = await md.getHistoricalOHLCV("NSE:TCS", "1d");
  assert.ok(h1 && h1.bars.length >= 60, "Daily OHLCV returns full warmup history");
  const callsAfterH1 = h.upstreamCalls.length;

  // Clear L1 isolate cache to prove L2 D1 cache serves within 24h TTL without upstream hit
  md.clearMarketDataMemoryCacheForTests();
  h.advanceClockMs(6 * 3_600_000); // +6 hours (< 24h)
  const h2 = await md.getHistoricalOHLCV("NSE:TCS", "1d");
  assert.equal(h2.bars.length, h1.bars.length);
  assert.equal(h2.cached, true);
  assert.equal(h2.stale, false);
  assert.equal(h.upstreamCalls.length, callsAfterH1, "Daily OHLCV within 24h D1 TTL must not call upstream");

  // Past 24h TTL with upstream DOWN -> graceful fallback to last cached OHLCV
  md.clearMarketDataMemoryCacheForTests();
  h.advanceClockMs(20 * 3_600_000); // +20h (total 26h > 24h)
  h.setUpstreamMode("DOWN");
  const hStale = await md.getHistoricalOHLCV("NSE:TCS", "1d");
  assert.ok(hStale && hStale.bars.length === h1.bars.length);
  assert.equal(hStale.stale, true);
});

test("API routes (/api/markets/overview, /api/market/quote, /api/market/instruments, /api/market/candles, /api/markets/public) return real non-empty JSON for all users", async () => {
  const h = createLaunchHarness();
  h.setUser(null); // Even unauthenticated visitors get live Dashboard, Search & Chart data!

  const overviewRoute = await h.load("app/api/markets/overview/route.ts");
  const quoteRoute = await h.load("app/api/market/quote/route.ts");
  const instRoute = await h.load("app/api/market/instruments/route.ts");
  const candlesRoute = await h.load("app/api/market/candles/route.ts");
  const publicRoute = await h.load("app/api/markets/public/route.ts");

  const ovRes = await overviewRoute.GET(new Request("https://app.local/api/markets/overview"));
  assert.equal(ovRes.status, 200);
  const ov = await ovRes.json();
  assert.equal(ov.cards.length, 8);
  assert.ok(ov.cards.every((c) => typeof c.value === "number" && Number.isFinite(c.value)), "All 8 dashboard cards carry real prices");
  assert.ok(ov.cards.some((c) => c.canonicalId === "NSE:NIFTY" && c.value > 24000));
  assert.ok(ov.cards.some((c) => c.canonicalId === "BSE:SENSEX" && c.value > 79000));
  assert.ok(ov.cards.some((c) => c.canonicalId === "NSE:BANKNIFTY" && c.value > 51000));
  assert.ok(ov.cards.some((c) => c.canonicalId === "GLOBAL:CL" && c.value > 70));

  const qRes = await quoteRoute.GET(new Request("https://app.local/api/market/quote?ids=NSE:NIFTY,NSE:TCS,NSE:RELIANCE"));
  assert.equal(qRes.status, 200);
  const qBody = await qRes.json();
  assert.equal(qBody.quotes.length, 3);
  assert.ok(qBody.quotes.every((q) => typeof q.ltp === "number" && q.ltp > 0));

  const searchRes = await instRoute.GET(new Request("https://app.local/api/market/instruments?q=TCS"));
  assert.equal(searchRes.status, 200);
  const searchBody = await searchRes.json();
  const tcsHit = searchBody.instruments.find((i) => i.id === "NSE:TCS");
  assert.ok(tcsHit, "Search for TCS returns NSE:TCS");
  assert.ok(tcsHit.quote && typeof tcsHit.quote.price === "number" && tcsHit.quote.price > 4000, "Search hit includes live/latest quote");

  const candleRes = await candlesRoute.GET(new Request("https://app.local/api/market/candles?id=NSE:TCS&interval=1d"));
  assert.equal(candleRes.status, 200);
  const candleBody = await candleRes.json();
  assert.ok(candleBody.candles.length >= 60);

  const pubRes = await publicRoute.GET(new Request("https://app.local/api/markets/public?id=NSE:TCS&interval=1d"));
  assert.equal(pubRes.status, 200);
  const pubBody = await pubRes.json();
  assert.equal(pubBody.asset.instrument.id, "NSE:TCS");
  assert.ok(pubBody.asset.candles.length >= 60);
});

test("Soul Scan NL-to-AST (parse-discover -> run-scan) and Classic scans execute end-to-end on real cached NSE daily OHLCV", async () => {
  const h = createLaunchHarness();
  const scanRoute = await h.load("app/api/strategy/scan/route.ts");
  const universeRoute = await h.load("app/api/strategy/universe/route.ts");

  const uRes = await universeRoute.GET(new Request("https://app.local/api/strategy/universe"));
  assert.equal(uRes.status, 200);
  const uBody = await uRes.json();
  assert.equal(uBody.status, "READY");
  assert.ok(uBody.coverage.ready >= 20);

  // 1. NL-to-AST parse-discover
  const parseRes = await scanRoute.POST(
    new Request("https://app.local/api/strategy/scan", {
      method: "POST",
      headers: { origin: "https://app.local", "content-type": "application/json" },
      body: JSON.stringify({
        action: "parse-discover",
        query: "close above SMA 20",
      }),
    }),
  );
  assert.equal(parseRes.status, 200);
  const parsed = await parseRes.json();
  const parsedFormula = parsed.blueprint?.formula;
  assert.ok(parsedFormula && parsedFormula.length > 0, "NL-to-AST produced executable formula");

  // 2. Run Advanced Discover scan with the parsed AST formula on default NSE Markets
  const nlScanRes = await scanRoute.POST(
    new Request("https://app.local/api/strategy/scan", {
      method: "POST",
      headers: { origin: "https://app.local", "content-type": "application/json" },
      body: JSON.stringify({
        action: "run-scan",
        scanRequestVersion: 2,
        scanTier: "ADVANCED",
        origin: "DISCOVER",
        mode: "ADVANCED",
        name: "NL SMA20 Uptrend",
        description: "End-to-end NL-to-AST Soul Scan on NSE daily OHLCV.",
        formula: parsedFormula,
        universe: "CONNECTED_MARKETS",
        universePreset: "MARKET",
        interval: "1d",
        partialPolicy: "ALLOW_UNKNOWN",
        requestId: randomUUID(),
      }),
    }),
  );
  assert.equal(nlScanRes.status, 200);
  const nlBody = await nlScanRes.json();
  assert.ok(nlBody.results.eligible >= 20, `Expected >=20 evaluated NSE stocks, got ${nlBody.results.eligible}`);
  assert.ok(nlBody.results.matches >= 3, `Expected >=3 matching uptrending NSE stocks, got ${nlBody.results.matches}`);
  const tcsRow = nlBody.results.results.find((r) => r.instrumentId === "NSE:TCS");
  const hdfcRow = nlBody.results.results.find((r) => r.instrumentId === "NSE:HDFCBANK");
  assert.equal(tcsRow?.status, "PASS", "Uptrending NSE:TCS must PASS close > sma(20)");
  assert.equal(hdfcRow?.status, "FAIL", "Downtrending NSE:HDFCBANK must FAIL close > sma(20)");
  assert.ok(tcsRow?.metrics && typeof tcsRow.metrics.close === "number", "Result includes computed indicator/metric values");

  // 3. Verify Classic OHLCV indicator scan (ATR + SMA) runs from D1 cache with zero mock states
  const classicRes = await scanRoute.POST(
    new Request("https://app.local/api/strategy/scan", {
      method: "POST",
      headers: { origin: "https://app.local", "content-type": "application/json" },
      body: JSON.stringify({
        action: "run-scan",
        scanRequestVersion: 2,
        scanTier: "CLASSIC",
        mode: "SIMPLE",
        name: "Classic Trend + ATR",
        description: "OHLCV trend + ATR check on starter NSE universe.",
        formula: "close > sma(close, 20) and atr(14) > 1",
        universe: "CONNECTED_MARKETS",
        universePreset: "MARKET",
        interval: "1d",
        partialPolicy: "ALLOW_UNKNOWN",
        requestId: randomUUID(),
      }),
    }),
  );
  assert.equal(classicRes.status, 200);
  const classicBody = await classicRes.json();
  assert.ok(classicBody.results.matches >= 3);
  assert.equal(classicBody.results.results.find((r) => r.instrumentId === "NSE:RELIANCE")?.status, "PASS");
});

test("Cleanup audit: Owner Data Connections UI, dead routes, placeholder symbols, and compliance banners are completely removed", () => {
  assert.equal(existsSync(resolve(appRoot, "frontend/features/global/data-control.tsx")), false);
  assert.equal(existsSync(resolve(appRoot, "app/api/x2/providers/route.ts")), false);
  assert.equal(existsSync(resolve(appRoot, "app/api/market/auth/route.ts")), false);

  const forbidden = [
    "Owner Data Connections",
    "REPLACE_WITH_VERIFIED_VENDOR_SYMBOL",
    "INR 3,000",
    "Exchange and futures quotes appear when a permitted feed returns data",
    "/api/x2/providers",
    "/api/market/auth",
    "ENTITLEMENT GATED",
  ];

  function walk(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full, out);
      else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) out.push(full);
    }
    return out;
  }

  for (const folder of ["app", "frontend", "backend", "src"]) {
    const dir = resolve(appRoot, folder);
    if (!existsSync(dir)) continue;
    for (const file of walk(dir)) {
      const content = readFileSync(file, "utf8");
      for (const token of forbidden) {
        assert.equal(
          content.includes(token),
          false,
          `Removed string "${token}" still present in ${file}`,
        );
      }
    }
  }

  const legalContent = readFileSync(resolve(appRoot, "backend/services/legacy/content.ts"), "utf8");
  const v3Legal = readFileSync(resolve(appRoot, "backend/services/v3/legal.ts"), "utf8");
  for (const token of ["MARKET_DATA_API_KEY", "RESEND_API_KEY", "SS_EMAIL_WEBHOOK_URL", "PROVIDER KEY / LICENCE GATE", "Formal counsel review pending", "Formal legal counsel review"]) {
    assert.equal(legalContent.includes(token), false, `Public legal content still contains "${token}"`);
    assert.equal(v3Legal.includes(token), false, `Public v3 legal content still contains "${token}"`);
  }
  const searchSrc = readFileSync(resolve(appRoot, "frontend/components/workspace/universal-search.tsx"), "utf8");
  assert.ok(searchSrc.includes("No results found"), "Search empty state uses clean copy");
  const niftyTableSrc = readFileSync(resolve(appRoot, "frontend/features/global/nifty-market-table.tsx"), "utf8");
  assert.equal(niftyTableSrc.includes("Licensed Nifty 500 membership is unavailable"), false);
});
