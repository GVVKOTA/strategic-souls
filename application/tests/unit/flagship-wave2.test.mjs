/**
 * Flagship Upgrade Wave 2 — Unit & D1 Integration Contracts
 * Covers:
 * - Carry-over #68: Non-US global hubs do not skip US-only holidays
 * - Section 4.1: Strictly ranked Top-8 layout (desktop table + mobile cards + overflow bar + Draw Top-8 cap)
 * - Section 4.2: Deterministic 40/30/30 Signal Strength Score + fixed signalScore sort + Why It Ranked
 * - Section 4.3: 4 Pro Strategy Presets (clean visual block parsing), Negate subtitle, Closest 3 Near-Misses,
 *   Loosen 15%, disabled Publish/Export on 0-match, AI Builder naming, Double Bottom dedup, unified quota, Daily (1D) pill
 * - Section 5: DELETE /api/scans/[id] & DELETE /api/scans/bulk (owner scoping, cross-user 404 isolation,
 *   0016 trigger & ON DELETE CASCADE cleanup, quota reservation & published soul preservation)
 */
import assert from "node:assert/strict";
import { randomUUID, webcrypto } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { d1MigrationsDir } from "../helpers/paths.mjs";
import * as exchangesMod from "../../backend/services/market-data/exchanges.ts";
import * as signalScoreMod from "../../backend/engines/signal-score.ts";

const appDir = resolve(d1MigrationsDir, "..", "..", "application");

function createScanDeletionHarness() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON;");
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
    async first(col) {
      const row = sql.prepare(this.query).get(...this.args);
      if (!row) return null;
      return col ? (row[col] ?? null) : row;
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
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const out = statements.map((s) => s.execute());
        sql.exec("COMMIT");
        return out;
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
    },
  };
  let activeUser = null;
  const context = vm.createContext({
    console,
    Response,
    Request,
    Headers,
    TextEncoder,
    TextDecoder,
    AbortController,
    setTimeout,
    clearTimeout,
    crypto: {
      subtle: webcrypto.subtle,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
      randomUUID,
    },
    URL,
    URLSearchParams,
    Date,
    Intl,
    Math,
    Buffer,
    structuredClone,
    Uint8Array,
    process: { env: {} },
  });
  const modules = new Map();
  const resolveFile = (from, spec) => {
    const base = resolve(dirname(from), spec);
    for (const candidate of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.mjs`,
      `${base}/index.ts`,
    ]) {
      if (existsSync(candidate)) return candidate;
    }
    throw new Error(`Cannot resolve ${spec} from ${from}`);
  };
  function synthetic(key, exportsObj) {
    if (!modules.has(key)) {
      modules.set(
        key,
        (async () => {
          const m = new vm.SyntheticModule(
            Object.keys(exportsObj),
            function () {
              for (const [k, v] of Object.entries(exportsObj))
                this.setExport(k, v);
            },
            { context, identifier: key },
          );
          await m.link(() => {
            throw new Error("unreachable");
          });
          await m.evaluate();
          return m;
        })(),
      );
    }
    return modules.get(key);
  }
  function compile(file) {
    if (modules.has(file)) return modules.get(file);
    const promise = (async () => {
      const source = readFileSync(file, "utf8");
      const transpiled = ts.transpileModule(source, {
        fileName: file,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.Preserve,
        },
      }).outputText;
      const mod = new vm.SourceTextModule(transpiled, {
        identifier: file,
        context,
        initializeImportMeta(meta) {
          meta.url = `file://${file}`;
        },
      });
      await mod.link(async (spec) => {
        if (spec === "cloudflare:workers")
          return synthetic("virtual:cloudflare:workers", { env: { DB } });
        if (spec === "next/headers") {
          return synthetic("virtual:next/headers", {
            cookies: async () => ({ get: () => undefined }),
            headers: async () => new Headers(),
          });
        }
        if (spec.endsWith("/auth/session")) {
          return synthetic("virtual:mock-session", {
            getAuthenticatedUser: async () => activeUser,
          });
        }
        return compile(resolveFile(file, spec));
      });
      await mod.evaluate();
      return mod;
    })();
    modules.set(file, promise);
    return promise;
  }
  return {
    sql,
    setUser(user) {
      activeUser = user;
    },
    async load(relPath) {
      const mod = await compile(resolve(appDir, relPath));
      return mod.namespace;
    },
  };
}

