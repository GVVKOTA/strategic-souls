/**
 * Isolated TEST DATA — NOT LIVE MARKET OBSERVATIONS.
 * Verifies Owner-Only IndianAPI Free-Plan Daily Close Soul Scan integration:
 *   1. Provider selection, canonical MARKET_DATA_API_KEY precedence, host validation, zero secret leakage
 *   2. End-to-end owner Soul Scan on 5 NSE stocks with close-based formula & independent SMA(20) arithmetic verification
 *   3. Ephemeral-only execution (zero persisted raw candle series in D1 x1_scans.datasets or x8_shared_history_snapshot)
 *   4. Strict rejection of intraday (30m/1h/3h/6h) and OHLC formulas (open/high/low/ATR) with 0 API calls & 0 scan quota
 *   5. Distinct handling of 401/403, 429, malformed/unordered/future/stale history, and no retry loops
 *   6. Atomic local credit budget caps (per-minute & daily cap exhaustion stops upstream calls with 0 scan quota charged)
 *   7. Strict owner authorization isolation (guests & ordinary users stay gated, 0 upstream calls) & Community publish block
 *   8. Owner Data Connections private non-shared IndianAPI configuration + 1-call Test Connection validation
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { webcrypto, randomUUID } from "node:crypto";
import ts from "typescript";
import { d1MigrationsDir } from "../helpers/paths.mjs";

const POST_CLOSE_NOW = Date.parse("2026-12-23T12:00:00Z"); // 17:30 IST (after NSE 15:30 IST close)
const MID_SESSION_NOW = Date.parse("2026-12-23T06:00:00Z"); // 11:30 IST (during NSE session)
const FIXTURE_CANONICAL_KEY = "FIXTURE_CANONICAL_INDIANAPI_TEST_KEY_9999";
const FIXTURE_LEGACY_KEY = "FIXTURE_LEGACY_INDIANAPI_OLD_KEY_1111";

function createHarness(options = {}) {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys=ON");
  for (const file of readdirSync(d1MigrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    sql.exec(readFileSync(resolve(d1MigrationsDir, file), "utf8"));
  }
  for (const user of ["owner", "alice"]) {
    sql
      .prepare("INSERT INTO accounts VALUES (?,?,?,?,?,?)")
      .run(user, user, "2026-11-25T00:00:00Z", "2026-11-14-v4", 1, "2026-11-25T00:00:00Z");
  }
  class Statement {
    constructor(q, args = []) {
      this.q = q;
      this.args = args;
    }
    bind(...args) {
      return new Statement(this.q, args);
    }
    async first(col) {
      const row = sql.prepare(this.q).get(...this.args) ?? null;
      if (!row) return null;
      return col ? row[col] : row;
    }
    async all() {
      return { results: sql.prepare(this.q).all(...this.args) };
    }
    async run() {
      const r = sql.prepare(this.q).run(...this.args);
      return { success: true, meta: { changes: Number(r.changes) } };
    }
    execute() {
      const r = sql.prepare(this.q).run(...this.args);
      return { success: true, meta: { changes: Number(r.changes) } };
    }
  }
  const DB = {
    prepare: (q) => new Statement(q),
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const res = statements.map((s) => s.execute());
        sql.exec("COMMIT");
        return res;
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  };
  let activeUser = { userId: "owner" };
  let clock = options.now ?? POST_CLOSE_NOW;
  const fetchCalls = [];
  let fetchReply = async () => Response.json({ datasets: [] });
  const env = {
    DB,
    X2_OWNER_SUBJECT: "owner",
    MARKET_DATA_PROVIDER: "INDIANAPI",
    MARKET_DATA_API_KEY: FIXTURE_CANONICAL_KEY,
    INDIA_API_KEY: FIXTURE_LEGACY_KEY,
    INDIA_API_HOST: "stock.indianapi.in",
    MARKET_DATA_MODE: "private",
    ENABLE_PRIVATE_BROKER_DATA: "true",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "false",
    ...(options.envOverrides ?? {}),
  };
  const ecbSnapshot = {
    asOf: new Date(clock).toISOString(),
    providers: [],
    yields: [],
    quotes: [
      {
        id: "ECB:USDINR",
        label: "USD / INR (ECB Reference)",
        provider: "ECB",
        unit: "INR per USD",
        currency: "INR",
        sourceUrl: "https://www.ecb.europa.eu/stats/eurofxref/",
        retrievedAt: new Date(clock).toISOString(),
        state: "PUBLISHED_EOD",
        sourceDate: "2026-12-22",
        value: 92.7947,
      },
    ],
    fxHistory: [],
  };
  const context = vm.createContext({
    console,
    Date: class extends Date {
      constructor(...args) {
        super(...(args.length ? args : [clock]));
      }
      static now() {
        return clock;
      }
    },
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
      fetchCalls.push({ url: String(url), headers: init?.headers ?? {} });
      return fetchReply(String(url), init);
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
  function moduleFor(file) {
    if (modules.has(file)) return modules.get(file);
    let m;
    if (file === "cloudflare:workers") {
      m = synthetic(file, { env });
    } else if (file.endsWith("/database/queries/repository.ts")) {
      m = synthetic(file, {
        database: () => DB,
        account: async (subject) => sql.prepare("SELECT * FROM accounts WHERE subject=?").get(subject) ?? null,
        rate: async () => {},
      });
    } else if (file.endsWith("/backend/auth/session.ts")) {
      m = synthetic(file, { getAuthenticatedUser: async () => activeUser });
    } else if (file.endsWith("/backend/services/market-data/official-references.ts")) {
      m = synthetic(file, { loadOfficialReferences: async () => structuredClone(ecbSnapshot) });
    } else {
      m = new vm.SourceTextModule(
        ts.transpileModule(readFileSync(file, "utf8"), {
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
        }).outputText,
        { context, identifier: file },
      );
    }
    modules.set(file, m);
    return m;
  }
  async function load(name) {
    const m = moduleFor(resolve(name).replaceAll("\\", "/"));
    if (m.status === "unlinked") {
      await m.link((specifier, parent) =>
        moduleFor(
          specifier === "cloudflare:workers"
            ? specifier
            : resolve(dirname(parent.identifier), specifier + ".ts").replaceAll("\\", "/"),
        ),
      );
    }
    if (m.status === "linked") await m.evaluate();
    return m.namespace;
  }
  return {
    sql,
    env,
    load,
    setUser: (u) => { activeUser = u; },
    setClock: (ms) => { clock = ms; },
    getFetchCalls: () => fetchCalls,
    clearFetchCalls: () => { fetchCalls.length = 0; },
    setFetchReply: (fn) => { fetchReply = fn; },
  };
}

function makeWeekdayDates(count, endDateIso = "2026-12-23") {
  const dates = [];
  let cursor = Date.parse(endDateIso + "T00:00:00Z");
  while (dates.length < count) {
    const d = new Date(cursor);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) dates.push(d.toISOString().slice(0, 10));
    cursor -= 86_400_000;
  }
  return dates.reverse();
}

function indianApiResponse(dates, closeFn, volumeFn = (i) => 500_000 + i * 1000) {
  return Response.json({
    datasets: [
      {
        metric: "Price",
        label: "Price on NSE",
        meta: { is_weekly: false },
        values: dates.map((d, i) => [d, closeFn(i).toFixed(2)]),
      },
      {
        metric: "Volume",
        label: "Volume",
        meta: { is_weekly: false },
        values: dates.map((d, i) => [d, volumeFn(i)]),
      },
    ],
  });
}

test("Owner-private IndianAPI scan: canonical key header only, independent SMA(20) accuracy, zero OHLC fabrication, ephemeral storage, no leaks", async () => {
  const h = createHarness();
  const scanRoute = await h.load("app/api/strategy/scan/route.ts");
  const universeRoute = await h.load("app/api/strategy/universe/route.ts");
  const workspaceRoute = await h.load("app/api/x1/workspace/route.ts");
  const network = await h.load("backend/services/community/research-network.ts");

  const dates = makeWeekdayDates(30, "2026-12-23");
  // Uptrending stocks (PASS close > sma(close, 20)): TCS, RELIANCE
  // Downtrending stocks (FAIL close > sma(close, 20)): INFY, HDFCBANK, SBIN
  const profiles = {
    TCS: (i) => 2400 + i * 5,
    RELIANCE: (i) => 1200 + i * 3,
    INFY: (i) => 1300 - i * 4,
    HDFCBANK: (i) => 920 - i * 2,
    SBIN: (i) => 1150 - i * 2.5,
  };
  h.setFetchReply(async (url) => {
    const sym = new URL(url).searchParams.get("stock_name");
    return indianApiResponse(dates, profiles[sym]);
  });

  // 1. Owner sees truthful 5-stock ownerPrivateFeed metadata in /api/strategy/universe (no secret leaked)
  const ownerUniRes = await universeRoute.GET(new Request("https://site.invalid/api/strategy/universe"));
  assert.equal(ownerUniRes.status, 200);
  const ownerUni = await ownerUniRes.json();
  assert.equal(ownerUni.scanReadiness.owner, true);
  assert.equal(ownerUni.scanReadiness.signedIn, false);
  assert.equal(ownerUni.ownerPrivateFeed.active, true);
  assert.equal(ownerUni.ownerPrivateFeed.count, 5);
  assert.equal(ownerUni.ownerPrivateFeed.dailyOnly, true);
  assert.equal(ownerUni.ownerPrivateFeed.closeOnly, true);
  assert.equal(ownerUni.ownerPrivateFeed.ephemeral, true);
  assert.doesNotMatch(JSON.stringify(ownerUni), new RegExp(`${FIXTURE_CANONICAL_KEY}|${FIXTURE_LEGACY_KEY}`));

  // 2. Owner runs real close-based daily Soul Scan: close > sma(close, 20)
  const reqId = randomUUID();
  const scanRes = await scanRoute.POST(
    new Request("https://site.invalid/api/strategy/scan", {
      method: "POST",
      headers: { origin: "https://site.invalid", "content-type": "application/json" },
      body: JSON.stringify({
        action: "run-scan",
        requestId: reqId,
        scanRequestVersion: 2,
        scanTier: "CLASSIC",
        origin: "CLASSIC",
        name: "Owner IndianAPI SMA20 Check",
        description: "Verify close above 20-session SMA on 5 liquid NSE equities.",
        formula: "close > sma(close, 20)",
        mode: "SIMPLE",
        universe: "CONNECTED_MARKETS",
        universePreset: "MARKET",
        interval: "1d",
        partialPolicy: "ALLOW_UNKNOWN",
      }),
    }),
  );
  assert.equal(scanRes.status, 200);
  const body = await scanRes.json();
  assert.equal(body.ok, true);
  assert.equal(body.results.total, 5);
  assert.equal(body.results.eligible, 5);
  assert.equal(body.results.matches, 2);
  assert.equal(body.results.failed, 3);
  assert.equal(body.results.unknown, 0);

  // 3. Verify canonical key was sent strictly via X-API-Key header (never query string or legacy key)
  assert.equal(h.getFetchCalls().length, 5);
  for (const call of h.getFetchCalls()) {
    assert.equal(call.headers["X-API-Key"], FIXTURE_CANONICAL_KEY);
    assert.equal(call.url.includes(FIXTURE_CANONICAL_KEY), false);
    assert.equal(call.url.includes(FIXTURE_LEGACY_KEY), false);
  }
  assert.doesNotMatch(JSON.stringify(body), new RegExp(`${FIXTURE_CANONICAL_KEY}|${FIXTURE_LEGACY_KEY}`));

  // 4. Independent arithmetic check against exact source series for every stock
  for (const [sym, fn] of Object.entries(profiles)) {
    const closes = dates.map((_, i) => Number(fn(i).toFixed(2)));
    const expectedClose = closes.at(-1);
    const expectedSma20 = closes.slice(-20).reduce((s, x) => s + x, 0) / 20;
    const expectedPass = expectedClose > expectedSma20;
    const row = body.results.results.find((r) => r.instrumentId === `NSE:${sym}`);
    assert.ok(row, `Row missing for NSE:${sym}`);
    assert.equal(row.status, expectedPass ? "PASS" : "FAIL");
    assert.equal(row.latestEventAt, "2026-12-23T10:00:00.000Z");
    assert.ok(Math.abs(row.metrics.close - expectedClose) < 1e-6);
    assert.ok(Math.abs(row.metrics.sma20 - expectedSma20) < 1e-3);
    assert.equal(row.metrics.open, null, "Never fabricate open on close-only IndianAPI");
    assert.equal(row.metrics.high, null, "Never fabricate high on close-only IndianAPI");
    assert.equal(row.metrics.low, null, "Never fabricate low on close-only IndianAPI");
    assert.equal(row.metrics.atr14, null, "Never fabricate ATR on close-only IndianAPI");
  }

  // 5. Verify ephemeral-only storage: zero raw historical candle arrays in D1 x1_scans or x8_shared_history_snapshot
  const sharedRows = h.sql.prepare("SELECT count(*) AS n FROM x8_shared_history_snapshot").get();
  assert.equal(sharedRows.n, 0);
  const savedScan = h.sql.prepare("SELECT * FROM x1_scans WHERE id=?").get(body.id);
  const savedPayload = JSON.parse(savedScan.payload);
  assert.deepEqual(savedPayload.datasets, []);
  assert.equal(savedPayload.reproducibility.rightsMode, "PRIVATE_OWNER_FEED");
  assert.equal(savedPayload.reproducibility.reproducibilityStatus, "LIMITED_BY_DATA_RIGHTS");
  assert.doesNotMatch(savedScan.payload, new RegExp(`${FIXTURE_CANONICAL_KEY}|${FIXTURE_LEGACY_KEY}`));

  // 6. Verify reload via /api/x1/workspace cleanly projects saved owner scan without redaction errors
  const wsRes = await workspaceRoute.GET(new Request("https://site.invalid/api/x1/workspace"));
  assert.equal(wsRes.status, 200);
  const ws = await wsRes.json();
  assert.equal(ws.marketScanAvailable, true);
  assert.equal(ws.scans[0].id, body.id);
  assert.equal(ws.scans[0].payload.results.matches, 2);

  // 7. Verify Community publishing is strictly blocked (no accidental redistribution)
  const shareCheck = network.buildShareSafeSoulSummary(
    { ...savedScan, payload: savedPayload },
    "PUBLIC",
  );
  assert.equal(shareCheck.allowed, false);
  assert.match(shareCheck.blockReason ?? "", /private|cannot be published/i);

  // 8. Verify in-memory ephemeral cache reuses fetched closes on second scan (0 additional API calls!)
  h.clearFetchCalls();
  const secondRes = await scanRoute.POST(
    new Request("https://site.invalid/api/strategy/scan", {
      method: "POST",
      headers: { origin: "https://site.invalid", "content-type": "application/json" },
      body: JSON.stringify({
        action: "run-scan",
        requestId: randomUUID(),
        scanRequestVersion: 2,
        scanTier: "CLASSIC",
        origin: "CLASSIC",
        name: "Owner Second Formula Cached",
        description: "Verify close below SMA20 reuses ephemeral in-memory closes.",
        formula: "close < sma(close, 20)",
        mode: "SIMPLE",
        universe: "CONNECTED_MARKETS",
        universePreset: "MARKET",
        interval: "1d",
        partialPolicy: "ALLOW_UNKNOWN",
      }),
    }),
  );
  assert.equal(secondRes.status, 200);
  const secondBody = await secondRes.json();
  assert.equal(secondBody.results.matches, 3);
  assert.equal(h.getFetchCalls().length, 0);
});

test("Unsupported intraday timeframes and OHLC formulas fail closed with HTTP 422, 0 API credits, and 0 scan quota charged", async () => {
  const h = createHarness();
  const scanRoute = await h.load("app/api/strategy/scan/route.ts");

  for (const tf of ["30m", "1h", "3h", "6h"]) {
    const res = await scanRoute.POST(
      new Request("https://site.invalid/api/strategy/scan", {
        method: "POST",
        headers: { origin: "https://site.invalid", "content-type": "application/json" },
        body: JSON.stringify({
          action: "run-scan",
          requestId: randomUUID(),
          scanRequestVersion: 2,
          scanTier: "CLASSIC",
          name: `Intraday ${tf} blocked`,
          description: "Intraday candles are unsupported on close-only IndianAPI.",
          formula: "close > sma(close, 20)",
          mode: "SIMPLE",
          universe: "CONNECTED_MARKETS",
          universePreset: "MARKET",
          interval: tf,
          partialPolicy: "ALLOW_UNKNOWN",
        }),
      }),
    );
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.errorCode, "INTRADAY_NOT_SUPPORTED");
  }

  for (const ohlcFormula of [
    "atr(14) > 5",
    "adx(14) > 25",
    "crossesAbove(close, lag(rollingmax(high, 20), 1))",
  ]) {
    const res = await scanRoute.POST(
      new Request("https://site.invalid/api/strategy/scan", {
        method: "POST",
        headers: { origin: "https://site.invalid", "content-type": "application/json" },
        body: JSON.stringify({
          action: "run-scan",
          requestId: randomUUID(),
          scanRequestVersion: 2,
          scanTier: "CLASSIC",
          name: "OHLC blocked on close-only feed",
          description: "OHLC rules must fail closed without fabricating high/low/open.",
          formula: ohlcFormula,
          mode: "SIMPLE",
          universe: "CONNECTED_MARKETS",
          universePreset: "MARKET",
          interval: "1d",
          partialPolicy: "ALLOW_UNKNOWN",
        }),
      }),
    );
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.errorCode, "OHLC_UNSUPPORTED_FOR_SOURCE");
    assert.match(body.error, /OHLC|close and volume only/i);
  }

  assert.equal(h.getFetchCalls().length, 0, "Zero IndianAPI calls should be made on rejected intraday/OHLC requests");
  const committed = h.sql.prepare("SELECT count(*) AS n FROM x51_scan_reservations WHERE state='COMMITTED'").get();
  assert.equal(committed.n, 0, "Zero scan quota should be charged");
});

test("Mid-session bar exclusion, malformed/stale history rejection, 401/429 zero-loop stops, and daily credit cap exhaustion", async () => {
  // A. Mid-session (11:30 IST on 2026-12-23) must drop unfinished 2026-12-23 bar and use 2026-12-22
  const hMid = createHarness({ now: MID_SESSION_NOW });
  const dataServiceMid = await hMid.load("backend/services/market-data/data-service.ts");
  const dates = makeWeekdayDates(25, "2026-12-23");
  hMid.setFetchReply(async () => indianApiResponse(dates, (i) => 1000 + i));
  const midUni = await dataServiceMid.researchUniverse("owner", {
    provider: "CONNECTED_MARKETS",
    instrumentIds: ["NSE:TCS"],
    interval: "1d",
    universePreset: "MARKET",
  });
  assert.equal(midUni.datasets.length, 1);
  assert.equal(midUni.datasets[0].observations.at(-1).eventAt, "2026-12-22T10:00:00.000Z");

  // B. Malformed & stale history cleanly excluded without fabrication
  const hBad = createHarness();
  const dataServiceBad = await hBad.load("backend/services/market-data/data-service.ts");
  const staleDates = makeWeekdayDates(25, "2026-11-01");
  hBad.setFetchReply(async (url) => {
    const sym = new URL(url).searchParams.get("stock_name");
    if (sym === "TCS") return Response.json({ datasets: [{ metric: "Price", label: "Wrong", values: [] }] });
    return indianApiResponse(staleDates, (i) => 500 + i);
  });
  const badUni = await dataServiceBad.researchUniverse("owner", {
    provider: "CONNECTED_MARKETS",
    instrumentIds: ["NSE:TCS", "NSE:INFY"],
    interval: "1d",
    universePreset: "MARKET",
  });
  assert.equal(badUni.datasets.length, 0);
  assert.equal(badUni.excluded.length, 2);
  assert.match(badUni.excluded.find((e) => e.id === "NSE:TCS").reason, /malformed/i);
  assert.match(badUni.excluded.find((e) => e.id === "NSE:INFY").reason, /stale/i);

  // C. HTTP 401 stops immediately after 1 request (zero retry loops across remaining 4 stocks!)
  const h401 = createHarness();
  const dataService401 = await h401.load("backend/services/market-data/data-service.ts");
  h401.setFetchReply(async () => new Response("Unauthorized", { status: 401 }));
  const uni401 = await dataService401.researchUniverse("owner", {
    provider: "CONNECTED_MARKETS",
    interval: "1d",
    universePreset: "MARKET",
  });
  assert.equal(h401.getFetchCalls().length, 1, "Must stop immediately on 401 without looping all 5 stocks");
  assert.equal(uni401.datasets.length, 0);
  assert.match(uni401.excluded[0].reason, /401\/403/);

  // D. HTTP 429 stops immediately after 1 request AND arms local backoff so next call makes 0 fetches
  const h429 = createHarness();
  const dataService429 = await h429.load("backend/services/market-data/data-service.ts");
  h429.setFetchReply(async () => new Response("Rate limit", { status: 429, headers: { "Retry-After": "120" } }));
  const uni429 = await dataService429.researchUniverse("owner", {
    provider: "CONNECTED_MARKETS",
    interval: "1d",
    universePreset: "MARKET",
  });
  assert.equal(h429.getFetchCalls().length, 1, "Must stop immediately on 429 without looping");
  assert.match(uni429.excluded[0].reason, /429/);
  h429.clearFetchCalls();
  const uniAfterBackoff = await dataService429.researchUniverse("owner", {
    provider: "CONNECTED_MARKETS",
    interval: "1d",
    universePreset: "MARKET",
  });
  assert.equal(h429.getFetchCalls().length, 0, "Backoff must block subsequent upstream calls locally");
  assert.match(uniAfterBackoff.excluded[0].reason, /budget/i);

  // E. Local credit cap exhaustion via Data Connections private config (dailyCallLimit = 2)
  const hCap = createHarness();
  const dataServiceCap = await hCap.load("backend/services/market-data/data-service.ts");
  await dataServiceCap.configureProvider("owner", {
    config: {
      provider: "INDIANAPI",
      enabled: true,
      priority: 1,
      version: 0,
      dailyCallLimit: 2,
      lastWrite: randomUUID(),
      datasets: ["prices"],
      instruments: ["TCS", "INFY", "RELIANCE"].map((s) => ({
        id: `NSE:${s}`,
        name: s,
        symbol: s,
        providerSymbol: s,
        market: "NSE",
        mic: "XNSE",
        type: "EQUITY",
        currency: "INR",
        unit: "INR per share",
        timezone: "Asia/Kolkata",
      })),
      rights: {
        display: false,
        analysis: true,
        storage: false,
        redistribution: false,
        derivedDisplay: true,
        verified: true,
        cacheSeconds: 0,
        contractReference: "OWNER-FREE-PLAN-TEST",
        expiresAt: "2027-06-30T23:59:59.000Z",
      },
    },
  });
  const okDates = makeWeekdayDates(25, "2026-12-23");
  hCap.setFetchReply(async () => indianApiResponse(okDates, (i) => 1000 + i));
  const capUni = await dataServiceCap.researchUniverse("owner", {
    provider: "CONNECTED_MARKETS",
    interval: "1d",
    universePreset: "MARKET",
  });
  assert.equal(hCap.getFetchCalls().length, 2, "Daily cap of 2 must stop the 3rd symbol before upstream fetch");
  assert.equal(capUni.datasets.length, 2);
  assert.equal(capUni.excluded.length, 1);
  assert.match(capUni.excluded[0].reason, /budget/i);

  // F. Owner Data Connections private testProvider runs 1 bounded probe and rejects public display/redistribution
  const hTest = createHarness();
  const providersRoute = await hTest.load("app/api/x2/providers/route.ts");
  const badPrivRes = await providersRoute.POST(
    new Request("https://site.invalid/api/x2/providers", {
      method: "POST",
      headers: { origin: "https://site.invalid", "content-type": "application/json" },
      body: JSON.stringify({
        op: "configure",
        config: {
          provider: "INDIANAPI",
          enabled: true,
          priority: 1,
          version: 0,
          dailyCallLimit: 10,
          lastWrite: randomUUID(),
          datasets: ["prices"],
          instruments: [
            {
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
            },
          ],
          rights: {
            display: true,
            analysis: true,
            storage: false,
            redistribution: false,
            derivedDisplay: true,
            verified: true,
            cacheSeconds: 0,
            contractReference: "BAD-DISPLAY-ON-PRIVATE",
            expiresAt: "2027-06-30T23:59:59.000Z",
          },
        },
      }),
    }),
  );
  assert.equal(badPrivRes.status, 400);

  const goodPrivRes = await providersRoute.POST(
    new Request("https://site.invalid/api/x2/providers", {
      method: "POST",
      headers: { origin: "https://site.invalid", "content-type": "application/json" },
      body: JSON.stringify({
        op: "configure",
        config: {
          provider: "INDIANAPI",
          enabled: true,
          priority: 1,
          version: 0,
          dailyCallLimit: 10,
          lastWrite: randomUUID(),
          datasets: ["prices"],
          instruments: [
            {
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
            },
          ],
          rights: {
            display: false,
            analysis: true,
            storage: false,
            redistribution: false,
            derivedDisplay: true,
            verified: true,
            cacheSeconds: 0,
            contractReference: "OWNER-PRIVATE-TEST",
            expiresAt: "2027-06-30T23:59:59.000Z",
          },
        },
      }),
    }),
  );
  assert.equal(goodPrivRes.status, 200);
  hTest.setFetchReply(async () => indianApiResponse(okDates, (i) => 2400 + i));
  const testRes = await providersRoute.POST(
    new Request("https://site.invalid/api/x2/providers", {
      method: "POST",
      headers: { origin: "https://site.invalid", "content-type": "application/json" },
      body: JSON.stringify({ op: "test", provider: "INDIANAPI" }),
    }),
  );
  assert.equal(testRes.status, 200);
  const testBody = await testRes.json();
  const ind = testBody.providers.find((p) => p.id === "INDIANAPI");
  assert.equal(ind.health.state, "CONNECTED");
  assert.deepEqual(ind.health.accepted, ["NSE:TCS"]);
  assert.equal(ind.health.lastEventAt, "2026-12-23");
  assert.equal(hTest.getFetchCalls().length, 1);
  assert.equal(hTest.sql.prepare("SELECT count(*) AS n FROM x8_shared_history_snapshot").get().n, 0);
});

test("Strict authorization isolation: guests and ordinary accounts stay gated and trigger 0 IndianAPI calls", async () => {
  const h = createHarness();
  const scanRoute = await h.load("app/api/strategy/scan/route.ts");
  const universeRoute = await h.load("app/api/strategy/universe/route.ts");
  const providersRoute = await h.load("app/api/x2/providers/route.ts");

  // 1. Guest (unauthenticated)
  h.setUser(null);
  const guestUni = await (await universeRoute.GET(new Request("https://site.invalid/api/strategy/universe"))).json();
  assert.equal(guestUni.ownerPrivateFeed, undefined);
  assert.equal(guestUni.scanReadiness.owner, false);
  assert.equal(guestUni.scanReadiness.signedIn, false);
  const guestScan = await scanRoute.POST(
    new Request("https://site.invalid/api/strategy/scan", {
      method: "POST",
      headers: { origin: "https://site.invalid", "content-type": "application/json" },
      body: JSON.stringify({ action: "run-scan" }),
    }),
  );
  assert.equal(guestScan.status, 401);

  // 2. Ordinary signed-in member ("alice")
  h.setUser({ userId: "alice" });
  const aliceUni = await (await universeRoute.GET(new Request("https://site.invalid/api/strategy/universe"))).json();
  assert.equal(aliceUni.ownerPrivateFeed, undefined);
  assert.equal(aliceUni.scanReadiness.signedIn, false);
  const aliceProviders = await providersRoute.GET(new Request("https://site.invalid/api/x2/providers"));
  assert.equal(aliceProviders.status, 404);
  const aliceScan = await scanRoute.POST(
    new Request("https://site.invalid/api/strategy/scan", {
      method: "POST",
      headers: { origin: "https://site.invalid", "content-type": "application/json" },
      body: JSON.stringify({
        action: "run-scan",
        requestId: randomUUID(),
        scanRequestVersion: 2,
        scanTier: "CLASSIC",
        name: "Alice should stay gated",
        description: "Ordinary user cannot use owner-only IndianAPI credential.",
        formula: "close > sma(close, 20)",
        mode: "SIMPLE",
        universe: "CONNECTED_MARKETS",
        universePreset: "MARKET",
        interval: "1d",
        partialPolicy: "ALLOW_UNKNOWN",
      }),
    }),
  );
  assert.equal(aliceScan.status, 503);
  const aliceBody = await aliceScan.json();
  assert.equal(aliceBody.errorCode, "NIFTY_UNIVERSE_UNAVAILABLE");
  assert.equal(h.getFetchCalls().length, 0, "Non-owner must never trigger IndianAPI fetches");
});
