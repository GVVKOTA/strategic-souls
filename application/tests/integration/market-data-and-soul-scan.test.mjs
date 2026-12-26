/**
 * Launch-Essentials Integration Suite — IndianAPI-Only Market Data Adapter & End-to-End Soul Scan.
 *
 * Verifies:
 * 1. Canonical IndianAPI symbol registry (500 Nifty 500 NSE equities, MCX INR Gold/Silver/Crude,
 *    honestly marked Indian indices, and ECB FX) and search ranking with zero synthetic fallback.
 * 2. Two-tier caching in D1 (`market_data_cache` under `indianapi:*` keys):
 *    - Quote TTL + graceful fallback to last cached quote when upstream fails (503)
 *    - 24-hour TTL for daily Close + Volume history (`hasOhlc: false`, `open/high/low = null`)
 *    - Graceful fallback to last cached daily history past TTL on upstream outage
 * 3. Live API routes (`/api/market/overview`, `/api/market/quote`, `/api/market/instruments`,
 *    `/api/market/candles`, `/api/market/public`) honor `ENABLE_PUBLIC_EXCHANGE_QUOTES=false` for
 *    guests while serving authenticated users real IndianAPI MCX + NSE data.
 * 4. End-to-end NL-to-AST Soul Scan (`parse-discover` -> `run-scan`) and Classic close-based scans
 *    run against real cached IndianAPI daily Close + Volume data, while OHLC-only rules (`atr(14)`)
 *    honestly report `UNKNOWN` ("Requires OHLC data") without fabricating OHLC.
 * 5. Complete removal of Owner Data Connections UI, retired routes, placeholder symbols, and
 *    legacy compliance banners.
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

const BASE_NOW = Date.parse("2026-12-23T11:30:00.000Z"); // Wednesday 17:00 IST (post-close)

function makeIndianHistoricalPayload(symbol, opts = {}) {
  const {
    count = 75,
    basePrice = 1000,
    step = 2.5,
    endMs = BASE_NOW - 3_600_000,
  } = opts;
  const days = [];
  let cursorMs = endMs;
  while (days.length < count) {
    const d = new Date(cursorMs);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) {
      days.push(d.toISOString().slice(0, 10));
    }
    cursorMs -= 86_400_000;
  }
  days.reverse();
  const priceValues = [];
  const volumeValues = [];
  for (let i = 0; i < days.length; i++) {
    const c = Number((basePrice + i * step).toFixed(2));
    priceValues.push([days[i], c.toFixed(2)]);
    volumeValues.push([days[i], 1_250_000 + i * 15_000, { delivery: 54.2 }]);
  }
  return {
    datasets: [
      { metric: "Price", label: "Price on NSE", values: priceValues, meta: { is_weekly: false } },
      { metric: "Volume", label: "Volume", values: volumeValues, meta: { is_weekly: false } },
    ],
  };
}

function makeIndianStockPayload(symbol, spec) {
  const latest = Number((spec.basePrice + 74 * spec.step).toFixed(2));
  const prev = Number((spec.basePrice + 73 * spec.step).toFixed(2));
  const pct = Number((((latest - prev) / prev) * 100).toFixed(2));
  return {
    companyName: `${symbol} Limited`,
    industry: "NSE Equity",
    currentPrice: { NSE: String(latest), BSE: String(latest) },
    percentChange: String(pct),
    yearHigh: String(Number((Math.max(latest, spec.basePrice) * 1.15).toFixed(2))),
    yearLow: String(Number((Math.min(latest, spec.basePrice) * 0.85).toFixed(2))),
  };
}

function makeIndianCommoditiesPayload() {
  return [
    {
      product: "GOLD",
      product_month: "FEB 2027",
      expiry: "05 FEB 2027",
      last_traded_price: 89540,
      open_price: 89100,
      high_price: 89800,
      low_price: 88950,
      close_price: 88920,
      change: 620,
      per_change: 0.7,
      total_quantity_traded: 11200,
      open_interest: 15800,
      price_quotation_unit: "10 GRMS",
      quotation_lot: "1",
      last_traded_time: "2026-12-23 16:55:00",
    },
    {
      product: "SILVER",
      product_month: "MAR 2027",
      expiry: "05 MAR 2027",
      last_traded_price: 102450,
      open_price: 101800,
      high_price: 102900,
      low_price: 101500,
      close_price: 101900,
      change: 550,
      per_change: 0.54,
      total_quantity_traded: 18400,
      open_interest: 21300,
      price_quotation_unit: "1 KG",
      quotation_lot: "1",
      last_traded_time: "2026-12-23 16:55:00",
    },
    {
      product: "CRUDEOIL",
      product_month: "JAN 2027",
      expiry: "19 JAN 2027",
      last_traded_price: 6145,
      open_price: 6080,
      high_price: 6170,
      low_price: 6065,
      close_price: 6090,
      change: 55,
      per_change: 0.9,
      total_quantity_traded: 32500,
      open_interest: 14100,
      price_quotation_unit: "1 BBL",
      quotation_lot: "1",
      last_traded_time: "2026-12-23 16:55:00",
    },
  ];
}

function createLaunchHarness(envOverrides = {}) {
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
  const env = {
    DB,
    INDIA_API_KEY: "FIXTURE_INDIANAPI_SECRET_987654",
    INDIA_API_HOST: "stock.indianapi.in",
    MARKET_DATA_MODE: "private",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "false",
    ...envOverrides,
  };
  let upstreamMode = "OK";
  const upstreamCalls = [];

  const priceBook = {
    TCS: { basePrice: 4100, step: 6.5 }, // Uptrend -> PASS
    INFY: { basePrice: 1850, step: 3.2 }, // Uptrend -> PASS
    RELIANCE: { basePrice: 1240, step: 2.4 }, // Uptrend -> PASS
    HDFCBANK: { basePrice: 1790, step: -2.5 }, // Downtrend -> FAIL
    SBIN: { basePrice: 840, step: -1.6 }, // Downtrend -> FAIL
  };

  async function mockFetch(url) {
    const href = String(url);
    upstreamCalls.push(href);
    if (upstreamMode === "DOWN") {
      return new Response("upstream unavailable", { status: 503 });
    }
    if (href.includes("stock.indianapi.in/commodities")) {
      return new Response(JSON.stringify(makeIndianCommoditiesPayload()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (href.includes("stock.indianapi.in/historical_data")) {
      const parsed = new URL(href);
      const sym = (parsed.searchParams.get("stock_name") || "TCS").toUpperCase();
      const spec = priceBook[sym] ?? {
        basePrice: 1000,
        step: sym.charCodeAt(0) % 2 === 0 ? 2.1 : -1.8,
      };
      const payload = makeIndianHistoricalPayload(sym, {
        ...spec,
        count: 75,
        endMs: clockMs - 1_800_000,
      });
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (href.includes("stock.indianapi.in/stock")) {
      const parsed = new URL(href);
      const sym = (parsed.searchParams.get("name") || "TCS").toUpperCase();
      const spec = priceBook[sym] ?? { basePrice: 1000, step: 1.5 };
      return new Response(JSON.stringify(makeIndianStockPayload(sym, spec)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ detail: "Not found" }), { status: 404 });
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
    } else if (file.endsWith("/backend/services/market-data/official-references.ts")) {
      m = synthetic(file, {
        loadOfficialReferences: async () => ({
          asOf: new Date(clockMs).toISOString(),
          providers: [],
          quotes: [
            {
              id: "ECB:USDINR",
              label: "USD/INR",
              value: 84.85,
              previous: 84.72,
              change: 0.15,
              changeUnit: "%",
              currency: "INR",
              unit: "INR per USD",
              assetClass: "FX",
              provider: "European Central Bank",
              sourceUrl: "https://data.ecb.europa.eu/",
              sourceDate: "2026-12-22",
              retrievedAt: new Date(clockMs).toISOString(),
              frequency: "DAILY_REFERENCE",
              state: "PUBLISHED_EOD",
              reason: "Official ECB daily reference",
              redistributable: true,
            },
          ],
          yields: [],
          fxHistory: [],
          disclosure: "Official ECB FX reference.",
          nextRefreshAfter: new Date(clockMs + 3600_000).toISOString(),
        }),
      });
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

test("marketData.ts resolves IndianAPI registry, caches quotes & close-only daily history under indianapi:* keys, and falls back gracefully on outage", async () => {
  const h = createLaunchHarness();
  const md = await h.load("src/lib/marketData.ts");

  assert.equal(md.resolveMarketSymbol("NSE:NIFTY").supportedByIndianApi, false);
  assert.equal(md.resolveMarketSymbol("BSE:SENSEX").supportedByIndianApi, false);
  assert.equal(md.resolveMarketSymbol("NSE:BANKNIFTY").supportedByIndianApi, false);
  assert.equal(md.resolveMarketSymbol("NSE:MIDCPNIFTY").supportedByIndianApi, false);
  assert.equal(md.resolveMarketSymbol("MCX:GOLD").providerSymbol, "GOLD");
  assert.equal(md.resolveMarketSymbol("MCX:SILVER").providerSymbol, "SILVER");
  assert.equal(md.resolveMarketSymbol("MCX:CRUDEOIL").providerSymbol, "CRUDEOIL");
  assert.equal(md.resolveMarketSymbol("GLOBAL:CL").id, "MCX:CRUDEOIL");
  assert.equal(md.resolveMarketSymbol("NSE:TCS").providerSymbol, "TCS");
  assert.equal(md.resolveMarketSymbol("NSE:ZOMATO").id, "NSE:ETERNAL");
  assert.equal(md.resolveMarketSymbol("NSE:TATAMOTORS").id, "NSE:TMPV");
  assert.equal(md.searchMarketSymbols("zzzzzz").length, 0, "Invalid search query returns 0 matches");
  assert.equal(md.NIFTY_50_SCAN_UNIVERSE.length, 50, "Canonical Nifty 50 universe registered");

  // 1. Cold quote fetch populates D1 market_data_cache under indianapi:* prefix
  const q1 = await md.getMarketQuote("NSE:TCS");
  assert.ok(q1 && q1.price > 4000, "TCS quote returned real IndianAPI price");
  assert.equal(q1.source, "IndianAPI");
  assert.equal(q1.cached, false);
  assert.equal(q1.stale, false);
  const callsAfterQ1 = h.upstreamCalls.length;
  assert.equal(callsAfterQ1, 1);
  const d1QuoteRow = h.sql.prepare("SELECT cache_key, kind FROM market_data_cache WHERE kind='quote'").get();
  assert.ok(d1QuoteRow && d1QuoteRow.cache_key.startsWith("indianapi:"), "Quote persisted under indianapi:* key");

  // 2. Within TTL, repeat quote reads from cache with ZERO upstream fetch
  h.advanceClockMs(60_000);
  const q2 = await md.getMarketQuote("NSE:TCS");
  assert.equal(q2.price, q1.price);
  assert.equal(q2.cached, true);
  assert.equal(h.upstreamCalls.length, callsAfterQ1, "Quote within TTL must not call upstream");

  // 3. Past TTL when upstream is DOWN (503), gracefully falls back to last cached quote
  md.clearMarketDataCache();
  h.advanceClockMs(15 * 60_000);
  h.setUpstreamMode("DOWN");
  const qFallback = await md.getMarketQuote("NSE:TCS");
  assert.ok(qFallback, "Graceful fallback returns last cached quote");
  assert.equal(qFallback.price, q1.price);
  assert.equal(qFallback.stale, true);
  assert.equal(qFallback.cached, true);

  // 4. Daily Close + Volume caches for 24 hours in D1 (`hasOhlc: false`, `open/high/low === null`)
  h.setUpstreamMode("OK");
  const h1 = await md.getHistoricalOHLCV("NSE:TCS", "1d");
  assert.ok(h1 && h1.bars.length >= 60, "Daily history returns full warmup series");
  assert.equal(h1.hasOhlc, false, "IndianAPI daily history honestly sets hasOhlc: false");
  assert.ok(h1.bars.every((b) => b.open === null && b.high === null && b.low === null && typeof b.close === "number"));
  const callsAfterH1 = h.upstreamCalls.length;

  // Clear L1 isolate cache to prove L2 D1 cache serves within 24h TTL without upstream hit
  md.clearMarketDataCache();
  h.advanceClockMs(6 * 3_600_000);
  const h2 = await md.getHistoricalOHLCV("NSE:TCS", "1d");
  assert.equal(h2.bars.length, h1.bars.length);
  assert.equal(h2.cached, true);
  assert.equal(h2.stale, false);
  assert.equal(h.upstreamCalls.length, callsAfterH1, "Daily history within 24h D1 TTL must not call upstream");

  // Past 24h TTL with upstream DOWN -> graceful fallback to last cached daily history
  md.clearMarketDataCache();
  h.advanceClockMs(20 * 3_600_000);
  h.setUpstreamMode("DOWN");
  const hStale = await md.getHistoricalOHLCV("NSE:TCS", "1d");
  assert.ok(hStale && hStale.bars.length === h1.bars.length);
  assert.equal(hStale.stale, true);
});

test("API routes (/api/market/*) serve public MCX + NSE cache-only data with zero upstream hits and still honor private-mode gating", async () => {
  const h = createLaunchHarness({
    MARKET_DATA_MODE: "public_licensed",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "true",
  });
  const md = await h.load("src/lib/marketData.ts");
  const overviewRoute = await h.load("app/api/market/overview/route.ts");
  const quoteRoute = await h.load("app/api/market/quote/route.ts");
  const instRoute = await h.load("app/api/market/instruments/route.ts");
  const candlesRoute = await h.load("app/api/market/candles/route.ts");
  const publicRoute = await h.load("app/api/market/public/route.ts");

  // Seed cache (simulating Cron / locked bootstrap warm)
  await md.getMarketQuote("MCX:GOLD");
  await md.getMarketQuote("NSE:TCS");
  await md.getMarketQuote("NSE:RELIANCE");
  await md.getHistoricalOHLCV("NSE:TCS", "1d");
  const callsAfterWarm = h.upstreamCalls.length;

  // 1. Default public_licensed mode: guest visitor gets official ECB USD/INR + MCX + cached candles/quotes
  h.setUser(null);
  const guestOvRes = await overviewRoute.GET(new Request("https://app.local/api/market/overview"));
  assert.equal(guestOvRes.status, 200);
  assert.match(guestOvRes.headers.get("Cache-Control") ?? "", /\bpublic\b/i);
  const guestOv = await guestOvRes.json();
  assert.equal(guestOv.cards.length, 8);
  assert.equal(guestOv.cards.find((c) => c.canonicalId === "ECB:USDINR")?.value, 84.85);
  assert.equal(guestOv.cards.find((c) => c.canonicalId === "MCX:GOLD")?.value, 89540);
  const guestCandles = await candlesRoute.GET(new Request("https://app.local/api/market/candles?id=NSE:TCS&interval=1d"));
  assert.equal(guestCandles.status, 200);

  // 2. Signed-in user receives identical cached IndianAPI MCX INR commodities, NSE stock quotes, and close-only daily series
  h.setUser({ userId: "user-launch", displayName: "Launch Trader", email: "launch@example.test" });
  const ovRes = await overviewRoute.GET(new Request("https://app.local/api/market/overview"));
  assert.equal(ovRes.status, 200);
  const ov = await ovRes.json();
  assert.equal(ov.cards.length, 8);
  assert.equal(ov.cards.find((c) => c.canonicalId === "MCX:GOLD")?.value, 89540);
  assert.equal(ov.cards.find((c) => c.canonicalId === "MCX:SILVER")?.value, 102450);
  assert.equal(ov.cards.find((c) => c.canonicalId === "MCX:CRUDEOIL")?.value, 6145);
  assert.equal(ov.cards.find((c) => c.canonicalId === "ECB:USDINR")?.value, 84.85);
  assert.equal(ov.cards.find((c) => c.canonicalId === "NSE:NIFTY")?.value, null);

  const qRes = await quoteRoute.GET(new Request("https://app.local/api/market/quote?ids=NSE:TCS,NSE:RELIANCE,MCX:GOLD"));
  assert.equal(qRes.status, 200);
  const qBody = await qRes.json();
  assert.equal(qBody.quotes.length, 3);
  assert.ok(qBody.quotes.every((q) => typeof q.ltp === "number" && q.ltp > 0));

  // Search reads cached IndianAPI quotes without burning new live credits
  const searchRes = await instRoute.GET(new Request("https://app.local/api/market/instruments?q=TCS"));
  assert.equal(searchRes.status, 200);
  const searchBody = await searchRes.json();
  const tcsHit = searchBody.instruments.find((i) => i.id === "NSE:TCS");
  assert.ok(tcsHit, "Search for TCS returns NSE:TCS");
  assert.ok(tcsHit.quote && typeof tcsHit.quote.price === "number" && tcsHit.quote.price > 4000);

  const candleRes = await candlesRoute.GET(new Request("https://app.local/api/market/candles?id=NSE:TCS&interval=1d"));
  assert.equal(candleRes.status, 200);
  const candleBody = await candleRes.json();
  assert.equal(candleBody.hasOhlc, false);
  assert.ok(candleBody.candles.length >= 60);
  assert.equal(candleBody.candles[0].open, null);

  // Intraday candle requests rejected honestly with 400
  const intradayRes = await candlesRoute.GET(new Request("https://app.local/api/market/candles?id=NSE:TCS&interval=1h"));
  assert.equal(intradayRes.status, 400);

  const pubRes = await publicRoute.GET(new Request("https://app.local/api/market/public?id=NSE:TCS&interval=1d"));
  assert.equal(pubRes.status, 200);
  const pubBody = await pubRes.json();
  assert.equal(pubBody.asset.instrument.id, "NSE:TCS");
  assert.equal(pubBody.asset.capabilities.candles, false);
  assert.ok(pubBody.asset.references.length >= 60);

  // Zero upstream calls triggered by any guest or signed-in HTTP read
  assert.equal(h.upstreamCalls.length, callsAfterWarm, "HTTP read routes must remain strictly cache-only");

  // 3. Explicit private-mode override still fails closed for guests
  const priv = createLaunchHarness({ MARKET_DATA_MODE: "private", ENABLE_PUBLIC_EXCHANGE_QUOTES: "false" });
  const privMd = await priv.load("src/lib/marketData.ts");
  await privMd.getMarketQuote("MCX:GOLD");
  await privMd.getHistoricalOHLCV("NSE:TCS", "1d");
  const privOverview = await priv.load("app/api/market/overview/route.ts");
  const privCandles = await priv.load("app/api/market/candles/route.ts");
  priv.setUser(null);
  const privOv = await (await privOverview.GET(new Request("https://app.local/api/market/overview"))).json();
  assert.equal(privOv.cards.find((c) => c.canonicalId === "MCX:GOLD")?.value, null);
  const privCandleRes = await privCandles.GET(new Request("https://app.local/api/market/candles?id=NSE:TCS&interval=1d"));
  assert.equal(privCandleRes.status, 401);
});

test("Soul Scan NL-to-AST and Classic close-based scans run on cached IndianAPI daily closes; OHLC rules degrade honestly to UNKNOWN", async () => {
  const h = createLaunchHarness();
  const md = await h.load("src/lib/marketData.ts");
  const scanRoute = await h.load("app/api/strategy/scan/route.ts");
  const universeRoute = await h.load("app/api/strategy/universe/route.ts");

  // Seed 5 real-shape IndianAPI daily Close + Volume series into D1 cache (bounded warm)
  for (const id of ["NSE:TCS", "NSE:INFY", "NSE:RELIANCE", "NSE:HDFCBANK", "NSE:SBIN"]) {
    await md.getHistoricalOHLCV(id, "1d");
  }

  const uRes = await universeRoute.GET(new Request("https://app.local/api/strategy/universe"));
  assert.equal(uRes.status, 200);
  const uBody = await uRes.json();
  assert.equal(uBody.source, "IndianAPI");
  assert.equal(uBody.coverage.loaded, 5);
  assert.equal(uBody.capabilities.ohlc, false);
  assert.equal(uBody.capabilities.intraday, false);

  // 1. NL-to-AST parse-discover
  const parseRes = await scanRoute.POST(
    new Request("https://app.local/api/strategy/scan", {
      method: "POST",
      headers: { origin: "https://app.local", "content-type": "application/json" },
      body: JSON.stringify({ action: "parse-discover", query: "close above SMA 20" }),
    }),
  );
  assert.equal(parseRes.status, 200);
  const parsed = await parseRes.json();
  const parsedFormula = parsed.blueprint?.formula;
  assert.ok(parsedFormula && parsedFormula.length > 0);

  // 2. Run Advanced Discover scan on cached IndianAPI universe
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
        description: "End-to-end NL-to-AST Soul Scan on cached IndianAPI daily closes.",
        formula: parsedFormula,
        universe: "CONNECTED_MARKETS",
        universePreset: "MARKET",
        instrumentIds: ["NSE:TCS", "NSE:INFY", "NSE:RELIANCE", "NSE:HDFCBANK", "NSE:SBIN"],
        interval: "1d",
        partialPolicy: "ALLOW_UNKNOWN",
        requestId: randomUUID(),
      }),
    }),
  );
  assert.equal(nlScanRes.status, 200);
  const nlBody = await nlScanRes.json();
  assert.equal(nlBody.results.eligible, 5);
  assert.equal(nlBody.results.matches, 3);
  assert.equal(nlBody.results.results.find((r) => r.instrumentId === "NSE:TCS")?.status, "PASS");
  assert.equal(nlBody.results.results.find((r) => r.instrumentId === "NSE:HDFCBANK")?.status, "FAIL");

  // 3. OHLC-requiring rule (atr(14)) NEVER fabricates OHLC — preflight marks UNKNOWN ("Requires OHLC data") and run-scan blocks 422 without charging quota
  const ohlcPreflight = await scanRoute.POST(
    new Request("https://app.local/api/strategy/scan", {
      method: "POST",
      headers: { origin: "https://app.local", "content-type": "application/json" },
      body: JSON.stringify({
        action: "preflight-scan",
        scanRequestVersion: 2,
        scanTier: "CLASSIC",
        mode: "SIMPLE",
        name: "ATR Requires OHLC",
        description: "Verify ATR honestly reports Requires OHLC data on close-only IndianAPI bars.",
        formula: "close > sma(close, 20) and atr(14) > 1",
        universe: "CONNECTED_MARKETS",
        universePreset: "MARKET",
        instrumentIds: ["NSE:RELIANCE"],
        interval: "1d",
        partialPolicy: "ALLOW_UNKNOWN",
      }),
    }),
  );
  assert.equal(ohlcPreflight.status, 200);
  const pfBody = await ohlcPreflight.json();
  assert.equal(pfBody.preflight.blocked, true);
  const relRow = pfBody.preflight.results.results.find((r) => r.instrumentId === "NSE:RELIANCE");
  assert.equal(relRow?.status, "UNKNOWN");
  assert.ok(relRow?.reasons?.some((r) => /Requires OHLC data/i.test(r)));

  const ohlcRes = await scanRoute.POST(
    new Request("https://app.local/api/strategy/scan", {
      method: "POST",
      headers: { origin: "https://app.local", "content-type": "application/json" },
      body: JSON.stringify({
        action: "run-scan",
        scanRequestVersion: 2,
        scanTier: "CLASSIC",
        mode: "SIMPLE",
        name: "ATR Requires OHLC",
        description: "Verify ATR run-scan rejects 422 cleanly without charging quota.",
        formula: "close > sma(close, 20) and atr(14) > 1",
        universe: "CONNECTED_MARKETS",
        universePreset: "MARKET",
        instrumentIds: ["NSE:RELIANCE"],
        interval: "1d",
        partialPolicy: "ALLOW_UNKNOWN",
        requestId: randomUUID(),
      }),
    }),
  );
  assert.equal(ohlcRes.status, 422);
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

  const legalContent = readFileSync(resolve(appRoot, "backend/services/content.ts"), "utf8");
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