test("Wave 2 Carry-over #68: Non-US hubs do not skip US-only holidays like Thanksgiving", () => {
  // Wed 2026-11-25 18:00 GMT (after London close) — next day Thu 2026-11-26 is US Thanksgiving (NOT a UK holiday)
  const lonAfterClose = exchangesMod.globalHubSession(
    "XLON",
    "2026-11-25T18:00:00Z",
  );
  assert.equal(lonAfterClose.state, "CLOSED");
  assert.equal(
    lonAfterClose.countdown,
    "Opens in 14h 0m",
    "London should open next morning (14h), not skip US Thanksgiving",
  );
});

test("Wave 2 Section 4.2: 40/30/30 Signal Strength Score, volume renormalization & strict signalScore sort", async () => {
  const h = createScanDeletionHarness();
  const scanHelpersMod = await h.load(
    "frontend/features/strategy/scan-helpers.ts",
  );
  const deepOversold = signalScoreMod.computeSignalAnalysis(
    {
      close: 95,
      changePct: -1.8,
      rsi14: 18.5,
      volRatio: 2.3,
      ema20: 94,
      ema50: 90,
      distEma20Pct: 1.1,
      low20: 88,
      high20: 108,
      rangePosPct: 35,
    },
    "rsi(close, 14) < 30 and volume > sma(volume, 20) * 1.2",
  );
  const shallowOversold = signalScoreMod.computeSignalAnalysis(
    {
      close: 95,
      changePct: -0.2,
      rsi14: 29.4,
      volRatio: 1.25,
      ema20: 94,
      ema50: 90,
      distEma20Pct: 1.1,
      low20: 88,
      high20: 108,
      rangePosPct: 35,
    },
    "rsi(close, 14) < 30 and volume > sma(volume, 20) * 1.2",
  );

  assert.ok(deepOversold.breakdown.triggerStrength <= 40);
  assert.ok(deepOversold.breakdown.volumeConfirmation <= 30);
  assert.ok(deepOversold.breakdown.rangeTrendAlignment <= 30);
  assert.equal(
    deepOversold.breakdown.triggerStrength +
      deepOversold.breakdown.volumeConfirmation +
      deepOversold.breakdown.rangeTrendAlignment,
    deepOversold.score,
  );
  assert.ok(
    deepOversold.score > shallowOversold.score,
    `Deeper oversold + stronger volume (${deepOversold.score}) must outscore shallow (${shallowOversold.score})`,
  );
  assert.match(deepOversold.whyRankedLine, /RSI 18\.5/);
  assert.match(deepOversold.whyRankedLine, /2\.3x Vol/);

  // Volume absent re-normalizes cleanly from 70 pts to 0–100 with zero NaN, and whyRankedLine never duplicates EMA20
  const noVol = signalScoreMod.computeSignalAnalysis(
    {
      close: 105,
      changePct: 2.0,
      ema20: 100,
      ema50: 95,
      distEma20Pct: 5.0,
      high20: 120,
      low20: 95,
    },
    "close > ema(close, 20)",
  );
  assert.equal(noVol.breakdown.volumeConfirmation, null);
  assert.equal(noVol.breakdown.volumeRenormalized, true);
  assert.ok(
    Number.isFinite(noVol.score) && noVol.score >= 0 && noVol.score <= 100,
  );
  assert.equal(noVol.whyRankedLine, "EMA20 +5.0% · +2.0% 1D");

  // Reported volRatio === 0 must score 0 volumeConfirmation (NOT re-normalized as missing)
  const zeroVol = signalScoreMod.computeSignalAnalysis(
    {
      close: 105,
      changePct: 2.0,
      volRatio: 0,
      ema20: 100,
      ema50: 95,
      high20: 120,
      low20: 95,
    },
    "close > ema(close, 20)",
  );
  assert.equal(zeroVol.breakdown.volumeConfirmation, 0);
  assert.equal(zeroVol.breakdown.volumeRenormalized, false);
  assert.ok(zeroVol.score < noVol.score);

  // Strict Signal Strength Score sort must NOT sort by volume over signalScore
  const rows = [
    {
      instrumentId: "NSE:LOWSCORE",
      status: "PASS",
      signalScore: 52,
      metrics: { close: 100, volRatio: 5.0, changePct: 4.0, rsi14: 60 },
    },
    {
      instrumentId: "NSE:HIGHSCORE",
      status: "PASS",
      signalScore: 91,
      metrics: { close: 200, volRatio: 1.1, changePct: 1.0, rsi14: 24 },
    },
    {
      instrumentId: "NSE:MIDSCORE",
      status: "PASS",
      signalScore: 74,
      metrics: { close: 150, volRatio: 2.0, changePct: 2.0, rsi14: 35 },
    },
  ];
  const byScore = scanHelpersMod.sortScanRows(rows, "score_desc");
  assert.deepEqual(
    Array.from(byScore, (r) => r.instrumentId),
    ["NSE:HIGHSCORE", "NSE:MIDSCORE", "NSE:LOWSCORE"],
  );
  const byVol = scanHelpersMod.sortScanRows(rows, "vol_desc");
  assert.deepEqual(
    Array.from(byVol, (r) => r.instrumentId),
    ["NSE:LOWSCORE", "NSE:MIDSCORE", "NSE:HIGHSCORE"],
  );
});

