import { env } from "cloudflare:workers";
import { normalizeIndianReportPeriods } from "./indian-report-periods";
export type { IndianReportPeriod } from "./indian-report-periods";
import type {
  Instrument,
  ProviderConfig,
  ProviderHealth,
  ProviderId,
  Rights,
  SharedHistoryGrant,
} from "./data-types";

export const INDIAN_API_HOSTS = [
  "stock.indianapi.in",
  "dev.indianapi.in",
  "analyst.indianapi.in",
  "pro.indianapi.in",
] as const;

export const DEFAULT_INDIAN_API_HOST = "stock.indianapi.in";

export function isValidIndianApiHost(host: unknown): host is string {
  return (
    typeof host === "string" &&
    (INDIAN_API_HOSTS as readonly string[]).includes(host.trim())
  );
}

export const PROVIDERS = {
  INDIANAPI: {
    label: "IndianAPI · NSE daily close, volume & MCX commodities",
    secret: "INDIA_API_KEY",
    docs: "https://indianapi.in/documentation/indian-stock-market",
    rightsUrl: "https://indianapi.in/legal/terms",
    markets: ["NSE", "MCX"],
    datasets: ["prices", "fundamentals"],
    status: "Sole active exchange market-data provider (daily close + volume; MCX commodities)",
  },
} as const;

export const EMPTY_HEALTH: ProviderHealth = {
  state: "NOT_CONFIGURED",
  checkedAt: null,
  lastEventAt: null,
  message: "Configure INDIA_API_KEY server secret to enable IndianAPI market data.",
  accepted: [],
  rejected: [],
  callsToday: 0,
  quotaRemaining: 0,
  latencyMs: null,
};

const string = (v: unknown, min: number, max: number) => {
  if (typeof v !== "string" || v.trim().length < min || v.trim().length > max) {
    throw new Error(`Enter ${min}–${max} characters.`);
  }
  return v.trim();
};

export function providerId(v: unknown): ProviderId {
  if (v !== "INDIANAPI") {
    throw new Error("Only INDIANAPI is supported as an exchange market-data provider.");
  }
  return v;
}

function validSecret(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 8 &&
    value.length <= 2048 &&
    !/\s/.test(value)
  );
}

export function resolveIndianApiConfig(
  environment: Record<string, unknown> = env as unknown as Record<string, unknown>,
): { configured: boolean; key: string | null; host: string; keyStatus: "CONFIGURED" | "MISSING" | "MALFORMED" } {
  const rawKey = environment.INDIA_API_KEY;
  const keyStatus =
    rawKey === undefined || rawKey === null || rawKey === ""
      ? "MISSING"
      : validSecret(rawKey)
        ? "CONFIGURED"
        : "MALFORMED";
  const rawHost = environment.INDIA_API_HOST;
  const host = isValidIndianApiHost(rawHost) ? rawHost.trim() : DEFAULT_INDIAN_API_HOST;
  return {
    configured: keyStatus === "CONFIGURED",
    key: keyStatus === "CONFIGURED" ? (rawKey as string) : null,
    host,
    keyStatus,
  };
}

export function secretFrom(
  provider: ProviderId,
  environment: Record<string, unknown>,
): string | null {
  if (provider !== "INDIANAPI") return null;
  return resolveIndianApiConfig(environment).key;
}

export function inspectProviderSecretStatus(
  provider: ProviderId,
  environment: Record<string, unknown>,
) {
  const cfg = provider === "INDIANAPI" ? resolveIndianApiConfig(environment) : null;
  return {
    configured: cfg?.configured === true,
    source: cfg?.configured ? "INDIA_API_KEY" : "MISSING",
    envVar: "INDIA_API_KEY",
  } as const;
}

