/**
 * Strategic Souls — Phase 4 Global-to-India Ripple Engine.
 * Pure deterministic TypeScript module (client + server + test safe, zero I/O).
 *
 * Covers:
 * - Global-to-India Transmission Hubs & Arcs (4.2)
 * - Canonical Nifty 50 Sector Filters for Soul Scan & Phase 5 Rotation Matrix (4.2)
 * - "8:45 AM Handoff" 15-second chronological overnight replay timeline (4.3)
 * - 4 Fixed Supply Chokepoints & 48h Event Pulse formatter (4.4)
 * - Deterministic Sector-to-Macro Sensitivity Matrix for "My Exposure" overlay (4.5)
 */
import { NIFTY_50_BY_ID, NIFTY_50_UNIVERSE } from "../../src/lib/nifty50-universe";
import { registryInstrument } from "../services/market-data/instrument-registry";
import type { EconomicEvent } from "../services/market-data/economic-calendar";

export type MacroExposureBucketId =
  | "US_RATES_USDINR"
  | "DOMESTIC_INDIA"
  | "CRUDE"
  | "GLOBAL_METALS_EU"
  | "ASIA_TECH_SUPPLY";

export type MacroExposureBucketMeta = {
  readonly id: MacroExposureBucketId;
  readonly label: string;
  readonly shortLabel: string;
  readonly color: string;
  readonly hubIds: readonly string[];
};

export const MACRO_EXPOSURE_BUCKETS: readonly MacroExposureBucketMeta[] =
  Object.freeze([
    {
      id: "US_RATES_USDINR",
      label: "US Rates / USDINR",
      shortLabel: "US Rates/USDINR",
      color: "#76C0FF",
      hubIds: ["hub-new-york"],
    },
    {
      id: "DOMESTIC_INDIA",
      label: "Domestic India",
      shortLabel: "Domestic India",
      color: "#42CF91",
      hubIds: ["hub-mumbai"],
    },
    {
      id: "CRUDE",
      label: "Crude & Freight",
      shortLabel: "Crude",
      color: "#F59E0B",
      hubIds: ["chokepoint-hormuz", "chokepoint-suez"],
    },
    {
      id: "GLOBAL_METALS_EU",
      label: "Global Metals / EU",
      shortLabel: "Metals/EU",
      color: "#CBD5E1",
      hubIds: ["hub-london", "hub-frankfurt", "chokepoint-lme"],
    },
    {
      id: "ASIA_TECH_SUPPLY",
      label: "Asia / Tech Supply",
      shortLabel: "Asia/Tech",
      color: "#A78BFA",
      hubIds: ["hub-tokyo", "hub-singapore", "chokepoint-taiwan"],
    },
  ]);

export type SoulScanSectorFilter = {
  readonly key: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly symbols: readonly string[];
};

function niftySymbolsMatching(
  predicate: (entry: (typeof NIFTY_50_UNIVERSE)[number]) => boolean,
): readonly string[] {
  return Object.freeze(NIFTY_50_UNIVERSE.filter(predicate).map((e) => e.id));
}

const CRUDE_LINKED_IDS = new Set([
  "NSE:RELIANCE",
  "NSE:ONGC",
  "NSE:ASIANPAINT",
  "NSE:INDIGO",
  "NSE:NTPC",
  "NSE:POWERGRID",
  "NSE:ADANIPORTS",
]);

const ASIA_HANDOFF_IDS = new Set([
  "NSE:HDFCBANK",
  "NSE:ICICIBANK",
  "NSE:SBIN",
  "NSE:RELIANCE",
  "NSE:TCS",
  "NSE:INFY",
  "NSE:MARUTI",
  "NSE:LT",
  "NSE:ADANIPORTS",
  "NSE:BHARTIARTL",
]);

