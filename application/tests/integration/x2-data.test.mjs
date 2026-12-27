/** Isolated TEST DATA — NOT MARKET OBSERVATIONS. Actual IndianAPI parsers, service/API and SQLite operations. */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { webcrypto, randomUUID } from "node:crypto";
import ts from "typescript";
import { d1MigrationsDir } from "../helpers/paths.mjs";
const NOW = Date.parse("2026-11-17T12:00:00Z");
class Clock extends Date {
  constructor(...args) {
    super(...(args.length ? args : [NOW]));
  }
  static now() {
    return NOW;
  }
}
const sql = new DatabaseSync(":memory:");
sql.exec("PRAGMA foreign_keys=ON");
for (const file of readdirSync(d1MigrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .sort())
  sql.exec(readFileSync(resolve(d1MigrationsDir, file), "utf8"));
for (const user of ["owner", "alice", "bob"])
  sql
    .prepare("INSERT INTO accounts VALUES (?,?,?,?,?,?)")
    .run(
      user,
      user,
      "2026-11-17T00:00:00Z",
      "2026-11-14-v4",
      1,
      "2026-11-17T00:00:00Z",
    );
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
  execute() {
    return sql.prepare(this.q).run(...this.args);
  }
}
const DB = {
  prepare: (q) => new Statement(q),
  async batch(statements) {
    sql.exec("BEGIN");
    try {
      const r = statements.map((s) => s.execute());
      sql.exec("COMMIT");
      return r;
    } catch (e) {
      sql.exec("ROLLBACK");
      throw e;
    }
  },
};
let currentUser = { userId: "owner" },
  fetchCalls = [],
  failRate = false;
