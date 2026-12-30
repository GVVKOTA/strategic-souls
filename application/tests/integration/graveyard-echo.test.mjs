/**
 * Strategic Souls — Track 2 Soul Graveyard & Advanced Scan ("Graveyard Echo") Integration Tests.
 * Zero live network calls: runs against real in-memory SQLite with full migrations 0000–0027.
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

const SEBI_FORBIDDEN_RE =
  /\b(Buy|Sell|Hold|Strong Buy|Avoid|Target Price|Stop Loss|Recommended|Multibagger)\b/i;

function makeTradingDates(startIso, count) {
  const out = [];
  let ms = Date.parse(`${startIso}T00:00:00Z`);
  while (out.length < count) {
    const d = new Date(ms);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      out.push(d.toISOString().slice(0, 10));
    }
    ms += 86_400_000;
  }
  return out;
}

function makeBars(dates, startPrice, dailyDrift, volumeBase = 1_000_000, overrides = {}) {
  const bars = [];
  let price = startPrice;
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    if (overrides[i] !== undefined) {
      price = overrides[i];
    } else if (i > 0) {
      price = Math.max(10, Math.round(price * (1 + dailyDrift) * 100) / 100);
    }
    const vol = i === dates.length - 1 ? Math.round(volumeBase * 2.1) : volumeBase;
    bars.push([d, price, vol]);
  }
  return bars;
}

function createGraveyardHarness() {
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
      return { results: sql.prepare(this.query).all(...this.args), success: true };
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
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const out = statements.map((s) => s.execute());
        sql.exec("COMMIT");
        return out;
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  };

  const env = { DB };
  const fetchCalls = [];
  const mockedFetch = async (url, init) => {
    fetchCalls.push({ url: String(url), method: init?.method ?? "GET" });
    throw new Error(`FORBIDDEN LIVE NETWORK CALL in Graveyard tests: ${url}`);
  };

  const context = vm.createContext({
    console,
    Request,
    Response,
    Headers,
    TextEncoder,
    TextDecoder,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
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
    String,
    Boolean,
    Error,
    process,
    crypto: {
      subtle: webcrypto.subtle,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
      randomUUID,
    },
    fetch: mockedFetch,
  });

  const cache = new Map();
  function synthetic(id, exportsObj) {
    return new vm.SyntheticModule(
      Object.keys(exportsObj),
      function () {
        for (const [k, v] of Object.entries(exportsObj)) this.setExport(k, v);
      },
      { context, identifier: id },
    );
  }

  async function loadFile(absPath) {
    if (cache.has(absPath)) return cache.get(absPath);
    const code = ts.transpileModule(readFileSync(absPath, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText;
    const mod = new vm.SourceTextModule(code, {
      context,
      identifier: absPath,
      initializeImportMeta(meta) {
        meta.url = `file://${absPath}`;
      },
    });
    cache.set(absPath, mod);
    await mod.link(async (specifier) => {
      if (specifier === "cloudflare:workers") {
        return synthetic("cloudflare:workers", { env });
      }
      if (specifier === "next/headers") {
        return synthetic("next/headers", {
          cookies: async () => ({ get: () => undefined }),
          headers: async () => new Headers(),
        });
      }
      const base = resolve(dirname(absPath), specifier);
      for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.mjs`,
        `${base}/index.ts`,
      ]) {
        if (existsSync(candidate)) return loadFile(candidate);
      }
      throw new Error(`Cannot resolve ${specifier} from ${absPath}`);
    });
    await mod.evaluate();
    return mod;
  }

  const appRoot = resolve(d1MigrationsDir, "..", "..", "application");
  const load = async (rel) => (await loadFile(resolve(appRoot, rel))).namespace;

  async function seedUser(userId, email, handle) {
    const now = new Date().toISOString();
    const token = `sess_tok_${userId}_${randomUUID().replaceAll("-", "")}`;
    const hashBuf = await webcrypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(token),
    );
    const tokenHash = Array.from(new Uint8Array(hashBuf), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    sql
      .prepare(
        `INSERT INTO auth_users (id, email, display_name, password_hash, auth_provider, created_at, updated_at)
         VALUES (?, ?, ?, '__GOOGLE_OAUTH_ONLY__', 'google', ?, ?)`,
      )
      .run(userId, email.toLowerCase(), handle, now, now);
    sql
      .prepare(
        `INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(tokenHash, userId, Date.now() + 86_400_000 * 7, now, now);
    return `__ss_session=${token}`;
  }

  function seedCachedNiftyPack(dates) {
    const stocks = {
      "NSE:RELIANCE": makeBars(dates, 1200, 0.0012, 5_000_000),
      "NSE:TCS": makeBars(dates, 3800, 0.0004, 2_000_000),
      "NSE:INFY": makeBars(dates, 1600, -0.0005, 4_000_000),
      "NSE:HDFCBANK": makeBars(dates, 1500, 0.0008, 7_000_000),
      "NSE:ICICIBANK": makeBars(dates, 1100, 0.001, 6_000_000),
      // Stock with a >40% single-day corporate-action split jump on index 170
      "NSE:WIPRO": makeBars(dates, 500, 0.0002, 3_000_000, { 170: 250 }),
      // Short-history (<200 bars) stock for PARTIAL fallback verification
      "NSE:TRENT": makeBars(dates.slice(-90), 5000, 0.0015, 900_000),
    };
    const now = Date.now();
    sql
      .prepare(
        `INSERT OR REPLACE INTO market_data_cache (cache_key, kind, symbol, payload, updated_at)
         VALUES (?, 'ohlcv', 'NIFTY50_PACK', ?, ?)`,
      )
      .run(
        "indianapi:nifty50_pack_full:0",
        JSON.stringify({ v: 1, updatedAt: new Date(now).toISOString(), stocks }),
        now,
      );
  }

  return { sql, DB, env, fetchCalls, load, seedUser, seedCachedNiftyPack };
}

test("1. DNA Tagger: deterministic 6-factor tags, zero look-ahead, and <200-bar PARTIAL fallback", async () => {
  const h = createGraveyardHarness();
  const { tagSixFactorDna } = await h.load("backend/services/graveyard/dnaTagger.ts");
  const dates = makeTradingDates("2025-01-01", 260);
  const bars = makeBars(dates, 1000, 0.0015, 1_000_000).map(([date, close, volume]) => ({
    date,
    close,
    volume,
    high: null,
    low: null,
  }));

  const cutoffDate = dates[210];
  const baseTag = tagSixFactorDna({
    bars: bars.slice(0, 211),
    scanDate: cutoffDate,
    regime: "BULL",
    capTier: "LARGE",
    sector: "Energy",
  });

  // Mutate future bars wildly after cutoffDate — zero look-ahead must keep tag bit-identical
  const mutatedBars = bars.map((b, idx) =>
    idx > 210 ? { ...b, close: b.close * 9.5, volume: b.volume * 20 } : b,
  );
  const fullSeriesTag = tagSixFactorDna({
    bars: mutatedBars,
    scanDate: cutoffDate,
    regime: "BULL",
    capTier: "LARGE",
    sector: "Energy",
  });

  assert.ok(baseTag && fullSeriesTag);
  assert.deepEqual(fullSeriesTag, baseTag, "Zero look-ahead violated");
  assert.equal(baseTag.metrics.data_quality, "FULL");
  assert.equal(baseTag.dna.dna_regime, "BULL");
  assert.equal(baseTag.dna.dna_trend, "STRONG_UPTREND");
  assert.ok(Number.isFinite(baseTag.metrics.rsi14));

  // <200 bars fallback must set PARTIAL without NaN
  const shortTag = tagSixFactorDna({
    bars: bars.slice(0, 90),
    scanDate: dates[89],
    regime: "CHOP",
    capTier: "LARGE",
    sector: "Consumer",
  });
  assert.ok(shortTag);
  assert.equal(shortTag.metrics.data_quality, "PARTIAL");
  assert.equal(shortTag.metrics.pct_from_200dma, null);
  assert.ok(!JSON.stringify(shortTag).includes("NaN"));
  assert.equal(h.fetchCalls.length, 0);
});

test("2. Ghost Twin Matcher: 0-100 weights, >=65 filter, LIVE tie-break, 24h anti-self-echo & split exclusion", async () => {
  const h = createGraveyardHarness();
  const { matchGhostTwins, scoreDnaSimilarity } = await h.load(
    "backend/services/graveyard/ghostTwinMatcher.ts",
  );

  const currentDna = {
    dna_regime: "BULL",
    dna_trend: "STRONG_UPTREND",
    dna_momentum: "EXTENDED",
    dna_volume: "EXPANSION",
    dna_cap_tier: "LARGE",
    dna_sector: "IT",
  };

  // Exact match = 100
  assert.equal(scoreDnaSimilarity(currentDna, currentDna).score, 100);
  // Adjacent uptrend (UPTREND vs STRONG_UPTREND) = +10 instead of +20 -> 90
  assert.equal(
    scoreDnaSimilarity(currentDna, { ...currentDna, dna_trend: "UPTREND" }).score,
    90,
  );

  const nowMs = Date.parse("2026-12-30T10:00:00Z");
  const baseRow = {
    symbol: "TCS",
    sector: "IT",
    cap_tier: "LARGE",
    scan_date: "2026-08-10",
    created_at: "2026-08-10T10:00:00Z",
    entry_price: 3800,
    ...currentDna,
    is_committed: 1,
    setup_tag: "Breakout",
    thesis_note: null,
    thesis_status: "OPEN",
    ret_7d: 2.5,
    alpha_7d: 1.2,
    mfe_7d: 4.1,
    mae_7d: -1.1,
    ret_30d: 8.4,
    alpha_30d: 5.2,
    mfe_30d: 10.5,
    mae_30d: -2.4,
    graded_30d_at: "2026-09-12",
    ret_90d: 12.0,
    alpha_90d: 6.5,
    split_anomaly_flag: 0,
  };

  const history = [
    // Exact 100 BACKFILL
    { ...baseRow, id: "bf_100", symbol: "INFY", scan_mode: "BACKFILL" },
    // Exact 100 LIVE (must rank BEFORE bf_100 on tie!)
    { ...baseRow, id: "live_100", symbol: "INFY", scan_mode: "NORMAL" },
    // Same-stock within 24h (MUST be filtered out by anti-self-echo!)
    {
      ...baseRow,
      id: "self_echo",
      symbol: "TCS",
      scan_mode: "ADVANCED",
      created_at: "2026-12-30T08:00:00Z",
    },
    // Split anomaly (MUST be excluded!)
    {
      ...baseRow,
      id: "split_bad",
      symbol: "WIPRO",
      scan_mode: "NORMAL",
      split_anomaly_flag: 1,
    },
    // Low similarity (<65) -> excluded from ghost_twins
    {
      ...baseRow,
      id: "low_sim",
      symbol: "HDFCBANK",
      scan_mode: "NORMAL",
      dna_regime: "BEAR",
      dna_trend: "DOWNTREND",
      dna_momentum: "OVERSOLD",
      dna_volume: "DRY",
      dna_sector: "Banking",
    },
    // Prior scan of TCS > 24h ago -> appears in Same-Stock Then vs. Now Delta
    {
      ...baseRow,
      id: "tcs_old",
      symbol: "TCS",
      scan_mode: "NORMAL",
      dna_momentum: "NEUTRAL",
      scan_date: "2026-07-01",
      created_at: "2026-07-01T10:00:00Z",
    },
  ];

  const out = matchGhostTwins({
    currentSymbol: "TCS",
    currentDna,
    nowMs,
    history,
  });

  const ids = out.ghost_twins.map((g) => g.scan_id);
  assert.ok(!ids.includes("self_echo"), "24h anti-self-echo failed");
  assert.ok(!ids.includes("split_bad"), "split anomaly exclusion failed");
  assert.ok(!ids.includes("low_sim"), "<65 similarity filter failed");
  assert.equal(out.ghost_twins[0].scan_id, "live_100", "LIVE_SCAN tie-break failed");
  assert.equal(out.ghost_twins[1].scan_id, "bf_100");
  assert.equal(out.same_stock_delta.length, 1);
  assert.equal(out.same_stock_delta[0].scan_id, "tcs_old");
  assert.equal(out.same_stock_delta[0].dna_changes[0].factor, "Momentum");
});

test("3. Auto-Grader Cron: 7D/30D/90D math, split flag (>35%), BURIED transition & thesis invalidation (0 live calls)", async () => {
  const h = createGraveyardHarness();
  const dates = makeTradingDates("2025-06-01", 220);
  h.seedCachedNiftyPack(dates);
  await h.seedUser("usr_cron", "cron@example.com", "cronuser");

  const scanDate = dates[150]; // leaves ~70 trading days (~98 calendar days) for 7D, 30D, 90D
  // Insert 1 normal RELIANCE scan with breached PRICE_BREACH thesis, 1 WIPRO split scan
  h.sql
    .prepare(
      `INSERT INTO graveyard_scans
        (id, user_id, symbol, sector, cap_tier, scan_mode, scan_date, created_at,
         entry_price, dna_regime, dna_trend, dna_momentum, dna_volume, dna_cap_tier, dna_sector,
         metrics_json, is_committed, invalidation_price, invalidation_rule, thesis_status, lifecycle_status)
       VALUES
        ('gsc_rel', 'usr_cron', 'RELIANCE', 'Energy', 'LARGE', 'NORMAL', ?, ?,
         1400, 'BULL', 'STRONG_UPTREND', 'STRONG', 'NORMAL', 'LARGE', 'Energy',
         '{"data_quality":"FULL"}', 1, 99999, 'PRICE_BREACH', 'OPEN', 'ACTIVE_WATCH'),
        ('gsc_wip', 'usr_cron', 'WIPRO', 'IT', 'LARGE', 'NORMAL', ?, ?,
         515, 'CHOP', 'SIDEWAYS', 'NEUTRAL', 'NORMAL', 'LARGE', 'IT',
         '{"data_quality":"FULL"}', 0, NULL, NULL, 'OPEN', 'ACTIVE_WATCH')`,
    )
    .run(scanDate, `${scanDate}T10:00:00Z`, scanDate, `${scanDate}T10:00:00Z`);

  const { runGraveyardAutoGraderCron } = await h.load(
    "backend/services/graveyard/autoGraderCron.ts",
  );
  const summary = await runGraveyardAutoGraderCron(h.DB);

  assert.ok(summary.regimesUpdated > 0);
  assert.equal(summary.scansGraded, 2);
  assert.equal(summary.thesesInvalidated, 1);
  assert.equal(summary.profilesUpdated, 1);

  const relScan = h.sql
    .prepare("SELECT lifecycle_status, thesis_status FROM graveyard_scans WHERE id = 'gsc_rel'")
    .get();
  assert.equal(relScan.lifecycle_status, "BURIED");
  assert.equal(relScan.thesis_status, "INVALIDATED");

  const relOut = h.sql
    .prepare("SELECT ret_7d, ret_30d, ret_90d, alpha_30d, mfe_30d, mae_30d, split_anomaly_flag FROM graveyard_outcomes WHERE scan_id = 'gsc_rel'")
    .get();
  assert.ok(typeof relOut.ret_7d === "number");
  assert.ok(typeof relOut.ret_30d === "number");
  assert.ok(typeof relOut.ret_90d === "number");
  assert.ok(typeof relOut.alpha_30d === "number");
  assert.equal(relOut.split_anomaly_flag, 0);

  const wipOut = h.sql
    .prepare("SELECT split_anomaly_flag FROM graveyard_outcomes WHERE scan_id = 'gsc_wip'")
    .get();
  assert.equal(wipOut.split_anomaly_flag, 1, ">35% jump must set split_anomaly_flag");
  assert.equal(h.fetchCalls.length, 0);
});

test("4. Verdict Engine & Bias Mirror: all 4 verdicts, Selective Memory, Conviction Gap & SEBI compliance", async () => {
  const h = createGraveyardHarness();
  const { evaluateVerdictAndBiases, SEBI_DISCLAIMER } = await h.load(
    "backend/services/graveyard/verdictAndBiasEngine.ts",
  );

  const dna = {
    dna_regime: "BEAR",
    dna_trend: "STRONG_UPTREND",
    dna_momentum: "EXTENDED",
    dna_volume: "EXPANSION",
    dna_cap_tier: "LARGE",
    dna_sector: "IT",
  };

  // UNCHARTED when buriedCount < 6
  const vUncharted = evaluateVerdictAndBiases({
    currentSymbol: "TCS",
    currentDna: dna,
    buriedCount: 2,
    ghostSummary: {
      match_count: 2,
      live_match_count: 2,
      backfill_match_count: 0,
      win_rate_30d: 100,
      alpha_win_rate_30d: 100,
      avg_ret_7d: 3,
      avg_ret_30d: 10,
      avg_alpha_30d: 6,
      median_max_pain_30d: -1,
      median_peak_upside_30d: 12,
    },
    userHistory: [],
  });
  assert.equal(vUncharted.verdict_badge, "UNCHARTED");
  assert.equal(vUncharted.depth_tier, "SHALLOW");

  // PROVEN_EDGE
  const vEdge = evaluateVerdictAndBiases({
    currentSymbol: "TCS",
    currentDna: dna,
    buriedCount: 10,
    ghostSummary: {
      match_count: 5,
      live_match_count: 5,
      backfill_match_count: 0,
      win_rate_30d: 65,
      alpha_win_rate_30d: 60,
      avg_ret_7d: 2,
      avg_ret_30d: 7,
      avg_alpha_30d: 3.1,
      median_max_pain_30d: -3.2,
      median_peak_upside_30d: 9.4,
    },
    userHistory: [],
  });
  assert.equal(vEdge.verdict_badge, "PROVEN_EDGE");
  assert.equal(vEdge.depth_tier, "PATTERN_LOCK");

  // MIXED_SIGNAL
  const vMixed = evaluateVerdictAndBiases({
    currentSymbol: "TCS",
    currentDna: dna,
    buriedCount: 22,
    ghostSummary: {
      match_count: 6,
      live_match_count: 6,
      backfill_match_count: 0,
      win_rate_30d: 50,
      alpha_win_rate_30d: 50,
      avg_ret_7d: 0.4,
      avg_ret_30d: 1.2,
      avg_alpha_30d: 0.4,
      median_max_pain_30d: -5.0,
      median_peak_upside_30d: 4.5,
    },
    userHistory: [],
  });
  assert.equal(vMixed.verdict_badge, "MIXED_SIGNAL");
  assert.equal(vMixed.depth_tier, "FULL_FORENSICS");

  // REPEAT_TRAP + Bias flags (CHASING_EXTENDED, REGIME_BLINDSPOT, SELECTIVE_MEMORY, CONVICTION_GAP)
  const history = [
    // 5 casual backfill winners -> triggers SELECTIVE_MEMORY (>85% win rate on backfill) & casual alpha = +5%
    ...Array.from({ length: 5 }, (_, i) => ({
      id: `bf_${i}`,
      symbol: "TCS",
      sector: "IT",
      cap_tier: "LARGE",
      scan_mode: "BACKFILL",
      scan_date: `2026-01-0${i + 1}`,
      created_at: `2026-01-0${i + 1}T10:00:00Z`,
      entry_price: 3500,
      ...dna,
      is_committed: 0,
      setup_tag: "Breakout",
      thesis_note: null,
      thesis_status: "NONE",
      ret_7d: 3,
      alpha_7d: 2,
      mfe_7d: 4,
      mae_7d: -1,
      ret_30d: 6,
      alpha_30d: 5,
      mfe_30d: 8,
      mae_30d: -2,
      graded_30d_at: "2026-02-15",
      ret_90d: null,
      alpha_90d: null,
      split_anomaly_flag: 0,
    })),
    // 4 committed live extended losses in BEAR -> triggers CHASING_EXTENDED, REGIME_BLINDSPOT, CONVICTION_GAP (committed -4.5% vs casual +5%)
    ...Array.from({ length: 4 }, (_, i) => ({
      id: `live_${i}`,
      symbol: "INFY",
      sector: "IT",
      cap_tier: "LARGE",
      scan_mode: "NORMAL",
      scan_date: `2026-02-0${i + 1}`,
      created_at: `2026-02-0${i + 1}T10:00:00Z`,
      entry_price: 1500,
      ...dna,
      is_committed: 1,
      setup_tag: "Breakout",
      thesis_note: null,
      thesis_status: "OPEN",
      ret_7d: 3.5,
      alpha_7d: 2.0,
      mfe_7d: 4,
      mae_7d: -2,
      ret_30d: -6.5,
      alpha_30d: -4.5,
      mfe_30d: 3.5,
      mae_30d: -11.2,
      graded_30d_at: "2026-03-15",
      ret_90d: null,
      alpha_90d: null,
      split_anomaly_flag: 0,
    })),
  ];

  const vTrap = evaluateVerdictAndBiases({
    currentSymbol: "INFY",
    currentDna: dna,
    buriedCount: 9,
    ghostSummary: {
      match_count: 4,
      live_match_count: 4,
      backfill_match_count: 0,
      win_rate_30d: 25,
      alpha_win_rate_30d: 25,
      avg_ret_7d: 2,
      avg_ret_30d: -5,
      avg_alpha_30d: -3.2,
      median_max_pain_30d: -11.2,
      median_peak_upside_30d: 3.5,
    },
    userHistory: history,
    includeVaultBiases: true,
  });

  assert.equal(vTrap.verdict_badge, "REPEAT_TRAP");
  const codes = vTrap.bias_flags.map((b) => b.code);
  assert.ok(codes.includes("SELECTIVE_MEMORY"), "Missing SELECTIVE_MEMORY bias");
  assert.ok(codes.includes("CONVICTION_GAP"), "Missing CONVICTION_GAP bias");
  assert.equal(vTrap.disclaimer, SEBI_DISCLAIMER);
  assert.equal(SEBI_FORBIDDEN_RE.test(JSON.stringify(vTrap)), false);
});

test("5. Full REST API Suite: 0-scan safety, Backfill, Commit, Overview, Receipt, Auth 401 & Cross-User Isolation", async () => {
  const h = createGraveyardHarness();
  const dates = makeTradingDates("2025-05-01", 230);
  h.seedCachedNiftyPack(dates);

  const cookieA = await h.seedUser("usr_alpha", "alpha@example.com", "alpha");
  const cookieB = await h.seedUser("usr_beta", "beta@example.com", "beta");

  const normalRoute = await h.load("app/api/scan/normal/route.ts");
  const advRoute = await h.load("app/api/scan/advanced/route.ts");
  const commitRoute = await h.load("app/api/graveyard/scans/[id]/commit/route.ts");
  const overviewRoute = await h.load("app/api/graveyard/overview/route.ts");
  const backfillRoute = await h.load("app/api/graveyard/backfill/route.ts");
  const receiptRoute = await h.load("app/api/graveyard/scans/[id]/receipt/route.ts");

  const post = (url, bodyObj, cookie) =>
    new Request(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(bodyObj),
    });
  const get = (url, cookie) =>
    new Request(url, {
      method: "GET",
      headers: cookie ? { Cookie: cookie } : {},
    });

  // Unauthenticated -> 401
  assert.equal((await advRoute.POST(post("http://localhost:3000/api/scan/advanced", { symbol: "RELIANCE" }))).status, 401);
  assert.equal((await overviewRoute.GET(get("http://localhost:3000/api/graveyard/overview"))).status, 401);

  // 0-scan empty-state Advanced Scan -> UNCHARTED, SHALLOW, zero NaN, SEBI-safe
  const emptyAdvRes = await advRoute.POST(
    post("http://localhost:3000/api/scan/advanced", { symbol: "RELIANCE" }, cookieA),
  );
  assert.equal(emptyAdvRes.status, 200);
  const emptyAdvJson = await emptyAdvRes.json();
  assert.equal(emptyAdvJson.verdict_badge, "UNCHARTED");
  assert.equal(emptyAdvJson.depth_tier, "SHALLOW");
  assert.equal(emptyAdvJson.buried_count, 0);
  assert.ok(!JSON.stringify(emptyAdvJson).includes("NaN"));
  assert.equal(SEBI_FORBIDDEN_RE.test(JSON.stringify(emptyAdvJson)), false);

  // Normal Scan endpoint
  const normRes = await normalRoute.POST(
    post("http://localhost:3000/api/scan/normal", { symbol: "TCS" }, cookieA),
  );
  assert.equal(normRes.status, 200);
  const normJson = await normRes.json();
  assert.ok(normJson.scan_id.startsWith("gsc_"));
  assert.equal(normJson.symbol, "TCS");

  // Backfill 6 historical items + 1 uncached symbol -> unlocks PATTERN_LOCK
  const bfRes = await backfillRoute.POST(
    post(
      "http://localhost:3000/api/graveyard/backfill",
      {
        items: [
          { symbol: "RELIANCE", approximate_date: dates[60], setup_tag: "Breakout" },
          { symbol: "TCS", approximate_date: dates[70], setup_tag: "Pullback" },
          { symbol: "INFY", approximate_date: dates[80], setup_tag: "Momentum" },
          { symbol: "HDFCBANK", approximate_date: dates[90], setup_tag: "Breakout" },
          { symbol: "ICICIBANK", approximate_date: dates[100], setup_tag: "Breakout" },
          { symbol: "RELIANCE", approximate_date: dates[120], setup_tag: "Pullback" },
          { symbol: "UNKNOWNXYZ", approximate_date: dates[80] },
        ],
      },
      cookieA,
    ),
  );
  assert.equal(bfRes.status, 200);
  const bfJson = await bfRes.json();
  assert.equal(bfJson.buried_added, 6);
  assert.equal(bfJson.insufficient_count, 1);
  assert.equal(bfJson.profile.depth_tier, "PATTERN_LOCK");

  // Commit Thesis on User A's scan
  const commitRes = await commitRoute.POST(
    post(
      `http://localhost:3000/api/graveyard/scans/${emptyAdvJson.scan_id}/commit`,
      {
        setup_tag: "Breakout",
        thesis_note: "Clean base structure above 50DMA",
        invalidation_rule: "PRICE_BREACH",
        invalidation_price: 1150,
      },
      cookieA,
    ),
    { params: Promise.resolve({ id: emptyAdvJson.scan_id }) },
  );
  assert.equal(commitRes.status, 200);
  const commitJson = await commitRes.json();
  assert.equal(commitJson.is_committed, true);
  assert.equal(commitJson.thesis_status, "OPEN");

  // Overview summary exposes Watchlist/Portfolio thesis pill bridge
  const sumRes = await overviewRoute.GET(
    get("http://localhost:3000/api/graveyard/overview?summary=1", cookieA),
  );
  assert.equal(sumRes.status, 200);
  const sumJson = await sumRes.json();
  assert.equal(sumJson.active_theses_by_symbol.RELIANCE.thesis_status, "OPEN");

  // User A receipt works
  const recA = await receiptRoute.GET(
    get(`http://localhost:3000/api/graveyard/scans/${emptyAdvJson.scan_id}/receipt`, cookieA),
    { params: Promise.resolve({ id: emptyAdvJson.scan_id }) },
  );
  assert.equal(recA.status, 200);
  const recAJson = await recA.json();
  assert.equal(recAJson.receipt.symbol, "RELIANCE");
  assert.equal(SEBI_FORBIDDEN_RE.test(JSON.stringify(recAJson)), false);

  // Strict Cross-User Isolation: User B CANNOT read or commit User A's scan -> 404
  const recB = await receiptRoute.GET(
    get(`http://localhost:3000/api/graveyard/scans/${emptyAdvJson.scan_id}/receipt`, cookieB),
    { params: Promise.resolve({ id: emptyAdvJson.scan_id }) },
  );
  assert.equal(recB.status, 404);

  const commitB = await commitRoute.POST(
    post(
      `http://localhost:3000/api/graveyard/scans/${emptyAdvJson.scan_id}/commit`,
      { invalidation_rule: "MANUAL" },
      cookieB,
    ),
    { params: Promise.resolve({ id: emptyAdvJson.scan_id }) },
  );
  assert.equal(commitB.status, 404);

  // Zero live IndianAPI network calls across entire test
  assert.equal(h.fetchCalls.length, 0);
});

test("6. Regression: /api/graveyard/overview surfaces CHASING_EXTENDED & BEAR REGIME_BLINDSPOT, and EARLY_ENTRY_PAIN cites exact branch stats", async () => {
  const h = createGraveyardHarness();
  const cookie = await h.seedUser("usr_bias", "bias@example.com", "biascheck");

  // Seed 4 buried EXTENDED + BEAR scans with negative 30D alpha & deep max pain (-10.5%)
  const now = new Date().toISOString();
  for (let i = 0; i < 4; i++) {
    const id = `gsc_bias_${i}`;
    h.sql
      .prepare(
        `INSERT INTO graveyard_scans
          (id, user_id, symbol, sector, cap_tier, scan_mode, scan_date, created_at,
           entry_price, dna_regime, dna_trend, dna_momentum, dna_volume, dna_cap_tier, dna_sector,
           metrics_json, is_committed, thesis_status, lifecycle_status)
         VALUES (?, 'usr_bias', 'RELIANCE', 'Energy', 'LARGE', 'NORMAL', ?, ?,
           1250, 'BEAR', 'UPTREND', 'EXTENDED', 'EXPANSION', 'LARGE', 'Energy',
           '{"data_quality":"FULL"}', 0, 'OPEN', 'BURIED')`,
      )
      .run(id, `2026-03-0${i + 1}`, now);
    h.sql
      .prepare(
        `INSERT INTO graveyard_outcomes
          (scan_id, user_id, ret_7d, alpha_7d, mfe_7d, mae_7d, graded_7d_at,
           ret_30d, alpha_30d, mfe_30d, mae_30d, graded_30d_at, split_anomaly_flag, last_checked_date)
         VALUES (?, 'usr_bias', -2.0, -1.5, 1.0, -4.0, '2026-03-15',
           -6.0, -4.2, 1.5, -10.5, '2026-04-10', 0, '2026-04-10')`,
      )
      .run(id);
  }

  const overviewRoute = await h.load("app/api/graveyard/overview/route.ts");
  const ovRes = await overviewRoute.GET(
    new Request("http://localhost:3000/api/graveyard/overview?tab=buried", {
      method: "GET",
      headers: { Cookie: cookie },
    }),
  );
  assert.equal(ovRes.status, 200);
  const ovJson = await ovRes.json();
  const codes = ovJson.bias_flags.map((b) => b.code);
  assert.ok(codes.includes("CHASING_EXTENDED"), "Overview must surface CHASING_EXTENDED");
  assert.ok(codes.includes("REGIME_BLINDSPOT"), "Overview must surface BEAR REGIME_BLINDSPOT");
  const regFlag = ovJson.bias_flags.find((b) => b.code === "REGIME_BLINDSPOT");
  assert.ok(regFlag.receipt.includes("BEAR"), "REGIME_BLINDSPOT must cite BEAR regime");

  // EARLY_ENTRY_PAIN branch accuracy: when ghostSummary.match_count === 2 (<3) but global painVals.length === 5 & avgPain === -9.0
  const { computePersonalBiasFlags } = await h.load(
    "backend/services/graveyard/verdictAndBiasEngine.ts",
  );
  const painHistory = Array.from({ length: 5 }, (_, i) => ({
    id: `p_${i}`,
    symbol: "TCS",
    sector: "IT",
    cap_tier: "LARGE",
    scan_mode: "NORMAL",
    scan_date: `2026-01-0${i + 1}`,
    created_at: `2026-01-0${i + 1}T10:00:00Z`,
    entry_price: 3500,
    dna_regime: "CHOP",
    dna_trend: "SIDEWAYS",
    dna_momentum: "NEUTRAL",
    dna_volume: "NORMAL",
    dna_cap_tier: "LARGE",
    dna_sector: "IT",
    is_committed: 0,
    setup_tag: null,
    thesis_note: null,
    thesis_status: "OPEN",
    ret_7d: -1,
    alpha_7d: -1,
    mfe_7d: 1,
    mae_7d: -4,
    ret_30d: -3,
    alpha_30d: -2,
    mfe_30d: 2,
    mae_30d: -9.0,
    graded_30d_at: "2026-02-10",
    ret_90d: null,
    alpha_90d: null,
    split_anomaly_flag: 0,
  }));
  const flags = computePersonalBiasFlags({
    currentDna: {
      dna_regime: "CHOP",
      dna_trend: "SIDEWAYS",
      dna_momentum: "NEUTRAL",
      dna_volume: "NORMAL",
      dna_cap_tier: "LARGE",
      dna_sector: "IT",
    },
    ghostSummary: {
      match_count: 2,
      live_match_count: 2,
      backfill_match_count: 0,
      win_rate_30d: 50,
      alpha_win_rate_30d: 50,
      avg_ret_7d: 0,
      avg_ret_30d: 0,
      avg_alpha_30d: 0,
      median_max_pain_30d: -2.0,
      median_peak_upside_30d: 3.0,
    },
    userHistory: painHistory,
    includeVaultBiases: false,
  });
  const earlyPain = flags.find((f) => f.code === "EARLY_ENTRY_PAIN");
  assert.ok(earlyPain, "EARLY_ENTRY_PAIN must fire on global fallback");
  assert.equal(earlyPain.sample_size, 5, "Must cite global sample size (5), not 2-match ghost summary");
  assert.ok(earlyPain.receipt.includes("-9.0%"), "Must cite global avgPain (-9.0%), not -2.0%");
});

