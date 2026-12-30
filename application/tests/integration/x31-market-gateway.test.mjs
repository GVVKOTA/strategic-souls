/**
 * End-to-end integration tests for the IndianAPI Market Gateway Routes & Strategy Scan API.
 * Verifies:
 * - Eight-card Global Markets overview (IndianAPI MCX INR commodities for signed-in users,
 *   honest unavailable state for Indian indices, public ECB USD/INR for guests, and clean 503 degradation)
 * - Strict 8-tile Global allowlist layout validation
 * - Multi-exchange quotes, close-only daily history, search, health, and session routes with rights gating
 * - Strategy scan preflight & run-scan validation (explicit scope, intraday rejection, watchlist isolation,
 *   insufficient warmup detection, and idempotent daily scan replay)
 * - Zero secret leakage across all API responses
 */
import "../../tooling/ts-node-hooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { webcrypto } from "node:crypto";
import ts from "typescript";
import { d1MigrationsDir } from "../helpers/paths.mjs";

const NOW = Date.parse("2026-11-25T11:30:00Z");

function indianHistoricalResponse(sym, { count = 215, start = 1100, step = 1.5, endMs = NOW - 3_600_000 } = {}) {
  const days = [];
  let cursor = endMs;
  while (days.length < count) {
    const dt = new Date(cursor);
    if (dt.getUTCDay() !== 0 && dt.getUTCDay() !== 6) {
      days.push(dt.toISOString().slice(0, 10));
    }
    cursor -= 86_400_000;
  }
  days.reverse();
  const priceValues = [];
  const volumeValues = [];
  for (let i = 0; i < days.length; i++) {
    const c = Number((start + i * step).toFixed(2));
    priceValues.push([days[i], c.toFixed(2)]);
    volumeValues.push([days[i], 500_000 + i * 1000]);
  }
  return Response.json({
    symbol: sym,
    datasets: [
      { metric: "Price", label: "Price on NSE", values: priceValues, meta: { is_weekly: false } },
      { metric: "Volume", label: "Volume", values: volumeValues, meta: { is_weekly: false } },
    ],
  });
}

function indianStockResponse(sym, price = 845) {
  return Response.json({
    companyName: `${sym} Ltd`,
    industry: "Banking",
    currentPrice: { NSE: String(price), BSE: String(price) },
    percentChange: "1.25",
    yearHigh: String(price * 1.2),
    yearLow: String(price * 0.8),
  });
}

function indianCommoditiesResponse() {
  return Response.json([
    {
      product: "GOLD",
      product_month: "DEC 2026",
      expiry: "04 DEC 2026",
      last_traded_price: 88900,
      close_price: 88400,
      change: 500,
      per_change: 0.57,
      total_quantity_traded: 10000,
      open_interest: 12000,
      price_quotation_unit: "10 GRMS",
      quotation_lot: "1",
      last_traded_time: "2026-11-25 16:50:00",
    },
    {
      product: "SILVER",
      product_month: "DEC 2026",
      expiry: "04 DEC 2026",
      last_traded_price: 101200,
      close_price: 100600,
      change: 600,
      per_change: 0.6,
      total_quantity_traded: 15000,
      open_interest: 18000,
      price_quotation_unit: "1 KG",
      quotation_lot: "1",
      last_traded_time: "2026-11-25 16:50:00",
    },
    {
      product: "CRUDEOIL",
      product_month: "DEC 2026",
      expiry: "18 DEC 2026",
      last_traded_price: 6050,
      close_price: 5990,
      change: 60,
      per_change: 1.0,
      total_quantity_traded: 22000,
      open_interest: 9500,
      price_quotation_unit: "1 BBL",
      quotation_lot: "1",
      last_traded_time: "2026-11-25 16:50:00",
    },
  ]);
}