export function validateInstrument(value: unknown, provider: ProviderId): Instrument {
  if (provider !== "INDIANAPI") {
    throw new Error("Only INDIANAPI instrument mappings are supported.");
  }
  const v = value as Instrument;
  if (!v || typeof v !== "object") {
    throw new Error("Instrument mapping required.");
  }
  const id = string(v.id, 3, 80);
  const symbol = string(v.providerSymbol, 1, 60);
  if (!/^[A-Z0-9^._:&-]+$/.test(id) || !/^[A-Z0-9^._&-]+$/.test(symbol)) {
    throw new Error("Use exact source identifiers, not a URL or expression.");
  }
  const validEquity =
    v.type === "EQUITY" &&
    v.market === "NSE" &&
    id === "NSE:" + symbol &&
    v.mic === "XNSE" &&
    v.currency === "INR" &&
    v.timezone === "Asia/Kolkata";
  const validMcx =
    v.type === "FUTURE" &&
    v.market === "MCX" &&
    id.startsWith("MCX:") &&
    v.mic === "XMCX" &&
    v.currency === "INR" &&
    v.timezone === "Asia/Kolkata";
  if (!validEquity && !validMcx) {
    throw new Error(
      "Map a verified NSE equity or MCX commodity contract in INR with Asia/Kolkata timezone.",
    );
  }
  return {
    id,
    name: string(v.name, 1, 120),
    symbol: string(v.symbol, 1, 60),
    providerSymbol: symbol,
    market: v.market,
    mic: v.mic,
    type: v.type,
    currency: v.currency,
    unit: string(v.unit, 1, 80),
    timezone: v.timezone,
    ...(v.type === "FUTURE" && v.expiry
      ? { expiry: v.expiry, lotSize: v.lotSize, tickSize: v.tickSize }
      : {}),
  };
}

export function verifiedCreditWindow(window: SharedHistoryGrant["creditWindow"]) {
  if (!window || typeof window.startsAt !== "string" || typeof window.endsAt !== "string") {
    return null;
  }
  const start = Date.parse(window.startsAt);
  const end = Date.parse(window.endsAt);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end <= start ||
    end - start > 366 * 86_400_000 ||
    !Number.isInteger(window.availableCredits) ||
    window.availableCredits < 1 ||
    window.availableCredits > 1_000_000 ||
    !Number.isInteger(window.callsPerMinute) ||
    window.callsPerMinute < 1 ||
    window.callsPerMinute > 600
  ) {
    return null;
  }
  return {
    ...window,
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(end).toISOString(),
  };
}

export function rightsActive(
  config: ProviderConfig,
  need: "display" | "analysis" | "storage",
  now = Date.now(),
) {
  return (
    config.enabled &&
    config.rights.verified &&
    config.rights[need] &&
    (!config.constituentGrant || Date.parse(config.constituentGrant.expiresAt) > now) &&
    Date.parse(config.rights.expiresAt) > now
  );
}

export function validateConfig(value: unknown): ProviderConfig {
  const v = value as ProviderConfig;
  if (!v || typeof v !== "object") throw new Error("Provider configuration required.");
  const p = providerId(v.provider);
  const r = v.rights as Rights;
  if (
    !r ||
    typeof r !== "object" ||
    ["display", "analysis", "storage", "redistribution", "verified"].some(
      (k) => typeof r[k as keyof Rights] !== "boolean",
    ) ||
    !Number.isInteger(r.cacheSeconds) ||
    r.cacheSeconds < 0 ||
    r.cacheSeconds > 900 ||
    !/^\d{4}-\d{2}-\d{2}T/.test(r.expiresAt) ||
    !Number.isFinite(Date.parse(r.expiresAt))
  ) {
    throw new Error("Record explicit rights, expiry and a 0–900 second cache allowance.");
  }
  const contractReference = string(r.contractReference, 3, 200);
  if (!Array.isArray(v.instruments) || v.instruments.length < 1 || v.instruments.length > 800) {
    throw new Error("Map 1–800 exact instruments.");
  }
  const instruments = v.instruments.map((i) => validateInstrument(i, p));
  return {
    provider: p,
    enabled: Boolean(v.enabled),
    priority: Number.isInteger(v.priority) ? v.priority : 1,
    version: Number.isInteger(v.version) && v.version >= 0 ? v.version : 0,
    rights: {
      display: r.display,
      analysis: r.analysis,
      storage: r.storage,
      redistribution: r.redistribution,
      derivedDisplay: r.derivedDisplay === true,
      verified: r.verified,
      cacheSeconds: r.cacheSeconds,
      expiresAt: r.expiresAt,
      contractReference,
    },
    instruments,
    datasets: [...new Set(v.datasets)],
    dailyCallLimit: Number.isInteger(v.dailyCallLimit) ? v.dailyCallLimit : 500,
    lastWrite: string(v.lastWrite, 16, 80),
  };
}