export const SOUL_SCAN_SECTOR_FILTERS: readonly SoulScanSectorFilter[] =
  Object.freeze([
    {
      key: "it-pharma",
      label: "Nifty IT · Pharma Exporters",
      shortLabel: "Nifty IT · Pharma",
      description:
        "US-revenue IT services and export-oriented pharma/healthcare constituents in Nifty 50.",
      symbols: niftySymbolsMatching(
        (e) =>
          e.sector === "Information Technology" ||
          e.sector === "Pharmaceuticals" ||
          e.sector === "Healthcare",
      ),
    },
    {
      key: "metals-auto",
      label: "Nifty Metal · EU Auto Ancillaries",
      shortLabel: "Nifty Metal · Auto",
      description:
        "LME-linked metals, mining, and global/EU auto & engineering constituents in Nifty 50.",
      symbols: niftySymbolsMatching(
        (e) => e.sector === "Metals & Mining" || e.sector === "Automobile",
      ),
    },
    {
      key: "asia-handoff",
      label: "Asia Handoff · Opening Gap Leaders",
      shortLabel: "Asia Handoff",
      description:
        "Liquid Nifty 50 index bellwethers, banks, and Asia-linked auto/infra names sensitive to GIFT Nifty & BoJ cues.",
      symbols: niftySymbolsMatching((e) => ASIA_HANDOFF_IDS.has(e.id)),
    },
    {
      key: "crude-energy",
      label: "Energy, Paints & Aviation (Crude)",
      shortLabel: "Crude · Energy/Paints/Aviation",
      description:
        "Nifty 50 upstream/refining, paints, aviation, and power/ports names sensitive to Brent & Hormuz crude flows (OMCs sit outside Nifty 50).",
      symbols: niftySymbolsMatching((e) => CRUDE_LINKED_IDS.has(e.id)),
    },
    {
      key: "banking-fin",
      label: "Nifty Bank · Financials",
      shortLabel: "Banking & Financials",
      description: "Banks, NBFCs, insurers, and exchanges in Nifty 50.",
      symbols: niftySymbolsMatching((e) =>
        e.sector.startsWith("Financial Services"),
      ),
    },
    {
      key: "it",
      label: "Nifty IT",
      shortLabel: "Nifty IT",
      description: "Nifty 50 Information Technology constituents.",
      symbols: niftySymbolsMatching(
        (e) => e.sector === "Information Technology",
      ),
    },
    {
      key: "pharma",
      label: "Nifty Pharma & Healthcare",
      shortLabel: "Pharma & Healthcare",
      description: "Nifty 50 Pharmaceuticals and Healthcare constituents.",
      symbols: niftySymbolsMatching(
        (e) => e.sector === "Pharmaceuticals" || e.sector === "Healthcare",
      ),
    },
    {
      key: "metals",
      label: "Nifty Metals & Mining",
      shortLabel: "Metals & Mining",
      description: "Nifty 50 Metals & Mining constituents.",
      symbols: niftySymbolsMatching((e) => e.sector === "Metals & Mining"),
    },
    {
      key: "auto",
      label: "Nifty Auto",
      shortLabel: "Nifty Auto",
      description: "Nifty 50 Automobile constituents.",
      symbols: niftySymbolsMatching((e) => e.sector === "Automobile"),
    },
    {
      key: "energy",
      label: "Nifty Energy & Utilities",
      shortLabel: "Energy & Utilities",
      description: "Nifty 50 Energy, Oil & Gas, and Power Utilities.",
      symbols: niftySymbolsMatching(
        (e) =>
          e.sector.startsWith("Energy") || e.sector.startsWith("Utilities"),
      ),
    },
    {
      key: "fmcg",
      label: "Nifty Consumer & Staples",
      shortLabel: "Consumer & Staples",
      description: "Nifty 50 Consumer Staples, Discretionary, and Tech.",
      symbols: niftySymbolsMatching((e) => e.sector.startsWith("Consumer")),
    },
    {
      key: "infra",
      label: "Nifty Infra, Telecom & Defence",
      shortLabel: "Infra & Defence",
      description:
        "Nifty 50 Infrastructure, Ports, Telecom, Materials, and Defence.",
      symbols: niftySymbolsMatching(
        (e) =>
          e.sector.startsWith("Infrastructure") ||
          e.sector.startsWith("Materials") ||
          e.sector === "Defence & Aerospace" ||
          e.sector === "Telecommunications" ||
          e.sector === "Conglomerate",
      ),
    },
  ]);

const SECTOR_FILTER_BY_KEY = new Map<string, SoulScanSectorFilter>(
  SOUL_SCAN_SECTOR_FILTERS.map((f) => [f.key, f]),
);