test("Wave 2 Section 4.3: 4 Pro Strategy Presets parse into visual blocks & Smart Zero-Match helpers work", async () => {
  const h = createScanDeletionHarness();
  const researchMod = await h.load("backend/services/research/research.ts");
  const scanHelpersMod = await h.load(
    "frontend/features/strategy/scan-helpers.ts",
  );
  assert.equal(scanHelpersMod.ADVANCED_PRO_PRESETS.length, 4);
  for (const preset of scanHelpersMod.ADVANCED_PRO_PRESETS) {
    const parsedTree = researchMod.treeFromFormula(preset.formula);
    assert.ok(
      parsedTree,
      `Pro preset "${preset.label}" (${preset.formula}) must parse cleanly into visual blocks`,
    );
    const compiled = researchMod.compileTree(parsedTree);
    assert.ok(compiled.formula.length > 0);
  }

  // Loosen Threshold by 15% preserves indicator periods, relaxes thresholds, refuses negated rules & floor no-ops
  const loosenedRsi = scanHelpersMod.loosenFormulaThresholds(
    "rsi(close, 14) < 30 and volume > sma(volume, 20) * 1.5",
    0.15,
  );
  assert.ok(loosenedRsi);
  assert.match(loosenedRsi, /rsi\(close, 14\)\s*<\s*34\.5/);
  assert.match(loosenedRsi, /sma\(volume, 20\)\s*\*\s*1\.2[78]/);
  assert.equal(
    scanHelpersMod.loosenFormulaThresholds("not(rsi(close, 14) < 30)", 0.15),
    null,
  );
  assert.equal(
    scanHelpersMod.loosenFormulaThresholds(
      "volume > sma(volume, 20) * 1.02",
      0.15,
    ),
    null,
  );

  // Closest 3 Near-Misses returns up to 3 closest real FAIL rows
  const evalRows = [
    {
      instrumentId: "NSE:FAR",
      status: "FAIL",
      metrics: { close: 500, rsi14: 62 },
    },
    {
      instrumentId: "NSE:NEAR1",
      status: "FAIL",
      metrics: { close: 1000, rsi14: 31.2 },
    },
    {
      instrumentId: "NSE:NEAR2",
      status: "FAIL",
      metrics: { close: 750, rsi14: 33.8 },
    },
    {
      instrumentId: "NSE:NEAR3",
      status: "FAIL",
      metrics: { close: 420, rsi14: 35.1 },
    },
    {
      instrumentId: "NSE:NEAR4",
      status: "FAIL",
      metrics: { close: 300, rsi14: 44.0 },
    },
  ];
  const misses = scanHelpersMod.computeNearMisses(
    evalRows,
    "rsi(close, 14) < 30",
    3,
  );
  assert.equal(misses.length, 3);
  assert.deepEqual(
    Array.from(misses, (m) => m.symbol),
    ["NEAR1", "NEAR2", "NEAR3"],
  );
  assert.match(misses[0].gapLabel, /RSI 31\.2/);

  // Double Bottom Pattern Pattern deduplication
  assert.equal(
    scanHelpersMod.cleanDrawTemplateName("Double Bottom Pattern Pattern"),
    "Double Bottom",
  );
  assert.equal(
    scanHelpersMod.cleanDrawTemplateName("Double Bottom"),
    "Double Bottom",
  );
});

