import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(__dirname, "../..");

function createVmLoader(mocks = {}) {
  const cache = new Map();
  async function loadModule(absPath) {
    const norm = absPath.replaceAll("\\", "/");
    if (cache.has(norm)) return cache.get(norm);
    const src = readFileSync(absPath, "utf8");
    const transpiled = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: absPath,
    }).outputText;
    const mod = new vm.SourceTextModule(transpiled, {
      identifier: norm,
      initializeImportMeta(meta) {
        meta.url = `file:///${norm}`;
      },
    });
    cache.set(norm, mod);
    await mod.link(async (specifier) => {
      if (mocks[specifier]) return mocks[specifier];
      if (specifier.startsWith("node:")) {
        const builtin = await import(specifier);
        const syn = new vm.SyntheticModule(Object.keys(builtin), function () {
          for (const [k, v] of Object.entries(builtin)) this.setExport(k, v);
        });
        await syn.link(() => {
          throw new Error("Unexpected link");
        });
        await syn.evaluate();
        return syn;
      }
      const baseDir = dirname(absPath);
      const candidates = [
        resolve(baseDir, specifier),
        resolve(baseDir, specifier + ".ts"),
        resolve(baseDir, specifier + ".tsx"),
        resolve(baseDir, specifier + ".mjs"),
        resolve(baseDir, specifier, "index.ts"),
      ];
      for (const cand of candidates) {
        try {
          readFileSync(cand, "utf8");
          return await loadModule(cand);
        } catch {
          // try next
        }
      }
      throw new Error(`Cannot resolve ${specifier} from ${absPath}`);
    });
    await mod.evaluate();
    return mod;
  }
  return async (relPath) =>
    (await loadModule(resolve(appRoot, relPath))).namespace;
}