export function normalizeSectorFilterKey(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;
  return SECTOR_FILTER_BY_KEY.has(cleaned) ? cleaned : null;
}

export function resolveSectorFilter(
  raw: string | null | undefined,
): SoulScanSectorFilter | null {
  const key = normalizeSectorFilterKey(raw);
  return key ? (SECTOR_FILTER_BY_KEY.get(key) ?? null) : null;
}

export function getSectorFilterSymbolSet(
  raw: string | null | undefined,
): ReadonlySet<string> | null {
  const filter = resolveSectorFilter(raw);
  if (!filter || filter.symbols.length === 0) return null;
  return new Set(filter.symbols.map((s) => s.toUpperCase()));
}

export type MacroTransmissionHub = {
  readonly id: string;
  readonly hubId: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly lat: number;
  readonly lon: number;
  readonly drivers: readonly string[];
  readonly indiaSectors: readonly string[];
  readonly transmissionSummary: string;
  readonly sectorFilterKey: string;
  readonly scanFormula: string;
  readonly scanCtaLabel: string;
  readonly bucketId: MacroExposureBucketId;
  readonly arcColor: string;
};

export const MACRO_TRANSMISSION_HUBS: readonly MacroTransmissionHub[] =
  Object.freeze([
    {
      id: "tx-new-york",
      hubId: "hub-new-york",
      label: "New York",
      shortLabel: "New York",
      lat: 40.721562,
      lon: -73.995718,
      drivers: ["US 10Y Yields", "Nasdaq 100", "FOMC Policy"],
      indiaSectors: ["Nifty IT", "Pharma Exporters", "FII Flows"],
      transmissionSummary:
        "US 10Y yield shifts and Nasdaq leadership transmit directly into Nifty IT multiples, USD/INR export tailwinds, and overnight FII equity flows.",
      sectorFilterKey: "it-pharma",
      scanFormula: "close > ema(close, 20)",
      scanCtaLabel: "Scan Nifty IT & Pharma",
      bucketId: "US_RATES_USDINR",
      arcColor: "#76C0FF",
    },
    {
      id: "tx-london-frankfurt",
      hubId: "hub-london",
      label: "London / Frankfurt",
      shortLabel: "London / EU",
      lat: 51.501941,
      lon: -0.118668,
      drivers: ["LME Base Metals", "ECB Rates", "EUR/INR"],
      indiaSectors: ["Nifty Metal", "EU Auto Ancillaries"],
      transmissionSummary:
        "LME copper/aluminium pricing and ECB monetary guidance steer Indian ferrous/non-ferrous spreads and European auto-component demand.",
      sectorFilterKey: "metals-auto",
      scanFormula: "volume >= lag(sma(volume, 20), 1) * 1.5",
      scanCtaLabel: "Scan Nifty Metal & Auto",
      bucketId: "GLOBAL_METALS_EU",
      arcColor: "#CBD5E1",
    },
    {
      id: "tx-tokyo-singapore",
      hubId: "hub-singapore",
      label: "Tokyo / Singapore",
      shortLabel: "Tokyo / SGX",
      lat: 1.294979,
      lon: 103.853875,
      drivers: ["BoJ / USD-JPY", "GIFT Nifty", "Asia Liquidity"],
      indiaSectors: ["Asia Handoff & Opening Gap", "Index Bellwethers"],
      transmissionSummary:
        "Early Tokyo yen carry moves and Singapore/GIFT Nifty futures set India's 9:00 AM pre-open gap tone across liquid Nifty 50 leaders.",
      sectorFilterKey: "asia-handoff",
      scanFormula: "crossesAbove(ema(close, 20), ema(close, 50))",
      scanCtaLabel: "Scan Asia Handoff Leaders",
      bucketId: "ASIA_TECH_SUPPLY",
      arcColor: "#A78BFA",
    },
    {
      id: "tx-middle-east-hormuz",
      hubId: "chokepoint-hormuz",
      label: "Middle East / Hormuz",
      shortLabel: "Hormuz",
      lat: 26.56,
      lon: 56.25,
      drivers: ["Brent Crude", "Hormuz Tanker Transit", "Refining Margins"],
      indiaSectors: ["OMCs, Paints, Aviation vs Upstream/Refining"],
      transmissionSummary:
        "Crude supply spikes compress input margins for paints, aviation, and OMCs while shifting realizations for upstream oil & refining bellwethers.",
      sectorFilterKey: "crude-energy",
      scanFormula: "rsi(close, 14) < 40",
      scanCtaLabel: "Scan Crude-Linked Nifty",
      bucketId: "CRUDE",
      arcColor: "#F59E0B",
    },
  ]);

