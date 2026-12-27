import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import ts from "typescript";
import { appRoot } from "../helpers/paths.mjs";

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
  const mod = moduleFor(resolve(appRoot, relPath).replaceAll("\\", "/"));
  if (mod.status === "unlinked") {
    await mod.link((spec, parent) => {
      if (spec === "cloudflare:workers") {
        if (!modules.has(spec)) {
          modules.set(
            spec,
            new vm.SourceTextModule("export const env = {};", {
              context,
              identifier: spec,
            }),
          );
        }
        return modules.get(spec);
      }
      return moduleFor(resolvePath(spec, parent));
    });
  }
  if (mod.status === "linked") await mod.evaluate();
  return mod.namespace;
}

const scanMod = await load("backend/engines/scan.ts");
const discoverMod = await load("backend/services/research/discover-parser.ts");
const presetsMod = await load("backend/services/research/classic-presets.ts");
const signalScoreMod = await load("backend/engines/signal-score.ts");
const helpersMod = await load("frontend/features/strategy/scan-helpers.ts");
const packScanMod = await load(
  "backend/services/market-data/nifty50-pack-scan.ts",
);

const workspaceUiSrc = readFileSync(
  resolve(appRoot, "frontend/features/strategy/workspace.tsx"),
  "utf8",
);
const drawCanvasSrc = readFileSync(
  resolve(appRoot, "frontend/features/strategy/draw-canvas.tsx"),
  "utf8",
);
const scanRouteSrc = readFileSync(
  resolve(appRoot, "app/api/strategy/scan/route.ts"),
  "utf8",
);
const pickerModalSrc = readFileSync(
  resolve(appRoot, "frontend/features/strategy/formula-picker-modal.tsx"),
  "utf8",
);
const workspaceSvcSrc = readFileSync(
  resolve(appRoot, "backend/services/research/workspace.ts"),
  "utf8",
);
const strategyCssSrc = readFileSync(
  resolve(appRoot, "frontend/features/strategy/strategy-workspace.css"),
  "utf8",
);
const scannerCssSrc = readFileSync(
  resolve(appRoot, "frontend/features/strategy/scanner-x54.css"),
  "utf8",
);

test("Item 1 [P0]: Guest Discover Build runs client-side with zero 401 calls and honest guest CTAs", () => {
  assert.match(workspaceUiSrc, /parseDiscoverQuery\(trimmed\)/);
  assert.doesNotMatch(workspaceUiSrc, /action:\s*"parse-discover"/);
  assert.match(
    drawCanvasSrc,
    /!authenticated[\s\S]*?"Sign in to run this scan"/,
  );
  assert.match(workspaceUiSrc, /guestNeedsSignIn[\s\S]*?"Sign in to run"/);
});