test("Phase 4 Pure Engine: 4 transmission corridors, 4 chokepoints, 15s 8:45 AM handoff, 48h Event Pulse & deterministic My Exposure math", async () => {
  const importMod = createVmLoader();
  const macro = await importMod("backend/engines/macro-exposure.ts");
  const { NIFTY_50_BY_ID } = await importMod("src/lib/nifty50-universe.ts");

  // 4.2 Transmission corridors & real Nifty 50 sector filters
  assert.equal(macro.MACRO_TRANSMISSION_HUBS.length, 4);
  const ny = macro.findTransmissionForHub("hub-new-york");
  const lon = macro.findTransmissionForHub("hub-london");
  const fra = macro.findTransmissionForHub("hub-frankfurt");
  const sgx = macro.findTransmissionForHub("hub-singapore");
  const tok = macro.findTransmissionForHub("hub-tokyo");
  const hormuz = macro.findTransmissionForHub("chokepoint-hormuz");
  assert.equal(ny?.sectorFilterKey, "it-pharma");
  assert.equal(lon?.sectorFilterKey, "metals-auto");
  assert.equal(fra?.sectorFilterKey, "metals-auto");
  assert.equal(sgx?.sectorFilterKey, "asia-handoff");
  assert.equal(tok?.sectorFilterKey, "asia-handoff");
  assert.equal(hormuz?.sectorFilterKey, "crude-energy");

  for (const filter of macro.SOUL_SCAN_SECTOR_FILTERS) {
    assert.ok(
      filter.symbols.length > 0,
      `Sector filter ${filter.key} must match at least 1 real Nifty 50 stock`,
    );
    for (const sym of filter.symbols) {
      assert.ok(
        NIFTY_50_BY_ID.has(sym),
        `${sym} in ${filter.key} must exist in NIFTY_50_UNIVERSE`,
      );
    }
  }
  const crudeFilter = macro.resolveSectorFilter("crude-energy");
  assert.ok(crudeFilter.symbols.includes("NSE:RELIANCE"));
  assert.ok(crudeFilter.symbols.includes("NSE:ONGC"));
  assert.ok(crudeFilter.symbols.includes("NSE:ASIANPAINT"));
  assert.ok(crudeFilter.symbols.includes("NSE:INDIGO"));

  // 4.3 "8:45 AM Handoff" 15-second chronological replay (5 x 3s)
  assert.equal(macro.HANDOFF_REPLAY_STAGES.length, 5);
  const totalMs = macro.HANDOFF_REPLAY_STAGES.reduce(
    (s, st) => s + st.durationMs,
    0,
  );
  assert.equal(totalMs, 15_000);
  assert.match(macro.HANDOFF_REPLAY_STAGES[0].label, /US Close.*1:30 AM IST/);
  assert.match(macro.HANDOFF_REPLAY_STAGES[1].label, /Tokyo Open.*5:30 AM/);
  assert.match(macro.HANDOFF_REPLAY_STAGES[2].label, /Singapore.*6:30 AM/);
  assert.match(macro.HANDOFF_REPLAY_STAGES[3].label, /Mumbai Pre-Open.*9:00 AM/);
  assert.match(macro.HANDOFF_REPLAY_STAGES[4].label, /Europe.*1:30 PM/);

  // 4.4 Fixed 4 Supply Chokepoints & honest 48h Event Pulse
  assert.equal(macro.SUPPLY_CHOKEPOINTS.length, 4);
  assert.deepEqual(
    macro.SUPPLY_CHOKEPOINTS.map((c) => c.commodityTag),
    ["Crude", "Freight", "Metals", "Tech Supply"],
  );

  const nowMs = Date.parse("2026-12-10T04:00:00.000Z"); // 09:30 IST on 2026-12-10
  const pulses = macro.buildEventPulseSignals(
    [
      {
        eventId: "us-cpi-14h",
        canonicalSourceId: "BLS",
        sourceAgency: "U.S. Bureau of Labor Statistics",
        primarySourceUrl: "https://www.bls.gov/schedule/",
        country: "US",
        title: "U.S. Consumer Price Index (CPI)",
        scheduledAtUTC: "2026-12-10T18:30:00.000Z", // 14.5h ahead
        scheduledDate: "2026-12-10",
        announcedDateOnly: false,
      },
      {
        eventId: "in-budget-date-only",
        canonicalSourceId: "MOSPI",
        sourceAgency: "Ministry of Finance / MoSPI",
        primarySourceUrl: "https://www.mospi.gov.in/",
        country: "IN",
        title: "Union Budget Announcement",
        scheduledAtUTC: null,
        scheduledDate: "2026-12-11", // 1 day ahead, date-only
        announcedDateOnly: true,
      },
      {
        eventId: "ecb-too-far",
        canonicalSourceId: "ECB",
        sourceAgency: "European Central Bank",
        primarySourceUrl: "https://www.ecb.europa.eu/",
        country: "EU",
        title: "ECB Monetary Policy",
        scheduledAtUTC: "2026-12-15T13:15:00.000Z", // > 48h away
        scheduledDate: "2026-12-15",
        announcedDateOnly: false,
      },
    ],
    nowMs,
  );
  assert.equal(pulses.length, 2);
  const usPulse = pulses.find((p) => p.hubId === "hub-new-york");
  const inPulse = pulses.find((p) => p.hubId === "hub-mumbai");
  assert.equal(usPulse?.pillLabel, "US CPI · 14h");
  assert.equal(inPulse?.pillLabel, "Union Budget · 1d");
  assert.equal(inPulse?.announcedDateOnly, true);
  assert.equal(inPulse?.scheduledAtUTC, null);
  // Zero HIGH/MEDIUM/LOW impact badges anywhere in pulse objects
  assert.doesNotMatch(JSON.stringify(pulses), /HIGH|MEDIUM|LOW/);

  // 4.5 Deterministic My Exposure matrix math
  const portfolioExp = macro.computeMacroExposure({
    source: "PORTFOLIO",
    holdings: [
      { symbol: "NSE:TCS", weight: 60 },
      { symbol: "NSE:HDFCBANK", weight: 25 },
      { symbol: "NSE:RELIANCE", weight: 15 },
    ],
  });
  assert.equal(portfolioExp.symbolCount, 3);
  const sumPct = portfolioExp.buckets.reduce((s, b) => s + b.pct, 0);
  assert.equal(sumPct, 100);
  // All 5 buckets are active for TCS + HDFCBANK + RELIANCE; summaryText must reconcile to exactly 100%
  assert.equal(portfolioExp.buckets.length, 5);
  const summaryNums = Array.from(portfolioExp.summaryText.matchAll(/(\d+)%/g)).map(
    (m) => Number(m[1]),
  );
  assert.equal(summaryNums.length, 5);
  assert.equal(
    summaryNums.reduce((a, b) => a + b, 0),
    100,
  );
  assert.ok(portfolioExp.buckets[0].id === "US_RATES_USDINR");
  assert.ok(portfolioExp.hubIntensity["hub-new-york"] > 0.4);
  assert.ok(portfolioExp.hubIntensity["chokepoint-hormuz"] > 0);
  assert.doesNotMatch(portfolioExp.summaryText, /₹|\bRs\.?\s*\d|\bINR\s*\d/i);

  const watchlistExp = macro.computeMacroExposure({
    source: "WATCHLIST",
    holdings: [
      { symbol: "NSE:TATASTEEL", weight: 999 }, // Watchlist ignores raw weight -> equal weight!
      { symbol: "MCX:CRUDEOIL", weight: 1 },
    ],
  });
  assert.equal(watchlistExp.source, "WATCHLIST");
  assert.equal(
    watchlistExp.buckets.reduce((s, b) => s + b.pct, 0),
    100,
  );

  // Empty & unknown symbol edge cases (zero NaN)
  const emptyExp = macro.computeMacroExposure({
    source: "PORTFOLIO",
    holdings: [{ symbol: "NSE:TCS", weight: 0 }],
  });
  assert.equal(emptyExp.symbolCount, 0);
  assert.equal(emptyExp.buckets.length, 0);

  const unknownExp = macro.computeMacroExposure({
    source: "WATCHLIST",
    holdings: [{ symbol: "NSE:UNKNOWN_CO" }],
  });
  assert.equal(unknownExp.symbolCount, 1);
  assert.equal(
    unknownExp.buckets.reduce((s, b) => s + b.pct, 0),
    100,
  );
});