export function findTransmissionForHub(
  hubOrChokepointId: string,
): MacroTransmissionHub | null {
  if (hubOrChokepointId === "hub-frankfurt" || hubOrChokepointId === "chokepoint-lme") {
    return (
      MACRO_TRANSMISSION_HUBS.find((t) => t.id === "tx-london-frankfurt") ??
      null
    );
  }
  if (hubOrChokepointId === "hub-tokyo" || hubOrChokepointId === "chokepoint-taiwan") {
    return (
      MACRO_TRANSMISSION_HUBS.find((t) => t.id === "tx-tokyo-singapore") ?? null
    );
  }
  if (hubOrChokepointId === "chokepoint-suez") {
    return (
      MACRO_TRANSMISSION_HUBS.find((t) => t.id === "tx-middle-east-hormuz") ??
      null
    );
  }
  return (
    MACRO_TRANSMISSION_HUBS.find(
      (t) => t.hubId === hubOrChokepointId || t.id === hubOrChokepointId,
    ) ?? null
  );
}

export type SupplyChokepoint = {
  readonly id: string;
  readonly name: string;
  readonly shortLabel: string;
  readonly commodityTag: string;
  readonly lat: number;
  readonly lon: number;
  readonly indiaImpact: string;
  readonly linkedSectors: readonly string[];
  readonly sectorFilterKey: string;
  readonly scanFormula: string;
  readonly bucketId: MacroExposureBucketId;
};

export const SUPPLY_CHOKEPOINTS: readonly SupplyChokepoint[] = Object.freeze([
  {
    id: "chokepoint-hormuz",
    name: "Strait of Hormuz",
    shortLabel: "Hormuz",
    commodityTag: "Crude",
    lat: 26.56,
    lon: 56.25,
    indiaImpact:
      "Key transit corridor for India's seaborne crude imports; directly drives OMCs, paints, aviation, and upstream/refining spreads.",
    linkedSectors: ["Upstream / Refining", "Paints", "Aviation", "OMCs"],
    sectorFilterKey: "crude-energy",
    scanFormula: "rsi(close, 14) < 40",
    bucketId: "CRUDE",
  },
  {
    id: "chokepoint-suez",
    name: "Red Sea / Suez",
    shortLabel: "Suez",
    commodityTag: "Freight",
    lat: 27.8,
    lon: 33.8,
    indiaImpact:
      "Container & tanker transit bottleneck between Asia and Europe; shifts marine freight rates, port volumes, and EU export lead times.",
    linkedSectors: ["Ports & Logistics", "Refining", "EU Exports"],
    sectorFilterKey: "crude-energy",
    scanFormula: "volume >= lag(sma(volume, 20), 1) * 1.5",
    bucketId: "CRUDE",
  },
  {
    id: "chokepoint-lme",
    name: "London LME",
    shortLabel: "LME",
    commodityTag: "Metals",
    lat: 51.51,
    lon: -0.08,
    indiaImpact:
      "Global benchmark warehouse hub for copper, aluminium, and zinc; directly anchors Nifty Metal realizations and auto input costs.",
    linkedSectors: ["Nifty Metal", "Auto Ancillaries"],
    sectorFilterKey: "metals-auto",
    scanFormula: "crossesAbove(close, ema(close, 20))",
    bucketId: "GLOBAL_METALS_EU",
  },
  {
    id: "chokepoint-taiwan",
    name: "Taiwan / Shenzhen",
    shortLabel: "Taiwan/SZ",
    commodityTag: "Tech Supply",
    lat: 23.5,
    lon: 118.2,
    indiaImpact:
      "Semiconductor foundry and electronics assembly nexus; influences global tech hardware cycles, auto chips, and Asian risk sentiment.",
    linkedSectors: ["Nifty IT", "Auto & Electronics", "Defence"],
    sectorFilterKey: "it-pharma",
    scanFormula: "close > ema(close, 20)",
    bucketId: "ASIA_TECH_SUPPLY",
  },
]);