function buildWorkerHarness(env, getUser, fetchUpstream = async () => new Response(null, { status: 503 }), clock = Date) {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON;");
  for (const file of readdirSync(d1MigrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    sql.exec(readFileSync(resolve(d1MigrationsDir, file), "utf8"));
  }
  const nowIso = new clock().toISOString();
  for (const subject of ["owner", "alice"]) {
    sql
      .prepare("INSERT INTO accounts VALUES (?,?,?,?,?,?)")
      .run(subject, subject, nowIso, "2026-11-14-v4", 1, nowIso);
  }
  class Statement {
    constructor(q, args = []) {
      this.q = q;
      this.args = args;
    }
    bind(...args) {
      return new Statement(this.q, args);
    }
    async first() {
      return sql.prepare(this.q).get(...this.args) ?? null;
    }
    async all() {
      return { results: sql.prepare(this.q).all(...this.args) };
    }
    async run() {
      const r = sql.prepare(this.q).run(...this.args);
      return { success: true, meta: { changes: Number(r.changes) } };
    }
  }
  const DB = {
    prepare: (q) => new Statement(q),
    async batch(stmts) {
      return Promise.all(stmts.map((s) => s.run()));
    },
  };
  env.DB = DB;
  const context = vm.createContext({
    console,
    Date: clock,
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
    crypto: webcrypto,
    fetch: fetchUpstream,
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
    for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`]) {
      if (existsSync(c)) return c.replaceAll("\\", "/");
    }
    return `${base}.ts`.replaceAll("\\", "/");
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
        account: async (subject) => sql.prepare("SELECT * FROM accounts WHERE subject=?").get(subject),
        rate: async () => {},
      });
    } else if (file.endsWith("/backend/auth/session.ts")) {
      m = synthetic(file, { getAuthenticatedUser: async () => getUser() });
    } else if (file.endsWith("/backend/services/market-data/official-references.ts")) {
      m = synthetic(file, {
        loadOfficialReferences: async () => ({
          asOf: nowIso,
          providers: [],
          quotes: [
            {
              id: "ECB:USDINR",
              label: "USD/INR",
              value: 84.7,
              previous: 84.6,
              change: 0.12,
              changeUnit: "%",
              currency: "INR",
              unit: "INR per USD",
              assetClass: "FX",
              provider: "European Central Bank",
              sourceUrl: "https://data.ecb.europa.eu/",
              sourceDate: "2026-11-24",
              retrievedAt: nowIso,
              frequency: "DAILY_REFERENCE",
              state: "PUBLISHED_EOD",
              reason: "Official ECB daily reference",
              redistributable: true,
            },
          ],
          yields: [],
          fxHistory: [],
          disclosure: "Official ECB daily reference.",
          nextRefreshAfter: nowIso,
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
  async function load(name) {
    const m = moduleFor(resolve(name).replaceAll("\\", "/"));
    if (m.status === "unlinked") {
      await m.link((specifier, parent) => moduleFor(resolveSpec(specifier, parent.identifier)));
    }
    if (m.status === "linked") await m.evaluate();
    return m.namespace;
  }
  return { load, sql };
}

test("eight-card overview serves MCX INR commodities to signed-in users, gates guests honestly, and degrades cleanly on outage", async () => {
  let user = null;
  const env = {
    INDIA_API_KEY: "FIXTURE_INDIANAPI_GW_SECRET_123",
    INDIA_API_HOST: "stock.indianapi.in",
    MARKET_DATA_MODE: "private",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "false",
  };
  const harness = buildWorkerHarness(
    env,
    () => user,
    async (url) => {
      const href = String(url);
      if (href.includes("stock.indianapi.in/commodities")) return indianCommoditiesResponse();
      return new Response(null, { status: 404 });
    },
  );
  const md = await harness.load("src/lib/marketData.ts");
  await md.getMarketQuote("MCX:GOLD");
  const overview = await harness.load("app/api/market/overview/route.ts");
  const request = new Request("https://ss.test/api/market/overview");

  // 1. Guest sees ECB USD/INR while MCX exchange quotes stay gated
  user = null;
  const guestData = await (await overview.GET(request)).json();
  assert.equal(guestData.cards.length, 8);
  assert.equal(guestData.cards.find((c) => c.canonicalId === "ECB:USDINR")?.value, 84.7);
  assert.equal(guestData.cards.find((c) => c.canonicalId === "MCX:GOLD")?.value, null);

  // 2. Signed-in members see MCX Gold/Silver/Crude INR live while Indian indices honestly report unavailable
  for (const actor of [{ userId: "alice" }, { userId: "owner" }]) {
    user = actor;
    const response = await overview.GET(request);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.cards.length, 8);
    assert.equal(new Set(data.cards.map(({ canonicalId }) => canonicalId)).size, 8);
    assert.equal(data.cards.find((c) => c.canonicalId === "MCX:GOLD")?.value, 88900);
    assert.equal(data.cards.find((c) => c.canonicalId === "MCX:SILVER")?.value, 101200);
    assert.equal(data.cards.find((c) => c.canonicalId === "MCX:CRUDEOIL")?.value, 6050);
    assert.equal(data.cards.find((c) => c.canonicalId === "NSE:NIFTY")?.value, null);
  }

  // 3. Cold instance with upstream 503 survives cleanly
  const coldHarness = buildWorkerHarness(
    { INDIA_API_KEY: "FIXTURE_INDIANAPI_GW_SECRET_123" },
    () => ({ userId: "alice" }),
    async () => new Response(null, { status: 503 }),
  );
  const coldOverview = await coldHarness.load("app/api/market/overview/route.ts");
  const coldRes = await coldOverview.GET(request);
  assert.equal(coldRes.status, 200);
  const coldData = await coldRes.json();
  assert.equal(coldData.cards.length, 8);
  assert.equal(coldData.cards.find((c) => c.canonicalId === "MCX:GOLD")?.value, null);

  // 4. Default public_licensed mode serves MCX to guests with redistributable=true
  const pubHarness = buildWorkerHarness(
    {
      INDIA_API_KEY: "FIXTURE_INDIANAPI_GW_SECRET_123",
      INDIA_API_HOST: "stock.indianapi.in",
      MARKET_DATA_MODE: "public_licensed",
      ENABLE_PUBLIC_EXCHANGE_QUOTES: "true",
    },
    () => null,
    async (url) => {
      const href = String(url);
      if (href.includes("stock.indianapi.in/commodities")) return indianCommoditiesResponse();
      return new Response(null, { status: 404 });
    },
  );
  const pubMd = await pubHarness.load("src/lib/marketData.ts");
  await pubMd.getMarketQuote("MCX:GOLD");
  const pubOverview = await pubHarness.load("app/api/market/overview/route.ts");
  const pubGuestRes = await (await pubOverview.GET(request)).json();
  const goldCard = pubGuestRes.cards.find((c) => c.canonicalId === "MCX:GOLD");
  assert.equal(goldCard?.value, 88900);
  assert.equal(goldCard?.redistributable, true);
});

test("IndianAPI market gateway routes enforce rights gating, serve quotes/history/search/health/session, and enforce 8-tile allowlist", async () => {
  let activeUser = null;
  const env = {
    INDIA_API_KEY: "FIXTURE_INDIANAPI_GW_SECRET_456",
    INDIA_API_HOST: "stock.indianapi.in",
    MARKET_DATA_MODE: "private",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "false",
  };
  const harness = buildWorkerHarness(
    env,
    () => activeUser,
    async (url) => {
      const href = String(url);
      if (href.includes("stock.indianapi.in/commodities")) return indianCommoditiesResponse();
      if (href.includes("stock.indianapi.in/stock")) {
        const sym = (new URL(href).searchParams.get("name") || "SBIN").toUpperCase();
        return indianStockResponse(sym, sym === "TCS" ? 4120 : 845);
      }
      if (href.includes("stock.indianapi.in/historical_data")) {
        const sym = (new URL(href).searchParams.get("stock_name") || "SBIN").toUpperCase();
        return indianHistoricalResponse(sym, { count: 45, start: 800, step: 2 });
      }
      return new Response(null, { status: 404 });
    },
  );
  const md = await harness.load("src/lib/marketData.ts");
  await md.getMarketQuote("MCX:GOLD");
  await md.getMarketQuote("NSE:SBIN");
  await md.getMarketQuote("NSE:TCS");
  await md.getHistoricalOHLCV("NSE:SBIN", "1d");
  const healthRoute = await harness.load("app/api/market/health/route.ts");
  const sessionRoute = await harness.load("app/api/market/session/route.ts");
  const quoteRoute = await harness.load("app/api/market/quote/route.ts");
  const candleRoute = await harness.load("app/api/market/candles/route.ts");
  const instRoute = await harness.load("app/api/market/instruments/route.ts");
  const overview = await harness.load("backend/services/market-data/nine-card-markets.ts");

  // 1. Guest gets symbol discovery, health, and session without leaking quotes or keys
  const pubInstRes = await (await instRoute.GET(new Request("http://127.0.0.1:5173/api/market/instruments?q=HDFC"))).json();
  assert.equal(pubInstRes.instruments[0]?.id, "NSE:HDFCBANK");
  assert.equal(pubInstRes.instruments[0]?.quote, null, "Guest search does not leak exchange quotes when public redistribution is disabled");

  const pubHealth = await (await healthRoute.GET(new Request("http://127.0.0.1:5173/api/market/health"))).json();
  assert.equal(pubHealth.ok, true);
  assert.equal(pubHealth.provider, "IndianAPI");
  assert.equal(JSON.stringify(pubHealth).includes("FIXTURE_INDIANAPI_GW_SECRET_456"), false);

  const guestQuote = await (await quoteRoute.GET(new Request("http://127.0.0.1:5173/api/market/quote?ids=NSE:SBIN"))).json();
  assert.equal(guestQuote.gated, true);
  assert.equal(guestQuote.quotes.length, 0);

  // 2. Signed-in user gets real IndianAPI quotes and close-only daily history
  activeUser = { userId: "alice" };
  const quoteRes = await quoteRoute.GET(new Request("http://127.0.0.1:5173/api/market/quote?ids=NSE:SBIN,NSE:TCS,MCX:GOLD"));
  assert.equal(quoteRes.status, 200);
  const quoteBody = await quoteRes.json();
  assert.equal(quoteBody.quotes.length, 3);
  assert.ok(quoteBody.quotes.every((q) => typeof q.ltp === "number" && q.ltp > 0));

  const candleRes = await candleRoute.GET(new Request("http://127.0.0.1:5173/api/market/candles?id=NSE:SBIN&interval=1d"));
  assert.equal(candleRes.status, 200);
  const candleBody = await candleRes.json();
  assert.equal(candleBody.candles.length, 45);
  assert.equal(candleBody.hasOhlc, false);

  const sessBody = await (await sessionRoute.GET()).json();
  assert.ok(sessBody.sessions.NSE && sessBody.sessions.BSE && sessBody.sessions.MCX);

  // 3. Strict 8-tile Global allowlist still rejects non-allowlisted symbols
  await assert.rejects(
    () => overview.saveUserMarketLayout("owner", 0, ["NSE:SBIN", ...overview.DEFAULT_EIGHT_CARD_IDS.slice(1)]),
    /allowlist/i,
  );
  const reorderedIds = [...overview.DEFAULT_EIGHT_CARD_IDS].reverse();
  await overview.saveUserMarketLayout("alice", 0, reorderedIds);
  const memberCards = (await overview.getMarketOverviewPayload("alice")).cards;
  assert.equal(memberCards.length, 8);
  assert.equal(memberCards[0].canonicalId, reorderedIds[0]);
});

test("Strategy scan preflight & run-scan validate explicit scopes, watchlist isolation, intraday rejection, and real close-only daily evaluation", async () => {
  let activeUser = { userId: "owner" };
  const env = {
    INDIA_API_KEY: "FIXTURE_INDIANAPI_GW_SECRET_789",
    INDIA_API_HOST: "stock.indianapi.in",
    MARKET_DATA_MODE: "private",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "false",
  };
  const harness = buildWorkerHarness(
    env,
    () => activeUser,
    async (url) => {
      const href = String(url);
      if (href.includes("stock.indianapi.in/historical_data")) {
        const sym = (new URL(href).searchParams.get("stock_name") || "SBIN").toUpperCase();
        const count = sym === "SHORTCO" ? 124 : 215;
        // Anchor fixture bars to the prior completed day (yesterday UTC) so NSE 10:00Z bars
        // never appear in the future when the test runs before 15:30 IST.
        const priorDayEndMs = Date.now() - 24 * 3_600_000;
        return indianHistoricalResponse(sym, { count, start: 500, step: 1.2, endMs: priorDayEndMs });
      }
      return new Response(null, { status: 404 });
    },
  );
  const md = await harness.load("src/lib/marketData.ts");
  await md.getHistoricalOHLCV("NSE:SBIN", "1d");
  await md.getHistoricalOHLCV("NSE:SHORTCO", "1d");
  const route = await harness.load("app/api/strategy/scan/route.ts");
  const base = "https://example.invalid";
  const call = async (action, id, extra = {}) => {
    const response = await route.POST(
      new Request(`${base}/api/strategy/scan`, {
        method: "POST",
        headers: { origin: base, "content-type": "application/json" },
        body: JSON.stringify({
          action,
          name: "Golden Cross study",
          description: "Daily Golden Cross fixture study.",
          formula: "crossesAbove(sma(close, 50), sma(close, 200))",
          mode: "SIMPLE",
          universe: "CONNECTED_MARKETS",
          instrumentIds: [id],
          ...extra,
        }),
      }),
    );
    return { status: response.status, body: await response.json() };
  };

  // 1. Preflight succeeds with >=201 bars on NSE:SBIN and blocks insufficient 124 bars on NSE:SHORTCO
  const ready = await call("preflight-scan", "NSE:SBIN");
  assert.equal(ready.status, 200);
  assert.equal(ready.body.preflight.minimumBars, 201);
  assert.equal(ready.body.preflight.eligible, 1, JSON.stringify(ready.body));

  const short = await call("preflight-scan", "NSE:SHORTCO");
  assert.equal(short.body.preflight.blocked, true);
  assert.match(short.body.preflight.exclusions[0].reasons[0], /201 bars.*124 available/);

  // 2. Scope contract validation & intraday rejection without burning quota
  const noScope = await call("preflight-scan", "NSE:SBIN", { scanRequestVersion: 2 });
  assert.equal(noScope.status, 400);
  const wrongSource = await call("preflight-scan", "NSE:SBIN", {
    scanRequestVersion: 2,
    universePreset: "INDIAN_EQUITIES",
    universe: "ECB_DAILY",
  });
  assert.equal(wrongSource.status, 400);
  const unsupportedIntraday = await call("run-scan", "ECB:USDINR", {
    scanRequestVersion: 2,
    universePreset: "ECB_DAILY",
    universe: "ECB_DAILY",
    interval: "30m",
    requestId: webcrypto.randomUUID(),
  });
  assert.equal(unsupportedIntraday.status, 400);
  assert.match(unsupportedIntraday.body.error, /30m|30-minute|intraday/i);

  // 3. Idempotent run-scan saves evaluated result and replays identically
  const requestId = webcrypto.randomUUID();
  const saved = await call("run-scan", "NSE:SBIN", { requestId, formula: "close > sma(close, 20)" });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.results.eligible, 1);
  assert.equal(saved.body.results.matches, 1);
  assert.equal(saved.body.scanQuota.classic.used, 1);
  const replay = await call("run-scan", "NSE:SBIN", { requestId, formula: "close > sma(close, 20)" });
  assert.equal(replay.body.id, saved.body.id);
  assert.equal(replay.body.replayed, true);

  // 4. Server-owned watchlist isolation between owner and alice
  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO x1_records (id,subject,kind,name,payload,version,archived,last_write,created_at,updated_at)
     VALUES ('wl-fixture','owner','watchlist','Watchlist',?,1,0,'fixture',?,?)`,
  )
    .bind(JSON.stringify({ items: ["NSE:SBIN"] }), nowIso, nowIso)
    .run();
  const watchlist = await call("preflight-scan", "NSE:SBIN", { universePreset: "MY_WATCHLIST", instrumentIds: [] });
  assert.deepEqual(
    watchlist.body.preflight.results.results.map((row) => row.instrumentId),
    ["NSE:SBIN"],
  );
  activeUser = { userId: "alice" };
  const otherList = await call("preflight-scan", "NSE:SBIN", {
    scanRequestVersion: 2,
    universePreset: "MY_WATCHLIST",
    watchlistId: "wl-fixture",
  });
  assert.match(otherList.body.preflight.reason, /selected watchlist is unavailable/);
});