test("Phase 4 Integration: /api/globe/snapshot emits calendar Cache-Tag + 6 hubs + 4 chokepoints & Soul Scan sectorFilter restricts packed scan symbols", async () => {
  const cfMock = new vm.SyntheticModule(["env"], function () {
    this.setExport("env", {});
  });
  await cfMock.link(() => {
    throw new Error("no link");
  });
  await cfMock.evaluate();

  const importMod = createVmLoader({ "cloudflare:workers": cfMock });

  // 1. /api/globe/snapshot contract
  const globeRoute = await importMod("app/api/globe/snapshot/route.ts");
  const resp = await globeRoute.GET(
    new Request("https://strategic-souls.test/api/globe/snapshot"),
  );
  assert.equal(resp.status, 200);
  const cacheTag = resp.headers.get("cache-tag") ?? "";
  assert.match(cacheTag, /eod-market/);
  assert.match(cacheTag, /globe/);
  assert.match(cacheTag, /calendar/);
  const json = await resp.json();
  assert.equal(json.hubs.length, 6);
  assert.equal(json.transmissionHubs.length, 4);
  assert.equal(json.chokepoints.length, 4);
  assert.equal(json.handoffStages.length, 5);
  assert.ok(Array.isArray(json.upcomingCalendarEvents));
  assert.ok(Array.isArray(json.eventPulse));

  // 2. ResearchDefinition sectorFilter validation
  const research = await importMod("backend/services/research/research.ts");
  const validDef = research.validateResearch({
    name: "IT & Pharma Breakout",
    description: "Testing sector-filtered Nifty 50 breakout study.",
    formula: "close > ema(close, 20)",
    mode: "SIMPLE",
    universe: "CONNECTED_MARKETS",
    universePreset: "MARKET",
    sectorFilter: "it-pharma",
    interval: "1d",
    partialPolicy: "ALLOW_UNKNOWN",
  });
  assert.equal(validDef.sectorFilter, "it-pharma");
  assert.throws(
    () =>
      research.validateResearch({
        name: "Invalid Sector",
        description: "Testing invalid sector filter rejection.",
        formula: "close > ema(close, 20)",
        mode: "SIMPLE",
        universe: "CONNECTED_MARKETS",
        universePreset: "MARKET",
        sectorFilter: "not-a-sector",
        interval: "1d",
        partialPolicy: "ALLOW_UNKNOWN",
      }),
    /supported sector filter/i,
  );

  // 3. Packed Nifty 50 scan genuinely filters evaluated symbols when allowedSymbols is passed
  const makeBars = (base) =>
    Array.from({ length: 35 }, (_, i) => [
      `2026-03-${String((i % 28) + 1).padStart(2, "0")}`,
      base + i * 2,
      100000 + i * 1000,
    ]);
  const marketDataMock = new vm.SyntheticModule(
    [
      "NIFTY50_FULL_SHARDS",
      "NIFTY50_SHORT_SHARDS",
      "readNifty50PackShard",
    ],
    function () {
      this.setExport("NIFTY50_FULL_SHARDS", 1);
      this.setExport("NIFTY50_SHORT_SHARDS", 1);
      this.setExport("readNifty50PackShard", async () => ({
        updatedAt: Date.now(),
        stocks: {
          "NSE:TCS": makeBars(3800),
          "NSE:INFY": makeBars(1500),
          "NSE:HDFCBANK": makeBars(1600),
          "NSE:RELIANCE": makeBars(1300),
        },
      }));
    },
  );
  await marketDataMock.link(() => {
    throw new Error("no link");
  });
  await marketDataMock.evaluate();

  const packedLoader = createVmLoader({
    "cloudflare:workers": cfMock,
    "../../../src/lib/marketData": marketDataMock,
  });
  const scanEngine = await packedLoader("backend/engines/scan.ts");
  const packScan = await packedLoader(
    "backend/services/market-data/nifty50-pack-scan.ts",
  );
  const macro = await packedLoader("backend/engines/macro-exposure.ts");
  const rule = scanEngine.compileFormula("close > sma(close, 5)");

  const filteredRun = await packScan.evaluateNifty50PackedScan([rule], {
    minimumBars: 10,
    allowedSymbols: macro.getSectorFilterSymbolSet("it-pharma"),
  });
  assert.ok(filteredRun);
  assert.equal(filteredRun.universeCount, 2);
  assert.deepEqual(
    [...filteredRun.memberIds].sort(),
    ["NSE:INFY", "NSE:TCS"],
  );
  assert.equal(filteredRun.reports[0].total, 2);
  assert.equal(
    filteredRun.reports[0].results.some(
      (r) =>
        r.instrumentId === "NSE:HDFCBANK" || r.instrumentId === "NSE:RELIANCE",
    ),
    false,
  );
});