export type HandoffReplayStage = {
  readonly index: number;
  readonly id: string;
  readonly label: string;
  readonly istTimeLabel: string;
  readonly shortLabel: string;
  readonly activeHubId: string;
  readonly fromHubId: string | null;
  readonly toHubId: string;
  readonly focusNote: string;
  readonly durationMs: number;
};

export const HANDOFF_TOTAL_DURATION_MS = 15_000;

export const HANDOFF_REPLAY_STAGES: readonly HandoffReplayStage[] =
  Object.freeze([
    {
      index: 0,
      id: "us-close",
      label: "US Close (1:30 AM IST)",
      istTimeLabel: "01:30 IST",
      shortLabel: "US Close",
      activeHubId: "hub-new-york",
      fromHubId: "hub-new-york",
      toHubId: "hub-mumbai",
      focusNote:
        "Wall Street & US 10Y close sets the overnight FII, IT, and Pharma risk tone.",
      durationMs: 3000,
    },
    {
      index: 1,
      id: "tokyo-open",
      label: "Tokyo Open (5:30 AM)",
      istTimeLabel: "05:30 IST",
      shortLabel: "Tokyo",
      activeHubId: "hub-tokyo",
      fromHubId: "hub-new-york",
      toHubId: "hub-tokyo",
      focusNote:
        "TSE open and USD/JPY react to US yields, establishing the Asia liquidity impulse.",
      durationMs: 3000,
    },
    {
      index: 2,
      id: "singapore-open",
      label: "Singapore (6:30 AM)",
      istTimeLabel: "06:30 IST",
      shortLabel: "Singapore",
      activeHubId: "hub-singapore",
      fromHubId: "hub-tokyo",
      toHubId: "hub-singapore",
      focusNote:
        "SGX & GIFT Nifty price the opening gap handoff into Indian equities.",
      durationMs: 3000,
    },
    {
      index: 3,
      id: "mumbai-preopen",
      label: "Mumbai Pre-Open (9:00 AM)",
      istTimeLabel: "09:00 IST",
      shortLabel: "Mumbai",
      activeHubId: "hub-mumbai",
      fromHubId: "hub-singapore",
      toHubId: "hub-mumbai",
      focusNote:
        "NSE/BSE 09:00–09:15 IST pre-open absorbs overnight US, Asia, and Hormuz crude cues.",
      durationMs: 3000,
    },
    {
      index: 4,
      id: "europe-open",
      label: "Europe (1:30 PM)",
      istTimeLabel: "13:30 IST",
      shortLabel: "Europe",
      activeHubId: "hub-london",
      fromHubId: "hub-london",
      toHubId: "hub-mumbai",
      focusNote:
        "London LME & Frankfurt open drives afternoon Nifty Metal, Auto, and institutional flows.",
      durationMs: 3000,
    },
  ]);

export type EventPulseSignal = {
  readonly eventId: string;
  readonly hubId: string;
  readonly title: string;
  readonly shortTitle: string;
  readonly sourceAgency: string;
  readonly primarySourceUrl: string;
  readonly scheduledAtUTC: string | null;
  readonly scheduledDate: string;
  readonly announcedDateOnly: boolean;
  readonly countdownLabel: string;
  readonly pillLabel: string;
};

export type CalendarEventPulseInput = Pick<
  EconomicEvent,
  | "eventId"
  | "canonicalSourceId"
  | "sourceAgency"
  | "primarySourceUrl"
  | "country"
  | "title"
  | "scheduledAtUTC"
  | "scheduledDate"
  | "announcedDateOnly"
>;

function mapEventToHubId(ev: CalendarEventPulseInput): string {
  if (ev.canonicalSourceId === "RBI" || ev.canonicalSourceId === "MOSPI" || ev.country === "IN") {
    return "hub-mumbai";
  }
  if (ev.canonicalSourceId === "ECB" || ev.country === "EU") {
    return "hub-london";
  }
  if (ev.canonicalSourceId === "EIA") {
    return "chokepoint-hormuz";
  }
  return "hub-new-york";
}