test("Wave 2 Section 4 & 5 UI Contracts: Top-8 table, AI Builder, Daily (1D) pill, unified quota, inline delete", () => {
  const wsSrc = readFileSync(
    resolve(appDir, "frontend/features/strategy/workspace.tsx"),
    "utf8",
  );
  const scopeSrc = readFileSync(
    resolve(appDir, "frontend/features/strategy/strategy-scope-bar.tsx"),
    "utf8",
  );
  const historySrc = readFileSync(
    resolve(appDir, "frontend/features/strategy/graveyard-panel.tsx"),
    "utf8",
  );
  const cssSrc = readFileSync(
    resolve(appDir, "frontend/styles/visual-excellence.css"),
    "utf8",
  );

  assert.match(wsSrc, /<span>AI Builder<\/span>/);
  assert.doesNotMatch(wsSrc, /<span>Discover<\/span>/);
  assert.match(wsSrc, /ve-top8-table/);
  assert.match(wsSrc, /ve-top8-mobile-list/);
  assert.match(wsSrc, /Showing Top 8 of/);
  assert.match(wsSrc, /Closest 3 Near-Misses/);
  assert.match(wsSrc, /Loosen Threshold by 15%/);
  assert.match(wsSrc, /Run a scan with at least 1 match to publish or export/);
  assert.match(wsSrc, /Negated rule active/);
  assert.match(wsSrc, /scans left today/);
  assert.doesNotMatch(wsSrc, /Advanced scans left today/);
  assert.doesNotMatch(wsSrc, /\$\{label\} Pattern/);
  assert.match(scopeSrc, /ve-daily-tf-pill/);
  assert.match(scopeSrc, /Daily \(1D\)/);
  assert.match(historySrc, /Clean up 0-match scans/);
  assert.match(historySrc, /ve-inline-delete-confirm/);
  assert.doesNotMatch(historySrc, /window\.confirm/);
  assert.match(cssSrc, /position:\s*sticky;\s*top:\s*80px/);
});

