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

const sectorsMod = await load(
  "backend/services/market-data/sectors-and-ecosystem.ts",
);
const exchangesMod = await load("backend/services/market-data/exchanges.ts");
const nifty50Mod = await load("src/lib/nifty50-universe.ts");

test("Wave 1 Fix #54 regression: canUsePackedNifty50 guards interval === 1d and Yahoo comment cleaned", () => {
  const wsSvc = readFileSync(
    resolve(appRoot, "backend/services/research/workspace.ts"),
    "utf8",
  );
  assert.match(
    wsSvc,
    /const canUsePackedNifty50 =\s*definition\.interval === "1d" &&/,
  );
  const launchTestSrc = readFileSync(
    resolve(appRoot, "tests/unit/launch-polish-p0-p2.test.mjs"),
    "utf8",
  );
  assert.doesNotMatch(launchTestSrc, /\bYahoo\b/i);
});

test("Wave 1 Section 6: Sector Heatmap accurately classifies LT/ULTRACEMCO/GRASIM under Infra & Cement (never Nifty Realty) and fixes stale ecosystem tickers", () => {
  const realty = sectorsMod.NSE_SECTOR_INDICES.find((s) =>
    /realty/i.test(`${s.id} ${s.name}`),
  );
  assert.equal(
    realty,
    undefined,
    "Nifty Realty must not hold Infra/Cement stocks",
  );

  const infra = sectorsMod.NSE_SECTOR_INDICES.find(
    (s) => s.id === "NSE:NIFTYINFRA",
  );
  assert.ok(infra, "Expected NSE:NIFTYINFRA (Nifty Infra & Cement) group");
  const infraIds = Array.from(infra.constituents, (c) => c.id);
  for (const id of ["NSE:LT", "NSE:ULTRACEMCO", "NSE:GRASIM"]) {
    assert.ok(
      infraIds.includes(id),
      `Expected ${id} in NSE:NIFTYINFRA, got ${JSON.stringify(infraIds)}`,
    );
  }
  const niftySet = new Set(nifty50Mod.NIFTY_50_IDS);
  for (const sector of sectorsMod.NSE_SECTOR_INDICES) {
    for (const c of sector.constituents) {
      assert.ok(
        niftySet.has(c.id),
        `Sector constituent ${c.id} must be in canonical Nifty 50`,
      );
    }
  }
  const tcsEdges = sectorsMod.getCompanyEcosystem("NSE:TCS").edges;
  assert.ok(
    tcsEdges.some((e) => e.targetId === "NSE:TMPV"),
    "TCS ecosystem must reference NSE:TMPV instead of stale NSE:TATAMOTORS",
  );
  assert.equal(
    tcsEdges.some((e) => e.targetId === "NSE:TATAMOTORS"),
    false,
  );
  const infyEdges = sectorsMod.getCompanyEcosystem("NSE:INFY").edges;
  assert.ok(
    infyEdges.some((e) => e.targetId === "NSE:HCLTECH"),
    "INFY ecosystem must reference Nifty 50 IT peer NSE:HCLTECH instead of stale NSE:WIPRO",
  );
  assert.equal(
    infyEdges.some((e) => e.targetId === "NSE:WIPRO"),
    false,
  );

  const sectorUi = readFileSync(
    resolve(appRoot, "frontend/features/global/sector-explorer.tsx"),
    "utf8",
  );
  assert.doesNotMatch(sectorUi, /placeholder="Search sectors or stocks"/);
  assert.match(sectorUi, /ve-hm-expanded-sym/);

  const pickerSrc = readFileSync(
    resolve(appRoot, "frontend/components/workspace/asset-picker.tsx"),
    "utf8",
  );
  assert.match(pickerSrc, /USD\/INR \(ECB\)/);
  assert.match(pickerSrc, /formatCompactAssetLabel/);
});

