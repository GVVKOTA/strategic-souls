/**
 * Strategic Souls — Ultimate Launch Super Prompt Regression Tests.
 * Verifies exact EMA breadth parity, volume fallback, canonical COMEX/NSE registry,
 * 50-stock Nifty 50 scan universe, root CSS & history/flicker fixes, and dead-code cleanup.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import ts from "typescript";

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

const scanMod = await load("backend/engines/scan.ts");
const retentionMod = await load("backend/services/research/scan-retention.ts");
const nineCardTypes = await load("backend/services/market-data/nine-card-types.ts");
const registryMod = await load("backend/services/market-data/instrument-registry.ts");

function buildSeries(closes, volumes) {
  const start = Date.parse("2026-09-01T10:00:00Z");
  return closes.map((c, idx) => {
    const iso = new Date(start + idx * 86_400_000).toISOString();
    return {
      eventAt: iso,
      knownAt: iso,
      open: c,
      high: c * 1.01,
      low: c * 0.99,
      close: c,
      volume: volumes ? volumes[idx] : 1_000_000,
    };
  });
}

test("Soul Scan breadth metrics: exact unrounded aboveEma20 parity & Up/Down/Flat sum", () => {
  const flatCloses = Array(20).fill(100);
  flatCloses.push(100.001);
  const flatMoveCloses = Array(21).fill(200);
  const downCloses = [...Array(20).fill(150), 148];

  const datasets = [
    {
      instrumentId: "NSE:BORDER",
      source: "Test",
      permitted: true,
      observations: buildSeries(flatCloses),
    },
    {
      instrumentId: "NSE:FLAT",
      source: "Test",
      permitted: true,
      observations: buildSeries(flatMoveCloses),
    },
    {
      instrumentId: "NSE:DOWN",
      source: "Test",
      permitted: true,
      observations: buildSeries(downCloses),
    },
  ];
  const rule = scanMod.compileFormula("close > ema(close, 20)");
  const report = scanMod.evaluateScan(rule, datasets, "2026-12-24T12:00:00.000Z");

  assert.equal(report.matches, 1);
  const border = report.results.find((r) => r.instrumentId === "NSE:BORDER");
  assert.equal(border?.status, "PASS");
  assert.equal(border?.metrics?.aboveEma20, 1, "aboveEma20 must match unrounded close > ema20");
  assert.equal(border?.metrics?.changeDirection, 1);

  const flat = report.results.find((r) => r.instrumentId === "NSE:FLAT");
  assert.equal(flat?.metrics?.changeDirection, 0);
  assert.equal(flat?.metrics?.aboveEma20, 0);

  const down = report.results.find((r) => r.instrumentId === "NSE:DOWN");
  assert.equal(down?.metrics?.changeDirection, -1);
  assert.equal(down?.metrics?.aboveEma20, 0);

  const aboveCount = report.results.filter((r) => r.metrics?.aboveEma20 === 1).length;
  assert.equal(aboveCount, report.matches, "Above EMA20 breadth count must equal close > ema(close, 20) matches");
});

test("Soul Scan volume fallback: final zero-volume bar falls back to recent positive volume", () => {
  const closes = Array.from({ length: 25 }, (_, i) => 500 + i);
  const volumes = Array.from({ length: 25 }, (_, i) => (i === 24 ? 0 : 2_000_000));
  const report = scanMod.evaluateScan(
    scanMod.compileFormula("close > 0"),
    [
      {
        instrumentId: "NSE:POWERGRID",
        source: "Test",
        permitted: true,
        observations: buildSeries(closes, volumes),
      },
    ],
    "2026-12-24T12:00:00.000Z",
  );
  const m = report.results[0]?.metrics;
  assert.equal(m?.volume, 2_000_000);
  assert.equal(m?.volRatio, 1);
});

test("Canonical registry, MCX INR commodities & Nifty 500 universe", () => {
  assert.ok(nineCardTypes.DEFAULT_EIGHT_CARD_IDS.includes("MCX:GOLD"));
  assert.ok(nineCardTypes.DEFAULT_EIGHT_CARD_IDS.includes("MCX:SILVER"));
  assert.ok(nineCardTypes.DEFAULT_EIGHT_CARD_IDS.includes("MCX:CRUDEOIL"));
  assert.equal(registryMod.registryInstrument("COMEX:GOLD")?.id, "MCX:GOLD");
  assert.equal(registryMod.registryInstrument("COMEX:SILVER")?.id, "MCX:SILVER");
  assert.equal(registryMod.registryInstrument("GLOBAL:CL")?.id, "MCX:CRUDEOIL");
  assert.equal(registryMod.registryInstrument("NSE:TATAMOTORS")?.id, "NSE:TMPV");
  assert.ok(registryMod.X2_INSTRUMENTS.some((i) => i.id === "NSE:NIFTYMIDCAP50"));
  assert.equal(
    registryMod.searchCanonicalInstruments("GOLD", registryMod.X2_INSTRUMENTS, { limit: 3 })[0]?.id,
    "MCX:GOLD",
  );
  assert.equal(
    registryMod.searchCanonicalInstruments("CRUDEOIL", registryMod.X2_INSTRUMENTS, { limit: 3 })[0]?.id,
    "MCX:CRUDEOIL",
  );

  const marketDataSrc = readFileSync("src/lib/marketData.ts", "utf8");
  assert.match(marketDataSrc, /NIFTY_500_UNIVERSE/);
  assert.match(marketDataSrc, /NIFTY_500_IDS/);
  assert.match(marketDataSrc, /"MCX:GOLD"/);
  assert.match(marketDataSrc, /"MCX:SILVER"/);
  assert.match(marketDataSrc, /"MCX:CRUDEOIL"/);

  const migrated = nineCardTypes.reconcileGlobalMarketIds([
    "NSE:NIFTY",
    "BSE:SENSEX",
    "NSE:BANKNIFTY",
    "NSE:NIFTYMIDCAP100",
    "COMEX:GOLD",
    "COMEX:SILVER",
    "GLOBAL:CL",
    "ECB:USDINR",
  ]);
  assert.deepEqual([...migrated], [...nineCardTypes.DEFAULT_EIGHT_CARD_IDS]);
});

test("Root-cause fixes, design tokens, and dead-code removal invariants", () => {
  assert.equal(existsSync("app/api/x1/markets/route.ts"), false, "Dead /api/x1/markets route must be deleted");

  const css = readFileSync("frontend/styles/visual-excellence.css", "utf8");
  assert.match(css, /input\[type="checkbox"\]/);
  assert.match(css, /\.x2-negate/);
  assert.match(css, /\.x6-comm-tabs/);
  assert.match(css, /\.ve-graveyard-fullwidth/);
  assert.match(css, /\.ve-market-pulse/);
  assert.match(css, /\.ve-featured-chip/);
  assert.match(css, /\.ve-watchlist-quick-list/);
  assert.match(css, /#0B0C0E/i);
  assert.match(css, /#131518/i);

  for (const file of [
    "frontend/components/workspace/workspace.tsx",
    "frontend/features/community/research-network-shell.tsx",
    "frontend/features/community/social-workspace.tsx",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /window\.history\.back\(/, `${file} must not call window.history.back()`);
  }

  const cal = readFileSync("frontend/features/global/economic-calendar.tsx", "utf8");
  assert.doesNotMatch(cal, /Schedules verified/i);

  const lab = readFileSync("frontend/features/strategy/formula-lab.tsx", "utf8");
  assert.match(lab, /Does not infer\s+splits/);
  assert.match(lab, /"Implied Volatility"/);
  assert.match(lab, /"Historical Investment"/);

  assert.equal(
    retentionMod.isRetainableRawDataset({
      instrumentId: "NSE:RELIANCE",
      source: "IndianAPI daily history",
      permitted: true,
      observations: [],
    }),
    false,
    "Shared IndianAPI history must not bloat D1 x1_scans snapshots past compactness cap",
  );
  assert.equal(
    retentionMod.isRetainableRawDataset({
      instrumentId: "ECB:USDINR",
      source: "ECB daily reference",
      permitted: true,
      observations: [],
    }),
    true,
    "Official ECB reference datasets remain retainable",
  );
  assert.equal(
    retentionMod.isRetainableRawDataset({
      instrumentId: "CSV:CUSTOM",
      source: "Private CSV upload",
      permitted: true,
      observations: [],
    }),
    true,
    "Private CSV uploads remain retainable",
  );
});