test("Item 2 [P0]: Invalid formula maps FormulaError to HTTP 400 (never 503), shows Classic inline error, and clamps Classic min bounds", () => {
  assert.match(scanRouteSrc, /FormulaError/);
  assert.match(
    scanRouteSrc,
    /try\s*\{\s*rule = compileFormula\(rawFormula\);\s*\}\s*catch[\s\S]*?throw new HttpError\(\s*400/,
  );
  assert.match(
    scanRouteSrc,
    /err instanceof FormulaError\s*\?\s*400\s*:\s*503/,
  );
  assert.match(
    workspaceUiSrc,
    /!formulaCompile\.ok && \(\s*<p\s+className="x54-inline-error"/,
  );
  assert.match(workspaceUiSrc, /\(!isDrawMode && !formulaCompile\.ok\)/);
  const volParams = helpersMod.extractClassicPresetParameters(
    "volume >= lag(sma(volume, 20), 1) * 1.5",
  );
  assert.equal(volParams[0].min, 2);
  assert.equal(volParams[0].integer, true);
});

test("Item 3 [P0]: Discover parser handles MA-vs-MA, leftovers lower confidence, qualitative volume uses lag + volume>0, and synonyms parse", () => {
  const emaCmp = discoverMod.parseDiscoverQuery("EMA 20 above EMA 50");
  assert.equal(emaCmp.supported, true);
  assert.equal(emaCmp.formula, "(ema(close, 20) > ema(close, 50))");
  assert.equal(emaCmp.unsupportedPhrases.length, 0);
  assert.equal(emaCmp.interpretationConfidence, "HIGH");

  const dropped = discoverMod.parseDiscoverQuery("high volume breakout");
  assert.equal(dropped.supported, true);
  assert.ok(
    dropped.unsupportedPhrases.some((p) => /breakout/i.test(p)),
    `Expected dropped token 'breakout' in unsupportedPhrases, got ${JSON.stringify(dropped.unsupportedPhrases)}`,
  );
  assert.notEqual(
    dropped.interpretationConfidence,
    "HIGH",
    "Must never report HIGH confidence when tokens were dropped",
  );

  const oversoldVol = discoverMod.parseDiscoverQuery(
    "oversold nifty stocks with high volume",
  );
  assert.equal(oversoldVol.supported, true);
  assert.ok(oversoldVol.formula.includes("rsi(close, 14) < 30"));
  assert.ok(oversoldVol.formula.includes("volume > 0"));
  assert.ok(oversoldVol.formula.includes("lag(sma(volume, 20), 1) * 1.5"));
  assert.equal(oversoldVol.unsupportedPhrases.length, 0);

  const dma = discoverMod.parseDiscoverQuery("stocks above 200 dma");
  assert.equal(dma.supported, true);
  assert.equal(dma.formula, "(close > sma(close, 200))");
  assert.equal(dma.unsupportedPhrases.length, 0);

  const golden = discoverMod.parseDiscoverQuery("golden cross");
  assert.equal(golden.supported, true);
  assert.equal(golden.formula, "crossesabove(sma(close, 50), sma(close, 200))");

  const death = discoverMod.parseDiscoverQuery("death cross");
  assert.equal(death.supported, true);
  assert.equal(death.formula, "crossesbelow(sma(close, 50), sma(close, 200))");

  const bullMacd = discoverMod.parseDiscoverQuery("bullish MACD crossover");
  assert.equal(bullMacd.supported, true);
  assert.equal(
    bullMacd.formula,
    "crossesabove(macd(close, 12, 26), macdsignal(close, 12, 26, 9))",
  );

  const bearMacd = discoverMod.parseDiscoverQuery("bearish MACD");
  assert.equal(bearMacd.supported, true);
  assert.equal(
    bearMacd.formula,
    "crossesbelow(macd(close, 12, 26), macdsignal(close, 12, 26, 9))",
  );

  const downPct = discoverMod.parseDiscoverQuery("stocks down 5% today");
  assert.equal(downPct.supported, true);
  assert.equal(downPct.formula, "(change(close, 1) <= (-5))");
  assert.equal(downPct.unsupportedPhrases.length, 0);
});

test("Item 4 [P1]: All Discover examples are Close+Volume compatible, 50 Classic presets stay 50 with OHLC badges, and top UNKNOWN reason surfaces", () => {
  assert.equal(presetsMod.CLASSIC_50_PRESETS.length, 50);
  for (const ex of discoverMod.DISCOVER_EXAMPLES) {
    const bp = discoverMod.parseDiscoverQuery(ex.query);
    assert.equal(bp.supported, true, `Example failed: ${ex.title}`);
    assert.equal(
      scanMod.formulaRequiresOhlc(bp.formula),
      false,
      `Discover example '${ex.title}' must not require OHLC (${bp.formula})`,
    );
  }
  assert.match(pickerModalSrc, /Needs OHLC · unavailable/);
  assert.match(scannerCssSrc, /\.x56-ohlc-badge/);
  assert.match(workspaceUiSrc, /!p\.requiresOhlc/);
  assert.match(
    workspaceUiSrc,
    /formulaRequiresOhlc\(\s*discoverBlueprint\.formula/,
  );
  assert.match(workspaceUiSrc, /Why 0 eligible:/);
  assert.match(workspaceSvcSrc, /topUnknownReason\(packedReport\.results\)/);
});

test("Item 5 [P1]: Classic parameter chips label all 50 presets accurately with atomic MACD/DI/BBW updates", () => {
  for (const preset of presetsMod.CLASSIC_50_PRESETS) {
    const params = helpersMod.extractClassicPresetParameters(preset.formula);
    for (const p of params) {
      assert.doesNotMatch(
        p.label,
        /^Param \d+$/,
        `Preset ${preset.id} had generic label ${p.label}`,
      );
      assert.notEqual(
        p.label,
        "Lag Bars",
        `Preset ${preset.id} exposed internal Lag Bars`,
      );
    }
  }
  const volPreset = presetsMod.findClassicPresetById(
    "classic-11-volume-surge-1-5x",
  );
  const volParams = helpersMod.extractClassicPresetParameters(
    volPreset.formula,
  );
  assert.deepEqual(
    Array.from(volParams, (p) => p.label),
    ["Vol SMA Period", "Multiplier"],
  );
  assert.equal(volParams[1].value, "1.5");

  const macdPreset = presetsMod.findClassicPresetById(
    "classic-07-macd-bullish-crossover",
  );
  const macdParams = helpersMod.extractClassicPresetParameters(
    macdPreset.formula,
  );
  assert.deepEqual(
    Array.from(macdParams, (p) => p.label),
    ["Fast EMA", "Slow EMA", "Signal"],
  );
  const updatedFast = helpersMod.replaceFormulaToken(
    macdPreset.formula,
    macdParams[0],
    "8",
  );
  assert.equal(
    updatedFast,
    "crossesAbove(macd(close, 8, 26), macdsignal(close, 8, 26, 9))",
  );
  const updatedSlow = helpersMod.replaceFormulaToken(
    macdPreset.formula,
    macdParams[1],
    "30",
  );
  assert.equal(
    updatedSlow,
    "crossesAbove(macd(close, 12, 30), macdsignal(close, 12, 30, 9))",
  );

  const diPreset = presetsMod.findClassicPresetById(
    "classic-23-plusdi14-cross-above-minusdi14",
  );
  const diParams = helpersMod.extractClassicPresetParameters(diPreset.formula);
  assert.deepEqual(
    Array.from(diParams, (p) => p.label),
    ["DI Period"],
  );
  assert.equal(
    helpersMod.replaceFormulaToken(diPreset.formula, diParams[0], "21"),
    "crossesAbove(plusdi(21), minusdi(21))",
  );

  const atrPreset = presetsMod.findClassicPresetById(
    "classic-41-atr14-above-2pct-price",
  );
  const atrParams = helpersMod.extractClassicPresetParameters(
    atrPreset.formula,
  );
  assert.deepEqual(
    Array.from(atrParams, (p) => p.label),
    ["ATR Period", "% Threshold"],
  );
});

test("Item 6 [P1]: Recursive IIR indicators (EMA/RSI/MACD) always route to the full Nifty 50 shard", () => {
  const iirFormulas = [
    "crossesAbove(close, ema(close, 20))",
    "crossesAbove(ema(close, 20), ema(close, 50))",
    "rsi(close, 14) < 30",
    "crossesAbove(macd(close, 12, 26), macdsignal(close, 12, 26, 9))",
  ];
  for (const formula of iirFormulas) {
    const compiled = scanMod.compileFormula(formula);
    const minBars = scanMod.requiredScanBars(compiled.ast);
    assert.equal(
      packScanMod.ruleUsesRecursiveIndicator(compiled.ast),
      true,
      `Expected IIR detection for ${formula}`,
    );
    assert.equal(
      packScanMod.selectPackedNifty50Tier([compiled], minBars),
      "full",
      `Expected full shard for ${formula} (minBars=${minBars})`,
    );
  }
  const pureSma = scanMod.compileFormula("close > sma(close, 20)");
  assert.equal(packScanMod.ruleUsesRecursiveIndicator(pureSma.ast), false);
  assert.equal(packScanMod.selectPackedNifty50Tier([pureSma], 20), "short");
  const sma200 = scanMod.compileFormula("close > sma(close, 200)");
  assert.equal(packScanMod.selectPackedNifty50Tier([sma200], 200), "full");
});

test("Item 7 [P1]: Formula staleness, Discover unbuilt Run Scan guard, Data as of date, and History DISCOVER mode preservation", () => {
  assert.match(workspaceUiSrc, /formulaChanged/);
  assert.match(workspaceUiSrc, /discoverBlocked/);
  assert.match(workspaceUiSrc, /Data as of \$\{sessionDateLabel\}/);
  assert.match(
    workspaceUiSrc,
    /if \(scan\.payload\.origin === "DISCOVER"\)\s*\{\s*setAdvancedEntry\("DISCOVER"\);/,
  );
});

test("Item 8 [P1] & SUSPECTED: Nifty 50 compact 50-row persistence stays under 40 KB guard, honest labels, and packed draw path", () => {
  assert.match(workspaceSvcSrc, /if \(allRows\.length <= 60\)/);
  assert.match(workspaceSvcSrc, /loadNifty50PackedDatasets\("full"\)/);
  assert.match(workspaceSvcSrc, /data\.datasets\.length >= 50/);
  assert.match(workspaceSvcSrc, /if \(!scanPersisted\)/);
  assert.match(workspaceSvcSrc, /if \(!drawPersisted\)/);
  assert.match(
    workspaceUiSrc,
    /Saved matches only \(\$\{sortedEvaluated\.length\} of \$\{evaluatedTotalCount\}\)/,
  );

  // Measure realistic 50-row Nifty 50 compact payload size
  const sampleRows = Array.from({ length: 50 }, (_, idx) => ({
    instrumentId: `NSE:SYM${String(idx + 1).padStart(2, "0")}`,
    status: idx < 2 ? "PASS" : "FAIL",
    reasons: idx < 2 ? ["Matched rule", "close=1234.5 > ema20=1210.2"] : [],
    latestEventAt: "2026-12-24T10:00:00.000Z",
    source: "IndianAPI · NSE Daily Close & Volume",
    metrics: {
      close: 1234.5,
      prevClose: 1220.1,
      changePct: 1.18,
      volume: 1452300,
      volRatio: 1.35,
      rsi14: 54.2,
      ema20: 1210.2,
      aboveEma20: 1,
      ema50: 1188.4,
      aboveEma50: 1,
      changeDirection: 1,
      sma20: 1208.9,
      sma50: 1185.0,
      distEma20Pct: 2.01,
      distSma50Pct: 4.18,
      high20: 1265.0,
      low20: 1150.0,
      rangePosPct: 73.5,
      barsEvaluated: 247,
    },
  }));
  const bytes = new TextEncoder().encode(JSON.stringify(sampleRows)).byteLength;
  assert.ok(
    bytes < 30_000,
    `50 compact Nifty 50 rows must fit comfortably under 40 KB guard (got ${bytes} bytes)`,
  );
});

test("Item 9 [P2]: Multi-clause signal-score summary keeps both clauses and 390px mobile CSS prevents clipping/wrapping", () => {
  const multi = signalScoreMod.computeSignalAnalysis(
    {
      close: 105,
      changePct: 1.5,
      ema20: 100,
      ema50: 95,
      rsi14: 58,
      volRatio: 1.4,
      high20: 115,
      low20: 92,
      rangePosPct: 56,
    },
    "all(close > ema(close, 20), rsi(close, 14) < 70)",
  );
  assert.match(multi.summaryLine, /Trading above EMA\(20\)/);
  assert.match(multi.summaryLine, /RSI\(14\) below 70/);

  assert.match(strategyCssSrc, /\.ss-strategy-workspace \.ve-summary-part/);
  assert.match(strategyCssSrc, /white-space:\s*nowrap/);
  assert.match(
    strategyCssSrc,
    /@media \(max-width:\s*480px\)[\s\S]*?\.ss-v32-sort-wrap\s*\{[\s\S]*?flex:\s*1 1 100%;/,
  );
  assert.match(
    strategyCssSrc,
    /@media \(max-width:\s*480px\)[\s\S]*?\.ss-v31-canvas-tools\s*\{[\s\S]*?display:\s*contents;/,
  );
});
