/**
 * Strategic Souls V2.0 — Phase 1A Backend Security, Privacy, Auth, Data Truth & Domain Integrity Regression Suite.
 * Verifies acceptance criteria for D-01 through D-19 (audit #4 / coordinator #6).
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { webcrypto, randomUUID } from "node:crypto";
import ts from "typescript";
import { d1MigrationsDir } from "../helpers/paths.mjs";

const APP_ROOT = resolve(d1MigrationsDir, "..", "..", "application");

function createHarness(envOverrides = {}, extraSynthetic = {}) {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys=ON");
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
    async first() {
      return sql.prepare(this.query).get(...this.args) ?? null;
    }
    async all() {
      return {
        results: sql.prepare(this.query).all(...this.args),
        success: true,
      };
    }
    execute() {
      const r = sql.prepare(this.query).run(...this.args);
      return { success: true, meta: { changes: Number(r.changes) } };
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
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  };

  const env = { DB, ...envOverrides };
  let fetchImpl = async () => new Response("{}", { status: 404 });
  const context = vm.createContext({
    console,
    Request,
    Response,
    Headers,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    Intl,
    Date,
    Uint8Array,
    Number,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    Error,
    RegExp,
    Promise,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    performance,
    btoa,
    atob,
    process,
    structuredClone,
    crypto: {
      subtle: webcrypto.subtle,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
      randomUUID,
    },
    fetch: (...args) => fetchImpl(...args),
  });

  const rawModules = new Map();
  const readyBuiltins = new Map();
  const getBuiltin = async (spec, exportsObj) => {
    if (!readyBuiltins.has(spec)) {
      const p = (async () => {
        const mod = new vm.SyntheticModule(
          Object.keys(exportsObj),
          function () {
            for (const [k, v] of Object.entries(exportsObj)) {
              this.setExport(k, v);
            }
          },
          { context },
        );
        await mod.link(() => {
          throw new Error("no link");
        });
        await mod.evaluate();
        return mod;
      })();
      readyBuiltins.set(spec, p);
    }
    return readyBuiltins.get(spec);
  };
  const resolveFile = (spec, from) => {
    const base = spec.startsWith("@/")
      ? resolve(APP_ROOT, spec.slice(2))
      : resolve(dirname(from), spec);
    for (const c of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.js`,
      `${base}.mjs`,
      resolve(base, "index.ts"),
    ]) {
      if (existsSync(c)) return c;
    }
    throw new Error(`Cannot resolve ${spec} from ${from}`);
  };

  function getOrCreateSourceModule(absPath) {
    if (rawModules.has(absPath)) return rawModules.get(absPath);
    const src = readFileSync(absPath, "utf8");
    const js = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
      fileName: absPath,
    }).outputText;
    const mod = new vm.SourceTextModule(js, {
      context,
      identifier: absPath,
      importModuleDynamically: async (spec, ref) =>
        load(resolveFile(spec, ref.identifier)),
    });
    rawModules.set(absPath, mod);
    return mod;
  }

  async function linker(spec, referencingModule) {
    if (spec === "cloudflare:workers") {
      return getBuiltin("cloudflare:workers", { env });
    }
    if (spec === "next/headers") {
      return getBuiltin("next/headers", {
        cookies: async () => ({ get: () => undefined, getAll: () => [] }),
        headers: async () => new Headers(),
      });
    }
    if (spec in extraSynthetic) {
      return getBuiltin(spec, extraSynthetic[spec]);
    }
    if (spec.startsWith(".") || spec.startsWith("@/")) {
      return getOrCreateSourceModule(
        resolveFile(spec, referencingModule.identifier),
      );
    }
    const ext = await import(spec);
    return getBuiltin(`ext:${spec}`, ext);
  }

  async function load(absPath) {
    const mod = getOrCreateSourceModule(absPath);
    if (mod.status === "unlinked") {
      await mod.link(linker);
    }
    if (mod.status === "linked") {
      await mod.evaluate();
    }
    return mod;
  }

  return {
    sql,
    DB,
    env,
    setFetch: (fn) => {
      fetchImpl = fn;
    },
    importMod: async (rel) => (await load(resolve(APP_ROOT, rel))).namespace,
  };
}

function seedConsentUser(sql, userId, handle, email) {
  const now = new Date().toISOString();
  sql
    .prepare(
      "INSERT INTO auth_users (id, email, password_hash, password_salt, display_name, email_verified, auth_provider, created_at, updated_at) VALUES (?, ?, 'hash', 'salt', ?, 1, 'email', ?, ?)",
    )
    .run(userId, email, handle, now, now);
  sql
    .prepare(
      "INSERT INTO accounts (subject, alias, consent_at, consent_version, adult_confirmed, last_active) VALUES (?, ?, ?, '2026-11-14-v4', 1, ?)",
    )
    .run(userId, handle, now, now);
  if (handle) {
    sql
      .prepare(
        "INSERT INTO x1_bodies (subject, handle, display_name, bio, avatar, created_at, updated_at) VALUES (?, ?, ?, '', 'a01', ?, ?)",
      )
      .run(userId, handle, handle, now, now);
  }
}

test("D-01: /api/compare emits private, no-store for authenticated/cookie callers and leaks zero watchlist rows to guests", async () => {
  const h = createHarness();
  seedConsentUser(h.sql, "u_cmp_1", "cmp_user", "cmp@example.invalid");
  const now = new Date().toISOString();
  h.sql
    .prepare(
      "INSERT INTO x1_records (id, subject, kind, name, payload, version, archived, last_write, created_at, updated_at) VALUES (?, ?, 'watchlist', 'My Watchlist', ?, 1, 0, ?, ?, ?)",
    )
    .run(
      "wl_1",
      "u_cmp_1",
      JSON.stringify({ items: ["NSE:RELIANCE"] }),
      "lw_1",
      now,
      now,
    );

  // Create real session cookie for u_cmp_1
  const sessionMod = await h.importMod("backend/auth/session.ts");
  const setCookie = await sessionMod.createSession(
    "u_cmp_1",
    new Request("https://strategic-souls.test/api/auth/signin"),
  );
  const cookieHeader = setCookie.split(";")[0];
  const compareRoute = await h.importMod("app/api/compare/route.ts");

  // Authenticated call -> private, no-store + includes user's Watchlist flag
  const authRes = await compareRoute.GET(
    new Request("https://strategic-souls.test/api/compare?catalog=1", {
      headers: { cookie: cookieHeader },
    }),
  );
  assert.equal(authRes.status, 200);
  assert.equal(authRes.headers.get("cache-control"), "private, no-store");
  const authJson = await authRes.json();
  assert.ok(
    authJson.instruments.some((i) => i.id === "NSE:RELIANCE" && i.inWatchlist === true),
    "Authenticated caller should see own watchlist marker",
  );

  // Guest call -> public cache headers + ZERO watchlist items
  const guestRes = await compareRoute.GET(
    new Request("https://strategic-souls.test/api/compare?catalog=1"),
  );
  assert.equal(guestRes.status, 200);
  assert.match(guestRes.headers.get("cache-control") ?? "", /^public,/);
  const guestJson = await guestRes.json();
  assert.equal(
    guestJson.instruments.some((i) => i.inWatchlist === true || i.category === "Watchlist"),
    false,
    "Guest /api/compare catalog must never contain watchlist rows",
  );

  // Even a stale/invalid session cookie must force private, no-store
  const staleCookieRes = await compareRoute.GET(
    new Request("https://strategic-souls.test/api/compare?catalog=1", {
      headers: { cookie: "__ss_session=invalid_token_xyz" },
    }),
  );
  assert.equal(staleCookieRes.headers.get("cache-control"), "private, no-store");
});

test("D-03: GET /api/export includes Phase 3/5/Graveyard/WebSoul/Contact domains and POST /api/erase leaves 0 rows", async () => {
  const h = createHarness();
  const uid = "u_erase_full";
  seedConsentUser(h.sql, uid, "erase_user", "erase@example.invalid");
  seedConsentUser(h.sql, "u_other", "other_user", "other@example.invalid");
  const now = new Date().toISOString();

  // Seed across all modern tables
  h.sql
    .prepare(
      "INSERT INTO phase3_profile_identity (subject, desk_status_text, updated_at) VALUES (?, 'Studying', ?)",
    )
    .run(uid, now);
  h.sql
    .prepare("INSERT INTO phase3_founding_souls (subject, assigned_at) VALUES (?, ?)")
    .run(uid, now);
  h.sql
    .prepare(
      "INSERT INTO user_graveyard_profile (user_id, updated_at) VALUES (?, ?)",
    )
    .run(uid, now);
  h.sql
    .prepare(
      "INSERT INTO graveyard_scans (id, user_id, symbol, sector, cap_tier, scan_mode, scan_date, entry_price, dna_regime, dna_trend, dna_momentum, dna_volume, dna_cap_tier, dna_sector, metrics_json, created_at) VALUES ('gs_1', ?, 'NSE:TCS', 'IT', 'LARGE', 'NORMAL', '2026-12-01', 3800, 'BULL', 'ABOVE_EMA20', 'NEUTRAL', 'NORMAL', 'LARGE', 'IT', '{}', ?)",
    )
    .run(uid, now);
  h.sql
    .prepare(
      "INSERT INTO graveyard_outcomes (scan_id, user_id, ret_7d, graded_7d_at) VALUES ('gs_1', ?, 2.5, ?)",
    )
    .run(uid, now);
  h.sql
    .prepare(
      "INSERT INTO graveyard_dna_vectors (scan_id, user_id, symbol, sector, scan_date, regime_state, created_at) VALUES ('gdv_1', ?, 'NSE:TCS', 'IT', '2026-12-01', 'EXPANSION', ?)",
    )
    .run(uid, now);
  h.sql
    .prepare(
      "INSERT INTO x51_web_souls (id, author_subject, author_handle, scan_id, soul_version, mode, title, summary, formula, blueprint_json, timeframe, universe_label, matched_symbols_json, evidence_status, source_attribution, risk_note, audience, idempotency_key, pinned, source_digest, created_at) VALUES ('ws_1', ?, 'erase_user', 'sc_1', 1, 'CLASSIC', 'T', 'S', 'close > 10', '{}', '1d', 'N50', '[]', 'COMPLETE', 'D1', '', 'PUBLIC', 'rk1', 0, 'dig', ?)",
    )
    .run(uid, now);
  h.sql
    .prepare(
      "INSERT INTO soul_invalidation_gates (id, post_id, author_subject, symbol, gate_kind, threshold_price, status, created_at) VALUES ('sig_1', 'ws_1', ?, 'NSE:TCS', 'CLOSE_BELOW_PRICE', 3500, 'ACTIVE', ?)",
    )
    .run(uid, now);
  h.sql
    .prepare(
      "INSERT INTO x51_web_soul_comments (id, post_id, author_subject, author_handle, content, request_key, created_at) VALUES ('wsc_1', 'ws_1', ?, 'erase_user', 'note', 'rkc1', ?)",
    )
    .run(uid, now);
  h.sql
    .prepare(
      "INSERT INTO x51_follows (follower_subject, target_subject, state, created_at, updated_at) VALUES (?, 'u_other', 'ACTIVE', ?, ?)",
    )
    .run(uid, now, now);
  h.sql
    .prepare(
      "INSERT INTO contact_submissions (id, subject, email, name, category, message, ip_hash, created_at) VALUES ('cs_1', ?, 'erase@example.invalid', 'Erase', 'General', 'hello world test', 'iphash_1', ?)",
    )
    .run(uid, now);
  h.sql
    .prepare(
      "INSERT INTO x52_search_history (subject, recents_json, favorites_json, opted_out, updated_at) VALUES (?, '[\"TCS\"]', '[]', 0, ?)",
    )
    .run(uid, now);
  h.sql
    .prepare(
      "INSERT INTO x56_profile_metadata (subject, state_code, updated_at) VALUES (?, 'AP', ?)",
    )
    .run(uid, now);

  const sessionMod = await h.importMod("backend/auth/session.ts");
  const cookie = (
    await sessionMod.createSession(
      uid,
      new Request("https://strategic-souls.test/api/auth/signin"),
    )
  ).split(";")[0];
  const catchAll = await h.importMod("app/api/[...path]/route.ts");

  // 1. Export
  const expRes = await catchAll.GET(
    new Request("https://strategic-souls.test/api/export", {
      headers: { cookie },
    }),
  );
  assert.equal(expRes.status, 200);
  const exp = await expRes.json();
  assert.equal(exp.phase3Identity.length, 1);
  assert.equal(exp.phase3FoundingSoul.length, 1);
  assert.equal(exp.graveyard.scans.length, 1);
  assert.equal(exp.graveyard.outcomes.length, 1);
  assert.equal(exp.graveyard.dnaVectors.length, 1);
  assert.equal(exp.soulInvalidationGates.length, 1);
  assert.equal(exp.webSouls.length, 1);
  assert.equal(exp.webSoulComments.length, 1);
  assert.equal(exp.follows.length, 1);
  assert.equal(exp.contactSubmissions.length, 1);
  assert.equal(exp.searchHistory.length, 1);
  assert.equal(exp.profileMetadata.length, 1);

  // 2. Erase
  const eraseRes = await catchAll.POST(
    new Request("https://strategic-souls.test/api/erase", {
      method: "POST",
      headers: {
        origin: "https://strategic-souls.test",
        "content-type": "application/json",
        cookie,
      },
      body: JSON.stringify({ confirmation: "DELETE MY DATA" }),
    }),
  );
  assert.equal(eraseRes.status, 200);

  const checks = [
    ["phase3_profile_identity", "subject"],
    ["phase3_founding_souls", "subject"],
    ["user_graveyard_profile", "user_id"],
    ["graveyard_scans", "user_id"],
    ["graveyard_dna_vectors", "user_id"],
    ["soul_invalidation_gates", "author_subject"],
    ["x51_web_souls", "author_subject"],
    ["x51_web_soul_comments", "author_subject"],
    ["x51_follows", "follower_subject"],
    ["contact_submissions", "subject"],
    ["x52_search_history", "subject"],
    ["x56_profile_metadata", "subject"],
    ["auth_sessions", "user_id"],
    ["auth_users", "id"],
    ["accounts", "subject"],
  ];
  for (const [table, col] of checks) {
    const row = h.sql
      .prepare(`SELECT count(*) AS n FROM ${table} WHERE ${col} = ?`)
      .get(uid);
    assert.equal(row.n, 0, `${table} must have 0 rows left after /api/erase`);
  }
  const outcomesLeft = h.sql
    .prepare("SELECT count(*) AS n FROM graveyard_outcomes WHERE scan_id = 'gs_1'")
    .get();
  assert.equal(outcomesLeft.n, 0, "graveyard_outcomes must be removed too");
  // Other user untouched
  const otherLeft = h.sql
    .prepare("SELECT count(*) AS n FROM auth_users WHERE id = 'u_other'")
    .get();
  assert.equal(otherLeft.n, 1, "Other accounts must remain untouched");
});

test("D-04 & D-05: Private mode emits private, no-store on /api/market/quote & /candles, and IndianAPI routes never emit LIVE", async () => {
  const h = createHarness({
    MARKET_DATA_MODE: "private",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "false",
  });
  seedConsentUser(h.sql, "u_mkt", "mkt_user", "mkt@example.invalid");
  const sessionMod = await h.importMod("backend/auth/session.ts");
  const cookie = (
    await sessionMod.createSession(
      "u_mkt",
      new Request("https://strategic-souls.test/api/auth/signin"),
    )
  ).split(";")[0];

  // Seed D1 cached quote for NSE:RELIANCE with IndianAPI lineage
  const nowMs = Date.now();
  h.sql
    .prepare(
      "INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, 'quote', 'NSE:RELIANCE', ?, ?)",
    )
    .run(
      "indianapi:quote:NSE:RELIANCE",
      JSON.stringify({
        id: "NSE:RELIANCE",
        symbol: "RELIANCE",
        name: "Reliance Industries",
        exchange: "NSE",
        currency: "INR",
        price: 2950,
        prevClose: 2920,
        change: 30,
        changePct: 1.03,
        open: null,
        high: null,
        low: null,
        volume: 1350000,
        marketTimeUTC: "2026-12-30T10:00:00.000Z",
        retrievedAtUTC: new Date(nowMs).toISOString(),
        isLive: false,
        cached: true,
        stale: false,
        sparkline: null,
        lineage: {
          provider: "indianapi",
          sourceLabel: "IndianAPI",
          fetchedAtUTC: new Date(nowMs).toISOString(),
        },
      }),
      nowMs,
    );
  h.sql
    .prepare(
      "INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, 'ohlcv', 'NSE:RELIANCE', ?, ?)",
    )
    .run(
      "indianapi:history:NSE:RELIANCE:1d",
      JSON.stringify({
        entry: {
          id: "NSE:RELIANCE",
          name: "Reliance Industries",
          symbol: "RELIANCE",
          providerSymbol: "RELIANCE",
          exchange: "NSE",
          assetClass: "EQUITY",
          mic: "XNSE",
          currency: "INR",
          supportedByIndianApi: true,
        },
        interval: "1d",
        hasOhlc: false,
        retrievedAtUTC: new Date(nowMs).toISOString(),
        cached: true,
        stale: false,
        lineage: {
          provider: "indianapi",
          sourceLabel: "IndianAPI",
          fetchedAtUTC: new Date(nowMs).toISOString(),
        },
        bars: [
          {
            date: "2026-12-29",
            timestampUTC: "2026-12-29T10:00:00.000Z",
            open: null,
            high: null,
            low: null,
            close: 2920,
            volume: 1200000,
          },
          {
            date: "2026-12-30",
            timestampUTC: "2026-12-30T10:00:00.000Z",
            open: null,
            high: null,
            low: null,
            close: 2950,
            volume: 1350000,
          },
        ],
      }),
      nowMs,
    );

  const quoteRoute = await h.importMod("app/api/market/quote/route.ts");
  const candlesRoute = await h.importMod("app/api/market/candles/route.ts");

  const qRes = await quoteRoute.GET(
    new Request("https://strategic-souls.test/api/market/quote?symbol=NSE:RELIANCE", {
      headers: { cookie },
    }),
  );
  assert.equal(qRes.status, 200);
  assert.equal(qRes.headers.get("cache-control"), "private, no-store");
  const qJson = await qRes.json();
  assert.ok(Array.isArray(qJson.quotes) && qJson.quotes.length >= 1);
  assert.equal(qJson.quotes[0].isLive, false);
  assert.notEqual(qJson.quotes[0].quality, "VERIFIED_REAL_LIVE");

  const cRes = await candlesRoute.GET(
    new Request(
      "https://strategic-souls.test/api/market/candles?symbol=NSE:RELIANCE&interval=1d",
      { headers: { cookie } },
    ),
  );
  assert.equal(cRes.status, 200);
  assert.equal(cRes.headers.get("cache-control"), "private, no-store");
});

test("D-06: /api/strategy/scan rejects unsupported NIFTY_500 and preview-classic avoids fabricated barsEvaluated=200 or UTC-today fallback", async () => {
  const h = createHarness();
  seedConsentUser(h.sql, "u_scan", "scan_user", "scan@example.invalid");
  const sessionMod = await h.importMod("backend/auth/session.ts");
  const cookie = (
    await sessionMod.createSession(
      "u_scan",
      new Request("https://strategic-souls.test/api/auth/signin"),
    )
  ).split(";")[0];
  const scanRoute = await h.importMod("app/api/strategy/scan/route.ts");

  // 1. Empty D1 eod_indicators -> preview-classic does not fabricate matches or barsEvaluated=200
  const emptyPreview = await scanRoute.POST(
    new Request("https://strategic-souls.test/api/strategy/scan", {
      method: "POST",
      headers: {
        origin: "https://strategic-souls.test",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        action: "preview-classic",
        formula: "close > ema(close, 20)",
      }),
    }),
  );
  const emptyJson = await emptyPreview.json();
  if (emptyPreview.status === 200) {
    assert.equal(emptyJson.results.matches, 0);
    assert.equal(
      emptyJson.results.results.some((r) => r.metrics?.barsEvaluated === 200),
      false,
    );
  }

  // 2. Seed 10 rows (9 with close + 1 missing close) -> fast-path activates with real UNKNOWN count & barsEvaluated: null
  const now = new Date().toISOString();
  const sampleSyms = [
    "NSE:RELIANCE",
    "NSE:HDFCBANK",
    "NSE:ICICIBANK",
    "NSE:INFY",
    "NSE:SBIN",
    "NSE:ITC",
    "NSE:LT",
    "NSE:BHARTIARTL",
    "NSE:AXISBANK",
  ];
  for (const sym of sampleSyms) {
    h.sql
      .prepare(
        "INSERT INTO eod_indicators (symbol, trade_date, sector, close, prev_close, change_pct, volume, vol_ratio_20d, ema20, ema50, ema200, rsi14, atr14, atr_pct, ohlc_complete, updated_at) VALUES (?, '2026-12-30', 'Energy', 2950, 2920, 1.03, 1000000, 1.2, 2900, 2850, 2700, 62, 35, 1.18, 0, ?)",
      )
      .run(sym, now);
  }
  h.sql
    .prepare(
      "INSERT INTO eod_indicators (symbol, trade_date, sector, close, prev_close, change_pct, volume, vol_ratio_20d, ema20, ema50, ema200, rsi14, atr14, atr_pct, ohlc_complete, updated_at) VALUES (?, '2026-12-30', 'IT', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0, ?)",
    )
    .run("NSE:TCS", now);

  const previewRes = await scanRoute.POST(
    new Request("https://strategic-souls.test/api/strategy/scan", {
      method: "POST",
      headers: {
        origin: "https://strategic-souls.test",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        action: "preview-classic",
        formula: "close > ema(close, 20)",
      }),
    }),
  );
  assert.equal(previewRes.status, 200);
  const pJson = await previewRes.json();
  assert.equal(pJson.results.asOf, "2026-12-30");
  assert.equal(pJson.results.unknown, 1);
  assert.equal(pJson.results.results[0].metrics.barsEvaluated, null);

  // 3. NIFTY_500 rejected with 400 (no silent remap)
  const n500Res = await scanRoute.POST(
    new Request("https://strategic-souls.test/api/strategy/scan", {
      method: "POST",
      headers: {
        origin: "https://strategic-souls.test",
        "content-type": "application/json",
        cookie,
      },
      body: JSON.stringify({
        action: "run-scan",
        name: "Test N500",
        description: "Testing N500 rejection",
        formula: "close > ema(close, 20)",
        universe: "NIFTY_500",
        interval: "1d",
      }),
    }),
  );
  assert.equal(n500Res.status, 400);
});

test("D-07 & D-08: Scenario Lab discloses illustrative assumptions; Market Regime & DNA fail honestly on missing inputs", async () => {
  const h = createHarness();
  const risk = await h.importMod("backend/engines/portfolio-risk.ts");
  const scenarios = risk.computeMacroStressScenarios([
    { symbol: "NSE:RELIANCE", basis: 100000 },
    { symbol: "NSE:TCS", basis: 100000 },
    { symbol: "NSE:HDFCBANK", basis: 100000 },
  ]);
  assert.equal(scenarios.length, 4);
  for (const s of scenarios) {
    assert.equal(s.assumptionBasis, "ILLUSTRATIVE_STATIC_SCENARIO");
    assert.ok(!/historically/i.test(s.disclaimer));
    for (const hRow of s.holdings) {
      assert.ok(
        !/historically/i.test(hRow.rationale),
        `Rationale must not claim empirical history: ${hRow.rationale}`,
      );
    }
  }

  const regimeMod = await h.importMod("backend/engines/market-regime.ts");
  const partialRows = Array.from({ length: 15 }, (_, i) => ({
    symbol: `NSE:SYM${i}`,
    tradeDate: "2026-12-30",
    sector: "IT",
    close: 100 + i,
    prevClose: 99 + i,
    changePct: 1,
    volume: 1000,
    volRatio20d: 1,
    ema20: 95 + i,
    ema50: null, // missing EMA50!
    ema200: null,
    rsi14: 55,
    atr14: null, // missing ATR!
    atrPct: null,
    dist52wHighPct: null,
    rs5dVsNifty: 1,
    rs20dVsNifty: 2,
    ohlcComplete: 0,
  }));
  const insuff = regimeMod.computeMarketRegimeFromIndicators(partialRows);
  assert.equal(insuff.status, "INSUFFICIENT");
  assert.equal(insuff.regimeState, null);
  assert.equal(insuff.breadthThrust5d, null);

  const completeRows = partialRows.map((r) => ({
    ...r,
    ema50: 90,
    atr14: 2,
    atrPct: 1.5,
    ohlcComplete: 0,
  }));
  const readyNoPrior = regimeMod.computeMarketRegimeFromIndicators(completeRows);
  assert.equal(readyNoPrior.status, "READY");
  assert.equal(readyNoPrior.breadthThrust5d, null, "Must stay null without 5-session prior snapshot");
  assert.equal(readyNoPrior.volatilityProxyMode, "CLOSE_RANGE_PROXY");

  const dnaMod = await h.importMod("backend/engines/graveyard-dna.ts");
  const nullVec = dnaMod.buildSixFactorDnaVector({
    close: null,
    ema20: null,
    ema50: null,
    rsi14: null,
    volRatio20d: null,
    atrPct: null,
    dist52wHighPct: null,
    rs20dVsNifty: null,
  });
  assert.equal(nullVec.emaSlope, null);
  assert.equal(nullVec.atrPct, null);
  const nullAlign = dnaMod.computeSetupAlignmentScore(nullVec, "EXPANSION");
  assert.equal(nullAlign.status, "INSUFFICIENT");
  assert.equal(nullAlign.score, null);
});

test("D-09, D-10 & D-11: Unified handles/cooldown/privacy default, immutable invalidated gate, gated-soul tombstone, reporting & no OAuth auto-consent", async () => {
  const h = createHarness();
  const cModel = await h.importMod("backend/services/community/community-model.ts");
  const idEngine = await h.importMod("backend/services/profile/identity-engine.ts");
  assert.throws(() => cModel.bodyHandle("a".repeat(21)), /3–20/);
  assert.throws(() => cModel.bodyHandle("profile"), /Reserved/i);
  assert.equal(idEngine.normalizeStrictHandle("profile"), null);
  assert.equal(idEngine.normalizeStrictHandle("a".repeat(21)), null);

  // D-09: Community body creation defaults discoverable=0 & enforces 14-day cooldown
  const comm = await h.importMod("backend/services/community/community.ts");
  const now = new Date().toISOString();
  h.sql
    .prepare(
      "INSERT INTO auth_users (id, email, password_hash, password_salt, display_name, email_verified, auth_provider, created_at, updated_at) VALUES ('u_c1', 'c1@example.invalid', 'h', 's', 'C1', 1, 'email', ?, ?)",
    )
    .run(now, now);
  await comm.mutateCommunity("u_c1", {
    action: "profile",
    handle: "alpha_one",
    displayName: "Alpha One",
    adult: true,
    privacy: true,
    terms: true,
  });
  const pref = h.sql
    .prepare("SELECT discoverable FROM x2_social_preferences WHERE subject = 'u_c1'")
    .get();
  assert.equal(pref.discoverable, 0, "New Body must default discoverable=0");
  // First handle change succeeds and stamps cooldown while keeping show_soul_print_dna=0; immediate second change returns 429
  await comm.mutateCommunity("u_c1", {
    action: "profile",
    handle: "alpha_two",
    displayName: "Alpha Two",
  });
  const p3AfterHandle = h.sql
    .prepare("SELECT show_soul_print_dna FROM phase3_profile_identity WHERE subject = 'u_c1'")
    .get();
  assert.equal(
    p3AfterHandle?.show_soul_print_dna,
    0,
    "Handle change via /api/x1/community must keep show_soul_print_dna opted-out (0)",
  );
  await assert.rejects(
    () =>
      comm.mutateCommunity("u_c1", {
        action: "profile",
        handle: "alpha_three",
        displayName: "Alpha Three",
      }),
    (err) => err?.status === 429,
  );

  // D-10: Invalidated gate cannot be reset to ACTIVE & gated Soul cannot be hard-deleted; report persists
  const p5 = await h.importMod("backend/services/market-data/phase5-edge-service.ts");
  const net = await h.importMod("backend/services/community/research-network.ts");
  seedConsentUser(h.sql, "u_rep", "reporter_one", "rep@example.invalid");
  h.sql
    .prepare(
      "INSERT INTO x51_web_souls (id, author_subject, author_handle, scan_id, soul_version, mode, title, summary, formula, blueprint_json, timeframe, universe_label, matched_symbols_json, evidence_status, source_attribution, risk_note, audience, idempotency_key, pinned, source_digest, created_at) VALUES ('ws_gated_001', 'u_c1', 'alpha_two', 'sc_g', 1, 'CLASSIC', 'Gated Thesis', 'Summary text here', 'close > 10', '{}', '1d', 'N50', '[\"NSE:TCS\"]', 'COMPLETE', 'D1', '', 'PUBLIC', 'rk_g1', 0, 'dig', ?)",
    )
    .run(now);
  await p5.saveSoulInvalidationGate(h.DB, {
    postId: "ws_gated_001",
    authorSubject: "u_c1",
    symbol: "NSE:TCS",
    gateKind: "CLOSE_BELOW_PRICE",
    thresholdPrice: 3500,
  });
  h.sql
    .prepare(
      "UPDATE soul_invalidation_gates SET status = 'INVALIDATED', invalidated_date = '2026-12-30' WHERE post_id = 'ws_gated_001'",
    )
    .run();
  // Attempting to re-save gate must NOT reset INVALIDATED -> ACTIVE
  await p5.saveSoulInvalidationGate(h.DB, {
    postId: "ws_gated_001",
    authorSubject: "u_c1",
    symbol: "NSE:TCS",
    gateKind: "CLOSE_BELOW_PRICE",
    thresholdPrice: 3000,
  });
  const gateAfter = h.sql
    .prepare("SELECT status, threshold_price FROM soul_invalidation_gates WHERE post_id = 'ws_gated_001'")
    .get();
  assert.equal(gateAfter.status, "INVALIDATED");
  assert.equal(gateAfter.threshold_price, 3500);

  // Report Soul & Comment persist to x2_social_reports
  const repSoul = await net.mutateResearchNetwork("u_rep", {
    action: "report-soul",
    postId: "ws_gated_001",
    reason: "Misleading claim test report",
  });
  assert.equal(repSoul.reported, true);
  const cmt = await net.mutateResearchNetwork("u_rep", {
    action: "comment-soul",
    postId: "ws_gated_001",
    text: "Test comment",
    requestId: "req_cmt_0001",
  });
  const repCmt = await net.mutateResearchNetwork("u_c1", {
    action: "report-comment",
    commentId: cmt.commentId,
    reason: "Spam comment test",
  });
  assert.equal(repCmt.reported, true);
  const reportRows = h.sql
    .prepare("SELECT kind, target_id FROM x2_social_reports ORDER BY kind")
    .all();
  assert.equal(reportRows.length, 2);

  // Delete gated Soul -> soft tombstone only (row still in DB with deleted_at set)
  const delRes = await net.mutateResearchNetwork("u_c1", {
    action: "delete-soul",
    postId: "ws_gated_001",
  });
  assert.equal(delRes.deleted, true);
  assert.equal(delRes.tombstoned, true);
  const soulRow = h.sql
    .prepare("SELECT id, deleted_at FROM x51_web_souls WHERE id = 'ws_gated_001'")
    .get();
  assert.ok(soulRow && soulRow.deleted_at, "Gated Soul must be soft-tombstoned, not hard-deleted");

  // D-11: Google OAuth new account does NOT auto-confirm adult/terms consent
  const gHarness = createHarness({
    GOOGLE_CLIENT_ID: "cid-d11",
    GOOGLE_CLIENT_SECRET: "csec-d11",
    GOOGLE_REDIRECT_URI: "https://strategic-souls.test/api/auth/google/callback",
  });
  gHarness.setFetch(async (url) => {
    const s = String(url);
    if (s.includes("oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "mock_google_tok_d11" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        sub: "google-sub-d11-test",
        email: "d11_new@example.invalid",
        email_verified: true,
        name: "New OAuth User",
        picture: null,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });
  const startRoute = await gHarness.importMod("app/api/auth/google/start/route.ts");
  const cbRoute = await gHarness.importMod("app/api/auth/google/callback/route.ts");
  const startRes = await startRoute.GET(
    new Request("https://strategic-souls.test/api/auth/google/start?next=/scan"),
  );
  const stateVal = new URL(startRes.headers.get("location")).searchParams.get("state");
  const stateCookie = (
    typeof startRes.headers.getSetCookie === "function"
      ? startRes.headers.getSetCookie()[0]
      : startRes.headers.get("set-cookie")
  ).split(";")[0];
  const cbRes = await cbRoute.GET(
    new Request(
      `https://strategic-souls.test/api/auth/google/callback?code=code_d11&state=${stateVal}`,
      { headers: { cookie: stateCookie } },
    ),
  );
  assert.equal(cbRes.status, 302);
  const newUser = gHarness.sql
    .prepare("SELECT id FROM auth_users WHERE email = 'd11_new@example.invalid'")
    .get();
  assert.ok(newUser?.id, `Expected new Google user; redirect was ${cbRes.headers.get("location")}`);
  const accRow = gHarness.sql
    .prepare("SELECT adult_confirmed, consent_version FROM accounts WHERE subject = ?")
    .get(newUser.id);
  assert.equal(accRow.adult_confirmed, 0, "Google OAuth must not auto-set adult_confirmed=1");
  assert.equal(accRow.consent_version, "");
});

test("D-12, D-14, D-16 & D-18: Retracted DM unread, showcase labels, signal score & calendar honesty, health degraded & globe static hubs", async () => {
  const h = createHarness();
  const now = new Date().toISOString();

  // D-12: Retracted DM excluded from mark-read unread count
  seedConsentUser(h.sql, "u_dm_a", "dm_alice", "a@example.invalid");
  seedConsentUser(h.sql, "u_dm_b", "dm_bob", "b@example.invalid");
  h.sql
    .prepare(
      "INSERT INTO x2_social_preferences (subject, discoverable, messages, receipts, notifications, updated_at) VALUES ('u_dm_b', 1, 'REQUESTS', 0, 1, ?)",
    )
    .run(now);
  const social = await h.importMod("backend/services/community/social.ts");
  const started = await social.mutateSocial("u_dm_a", {
    action: "start-thread",
    handle: "dm_bob",
  });
  await social.mutateSocial("u_dm_b", {
    action: "accept-thread",
    threadId: started.threadId,
  });
  const m1 = await social.mutateSocial("u_dm_a", {
    action: "send",
    threadId: started.threadId,
    text: "First msg",
    requestId: randomUUID(),
  });
  const m2 = await social.mutateSocial("u_dm_a", {
    action: "send",
    threadId: started.threadId,
    text: "Will retract",
    requestId: randomUUID(),
  });
  // Ensure m2 timestamp is strictly > m1 so unread calculation checks it
  h.sql
    .prepare("UPDATE x2_messages SET created_at = '2099-01-01T00:00:00.000Z' WHERE id = ?")
    .run(m2.messageId);
  await social.mutateSocial("u_dm_a", {
    action: "retract-message",
    messageId: m2.messageId,
    version: 1,
  });
  const readRes = await social.mutateSocial("u_dm_b", {
    action: "mark-read",
    threadId: started.threadId,
    lastMessageId: m1.messageId,
  });
  assert.equal(readRes.unread, 0, "Retracted message must not count as unread in mark-read");

  // D-14: Showcase labels & opt-in showSoulPrintDna
  const idEngine = await h.importMod("backend/services/profile/identity-engine.ts");
  const showcase = idEngine.buildSebiSafePortfolioShowcase({
    mode: "ALLOCATION_ONLY",
    holdings: [{ symbol: "NSE:RELIANCE", quantity: 10, basis: 25000 }],
  });
  assert.equal(showcase.weightBasis, "COST_BASIS");
  assert.ok(!showcase.tiltSummary.includes("Large-Cap Heavy"));
  const pubProf = await h.importMod("backend/services/profile/public-profile.ts");
  const bobPub = await pubProf.getCanonicalPublicProfile(null, "dm_bob");
  assert.equal(bobPub.profile.showSoulPrintDna, false);
  assert.equal(bobPub.profile.soulPrint30d.length, 0);

  // D-16: Signal score never fabricates score on empty metrics & never substitutes sma50 for ema50
  const sigMod = await h.importMod("backend/engines/signal-score.ts");
  const emptySig = sigMod.computeSignalAnalysis({}, "close > ema(close, 20)");
  assert.equal(emptySig.status, "INSUFFICIENT");
  assert.equal(emptySig.score, null);
  const smaOnly = sigMod.computeSignalAnalysis(
    { close: 100, sma50: 120, ema50: null },
    "close > ema(close, 20)",
  );
  assert.equal(
    smaOnly.cautions.includes("Below 50 EMA (Counter-trend)"),
    false,
    "sma50 must never trigger Below 50 EMA caution",
  );

  // D-16: Calendar omits subjective importance field & filter
  const calMod = await h.importMod("backend/services/market-data/economic-calendar.ts");
  const cal = calMod.getEconomicCalendarEvents({ range: "all" });
  assert.ok(cal.events.length > 0);
  assert.equal("importance" in cal.events[0], false);
  assert.ok(!/Importance reflects/i.test(cal.disclosure));

  // D-18: Health readiness surfaces open circuit / stale heartbeats as degraded
  const healthMod = await h.importMod("backend/services/health.ts");
  const degraded = await healthMod.evaluateHealthReadiness({
    mode: "ready",
    db: h.DB,
    buildCommit: "test",
    workerVersionId: "v1",
    marketData: { circuitOpen: true, cooldownRemainingMs: 60000, creditsRemaining: 0 },
  });
  assert.equal(degraded.statusCode, 200);
  assert.equal(degraded.body.status, "degraded");

  // D-18: Globe snapshot does not bake dynamic hub session into 65-min edge cache
  const globeRoute = await h.importMod("app/api/globe/snapshot/route.ts");
  const gRes = await globeRoute.GET(
    new Request("https://strategic-souls.test/api/globe/snapshot"),
  );
  assert.equal(gRes.status, 200);
  const gJson = await gRes.json();
  assert.equal(gJson.sessionClockMode, "CLIENT_UTC");
  assert.equal("session" in gJson.hubs[0], false);
});

test("Phase 1A.1 Residuals: D-02 reset-token guard, D-03 atomic erase + viewer/actor keys + export domains, D-04 cookie header, D-08 mixed/null DNA/EMA20, D-09 social default, D-13 close-only MFE/MAE", async () => {
  // 1. D-02: Pending v3_auth_tokens deleted on unverified Google link AND completePasswordReset rejects GOOGLE_OAUTH_SENTINEL
  const gH = createHarness({
    GOOGLE_CLIENT_ID: "cid-1a1",
    GOOGLE_CLIENT_SECRET: "csec-1a1",
    GOOGLE_REDIRECT_URI: "https://strategic-souls.test/api/auth/google/callback",
  });
  gH.setFetch(async (url) => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "mock_google_tok_1a1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        sub: "google-sub-1a1-preato",
        email: "preato@example.invalid",
        email_verified: true,
        name: "Victim User",
        picture: null,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });
  const now = new Date().toISOString();
  const futureMs = Date.now() + 3_600_000;
  gH.sql
    .prepare(
      "INSERT INTO auth_users (id, email, password_hash, password_salt, display_name, email_verified, auth_provider, created_at, updated_at) VALUES ('u_preato', 'preato@example.invalid', 'oldhash', 'oldsalt', 'Attacker', 0, 'email', ?, ?)",
    )
    .run(now, now);
  const gSessionMod = await gH.importMod("backend/auth/session.ts");
  const rawResetTok = "attacker_prerequested_reset_token_1234567890";
  const resetTokHash = await gSessionMod.sha256Hex(rawResetTok);
  gH.sql
    .prepare(
      "INSERT INTO v3_auth_tokens (id, user_id, purpose, token_hash, target_email, expires_at, created_at) VALUES ('tok_pre_1', 'u_preato', 'PASSWORD_RESET', ?, 'preato@example.invalid', ?, ?)",
    )
    .run(resetTokHash, futureMs, now);

  const gStart = await gH.importMod("app/api/auth/google/start/route.ts");
  const gCb = await gH.importMod("app/api/auth/google/callback/route.ts");
  const sRes = await gStart.GET(
    new Request("https://strategic-souls.test/api/auth/google/start?next=/scan"),
  );
  const stVal = new URL(sRes.headers.get("location")).searchParams.get("state");
  const stCookie = (
    typeof sRes.headers.getSetCookie === "function"
      ? sRes.headers.getSetCookie()[0]
      : sRes.headers.get("set-cookie")
  ).split(";")[0];
  const cRes = await gCb.GET(
    new Request(
      `https://strategic-souls.test/api/auth/google/callback?code=code_1a1&state=${stVal}`,
      { headers: { cookie: stCookie } },
    ),
  );
  assert.equal(cRes.status, 302);
  const pendingTokensAfter = gH.sql
    .prepare("SELECT count(*) AS n FROM v3_auth_tokens WHERE user_id = 'u_preato'")
    .get();
  assert.equal(
    pendingTokensAfter.n,
    0,
    "Unverified Google link must delete pending PASSWORD_RESET/EMAIL_VERIFY tokens",
  );
  // Defense-in-depth: even if a token exists for a Google-only sentinel account, completePasswordReset must reject it
  gH.sql
    .prepare(
      "INSERT INTO v3_auth_tokens (id, user_id, purpose, token_hash, target_email, expires_at, created_at) VALUES ('tok_pre_2', 'u_preato', 'PASSWORD_RESET', ?, 'preato@example.invalid', ?, ?)",
    )
    .run(resetTokHash, futureMs, now);
  await assert.rejects(
    () => gSessionMod.completePasswordReset(rawResetTok, "AttackerNewPass123!"),
    (err) => err?.status === 400 && /Google Sign-In/i.test(err.message),
  );
  const userAfterResetAttempt = gH.sql
    .prepare("SELECT password_hash FROM auth_users WHERE id = 'u_preato'")
    .get();
  assert.equal(userAfterResetAttempt.password_hash, "__GOOGLE_OAUTH_ONLY__");

  // 2. D-03: Export includes new domains + Erase removes viewer_key/actor_key on other authors' posts atomically
  const h = createHarness();
  seedConsentUser(h.sql, "u_er_1", "er_one", "er1@example.invalid");
  seedConsentUser(h.sql, "u_er_author", "er_author", "era@example.invalid");
  h.sql
    .prepare(
      "INSERT INTO x51_web_souls (id, author_subject, author_handle, scan_id, soul_version, mode, title, summary, formula, blueprint_json, timeframe, universe_label, matched_symbols_json, evidence_status, source_attribution, risk_note, audience, idempotency_key, pinned, source_digest, created_at) VALUES ('ws_other_post', 'u_er_author', 'er_author', 'sc_o', 1, 'CLASSIC', 'Other Post', 'Summary text here', 'close > 10', '{}', '1d', 'N50', '[]', 'COMPLETE', 'D1', '', 'PUBLIC', 'rk_o1', 0, 'dig', ?)",
    )
    .run(now);
  h.sql
    .prepare(
      "INSERT INTO x51_web_soul_saves (subject, post_id, created_at) VALUES ('u_er_1', 'ws_other_post', ?)",
    )
    .run(now);
  h.sql
    .prepare(
      "INSERT INTO v3_post_likes (post_id, subject, created_at) VALUES ('ws_other_post', 'u_er_1', ?)",
    )
    .run(now);
  const digestBuf = await webcrypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("u:u_er_1"),
  );
  const actorKeyHex = Array.from(new Uint8Array(digestBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
  h.sql
    .prepare(
      "INSERT INTO v3_post_views (post_id, viewer_key, day_bucket, created_at) VALUES ('ws_other_post', ?, '2026-12-30', ?)",
    )
    .run(actorKeyHex, now);
  h.sql
    .prepare(
      "INSERT INTO v3_post_shares (id, post_id, actor_key, channel, created_at) VALUES ('sh_er_1', 'ws_other_post', ?, 'LINK', ?)",
    )
    .run(actorKeyHex, now);

  const sessMod = await h.importMod("backend/auth/session.ts");
  const erCookie = (
    await sessMod.createSession(
      "u_er_1",
      new Request("https://strategic-souls.test/api/auth/signin"),
    )
  ).split(";")[0];
  const catchAll = await h.importMod("app/api/[...path]/route.ts");
  const expRes = await catchAll.GET(
    new Request("https://strategic-souls.test/api/export", {
      headers: { cookie: erCookie },
    }),
  );
  assert.equal(expRes.status, 200);
  const expJson = await expRes.json();
  assert.equal(expJson.webSoulSaves.length, 1);
  assert.equal(expJson.postLikes.length, 1);
  assert.ok(expJson.soulMemory && Array.isArray(expJson.soulMemory.lineage));

  const eraseRes = await catchAll.POST(
    new Request("https://strategic-souls.test/api/erase", {
      method: "POST",
      headers: {
        origin: "https://strategic-souls.test",
        "content-type": "application/json",
        cookie: erCookie,
      },
      body: JSON.stringify({ confirmation: "DELETE MY DATA" }),
    }),
  );
  assert.equal(eraseRes.status, 200);
  assert.equal(
    h.sql
      .prepare("SELECT count(*) AS n FROM v3_post_views WHERE viewer_key = ?")
      .get(actorKeyHex).n,
    0,
    "Erased user's views on other authors' posts must be deleted",
  );
  assert.equal(
    h.sql
      .prepare("SELECT count(*) AS n FROM v3_post_shares WHERE actor_key = ?")
      .get(actorKeyHex).n,
    0,
    "Erased user's shares on other authors' posts must be deleted",
  );
  assert.equal(
    h.sql
      .prepare("SELECT count(*) AS n FROM x51_web_souls WHERE id = 'ws_other_post'")
      .get().n,
    1,
    "Other author's post must stay intact",
  );

  // 3. D-09: profile.ts social partial update without discoverable must default to 0 (not 1)
  const profSvc = await h.importMod("backend/services/profile/profile.ts");
  await profSvc.mutatePrivateProfile(
    {
      userId: "u_er_author",
      displayName: "Author",
      email: "era@example.invalid",
      authProvider: "email",
    },
    {
      action: "update-profile",
      displayName: "Author Updated",
      social: { receipts: true },
    },
  );
  const authorPref = h.sql
    .prepare("SELECT discoverable, receipts FROM x2_social_preferences WHERE subject = 'u_er_author'")
    .get();
  assert.equal(authorPref.discoverable, 0);
  assert.equal(authorPref.receipts, 1);

  // 4. D-08: Mixed OHLC -> MIXED_PROXY; findGhostTwins skips 0-comparable pairs; pctAboveEma20 stays null without EMA20
  const regMod = await h.importMod("backend/engines/market-regime.ts");
  const mixedRows = Array.from({ length: 15 }, (_, i) => ({
    symbol: i < 5 ? "NSE:TCS" : `NSE:SYM${i}`,
    tradeDate: "2026-12-30",
    sector: "IT",
    close: 100 + i,
    prevClose: 99 + i,
    changePct: 1,
    volume: 1000,
    volRatio20d: 1,
    ema20: 95 + i,
    ema50: 90,
    ema200: 85,
    rsi14: 55,
    atr14: 2,
    atrPct: 1.5,
    dist52wHighPct: -5,
    rs5dVsNifty: 1,
    rs20dVsNifty: 2,
    ohlcComplete: i === 0 ? 1 : 0,
  }));
  const mixedReg = regMod.computeMarketRegimeFromIndicators(mixedRows);
  assert.equal(mixedReg.volatilityProxyMode, "MIXED_PROXY");

  const noEmaRows = mixedRows.map((r) => ({ ...r, ema20: null }));
  const rot = regMod.computeSilentMoneyRotationMatrix(noEmaRows);
  assert.equal(rot.status, "READY");
  assert.equal(rot.sectors[0].pctAboveEma20, null);

  const dnaMod = await h.importMod("backend/engines/graveyard-dna.ts");
  const emptyVec = {
    emaSlope: null,
    rsiZScore: null,
    relativeVolume: null,
    atrPct: null,
    dist52wHighPct: null,
    sectorRs: null,
  };
  const twins = dnaMod.findGhostTwins(
    emptyVec,
    [
      {
        scanId: "s1",
        symbol: "NSE:TCS",
        sector: "IT",
        scanDate: "2026-12-01",
        regimeState: "EXPANSION",
        vector: emptyVec,
        ret5d: 1,
        ret10d: 2,
        ret20d: 3,
      },
    ],
    { currentRegime: "EXPANSION" },
  );
  assert.equal(twins.length, 0, "Zero comparable factors must never produce a 4% regime-bonus match");

  // 5. D-04: Public mode + __ss_session cookie still forces private, no-store on /api/market/quote
  const pubH = createHarness({
    MARKET_DATA_MODE: "public",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "true",
  });
  const quoteRoute = await pubH.importMod("app/api/market/quote/route.ts");
  const cookieQuoteRes = await quoteRoute.GET(
    new Request("https://strategic-souls.test/api/market/quote?symbol=NSE:RELIANCE", {
      headers: { cookie: "__ss_session=stale_cookie_value" },
    }),
  );
  assert.equal(cookieQuoteRes.headers.get("cache-control"), "private, no-store");

  // 6. D-13: autoGraderCron tags close-only vs OHLC MFE/MAE explicitly
  const grader = await h.importMod("backend/services/graveyard/autoGraderCron.ts");
  const closeOnlyBars = Array.from({ length: 12 }, (_, i) => ({
    date: `2026-12-${String(i + 1).padStart(2, "0")}`,
    open: null,
    high: null,
    low: null,
    close: 100 + i,
    volume: 1000,
  }));
  const ohlcBars = closeOnlyBars.map((b) => ({
    ...b,
    open: b.close - 1,
    high: b.close + 2,
    low: b.close - 2,
  }));
  const coOut = grader.computeHorizonOutcomes({
    scanDate: "2026-12-01",
    entryPrice: 100,
    benchmarkEntryClose: null,
    stockBars: closeOnlyBars,
    regimeByDate: new Map(),
  });
  assert.equal(coOut.h7?.mfeMaeBasis, "CLOSE_ONLY");
  const ohOut = grader.computeHorizonOutcomes({
    scanDate: "2026-12-01",
    entryPrice: 100,
    benchmarkEntryClose: null,
    stockBars: ohlcBars,
    regimeByDate: new Map(),
  });
  assert.equal(ohOut.h7?.mfeMaeBasis, "OHLC");
});