test("Phase 4 UI & Guardrail Contracts: zero 2D external tiles/USGS/EONET/conflicts, removable sector chip, gated 3D WebGL", () => {
  const vectorGlobe = readFileSync(
    resolve(appRoot, "frontend/features/global/vector-globe-2d.tsx"),
    "utf8",
  );
  const strategicGlobe = readFileSync(
    resolve(appRoot, "frontend/features/global/strategic-globe.tsx"),
    "utf8",
  );
  const scopeBar = readFileSync(
    resolve(appRoot, "frontend/features/strategy/strategy-scope-bar.tsx"),
    "utf8",
  );

  assert.doesNotMatch(vectorGlobe, /https?:\/\//);
  assert.doesNotMatch(vectorGlobe, /EARTHQUAKE|EONET|USGS|hazardPoints/i);
  assert.match(vectorGlobe, /data-pin-label=/);
  assert.match(vectorGlobe, /data-chokepoint-pin=/);
  assert.match(vectorGlobe, /data-transmission-arc=/);

  assert.match(strategicGlobe, /if\s*\(!active3DMode\)\s*return;/);
  assert.match(strategicGlobe, /8:45 AM Handoff/);
  assert.match(strategicGlobe, /data-handoff-toggle="1"/);
  assert.match(strategicGlobe, /My Exposure/);
  assert.match(strategicGlobe, /data-transmission-scan-cta=/);
  assert.match(scopeBar, /data-sector-filter=/);
  assert.match(scopeBar, /Sector Filter:/);
});
