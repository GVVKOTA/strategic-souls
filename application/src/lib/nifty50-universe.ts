/**
 * Strategic Souls — Canonical Static Nifty 50 NSE Equity Registry.
 *
 * Strictly 50 unique current NSE Nifty 50 constituents (incorporating all
 * official NSE Indices rebalances through 30 September 2026: BEL, TRENT,
 * ETERNAL, JIOFIN, INDIGO, MAXHEALTH, TMPV, and BSE replacing WIPRO).
 */

export interface Nifty50Entry {
  readonly id: string;
  readonly symbol: string;
  readonly providerSymbol: string;
  readonly providerFallbacks?: readonly string[];
  readonly name: string;
  readonly sector: string;
  readonly aliases: readonly string[];
}

type Nifty50SeedTuple = readonly [
  symbol: string,
  name: string,
  sector: string,
  extraAliases?: readonly string[],
  providerFallbacks?: readonly string[],
];

const NIFTY_50_SEEDS: readonly Nifty50SeedTuple[] = [
  ["RELIANCE", "Reliance Industries", "Energy & Conglomerate", ["RIL", "RELIANCE INDUSTRIES"]],
  ["TCS", "Tata Consultancy Services", "Information Technology", ["TATA CONSULTANCY"]],
  ["HDFCBANK", "HDFC Bank", "Financial Services · Banking", ["HDFC", "HDFC BANK"]],
  ["ICICIBANK", "ICICI Bank", "Financial Services · Banking", ["ICICI", "ICICI BANK"]],
  ["INFY", "Infosys", "Information Technology", ["INFOSYS"]],
  ["BHARTIARTL", "Bharti Airtel", "Telecommunications", ["AIRTEL", "BHARTI AIRTEL"]],
  ["SBIN", "State Bank of India", "Financial Services · Banking", ["SBI", "STATE BANK"]],
  ["ITC", "ITC Limited", "Consumer Staples", ["ITC LTD"]],
  ["LT", "Larsen & Toubro", "Infrastructure & Engineering", ["L&T", "LARSEN"]],
  ["AXISBANK", "Axis Bank", "Financial Services · Banking", ["AXIS", "AXIS BANK"]],
  ["KOTAKBANK", "Kotak Mahindra Bank", "Financial Services · Banking", ["KOTAK", "KOTAK BANK"]],
  ["BAJFINANCE", "Bajaj Finance", "Financial Services · NBFC", ["BAJAJ FINANCE"]],
  ["HINDUNILVR", "Hindustan Unilever", "Consumer Staples", ["HUL", "HINDUSTAN UNILEVER"]],
  ["MARUTI", "Maruti Suzuki India", "Automobile", ["MARUTI SUZUKI", "MSIL"]],
  ["SUNPHARMA", "Sun Pharmaceutical Industries", "Pharmaceuticals", ["SUN PHARMA"]],
  ["TITAN", "Titan Company", "Consumer Discretionary", ["TITAN COMPANY"]],
  ["ASIANPAINT", "Asian Paints", "Consumer Discretionary", ["ASIAN PAINTS"]],
  ["HCLTECH", "HCL Technologies", "Information Technology", ["HCL", "HCL TECH"]],
  ["ULTRACEMCO", "UltraTech Cement", "Materials · Cement", ["ULTRATECH"]],
  ["NTPC", "NTPC Limited", "Utilities · Power"],
  ["POWERGRID", "Power Grid Corp of India", "Utilities · Power", ["POWER GRID"]],
  ["ONGC", "Oil & Natural Gas Corp", "Energy · Oil & Gas"],
  ["TATASTEEL", "Tata Steel", "Metals & Mining", ["TATA STEEL"]],
  ["ADANIENT", "Adani Enterprises", "Conglomerate", ["ADANI"]],
  ["M&M", "Mahindra & Mahindra", "Automobile", ["MAHINDRA", "MM"], ["Mahindra & Mahindra"]],
  ["BAJAJ-AUTO", "Bajaj Auto", "Automobile", ["BAJAJ AUTO"], ["Bajaj Auto"]],
  ["BAJAJFINSV", "Bajaj Finserv", "Financial Services", ["BAJAJ FINSERV"]],
  ["NESTLEIND", "Nestle India", "Consumer Staples", ["NESTLE"]],
  ["JSWSTEEL", "JSW Steel", "Metals & Mining", ["JSW"]],
  ["COALINDIA", "Coal India", "Metals & Mining", ["COAL INDIA"]],
  ["ADANIPORTS", "Adani Ports & SEZ", "Infrastructure · Ports", ["ADANI PORTS"]],
  ["DRREDDY", "Dr. Reddy's Laboratories", "Pharmaceuticals", ["DR REDDY"]],
  ["CIPLA", "Cipla", "Pharmaceuticals"],
  ["EICHERMOT", "Eicher Motors", "Automobile", ["EICHER", "ROYAL ENFIELD"]],
  ["GRASIM", "Grasim Industries", "Materials"],
  ["HINDALCO", "Hindalco Industries", "Metals & Mining", ["HINDALCO"]],
  ["TECHM", "Tech Mahindra", "Information Technology", ["TECH MAHINDRA"]],
  ["APOLLOHOSP", "Apollo Hospitals", "Healthcare", ["APOLLO"]],
  ["HDFCLIFE", "HDFC Life Insurance", "Financial Services · Insurance", ["HDFC LIFE"]],
  ["SBILIFE", "SBI Life Insurance", "Financial Services · Insurance", ["SBI LIFE"]],
  ["SHRIRAMFIN", "Shriram Finance", "Financial Services · NBFC", ["SHRIRAM"]],
  ["TATACONSUM", "Tata Consumer Products", "Consumer Staples", ["TATA CONSUMER"]],
  ["TRENT", "Trent Limited", "Consumer Discretionary · Retail", ["TRENT", "ZUDIO"]],
  ["BEL", "Bharat Electronics", "Defence & Aerospace", ["BHARAT ELECTRONICS"]],
  ["ETERNAL", "Eternal (Zomato)", "Consumer Tech", ["ZOMATO", "ETERNAL", "BLINKIT"], ["ZOMATO", "Eternal"]],
  ["JIOFIN", "Jio Financial Services", "Financial Services", ["JIO FINANCIAL"], ["Jio Financial Services"]],
  ["INDIGO", "InterGlobe Aviation (IndiGo)", "Aviation", ["INTERGLOBE"], ["InterGlobe Aviation"]],
  ["MAXHEALTH", "Max Healthcare Institute", "Healthcare", [], ["Max Healthcare"]],
  ["TMPV", "Tata Motors Passenger Vehicles", "Automobile", ["TATA MOTORS", "TATAMOTORS", "TAMO"], ["TATAMOTORS", "Tata Motors"]],
  ["BSE", "BSE Limited", "Financial Services · Exchanges", ["BSE LTD", "BOMBAY STOCK EXCHANGE"], ["BSE Limited"]],
];