function compactEventShortTitle(ev: CalendarEventPulseInput): string {
  const t = ev.title;
  if (/FOMC/i.test(t)) return "FOMC";
  if (/U\.?S\.?\s*CPI|Consumer Price Index/i.test(t) && ev.country === "US") {
    return "US CPI";
  }
  if (/Nonfarm|Employment/i.test(t) && ev.country === "US") return "US Jobs";
  if (/PCE/i.test(t)) return "US PCE";
  if (/GDP/i.test(t) && ev.country === "US") return "US GDP";
  if (/RBI|MPC/i.test(t)) return "RBI MPC";
  if (/CPI/i.test(t) && ev.country === "IN") return "India CPI";
  if (/GDP/i.test(t) && ev.country === "IN") return "India GDP";
  if (/Budget/i.test(t)) return "Union Budget";
  if (/ECB/i.test(t)) return "ECB Rate";
  if (/Petroleum|Crude|EIA/i.test(t)) return "EIA Crude";
  return t.length > 18 ? t.slice(0, 17).trimEnd() + "…" : t;
}

function istDateYmd(nowMs: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
}

/**
 * Pure 48-hour Event Pulse builder wired to D1 Economic Calendar.
 * Strictly honest:
 * - Never invents wall-clock hours when `announcedDateOnly === true`.
 * - Never emits HIGH/MEDIUM/LOW impact badges.
 */
export function buildEventPulseSignals(
  events: readonly CalendarEventPulseInput[],
  nowMs = Date.now(),
): EventPulseSignal[] {
  const windowMs = 48 * 3_600_000;
  const todayIst = istDateYmd(nowMs);
  const todayMidnightMs = Date.parse(`${todayIst}T00:00:00Z`);
  const candidates: (EventPulseSignal & { sortMs: number })[] = [];

  for (const ev of events) {
    const shortTitle = compactEventShortTitle(ev);
    const hubId = mapEventToHubId(ev);

    if (!ev.announcedDateOnly && ev.scheduledAtUTC) {
      const targetMs = Date.parse(ev.scheduledAtUTC);
      if (!Number.isFinite(targetMs)) continue;
      const diffMs = targetMs - nowMs;
      if (diffMs < 0 || diffMs > windowMs) continue;
      const totalHours = Math.floor(diffMs / 3_600_000);
      const countdownLabel =
        totalHours < 1
          ? "<1h"
          : totalHours < 24
            ? `${totalHours}h`
            : `${Math.floor(totalHours / 24)}d ${totalHours % 24}h`;
      candidates.push({
        eventId: ev.eventId,
        hubId,
        title: ev.title,
        shortTitle,
        sourceAgency: ev.sourceAgency,
        primarySourceUrl: ev.primarySourceUrl,
        scheduledAtUTC: ev.scheduledAtUTC,
        scheduledDate: ev.scheduledDate,
        announcedDateOnly: false,
        countdownLabel,
        pillLabel: `${shortTitle} · ${countdownLabel}`,
        sortMs: targetMs,
      });
      continue;
    }

    // Date-only official announcements: never invent hours/minutes!
    if (/^\d{4}-\d{2}-\d{2}$/.test(ev.scheduledDate)) {
      const dateMs = Date.parse(`${ev.scheduledDate}T00:00:00Z`);
      if (!Number.isFinite(dateMs) || !Number.isFinite(todayMidnightMs)) {
        continue;
      }
      const dayDiff = Math.round((dateMs - todayMidnightMs) / 86_400_000);
      if (dayDiff < 0 || dayDiff > 2) continue;
      const countdownLabel = dayDiff === 0 ? "Today" : `${dayDiff}d`;
      candidates.push({
        eventId: ev.eventId,
        hubId,
        title: ev.title,
        shortTitle,
        sourceAgency: ev.sourceAgency,
        primarySourceUrl: ev.primarySourceUrl,
        scheduledAtUTC: null,
        scheduledDate: ev.scheduledDate,
        announcedDateOnly: true,
        countdownLabel,
        pillLabel: `${shortTitle} · ${countdownLabel}`,
        sortMs: dateMs + 12 * 3_600_000,
      });
    }
  }

  candidates.sort((a, b) => a.sortMs - b.sortMs);
  // Keep earliest upcoming pulse per hub so pins never stack/collide
  const byHub = new Map<string, EventPulseSignal>();
  for (const c of candidates) {
    if (!byHub.has(c.hubId)) {
      const { sortMs: _ignore, ...signal } = c;
      void _ignore;
      byHub.set(c.hubId, signal);
    }
  }
  return Array.from(byHub.values());
}

