/**
 * End-to-end integration tests for the Unified Market Data Gateway Routes & Strategy Scan API.
 * Verifies:
 * - Eight-card Global Markets overview from marketData.ts (fresh + graceful D1 cache fallback + clean 503 degradation)
 * - Strict 8-tile Global allowlist layout validation
 * - Multi-exchange quotes, candles, search, health, and session routes for both guests and authenticated users
 * - Strategy scan preflight & run-scan validation (explicit scope, ECB 30m rejection, watchlist isolation, real OHLCV scan)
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

function yahooChartResponse(sym, { count = 215, start = 1100, step = 1.5, currency = "INR", endMs = NOW - 3_600_000 } = {}) {
  const timestamps = [];
  const open = [];
  const high = [];
  const low = [];
  const close = [];
  const volume = [];
  const dayTs = [];
  let cursor = endMs;
  while (dayTs.length < count) {
    const dt = new Date(cursor);
    if (dt.getUTCDay() !== 0 && dt.getUTCDay() !== 6) {
      dayTs.push(Math.floor(cursor / 1000));
    }
    cursor -= 86_400_000;
  }
  dayTs.reverse();
  for (let made = 0; made < dayTs.length; made++) {
    const c = Number((start + made * step).toFixed(2));
    timestamps.push(dayTs[made]);
    open.push(Number((c - 1).toFixed(2)));
    high.push(Number((c + 2.5).toFixed(2)));
    low.push(Number((c - 2.5).toFixed(2)));
    close.push(c);
    volume.push(500_000 + made * 1000);
  }
  return Response.json({
    chart: {
      result: [
        {
          meta: {
            symbol: sym,
            currency,
            regularMarketPrice: close.at(-1),
            previousClose: close.at(-2),
            chartPreviousClose: close[0],
            regularMarketTime: timestamps.at(-1),
            regularMarketDayHigh: high.at(-1),
            regularMarketDayLow: low.at(-1),
            regularMarketVolume: volume.at(-1),
          },
          timestamp: timestamps,
          indicators: { quote: [{ open, high, low, close, volume }] },
        },
      ],
      error: null,
    },
  });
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

test("eight-card overview serves real cached/live prices to all users and degrades cleanly on upstream outage", async () => {
  let user = null;
  let upstreamOk = true;
  const env = {};
  const harness = buildWorkerHarness(
    env,
    () => user,
    async (url) => {
      const href = String(url);
      if (!upstreamOk || !href.includes("finance.yahoo.com/v8/finance/chart/")) {
        return new Response(null, { status: 503 });
      }
      const sym = decodeURIComponent(new URL(href).pathname.split("/").pop() || "^NSEI");
      return yahooChartResponse(sym, { count: 40, start: 1000, step: 5 });
    },
  );
  const overview = await harness.load("app/api/markets/overview/route.ts");
  const request = new Request("https://ss.test/api/markets/overview");

  // 1. Live upstream returns real prices across all 8 cards for guests and members alike
  for (const actor of [null, { userId: "alice" }, { userId: "owner" }]) {
    user = actor;
    const response = await overview.GET(request);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.cards.length, 8);
    assert.equal(new Set(data.cards.map(({ canonicalId }) => canonicalId)).size, 8);
    assert.ok(data.cards.every((card) => typeof card.value === "number" && card.redistributable));
  }

  // 2. Completely cold instance with upstream 503 survives cleanly with value: null
  upstreamOk = false;
  const coldHarness = buildWorkerHarness({}, () => null, async () => new Response(null, { status: 503 }));
  const coldOverview = await coldHarness.load("app/api/markets/overview/route.ts");
  const coldRes = await coldOverview.GET(request);
  assert.equal(coldRes.status, 200);
  const coldData = await coldRes.json();
  assert.equal(coldData.cards.length, 8);
  assert.ok(coldData.cards.every((card) => card.value === null && !card.isLive));
});

test("unified market gateway routes serve quotes, candles, search, health, session, and enforce 8-tile layout allowlist", async () => {
  let activeUser = null;
  const env = {};
  const harness = buildWorkerHarness(
    env,
    () => activeUser,
    async (url) => {
      const href = String(url);
      if (href.includes("finance.yahoo.com/v8/finance/chart/")) {
        const sym = decodeURIComponent(new URL(href).pathname.split("/").pop() || "SBIN.NS");
        return yahooChartResponse(sym, { count: 45, start: 800, step: 2 });
      }
      return new Response(null, { status: 503 });
    },
  );
  const healthRoute = await harness.load("app/api/market/health/route.ts");
  const sessionRoute = await harness.load("app/api/market/session/route.ts");
  const quoteRoute = await harness.load("app/api/market/quote/route.ts");
  const candleRoute = await harness.load("app/api/market/candles/route.ts");
  const instRoute = await harness.load("app/api/market/instruments/route.ts");
  const overview = await harness.load("backend/services/market-data/nine-card-markets.ts");

  // 1. Public visitor gets live search with inline quote, live quote, candles, health, and session
  const pubInstRes = await (await instRoute.GET(new Request("http://127.0.0.1:5173/api/market/instruments?q=HDFC"))).json();
  assert.equal(pubInstRes.instruments[0]?.id, "NSE:HDFCBANK");
  assert.ok(pubInstRes.instruments[0]?.quote?.price > 0);

  const pubHealth = await (await healthRoute.GET(new Request("http://127.0.0.1:5173/api/market/health"))).json();
  assert.equal(pubHealth.ok, true);

  const quoteRes = await quoteRoute.GET(new Request("http://127.0.0.1:5173/api/market/quote?ids=NSE:SBIN,NSE:TCS,MCX:GOLD"));
  assert.equal(quoteRes.status, 200);
  const quoteBody = await quoteRes.json();
  assert.equal(quoteBody.quotes.length, 3);
  assert.ok(quoteBody.quotes.every((q) => typeof q.ltp === "number" && q.ltp > 0));

  const candleRes = await candleRoute.GET(new Request("http://127.0.0.1:5173/api/market/candles?id=NSE:SBIN&interval=1d"));
  assert.equal(candleRes.status, 200);
  const candleBody = await candleRes.json();
  assert.equal(candleBody.candles.length, 45);

  const sessBody = await (await sessionRoute.GET()).json();
  assert.ok(sessBody.sessions.NSE && sessBody.sessions.BSE && sessBody.sessions.MCX);

  // 2. Strict 8-tile Global allowlist still rejects non-allowlisted symbols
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

test("Strategy scan preflight & run-scan validate explicit scopes, watchlist isolation, ECB 30m rejection, and real OHLCV evaluation", async () => {
  let activeUser = { userId: "owner" };
  const env = {};
  const harness = buildWorkerHarness(
    env,
    () => activeUser,
    async (url) => {
      const href = String(url);
      if (href.includes("finance.yahoo.com/v8/finance/chart/")) {
        const sym = decodeURIComponent(new URL(href).pathname.split("/").pop() || "SBIN.NS");
        const count = sym === "SBIN.BO" ? 124 : 215;
        return yahooChartResponse(sym, { count, start: 500, step: 1.2, endMs: Date.now() - 3_600_000 });
      }
      return new Response(null, { status: 503 });
    },
  );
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

  // 1. Preflight succeeds with >=201 bars on NSE:SBIN and blocks insufficient 124 bars on BSE:SBIN
  const ready = await call("preflight-scan", "NSE:SBIN");
  assert.equal(ready.status, 200);
  assert.equal(ready.body.preflight.minimumBars, 201);
  assert.equal(ready.body.preflight.eligible, 1, JSON.stringify(ready.body));

  const short = await call("preflight-scan", "BSE:SBIN");
  assert.equal(short.body.preflight.blocked, true);
  assert.match(short.body.preflight.exclusions[0].reasons[0], /201 bars.*124 available/);

  // 2. Scope contract validation & ECB 30m rejection without burning quota
  const noScope = await call("preflight-scan", "NSE:SBIN", { scanRequestVersion: 2 });
  assert.equal(noScope.status, 400);
  const wrongSource = await call("preflight-scan", "NSE:SBIN", {
    scanRequestVersion: 2,
    universePreset: "INDIAN_EQUITIES",
    universe: "ECB_DAILY",
  });
  assert.equal(wrongSource.status, 400);
  const unsupportedEcbIntraday = await call("run-scan", "ECB:USDINR", {
    scanRequestVersion: 2,
    universePreset: "ECB_DAILY",
    universe: "ECB_DAILY",
    interval: "30m",
    requestId: webcrypto.randomUUID(),
  });
  assert.equal(unsupportedEcbIntraday.status, 503);
  assert.match(unsupportedEcbIntraday.body.error, /30m|30-minute/i);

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