export class ProviderFailure extends Error {
  constructor(
    public code:
      | "AUTH_FAILED"
      | "RATE_LIMITED"
      | "QUOTA_EXCEEDED"
      | "LOCAL_RATE_BUDGET"
      | "PROVIDER_DOWN"
      | "UNSUPPORTED_ENDPOINT"
      | "INVALID_DATA",
    message: string,
    public retryAfterMs?: number,
    public httpStatus?: number,
  ) {
    super(message);
  }
}

export async function fetchProviderJson(
  url: URL,
  headers: Record<string, string>,
  fetcher: typeof fetch = fetch,
  timeoutMs = 8000,
) {
  if (
    !(INDIAN_API_HOSTS as readonly string[]).includes(url.hostname) ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new ProviderFailure("INVALID_DATA", "Provider address is not permitted.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(url.toString(), {
      headers: { Accept: "application/json", ...headers },
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) {
      throw new ProviderFailure(
        "AUTH_FAILED",
        "IndianAPI rejected authentication or endpoint access on the active plan.",
        undefined,
        response.status,
      );
    }
    if (response.status === 402) {
      throw new ProviderFailure(
        "QUOTA_EXCEEDED",
        "IndianAPI plan credit limit reached.",
        30 * 60_000,
        402,
      );
    }
    if (response.status === 404) {
      throw new ProviderFailure(
        "UNSUPPORTED_ENDPOINT",
        "Endpoint not available on the current IndianAPI plan.",
        undefined,
        404,
      );
    }
    if (response.status === 429) {
      const retry = response.headers.get("Retry-After");
      const retryAt =
        retry && /^\d+$/.test(retry)
          ? Number(retry) * 1000
          : Date.parse(retry ?? "") - Date.now();
      throw new ProviderFailure(
        "RATE_LIMITED",
        "IndianAPI request quota or rate limit reached.",
        Number.isFinite(retryAt) ? Math.max(60_000, retryAt) : 15 * 60_000,
        429,
      );
    }
    if (
      !response.ok ||
      response.redirected ||
      response.status >= 300 ||
      (response.url && new URL(response.url).href !== url.href)
    ) {
      throw new ProviderFailure(
        "PROVIDER_DOWN",
        "IndianAPI is temporarily unavailable.",
        undefined,
        response.status,
      );
    }
    if (Number(response.headers.get("content-length") || 0) > 1_200_000) {
      throw new ProviderFailure("INVALID_DATA", "IndianAPI response exceeds the data budget.");
    }
    const reader = response.body?.getReader();
    if (!reader) {
      throw new ProviderFailure("INVALID_DATA", "IndianAPI returned an empty response.");
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1_200_000) {
        await reader.cancel().catch(() => {});
        throw new ProviderFailure("INVALID_DATA", "IndianAPI response exceeds the data budget.");
      }
      chunks.push(value);
    }
    const all = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      all.set(chunk, offset);
      offset += chunk.length;
    }
    try {
      return JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(all));
    } catch {
      throw new ProviderFailure("INVALID_DATA", "IndianAPI returned invalid JSON.");
    }
  } catch (e) {
    if (e instanceof ProviderFailure) throw e;
    throw new ProviderFailure(
      "PROVIDER_DOWN",
      "IndianAPI response could not be verified. Retry later.",
    );
  } finally {
    clearTimeout(timer);
  }
}