type SensitivityVector = Readonly<Partial<Record<MacroExposureBucketId, number>>>;

function symbolMacroSensitivity(rawSymbol: string): SensitivityVector {
  const normalized = rawSymbol.trim().toUpperCase();
  const withPrefix = normalized.includes(":")
    ? normalized
    : `NSE:${normalized}`;

  // Specific high-sensitivity overrides first
  if (withPrefix === "NSE:ASIANPAINT" || withPrefix === "NSE:INDIGO") {
    return { CRUDE: 0.55, DOMESTIC_INDIA: 0.45 };
  }
  if (withPrefix === "NSE:RELIANCE" || withPrefix === "NSE:ONGC") {
    return { CRUDE: 0.65, DOMESTIC_INDIA: 0.25, GLOBAL_METALS_EU: 0.1 };
  }
  if (normalized === "MCX:CRUDEOIL" || normalized.startsWith("MCX:CRUDE")) {
    return { CRUDE: 0.85, US_RATES_USDINR: 0.15 };
  }
  if (normalized.startsWith("MCX:")) {
    return { US_RATES_USDINR: 0.65, GLOBAL_METALS_EU: 0.35 };
  }
  if (normalized.startsWith("ECB:") || normalized.startsWith("UST:")) {
    return { US_RATES_USDINR: 0.8, DOMESTIC_INDIA: 0.2 };
  }

  const nifty = NIFTY_50_BY_ID.get(withPrefix);
  const sector = nifty?.sector ?? registryInstrument(withPrefix)?.sector ?? "";
  const s = sector.toLowerCase();

  if (s.includes("information technology") || s === "it") {
    return {
      US_RATES_USDINR: 0.75,
      ASIA_TECH_SUPPLY: 0.15,
      DOMESTIC_INDIA: 0.1,
    };
  }
  if (s.includes("pharma")) {
    return {
      US_RATES_USDINR: 0.6,
      DOMESTIC_INDIA: 0.25,
      GLOBAL_METALS_EU: 0.15,
    };
  }
  if (s.includes("metal") || s.includes("mining")) {
    return {
      GLOBAL_METALS_EU: 0.6,
      ASIA_TECH_SUPPLY: 0.25,
      DOMESTIC_INDIA: 0.15,
    };
  }
  if (s.includes("auto")) {
    return {
      DOMESTIC_INDIA: 0.4,
      GLOBAL_METALS_EU: 0.3,
      ASIA_TECH_SUPPLY: 0.2,
      CRUDE: 0.1,
    };
  }
  if (s.includes("energy") || s.includes("oil")) {
    return { CRUDE: 0.65, DOMESTIC_INDIA: 0.25, GLOBAL_METALS_EU: 0.1 };
  }
  if (s.includes("aviation")) {
    return { CRUDE: 0.55, DOMESTIC_INDIA: 0.45 };
  }
  if (s.includes("financial") || s.includes("bank")) {
    return { DOMESTIC_INDIA: 0.75, US_RATES_USDINR: 0.2, CRUDE: 0.05 };
  }
  if (s.includes("defence") || s.includes("infrastructure") || s.includes("ports")) {
    return { DOMESTIC_INDIA: 0.65, ASIA_TECH_SUPPLY: 0.2, CRUDE: 0.15 };
  }
  if (s.includes("consumer") || s.includes("healthcare") || s.includes("telecom") || s.includes("utilities") || s.includes("materials")) {
    return { DOMESTIC_INDIA: 0.75, CRUDE: 0.15, US_RATES_USDINR: 0.1 };
  }
  return { DOMESTIC_INDIA: 0.6, US_RATES_USDINR: 0.25, CRUDE: 0.15 };
}

export type MacroExposureHoldingInput = {
  symbol: string;
  weight?: number;
};

export type MacroExposureBucketResult = {
  readonly id: MacroExposureBucketId;
  readonly label: string;
  readonly shortLabel: string;
  readonly color: string;
  readonly pct: number;
  readonly hubIds: readonly string[];
};