const env = {
  DB,
  INDIA_API_KEY: "TEST_INDIANAPI_FIXTURE_KEY_1234",
  INDIA_API_HOST: "stock.indianapi.in",
  MARKET_DATA_MODE: "private",
  ENABLE_PUBLIC_EXCHANGE_QUOTES: "false",
};
const history = [
  {
    id: "ECB:EURUSD",
    label: "Isolated reference fixture",
    currency: "USD",
    unit: "USD per EUR",
    provider: "ECB",
    sourceUrl: "https://example.invalid/test",
    asOfDate: "2026-11-17",
    retrievedAt: new Clock().toISOString(),
    canAnalyze: true,
    derivation: null,
    points: Array.from({ length: 40 }, (_, i) => ({
      date: new Date(NOW - (39 - i) * 86400000).toISOString().slice(0, 10),
      close: 100 + i,
      knownAt: new Clock().toISOString(),
    })),
  },
];
const market = {
  asOf: new Clock().toISOString(),
  providers: [],
  yields: [],
  quotes: [
    {
      id: "ECB:EURUSD",
      label: "Isolated reference fixture",
      provider: "ECB",
      unit: "USD per EUR",
      currency: "USD",
      sourceUrl: "https://example.invalid/test",
      retrievedAt: new Clock().toISOString(),
      state: "PUBLISHED_EOD",
      sourceDate: "2026-11-17",
      value: 139,
    },
  ],
  fxHistory: history,
};
function bars() {
  return Array.from({ length: 40 }, (_, i) => ({
    date: new Date(NOW - (39 - i) * 86400000).toISOString().slice(0, 10),
    open: 100 + i,
    high: 102 + i,
    low: 99 + i,
    close: 101 + i,
    adjustedClose: 90 + i,
    volume: 10,
    openInterest: null,
    knownAt: new Clock().toISOString(),
    adjustment: "RAW",
    provider: "TEST",
  }));
}
function indianApiHistoricalFixture() {
  const list = bars();
  return Response.json({
    datasets: [
      {
        metric: "Price",
        label: "Price on NSE",
        values: list.map((b) => [b.date, String(b.close)]),
      },
      {
        metric: "Volume",
        label: "Volume",
        values: list.map((b) => [b.date, b.volume, { delivery: 52 }]),
      },
    ],
  });
}
function indianApiStockFixture(sym) {
  return Response.json({
    companyName: `${sym} Limited`,
    currentPrice: { NSE: "140.00", BSE: "139.90" },
    percentChange: "0.72",
  });
}
let fetchReply = (url) => {
  const u = new URL(String(url));
  if (u.pathname === "/historical_data") return indianApiHistoricalFixture();
  if (u.pathname === "/stock")
    return indianApiStockFixture(u.searchParams.get("name") || "TCS");
  if (u.pathname === "/commodities") return Response.json([]);
  return Response.json({});
};
const context = vm.createContext({
  console,
  Date: Clock,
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
  fetch: async (url, init) => {
    fetchCalls.push({ url, init });
    return fetchReply(url, init);
  },
});
const modules = new Map();
function synthetic(id, values) {
  const m = new vm.SyntheticModule(
    Object.keys(values),
    function () {
      for (const [k, v] of Object.entries(values)) this.setExport(k, v);
    },
    { context, identifier: id },
  );
  return m;
}
function resolvePath(spec, parent) {
  if (spec === "cloudflare:workers") return spec;
  const base = resolve(dirname(parent.identifier), spec);
  for (const c of [
    base,
    base + ".ts",
    base + ".tsx",
    base + ".js",
    base + "/index.ts",
  ]) {
    if (existsSync(c)) return c.replaceAll("\\", "/");
  }
  return (base + ".ts").replaceAll("\\", "/");
}
function moduleFor(file) {
  if (modules.has(file)) return modules.get(file);
  let m;
  if (file === "cloudflare:workers") m = synthetic(file, { env });
  else if (file.endsWith("/database/queries/repository.ts"))
    m = synthetic(file, {
      database: () => DB,
      account: async (subject) =>
        sql.prepare("SELECT * FROM accounts WHERE subject=?").get(subject),
      rate: async (key, max, ttl) => {
        if (failRate) throw new Error("quota");
        const r = sql
          .prepare("SELECT count FROM rate_limits WHERE key=?")
          .get(key);
        if ((r?.count ?? 0) >= max) throw new Error("quota");
        sql
          .prepare(
            "INSERT INTO rate_limits VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1",
          )
          .run(key, NOW + ttl);
      },
    });
  else if (file.endsWith("/backend/auth/session.ts"))
    m = synthetic(file, { getAuthenticatedUser: async () => currentUser });
  else if (
    file.endsWith("/backend/services/market-data/official-references.ts")
  )
    m = synthetic(file, {
      loadOfficialReferences: async () => structuredClone(market),
    });
  else
    m = new vm.SourceTextModule(
      ts.transpileModule(readFileSync(file, "utf8"), {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
        },
      }).outputText,
      { context, identifier: file },
    );
  modules.set(file, m);
  return m;
}
async function load(name) {
  const m = moduleFor(resolve(name).replaceAll("\\", "/"));
  if (m.status === "unlinked")
    await m.link((specifier, parent) =>
      moduleFor(resolvePath(specifier, parent)),
    );
  if (m.status === "linked") await m.evaluate();
  return m.namespace;
}
const maths = await load("backend/engines/chart-analytics.ts"),
  provider = await load("backend/services/market-data/providers.ts"),
  service = await load("backend/services/market-data/data-service.ts"),
  dataRoute = await load("app/api/x2/data/route.ts"),
  marketData = await load("src/lib/marketData.ts");