export type IndianDailyPrice = {
  date: string;
  close: number;
  volume: number | null;
};

export type IndianApiPeriod = "1m" | "6m" | "1yr" | "3yr" | "5yr" | "10yr" | "max";

export function indianApiPeriodForStartDate(fromDate?: string, nowMs = Date.now()): IndianApiPeriod {
  if (!fromDate || !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) return "1yr";
  const ms = Date.parse(`${fromDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return "1yr";
  const days = Math.max(0, Math.ceil((nowMs - ms) / 86_400_000));
  if (days <= 30) return "1m";
  if (days <= 180) return "6m";
  if (days <= 365) return "1yr";
  if (days <= 1095) return "3yr";
  if (days <= 1825) return "5yr";
  if (days <= 3650) return "10yr";
  return "max";
}

export async function indianReportPeriods(
  symbol: string,
  secret: string,
  host: unknown = DEFAULT_INDIAN_API_HOST,
  fetcher = fetch,
) {
  if (!isValidIndianApiHost(host)) {
    throw new ProviderFailure("INVALID_DATA", "Invalid IndianAPI hostname.");
  }
  const url = new URL("/stock", `https://${host}`);
  url.searchParams.set("name", symbol);
  const data = await fetchProviderJson(url, { "X-API-Key": secret }, fetcher);
  try {
    return normalizeIndianReportPeriods(data, symbol);
  } catch {
    throw new ProviderFailure(
      "INVALID_DATA",
      "The reported company identity or statement history is unavailable.",
    );
  }
}

export async function indianDailyPrices(
  symbol: string,
  secret: string,
  host: unknown = DEFAULT_INDIAN_API_HOST,
  fetcher = fetch,
  period: IndianApiPeriod = "1yr",
  timeoutMs = 8000,
): Promise<IndianDailyPrice[]> {
  if (!isValidIndianApiHost(host)) {
    throw new ProviderFailure("INVALID_DATA", "Invalid IndianAPI hostname.");
  }
  const url = new URL("/historical_data", `https://${host}`);
  url.search = new URLSearchParams({
    stock_name: symbol,
    period,
    filter: "price",
  }).toString();
  const body = (await fetchProviderJson(
    url,
    { "X-API-Key": secret },
    fetcher,
    timeoutMs,
  )) as {
    datasets?: {
      metric?: string;
      label?: string;
      meta?: { is_weekly?: boolean };
      values?: unknown[];
    }[];
  };
  const series = Array.isArray(body?.datasets)
    ? body.datasets.filter(
        (item) =>
          item?.metric === "Price" &&
          (item.label === "Price on NSE" || item.label === "Price on BSE") &&
          item.meta?.is_weekly !== true,
      )
    : [];
  const preferred =
    series.find((s) => s.label === "Price on NSE") ??
    (series.length === 1 ? series[0] : undefined);
  const rows = preferred?.values;
  if (!Array.isArray(rows) || !rows.length || rows.length > 4000) {
    throw new ProviderFailure("INVALID_DATA", "Daily NSE price history is unavailable.");
  }
  const volume = new Map<string, number>();
  const volumeSeries = body.datasets?.filter(
    (item) => item?.metric === "Volume" && item.label === "Volume",
  );
  if (
    volumeSeries?.length === 1 &&
    volumeSeries[0].meta?.is_weekly !== true &&
    Array.isArray(volumeSeries[0].values)
  ) {
    for (const row of volumeSeries[0].values) {
      if (
        Array.isArray(row) &&
        typeof row[0] === "string" &&
        typeof row[1] === "number" &&
        Number.isFinite(row[1]) &&
        row[1] >= 0 &&
        !volume.has(row[0])
      ) {
        volume.set(row[0], Math.round(row[1]));
      }
    }
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(Date.now());
  const prices: IndianDailyPrice[] = [];
  for (const pair of rows) {
    const [day, raw] = Array.isArray(pair) ? pair : [];
    const close =
      typeof raw === "number" || (typeof raw === "string" && /^\d+(?:\.\d+)?$/.test(raw))
        ? Number(raw)
        : NaN;
    const stamp = typeof day === "string" ? Date.parse(day) : NaN;
    if (
      typeof day !== "string" ||
      !Number.isFinite(stamp) ||
      day > today ||
      new Date(stamp).toISOString().slice(0, 10) !== day ||
      !Number.isFinite(close) ||
      close <= 0 ||
      (prices.length && day <= prices[prices.length - 1].date)
    ) {
      throw new ProviderFailure("INVALID_DATA", "Invalid or unordered daily price history.");
    }
    prices.push({ date: day, close, volume: volume.get(day) ?? null });
  }
  return prices;
}

export type IndianStockQuoteSnapshot = {
  symbol: string;
  companyName: string;
  industry: string | null;
  priceNse: number | null;
  priceBse: number | null;
  percentChange: number | null;
  yearHigh: number | null;
  yearLow: number | null;
};

function parsePositiveFloat(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  if (typeof v === "string") {
    const n = Number(v.replace(/,/g, "").trim());
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

function parseSignedFloat(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v.replace(/,/g, "").trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export async function indianStockQuote(
  symbol: string,
  secret: string,
  host: unknown = DEFAULT_INDIAN_API_HOST,
  fetcher = fetch,
  timeoutMs = 7000,
): Promise<IndianStockQuoteSnapshot> {
  if (!isValidIndianApiHost(host)) {
    throw new ProviderFailure("INVALID_DATA", "Invalid IndianAPI hostname.");
  }
  const url = new URL("/stock", `https://${host}`);
  url.searchParams.set("name", symbol);
  const data = (await fetchProviderJson(
    url,
    { "X-API-Key": secret },
    fetcher,
    timeoutMs,
  )) as Record<string, unknown>;
  if (!data || typeof data !== "object" || typeof data.error === "string") {
    throw new ProviderFailure("INVALID_DATA", "Stock quote not found on IndianAPI.");
  }
  const cp = (data.currentPrice ?? {}) as Record<string, unknown>;
  const priceNse = parsePositiveFloat(cp.NSE);
  const priceBse = parsePositiveFloat(cp.BSE);
  if (priceNse === null && priceBse === null) {
    throw new ProviderFailure("INVALID_DATA", "No valid NSE/BSE price returned by IndianAPI.");
  }
  return {
    symbol: symbol.toUpperCase(),
    companyName:
      typeof data.companyName === "string" && data.companyName.trim()
        ? data.companyName.trim()
        : symbol.toUpperCase(),
    industry: typeof data.industry === "string" ? data.industry.trim() : null,
    priceNse,
    priceBse,
    percentChange: parseSignedFloat(data.percentChange),
    yearHigh: parsePositiveFloat(data.yearHigh),
    yearLow: parsePositiveFloat(data.yearLow),
  };
}

export type IndianMcxCommodityContract = {
  product: string;
  productMonth: string;
  expiry: string;
  expiryIso: string | null;
  ltp: number;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  change: number | null;
  changePct: number | null;
  volume: number | null;
  openInterest: number | null;
  unit: string;
  quotationLot: string;
  lastTradedTimeIst: string | null;
  lastTradedTimeUtc: string | null;
};

function parseMcxExpiryIso(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const ms = Date.parse(`${raw.trim()} 00:00:00 UTC`);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;
}

function parseMcxIstTimestamp(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const ms = Date.parse(`${m[1]}T${m[2]}+05:30`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export async function indianCommodities(
  secret: string,
  host: unknown = DEFAULT_INDIAN_API_HOST,
  fetcher = fetch,
  timeoutMs = 7000,
): Promise<IndianMcxCommodityContract[]> {
  if (!isValidIndianApiHost(host)) {
    throw new ProviderFailure("INVALID_DATA", "Invalid IndianAPI hostname.");
  }
  const url = new URL("/commodities", `https://${host}`);
  const data = await fetchProviderJson(url, { "X-API-Key": secret }, fetcher, timeoutMs);
  if (!Array.isArray(data)) {
    throw new ProviderFailure("INVALID_DATA", "Unexpected IndianAPI commodities payload.");
  }
  const out: IndianMcxCommodityContract[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const product = typeof row.product === "string" ? row.product.trim().toUpperCase() : "";
    const ltp = parsePositiveFloat(row.last_traded_price);
    if (!product || ltp === null) continue;
    out.push({
      product,
      productMonth: typeof row.product_month === "string" ? row.product_month.trim() : "",
      expiry: typeof row.expiry === "string" ? row.expiry.trim() : "",
      expiryIso: parseMcxExpiryIso(row.expiry),
      ltp,
      open: parsePositiveFloat(row.open_price),
      high: parsePositiveFloat(row.high_price),
      low: parsePositiveFloat(row.low_price),
      prevClose: parsePositiveFloat(row.close_price),
      change: parseSignedFloat(row.change),
      changePct: parseSignedFloat(row.per_change),
      volume: parseSignedFloat(row.total_quantity_traded),
      openInterest: parseSignedFloat(row.open_interest),
      unit: typeof row.price_quotation_unit === "string" ? row.price_quotation_unit.trim() : "INR",
      quotationLot: typeof row.quotation_lot === "string" ? row.quotation_lot.trim() : "1",
      lastTradedTimeIst:
        typeof row.last_traded_time === "string" ? row.last_traded_time.trim() : null,
      lastTradedTimeUtc: parseMcxIstTimestamp(row.last_traded_time ?? row.messageTime),
    });
  }
  return out;
}

export async function indianUsageProbe(
  secret: string,
  host: unknown = DEFAULT_INDIAN_API_HOST,
  fetcher = fetch,
  timeoutMs = 5000,
): Promise<{
  supported: boolean;
  remainingCredits: number | null;
  limitCredits: number | null;
  httpStatus: number;
  note: string;
}> {
  if (!isValidIndianApiHost(host)) {
    return {
      supported: false,
      remainingCredits: null,
      limitCredits: null,
      httpStatus: 400,
      note: "Invalid IndianAPI hostname.",
    };
  }
  const url = new URL("/usage", `https://${host}`);
  try {
    const body = (await fetchProviderJson(
      url,
      { "X-API-Key": secret },
      fetcher,
      timeoutMs,
    )) as Record<string, unknown>;
    const rem = parseSignedFloat(
      body?.remaining ?? body?.remaining_credits ?? body?.credits_remaining,
    );
    const lim = parseSignedFloat(body?.limit ?? body?.credit_limit ?? body?.total_credits);
    return {
      supported: true,
      remainingCredits: rem !== null ? Math.max(0, Math.floor(rem)) : null,
      limitCredits: lim !== null ? Math.max(0, Math.floor(lim)) : null,
      httpStatus: 200,
      note: "Remote /usage endpoint reported active plan balance.",
    };
  } catch (err) {
    if (err instanceof ProviderFailure) {
      return {
        supported: false,
        remainingCredits: null,
        limitCredits: null,
        httpStatus: err.httpStatus ?? 503,
        note:
          err.httpStatus === 404
            ? `/usage endpoint is not enabled on ${host}; tracking local call counter and circuit state in D1.`
            : err.message,
      };
    }
    return {
      supported: false,
      remainingCredits: null,
      limitCredits: null,
      httpStatus: 503,
      note: "Could not reach IndianAPI /usage endpoint.",
    };
  }
}
