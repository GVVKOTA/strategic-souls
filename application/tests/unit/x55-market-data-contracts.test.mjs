/**
 * Strategic Souls X5.5 — IndianAPI Market-Data Validation, Quota & Rights Contracts.
 * Strictly synthetic fixtures only — ZERO external API calls or provider keys.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import ts from "typescript";

const context = vm.createContext({
  console,
  URL,
  URLSearchParams,
  Intl,
  Date,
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
  RegExp,
});
const cache = new Map();
function resolveFile(spec, from) {
  if (spec === "cloudflare:workers") return "virtual:cloudflare";
  const base = resolve(dirname(from), spec);
  for (const cand of [base, base + ".ts", base + "/index.ts"]) {
    if (existsSync(cand)) return cand;
  }
  throw new Error("Cannot resolve " + spec + " from " + from);
}
async function load(path) {
  if (cache.has(path)) return cache.get(path);
  let mod;
  if (path === "virtual:cloudflare") {
    mod = new vm.SyntheticModule(["env"], function () {
      this.setExport("env", { INDIA_API_KEY: "FIXTURE_VALID_INDIANAPI_KEY_1234" });
    }, { context });
  } else {
    const raw = readFileSync(path, "utf8");
    const js = ts.transpileModule(raw, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
    mod = new vm.SourceTextModule(js, { context, identifier: path });
  }
  cache.set(path, mod);
  await mod.link((spec) => load(resolveFile(spec, path)));
  await mod.evaluate();
  return mod;
}

const providers = (await load(resolve("backend/services/market-data/providers.ts"))).namespace;
const NOW = Date.parse("2026-11-22T12:00:00.000Z");

const baseEquityInstrument = {
  id: "NSE:HDFCBANK",
  name: "HDFC Bank Ltd",
  symbol: "HDFCBANK",
  providerSymbol: "HDFCBANK",
  market: "NSE",
  mic: "XNSE",
  type: "EQUITY",
  currency: "INR",
  unit: "INR/share",
  timezone: "Asia/Kolkata",
};

const baseRights = {
  display: true,
  derivedDisplay: true,
  analysis: true,
  storage: true,
  redistribution: false,
  cacheSeconds: 300,
  verified: true,
  contractReference: "SYNTHETIC-LICENSE-2026",
  expiresAt: "2027-11-22T00:00:00.000Z",
};

test("X5.5 P3.4: valid NSE equity & MCX futures IndianAPI configs pass validation cleanly", () => {
  const cfg = providers.validateConfig({
    provider: "INDIANAPI",
    enabled: true,
    priority: 1,
    version: 1,
    rights: baseRights,
    instruments: [
      baseEquityInstrument,
      {
        id: "MCX:GOLD",
        name: "MCX Gold Futures",
        symbol: "GOLD",
        providerSymbol: "GOLD",
        market: "MCX",
        mic: "XMCX",
        type: "FUTURE",
        currency: "INR",
        unit: "INR/10g",
        timezone: "Asia/Kolkata",
        expiry: "2026-12-05",
        lotSize: 100,
        tickSize: 1,
      },
    ],
    datasets: ["prices"],
    dailyCallLimit: 500,
    lastWrite: "2026-11-22T11:55:00.000Z",
  });
  assert.equal(cfg.provider, "INDIANAPI");
  assert.equal(cfg.instruments.length, 2);
  assert.equal(providers.rightsActive(cfg, "analysis", NOW), true);
  assert.equal(providers.rightsActive(cfg, "display", NOW), true);
  assert.equal(providers.rightsActive(cfg, "storage", NOW), true);
});

test("X5.5 P3.4: rejects retired providers, SSRF/invalid symbols, wrong timezone/MIC, and malformed hosts", () => {
  for (const retired of ["EODHD", "TRUEDATA", "BHARATSTOCK", "YAHOO"]) {
    assert.throws(() => providers.providerId(retired), /Only INDIANAPI/i);
  }
  assert.throws(
    () =>
      providers.validateInstrument(
        { ...baseEquityInstrument, id: "bad id", providerSymbol: "https://evil.invalid" },
        "INDIANAPI",
      ),
    /exact source identifiers/i,
  );
  assert.throws(
    () =>
      providers.validateInstrument(
        { ...baseEquityInstrument, timezone: "Mars/Olympus_Mons" },
        "INDIANAPI",
      ),
    /Asia\/Kolkata/i,
  );
  assert.equal(providers.isValidIndianApiHost("stock.indianapi.in"), true);
  assert.equal(providers.isValidIndianApiHost("evil.example.com"), false);
});

test("X5.5 P3.4: rights fail closed on unverified or expired grants and malformed credentials", () => {
  const baseCfg = providers.validateConfig({
    provider: "INDIANAPI",
    enabled: true,
    priority: 1,
    version: 1,
    rights: baseRights,
    instruments: [baseEquityInstrument],
    datasets: ["prices"],
    dailyCallLimit: 500,
    lastWrite: "2026-11-22T11:55:00.000Z",
  });
  assert.equal(
    providers.rightsActive({ ...baseCfg, rights: { ...baseCfg.rights, verified: false } }, "display", NOW),
    false,
  );
  assert.equal(
    providers.rightsActive({ ...baseCfg, rights: { ...baseCfg.rights, expiresAt: "2026-11-21T00:00:00.000Z" } }, "analysis", NOW),
    false,
  );
  assert.equal(providers.resolveIndianApiConfig({ INDIA_API_KEY: "bad key with spaces" }).configured, false);
  assert.equal(providers.resolveIndianApiConfig({ INDIA_API_KEY: "FIXTURE_VALID_KEY_123456" }).configured, true);
});
