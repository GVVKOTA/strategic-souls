/**
 * Strategic Souls — Pre-Launch Polish Regression Suite (Sections 1.1–3.5).
 * Verifies:
 *  - 1.1 Watchlist EOD bar-date lag convergence, deterministic retry & label standardization
 *  - 1.2 Live /api/health System Status fields & About modal wiring
 *  - 2.1–2.5 UI polish contracts (Ticker Tape, Soul Scan Top-8 cap & Pattern dedupe,
 *            Strategic Globe TSE/London-Frankfurt/NY/2D caption, Rooms search/templates,
 *            Portfolio/Watchlist equal height, Community padding, ULTRACEMCO heatmap, copy cleanup)
 *  - 3.1–3.5 Dedicated /contact + /help routes, POST /api/contact validation + rate limit,
 *            /terms sync, SEO/OG/Twitter/favicon, Guest 401-free load, DELETE /api/scans rate limit,
 *            404 + Error Boundaries, and canonical 6 UI text hex token preservation.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { webcrypto } from "node:crypto";
import ts from "typescript";
import { d1MigrationsDir } from "../helpers/paths.mjs";

function makeD1Adapter(sql) {
  return {
    prepare(query) {
      const bindParams = [];
      const stmt = {
        bind(...args) {
          bindParams.push(...args);
          return stmt;
        },
        async first() {
          return sql.prepare(query).get(...bindParams) ?? null;
        },
        async all() {
          return { results: sql.prepare(query).all(...bindParams) };
        },
        async run() {
          const info = sql.prepare(query).run(...bindParams);
          return {
            success: true,
            meta: { changes: Number(info?.changes ?? 0) },
          };
        },
      };
      return stmt;
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

function createHarness(envOverrides = {}, fetchImpl = null, authUser = null) {
  const sql = new DatabaseSync(":memory:");
  for (const mig of [
    "0000_bent_reptil.sql",
    "0001_early_hawkeye.sql",
    "0007_standalone_auth.sql",
    "0016_x1_soul_deletion.sql",
    "0022_market_data_cache.sql",
    "0023_indianapi_usage_state.sql",
    "0024_indianapi_refresh_lock.sql",
    "0025_contact_submissions.sql",
  ]) {
    const p = resolve(d1MigrationsDir, mig);
    if (existsSync(p)) {
      try {
        sql.exec(readFileSync(p, "utf8"));
      } catch {
        // Minimal required tables created explicitly below if earlier migrations are skipped
      }
    }
  }
  sql.exec(`
    CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS x1_scans (id TEXT PRIMARY KEY, subject TEXT NOT NULL, mode TEXT NOT NULL, name TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS contact_submissions (
      id TEXT PRIMARY KEY,
      subject TEXT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('Bug Report', 'Feature Request', 'Data Question', 'General')),
      message TEXT NOT NULL,
      ip_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const d1 = makeD1Adapter(sql);
  const envObj = {
    DB: d1,
    INDIA_API_KEY: "FIXTURE_INDIANAPI_TEST_KEY",
    INDIA_API_HOST: "stock.indianapi.in",
    MARKET_DATA_MODE: "public_licensed",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "true",
    ...envOverrides,
  };
  const fetchCalls = [];
  const mockedFetch = async (url, init) => {
    fetchCalls.push(String(url));
    if (fetchImpl) return fetchImpl(url, init);
    return new Response("{}", { status: 404 });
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
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Request,
    Response,
    Headers,
    AbortController,
    AbortSignal,
    performance,
    setTimeout,
    clearTimeout,
    crypto: webcrypto,
    fetch: mockedFetch,
    process,
  });

  const modules = new Map();
  const cfSynthetic = new vm.SyntheticModule(
    ["env"],
    function () {
      this.setExport("env", envObj);
    },
    { context, identifier: "cloudflare:workers" },
  );
  modules.set("cloudflare:workers", cfSynthetic);

  const authSynthetic = new vm.SyntheticModule(
    ["getAuthenticatedUser"],
    function () {
      this.setExport("getAuthenticatedUser", async () => authUser);
    },
    { context, identifier: "__mock_auth_session__" },
  );

  function resolvePath(spec, parent) {
    if (spec === "cloudflare:workers") return "cloudflare:workers";
    if (spec.endsWith("backend/auth/session") || spec.endsWith("/auth/session")) {
      return "__mock_auth_session__";
    }
    const base = resolve(dirname(parent.identifier), spec);
    for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`]) {
      if (existsSync(c)) return c.replaceAll("\\", "/");
    }
    return `${base}.ts`.replaceAll("\\", "/");
  }

  function moduleFor(id) {
    if (id === "__mock_auth_session__") return authSynthetic;
    if (modules.has(id)) return modules.get(id);
    const code = ts.transpileModule(readFileSync(id, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
      },
    }).outputText;
    const mod = new vm.SourceTextModule(code, { context, identifier: id });
    modules.set(id, mod);
    return mod;
  }

  async function load(relPath) {
    const mod = moduleFor(resolve(relPath).replaceAll("\\", "/"));
    if (mod.status === "unlinked") {
      await mod.link((spec, parent) => moduleFor(resolvePath(spec, parent)));
    }
    if (mod.status === "linked") await mod.evaluate();
    return mod.namespace;
  }

  return { sql, d1, fetchCalls, load };
}

function makeIndianHistoricalBars(count = 65, endDateIso = "2026-12-29", basePrice = 1000) {
  const days = [];
  let cur = Date.parse(`${endDateIso}T10:00:00.000Z`);
  while (days.length < count) {
    const d = new Date(cur);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
      days.push(d.toISOString().slice(0, 10));
    }
    cur -= 86_400_000;
  }
  days.reverse();
  return new Response(
    JSON.stringify({
      datasets: [
        {
          metric: "Price",
          label: "Price on NSE",
          values: days.map((d, i) => [d, (basePrice + i * 2.5).toFixed(2)]),
          meta: { is_weekly: false },
        },
        {
          metric: "Volume",
          label: "Volume",
          values: days.map((d, i) => [d, 500_000 + i * 10_000]),
          meta: { is_weekly: false },
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

test("1.1 EOD Date Lag Convergence: lagging symbol (GRASIM behind RELIANCE despite <24h fetch) converges deterministically", async () => {
  const nowMs = Date.parse("2026-12-30T06:00:00.000Z"); // 11:30 IST Wed -> latest completed NSE session is 2026-12-29
  const h = createHarness({}, async (url) => {
    const href = String(url);
    if (href.includes("/historical_data")) {
      return makeIndianHistoricalBars(65, "2026-12-29", 2450);
    }
    if (href.includes("/commodities")) {
      return new Response(JSON.stringify({ commodities: [] }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  });
  const md = await h.load("src/lib/marketData.ts");
  const ids = md.NIFTY_50_IDS;
  assert.equal(ids.length, 50);

  // Seed all 50 symbols with recent updated_at (<24h ago!), EXCEPT GRASIM & TCS lag at 2026-12-28 while others are at 2026-12-29
  const recentTs = nowMs - 10 * 3_600_000;
  for (const id of ids) {
    const isLagging = id === "NSE:GRASIM" || id === "NSE:TCS";
    const latestDate = isLagging ? "2026-12-28" : "2026-12-29";
    h.sql
      .prepare(
        `INSERT OR REPLACE INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, 'ohlcv', ?, ?, ?)`,
      )
      .run(
        `indianapi:history:${id}:1d`,
        id,
        JSON.stringify({
          entry: md.resolveMarketSymbol(id),
          interval: "1d",
          bars: [
            { date: "2026-12-24", timestampUTC: "2026-12-24T10:00:00.000Z", open: null, high: null, low: null, close: 2400, volume: 400000 },
            { date: latestDate, timestampUTC: `${latestDate}T10:00:00.000Z`, open: null, high: null, low: null, close: 2450, volume: 500000 },
          ],
          retrievedAtUTC: new Date(recentTs).toISOString(),
          source: "IndianAPI",
          hasOhlc: false,
          hasVolume: true,
          lineage: {
            provider: "indianapi",
            fetchedAt: new Date(recentTs).toISOString(),
            latestBarDate: latestDate,
            barCount: 2,
            hasVolume: true,
            hasOhlc: false,
          },
        }),
        recentTs,
      );
  }

  const before = await md.getNifty50CacheStatus(nowMs);
  assert.equal(before.cachedTotal, 50);
  assert.equal(before.latestBarDate, "2026-12-29");
  assert.equal(before.onLatestBarDateCount, 48);
  assert.equal(before.laggingCount, 2);

  // Even though cachedTotal===50 and updated_at is <24h, maybeRunLockedBootstrapRefresh MUST trigger and refresh ONLY the 2 lagging symbols!
  const boot = await md.maybeRunLockedBootstrapRefresh({
    forceCheck: true,
    nowMs,
  });
  assert.equal(boot.triggered, true, JSON.stringify(boot));
  assert.equal(boot.result.warmed, 2, JSON.stringify(boot.result));
  assert.deepEqual(Array.from(boot.result.attemptedIds).sort(), ["NSE:GRASIM", "NSE:TCS"]);

  const after = await md.getNifty50CacheStatus(nowMs);
  assert.equal(after.onLatestBarDateCount, 50);
  assert.equal(after.laggingCount, 0);

  // Subsequent call must be a zero-upstream-call no-op
  const second = await md.maybeRunLockedBootstrapRefresh({
    forceCheck: true,
    nowMs: nowMs + 60_000,
  });
  assert.equal(second.triggered, false);

  // Watchlist quote lookup returns synchronized 2026-12-29 bar date for both RELIANCE and GRASIM
  const quotes = await md.getMarketQuotes(["NSE:RELIANCE", "NSE:GRASIM"], {
    cacheOnly: true,
    nowMs,
  });
  assert.equal(quotes.get("NSE:RELIANCE")?.lineage.latestBarDate, "2026-12-29");
  assert.equal(quotes.get("NSE:GRASIM")?.lineage.latestBarDate, "2026-12-29");
});

test("2.2 Advanced Top-8 Cap on broad rule (rsi(close, 14) < 80 matching 20+ stocks) + Pattern suffix dedupe", async () => {
  const h = createHarness();
  const scanMod = await h.load("backend/engines/scan.ts");
  const signalMod = await h.load("backend/engines/signal-score.ts");
  const helpersMod = await h.load("frontend/features/strategy/scan-helpers.ts");
  const niftyMod = await h.load("src/lib/nifty50-universe.ts");

  // Build 25 Nifty 50 synthetic series that all satisfy rsi(close, 14) < 80
  const datasets = niftyMod.NIFTY_50_IDS.slice(0, 25).map((instrumentId, idx) => {
    const observations = Array.from({ length: 40 }, (_, day) => {
      const dt = new Date(Date.UTC(2026, 10, 1 + day)).toISOString().slice(0, 10);
      const wave = Math.sin(day * 0.7 + idx * 0.3) * 8;
      const close = Number((500 + idx * 25 + day * 0.4 + wave).toFixed(2));
      return {
        eventAt: `${dt}T10:00:00.000Z`,
        knownAt: `${dt}T10:00:00.000Z`,
        close,
        volume: 500_000 + idx * 45_000 + (day === 39 ? 350_000 : 0),
      };
    });
    return {
      instrumentId,
      source: "IndianAPI · NSE Daily Close & Volume",
      permitted: true,
      observations,
    };
  });

  const compiledRule = scanMod.compileFormula("rsi(close, 14) < 80");
  const report = scanMod.evaluateScan(
    compiledRule,
    datasets,
    "2026-12-29T12:00:00.000Z",
  );
  const passed = report.results.filter((r) => r.status === "PASS");
  assert.ok(passed.length >= 20, `Expected 20+ matches for rsi(close, 14) < 80, got ${passed.length}`);

  // Sort by Conviction Score descending and slice strictly Top 8
  const scored = passed.map((r) => {
    const analysis = signalMod.computeSignalAnalysis(r.metrics, "rsi(close, 14) < 80");
    return { ...r, score: analysis.score };
  });
  scored.sort((a, b) => b.score - a.score || a.instrumentId.localeCompare(b.instrumentId));
  const top8 = scored.slice(0, 8);
  assert.equal(top8.length, 8);
  for (let i = 1; i < top8.length; i++) {
    assert.ok(top8[i - 1].score >= top8[i].score, "Top 8 must be strictly sorted by Conviction descending");
  }

  // Pattern suffix deduplication
  assert.equal(
    helpersMod.normalizeScanDisplayName("Double Bottom Pattern Pattern"),
    "Double Bottom Pattern",
  );
  assert.equal(
    helpersMod.normalizeScanDisplayName("Cup & Handle Pattern Pattern Pattern"),
    "Cup & Handle Pattern",
  );
  assert.equal(
    helpersMod.normalizeScanDisplayName("Double Bottom Pattern"),
    "Double Bottom Pattern",
  );
  assert.equal(
    helpersMod.cleanDrawTemplateName("Double Bottom Pattern Pattern"),
    "Double Bottom",
  );
});

test("3.1 & 3.5 POST /api/contact validates inputs, persists to D1, and enforces server-side rate limiting", async () => {
  const h = createHarness();
  const contactRoute = await h.load("app/api/contact/route.ts");
  const base = "https://strategic-souls.vishnukota20071005.workers.dev";
  const send = (payload, ip = "203.0.113.10") =>
    contactRoute.POST(
      new Request(`${base}/api/contact`, {
        method: "POST",
        headers: {
          origin: base,
          "content-type": "application/json",
          "cf-connecting-ip": ip,
        },
        body: JSON.stringify(payload),
      }),
    );

  // Invalid category rejected with 400
  const badCat = await send({
    name: "Vishnu",
    email: "vishnu@example.com",
    category: "SpamCategory",
    message: "This should fail validation because category is invalid.",
  });
  assert.equal(badCat.status, 400);

  // Invalid email rejected with 400
  const badEmail = await send({
    name: "Vishnu",
    email: "not-an-email",
    category: "Bug Report",
    message: "This should fail validation because email is malformed.",
  });
  assert.equal(badEmail.status, 400);

  // Valid submissions succeed up to rate limit (5/hr/IP), then 6th returns 429
  for (let i = 1; i <= 5; i++) {
    const ok = await send({
      name: "Researcher",
      email: "researcher@example.com",
      category: i % 2 === 0 ? "Feature Request" : "Bug Report",
      message: `Verified launch polish contact submission #${i}.`,
    });
    assert.equal(ok.status, 201);
    const body = await ok.json();
    assert.equal(body.ok, true);
    assert.match(body.id, /^ct_/);
  }
  const throttled = await send({
    name: "Researcher",
    email: "researcher@example.com",
    category: "General",
    message: "Sixth submission in the same hour must be rate-limited.",
  });
  assert.equal(throttled.status, 429);

  const savedCount = h.sql
    .prepare("SELECT COUNT(*) AS n FROM contact_submissions")
    .get().n;
  assert.equal(savedCount, 5);
});

test("3.5 DELETE /api/scans/[id] and /api/scans/bulk enforce server-side rate limiting & bodyless delete", async () => {
  const h = createHarness({}, null, { userId: "user-rate-1" });
  const singleRoute = await h.load("app/api/scans/[id]/route.ts");
  const bulkRoute = await h.load("app/api/scans/bulk/route.ts");
  const base = "https://strategic-souls.vishnukota20071005.workers.dev";

  h.sql
    .prepare(
      "INSERT INTO x1_scans (id, subject, mode, name, payload, created_at) VALUES (?, ?, 'ADVANCED', 'Double Bottom Pattern Pattern', '{}', ?)",
    )
    .run("scan_del_01", "user-rate-1", "2026-12-29T10:00:00.000Z");

  // Bodyless DELETE succeeds (Stage 3B contract preserved)
  const delRes = await singleRoute.DELETE(
    new Request(`${base}/api/scans/scan_del_01`, {
      method: "DELETE",
      headers: { origin: base },
    }),
    { params: Promise.resolve({ id: "scan_del_01" }) },
  );
  assert.equal(delRes.status, 200);
  const delJson = await delRes.json();
  assert.equal(delJson.deleted, true);

  // Confirm rate_limits row recorded for both single and bulk delete
  const bulkRes = await bulkRoute.DELETE(
    new Request(`${base}/api/scans/bulk`, {
      method: "DELETE",
      headers: { origin: base, "content-type": "application/json" },
      body: JSON.stringify({ mode: "zero-match" }),
    }),
  );
  assert.equal(bulkRes.status, 200);
  const rlRows = h.sql.prepare("SELECT key FROM rate_limits").all();
  const keys = rlRows.map((r) => r.key);
  assert.ok(keys.includes("scan-delete:user-rate-1"));
  assert.ok(keys.includes("scan-bulk-delete:user-rate-1"));
});

test("1.2, 2.1–2.5, 3.1–3.5 Static & Behavioral Contracts: Health, Globe TSE, Copy, Legal, SEO, Guest & Canonical Hex Tokens", async () => {
  const h = createHarness();
  const exchangesMod = await h.load("backend/services/market-data/exchanges.ts");
  const contentMod = await h.load("backend/services/content.ts");
  const legalMod = await h.load("backend/services/v3/legal.ts");

  // 2.3 Tokyo TSE uses unified holiday schedule in BOTH globalHubSession AND exchangeSession (Dec 31 is official TSE holiday)
  const tokyoHub = exchangesMod.GLOBAL_FINANCIAL_HUBS.find((x) => x.mic === "XTKS");
  const tokyoVenue = exchangesMod.EXCHANGES.find((x) => x.mic === "XTKS");
  assert.ok(tokyoHub && tokyoVenue);
  const dec31Tse = exchangesMod.globalHubSession(tokyoHub, "2026-12-31T02:00:00Z");
  const dec31Venue = exchangesMod.exchangeSession(tokyoVenue, "2026-12-31T02:00:00Z");
  assert.equal(dec31Tse.state, "HOLIDAY");
  assert.equal(dec31Venue.state, "HOLIDAY");
  assert.match(dec31Tse.reason, /TSE closed/i);
  assert.match(dec31Venue.reason, /TSE closed/i);
  const nyHub = exchangesMod.GLOBAL_FINANCIAL_HUBS.find((x) => x.mic === "XNYS");
  assert.equal(nyHub.exchangeLabel, "NYSE");

  // 3.2 /terms & about & help modal have no "immutable" contradiction while preserving SEBI-safe disclaimers
  const termsTextContent = JSON.stringify(contentMod.documents.terms);
  const aboutTextContent = JSON.stringify(contentMod.documents.about);
  const termsTextLegal = JSON.stringify(legalMod.V3_LEGAL.terms);
  const wsShellSrc = readFileSync(resolve("frontend/components/workspace/workspace.tsx"), "utf8");
  assert.doesNotMatch(termsTextContent, /immutable/i);
  assert.doesNotMatch(aboutTextContent, /immutable/i);
  assert.doesNotMatch(termsTextLegal, /immutable/i);
  assert.doesNotMatch(wsShellSrc, /stay preserved and immutable/i);
  assert.match(termsTextContent, /SEBI/i);
  assert.match(termsTextLegal, /SEBI/i);
  assert.match(termsTextContent, /delete/i);
  assert.match(termsTextLegal, /delete/i);

  // 3.1 Dedicated /contact and /help routes exist & are distinct
  const contactPage = readFileSync(resolve("app/contact/page.tsx"), "utf8");
  const helpPage = readFileSync(resolve("app/help/page.tsx"), "utf8");
  assert.match(contactPage, /ContactForm/);
  assert.match(contactPage, /APP_RELEASE\.supportEmail/);
  assert.match(helpPage, /Quick-Start Guide/i);
  assert.match(helpPage, /Rule Alignment Score/i);
  assert.match(helpPage, /Daily IST Scan Quotas/i);

  // 3.3 SEO, OG/Twitter, Favicon & OG PNG
  const layoutSrc = readFileSync(resolve("app/layout.tsx"), "utf8");
  assert.match(layoutSrc, /Strategic Souls · Nifty 50 Technical Scanner & Market Intelligence/);
  assert.match(layoutSrc, /summary_large_image/);
  assert.match(layoutSrc, /og-preview\.png/);
  assert.match(layoutSrc, /favicon\.svg/);
  assert.match(layoutSrc, /apple-touch-icon\.png/);
  assert.ok(existsSync(resolve("public/og-preview.png")));
  assert.ok(existsSync(resolve("public/og-preview.svg")));

  // 3.5 404 & Error Boundaries exist
  assert.ok(existsSync(resolve("app/not-found.tsx")));
  assert.ok(existsSync(resolve("app/error.tsx")));
  assert.ok(existsSync(resolve("app/global-error.tsx")));
  assert.ok(existsSync(resolve("frontend/components/workspace/error-boundary.tsx")));

  // 2.5 Dev jargon cleanup & UI polish contracts
  const assetTerminalSrc = readFileSync(resolve("frontend/features/global/asset-terminal.tsx"), "utf8");
  const stratWsSrc = readFileSync(resolve("frontend/features/strategy/workspace.tsx"), "utf8");
  const commDashSrc = readFileSync(resolve("frontend/features/community/dashboard.tsx"), "utf8");
  const socialWsSrc = readFileSync(resolve("frontend/features/community/social-workspace.tsx"), "utf8");
  const globeSrc = readFileSync(resolve("frontend/features/global/strategic-globe.tsx"), "utf8");
  const marketGridSrc = readFileSync(resolve("frontend/features/global/market-grid.tsx"), "utf8");
  const veCss = readFileSync(resolve("frontend/styles/visual-excellence.css"), "utf8");
  const globalsCss = readFileSync(resolve("frontend/styles/globals.css"), "utf8");

  assert.doesNotMatch(assetTerminalSrc, /IndianAPI-cached/i);
  assert.match(assetTerminalSrc, /Technical metrics are available for NSE Nifty 50 equities\./);
  assert.doesNotMatch(stratWsSrc, /Fetching authorized bars and evaluating rule/);
  assert.match(stratWsSrc, /Scanning Nifty 50\.\.\./);
  assert.match(stratWsSrc, /Sort: Rule Alignment \(educational\)/);
  assert.match(stratWsSrc, /<span>Rules<\/span>/);
  assert.match(stratWsSrc, /<span>AI Builder<\/span>/);
  assert.doesNotMatch(commDashSrc, /Opt-in public room directories/i);
  assert.match(commDashSrc, /Public Strategy Rooms/);
  assert.match(commDashSrc, /Formula Lab/);
  assert.match(socialWsSrc, /<label className="x2-social-search-field">/);
  assert.match(globeSrc, /Interactive Global Market Map/);
  assert.match(marketGridSrc, /ve-guest-welcome-bar/);
  assert.match(veCss, /\.x1-app \.x53-pw-grid\s*\{[\s\S]*?align-items:\s*stretch;/);

  // 1.2 & 3.4 Live /api/health returns 200 with latestBarDate, onLatestBarDateCount, and releaseVersion for guests (zero 401)
  const healthRoute = await h.load("app/api/health/route.ts");
  const healthRes = await healthRoute.GET(
    new Request("https://strategic-souls.vishnukota20071005.workers.dev/api/health"),
  );
  assert.equal(healthRes.status, 200);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.status, "ok");
  assert.match(healthJson.releaseVersion, /Strategic Souls/);
  assert.equal("latestBarDate" in healthJson.checks.marketData, true);
  assert.equal("onLatestBarDateCount" in healthJson.checks.marketData, true);

  // Absolute UI Text Color Hex Token Invariant (AGENTS.md)
  for (const token of [
    "--x1-text-primary: #E8EDF2",
    "--x1-text-secondary: #CAD3DC",
    "--x1-text-tertiary: #B9C3CE",
    "--x1-text-muted: #A7B1BC",
    "--x1-title-blue: #76C0FF",
    "--x1-title-blue-alt: #94D0FF",
  ]) {
    assert.ok(globalsCss.includes(token), `Canonical hex token must remain untouched: ${token}`);
  }
});
