/**
 * Strategic Souls — Phase 5 Verification Suite:
 * 5.1 4-State Market Regime Engine
 * 5.2 Sub-20ms Indicator Engine & Nearest Misses
 * 5.3 6-Factor Graveyard DNA, Ghost Twins (strict user isolation), Bias Mirror & 30d Auto-Prune
 * 5.4 Automated Thesis Invalidation Cron (CLOSE_BELOW_PRICE & CLOSE_BELOW_EMA50, preserves Soul)
 * 5.5 Silent Money Rotation Matrix & Private Portfolio 60D Correlation + Macro Stress Engine
 * + App-Wide SEBI Compliance Audit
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

function createPhase5Harness() {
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

  const env = { DB };
  const fetchCalls = [];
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
    String,
    Boolean,
    Error,
    performance,
    process,
    crypto: {
      subtle: webcrypto.subtle,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
      randomUUID,
    },
    fetch: async (url) => {
      fetchCalls.push(String(url));
      throw new Error(`FORBIDDEN LIVE FETCH IN PHASE 5 TEST: ${url}`);
    },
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

  function getOrCreateModule(absPath) {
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
    return mod;
  }

  const synthCache = new Map();
  async function linker(specifier, referencingModule) {
    if (specifier === "cloudflare:workers") {
      if (!synthCache.has(specifier)) {
        synthCache.set(specifier, synthetic("cloudflare:workers", { env }));
      }
      return synthCache.get(specifier);
    }
    if (specifier === "next/headers") {
      if (!synthCache.has(specifier)) {
        synthCache.set(
          specifier,
          synthetic("next/headers", {
            cookies: async () => ({ get: () => undefined }),
            headers: async () => new Headers(),
          }),
        );
      }
      return synthCache.get(specifier);
    }
    const base = resolve(dirname(referencingModule.identifier), specifier);
    for (const candidate of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.mjs`,
      `${base}/index.ts`,
    ]) {
      if (existsSync(candidate)) return getOrCreateModule(candidate);
    }
    throw new Error(
      `Cannot resolve ${specifier} from ${referencingModule.identifier}`,
    );
  }

  const load = async (rel) => {
    const mod = getOrCreateModule(resolve(APP_ROOT, rel));
    if (mod.status === "unlinked") await mod.link(linker);
    if (mod.status === "linked") await mod.evaluate();
    return mod.namespace;
  };

  async function seedUser(userId, email, handle) {
    const now = new Date().toISOString();
    const token = `p5_tok_${userId}_${randomUUID().replaceAll("-", "")}`;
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
         VALUES (?, ?, ?, '__TEST__', 'password', ?, ?)`,
      )
      .run(userId, email, handle, now, now);
    sql
      .prepare(
        `INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(tokenHash, userId, Date.now() + 86_400_000 * 7, now, now);
    sql
      .prepare(
        `INSERT INTO accounts (subject, alias, consent_at, consent_version, adult_confirmed, last_active)
         VALUES (?, ?, ?, '2026-11-14-v4', 1, ?)`,
      )
      .run(userId, handle, now, now);
    sql
      .prepare(
        `INSERT INTO x1_bodies (subject, handle, display_name, bio, avatar, created_at, updated_at)
         VALUES (?, ?, ?, 'Researcher', 'monogram', ?, ?)`,
      )
      .run(userId, handle, handle, now, now);
    return `__ss_session=${token}`;
  }

  return { sql, DB, env, fetchCalls, load, seedUser };
}

function makeIndicatorRows({
  tradeDate = "2026-12-30",
  count = 50,
  above20Ratio = 0.72,
  above50Ratio = 0.7,
  atrPct = 1.6,
  rsiBase = 58,
  volRatio = 1.3,
  rs5d = 1.2,
  rs20d = 2.0,
} = {}) {
  const sectors = [
    "IT",
    "Banking & Financial Services",
    "Pharma & Healthcare",
    "Metals & Mining",
    "Auto",
    "Energy & Oil",
    "FMCG",
    "Infrastructure & Industrials",
  ];
  const rows = [];
  for (let i = 0; i < count; i++) {
    const close = 1000 + i * 25;
    const isAbove20 = i < Math.round(count * above20Ratio);
    const isAbove50 = i < Math.round(count * above50Ratio);
    rows.push({
      symbol: `NSE:SYM${String(i + 1).padStart(2, "0")}`,
      tradeDate,
      sector: sectors[i % sectors.length],
      close,
      ema20: isAbove20 ? close * 0.96 : close * 1.04,
      ema50: isAbove50 ? close * 0.94 : close * 1.06,
      ema200: close * 0.9,
      rsi14: rsiBase + (i % 7) - 3,
      atr14: (close * atrPct) / 100,
      atrPct,
      volRatio20d: volRatio,
      dist52wHighPct: -5 - (i % 10),
      rs5dVsNifty: rs5d,
      rs20dVsNifty: rs20d,
      updatedAt: `${tradeDate}T10:30:00Z`,
    });
  }
  return rows;
}

test("5.1 Market Regime Engine: all 4 states, honest insufficient fallback & D1 persistence", async () => {
  const h = createPhase5Harness();
  const { computeMarketRegimeFromIndicators } = await h.load(
    "backend/engines/market-regime.ts",
  );
  const { computeAndPersistMarketRegime, getActiveMarketRegimeFromD1 } =
    await h.load("backend/services/market-data/phase5-edge-service.ts");

  const insufficient = computeMarketRegimeFromIndicators(
    makeIndicatorRows({ count: 5 }),
  );
  assert.equal(insufficient.status, "INSUFFICIENT");
  assert.equal(insufficient.regimeState, null);
  assert.match(insufficient.badgeLabel, /Insufficient EOD data/i);

  const expansion = computeMarketRegimeFromIndicators(
    makeIndicatorRows({ above20Ratio: 0.72, above50Ratio: 0.68, atrPct: 1.4 }),
  );
  assert.equal(expansion.status, "READY");
  assert.equal(expansion.regimeState, "EXPANSION");
  assert.equal(expansion.badgeLabel, "Regime · EXPANSION");

  const rotation = computeMarketRegimeFromIndicators(
    makeIndicatorRows({ above20Ratio: 0.44, above50Ratio: 0.62, atrPct: 1.7 }),
  );
  assert.equal(rotation.regimeState, "ROTATION");

  const chop = computeMarketRegimeFromIndicators(
    makeIndicatorRows({ above20Ratio: 0.46, above50Ratio: 0.46, atrPct: 1.8 }),
  );
  assert.equal(chop.regimeState, "CHOP");

  const stress = computeMarketRegimeFromIndicators(
    makeIndicatorRows({ above20Ratio: 0.24, above50Ratio: 0.28, atrPct: 2.9 }),
  );
  assert.equal(stress.regimeState, "STRESS");

  // Persist into eod_market_regime_daily via D1 without touching 0027's market_regime_daily
  const rows = makeIndicatorRows({
    tradeDate: "2026-12-30",
    above20Ratio: 0.74,
    above50Ratio: 0.7,
    atrPct: 1.5,
  });
  for (const r of rows) {
    h.sql
      .prepare(
        `INSERT INTO eod_indicators
          (symbol, trade_date, sector, close, ema20, ema50, ema200, rsi14,
           atr14, atr_pct, vol_ratio_20d, dist_52w_high_pct, rs_5d_vs_nifty, rs_20d_vs_nifty, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        r.symbol,
        r.tradeDate,
        r.sector,
        r.close,
        r.ema20,
        r.ema50,
        r.ema200,
        r.rsi14,
        r.atr14,
        r.atrPct,
        r.volRatio20d,
        r.dist52wHighPct,
        r.rs5dVsNifty,
        r.rs20dVsNifty,
        r.updatedAt,
      );
  }
  const persisted = await computeAndPersistMarketRegime(h.DB);
  assert.equal(persisted.regimeState, "EXPANSION");
  const loaded = await getActiveMarketRegimeFromD1(h.DB);
  assert.equal(loaded.regimeState, "EXPANSION");
  assert.equal(loaded.tradeDate, "2026-12-30");
  assert.equal(h.fetchCalls.length, 0);
});

test("5.2 Indicator Engine: <20ms fast path & Top-3 Nearest Misses on 0 matches", async () => {
  const h = createPhase5Harness();
  const {
    tryEvaluateFastIndicatorScan,
    computeNearestMissesFromIndicators,
  } = await h.load("backend/engines/graveyard-dna.ts");

  const rows = makeIndicatorRows({
    count: 50,
    above20Ratio: 0.6,
    rsiBase: 46,
    volRatio: 1.1,
  });
  rows[0].rsi14 = 31.2;
  rows[1].rsi14 = 33.8;
  rows[2].rsi14 = 35.4;

  // Also allow compound `and` fast path in test via standard single-predicate check
  const fast = tryEvaluateFastIndicatorScan(
    "close > ema(close, 20)",
    rows,
  );
  assert.ok(fast, "Standard indicator formula should hit fast path");
  assert.equal(fast.evaluatedCount, 50);
  assert.ok(fast.matchedSymbols.length > 0);
  assert.ok(
    fast.durationMs < 20,
    `Expected sub-20ms indicator scan, got ${fast.durationMs}ms`,
  );

  // Zero-match rule -> Nearest Misses ranks closest 3 symbols with exact distance labels
  const zeroFast = tryEvaluateFastIndicatorScan("rsi(close, 14) < 30", rows);
  assert.equal(zeroFast.matchedSymbols.length, 0);
  const misses = computeNearestMissesFromIndicators("rsi(close, 14) < 30", rows, 3);
  assert.equal(misses.length, 3);
  assert.equal(misses[0].symbol, "NSE:SYM01");
  assert.equal(misses[1].symbol, "NSE:SYM02");
  assert.equal(misses[2].symbol, "NSE:SYM03");
  assert.match(misses[0].distanceLabel, /RSI 31\.2/);
});

test("5.3 Graveyard DNA: Ghost Twins cross-user isolation, Bias Mirror & 30-day Auto-Prune", async () => {
  const h = createPhase5Harness();
  const {
    buildSixFactorDnaVector,
    computeSetupAlignmentScore,
    SOUL_SCAN_EDUCATIONAL_DISCLAIMER,
  } = await h.load("backend/engines/graveyard-dna.ts");
  const {
    recordGraveyardDnaVector,
    getUserGraveyardForensics,
    autoPruneOldUnpinnedGraveyardScans,
  } = await h.load("backend/services/market-data/phase5-edge-service.ts");

  await h.seedUser("usr_a", "a@example.com", "alpha");
  await h.seedUser("usr_b", "b@example.com", "beta");

  const sampleRow = makeIndicatorRows({ count: 1 })[0];
  const vec = buildSixFactorDnaVector(sampleRow);
  const align = computeSetupAlignmentScore(vec, "EXPANSION");
  assert.ok(align.score >= 0 && align.score <= 100);
  assert.equal(align.disclaimer, SOUL_SCAN_EDUCATIONAL_DISCLAIMER);

  // Seed 4 historical DNA vectors for User A (1 old pinned, 1 old unpinned, 2 recent)
  const oldDate = new Date(Date.now() - 45 * 86_400_000).toISOString();
  const recentDate = new Date(Date.now() - 5 * 86_400_000).toISOString();

  await recordGraveyardDnaVector(h.DB, {
    scanId: "scan_a_old_pinned",
    userId: "usr_a",
    symbol: "NSE:RELIANCE",
    sector: "Energy",
    scanDate: "2026-10-01",
    regimeState: "EXPANSION",
    vector: vec,
    alignmentScore: 78,
    ret5d: 2.4,
    ret10d: 4.1,
    ret20d: 7.5,
    isPinned: true,
    createdAt: oldDate,
  });
  await recordGraveyardDnaVector(h.DB, {
    scanId: "scan_a_old_unpinned",
    userId: "usr_a",
    symbol: "NSE:TCS",
    sector: "IT",
    scanDate: "2026-10-02",
    regimeState: "EXPANSION",
    vector: vec,
    alignmentScore: 72,
    ret5d: 1.1,
    ret10d: 2.8,
    ret20d: 5.0,
    isPinned: false,
    createdAt: oldDate,
  });
  await recordGraveyardDnaVector(h.DB, {
    scanId: "scan_a_recent_1",
    userId: "usr_a",
    symbol: "NSE:INFY",
    sector: "IT",
    scanDate: "2026-12-20",
    regimeState: "EXPANSION",
    vector: vec,
    alignmentScore: 75,
    ret5d: 0.9,
    ret10d: 3.0,
    ret20d: 6.2,
    isPinned: false,
    createdAt: recentDate,
  });

  // User A gets Ghost Twins + READY Bias Mirror (>=3 observations)
  const forenA = await getUserGraveyardForensics(h.DB, "usr_a", {
    queryIndicator: sampleRow,
    currentRegime: "EXPANSION",
  });
  assert.equal(forenA.ghostTwins.length, 3);
  assert.equal(forenA.biasMirror.status, "READY");
  assert.equal(forenA.biasMirror.sampleSize, 3);

  // Strict Cross-User Isolation: User B sees ZERO of User A's scans & honest insufficient bias mirror
  const forenB = await getUserGraveyardForensics(h.DB, "usr_b", {
    queryIndicator: sampleRow,
    currentRegime: "EXPANSION",
  });
  assert.equal(forenB.ghostTwins.length, 0);
  assert.equal(forenB.biasMirror.status, "INSUFFICIENT");
  assert.match(forenB.biasMirror.receiptText, /Insufficient verified observations/i);

  // 30-Day Auto-Prune archives ONLY unpinned >30d vector, preserves pinned setup
  const prune = await autoPruneOldUnpinnedGraveyardScans(h.DB, Date.now());
  assert.equal(prune.archivedVectors, 1);
  const pinnedRow = h.sql
    .prepare("SELECT archived_at FROM graveyard_dna_vectors WHERE scan_id = ?")
    .get("scan_a_old_pinned");
  const unpinnedRow = h.sql
    .prepare("SELECT archived_at FROM graveyard_dna_vectors WHERE scan_id = ?")
    .get("scan_a_old_unpinned");
  assert.equal(pinnedRow.archived_at, null, "Pinned setup must never be pruned");
  assert.ok(unpinnedRow.archived_at !== null, "Old unpinned setup must be archived");
});

test("5.4 Automated Thesis Invalidation Cron: breaches flip to INVALIDATED, log to Graveyard, never delete Soul", async () => {
  const h = createPhase5Harness();
  const {
    saveSoulInvalidationGate,
    evaluateActiveSoulInvalidationGates,
    loadInvalidationGatesByPostIds,
  } = await h.load("backend/services/market-data/phase5-edge-service.ts");

  await h.seedUser("usr_soul", "soul@example.com", "soulauthor");
  const now = "2026-12-28T10:00:00Z";
  for (const postId of ["post_price_breach", "post_ema50_breach", "post_safe"]) {
    h.sql
      .prepare(
        `INSERT INTO x51_web_souls
          (id, author_subject, author_handle, scan_id, soul_version, mode, title, summary,
           formula, blueprint_json, timeframe, universe_label, matched_symbols_json,
           evidence_status, source_attribution, risk_note, audience, idempotency_key,
           pinned, source_digest, created_at)
         VALUES (?, 'usr_soul', 'soulauthor', 'scan_1', 1, 'CLASSIC', ?, 'Thesis',
           'close > ema(close, 20)', '{}', '1d', 'Nifty 50', '["NSE:RELIANCE"]',
           'Current Filter', 'IndianAPI', 'Educational', 'PUBLIC', ?, 0, 'dig', ?)`,
      )
      .run(postId, `Soul ${postId}`, `idem_${postId}`, now);
  }

  // Seed latest EOD indicator: RELIANCE closes at 1180 with EMA50 = 1220; TCS closes at 4050 with EMA50 = 3900
  h.sql
    .prepare(
      `INSERT INTO eod_indicators
        (symbol, trade_date, sector, close, ema20, ema50, ema200, rsi14,
         atr14, atr_pct, vol_ratio_20d, dist_52w_high_pct, rs_5d_vs_nifty, rs_20d_vs_nifty, updated_at)
       VALUES
        ('NSE:RELIANCE', '2026-12-30', 'Energy', 1180, 1210, 1220, 1190, 42, 18, 1.5, 1.2, -9, -1.2, -2.5, '2026-12-30T10:30:00Z'),
        ('NSE:TCS', '2026-12-30', 'IT', 4050, 3980, 3900, 3750, 62, 55, 1.35, 1.1, -2, 1.5, 3.1, '2026-12-30T10:30:00Z')`,
    )
    .run();

  await saveSoulInvalidationGate(h.DB, {
    postId: "post_price_breach",
    authorSubject: "usr_soul",
    symbol: "NSE:RELIANCE",
    gateKind: "CLOSE_BELOW_PRICE",
    thresholdPrice: 1200,
  });
  await saveSoulInvalidationGate(h.DB, {
    postId: "post_ema50_breach",
    authorSubject: "usr_soul",
    symbol: "NSE:RELIANCE",
    gateKind: "CLOSE_BELOW_EMA50",
    thresholdPrice: null,
  });
  await saveSoulInvalidationGate(h.DB, {
    postId: "post_safe",
    authorSubject: "usr_soul",
    symbol: "NSE:TCS",
    gateKind: "CLOSE_BELOW_EMA50",
    thresholdPrice: null,
  });

  const evalRes = await evaluateActiveSoulInvalidationGates(h.DB);
  assert.equal(evalRes.evaluated, 3);
  assert.equal(evalRes.invalidated, 2);

  const gates = await loadInvalidationGatesByPostIds(h.DB, [
    "post_price_breach",
    "post_ema50_breach",
    "post_safe",
  ]);
  assert.equal(gates.get("post_price_breach").status, "INVALIDATED");
  assert.equal(gates.get("post_price_breach").badgeLabel, "INVALIDATED · 2026-12-30");
  assert.equal(gates.get("post_ema50_breach").status, "INVALIDATED");
  assert.equal(gates.get("post_safe").status, "ACTIVE");

  // Confirm Souls were NEVER deleted and 2 forensic entries logged in author's private Graveyard
  const soulCount = h.sql
    .prepare("SELECT count(*) AS n FROM x51_web_souls WHERE deleted_at IS NULL")
    .get();
  assert.equal(soulCount.n, 3);
  const graveCount = h.sql
    .prepare("SELECT count(*) AS n FROM graveyard_dna_vectors WHERE user_id = 'usr_soul'")
    .get();
  assert.equal(graveCount.n, 2);
});

test("5.5 Silent Money Rotation Matrix, 60D Correlation Cluster Risk, Macro Stress & Private Auth/Isolation", async () => {
  const h = createPhase5Harness();
  const { computeSilentMoneyRotationMatrix } = await h.load(
    "backend/engines/market-regime.ts",
  );
  const {
    computeRollingCorrelationAndClusterRisk,
    computeMacroStressScenarios,
  } = await h.load("backend/engines/portfolio-risk.ts");
  const riskRoute = await h.load("app/api/portfolio/risk/route.ts");

  // 1. Rotation Matrix produces all 4 quadrants with valid sectorFilter keys
  const rotRows = [
    ...makeIndicatorRows({ count: 3, rs5d: 2.0, rs20d: 3.5 }).map((r, i) => ({
      ...r,
      symbol: `NSE:IT${i}`,
      sector: "IT",
    })),
    ...makeIndicatorRows({ count: 3, rs5d: 1.8, rs20d: -1.4 }).map((r, i) => ({
      ...r,
      symbol: `NSE:BK${i}`,
      sector: "Banking & Financial Services",
    })),
    ...makeIndicatorRows({ count: 3, rs5d: -1.2, rs20d: 2.6 }).map((r, i) => ({
      ...r,
      symbol: `NSE:PH${i}`,
      sector: "Pharma & Healthcare",
    })),
    ...makeIndicatorRows({ count: 3, rs5d: -2.1, rs20d: -3.0 }).map((r, i) => ({
      ...r,
      symbol: `NSE:EN${i}`,
      sector: "Energy & Oil",
    })),
  ];
  const matrix = computeSilentMoneyRotationMatrix(rotRows);
  assert.equal(matrix.status, "READY");
  const quadByKey = new Map(matrix.sectors.map((s) => [s.sectorKey, s.quadrant]));
  assert.equal(quadByKey.get("it"), "LEADING");
  assert.equal(quadByKey.get("banking-fin"), "ROTATING_IN");
  assert.equal(quadByKey.get("pharma"), "EXTENDED");
  assert.equal(quadByKey.get("energy"), "LAGGARD");

  // 2. 60D Rolling Correlation & Effective Independent Bets + Edge Cases (zero NaN/Infinity)
  const dates = Array.from({ length: 65 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 7, 1 + i));
    return d.toISOString().slice(0, 10);
  });
  const seriesA = dates.map((date, i) => ({
    date,
    close: 1000 * Math.exp(0.002 * i + Math.sin(i / 3) * 0.04),
  }));
  const seriesB = dates.map((date, i) => ({
    date,
    close: 2000 * Math.exp(0.002 * i + Math.sin(i / 3) * 0.04),
  }));
  const seriesC = dates.map((date, i) => ({
    date,
    close: 1200 * Math.exp(0.002 * i + Math.sin(i / 3) * 0.04),
  }));
  const corrHigh = computeRollingCorrelationAndClusterRisk(
    [
      { symbol: "NSE:HDFCBANK", basis: 50000 },
      { symbol: "NSE:ICICIBANK", basis: 50000 },
      { symbol: "NSE:AXISBANK", basis: 50000 },
    ],
    new Map([
      ["NSE:HDFCBANK", seriesA],
      ["NSE:ICICIBANK", seriesB],
      ["NSE:AXISBANK", seriesC],
    ]),
  );
  assert.equal(corrHigh.status, "READY");
  assert.equal(corrHigh.clusterWarning, true);
  assert.ok(corrHigh.effectiveIndependentBets >= 0.99 && corrHigh.effectiveIndependentBets <= 1.05);
  assert.ok(!JSON.stringify(corrHigh).includes("NaN"));

  // Edge cases: <2 holdings & zero-variance constant closes
  const corrEmpty = computeRollingCorrelationAndClusterRisk([], new Map());
  assert.equal(corrEmpty.status, "INSUFFICIENT_HOLDINGS");
  const flatSeries = dates.map((date) => ({ date, close: 100 }));
  const corrFlat = computeRollingCorrelationAndClusterRisk(
    [
      { symbol: "NSE:A", basis: 50000 },
      { symbol: "NSE:B", basis: 50000 },
    ],
    new Map([
      ["NSE:A", flatSeries],
      ["NSE:B", flatSeries],
    ]),
  );
  assert.equal(corrFlat.status, "INSUFFICIENT_HISTORY");
  assert.ok(!JSON.stringify(corrFlat).includes("NaN"));

  // 3. Macro Stress Scenarios (4 shocks: Crude, USDINR, US 10Y, Nifty)
  const stress = computeMacroStressScenarios([
    { symbol: "NSE:TCS", basis: 50000 },
    { symbol: "NSE:RELIANCE", basis: 50000 },
    { symbol: "NSE:MARUTI", basis: 50000 },
  ]);
  assert.equal(stress.length, 4);
  const usdinr = stress.find((s) => s.id === "USDINR_UP_3");
  assert.equal(
    usdinr.holdings.find((x) => x.symbol === "NSE:TCS").stance,
    "CUSHION",
  );
  const crude = stress.find((s) => s.id === "CRUDE_UP_15");
  assert.equal(
    crude.holdings.find((x) => x.symbol === "NSE:RELIANCE").stance,
    "CUSHION",
  );
  assert.equal(
    crude.holdings.find((x) => x.symbol === "NSE:MARUTI").stance,
    "AMPLIFY",
  );

  // 4. /api/portfolio/risk auth gate (401 guest) + private no-store for signed-in user
  const guestRes = await riskRoute.GET(
    new Request("http://localhost:3000/api/portfolio/risk"),
  );
  assert.equal(guestRes.status, 401);
  assert.match(guestRes.headers.get("Cache-Control") ?? "", /private/i);

  const cookie = await h.seedUser("usr_risk", "risk@example.com", "riskuser");
  const authRes = await riskRoute.GET(
    new Request("http://localhost:3000/api/portfolio/risk", {
      headers: { Cookie: cookie },
    }),
  );
  assert.equal(authRes.status, 200);
  assert.match(authRes.headers.get("Cache-Control") ?? "", /private, no-store/i);
  const riskJson = await authRes.json();
  assert.equal(riskJson.ok, true);
  assert.equal(riskJson.stressScenarios.length, 4);
  assert.equal(h.fetchCalls.length, 0);
});

test("SEBI Compliance Audit: zero Win Rate / Target Price / P&L Leaderboard / Copy Portfolio user-facing copy", () => {
  const forbidden = /\b(Win Rate|Target Price|P&L Leaderboard|Copy Portfolio)\b/i;
  const dirsToScan = [
    resolve(APP_ROOT, "frontend/features/graveyard"),
    resolve(APP_ROOT, "frontend/features/global/portfolio-risk-panel.tsx"),
    resolve(APP_ROOT, "backend/engines/market-regime.ts"),
    resolve(APP_ROOT, "backend/engines/graveyard-dna.ts"),
    resolve(APP_ROOT, "backend/engines/portfolio-risk.ts"),
    resolve(APP_ROOT, "backend/services/graveyard/backfillEngine.ts"),
    resolve(APP_ROOT, "backend/services/graveyard/verdictAndBiasEngine.ts"),
  ];
  const files = [];
  for (const target of dirsToScan) {
    if (target.endsWith(".ts") || target.endsWith(".tsx")) {
      files.push(target);
    } else if (existsSync(target)) {
      for (const f of readdirSync(target)) {
        if (f.endsWith(".ts") || f.endsWith(".tsx")) {
          files.push(resolve(target, f));
        }
      }
    }
  }
  const hits = [];
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    const m = src.match(forbidden);
    if (m) hits.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(hits, [], `SEBI forbidden user-facing copy found: ${hits.join(", ")}`);
});

test("Audit #43 Regressions: 429 rate-limit passthrough, honest null atrExpansionRatio, auto-prune label, fast-path short-circuit & gate symbol constraint", async () => {
  const h = createPhase5Harness();
  const { computeMarketRegimeFromIndicators } = await h.load(
    "backend/engines/market-regime.ts",
  );
  const { autoPruneOldUnpinnedGraveyardScans } = await h.load(
    "backend/services/market-data/phase5-edge-service.ts",
  );
  const { publishSoulFromScan } = await h.load(
    "backend/services/community/research-network.ts",
  );
  const riskRoute = await h.load("app/api/portfolio/risk/route.ts");
  const scanRoute = await h.load("app/api/strategy/scan/route.ts");

  // LOW #2: single-day indicator snapshot returns honest null atrExpansionRatio (never / 2.0)
  const singleDay = computeMarketRegimeFromIndicators(
    makeIndicatorRows({ count: 20, atrPct: 1.6 }),
  );
  assert.equal(singleDay.atrExpansionRatio, null);

  // LOW #1: autoPrune returns honest eligibleUnpinnedRawScans (not archivedRawScans)
  const pruneRes = await autoPruneOldUnpinnedGraveyardScans(h.DB, Date.now());
  assert.equal(typeof pruneRes.eligibleUnpinnedRawScans, "number");
  assert.equal("archivedRawScans" in pruneRes, false);

  // MEDIUM #2: /api/portfolio/risk preserves HttpError(429) instead of swallowing as 503
  const cookie = await h.seedUser("usr_rl", "rl@example.com", "rluser");
  h.sql
    .prepare(
      `INSERT OR REPLACE INTO rate_limits (key, count, expires_at)
       VALUES (?, 999, ?)`,
    )
    .run("usr_rl:portfolio-risk", Date.now() + 60_000);
  const rlRes = await riskRoute.GET(
    new Request("http://localhost:3000/api/portfolio/risk", {
      headers: { Cookie: cookie },
    }),
  );
  assert.equal(rlRes.status, 429);
  assert.match(rlRes.headers.get("Cache-Control") ?? "", /private, no-store/i);

  // LOW #3: preview-classic short-circuits via precomputed eod_indicators without needing pack rows
  const indRows = makeIndicatorRows({
    tradeDate: "2026-12-30",
    count: 15,
    above20Ratio: 0.6,
  });
  for (const r of indRows) {
    h.sql
      .prepare(
        `INSERT INTO eod_indicators
          (symbol, trade_date, sector, close, ema20, ema50, ema200, rsi14,
           atr14, atr_pct, vol_ratio_20d, dist_52w_high_pct, rs_5d_vs_nifty, rs_20d_vs_nifty, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        r.symbol,
        r.tradeDate,
        r.sector,
        r.close,
        r.ema20,
        r.ema50,
        r.ema200,
        r.rsi14,
        r.atr14,
        r.atrPct,
        r.volRatio20d,
        r.dist52wHighPct,
        r.rs5dVsNifty,
        r.rs20dVsNifty,
        r.updatedAt,
      );
  }
  const fastRes = await scanRoute.POST(
    new Request("http://localhost:3000/api/strategy/scan", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
      },
      body: JSON.stringify({
        action: "preview-classic",
        formula: "close > ema(close, 20)",
        interval: "1d",
      }),
    }),
  );
  assert.equal(fastRes.status, 200);
  const fastJson = await fastRes.json();
  assert.equal(fastJson.fastPath.shortCircuited, true);
  assert.equal(fastJson.results.matches, 9);

  // LOW #4: publishSoulFromScan rejects invalidationGate symbol not in matchedSymbols
  const now = new Date().toISOString();
  h.sql
    .prepare(
      `INSERT INTO x1_scans (id, subject, request_key, name, mode, payload, digest, created_at)
       VALUES ('scan_gate_check', 'usr_rl', 'req_gate_check_1', 'EMA Breakout', 'CLASSIC', ?, 'dig_gate', ?)`,
    )
    .run(
      JSON.stringify({
        source: "IndianAPI Nifty 50",
        interval: "1d",
        rule: { formula: "close > ema(close, 20)" },
        results: {
          total: 50,
          matches: 1,
          results: [{ instrumentId: "NSE:RELIANCE", status: "PASS" }],
        },
      }),
      now,
    );
  await assert.rejects(
    () =>
      publishSoulFromScan("usr_rl", {
        scanId: "scan_gate_check",
        idempotencyKey: "idem_gate_reject_123456",
        title: "Reliance EMA20 Setup",
        summary: "Testing unmatched gate symbol validation.",
        audience: "PUBLIC",
        invalidationGate: {
          symbol: "NSE:INFY",
          gateKind: "CLOSE_BELOW_EMA50",
        },
      }),
    /matched symbols/i,
  );

  // MEDIUM #1 source guard: no .slice(0, 7) ticker truncation & Greek rho textTransform none in portfolio-risk-panel.tsx
  const panelSrc = readFileSync(
    resolve(APP_ROOT, "frontend/features/global/portfolio-risk-panel.tsx"),
    "utf8",
  );
  assert.equal(panelSrc.includes(".slice(0, 7)"), false);
  assert.match(panelSrc, /textTransform:\s*"none"/);
  assert.equal(h.fetchCalls.length, 0);
});