export function validateNifty50Universe(entries: readonly Nifty50Entry[]): void {
  if (!Array.isArray(entries) || entries.length !== 50) {
    throw new Error(`Canonical Nifty 50 universe must contain strictly 50 stocks (got ${entries?.length ?? 0}).`);
  }
  const seenIds = new Set<string>();
  const seenSymbols = new Set<string>();
  for (const item of entries) {
    if (!/^NSE:[A-Z0-9&-]+$/.test(item.id)) {
      throw new Error(`Invalid canonical Nifty 50 ID: ${item.id}`);
    }
    if (!/^[A-Z0-9&-]+$/.test(item.providerSymbol)) {
      throw new Error(`Invalid Nifty 50 providerSymbol: ${item.providerSymbol}`);
    }
    if (!item.name.trim() || !item.sector.trim()) {
      throw new Error(`Missing name or sector for ${item.id}`);
    }
    if (seenIds.has(item.id) || seenSymbols.has(item.symbol)) {
      throw new Error(`Duplicate Nifty 50 constituent: ${item.id}`);
    }
    seenIds.add(item.id);
    seenSymbols.add(item.symbol);
  }
}

export const NIFTY_50_UNIVERSE: readonly Nifty50Entry[] = Object.freeze(
  NIFTY_50_SEEDS.map(([symbol, name, sector, extraAliases, providerFallbacks]) => {
    const upper = symbol.toUpperCase();
    const aliases = [...new Set([upper, name.toUpperCase(), ...(extraAliases ?? [])])];
    return Object.freeze({
      id: `NSE:${upper}`,
      symbol: upper,
      providerSymbol: upper,
      ...(providerFallbacks?.length ? { providerFallbacks: Object.freeze([...providerFallbacks]) } : {}),
      name,
      sector,
      aliases: Object.freeze(aliases),
    });
  }),
);

validateNifty50Universe(NIFTY_50_UNIVERSE);

export const NIFTY_50_IDS: readonly string[] = Object.freeze(
  NIFTY_50_UNIVERSE.map((entry) => entry.id),
);

export const NIFTY_50_BY_ID: ReadonlyMap<string, Nifty50Entry> = new Map(
  NIFTY_50_UNIVERSE.map((entry) => [entry.id, entry]),
);
