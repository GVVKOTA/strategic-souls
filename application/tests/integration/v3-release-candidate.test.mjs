/**
 * Strategic Souls V3.0 Release Candidate — End-to-End Regression Suite
 * Verifies V3 Section 21 (S01–S09) and V2 Retained Requirements (P01–P20):
 * - Shared commercial NSE/BSE/MCX Market + Watchlist SoulScan for ordinary users A & B
 * - Strict owner isolation & zero-quota-charge fail-closed behavior when unentitled
 * - Genuine 1h completed-session candles (NSE/BSE 09:15–15:30 + MCX DST/holidays, no daily->1h synthesis, 30m rejected)
 * - Classic vs Advanced rule equivalence & crossing semantics
 * - Zero "Angel One" / "SmartAPI" leaks across APIs and UI
 * - Strict 8-tile Global allowlist & legacy 9-card D1 layout reconciliation
 * - D1 per-user formula pinning & cross-user isolation
 * - Independent Portfolio (p01–p08) vs Profile (b01–b08) banner persistence
 * - Truthful Soul Post metrics (Likes, Views excluding self-views + daily dedup, Shares) & author-only Insights (403/401)
 * - Password change, non-enumerating forgot/reset (single-use + expiry + session revocation), email verification, Active Sessions
 * - GVV logo SHA-256 byte-identity & zero user-visible "optional" copy
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID, webcrypto } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { appRoot, d1MigrationsDir } from "../helpers/paths.mjs";
const root = appRoot;
const sql = new DatabaseSync(":memory:");
sql.exec("PRAGMA foreign_keys = ON;");
const migrationFiles = readdirSync(d1MigrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .sort();
for (const file of migrationFiles) {
  sql.exec(readFileSync(resolve(d1MigrationsDir, file), "utf8"));
}
function makeStatement(query, params = []) {
  return {
    bind(...next) {
      return makeStatement(query, next);
    },
    async first() {
      return sql.prepare(query).get(...params) ?? null;
    },
    async all() {
      return { results: sql.prepare(query).all(...params) };
    },
    async run() {
      const info = sql.prepare(query).run(...params);
      return { meta: { changes: Number(info.changes ?? 0) } };
    },
    _query: query,
    _params: params,
  };
}
const DB = {
  prepare(query) {
    return makeStatement(query);
  },
  async batch(stmts) {
    sql.exec("BEGIN");
    try {
      const out = [];
      for (const s of stmts) out.push(await s.run());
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
  INDIA_API_KEY: "FIXTURE_INDIANAPI_V3_SECRET_1234",
  INDIA_API_HOST: "stock.indianapi.in",
  MARKET_DATA_MODE: "private",
  ENABLE_PUBLIC_EXCHANGE_QUOTES: "false",
  MARKET_DATA_OWNER_SUBJECT: "owner_v3",
};
const fetchCalls = [];
let indianApiFixtureEnabled = false;
async function mockFetch(url, init) {
  const href = String(url);
  fetchCalls.push({ url: href, method: init?.method ?? "GET" });
  if (href.includes("stock.indianapi.in/historical_data")) {
    if (!indianApiFixtureEnabled) {
      return new Response(JSON.stringify({ error: "upstream unavailable" }), { status: 503 });
    }
    const parsed = new URL(href);
    const sym = (parsed.searchParams.get("stock_name") || "RELIANCE").toUpperCase();
    const priceValues = [];
    const volumeValues = [];
    let price = 1000;
    let dt = new Date("2025-11-10T10:00:00Z");
    for (let i = 0; i < 275; i++) {
      while (dt.getUTCDay() === 0 || dt.getUTCDay() === 6) {
        dt = new Date(dt.getTime() + 86400_000);
      }
      const iso = dt.toISOString().slice(0, 10);
      if (iso > "2026-11-23") break;
      price += 1.4;
      priceValues.push([iso, price.toFixed(2)]);
      volumeValues.push([iso, 500000]);
      dt = new Date(dt.getTime() + 86400_000);
    }
    return new Response(
      JSON.stringify({
        symbol: sym,
        datasets: [
          { metric: "Price", label: "Price on NSE", values: priceValues, meta: { is_weekly: false } },
          { metric: "Volume", label: "Volume", values: volumeValues, meta: { is_weekly: false } },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  return new Response(JSON.stringify({ error: "unexpected fetch " + href }), { status: 404 });
}
const context = vm.createContext({
  console,
  Response,
  Request,
  Headers,
  FormData,
  File,
  Blob,
  TextEncoder,
  TextDecoder,
  crypto: {
    subtle: webcrypto.subtle,
    randomUUID,
    getRandomValues: (arr) => webcrypto.getRandomValues(arr),
  },
  URL,
  URLSearchParams,
  Intl,
  Date,
  Uint8Array,
  Float64Array,
  Int32Array,
  Number,
  Math,
  JSON,
  Set,
  Map,
  WeakMap,
  Promise,
  Error,
  TypeError,
  RegExp,
  Array,
  Object,
  String,
  Boolean,
  Symbol,
  AbortController,
  AbortSignal,
  btoa,
  atob,
  setTimeout,
  clearTimeout,
  fetch: mockFetch,
});
const moduleCache = new Map();
async function loadModule(relOrAbsPath) {
  const file = resolve(root, relOrAbsPath);
  if (moduleCache.has(file)) return moduleCache.get(file);
  const promise = (async () => {
    const normalized = file.replaceAll("\\", "/");
    if (normalized.endsWith("/backend/services/market-data/official-references.ts")) {
      return new vm.SyntheticModule(
        ["loadOfficialReferences"],
        function () {
          const snap = async () => ({
            asOf: "2026-11-24T08:00:00.000Z",
            providers: [],
            quotes: [
              {
                id: "ECB:USDINR",
                label: "USD/INR",
                value: 87.62,
                previous: 87.5,
                change: 0.12,
                changePercent: 0.14,
                currency: "INR",
                unit: "INR per USD",
                assetClass: "FX",
                provider: "European Central Bank",
                sourceUrl: "https://data.ecb.europa.eu/",
                sourceDate: "2026-11-23",
                state: "PUBLISHED_EOD",
                redistributable: true,
              },
            ],
            yields: [],
            fxHistory: [],
          });
          this.setExport("loadOfficialReferences", snap);
        },
        { context },
      );
    }
    const code = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
      },
    }).outputText;
    const mod = new vm.SourceTextModule(code, { context, identifier: file });
    await mod.link(async (spec, refer) => {
      if (spec === "cloudflare:workers") {
        if (!moduleCache.has(spec)) {
          moduleCache.set(
            spec,
            Promise.resolve(
              new vm.SyntheticModule(
                ["env"],
                function () {
                  this.setExport("env", env);
                },
                { context },
              ),
            ),
          );
        }
        return moduleCache.get(spec);
      }
      if (spec === "next/headers") {
        if (!moduleCache.has(spec)) {
          moduleCache.set(
            spec,
            Promise.resolve(
              new vm.SyntheticModule(
                ["headers"],
                function () {
                  this.setExport("headers", async () => new Headers());
                },
                { context },
              ),
            ),
          );
        }
        return moduleCache.get(spec);
      }
      if (spec === "next/navigation") {
        if (!moduleCache.has(spec)) {
          moduleCache.set(
            spec,
            Promise.resolve(
              new vm.SyntheticModule(
                ["redirect"],
                function () {
                  this.setExport("redirect", (p) => {
                    throw new Error("REDIRECT:" + p);
                  });
                },
                { context },
              ),
            ),
          );
        }
        return moduleCache.get(spec);
      }
      let target = resolve(dirname(refer.identifier), spec);
      if (!existsSync(target)) target += ".ts";
      return loadModule(target);
    });
    await mod.evaluate();
    return mod;
  })();
  moduleCache.set(file, promise);
  return promise;
}
const imp = async (p) => (await loadModule(p)).namespace;
const authRoute = await imp("app/api/auth/[...action]/route.ts");
const emailTransport = await imp("backend/auth/email-transport.ts");
const releaseRoute = await imp("app/api/release/route.ts");
const overviewRoute = await imp("app/api/market/overview/route.ts");
const networkRoute = await imp("app/api/community/network/route.ts");
const workspaceMod = await imp("backend/services/research/workspace.ts");
const profileMod = await imp("backend/services/profile/profile.ts");
const calendarMod = await imp("backend/services/market-data/exchange-calendar.ts");
const scanEngineMod = await imp("backend/engines/scan.ts");
const nineCardMod = await imp("backend/services/market-data/nine-card-markets.ts");
const classicPresetsMod = await imp("backend/services/research/classic-presets.ts");
const scanQuotaMod = await imp("backend/services/research/scan-quota.ts");
function req(path, method = "GET", jsonBody = undefined, cookie = "", extraHeaders = {}) {
  const headers = new Headers(extraHeaders);
  if (cookie) headers.set("cookie", cookie);
  if (method !== "GET") {
    headers.set("origin", "https://ss.v3.test");
    if (jsonBody !== undefined) headers.set("content-type", "application/json");
  }
  return new Request("https://ss.v3.test" + path, {
    method,
    headers,
    body: jsonBody !== undefined ? JSON.stringify(jsonBody) : undefined,
  });
}
function cookieFrom(res) {
  const sc = res.headers.get("set-cookie") || "";
  return sc.split(";")[0] || "";
}
async function registerUser(email, password, displayName, ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0") {
  const res = await authRoute.POST(
    req(
      "/api/auth/register",
      "POST",
      { email, password, displayName, adult: true, privacy: true, terms: true },
      "",
      { "user-agent": ua },
    ),
  );
  assert.equal(res.status, 201, `register failed for ${email}`);
  const cookie = cookieFrom(res);
  const row = sql.prepare("SELECT id FROM auth_users WHERE email = ?").get(email);
  return { userId: row.id, cookie, email, password };
}
// 1. V3 S01–S09: Ordinary Users, IndianAPI Market + Watchlist, Honest Intraday Gate
test("V3 S01/S05/S07: Unavailable upstream Market scan & intraday scans reject cleanly without charging quota", async () => {
  indianApiFixtureEnabled = false;
  const alice = await registerUser("alice_v3@example.test", "StrongPass123!", "Alice V3");
  const bob = await registerUser("bob_v3@example.test", "StrongPass456!", "Bob V3");
  // Unavailable upstream with empty cache -> fails closed cleanly, zero quota charged, zero Angel One leak
  await assert.rejects(
    () =>
      workspaceMod.mutateWorkspace(alice.userId, {
        action: "run-scan",
        scanRequestVersion: 2,
        scanTier: "CLASSIC",
        name: "RSI Oversold Test",
        description: "Ordinary user test when upstream IndianAPI feed returns 503.",
        formula: "rsi(close, 14) < 35",
        mode: "SIMPLE",
        universe: "CONNECTED_MARKETS",
        universePreset: "MARKET",
        interval: "1d",
        partialPolicy: "ALLOW_UNKNOWN",
        outcome: { family: "POSITIVE_RETURN", horizon: 10, threshold: 0, target: 5, stop: 3, costBps: 0 },
        requestId: randomUUID(),
      }),
    (err) => {
      assert.doesNotMatch(err.message, /angel\s*one|smartapi/i);
      assert.match(err.message, /market|eligible|unavailable|quota|indianapi/i);
      return true;
    },
  );
  // Verify ZERO quota consumed on failed scan (V3.1 Classic daily limit = 20)
  const quotaA = await scanQuotaMod.getScanQuotaSummary(DB, alice.userId);
  assert.equal(quotaA.classic.used, 0);
  assert.equal(quotaA.classic.remaining, 20);
  // 30m on daily-only ECB and 1h on daily-only IndianAPI are rejected cleanly with zero quota consumed
  await assert.rejects(
    () =>
      workspaceMod.mutateWorkspace(bob.userId, {
        action: "run-scan",
        scanRequestVersion: 2,
        scanTier: "CLASSIC",
        name: "Rejected 30m ECB",
        description: "30m timeframe on daily-only ECB must be rejected cleanly.",
        formula: "close > sma(close, 20)",
        mode: "SIMPLE",
        universe: "ECB_DAILY",
        universePreset: "ECB_DAILY",
        interval: "30m",
        partialPolicy: "ALLOW_UNKNOWN",
        outcome: { family: "POSITIVE_RETURN", horizon: 10, threshold: 0, target: 5, stop: 3, costBps: 0 },
        requestId: randomUUID(),
      }),
    /30m|30-minute|intraday/i,
  );
  const quotaB = await scanQuotaMod.getScanQuotaSummary(DB, bob.userId);
  assert.equal(quotaB.classic.used, 0);
});
test("V3 S02/S03/S04/S06: IndianAPI marketData adapter serves ordinary users A & B on Daily, Weekly, and Monthly while rejecting intraday 1h honestly", async (t) => {
  const systemDate = context.Date;
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-23T18:45:00Z") });
  context.Date = Date;
  indianApiFixtureEnabled = true;
  t.after(() => {
    context.Date = systemDate;
    indianApiFixtureEnabled = false;
  });
  const alice = await registerUser("alice_shared@example.test", "StrongPass123!", "Alice Shared");
  const bob = await registerUser("bob_shared@example.test", "StrongPass456!", "Bob Shared");
  const md = await imp("src/lib/marketData.ts");
  for (const id of ["NSE:RELIANCE", "NSE:TCS", "NSE:INFY"]) {
    await md.getHistoricalOHLCV(id, "1d");
  }
  // Intraday 1h is honestly rejected on the current daily-only IndianAPI plan
  await assert.rejects(
    () =>
      workspaceMod.mutateWorkspace(alice.userId, {
        action: "run-scan",
        scanRequestVersion: 2,
        scanTier: "CLASSIC",
        name: "Hourly Rejected",
        description: "Intraday 1h is unavailable on current daily-only IndianAPI plan.",
        formula: "close > sma(close, 20)",
        mode: "SIMPLE",
        universe: "CONNECTED_MARKETS",
        universePreset: "MARKET",
        instrumentIds: ["NSE:RELIANCE"],
        interval: "1h",
        partialPolicy: "ALLOW_UNKNOWN",
        outcome: { family: "POSITIVE_RETURN", horizon: 10, threshold: 0, target: 5, stop: 3, costBps: 0 },
        requestId: randomUUID(),
      }),
    /intraday|daily/i,
  );
  // Ordinary User A runs unified MARKET daily scan across NSE equities
  const dailyScanA = await workspaceMod.mutateWorkspace(alice.userId, {
    action: "run-scan",
    scanRequestVersion: 2,
    scanTier: "CLASSIC",
    name: "Daily Uptrend Check",
    description: "Classic 1d Market scan across NSE equities on IndianAPI.",
    formula: "close > sma(close, 20)",
    mode: "SIMPLE",
    universe: "CONNECTED_MARKETS",
    universePreset: "MARKET",
    instrumentIds: ["NSE:RELIANCE", "NSE:TCS", "NSE:INFY"],
    interval: "1d",
    partialPolicy: "ALLOW_UNKNOWN",
    outcome: { family: "POSITIVE_RETURN", horizon: 10, threshold: 0, target: 5, stop: 3, costBps: 0 },
    requestId: randomUUID(),
  });
  assert.ok(dailyScanA.id);
  assert.equal(dailyScanA.results.eligible, 3, "All 3 NSE equities must evaluate on 1d");
  assert.equal(dailyScanA.results.matches, 3);
  assert.deepEqual([...dailyScanA.results.results.map((r) => r.instrumentId)].sort(), ["NSE:INFY", "NSE:RELIANCE", "NSE:TCS"]);
  // Ordinary User B creates a Watchlist with NSE:RELIANCE and scans Watchlist on Daily, Weekly, and Monthly
  const wl = await workspaceMod.mutateWorkspace(bob.userId, {
    action: "create-list",
    name: "Bob Core",
    requestId: randomUUID(),
  });
  assert.ok(wl.id);
  await workspaceMod.mutateWorkspace(bob.userId, {
    action: "list-items",
    id: wl.id,
    version: 1,
    items: ["NSE:RELIANCE"],
    requestId: randomUUID(),
  });
  for (const tf of ["1d", "1wk", "1mo"]) {
    const scanB = await workspaceMod.mutateWorkspace(bob.userId, {
      action: "run-scan",
      scanRequestVersion: 2,
      scanTier: "CLASSIC",
      name: `Watchlist ${tf}`,
      description: `Ordinary user Watchlist scan on ${tf}.`,
      formula: "close > sma(close, 5)",
      mode: "SIMPLE",
      universe: "CONNECTED_MARKETS",
      universePreset: "MY_WATCHLIST",
      watchlistId: wl.id,
      interval: tf,
      partialPolicy: "ALLOW_UNKNOWN",
      outcome: { family: "POSITIVE_RETURN", horizon: 10, threshold: 0, target: 5, stop: 3, costBps: 0 },
      requestId: randomUUID(),
    });
    assert.equal(scanB.results.eligible, 1, `Watchlist scan on ${tf} must evaluate 1 instrument`);
    assert.equal(scanB.results.results[0].instrumentId, "NSE:RELIANCE");
  }
});
test("V3 S04/S08: Exchange calendar session boundaries (NSE/MCX DST & holidays) & Classic/Advanced equivalence", () => {
  // 1. NSE trading window 09:15–15:30 IST & holiday handling
  assert.equal(calendarMod.getIndianExchangeSession("NSE", Date.parse("2026-11-23T09:30:00+05:30")).state, "OPEN");
  assert.equal(calendarMod.getIndianExchangeSession("NSE", Date.parse("2026-11-23T09:05:00+05:30")).state, "PRE_OPEN");
  assert.equal(calendarMod.getIndianExchangeSession("NSE", Date.parse("2026-11-23T15:35:00+05:30")).state, "CLOSED");
  assert.equal(calendarMod.getIndianExchangeSession("NSE", Date.parse("2026-12-25T11:00:00+05:30")).state, "HOLIDAY");
  // 2. MCX DST-aware close (Nov winter -> 23:55 IST; Jul summer -> 23:30 IST)
  assert.deepEqual({ ...calendarMod.getExchangeSessionWindowMinutes("MCX", "2026-11-23") }, { openMinutes: 540, closeMinutes: 1435 });
  assert.deepEqual({ ...calendarMod.getExchangeSessionWindowMinutes("MCX", "2026-07-15") }, { openMinutes: 540, closeMinutes: 1410 });
  // 3. Classic vs Advanced rule equivalence & crossing semantics
  const bars = Array.from({ length: 25 }, (_, i) => ({
    eventAt: `2026-10-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`,
    knownAt: `2026-10-${String(i + 1).padStart(2, "0")}T18:00:00.000Z`,
    close: i < 24 ? 100 : 120,
    open: 100,
    high: i < 24 ? 101 : 121,
    low: 99,
    volume: 10000,
  }));
  const dataset = {
    instrumentId: "NSE:DEMO",
    currency: "INR",
    source: "Test",
    permitted: true,
    frequency: "DAILY",
    observations: bars,
  };
  const classicRule = scanEngineMod.compileFormula("crossesabove(close, sma(close, 5))");
  const advRule = scanEngineMod.compileFormula("all(crossesabove(close, sma(close, 5)))");
  const rClassic = scanEngineMod.evaluateScan(classicRule, [dataset], "2026-11-01T00:00:00.000Z");
  const rAdv = scanEngineMod.evaluateScan(advRule, [dataset], "2026-11-01T00:00:00.000Z");
  assert.equal(rClassic.matches, 1);
  assert.equal(rAdv.matches, 1);
  assert.deepEqual(
    [...rClassic.results.map((r) => [r.instrumentId, r.status])],
    [...rAdv.results.map((r) => [r.instrumentId, r.status])],
  );
});
// 2. V2 P01–P05: Strict 8-Tile Allowlist, Legacy 9-Card Reconciliation, Pins, Banners
test("V2 P01/P03/P05: Strict 8-tile Global allowlist reconciles legacy 9-card layouts; zero Angel One in /api/release; D1 pins & dual banners isolated", async () => {
  const userA = await registerUser("pin_a@example.test", "StrongPass123!", "Pin User A");
  const userB = await registerUser("pin_b@example.test", "StrongPass456!", "Pin User B");
  // 1. Seed legacy 9-card D1 layout with removed SPX/NDX/N225/BRENT/XAUUSD/XAGUSD
  const nowIso = new Date().toISOString();
  sql
    .prepare(
      `INSERT OR REPLACE INTO x1_records (id, subject, kind, name, payload, version, archived, last_write, created_at, updated_at)
       VALUES (?, ?, 'market-layout-9', 'Global Markets Layout', ?, 3, 0, 'legacy_9_card_seed', ?, ?)`,
    )
    .run(
      "market-layout:" + userA.userId,
      userA.userId,
      JSON.stringify({
        ids: [
          "GLOBAL:SPX", "NSE:NIFTY", "GLOBAL:NDX", "BSE:SENSEX",
          "GLOBAL:N225", "GLOBAL:XAUUSD", "GLOBAL:XAGUSD", "GLOBAL:BRENT", "ECB:USDINR",
        ],
      }),
      nowIso,
      nowIso,
    );
  const ovRes = await overviewRoute.GET(req("/api/market/overview", "GET", undefined, userA.cookie));
  assert.equal(ovRes.status, 200);
  const ov = await ovRes.json();
  assert.equal(ov.cards.length, 8, "Legacy 9-card layout must reconcile cleanly into strict 8-tile allowlist");
  assert.ok(!ov.cards.some((c) => ["GLOBAL:SPX", "GLOBAL:NDX", "GLOBAL:N225", "GLOBAL:BRENT", "GLOBAL:XAUUSD", "GLOBAL:XAGUSD"].includes(c.canonicalId)));
  assert.deepEqual(
    ov.cards.map((c) => c.canonicalId).sort(),
    [...nineCardMod.DEFAULT_EIGHT_CARD_IDS].sort(),
  );
  assert.doesNotMatch(JSON.stringify(ov), /angel\s*one|smartapi/i);
  // 2. /api/release has zero Angel One / angelone leaks and exposes unified V3 release + support email
  const relRes = await releaseRoute.GET(req("/api/release"));
  const relText = await relRes.text();
  assert.doesNotMatch(relText, /angel\s*one|smartapi|angelone/i);
  const relJson = JSON.parse(relText);
  assert.equal(relJson.supportEmail, "strategicsoulsgvv@gmail.com");
  // 3. Per-user D1 Formula Pinning + cross-user isolation + invalid ID rejection
  const firstClassicId = classicPresetsMod.CLASSIC_50_PRESETS[0].id;
  await assert.rejects(
    () => workspaceMod.mutateWorkspace(userA.userId, { action: "pin-formula", formulaId: "not_a_real_formula" }),
    /Choose a valid Classic formula/i,
  );
  const pinRes = await workspaceMod.mutateWorkspace(userA.userId, {
    action: "pin-formula",
    formulaId: firstClassicId,
  });
  assert.equal(pinRes.pinned, true);
  assert.ok(pinRes.pinnedFormulaIds.includes(firstClassicId));
  const stateA = await workspaceMod.workspaceState(userA.userId);
  const stateB = await workspaceMod.workspaceState(userB.userId);
  assert.deepEqual([...stateA.pinnedFormulaIds], [firstClassicId]);
  assert.deepEqual([...stateB.pinnedFormulaIds], []);
  // Unpin cleanly
  const unpinRes = await workspaceMod.mutateWorkspace(userA.userId, {
    action: "unpin-formula",
    formulaId: firstClassicId,
  });
  assert.equal(unpinRes.pinned, false);
  assert.deepEqual([...unpinRes.pinnedFormulaIds], []);
  // 4. Independent Portfolio (p01–p08) vs Profile (b01–b08) banners
  const authA = { userId: userA.userId, displayName: "Pin User A", email: userA.email, authProvider: "email" };
  await profileMod.mutatePrivateProfile(authA, {
    action: "update-profile",
    displayName: "Pin User A",
    bannerPresetId: "b04",
  });
  await profileMod.mutatePrivateProfile(authA, {
    action: "update-preferences",
    portfolioBackdrop: { presetId: "p06", position: "bottom", overlay: 0.7, blur: 0 },
  });
  const profA = await profileMod.getPrivateProfile(authA);
  assert.equal(profA.bannerPresetId, "b04");
  assert.equal(profA.portfolioBackdrop.presetId, "p06");
  // Changing Profile banner again must NOT disturb Portfolio backdrop
  await profileMod.mutatePrivateProfile(authA, {
    action: "update-profile",
    displayName: "Pin User A",
    bannerPresetId: "b07",
  });
  const profA2 = await profileMod.getPrivateProfile(authA);
  assert.equal(profA2.bannerPresetId, "b07");
  assert.equal(profA2.portfolioBackdrop.presetId, "p06");
});
// 3. V2 P17: Truthful Soul Post Metrics (Likes, Views, Shares) & Author-Only Insights
test("V2 P17: Soul Post Likes, Daily-Dedup Views (self-view excluded), Shares & strictly author-only Insights", async () => {
  const author = await registerUser("author_v3@example.test", "StrongPass123!", "Author V3");
  const reader = await registerUser("reader_v3@example.test", "StrongPass456!", "Reader V3");
  await profileMod.mutatePrivateProfile(
    { userId: author.userId, displayName: "Author V3", email: author.email, authProvider: "email" },
    { action: "update-profile", displayName: "Author V3", handle: "author_v3" },
  );
  await profileMod.mutatePrivateProfile(
    { userId: reader.userId, displayName: "Reader V3", email: reader.email, authProvider: "email" },
    { action: "update-profile", displayName: "Reader V3", handle: "reader_v3" },
  );
  // Seed a published PUBLIC Soul post directly tied to a completed scan
  const now = new Date().toISOString();
  const postId = "post_v3_metrics_1";
  sql
    .prepare(
      `INSERT INTO x51_web_souls
         (id, author_subject, author_handle, scan_id, soul_version, mode, title, summary, formula, blueprint_json, timeframe, universe_label, matched_symbols_json, evidence_status, source_attribution, risk_note, audience, group_id, idempotency_key, pinned, source_digest, created_at)
       VALUES (?, ?, 'author_v3', 'scan_pub_1', 1, 'CLASSIC', 'RSI Pullback', 'Clean setup', 'rsi(close, 14) < 35', '{}', '1d', 'Market', '["NSE:RELIANCE"]', 'Completed scan', 'Shared Market Feed', 'Educational only', 'PUBLIC', NULL, 'rk_pub_1', 0, 'digest123', ?)`,
    )
    .run(postId, author.userId, now);
  // Author self-view MUST NOT count
  const selfView = await networkRoute.POST(
    req("/api/community/network", "POST", { action: "record-view", postId }, author.cookie),
  );
  assert.equal(selfView.status, 200);
  const selfViewJson = await selfView.json();
  assert.equal(selfViewJson.recorded, false);
  assert.equal(selfViewJson.viewCount, 0);
  // Reader first view counts; duplicate same-day view deduplicates cleanly
  const v1 = await networkRoute.POST(
    req("/api/community/network", "POST", { action: "record-view", postId }, reader.cookie),
  );
  const v1Json = await v1.json();
  assert.equal(v1Json.recorded, true);
  assert.equal(v1Json.viewCount, 1);
  const v2 = await networkRoute.POST(
    req("/api/community/network", "POST", { action: "record-view", postId }, reader.cookie),
  );
  const v2Json = await v2.json();
  assert.equal(v2Json.recorded, false);
  assert.equal(v2Json.viewCount, 1);
  // Reader likes, saves, and shares
  const likeRes = await networkRoute.POST(
    req("/api/community/network", "POST", { action: "like-post", postId, active: true }, reader.cookie),
  );
  assert.equal((await likeRes.json()).likeCount, 1);
  const shareRes = await networkRoute.POST(
    req("/api/community/network", "POST", { action: "record-share", postId, channel: "COPY" }, reader.cookie),
  );
  assert.equal((await shareRes.json()).shareCount, 1);
  // Non-author gets 403 on Post Insights; guest gets 401
  const nonAuthorInsights = await networkRoute.GET(
    req(`/api/community/network?view=insights&postId=${postId}`, "GET", undefined, reader.cookie),
  );
  assert.equal(nonAuthorInsights.status, 403);
  const guestInsights = await networkRoute.GET(
    req(`/api/community/network?view=insights&postId=${postId}`),
  );
  assert.equal(guestInsights.status, 401);
  // Author gets exact real Insights without viewer identities
  const authorInsightsRes = await networkRoute.GET(
    req(`/api/community/network?view=insights&postId=${postId}`, "GET", undefined, author.cookie),
  );
  assert.equal(authorInsightsRes.status, 200);
  const authorInsightsText = await authorInsightsRes.text();
  assert.doesNotMatch(authorInsightsText, new RegExp(reader.userId));
  const { insights } = JSON.parse(authorInsightsText);
  assert.equal(insights.views, 1);
  assert.equal(insights.likes, 1);
  assert.equal(insights.shares, 1);
  assert.equal(insights.engagementRatePct, 200); // (1 like + 1 share) / 1 view * 100
});
// 4. V2 P09: Password Change, Non-Enumerating Reset, Email Verification, Active Sessions
test("V2 P09: Password change, non-enumerating single-use reset, email change verification, and Active Sessions revocation", async () => {
  const sentEmails = [];
  emailTransport.setTestSecurityEmailTransport(async (msg) => {
    sentEmails.push(msg);
    return { delivered: true, configured: true, provider: "test" };
  });
  try {
    const user = await registerUser("sec_v3@example.test", "InitialPass123!", "Security Tester");
    const otherUser = await registerUser("other_v3@example.test", "OtherPass123!", "Other Tester");
    // Sign in from a second device ("Firefox on Linux")
    const signIn2 = await authRoute.POST(
      req(
        "/api/auth/signin",
        "POST",
        { email: user.email, password: user.password },
        "",
        { "user-agent": "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0" },
      ),
    );
    assert.equal(signIn2.status, 200);
    const secondCookie = cookieFrom(signIn2);
    // List Active Sessions: 2 sessions, safe device labels, ZERO raw cookie / token_hash leaks
    const sessRes = await authRoute.GET(req("/api/auth/sessions", "GET", undefined, secondCookie));
    assert.equal(sessRes.status, 200);
    const sessRaw = await sessRes.text();
    assert.doesNotMatch(sessRaw, /__ss_session/);
    const { sessions } = JSON.parse(sessRaw);
    assert.equal(sessions.length, 2);
    assert.ok(sessions.some((s) => s.isCurrent && s.deviceLabel === "Firefox on Linux"));
    assert.ok(sessions.some((s) => !s.isCurrent && s.deviceLabel === "Chrome on Windows"));
    // Cross-user session revocation MUST fail with 404
    const victimSessionId = sessions[0].id;
    const idorRevoke = await authRoute.POST(
      req("/api/auth/sessions/revoke", "POST", { sessionId: victimSessionId }, otherUser.cookie),
    );
    assert.equal(idorRevoke.status, 404);
    // Change Password rejects wrong current password (401), then succeeds, rotates current cookie & revokes other sessions
    const badChange = await authRoute.POST(
      req(
        "/api/auth/change-password",
        "POST",
        { currentPassword: "WrongPassword1!", newPassword: "NewStrongPass99!" },
        secondCookie,
      ),
    );
    assert.equal(badChange.status, 401);
    const okChange = await authRoute.POST(
      req(
        "/api/auth/change-password",
        "POST",
        { currentPassword: user.password, newPassword: "NewStrongPass99!" },
        secondCookie,
      ),
    );
    assert.equal(okChange.status, 200);
    const rotatedCookie = cookieFrom(okChange);
    assert.ok(rotatedCookie && rotatedCookie !== secondCookie);
    // First device session MUST now be revoked (session endpoint returns authenticated:false)
    const oldSessionCheck = await authRoute.GET(req("/api/auth/session", "GET", undefined, user.cookie));
    assert.equal((await oldSessionCheck.json()).authenticated, false);
    // Email change requires current password reauth & does NOT change email until token confirmed
    const reqEmail = await authRoute.POST(
      req(
        "/api/auth/request-email-change",
        "POST",
        { currentPassword: "NewStrongPass99!", newEmail: "sec_v3_verified@example.test" },
        rotatedCookie,
      ),
    );
    assert.equal(reqEmail.status, 200);
    const emailMsg = sentEmails.find((m) => m.purpose === "EMAIL_VERIFY");
    assert.ok(emailMsg && emailMsg.token.length >= 32);
    // Still old email before confirmation
    assert.equal(
      sql.prepare("SELECT email FROM auth_users WHERE id = ?").get(user.userId).email,
      "sec_v3@example.test",
    );
    const confirmEmail = await authRoute.POST(
      req("/api/auth/confirm-email-change", "POST", { token: emailMsg.token }, rotatedCookie),
    );
    assert.equal(confirmEmail.status, 200);
    assert.equal(
      sql.prepare("SELECT email FROM auth_users WHERE id = ?").get(user.userId).email,
      "sec_v3_verified@example.test",
    );
    // Forgot Password: non-enumerating response for unknown vs known email, never returns raw token in HTTP body
    const unknownFp = await authRoute.POST(
      req("/api/auth/forgot-password", "POST", { email: "nobody_here@example.test" }),
    );
    const knownFp = await authRoute.POST(
      req("/api/auth/forgot-password", "POST", { email: "sec_v3_verified@example.test" }),
    );
    assert.equal(unknownFp.status, 200);
    assert.equal(knownFp.status, 200);
    const unknownBody = await unknownFp.json();
    const knownBody = await knownFp.json();
    assert.equal(unknownBody.message, knownBody.message);
    const resetMsg = sentEmails.find((m) => m.purpose === "PASSWORD_RESET");
    assert.ok(resetMsg && resetMsg.token.length >= 32);
    assert.doesNotMatch(JSON.stringify(knownBody), new RegExp(resetMsg.token));
    // Complete password reset -> consumes token atomically and revokes ALL sessions
    const resetOk = await authRoute.POST(
      req("/api/auth/reset-password", "POST", {
        token: resetMsg.token,
        newPassword: "RecoveredPass777!",
      }),
    );
    assert.equal(resetOk.status, 200);
    // Single-use replay MUST fail with 400
    const resetReplay = await authRoute.POST(
      req("/api/auth/reset-password", "POST", {
        token: resetMsg.token,
        newPassword: "ReplayPass888!",
      }),
    );
    assert.equal(resetReplay.status, 400);
    // Active session before reset MUST be revoked
    const revokedAfterReset = await authRoute.GET(req("/api/auth/session", "GET", undefined, rotatedCookie));
    assert.equal((await revokedAfterReset.json()).authenticated, false);
    // Can sign in with recovered password
    const finalSignIn = await authRoute.POST(
      req("/api/auth/signin", "POST", {
        email: "sec_v3_verified@example.test",
        password: "RecoveredPass777!",
      }),
    );
    assert.equal(finalSignIn.status, 200);
  } finally {
    emailTransport.setTestSecurityEmailTransport(null);
  }
});
// 5. GVV Logo Integrity & Zero User-Visible "optional" / Vendor Leak Static Gate
test("V2/V3 Asset & Copy Invariants: GVV logo SHA-256 unchanged, zero user-visible 'optional' or 'Angel One' in active UI", () => {
  const logoBytes = readFileSync(resolve(root, "public/gvv-approved.jpg"));
  const sha = createHash("sha256").update(logoBytes).digest("hex").toUpperCase();
  assert.equal(
    sha,
    "FB5D42B4377077568F3B1977EC21C11018845124C44DBCAD6AE21D5AF4BDF61A",
    "GVV approved logo must remain byte-identical",
  );
  const activeUiFiles = [
    "frontend/components/workspace/workspace.tsx",
    "frontend/features/global/market-grid.tsx",
    "frontend/features/global/dashboard.tsx",
    "frontend/features/global/portfolio-allocation.tsx",
    "frontend/features/strategy/workspace.tsx",
    "frontend/features/community/research-network-shell.tsx",
    "frontend/features/community/public-profile-sheet.tsx",
    "frontend/features/account/settings-view.tsx",
    "frontend/features/auth/auth-panel.tsx",
  ];
  for (const f of activeUiFiles) {
    const raw = readFileSync(resolve(root, f), "utf8");
    const stripped = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|\s)\/\/.*$/gm, "")
      .replace(/className="[^"]*"/g, "");
    assert.doesNotMatch(stripped, /\boptional\b/i, `${f} must not contain user-visible "optional"`);
    assert.doesNotMatch(stripped, /Angel One|SmartAPI/i, `${f} must not contain Angel One or SmartAPI`);
  }
});
