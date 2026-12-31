/**
 * Strategic Souls — Master Product Upgrade Regression Tests (Canonical Nifty 50 & Owner-Free Architecture).
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { d1MigrationsDir } from "../helpers/paths.mjs";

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
});
const modules = new Map();
function resolvePath(spec, parent) {
  const base = resolve(dirname(parent.identifier), spec);
  for (const c of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}/index.ts`,
  ]) {
    if (existsSync(c)) return c.replaceAll("\\", "/");
  }
  return `${base}.ts`.replaceAll("\\", "/");
}
function moduleFor(file) {
  if (modules.has(file)) return modules.get(file);
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText;
  const mod = new vm.SourceTextModule(code, { context, identifier: file });
  modules.set(file, mod);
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

const nifty50Mod = await load("src/lib/nifty50-universe.ts");
const signalScoreMod = await load("backend/engines/signal-score.ts");
const scanHelpersMod = await load("frontend/features/strategy/scan-helpers.ts");

test("Canonical Nifty 50 registry has strictly 50 unique current NSE equities", () => {
  const list = nifty50Mod.NIFTY_50_UNIVERSE;
  assert.equal(
    list.length,
    50,
    `Expected strictly 50 Nifty 50 constituents, got ${list.length}`,
  );

  const seenIds = new Set();
  const seenSymbols = new Set();
  for (const item of list) {
    assert.match(
      item.id,
      /^NSE:[A-Z0-9&-]+$/,
      `Invalid canonical ID: ${item.id}`,
    );
    assert.match(
      item.providerSymbol,
      /^[A-Z0-9&-]+$/,
      `Invalid IndianAPI provider symbol: ${item.providerSymbol}`,
    );
    assert.ok(
      item.name.trim().length >= 2,
      `Missing company name for ${item.id}`,
    );
    assert.ok(item.sector.trim().length >= 2, `Missing sector for ${item.id}`);
    assert.ok(!seenIds.has(item.id), `Duplicate ID in Nifty 50: ${item.id}`);
    assert.ok(
      !seenSymbols.has(item.providerSymbol),
      `Duplicate provider symbol in Nifty 50: ${item.providerSymbol}`,
    );
    seenIds.add(item.id);
    seenSymbols.add(item.providerSymbol);
  }
  assert.equal(nifty50Mod.NIFTY_50_IDS.length, 50);
  assert.equal(nifty50Mod.NIFTY_50_BY_ID.size, 50);
  for (const sym of [
    "RELIANCE",
    "TCS",
    "HDFCBANK",
    "BEL",
    "TRENT",
    "ETERNAL",
    "JIOFIN",
    "INDIGO",
    "MAXHEALTH",
    "TMPV",
    "BSE",
  ]) {
    assert.ok(
      nifty50Mod.NIFTY_50_BY_ID.has(`NSE:${sym}`),
      `Expected Nifty 50 constituent NSE:${sym}`,
    );
  }
  assert.equal(
    nifty50Mod.NIFTY_50_BY_ID.has("NSE:WIPRO"),
    false,
    "WIPRO exited Nifty 50 in Sep 2026 rebalance",
  );
});

test("Worker-safe D1 batching, global lock, owner-free universe GET, and compact payload (<40KB)", () => {
  const marketDataSrc = readFileSync(resolve("src/lib/marketData.ts"), "utf8");
  assert.match(marketDataSrc, /const chunkSize = 50;/);
  assert.match(marketDataSrc, /export async function warmNifty50DailyBatch/);
  assert.match(marketDataSrc, /indianapi_refresh_lock/);
  assert.match(marketDataSrc, /indianapi_usage_state/);
  assert.match(
    marketDataSrc,
    /export async function maybeRunLockedBootstrapRefresh/,
  );

  const scanRouteSrc = readFileSync(
    resolve("app/api/strategy/scan/route.ts"),
    "utf8",
  );
  assert.match(scanRouteSrc, /cacheOnly:\s*true/);
  assert.match(scanRouteSrc, /limit:\s*50/);
  assert.match(scanRouteSrc, /evaluateNifty50PackedScan/);
  assert.match(scanRouteSrc, /withPublicEdgeCache/);

  const universeRouteSrc = readFileSync(
    resolve("app/api/strategy/universe/route.ts"),
    "utf8",
  );
  assert.doesNotMatch(universeRouteSrc, /export async function POST/);
  assert.doesNotMatch(universeRouteSrc, /isOwnerSubject/);
  assert.match(universeRouteSrc, /NIFTY_50/);
  assert.match(universeRouteSrc, /withPublicEdgeCache/);

  const sharedHistorySrc = readFileSync(
    resolve("backend/services/market-data/shared-history.ts"),
    "utf8",
  );
  assert.match(sharedHistorySrc, /warmNifty50DailyBatch/);
  assert.match(sharedHistorySrc, /nifty-50-v1/);
  assert.doesNotMatch(sharedHistorySrc, /isOwnerSubject/);

  const workspaceServiceSrc = readFileSync(
    resolve("backend/services/research/workspace.ts"),
    "utf8",
  );
  assert.match(workspaceServiceSrc, /compactScanResultsForStorage/);
  assert.match(workspaceServiceSrc, /computeBreadthSummary/);
  assert.match(workspaceServiceSrc, /38_000/);
});

test("Deterministic Signal Strength Score (0–100), 4 factors, 4 Amber Caution Tags & Clean Trend badge", () => {
  const clean = signalScoreMod.computeSignalAnalysis(
    {
      close: 105,
      changePct: 2.8,
      ema20: 100,
      aboveEma20: 1,
      distEma20Pct: 5.0,
      ema50: 96,
      aboveEma50: 1,
      rsi14: 58,
      volRatio: 2.2,
      low20: 94,
      high20: 118,
      rangePosPct: 45.8,
    },
    "crossesAbove(close, ema(close, 20))",
  );
  assert.ok(clean.score >= 80 && clean.score <= 100);
  assert.equal(
    clean.breakdown.triggerStrength +
      clean.breakdown.volumeConfirmation +
      clean.breakdown.trendAlignment +
      clean.breakdown.overheadRoom,
    clean.score,
  );
  assert.equal(clean.cleanTrendVolume, true);

  const risky = signalScoreMod.computeSignalAnalysis(
    {
      close: 99.5,
      changePct: 0.4,
      ema20: 98,
      aboveEma20: 1,
      distEma20Pct: 1.5,
      ema50: 105,
      aboveEma50: 0,
      rsi14: 78.4,
      volRatio: 0.55,
      low20: 90,
      high20: 100.5,
      rangePosPct: 90.5,
    },
    "close > ema(close, 20)",
  );
  assert.ok(risky.score < clean.score);
  assert.ok(risky.cautions.includes("Near Resistance (<2% room)"));
  assert.ok(risky.cautions.includes("Low Volume (<0.8x avg)"));
  assert.ok(risky.cautions.includes("Stretched RSI (>75)"));
  assert.ok(risky.cautions.includes("Below 50 EMA (Counter-trend)"));
});

test("Asset Chart Modal 4-pill Technical Snapshot handles short/FX history safely", () => {
  const fxBars = Array.from({ length: 12 }, (_, idx) => ({
    date: `2026-02-${String(idx + 1).padStart(2, "0")}`,
    close: 84 + idx * 0.05,
  }));
  const fxSnap = signalScoreMod.computeAssetTechnicalSnapshot(fxBars);
  assert.equal(fxSnap.volume.label, "Vol: N/A");
  assert.equal(fxSnap.momentum.rsi14, null);
  assert.equal(fxSnap.range20d.title, "20D Close Range");
});

test("Advanced Mode Soul Name syncs cleanly with active formula", () => {
  assert.equal(
    scanHelpersMod.deriveSoulNameFromFormula("(rsi(close, 14) < 30)"),
    "RSI Oversold < 30",
  );
  assert.equal(
    scanHelpersMod.deriveSoulNameFromFormula(
      "crossesAbove(close, ema(close, 20))",
    ),
    "EMA 20 Breakout",
  );
  assert.equal(
    scanHelpersMod.deriveSoulNameFromFormula("volume > sma(volume, 20) * 1.5"),
    "Volume Surge 1.5x",
  );
});

test("UI & CSS contracts: Nifty 50 labels, zero owner locks, Community Nifty 50 setups", () => {
  const stratSrc = readFileSync(
    resolve("frontend/features/strategy/workspace.tsx"),
    "utf8",
  );
  const scopeSrc = readFileSync(
    resolve("frontend/features/strategy/strategy-scope-bar.tsx"),
    "utf8",
  );
  const commSrc = readFileSync(
    resolve("frontend/features/community/research-network-shell.tsx"),
    "utf8",
  );
  const gridSrc = readFileSync(
    resolve("frontend/features/global/market-grid.tsx"),
    "utf8",
  );

  assert.match(stratSrc, /Run Scan on Nifty 50/);
  assert.doesNotMatch(stratSrc, /Run Scan on Nifty 500/);
  assert.match(scopeSrc, />\s*Nifty 50\s*</);
  assert.doesNotMatch(scopeSrc, /Nifty 500/);
  assert.match(
    commSrc,
    /Today&apos;s Top Nifty 50 Signals|Today's Top Nifty 50 Signals/,
  );
  assert.doesNotMatch(commSrc, /Nifty 500/);
  assert.doesNotMatch(gridSrc, /"Sign in to view quote"/);
});

test("Single-row Nifty 50 packed shards round-trip cleanly against D1 0022/0024 schemas", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    readFileSync(
      resolve(d1MigrationsDir, "0022_market_data_cache.sql"),
      "utf8",
    ),
  );
  db.exec(
    readFileSync(
      resolve(d1MigrationsDir, "0024_indianapi_refresh_lock.sql"),
      "utf8",
    ),
  );
  const scanMod = await load("backend/engines/scan.ts");

  const makeBars = (count, slope) =>
    Array.from({ length: count }, (_, idx) => {
      const close = Math.round((100 + idx * slope) * 100) / 100;
      const day = String((idx % 28) + 1).padStart(2, "0");
      const month = String((Math.floor(idx / 28) % 12) + 1).padStart(2, "0");
      const year = idx < 200 ? "2025" : "2026";
      return [`${year}-${month}-${day}`, close, 150000];
    });

  const now = Date.now();
  const stocksShort = {};
  const stocksFull = {};
  for (let i = 0; i < 50; i++) {
    const id = nifty50Mod.NIFTY_50_IDS[i];
    stocksShort[id] = makeBars(80, i % 2 === 0 ? 0.6 : -0.2);
    stocksFull[id] = makeBars(220, i % 2 === 0 ? 0.6 : -0.1);
  }
  const shortPayload = JSON.stringify({
    v: 3,
    provider: "indianapi",
    hasOhlc: false,
    tier: "short",
    shard: 0,
    updatedAt: now,
    stocks: stocksShort,
  });
  const fullPayload = JSON.stringify({
    v: 3,
    provider: "indianapi",
    hasOhlc: false,
    tier: "full",
    shard: 0,
    updatedAt: now,
    stocks: stocksFull,
  });
  assert.ok(new TextEncoder().encode(shortPayload).byteLength < 250_000);
  assert.ok(new TextEncoder().encode(fullPayload).byteLength < 600_000);

  db.prepare(
    "INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, 'ohlcv', ?, ?, ?)",
  ).run(
    "indianapi:nifty50_pack_short:0",
    "INDIANAPI_NIFTY50_PACK_SHORT_0",
    shortPayload,
    now,
  );
  db.prepare(
    "INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, 'ohlcv', ?, ?, ?)",
  ).run(
    "indianapi:nifty50_pack_full:0",
    "INDIANAPI_NIFTY50_PACK_FULL_0",
    fullPayload,
    now,
  );

  const row = db
    .prepare("SELECT payload FROM market_data_cache WHERE cache_key = ?")
    .get("indianapi:nifty50_pack_short:0");
  const parsed = JSON.parse(row.payload);
  const ds = Object.entries(parsed.stocks).map(([instrumentId, tuples]) => ({
    instrumentId,
    currency: "INR",
    source: "IndianAPI · Nifty 50",
    frequency: "DAILY_CLOSE",
    permitted: true,
    observations: tuples.map((t) => ({
      eventAt: `${t[0]}T10:00:00.000Z`,
      knownAt: new Date(now).toISOString(),
      close: t[1],
      volume: t[2],
    })),
  }));
  const rep = scanMod.evaluateScan(
    scanMod.compileFormula("close > ema(close, 20)"),
    ds,
    new Date(now).toISOString(),
  );
  assert.equal(rep.eligible, 50);
  assert.equal(rep.matches, 25);
  db.close();
});