await marketData.getHistoricalOHLCV("NSE:TCS", "1d");
await marketData.getMarketQuote("NSE:TCS");
const fetchCallsAfterSeed = fetchCalls.length;
const instrument = {
  id: "NSE:TCS",
  name: "Tata Consultancy Services",
  symbol: "TCS",
  providerSymbol: "TCS",
  market: "NSE",
  mic: "XNSE",
  type: "EQUITY",
  currency: "INR",
  unit: "INR per share",
  timezone: "Asia/Kolkata",
};
const config = (patch = {}) => ({
  provider: "INDIANAPI",
  enabled: true,
  priority: 1,
  version: 0,
  rights: {
    display: true,
    analysis: true,
    storage: true,
    redistribution: false,
    cacheSeconds: 0,
    verified: true,
    contractReference: "ISOLATED FIXTURE CONTRACT",
    expiresAt: "2027-01-01T00:00:00Z",
  },
  instruments: [instrument],
  datasets: ["prices"],
  dailyCallLimit: 500,
  lastWrite: randomUUID(),
  ...patch,
});
const plain = (v) => JSON.parse(JSON.stringify(v));
test("SMA/EMA warmup, null propagation and Wilder RSI have independent expected values", () => {
  assert.deepEqual(plain(maths.sma([1, 2, 3, 4, 5], 3)), [null, null, 2, 3, 4]);
  assert.deepEqual(plain(maths.ema([1, 2, 3, 4, 5], 3)), [null, null, 2, 3, 4]);
  assert.deepEqual(plain(maths.sma([1, null, 3, 4], 2)), [
    null,
    null,
    null,
    3.5,
  ]);
  assert.equal(maths.rsi(Array(20).fill(4)).at(-1), 50);
  assert.equal(
    maths.rsi(Array.from({ length: 20 }, (_, i) => i + 1)).at(-1),
    100,
  );
  assert.equal(
    maths.rsi(Array.from({ length: 20 }, (_, i) => 100 - i)).at(-1),
    0,
  );
});
test("Bollinger population variance, ATR Wilder seed, MACD and drawdowns are numerical", () => {
  const b = maths.bollinger([1, 2, 3], 3, 2);
  assert.equal(b.middle[2], 2);
  assert.ok(Math.abs(b.upper[2] - (2 + 2 * Math.sqrt(2 / 3))) < 1e-12);
  const c = bars();
  assert.equal(maths.atr(c, 3)[2], 3);
  assert.ok(
    maths.macd(Array.from({ length: 60 }, (_, i) => i + 1)).histogram.at(-1) <
      1e-10,
  );
  assert.deepEqual(
    plain(maths.drawdown([100, 90, 110, 99])),
    [0, -9.999999999999998, 0, -9.999999999999998],
  );
  assert.ok(maths.vwap(c).every((x) => x === null));
});
test("weekly/monthly aggregation preserves OHLC/volume and reference dates without creating source bars", () => {
  const comparison = maths.normalizedComparison(
    [
      { date: "2026-11-01", close: 10, knownAt: "x" },
      { date: "2026-11-02", close: 12, knownAt: "x" },
    ],
    [
      { date: "2026-11-01", close: 20, knownAt: "x" },
      { date: "2026-11-02", close: 18, knownAt: "x" },
    ],
  );
  assert.deepEqual(plain(comparison), [
    { date: "2026-11-01", left: 100, right: 100 },
    { date: "2026-11-02", left: 120, right: 90 },
  ]);
  const c = bars();
  const week = maths.aggregateCandles(c, "1wk");
  assert.equal(
    week.reduce((s, r) => s + r.volume, 0),
    400,
  );
  assert.equal(week[0].open, c[0].open);
  assert.equal(week.at(-1).close, c.at(-1).close);
  assert.equal(maths.aggregateReferences(history[0].points, "1mo").length, 2);
});
test("ratios reject negative earnings/zero equity and comparability requires same fiscal basis", () => {
  const r = maths.financialRatios({
    price: 100,
    eps: -3,
    bookValue: 0,
    netIncome: 10,
    equity: 0,
    debt: 1,
    revenue: 50,
    operatingCash: 15,
    capex: -4,
  });
  assert.equal(r.pe, null);
  assert.equal(r.pb, null);
  assert.equal(r.roe, null);
  assert.equal(r.freeCashFlow, 11);
  assert.equal(r.netMargin, 20);
  assert.equal(
    maths.comparableMetrics(
      [{ metric: "x", value: 1, unit: "USD", period: "2026", basis: "A" }],
      [{ metric: "x", value: 2, unit: "INR", period: "2026", basis: "A" }],
    )[0].comparable,
    false,
  );
});
test("provider config rejects retired/unsupported providers, SSRF symbol, invalid futures and unavailable rights", () => {
  assert.throws(() => provider.validateConfig(config({ provider: "UNKNOWN" })));
  assert.throws(() => provider.validateConfig(config({ provider: "EODHD" })));
  assert.throws(() =>
    provider.validateConfig(
      config({
        instruments: [
          { ...instrument, providerSymbol: "https://evil.invalid" },
        ],
      }),
    ),
  );
  assert.throws(() =>
    provider.validateConfig(
      config({ instruments: [{ ...instrument, type: "FUTURE" }] }),
    ),
  );
  const c = provider.validateConfig(config());
  assert.equal(provider.rightsActive(c, "analysis"), true);
  assert.equal(
    provider.rightsActive(
      { ...c, rights: { ...c.rights, expiresAt: "2020-01-01" } },
      "analysis",
    ),
    false,
  );
  assert.equal(
    provider.secretFrom("INDIANAPI", { INDIA_API_KEY: "demo" }),
    null,
  );
});
test("IndianAPI price parser rejects future dates, malformed payloads, and negative prices cleanly", async () => {
  await assert.rejects(
    () =>
      provider.indianDailyPrices(
        "TCS",
        "FIXTURE_SECRET",
        "stock.indianapi.in",
        async () =>
          Response.json({
            datasets: [
              {
                metric: "Price",
                label: "Price on NSE",
                values: [["2099-01-01", "100"]],
              },
            ],
          }),
      ),
    (e) => e.code === "INVALID_DATA",
  );
  await assert.rejects(
    () =>
      provider.indianDailyPrices(
        "TCS",
        "FIXTURE_SECRET",
        "stock.indianapi.in",
        async () =>
          Response.json({
            datasets: [
              {
                metric: "Price",
                label: "Price on NSE",
                values: [["2026-11-16", "-10"]],
              },
            ],
          }),
      ),
    (e) => e.code === "INVALID_DATA",
  );
  await assert.rejects(
    () =>
      provider.indianDailyPrices(
        "TCS",
        "FIXTURE_SECRET",
        "stock.indianapi.in",
        async () => Response.json({ datasets: [] }),
      ),
    (e) => e.code === "INVALID_DATA",
  );
  const rows = await provider.indianDailyPrices(
    "TCS",
    "FIXTURE_SECRET",
    "stock.indianapi.in",
    async () =>
      Response.json({
        datasets: [
          {
            metric: "Price",
            label: "Price on NSE",
            values: [["2026-11-16", "101.5"]],
          },
          {
            metric: "Volume",
            label: "Volume",
            values: [["2026-11-16", 2500, { delivery: 50 }]],
          },
        ],
      }),
  );
  assert.equal(rows[0].close, 101.5);
  assert.equal(rows[0].volume, 2500);
});
test("fixed-origin fetch rejects redirects, giant bodies and auth failures without leaking token or URL", async () => {
  for (const [status, code] of [
    [302, "PROVIDER_DOWN"],
    [401, "AUTH_FAILED"],
    [429, "RATE_LIMITED"],
  ]) {
    await assert.rejects(
      () =>
        provider.fetchProviderJson(
          new URL("https://stock.indianapi.in/historical_data?stock_name=TCS"),
          { "X-API-Key": "SECRET_FIXTURE" },
          async () => new Response("SECRET_FIXTURE", { status }),
        ),
      (e) => e.code === code && !e.message.includes("SECRET_FIXTURE"),
    );
  }
  await assert.rejects(() =>
    provider.fetchProviderJson(new URL("https://evil.invalid/"), {}),
  );
  await assert.rejects(() =>
    provider.fetchProviderJson(
      new URL("https://stock.indianapi.in/"),
      {},
      async () =>
        new Response("{}", { headers: { "content-length": "1200001" } }),
    ),
  );
});
test("IndianAPI request shape sends X-API-Key header server-side only (never in query string)", async () => {
  let call;
  const fetcher = async (url, init) => {
    call = { url: new URL(url), init };
    return indianApiHistoricalFixture();
  };
  const rows = await provider.indianDailyPrices(
    "TCS",
    "FIXTURE_SECRET",
    "stock.indianapi.in",
    fetcher,
    "1yr",
    5000,
  );
  assert.equal(call.url.origin, "https://stock.indianapi.in");
  assert.equal(call.url.pathname, "/historical_data");
  assert.equal(call.init.headers["X-API-Key"], "FIXTURE_SECRET");
  assert.equal(call.url.searchParams.has("api_key"), false);
  assert.equal(rows[0].close, 101);
  assert.ok(!JSON.stringify(rows).includes("FIXTURE_SECRET"));
});
test("actual service serves honest close-only IndianAPI series (candles: [], references populated) & scan lineage", async () => {
  const a = await service.assetResearch(instrument.id, "alice");
  assert.equal(a.candles.length, 0);
  assert.equal(a.capabilities.candles, false);
  assert.equal(a.references.length, 40);
  assert.equal(a.provider, "IndianAPI");
  assert.equal(a.pointInTime, false);
  assert.equal(a.capabilities.analysis, true);
  const u = await service.researchUniverse("alice", {
    provider: "CONNECTED_MARKETS",
    instrumentIds: [instrument.id],
  });
  assert.equal(u.datasets.length, 1);
  assert.equal(u.datasets[0].observations[0].close, a.references[0].close);
  assert.equal(u.datasets[0].observations[0].open, undefined);
  assert.equal(u.adjusted, false);
  assert.equal(u.pointInTime, false);
  const ecb = await service.researchUniverse("alice", { provider: "ECB" });
  assert.equal(ecb.datasets.length, 1);
  assert.equal(
    ecb.datasets[0].observations[0].knownAt,
    new Clock().toISOString(),
  );
  assert.equal(
    fetchCalls.length,
    fetchCallsAfterSeed,
    "reads must stay strictly cache-only",
  );
});
test("saved chart layouts are private, idempotent, CAS guarded and validate drawing anchors", async () => {
  const payload = {
      mode: "line",
      interval: "1d",
      indicators: ["SMA20"],
      drawings: [
        { id: "level1", type: "level", date1: "2026-11-16", value1: 100 },
      ],
    },
    key = randomUUID();
  const a = await service.saveChartLayout("alice", {
    id: "NSE:TCS",
    version: 0,
    requestKey: key,
    payload,
  });
  assert.equal(a.version, 1);
  assert.equal(
    (
      await service.saveChartLayout("alice", {
        id: "NSE:TCS",
        version: 0,
        requestKey: key,
        payload,
      })
    ).version,
    1,
  );
  assert.equal((await service.chartLayout("bob", "NSE:TCS")).version, 0);
  await assert.rejects(
    () =>
      service.saveChartLayout("alice", {
        id: "NSE:TCS",
        version: 0,
        requestKey: randomUUID(),
        payload,
      }),
    (e) => e.status === 409,
  );
  assert.throws(() =>
    service.validateDrawing({
      id: "bad",
      type: "ray",
      date1: "2026-11-16",
      value1: 100,
    }),
  );
  assert.throws(() =>
    service.validateDrawing({
      id: "bad",
      type: "level",
      date1: "bad",
      value1: Infinity,
    }),
  );
});
test("authenticated API enforces origin/body/consent cleanly", async () => {
  currentUser = { userId: "alice" };
  const good = new Request("https://site.invalid/api/x2/data?id=ECB:EURUSD");
  assert.equal((await dataRoute.GET(good)).status, 200);
  assert.equal(
    (
      await dataRoute.POST(
        new Request("https://site.invalid/api/x2/data", {
          method: "POST",
          headers: {
            origin: "https://evil.invalid",
            "content-type": "application/json",
          },
          body: "{}",
        }),
      )
    ).status,
    403,
  );
  currentUser = null;
  assert.equal((await dataRoute.GET(good)).status, 401);
  currentUser = { userId: "owner" };
});
test("overview feeds Global/watchlists from IndianAPI adapter and bounds scope", async () => {
  const m = await service.loadExtendedMarketData("alice", [instrument.id]);
  assert.equal(m.marketQuotes.length, 1);
  assert.equal(m.marketQuotes[0].value, 140);
  assert.equal(m.marketQuotes[0].provider, "IndianAPI");
  assert.equal(m.quotes.filter((q) => q.id === "ECB:EURUSD").length, 1);
  await assert.rejects(
    () => service.loadExtendedMarketData("alice", Array(9).fill(instrument.id)),
    (e) => e.status === 400,
  );
  const response = await dataRoute.GET(
    new Request("https://site.invalid/api/x2/data?view=instruments"),
  );
  assert.ok(Array.isArray((await response.json()).instruments));
});
test("ten simultaneous identical layout saves create exactly one version; conflicting same-key payload is rejected", async () => {
  const payload = {
      mode: "line",
      interval: "1d",
      indicators: [],
      drawings: [],
    },
    key = randomUUID();
  const values = await Promise.all(
    Array.from({ length: 10 }, () =>
      service.saveChartLayout("alice", {
        id: "NSE:RACE",
        version: 0,
        requestKey: key,
        payload,
      }),
    ),
  );
  assert.ok(values.every((v) => v.version === 1));
  assert.equal(
    sql
      .prepare(
        "SELECT version FROM x2_chart_layouts WHERE subject='alice' AND instrument_id='NSE:RACE'",
      )
      .get().version,
    1,
  );
  const next = randomUUID();
  const results = await Promise.allSettled([
    service.saveChartLayout("alice", {
      id: "NSE:RACE2",
      version: 0,
      requestKey: next,
      payload,
    }),
    service.saveChartLayout("alice", {
      id: "NSE:RACE2",
      version: 0,
      requestKey: next,
      payload: { ...payload, indicators: ["SMA20"] },
    }),
  ]);
  assert.equal(results.filter((v) => v.status === "fulfilled").length, 1);
  assert.equal(results.find((v) => v.status === "rejected").reason.status, 409);
});
test("IndianAPI stock quote & report-periods reject malformed payloads cleanly", async () => {
  await assert.rejects(
    () =>
      provider.indianStockQuote(
        "TCS",
        "FIXTURE_SECRET",
        "stock.indianapi.in",
        async () => Response.json({ error: "not found" }),
      ),
    (e) => e.code === "INVALID_DATA",
  );
  await assert.rejects(
    () =>
      provider.indianReportPeriods(
        "TCS",
        "FIXTURE_SECRET",
        "stock.indianapi.in",
        async () => Response.json({ companyName: "Wrong Co" }),
      ),
    (e) => e.code === "INVALID_DATA",
  );
});
test("display-only data never executes client indicators; derived display is a separate explicit grant", () => {
  const disallowed = {
    capabilities: { analysis: false, derivedDisplay: true },
    get references() {
      throw new Error("Unlicensed calculation accessed observations.");
    },
    get candles() {
      throw new Error("Unlicensed calculation accessed candles.");
    },
  };
  assert.equal(maths.canShowDerived(disallowed), false);
  assert.ok(
    Object.values(maths.assetAnalytics(disallowed)).every(
      (v) => v.length === 0,
    ),
  );
  const a = {
    references: history[0].points,
    candles: [],
    capabilities: { analysis: true, derivedDisplay: false },
  };
  assert.ok(
    Object.values(maths.assetAnalytics(a)).every((v) => v.length === 0),
  );
  assert.equal(
    maths
      .assetAnalytics({
        ...a,
        capabilities: { analysis: true, derivedDisplay: true },
      })
      .SMA20.at(-1),
    129.5,
  );
});
test("IndianAPI MCX commodities parser preserves valid contracts and skips malformed/non-positive LTP entries", async () => {
  const rows = await provider.indianCommodities(
    "FIXTURE_SECRET",
    "stock.indianapi.in",
    async () =>
      Response.json([
        {
          product: "GOLD",
          product_month: "FEB 2027",
          expiry: "05 FEB 2027",
          last_traded_price: 89500,
          close_price: 88900,
          change: 600,
          per_change: 0.67,
          total_quantity_traded: 1000,
          open_interest: 2000,
          price_quotation_unit: "10 GRMS",
          quotation_lot: "1",
          last_traded_time: "2026-11-17 16:00:00",
        },
        { product: "BAD", last_traded_price: -10 },
        { product: "", last_traded_price: 100 },
      ]),
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].product, "GOLD");
  assert.equal(rows[0].ltp, 89500);
  assert.equal(rows[0].expiryIso, "2027-02-05");
});
test("actual strict scan engine accepts service date precision markers without invented publication times", async () => {
  const engine = await load("backend/engines/scan.ts");
  const u = await service.researchUniverse("owner", { provider: "ECB" });
  assert.equal(
    u.datasets[0].observations[0].eventAt,
    history[0].points[0].date + "T00:00:00.000Z",
  );
  assert.equal(
    u.datasets[0].observations[0].knownAt,
    new Clock().toISOString(),
  );
  const report = engine.evaluateScan(
    engine.compileFormula("close > 0"),
    u.datasets,
    u.asOf,
  );
  assert.equal(report.matches, 1);
  assert.equal(report.unknown, 0);
  const connected = await service.researchUniverse("owner", {
    provider: "CONNECTED_MARKETS",
    instrumentIds: [instrument.id],
  });
  const result = engine.evaluateScan(
    engine.compileFormula("close > 0"),
    connected.datasets,
    connected.asOf,
  );
  assert.equal(result.matches, 1);
  assert.equal(result.unknown, 0);
  assert.equal(connected.pointInTime, false);
});
test("real service treats empty scope as the full eligible universe and preserves explicit exact scopes", async () => {
  for (const source of ["ECB", "CONNECTED_MARKETS"]) {
    const unscoped = await service.researchUniverse("owner", {
      provider: source,
    });
    const empty = await service.researchUniverse("owner", {
      provider: source,
      instrumentIds: [],
    });
    assert.ok(
      unscoped.datasets.length > 0,
      "Real fixture source must provide eligible data.",
    );
    assert.deepEqual(
      plain(empty.datasets.map((d) => d.instrumentId)),
      plain(unscoped.datasets.map((d) => d.instrumentId)),
    );
    const exact = await service.researchUniverse("owner", {
      provider: source,
      instrumentIds: [unscoped.datasets[0].instrumentId],
    });
    assert.equal(exact.datasets.length, 1);
    assert.equal(
      exact.datasets[0].instrumentId,
      unscoped.datasets[0].instrumentId,
    );
    const missing = await service.researchUniverse("owner", {
      provider: source,
      instrumentIds: ["BAD:INVALID_SPACE "],
    });
    assert.equal(missing.datasets.length, 0);
  }
});
test("ECB scans use the last reference of each completed week or month", async () => {
  const original = history[0].points;
  history[0].points = Array.from({ length: 74 }, (_, index) => ({
    date: new Date(NOW - (73 - index) * 86_400_000).toISOString().slice(0, 10),
    close: 100 + index,
    knownAt: new Clock().toISOString(),
  }));
  try {
    const cases = {
      "1wk": [
        "09-13",
        "09-20",
        "09-27",
        "10-04",
        "10-11",
        "10-18",
        "10-25",
        "11-01",
        "11-08",
        "11-15",
      ],
      "1mo": ["10-31"],
    };
    for (const [interval, dates] of Object.entries(cases)) {
      const actual = await service.researchUniverse("owner", {
        provider: "ECB",
        interval,
      });
      const observations = actual.datasets[0].observations;
      assert.deepEqual(
        plain(observations.map((row) => row.eventAt)),
        dates.map((date) => `2026-${date}T00:00:00.000Z`),
      );
      assert.ok(
        observations.every((row) => row.knownAt === new Clock().toISOString()),
      );
      assert.equal(actual.lineage[0].interval, interval);
      assert.equal(
        actual.lineage[0].periodPolicy,
        "LAST_REFERENCE_IN_COMPLETED_CALENDAR_PERIOD",
      );
      assert.equal(actual.pointInTime, false);
    }
  } finally {
    history[0].points = original;
  }
  await assert.rejects(
    () =>
      service.researchUniverse("owner", { provider: "ECB", interval: "1min" }),
    (error) => error.status === 400,
  );
});
test("fault injection: 403, 5xx, timeout, and malformed JSON fail closed safely without leaking secrets", async () => {
  for (const [status, code] of [
    [403, "AUTH_FAILED"],
    [500, "PROVIDER_DOWN"],
    [503, "PROVIDER_DOWN"],
  ]) {
    await assert.rejects(
      () =>
        provider.fetchProviderJson(
          new URL("https://stock.indianapi.in/historical_data?stock_name=TCS"),
          { "X-Api-Key": "SECRET_KEY_123" },
          async () => new Response("SECRET_KEY_123", { status }),
        ),
      (e) => e.code === code && !e.message.includes("SECRET_KEY_123"),
    );
  }
  await assert.rejects(
    () =>
      provider.fetchProviderJson(
        new URL("https://stock.indianapi.in/historical_data?stock_name=TCS"),
        {},
        async () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          throw err;
        },
      ),
    (e) => e.code === "PROVIDER_DOWN",
  );
  await assert.rejects(
    () =>
      provider.fetchProviderJson(
        new URL("https://stock.indianapi.in/historical_data?stock_name=TCS"),
        {},
        async () => new Response("{not-json", { status: 200 }),
      ),
    (e) => e.code === "INVALID_DATA",
  );
});
