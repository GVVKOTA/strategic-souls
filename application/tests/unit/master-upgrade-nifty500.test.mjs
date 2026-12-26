/**
 * Strategic Souls — Master Product Upgrade Regression Tests (Sections 1–5).
 * Covers:
 * - Section 1: Classic jargon stripping, mobile 390x844 2x2 above-the-fold layout, breathing room
 * - Section 2: High-visibility button & contrast tokens, semantic signal colors
 * - Section 3: Canonical 500-stock Nifty 500 universe, Worker-safe D1 chunked reads (<100 params),
 *   zero live Yahoo fan-out in cacheOnly mode, bounded warm batch (<=40), compact payload (<40KB)
 * - Section 4: Composite Signal Strength Score (0–100, 4 factors), 4 Amber Caution Tags,
 *   Emerald Clean Trend & Volume tag, Top 8 Picks UI, Asset Modal 4-pill Technical Snapshot
 * - Section 5: Market Pulse spacing & clipping fix, Portfolio positive P&L specificity fix,
 *   Advanced Mode Soul Name auto-sync on (rsi(close, 14) < 30)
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
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`]) {
    if (existsSync(c)) return c.replaceAll("\\", "/");
  }
  return `${base}.ts`.replaceAll("\\", "/");
}
function moduleFor(file) {
  if (modules.has(file)) return modules.get(file);
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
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

const nifty500Mod = await load("src/lib/nifty500-universe.ts");
const signalScoreMod = await load("backend/engines/signal-score.ts");
const scanHelpersMod = await load("frontend/features/strategy/scan-helpers.ts");

test("Section 3.1: Canonical Nifty 500 registry has exactly 500 unique real NSE equities", () => {
  const list = nifty500Mod.NIFTY_500_UNIVERSE;
  assert.equal(list.length, 500, `Expected exactly 500 Nifty 500 constituents, got ${list.length}`);

  const seenIds = new Set();
  const seenSymbols = new Set();
  for (const item of list) {
    assert.match(item.id, /^NSE:[A-Z0-9&-]+$/, `Invalid canonical ID: ${item.id}`);
    assert.match(item.providerSymbol, /^[A-Z0-9&-]+$/, `Invalid IndianAPI provider symbol: ${item.providerSymbol}`);
    assert.ok(item.name.trim().length >= 2, `Missing company name for ${item.id}`);
    assert.ok(item.sector.trim().length >= 2, `Missing sector for ${item.id}`);
    assert.ok(!seenIds.has(item.id), `Duplicate ID in Nifty 500: ${item.id}`);
    assert.ok(!seenSymbols.has(item.providerSymbol), `Duplicate provider symbol in Nifty 500: ${item.providerSymbol}`);
    seenIds.add(item.id);
    seenSymbols.add(item.providerSymbol);
  }
  assert.equal(nifty500Mod.NIFTY_500_IDS.length, 500);
  assert.equal(nifty500Mod.NIFTY_500_BY_ID.size, 500);
  assert.ok(nifty500Mod.NIFTY_500_BY_ID.has("NSE:RELIANCE"));
  assert.ok(nifty500Mod.NIFTY_500_BY_ID.has("NSE:TCS"));
  assert.ok(nifty500Mod.NIFTY_500_BY_ID.has("NSE:HDFCBANK"));
});

test("Section 3.2: Cloudflare Worker-safe D1 batching (<100 params), bounded pre-warmer (<=40), and compact payload (<40KB)", () => {
  const marketDataSrc = readFileSync(resolve("src/lib/marketData.ts"), "utf8");
  assert.match(marketDataSrc, /const chunkSize = 50;/, "D1 IN (...) batch reads must stay strictly under 100 SQL bound parameters");
  assert.match(marketDataSrc, /cacheOnly\?: boolean/, "getStarterScanOHLCV must support cacheOnly mode");
  assert.match(marketDataSrc, /export async function warmNifty500DailyBatch/);
  assert.match(marketDataSrc, /Math\.max\(1,\s*Math\.min\(36,/);
  assert.match(marketDataSrc, /Math\.max\(1,\s*Math\.min\(40,/);
  assert.match(marketDataSrc, /indianapi_usage_state/);

  const scanRouteSrc = readFileSync(resolve("app/api/strategy/scan/route.ts"), "utf8");
  assert.match(scanRouteSrc, /cacheOnly:\s*true/, "Featured daily counts must read D1 cache only with zero live 500-stock fan-out");
  assert.match(scanRouteSrc, /limit:\s*500/);
  assert.match(scanRouteSrc, /presetId:\s*"classic-25-rsi14-below-30"/);

  const universeRouteSrc = readFileSync(resolve("app/api/strategy/universe/route.ts"), "utf8");
  assert.match(universeRouteSrc, /warm-nifty500/);
  assert.match(universeRouteSrc, /isOwnerSubject/);
  assert.match(universeRouteSrc, /warmNifty500DailyBatch/);

  const sharedHistorySrc = readFileSync(resolve("backend/services/market-data/shared-history.ts"), "utf8");
  assert.match(sharedHistorySrc, /warmNifty500DailyBatch/);
  assert.match(sharedHistorySrc, /nifty-500-v1/);

  const workspaceServiceSrc = readFileSync(resolve("backend/services/research/workspace.ts"), "utf8");
  assert.match(workspaceServiceSrc, /compactScanResultsForStorage/);
  assert.match(workspaceServiceSrc, /computeBreadthSummary/);
  assert.match(workspaceServiceSrc, /38_000/);
});

test("Section 4.1 & 4.2: Deterministic Signal Strength Score (0–100), 4 factors, 4 Amber Caution Tags & Clean Trend badge", () => {
  // Ideal clean breakout with strong volume, above EMA 20 & 50, plenty of overhead room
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
  assert.ok(clean.score >= 80 && clean.score <= 100, `Expected high score >=80, got ${clean.score}`);
  assert.equal(
    clean.breakdown.triggerStrength +
      clean.breakdown.volumeConfirmation +
      clean.breakdown.trendAlignment +
      clean.breakdown.overheadRoom,
    clean.score,
  );
  assert.equal(clean.cautions.length, 0);
  assert.equal(clean.cleanTrendVolume, true);
  assert.match(clean.summaryLine, /Crossed above EMA\(20\)/);
  assert.match(clean.summaryLine, /Vol 2\.2x avg/);
  assert.match(clean.summaryLine, /RSI 58/);

  // Risky setup triggering all 4 Amber Caution Tags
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
  assert.ok(risky.score < clean.score, `Risky score (${risky.score}) must rank below clean score (${clean.score})`);
  assert.equal(risky.cleanTrendVolume, false);
  assert.ok(risky.cautions.includes("Near Resistance (<2% room)"));
  assert.ok(risky.cautions.includes("Low Volume (<0.8x avg)"));
  assert.ok(risky.cautions.includes("Stretched RSI (>75)"));
  assert.ok(risky.cautions.includes("Below 50 EMA (Counter-trend)"));
});

test("Section 4.3: Asset Chart Modal 4-pill Technical Snapshot computes accurately and handles short/FX history safely", () => {
  // 60-bar rising equity series with volume surge on final bar
  const bars = Array.from({ length: 60 }, (_, idx) => {
    const close = 100 + idx * 1.2 + (idx % 3 === 0 ? -0.3 : 0.4);
    return {
      date: `2026-01-${String((idx % 28) + 1).padStart(2, "0")}`,
      open: close - 0.5,
      high: close + 2,
      low: close - 2,
      close,
      volume: idx === 59 ? 240_000 : 100_000,
    };
  });
  const snap = signalScoreMod.computeAssetTechnicalSnapshot(bars);
  assert.equal(snap.trend.label, "Bullish");
  assert.equal(snap.trend.tone, "pos");
  assert.ok(snap.momentum.rsi14 !== null && snap.momentum.rsi14 > 50);
  assert.ok(snap.volume.ratio !== null && snap.volume.ratio > 2.0);
  assert.match(snap.volume.label, /x avg/);
  assert.ok(snap.range20d.low20 !== null && snap.range20d.high20 !== null);
  assert.ok(snap.range20d.supportPct !== null && snap.range20d.resistancePct !== null);

  // Short FX series (< 50 bars, no volume) must never throw or produce NaN
  const fxBars = Array.from({ length: 12 }, (_, idx) => ({
    date: `2026-02-${String(idx + 1).padStart(2, "0")}`,
    close: 84 + idx * 0.05,
  }));
  const fxSnap = signalScoreMod.computeAssetTechnicalSnapshot(fxBars);
  assert.equal(fxSnap.volume.label, "Vol: N/A");
  assert.equal(fxSnap.volume.ratio, null);
  assert.equal(fxSnap.momentum.rsi14, null);
  assert.equal(fxSnap.range20d.hasOhlc, false);
  assert.equal(fxSnap.range20d.title, "20D Close Range");
});

test("Section 5.3: Advanced Mode Soul Name syncs cleanly with active formula (no stale EMA 20 Breakout)", () => {
  assert.equal(scanHelpersMod.deriveSoulNameFromFormula("(rsi(close, 14) < 30)"), "RSI Oversold < 30");
  assert.equal(scanHelpersMod.deriveSoulNameFromFormula("rsi(close, 14) < 30"), "RSI Oversold < 30");
  assert.equal(scanHelpersMod.deriveSoulNameFromFormula("crossesAbove(close, ema(close, 20))"), "EMA 20 Breakout");
  assert.equal(scanHelpersMod.deriveSoulNameFromFormula("volume > sma(volume, 20) * 1.5"), "Volume Surge 1.5x");
  assert.equal(scanHelpersMod.deriveSoulNameFromFormula("crossesAbove(macd(close, 12, 26), macdSignal(close, 12, 26, 9))"), "MACD Bullish Cross");
});

test("Sections 1, 2, 4 & 5 UI & CSS contracts: Classic jargon stripped, 2x2 mobile chips, high contrast, Portfolio P&L & Pulse fix", () => {
  const veCss = readFileSync(resolve("frontend/styles/visual-excellence.css"), "utf8");
  const strategyCss = readFileSync(resolve("frontend/features/strategy/strategy-workspace.css"), "utf8");
  const stratSrc = readFileSync(resolve("frontend/features/strategy/workspace.tsx"), "utf8");
  const scopeSrc = readFileSync(resolve("frontend/features/strategy/strategy-scope-bar.tsx"), "utf8");
  const assetSrc = readFileSync(resolve("frontend/features/global/asset-terminal.tsx"), "utf8");
  const pulseSrc = readFileSync(resolve("frontend/features/global/market-grid.tsx"), "utf8");
  const commSrc = readFileSync(resolve("frontend/features/community/research-network-shell.tsx"), "utf8");

  // Section 1.2 & 1.3: Classic jargon removed, 2x2 mobile chips, Nifty 500 primary CTA
  assert.doesNotMatch(scopeSrc, /NSE Markets · 50 stocks · OHLCV/);
  assert.doesNotMatch(scopeSrc, /cached daily OHLCV/);
  assert.match(scopeSrc, /ss-x3-tf-grid-3/);
  assert.match(stratSrc, /Run Scan on Nifty 500/);
  assert.match(stratSrc, /Browse 50 Rules/);
  assert.match(stratSrc, /Top 8 Picks/);
  assert.match(stratSrc, /Show all \$\{sortedMatched\.length\} matches/);
  assert.match(stratSrc, /ve-soul-memory-footer/);
  assert.match(veCss, /@media \(max-width: 520px\)\s*\{\s*\.x1-app \.ve-featured-scans-row\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);

  // Section 2: High-visibility button & contrast tokens
  assert.match(veCss, /#3b82f6/i);
  assert.match(veCss, /#10b981/i);
  assert.match(veCss, /rgba\(59,\s*130,\s*246,\s*0\.24\)/);
  assert.match(veCss, /#60a5fa/i);
  assert.match(veCss, /#1b202a/i);
  assert.match(veCss, /#f3f4f6/i);

  // Section 4.3: Asset Modal Technical Snapshot strip
  assert.match(assetSrc, /computeAssetTechnicalSnapshot/);
  assert.match(assetSrc, /ve-tech-snapshot-strip/);
  assert.match(assetSrc, /Technical Snapshot/);

  // Section 5 Bug 1 & Bug 2: Market Pulse TradingView bar & Portfolio P&L specificity override
  assert.match(pulseSrc, /ve-tv-pulse-bar/);
  assert.match(pulseSrc, /ve-tv-ticker-wrap/);
  assert.match(pulseSrc, /ve-primary-emerald ve-pulse-cta/);
  assert.match(veCss, /\.x1-app \.ve-pulse-chip\s*\{[^}]*flex-shrink:\s*0;[^}]*white-space:\s*nowrap;/s);
  assert.match(veCss, /\.x1-app \.ve-pulse-chip > \*\s*\{[^}]*flex-shrink:\s*0;/s);
  assert.match(veCss, /@media \(min-width:\s*1400px\)/);
  assert.match(veCss, /\.x1-app \.x1-data-grid \.x1-data-card dd\.is-pos\s*\{\s*color:\s*#22c55e;/s);
  assert.match(veCss, /\.x1-app \.x1-data-grid \.x1-data-card dd\.is-neg\s*\{\s*color:\s*#ef4444;/s);

  // Section 3.2: Community Nifty 500 setups
  assert.match(commSrc, /Today&apos;s Top Nifty 500 Setups|Today's Top Nifty 500 Setups/);
  assert.match(strategyCss, /--strategy-spacing:\s*24px/);
});

test("Phase 2 Audit Hardening: D1 0022 CHECK constraint, Classic Save copy auto-name, CSS alignment, universe CSRF/least-privilege, draw <40KB", () => {
  // 1. Real SQLite test against production 0022_market_data_cache.sql CHECK constraint
  const ddl = readFileSync(resolve(d1MigrationsDir, "0022_market_data_cache.sql"), "utf8");
  const db = new DatabaseSync(":memory:");
  db.exec(ddl);
  const insert = db.prepare(
    "INSERT INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, ?, ?, ?, ?)",
  );
  // Both rotating cursor and featured counts cache use allowed kind='ohlcv' with disjoint 'meta:*' keys
  insert.run("meta:nifty500_warm_cursor:1d", "ohlcv", "NIFTY500_CURSOR", JSON.stringify({ cursor: 40 }), Date.now());
  insert.run("meta:featured_nifty500_v2:1d", "ohlcv", "NIFTY500_FEATURED", JSON.stringify({ items: [] }), Date.now());
  const ohlcvRows = db
    .prepare("SELECT cache_key FROM market_data_cache WHERE cache_key LIKE 'ohlcv:v2:NSE:%:1d'")
    .all();
  assert.equal(ohlcvRows.length, 0, "meta:* keys must stay strictly disjoint from OHLCV Nifty 500 status queries");
  const metaRows = db
    .prepare("SELECT cache_key FROM market_data_cache WHERE cache_key LIKE 'meta:%'")
    .all();
  assert.equal(metaRows.length, 2, "Both cursor and featured cache rows must persist under 0022 CHECK constraint");
  assert.throws(
    () => insert.run("meta:bad", "meta", "BAD", "{}", Date.now()),
    /CHECK constraint failed/,
    "0022 DDL enforces CHECK (kind IN ('quote', 'ohlcv', 'intraday'))",
  );
  db.close();

  const marketDataSrc = readFileSync(resolve("src/lib/marketData.ts"), "utf8");
  assert.doesNotMatch(marketDataSrc, /writeCache\([^)]*,\s*"meta"/, "marketData.ts must never pass disallowed kind='meta'");
  assert.match(marketDataSrc, /CHECK \(kind IN \('quote', 'ohlcv', 'intraday'\)\)/);
  assert.match(marketDataSrc, /const CACHE_KEY_PREFIX = "indianapi:"/);
  assert.match(marketDataSrc, /const chunkSize = 50/);

  // 2. Classic Mode "Save copy" auto-derives cleanName instead of deadlocking on hidden Soul Name input
  const stratSrc = readFileSync(resolve("frontend/features/strategy/workspace.tsx"), "utf8");
  assert.match(
    stratSrc,
    /async function saveClassicCopy\(\)[\s\S]*?deriveSoulNameFromFormula\(classicFormula,\s*displayClassicTitle\)/,
  );

  // 3. CSS class alignment between TSX and visual-excellence.css
  const veCss = readFileSync(resolve("frontend/styles/visual-excellence.css"), "utf8");
  assert.match(stratSrc, /className="ve-featured-chip-label"/);
  assert.match(stratSrc, /className="ve-strategy-head-left"/);
  assert.match(veCss, /\.ve-scope-compact-stack\s*\{/);
  assert.match(veCss, /\.ve-scope-advanced-stack\s*\{/);
  assert.match(veCss, /\.ve-soul-memory-footer-body\s*\{/);

  // 4. POST /api/strategy/universe CSRF + least-privilege Bearer token
  const universeSrc = readFileSync(resolve("app/api/strategy/universe/route.ts"), "utf8");
  assert.match(universeSrc, /protectMutation\(request,\s*8_192\)/);
  assert.doesNotMatch(universeSrc, /CF_ACCESS_CLIENT_SECRET|SS_EMAIL_WEBHOOK_TOKEN/);

  // 5. Draw scan < 40 KB compactness guard & guest scan cacheOnly
  const wsServiceSrc = readFileSync(resolve("backend/services/research/workspace.ts"), "utf8");
  assert.match(wsServiceSrc, /serializedDrawPayload/);
  assert.match(wsServiceSrc, /evaluateNifty500PackedScan/);
  const scanRouteSrc = readFileSync(resolve("app/api/strategy/scan/route.ts"), "utf8");
  assert.doesNotMatch(scanRouteSrc, /cacheOnly:\s*interval === "1d"/);
  assert.match(scanRouteSrc, /evaluateNifty500PackedScan/);
});

test("Worker 1102 Prevention: Packed columnar shards round-trip cleanly and stream-evaluate 500 stocks (short <=60 bars & full >60 bars SMA200)", async () => {
  const marketDataSrc = readFileSync(resolve("src/lib/marketData.ts"), "utf8");
  const packScanSrc = readFileSync(resolve("backend/services/market-data/nifty500-pack-scan.ts"), "utf8");
  const universeRouteSrc = readFileSync(resolve("app/api/strategy/universe/route.ts"), "utf8");

  // Isolate RAM guard & packed shard architecture contracts
  assert.match(marketDataSrc, /L1_MAX_ENTRIES = IS_WORKERS_ISOLATE \? 40 : 650/);
  assert.match(marketDataSrc, /NIFTY500_SHORT_SHARDS = 5/);
  assert.match(marketDataSrc, /NIFTY500_FULL_SHARDS = 10/);
  assert.match(marketDataSrc, /export async function rebuildNifty500PackShard/);
  assert.match(packScanSrc, /export async function evaluateNifty500PackedScan/);
  assert.match(universeRouteSrc, /action === "rebuild-packs"/);

  // Verify the 10 active Yahoo-verified NSE replacements are present in NIFTY_500_UNIVERSE
  for (const sym of ["LTM", "WAAREEENER", "VRLLOG", "HYUNDAI", "COHANCE", "RPTECH", "HEXT", "SWANCORP", "ABREL", "EMBDL"]) {
    assert.ok(nifty500Mod.NIFTY_500_BY_ID.has(`NSE:${sym}`), `Expected verified active constituent NSE:${sym}`);
  }

  // Real SQLite round-trip against production 0022 DDL for both short (5 shards) and full (10 shards) packs
  const ddl = readFileSync(resolve(d1MigrationsDir, "0022_market_data_cache.sql"), "utf8");
  const db = new DatabaseSync(":memory:");
  db.exec(ddl);
  const scanMod = await load("backend/engines/scan.ts");

  const makeBars = (count, slope) =>
    Array.from({ length: count }, (_, idx) => {
      const close = Math.round((100 + idx * slope) * 100) / 100;
      const day = String((idx % 28) + 1).padStart(2, "0");
      const month = String((Math.floor(idx / 28) % 12) + 1).padStart(2, "0");
      const year = idx < 200 ? "2025" : "2026";
      return [`${year}-${month}-${day}`, close, 150000];
    });

  const insert = db.prepare(
    "INSERT OR REPLACE INTO market_data_cache (cache_key, kind, symbol, payload, updated_at) VALUES (?, 'ohlcv', ?, ?, ?)",
  );
  const now = Date.now();
  // Seed 5 short shards (100 stocks each = 500 stocks, 80 bars) + 10 full shards (50 stocks each = 500 stocks, 220 bars)
  for (let s = 0; s < 5; s++) {
    const stocks = {};
    for (let j = 0; j < 100; j++) {
      const idx = s * 100 + j;
      const id = nifty500Mod.NIFTY_500_IDS[idx];
      stocks[id] = makeBars(80, idx % 2 === 0 ? 0.6 : -0.2);
    }
    const payload = JSON.stringify({ v: 2, provider: "indianapi", hasOhlc: false, tier: "short", shard: s, updatedAt: now, stocks });
    assert.ok(
      new TextEncoder().encode(payload).byteLength < 600_000,
      `Short shard ${s} must stay compact (<600 KB), got ${payload.length}`,
    );
    insert.run(`indianapi:nifty500_pack_short:${s}`, `INDIANAPI_PACK_SHORT_${s}`, payload, now);
  }
  for (let s = 0; s < 10; s++) {
    const stocks = {};
    for (let j = 0; j < 50; j++) {
      const idx = s * 50 + j;
      const id = nifty500Mod.NIFTY_500_IDS[idx];
      stocks[id] = makeBars(220, idx % 2 === 0 ? 0.6 : -0.1);
    }
    const payload = JSON.stringify({ v: 2, provider: "indianapi", hasOhlc: false, tier: "full", shard: s, updatedAt: now, stocks });
    assert.ok(
      new TextEncoder().encode(payload).byteLength < 900_000,
      `Full shard ${s} must stay under D1 1MB row limit, got ${payload.length}`,
    );
    insert.run(`indianapi:nifty500_pack_full:${s}`, `INDIANAPI_PACK_FULL_${s}`, payload, now);
  }

  // Stream-evaluate 1 short rule (EMA 20) + 1 full rule (SMA 200) across all 500 packed IndianAPI close+volume stocks
  const emaRule = scanMod.compileFormula("close > ema(close, 20)");
  const sma200Rule = scanMod.compileFormula("close > sma(close, 200)");
  assert.ok(scanMod.requiredScanBars(emaRule.ast) <= 60);
  assert.ok(scanMod.requiredScanBars(sma200Rule.ast) > 60);

  let shortMatches = 0;
  let shortEligible = 0;
  for (let s = 0; s < 5; s++) {
    const row = db
      .prepare("SELECT payload FROM market_data_cache WHERE cache_key = ?")
      .get(`indianapi:nifty500_pack_short:${s}`);
    const parsed = JSON.parse(row.payload);
    const ds = Object.entries(parsed.stocks).map(([instrumentId, tuples]) => ({
      instrumentId,
      currency: "INR",
      source: "IndianAPI · Nifty 500",
      frequency: "DAILY",
      permitted: true,
      observations: tuples.map((t) => ({
        eventAt: `${t[0]}T10:00:00.000Z`,
        knownAt: new Date(now).toISOString(),
        open: null,
        high: null,
        low: null,
        close: t[1],
        volume: t[2],
      })),
    }));
    const rep = scanMod.evaluateScan(emaRule, ds, new Date(now).toISOString());
    shortMatches += rep.matches;
    shortEligible += rep.eligible;
  }
  assert.equal(shortEligible, 500);
  assert.equal(shortMatches, 250);

  let fullMatches = 0;
  let fullEligible = 0;
  for (let s = 0; s < 10; s++) {
    const row = db
      .prepare("SELECT payload FROM market_data_cache WHERE cache_key = ?")
      .get(`indianapi:nifty500_pack_full:${s}`);
    const parsed = JSON.parse(row.payload);
    const ds = Object.entries(parsed.stocks).map(([instrumentId, tuples]) => ({
      instrumentId,
      currency: "INR",
      source: "IndianAPI · Nifty 500",
      frequency: "DAILY",
      permitted: true,
      observations: tuples.map((t) => ({
        eventAt: `${t[0]}T10:00:00.000Z`,
        knownAt: new Date(now).toISOString(),
        open: null,
        high: null,
        low: null,
        close: t[1],
        volume: t[2],
      })),
    }));
    const rep = scanMod.evaluateScan(sma200Rule, ds, new Date(now).toISOString());
    fullMatches += rep.matches;
    fullEligible += rep.eligible;
  }
  assert.equal(fullEligible, 500);
  assert.equal(fullMatches, 250);
  db.close();
});
