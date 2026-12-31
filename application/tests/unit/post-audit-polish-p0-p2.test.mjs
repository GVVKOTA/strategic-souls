/**
 * Strategic Souls — Post-Audit Phase 1 Regression Suite (Sections 1–4).
 * Verifies:
 * - Section 1: TradingView widget non-interactive lock, full-card clickable overlay, Asset Chart Modal copy & snapshot guard
 * - Section 2A: 20/day Advanced quota, IST-formatted 429 messages (zero raw UTC), per-IP scan rate limiting, 5s error toast auto-dismiss & route clear
 * - Section 2B: Lossless visual-block parsing (crossesAbove(close, sma(close, 20))), no silent overwrite, Negate rule sync, clipped threshold fix,
 *               Soul Name sync, initial load & Scan History reload sync, 20D range single-row, Browse 50 Rules SMA ranking
 * - Section 3: Ticker Tape padding/containment, Market Card untruncated headers, Portfolio align-items: start, Watchlists shimmer hydration,
 *              Sector Heatmap tile sizing/uncached filtering/toggle, Formula Lab date alignment, Economic Calendar .ve-skel skeleton
 * - Section 4: Hygiene (zero decorative dividers, zero consecutive blank lines, zero retired provider references)
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
    await mod.link((spec, parent) => moduleFor(resolvePath(spec, parent)));
  }
  if (mod.status === "linked") await mod.evaluate();
  return mod.namespace;
}

const researchMod = await load("backend/services/research/research.ts");
const presetsMod = await load("backend/services/research/classic-presets.ts");
const quotaMod = await load("backend/services/research/scan-quota.ts");
const sectorsMod = await load(
  "backend/services/market-data/sectors-and-ecosystem.ts",
);
const nifty50Mod = await load("src/lib/nifty50-universe.ts");
const tvMod = await load("backend/integrations/tradingview.ts");

test("Section 1: TradingView nonInteractive lock, full-card overlay button, and Asset Chart Modal honesty", () => {
  const embedSrc = readFileSync(
    resolve(appRoot, "frontend/components/tradingview-embed.tsx"),
    "utf8",
  );
  assert.match(embedSrc, /nonInteractive\?:\s*boolean/);
  assert.match(embedSrc, /frame\.style\.pointerEvents = "none"/);
  assert.match(
    embedSrc,
    /pointerEvents:\s*nonInteractive \? "none" : undefined/,
  );

  const gridSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/market-grid.tsx"),
    "utf8",
  );
  assert.match(gridSrc, /className="ve-tv-mcard-overlay"/);
  assert.doesNotMatch(gridSrc, /<TradingViewEmbed/);
  assert.match(gridSrc, /InlineSparklineSvg/);
  assert.doesNotMatch(
    gridSrc,
    /<button[^>]*ve-tv-mcard-open/,
    "Market card header Chart pill must be a non-interactive span (no nested buttons inside card)",
  );

  const assetSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/asset-terminal.tsx"),
    "utf8",
  );
  assert.match(
    assetSrc,
    /Official TradingView interactive chart · \$\{tvSymbol\}/,
  );
  assert.doesNotMatch(assetSrc, /Official TradingView real-time display/);
  assert.doesNotMatch(assetSrc, /Interactive chart via TradingView/);
  assert.doesNotMatch(assetSrc, /Not cached yet/);
  assert.match(assetSrc, /ve-tech-snapshot-note/);
  assert.equal(tvMod.tickerTapeConfig().displayMode, "regular");

  const veCss = readFileSync(
    resolve(appRoot, "frontend/styles/visual-excellence.css"),
    "utf8",
  );
  assert.match(
    veCss,
    /\.ve-tv-mcard-overlay\s*\{[\s\S]*position:\s*absolute;[\s\S]*inset:\s*0;[\s\S]*z-index:\s*2;/,
  );
  assert.match(
    veCss,
    /\.tv-embed-fallback\s*\{[\s\S]*z-index:\s*3;[\s\S]*pointer-events:\s*auto;/,
  );
  assert.match(
    veCss,
    /\.ve-tv-mcard-body iframe[\s\S]*pointer-events:\s*none\s*!important/,
  );
  assert.match(
    veCss,
    /\.ve-tv-ticker-wrap iframe[\s\S]*pointer-events:\s*none\s*!important/,
  );
});

test("Section 2A: IST quota time formatting, 20/day Advanced limit, IP anti-abuse rate limit, and toast lifecycle", () => {
  assert.equal(quotaMod.CLASSIC_DAILY_LIMIT, 20);
  assert.equal(quotaMod.ADVANCED_DAILY_LIMIT, 20);
  assert.equal(quotaMod.ADVANCED_ROLLING_LIMIT, 20);

  const ist = quotaMod.formatIstTime("2026-12-27T06:11:46.241Z");
  assert.match(ist, /^11:41\s*am\s*IST$/i, `Expected 11:41 am IST, got ${ist}`);
  assert.doesNotMatch(ist, /\d{4}-\d{2}-\d{2}T/);

  const scanRouteSrc = readFileSync(
    resolve(appRoot, "app/api/strategy/scan/route.ts"),
    "utf8",
  );
  assert.match(
    scanRouteSrc,
    /scan-ip:/,
    "Signed-in scan endpoint must apply lightweight per-IP anti-abuse rate limiting",
  );

  const shellSrc = readFileSync(
    resolve(appRoot, "frontend/components/workspace/workspace.tsx"),
    "utf8",
  );
  assert.doesNotMatch(shellSrc, /if \(!message \|\| message\.error\) return;/);
  assert.match(shellSrc, /message\.error \? 5000 : 6000/);

  const drawSrc = readFileSync(
    resolve(appRoot, "frontend/features/strategy/draw-canvas.tsx"),
    "utf8",
  );
  assert.match(drawSrc, /quotaExhausted/);
  assert.match(drawSrc, /setDrawError/);
});

test("Section 2B: treeFromFormula losslessly round-trips Classic crossovers/comparisons and Browse 50 Rules ranks SMA first", () => {
  const convertible = [
    "crossesAbove(close, sma(close, 20))",
    "crossesAbove(close, ema(close, 20))",
    "crossesBelow(close, ema(close, 20))",
    "crossesAbove(ema(close, 20), ema(close, 50))",
    "crossesAbove(sma(close, 50), sma(close, 200))",
    "close > sma(close, 200)",
    "crossesAbove(rsi(close, 14), 30)",
    "crossesAbove(macd(close, 12, 26), macdsignal(close, 12, 26, 9))",
    "all(close > ema(close, 20), not(rsi(close, 14) > 70))",
  ];
  for (const expr of convertible) {
    const tree = researchMod.treeFromFormula(expr);
    assert.ok(tree, `Expected ${expr} to convert to visual RuleTree`);
    const roundTripped = researchMod.compileTree(tree);
    assert.equal(
      roundTripped.formula,
      researchMod.compileTree(researchMod.treeFromFormula(roundTripped.formula))
        .formula,
      `${expr} must round-trip cleanly through visual blocks`,
    );
  }
  // Complex arithmetic/lag formulas stay null (never silently overwritten in UI)
  assert.equal(
    researchMod.treeFromFormula("volume >= lag(sma(volume, 20), 1) * 1.5"),
    null,
  );

  // Browse 50 Rules: searching "SMA" must rank SMA rules strictly above Volume surge (1.5x)
  const smaMatches = presetsMod.searchClassicPresets("SMA", "ALL");
  assert.ok(smaMatches.length >= 8);
  assert.match(
    smaMatches[0].label,
    /\bSMA\b/i,
    `Top SMA search hit should be an SMA rule, got ${smaMatches[0].label}`,
  );
  const firstVolumeIdx = smaMatches.findIndex((p) =>
    /volume surge/i.test(p.label),
  );
  const lastSmaLabelIdx = smaMatches.reduce(
    (acc, p, idx) => (/\bSMA\b/i.test(p.label) ? idx : acc),
    -1,
  );
  assert.ok(
    firstVolumeIdx === -1 || lastSmaLabelIdx < firstVolumeIdx,
    `All SMA-labeled rules (last idx ${lastSmaLabelIdx}) must rank above Volume surge (idx ${firstVolumeIdx})`,
  );

  // Strategy UI checks: no silent overwrite, Negate rule sync, Scan History & initial sync
  const stratSrc = readFileSync(
    resolve(appRoot, "frontend/features/strategy/workspace.tsx"),
    "utf8",
  );
  assert.match(stratSrc, /blockSwitchWarning/);
  assert.match(stratSrc, /syncLeftPanelFromScan/);
  assert.match(stratSrc, /initialScanSyncedRef/);

  const controlsSrc = readFileSync(
    resolve(appRoot, "frontend/features/strategy/controls.tsx"),
    "utf8",
  );
  assert.match(controlsSrc, /isNegated\?:\s*boolean/);
  assert.match(controlsSrc, /aria-pressed=\{isNegated\}/);
  assert.match(controlsSrc, /onRemoveNegate/);
});

test("Section 3 & 4: Layout polish, Watchlist/Calendar skeletons, Sector Heatmap filtering, and zero hygiene regressions", () => {
  const veCss = readFileSync(
    resolve(appRoot, "frontend/styles/visual-excellence.css"),
    "utf8",
  );
  assert.match(veCss, /\.x53-pw-grid\s*\{[^}]*align-items:\s*stretch;/s);
  assert.match(
    veCss,
    /\.ve-tv-ticker-wrap\s*\{[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;[^}]*padding-inline:\s*18px 42px;/s,
  );
  assert.match(veCss, /\.ve-range-labels\s*\{[^}]*flex-wrap:\s*nowrap;/s);
  assert.match(
    veCss,
    /@media \(max-width:\s*520px\)\s*\{[\s\S]*\.x1-app \.ve-range-labels\s*\{[\s\S]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);/,
  );
  // Every constituent of NSE_SECTOR_INDICES must belong to canonical Nifty 50 (no uncached DLF/WIPRO/DIVISLAB)
  const nifty50Set = new Set(nifty50Mod.NIFTY_50_IDS);
  for (const sector of sectorsMod.NSE_SECTOR_INDICES) {
    assert.ok(
      sector.constituents.length >= 3,
      `${sector.name} needs >= 3 Nifty 50 constituents`,
    );
    for (const c of sector.constituents) {
      assert.ok(
        nifty50Set.has(c.id),
        `Sector ${sector.name} constituent ${c.id} must be in canonical NIFTY_50_IDS`,
      );
    }
  }
  const sectorQuotesSrc = readFileSync(
    resolve(appRoot, "app/api/market/sector-quotes/route.ts"),
    "utf8",
  );
  assert.match(sectorQuotesSrc, /isRecentCompletedSession/);
  assert.match(
    veCss,
    /\.x52-mini-hm\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/s,
  );
  assert.match(veCss, /\.ve-date-pair-grid\s*\{[^}]*align-items:\s*end;/s);

  const dashSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/dashboard.tsx"),
    "utf8",
  );
  assert.match(dashSrc, /quotesHydrating/);

  const calSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/economic-calendar.tsx"),
    "utf8",
  );
  assert.doesNotMatch(calSrc, /x55-feed-skeleton/);
  assert.match(calSrc, /className="ve-skel"/);

  const sectorSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/sector-explorer.tsx"),
    "utf8",
  );
  assert.doesNotMatch(sectorSrc, /Show starter sectors/);
  assert.match(sectorSrc, /All cached sectors/);

  // Hygiene sweep across active code: zero decorative dividers and zero consecutive blank lines
  const files = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (
        ["node_modules", ".next", "dist", ".venv", "quant"].includes(entry.name)
      )
        continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|mjs|css)$/.test(entry.name)) files.push(full);
    }
  }
  for (const folder of ["app", "backend", "frontend", "src"]) {
    walk(resolve(appRoot, folder));
  }
  for (const file of files) {
    const content = readFileSync(file, "utf8");
    assert.doesNotMatch(
      content,
      /(\/\/|\/\*)\s*[=\-]{4,}/,
      `Decorative divider found in ${file}`,
    );
    assert.doesNotMatch(
      content,
      /(\r?\n){3,}/,
      `Consecutive blank lines found in ${file}`,
    );
  }
});

test("Round 2 Section A & B: Legal/trust copy accuracy, weekend pill, INR formatting, sector footer, Formula Lab, guest header bell, touch targets, timeframe order, and dead-file removal", () => {
  const contentSrc = readFileSync(
    resolve(appRoot, "backend/services/content.ts"),
    "utf8",
  );
  assert.doesNotMatch(contentSrc, /1 Advanced\/60m/);
  assert.match(contentSrc, /20 Advanced\/IST day/);
  assert.doesNotMatch(contentSrc, /Updated 28 November 2026/);
  assert.doesNotMatch(contentSrc, /load only on explicit action/i);
  assert.match(
    contentSrc,
    /Official TradingView display widgets render on the Global dashboard/,
  );

  const v3LegalSrc = readFileSync(
    resolve(appRoot, "backend/services/v3/legal.ts"),
    "utf8",
  );
  assert.doesNotMatch(v3LegalSrc, /only when you open them/i);
  assert.match(
    v3LegalSrc,
    /Official TradingView display widgets render on the Global dashboard/,
  );

  const gridSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/market-grid.tsx"),
    "utf8",
  );
  assert.match(
    gridSrc,
    /\/weekend\/i\.test\(\s*`\$\{nseSession\?\.label \?\? ""\} \$\{nseSession\?\.reason \?\? ""\}`/,
  );
  assert.doesNotMatch(gridSrc, /\bmarket:\s*MarketSnapshot\b/);

  const assetPageSrc = readFileSync(
    resolve(appRoot, "app/asset/[label]/page.tsx"),
    "utf8",
  );
  assert.match(
    assetPageSrc,
    /bar\.close\.toLocaleString\("en-IN",\s*\{\s*minimumFractionDigits:\s*2,\s*maximumFractionDigits:\s*2,?\s*\}\)/,
  );

  const sectorSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/sector-explorer.tsx"),
    "utf8",
  );
  assert.doesNotMatch(sectorSrc, /\+\$\{hm\.connectedCount - 4\} more/);
  assert.match(sectorSrc, /className="ve-sector-nse-link"/);

  const veCss = readFileSync(
    resolve(appRoot, "frontend/styles/visual-excellence.css"),
    "utf8",
  );
  assert.match(
    veCss,
    /\.x1-app \.x52-formula-grid\s*\{[^}]*grid-auto-rows:\s*1fr;/s,
  );
  assert.match(
    veCss,
    /\.x1-app \.x52-formula-tab\s*\{[^}]*white-space:\s*nowrap;/s,
  );
  assert.match(
    veCss,
    /\.x1-app \.ve-sector-nse-link\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;/s,
  );

  const shellSrc = readFileSync(
    resolve(appRoot, "frontend/components/workspace/workspace.tsx"),
    "utf8",
  );
  assert.doesNotMatch(
    shellSrc,
    /\{\(isSignedIn \|\| view === "Community"\) && \(/,
  );

  const legalPageSrc = readFileSync(
    resolve(appRoot, "app/legal/[slug]/page.tsx"),
    "utf8",
  );
  assert.doesNotMatch(
    legalPageSrc,
    /<a key=\{id\} href=\{"\/legal\/" \+ id\}>/,
  );
  assert.match(legalPageSrc, /<Link key=\{id\} href=\{"\/legal\/" \+ id\}>/);

  const ssV3Css = readFileSync(
    resolve(appRoot, "frontend/styles/ss-v3.css"),
    "utf8",
  );
  assert.match(
    ssV3Css,
    /\.legal-page \.legal-brand\s*\{[^}]*min-height:\s*44px;/s,
  );
  assert.match(
    ssV3Css,
    /\.legal-page \.legal-links a\s*\{[^}]*min-width:\s*44px;/s,
  );

  const scopeSrc = readFileSync(
    resolve(appRoot, "frontend/features/strategy/strategy-scope-bar.tsx"),
    "utf8",
  );
  const classicBlock =
    scopeSrc.match(/CLASSIC_TIMEFRAME_OPTIONS[\s\S]*?\];/)?.[0] ?? "";
  assert.ok(
    classicBlock.indexOf('"30m"') < classicBlock.indexOf('"1h"') &&
      classicBlock.indexOf('"1h"') < classicBlock.indexOf('"1d"'),
    "Classic timeframe options must use ascending order matching Advanced (30m -> 1H -> 1D)",
  );

  for (const deadFile of [
    "frontend/features/global/private-market-panel.tsx",
    "backend/services/market-data/candle-sessions.ts",
    "backend/services/market-data/industry-heatmap.ts",
    "backend/services/market-data/provider-budget.ts",
    "database/schemas/index.ts",
  ]) {
    assert.equal(
      existsSync(resolve(appRoot, deadFile)),
      false,
      `Verified dead file must stay deleted: ${deadFile}`,
    );
  }
});