test("Wave 2 Section 5 Integration: DELETE /api/scans/[id] & /api/scans/bulk enforce owner isolation & preserve quota/published souls", async () => {
  const h = createScanDeletionHarness();
  const singleRoute = await h.load("app/api/scans/[id]/route.ts");
  const bulkRoute = await h.load("app/api/scans/bulk/route.ts");

  const now = "2026-12-27T10:00:00.000Z";
  for (const [subj, handle, alias] of [
    ["user-a", "alice_r", "Alice"],
    ["user-b", "bob_r", "Bob"],
  ]) {
    h.sql
      .prepare(
        "INSERT INTO accounts (subject, alias, consent_at, consent_version, adult_confirmed, last_active) VALUES (?, ?, ?, '2026-11-14-v4', 1, ?)",
      )
      .run(subj, alias, now, now);
    h.sql
      .prepare(
        "INSERT INTO x1_bodies (subject, handle, display_name, bio, avatar, created_at, updated_at) VALUES (?, ?, ?, 'Bio', 'av01', ?, ?)",
      )
      .run(subj, handle, alias, now, now);
  }

  const insertScan = (id, subject, matches) => {
    h.sql
      .prepare(
        "INSERT INTO x1_scans (id, subject, request_key, mode, name, payload, digest, created_at) VALUES (?, ?, ?, 'ADVANCED', ?, ?, 'dig', ?)",
      )
      .run(
        id,
        subject,
        `req-${id}`,
        `Scan ${id}`,
        JSON.stringify({ results: { matches, eligible: 50, results: [] } }),
        now,
      );
  };
  insertScan("scan_a_match", "user-a", 4);
  insertScan("scan_a_zero1", "user-a", 0);
  insertScan("scan_a_zero2", "user-a", 0);
  insertScan("scan_b_zero1", "user-b", 0);

  // Seed quota reservation + notification + published soul to prove trigger cleans notification while preserving quota & published soul
  h.sql
    .prepare(
      "INSERT INTO x51_scan_reservations (id, subject, tier, idempotency_key, ist_day, state, lease_expires_at, completed_at, scan_id, created_at) VALUES ('res_1', 'user-a', 'ADVANCED', 'req-scan_a_match', '2026-12-27', 'COMPLETED', ?, ?, 'scan_a_match', ?)",
    )
    .run(now, now, now);
  h.sql
    .prepare(
      "INSERT INTO x2_notifications (id, subject, kind, target_id, event_key, created_at) VALUES ('notif_1', 'user-a', 'SCAN_COMPLETE', 'scan_a_match', 'scan_complete:scan_a_match', ?)",
    )
    .run(now);
  h.sql
    .prepare(
      "INSERT INTO x51_web_souls (id, author_subject, author_handle, scan_id, mode, title, summary, formula, blueprint_json, timeframe, universe_label, matched_symbols_json, evidence_status, source_attribution, risk_note, audience, idempotency_key, source_digest, created_at) VALUES ('soul_pub_1', 'user-a', 'alice_r', 'scan_a_match', 'ADVANCED', 'Published Soul', 'Summary', 'close > ema(close, 20)', '{}', '1d', 'Nifty 50', '[]', 'VERIFIED', 'IndianAPI', 'Educational', 'PUBLIC', 'pub-idem-1', 'dig-pub-1', ?)",
    )
    .run(now);

  const reqHeaders = {
    origin: "http://localhost:3000",
    "content-type": "application/json",
  };

  // 1. Unauthenticated guest gets 401 (both with JSON header AND bodyless without Content-Type — never 415!)
  h.setUser(null);
  const guestRes = await singleRoute.DELETE(
    new Request("http://localhost:3000/api/scans/scan_a_match", {
      method: "DELETE",
      headers: reqHeaders,
    }),
    { params: Promise.resolve({ id: "scan_a_match" }) },
  );
  assert.equal(guestRes.status, 401);

  const guestBodylessRes = await singleRoute.DELETE(
    new Request("http://localhost:3000/api/scans/scan_a_match", {
      method: "DELETE",
      headers: {
        origin: "http://localhost:3000",
        "sec-fetch-site": "same-origin",
      },
    }),
    { params: Promise.resolve({ id: "scan_a_match" }) },
  );
  assert.equal(
    guestBodylessRes.status,
    401,
    "Bodyless DELETE without Content-Type must return 401 for guests, never 415",
  );

  // Cross-origin bodyless DELETE is rejected with 403; text/plain is rejected with 415
  const crossOriginRes = await singleRoute.DELETE(
    new Request("http://localhost:3000/api/scans/scan_a_match", {
      method: "DELETE",
      headers: {
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      },
    }),
    { params: Promise.resolve({ id: "scan_a_match" }) },
  );
  assert.equal(crossOriginRes.status, 403);

  const textPlainRes = await singleRoute.DELETE(
    new Request("http://localhost:3000/api/scans/scan_a_match", {
      method: "DELETE",
      headers: {
        origin: "http://localhost:3000",
        "content-type": "text/plain",
      },
    }),
    { params: Promise.resolve({ id: "scan_a_match" }) },
  );
  assert.equal(textPlainRes.status, 415);

  // Bodyless DELETE without Content-Type succeeds (200) for authenticated owner
  insertScan("scan_a_bodyless", "user-a", 3);
  h.setUser({
    userId: "user-a",
    email: "a@example.com",
    displayName: "Alice",
    fullName: null,
    authProvider: "email",
  });
  const ownerBodylessRes = await singleRoute.DELETE(
    new Request("http://localhost:3000/api/scans/scan_a_bodyless", {
      method: "DELETE",
      headers: {
        origin: "http://localhost:3000",
        "sec-fetch-site": "same-origin",
      },
    }),
    { params: Promise.resolve({ id: "scan_a_bodyless" }) },
  );
  assert.equal(
    ownerBodylessRes.status,
    200,
    "Bodyless DELETE without Content-Type must return 200 for scan owner, never 415",
  );
  assert.deepEqual(await ownerBodylessRes.json(), {
    deleted: true,
    id: "scan_a_bodyless",
  });
  assert.equal(
    h.sql.prepare("SELECT id FROM x1_scans WHERE id='scan_a_bodyless'").get(),
    undefined,
  );

  // 2. Cross-user isolation: user-b trying to delete user-a's scan gets 404 & row stays intact
  h.setUser({
    userId: "user-b",
    email: "b@example.com",
    displayName: "Bob",
    fullName: null,
    authProvider: "email",
  });
  const crossRes = await singleRoute.DELETE(
    new Request("http://localhost:3000/api/scans/scan_a_match", {
      method: "DELETE",
      headers: reqHeaders,
    }),
    { params: Promise.resolve({ id: "scan_a_match" }) },
  );
  assert.equal(crossRes.status, 404);
  assert.ok(
    h.sql.prepare("SELECT id FROM x1_scans WHERE id='scan_a_match'").get(),
  );

  // 3. Owner deletes scan_a_match -> 200 { deleted: true, id }
  h.setUser({
    userId: "user-a",
    email: "a@example.com",
    displayName: "Alice",
    fullName: null,
    authProvider: "email",
  });
  const delRes = await singleRoute.DELETE(
    new Request("http://localhost:3000/api/scans/scan_a_match", {
      method: "DELETE",
      headers: reqHeaders,
    }),
    { params: Promise.resolve({ id: "scan_a_match" }) },
  );
  assert.equal(delRes.status, 200);
  assert.deepEqual(await delRes.json(), { deleted: true, id: "scan_a_match" });
  assert.equal(
    h.sql.prepare("SELECT id FROM x1_scans WHERE id='scan_a_match'").get(),
    undefined,
  );
  // 0016 trigger cleaned SCAN_COMPLETE notification
  assert.equal(
    h.sql.prepare("SELECT id FROM x2_notifications WHERE id='notif_1'").get(),
    undefined,
  );
  // Quota reservation & published soul stay intact!
  assert.ok(
    h.sql
      .prepare("SELECT id FROM x51_scan_reservations WHERE id='res_1'")
      .get(),
  );
  assert.ok(
    h.sql.prepare("SELECT id FROM x51_web_souls WHERE id='soul_pub_1'").get(),
  );

  // 4. Bulk zero-match delete removes ONLY user-a's 0-match scans, never user-b's
  insertScan("scan_a_keep", "user-a", 7);
  const bulkZeroRes = await bulkRoute.DELETE(
    new Request("http://localhost:3000/api/scans/bulk", {
      method: "DELETE",
      headers: reqHeaders,
      body: JSON.stringify({ mode: "zero-match" }),
    }),
  );
  assert.equal(bulkZeroRes.status, 200);
  const bulkZeroJson = await bulkZeroRes.json();
  assert.equal(bulkZeroJson.deleted, true);
  assert.equal(bulkZeroJson.count, 2);
  assert.deepEqual(Array.from(bulkZeroJson.deletedIds).sort(), [
    "scan_a_zero1",
    "scan_a_zero2",
  ]);
  assert.ok(
    h.sql.prepare("SELECT id FROM x1_scans WHERE id='scan_a_keep'").get(),
  );
  assert.ok(
    h.sql.prepare("SELECT id FROM x1_scans WHERE id='scan_b_zero1'").get(),
  );

  // 5. Bulk IDs delete ignores cross-user IDs and deletes owned IDs only
  const bulkIdsRes = await bulkRoute.DELETE(
    new Request("http://localhost:3000/api/scans/bulk", {
      method: "DELETE",
      headers: reqHeaders,
      body: JSON.stringify({ ids: ["scan_a_keep", "scan_b_zero1"] }),
    }),
  );
  assert.equal(bulkIdsRes.status, 200);
  const bulkIdsJson = await bulkIdsRes.json();
  assert.equal(bulkIdsJson.count, 1);
  assert.deepEqual(Array.from(bulkIdsJson.deletedIds), ["scan_a_keep"]);
  assert.ok(
    h.sql.prepare("SELECT id FROM x1_scans WHERE id='scan_b_zero1'").get(),
  );
});