export type MacroExposureSummary = {
  readonly source: "PORTFOLIO" | "WATCHLIST";
  readonly symbolCount: number;
  readonly buckets: readonly MacroExposureBucketResult[];
  readonly hubIntensity: Readonly<Record<string, number>>;
  readonly summaryText: string;
};

/**
 * Computes deterministic, normalized sector-to-macro sensitivity percentages.
 * Strictly returns percentages only (zero monetary values, quantities, or PII).
 */
export function computeMacroExposure(input: {
  source: "PORTFOLIO" | "WATCHLIST";
  holdings: readonly MacroExposureHoldingInput[];
}): MacroExposureSummary {
  const clean = input.holdings
    .map((h) => ({
      symbol: typeof h.symbol === "string" ? h.symbol.trim().toUpperCase() : "",
      weight:
        input.source === "WATCHLIST"
          ? 1
          : typeof h.weight === "number" &&
              Number.isFinite(h.weight) &&
              h.weight > 0
            ? h.weight
            : 0,
    }))
    .filter((h) => h.symbol.length > 0 && h.weight > 0);

  const totalWeight = clean.reduce((sum, h) => sum + h.weight, 0);
  if (clean.length === 0 || totalWeight <= 0) {
    return {
      source: input.source,
      symbolCount: 0,
      buckets: [],
      hubIntensity: {},
      summaryText: "",
    };
  }

  const rawScores = new Map<MacroExposureBucketId, number>(
    MACRO_EXPOSURE_BUCKETS.map((b) => [b.id, 0]),
  );

  for (const item of clean) {
    const share = item.weight / totalWeight;
    const vec = symbolMacroSensitivity(item.symbol);
    let vecSum = 0;
    for (const v of Object.values(vec)) {
      if (typeof v === "number" && v > 0) vecSum += v;
    }
    if (vecSum <= 0) continue;
    for (const [bucketId, factor] of Object.entries(vec)) {
      if (typeof factor !== "number" || factor <= 0) continue;
      const id = bucketId as MacroExposureBucketId;
      rawScores.set(id, (rawScores.get(id) ?? 0) + share * (factor / vecSum));
    }
  }

  // Largest-remainder integer rounding so visible buckets sum cleanly to 100%
  const activeRaw = MACRO_EXPOSURE_BUCKETS.map((meta) => {
    const exact = (rawScores.get(meta.id) ?? 0) * 100;
    const floor = Math.floor(exact);
    return { meta, exact, floor, rem: exact - floor };
  }).filter((r) => r.exact >= 0.5);

  if (activeRaw.length === 0) {
    return {
      source: input.source,
      symbolCount: clean.length,
      buckets: [],
      hubIntensity: {},
      summaryText: "",
    };
  }

  let remainder = 100 - activeRaw.reduce((s, r) => s + r.floor, 0);
  const byRem = [...activeRaw].sort((a, b) => b.rem - a.rem);
  const pctMap = new Map<MacroExposureBucketId, number>();
  for (const r of activeRaw) pctMap.set(r.meta.id, r.floor);
  for (let i = 0; i < byRem.length && remainder > 0; i++) {
    const id = byRem[i].meta.id;
    pctMap.set(id, (pctMap.get(id) ?? 0) + 1);
    remainder -= 1;
  }

  const buckets: MacroExposureBucketResult[] = activeRaw
    .map((r) => ({
      id: r.meta.id,
      label: r.meta.label,
      shortLabel: r.meta.shortLabel,
      color: r.meta.color,
      pct: pctMap.get(r.meta.id) ?? 0,
      hubIds: r.meta.hubIds,
    }))
    .filter((b) => b.pct > 0)
    .sort((a, b) => b.pct - a.pct);

  const hubIntensity: Record<string, number> = {};
  for (const b of buckets) {
    const intensity = Math.max(0.15, Math.min(1, b.pct / 100));
    for (const hubId of b.hubIds) {
      hubIntensity[hubId] = Math.max(hubIntensity[hubId] ?? 0, intensity);
    }
  }

  const summaryText = buckets
    .map((b) => `${b.pct}% ${b.shortLabel}`)
    .join(" · ");

  return {
    source: input.source,
    symbolCount: clean.length,
    buckets,
    hubIntensity,
    summaryText,
  };
}