test("Wave 1 Section 3: 6 Global Financial Hubs real-time session calculator & seamless 2D SVG dark world map fallback", () => {
  assert.equal(exchangesMod.GLOBAL_FINANCIAL_HUBS.length, 6);
  const cities = Array.from(exchangesMod.GLOBAL_FINANCIAL_HUBS, (h) => h.city);
  assert.deepEqual(cities, [
    "Mumbai",
    "New York",
    "London",
    "Frankfurt",
    "Tokyo",
    "Singapore",
  ]);

  // Mumbai OPEN at 11:00 IST (05:30 UTC) on Wed 2026-12-23
  const mumbaiOpen = exchangesMod.globalHubSession(
    "XNSE",
    "2026-12-23T05:30:00Z",
  );
  assert.equal(mumbaiOpen.state, "OPEN");
  assert.match(mumbaiOpen.countdown, /^Closes in /);

  // Mumbai HOLIDAY on 2026-12-25 (Christmas) — both before and during open hours must skip today & weekend
  const mumbaiHolidayPre = exchangesMod.globalHubSession(
    "XNSE",
    "2026-12-25T02:30:00Z",
  );
  assert.equal(mumbaiHolidayPre.state, "HOLIDAY");
  assert.match(
    mumbaiHolidayPre.countdown,
    /^Opens in 3d /,
    `Expected holiday countdown to skip Fri+weekend to Mon, got ${mumbaiHolidayPre.countdown}`,
  );
  const mumbaiHoliday = exchangesMod.globalHubSession(
    "XNSE",
    "2026-12-25T05:30:00Z",
  );
  assert.equal(mumbaiHoliday.state, "HOLIDAY");

  // New York HOLIDAY on 2026-12-25 08:00 EST (13:00 UTC) must skip today & weekend to Monday
  const nyHolidayPre = exchangesMod.globalHubSession(
    "XNYS",
    "2026-12-25T13:00:00Z",
  );
  assert.equal(nyHolidayPre.state, "HOLIDAY");
  assert.match(
    nyHolidayPre.countdown,
    /^Opens in 3d /,
    `Expected NYSE holiday countdown to skip Fri+weekend to Mon, got ${nyHolidayPre.countdown}`,
  );

  // New York OPEN at 15:00 UTC (10:00 EST) on Wed 2026-12-23
  const nyOpen = exchangesMod.globalHubSession("XNYS", "2026-12-23T15:00:00Z");
  assert.equal(nyOpen.state, "OPEN");
  assert.match(nyOpen.countdown, /^Closes in /);

  // London OPEN at 10:00 UTC on Wed 2026-12-23
  const lonOpen = exchangesMod.globalHubSession("XLON", "2026-12-23T10:00:00Z");
  assert.equal(lonOpen.state, "OPEN");

  // Frankfurt PRE_MARKET at 07:55 UTC (08:55 CET) on Wed 2026-12-23
  const fraPre = exchangesMod.globalHubSession("XETR", "2026-12-23T07:55:00Z");
  assert.equal(fraPre.state, "PRE_MARKET");
  assert.match(fraPre.countdown, /^Opens in /);

  // Tokyo CLOSED on Sunday 2026-12-27
  const tyoClosed = exchangesMod.globalHubSession(
    "XTKS",
    "2026-12-27T05:00:00Z",
  );
  assert.equal(tyoClosed.state, "CLOSED");
  assert.match(tyoClosed.countdown, /^Opens in /);

  // Singapore OPEN at 02:00 UTC (10:00 SGT) on Wed 2026-12-23
  const sgxOpen = exchangesMod.globalHubSession("XSES", "2026-12-23T02:00:00Z");
  assert.equal(sgxOpen.state, "OPEN");

  // Seamless 2D SVG dark map fallback with zero WebGL error banners
  const canvasSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/globe-canvas.tsx"),
    "utf8",
  );
  assert.doesNotMatch(canvasSrc, /WebGL 3D renderer unavailable/);
  assert.doesNotMatch(canvasSrc, /Retry 3D globe/);
  assert.match(canvasSrc, /ve-globe-2d-fallback/);
  assert.match(canvasSrc, /GLOBAL_FINANCIAL_HUBS/);

  const globeSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/strategic-globe.tsx"),
    "utf8",
  );
  assert.match(globeSrc, /Open Chart/);
  assert.match(globeSrc, /Scan Impacted Nifty 50 Sectors/);
});

test("Wave 1 Sections 1 & 2: 4-rail navigation, zero 3-dot drawer, scroll reset with communityTab, Watchlists skeleton, jargon stripped, and Hero Command Strip", () => {
  const wsSrc = readFileSync(
    resolve(appRoot, "frontend/components/workspace/workspace.tsx"),
    "utf8",
  );
  assert.doesNotMatch(wsSrc, /x1-nav-number/);
  assert.doesNotMatch(wsSrc, /x53-sections-drawer/);
  assert.doesNotMatch(wsSrc, /MoreVertical/);
  assert.match(wsSrc, /label:\s*"Soul Scan"/);
  assert.match(wsSrc, /label:\s*"Workspace"/);
  assert.match(wsSrc, /GLOBAL_SUB_TABS/);
  assert.match(wsSrc, /SOUL_SCAN_SUB_TABS/);
  assert.match(wsSrc, /WORKSPACE_SUB_TABS/);
  assert.match(wsSrc, /communityTab,\s*\]\);/);
  assert.match(wsSrc, /ve-footer-india-badge/);
  assert.doesNotMatch(wsSrc, /x1-india-identity/);

  const searchSrc = readFileSync(
    resolve(appRoot, "frontend/components/workspace/universal-search.tsx"),
    "utf8",
  );
  assert.match(searchSrc, /Search Nifty 50, setups, or @handles/);
  assert.match(searchSrc, /⌘K/);

  const dashSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/dashboard.tsx"),
    "utf8",
  );
  assert.match(dashSrc, /authenticated && workspace === null/);
  assert.doesNotMatch(dashSrc, /Exact identity matters/);
  assert.doesNotMatch(dashSrc, /Change Banner/);
  assert.doesNotMatch(dashSrc, /Funding not recorded/);

  const gridSrc = readFileSync(
    resolve(appRoot, "frontend/features/global/market-grid.tsx"),
    "utf8",
  );
  assert.match(gridSrc, /Today&apos;s Nifty 50 Pulse/);
  assert.match(gridSrc, /Launch Soul Scan →/);

  const scopeSrc = readFileSync(
    resolve(appRoot, "frontend/features/strategy/strategy-scope-bar.tsx"),
    "utf8",
  );
  assert.match(scopeSrc, /ve-eod-status-pill/);
  assert.match(scopeSrc, /EOD/);

  const commDashSrc = readFileSync(
    resolve(appRoot, "frontend/features/community/dashboard.tsx"),
    "utf8",
  );
  assert.doesNotMatch(commDashSrc, /Zero placeholder rooms are invented/);
});