test("Stage 3B Hotfix: Formula Lab -> Soul Scan reset, single-scan JSON client, sticky builder, unclipped Top-8 table & mobile topbar", () => {
  const shellSrc = readFileSync(
    resolve(appDir, "frontend/components/workspace/workspace.tsx"),
    "utf8",
  );
  const stratSrc = readFileSync(
    resolve(appDir, "frontend/features/strategy/workspace.tsx"),
    "utf8",
  );
  const veCss = readFileSync(
    resolve(appDir, "frontend/styles/visual-excellence.css"),
    "utf8",
  );

  // Client single-scan DELETE sends JSON object {} cleanly
  assert.match(
    stratSrc,
    /\/api\/scans\/\$\{encodeURIComponent\(scanId\)\}`,\s*\{\},\s*\{\s*method:\s*"DELETE"\s*\}/s,
  );
  // navigate("Strategy") resets strategyPanel to "scan" instead of inheriting "lab"
  assert.match(
    shellSrc,
    /const resolvedStrategyPanel:\s*StrategyPanel\s*=\s*nextStrategyPanel\s*\?\?\s*"scan";\s*if\s*\(next === "Strategy"\)\s*setStrategyPanel\(resolvedStrategyPanel\);/s,
  );
  // Workspace -> Formula Lab hides redundant inner [Soul Scan | Formula Lab] toggle via single <Strategy /> mount
  assert.match(
    shellSrc,
    /const effectiveStrategyPanel =\s*view === "Workspace" && workspaceSub === "LAB" \? "lab" : strategyPanel;/s,
  );
  assert.match(
    shellSrc,
    /hidePanelSwitcher=\{\s*view === "Workspace" && workspaceSub === "LAB"\s*\}/s,
  );
  assert.match(shellSrc, /panel=\{effectiveStrategyPanel\}/);
  assert.match(stratSrc, /\{!hidePanelSwitcher && \(/);
  // Sticky desktop builder + wider right Scan Results column for unclipped Top-8 table
  assert.match(stratSrc, /"ss-v3-strategy-card ss-v3-builder-card"/);
  assert.match(
    veCss,
    /\.x1-app\[data-section="strategy"\]\s+\.ss-v3-strategy-card\.ss-v3-builder-card[\s\S]*position:\s*sticky;\s*top:\s*80px;/,
  );
  assert.match(
    veCss,
    /\.ve-strategy-workstation\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*minmax\(320px,\s*348px\)\s+minmax\(0,\s*1fr\);/s,
  );
  // Ticker tape preserves 12px padding without aggressive 18px left-clipping mask
  assert.doesNotMatch(veCss, /ve-tv-ticker-wrap[\s\S]*#000\s+18px/);
  // Mobile <= 56rem topbar collapses empty row so search & actions sit on one row
  assert.match(veCss, /grid-template-areas:\s*"search actions";/);
});
