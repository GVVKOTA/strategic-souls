/** Versioned data contracts. Missing observations never become zero or synthetic candles. */
import type {
  DataQualityState,
  ExchangeCode,
  ExchangeSessionInfo,
  ExchangeSessionState,
  SegmentType,
} from "./exchange-calendar";

export type {
  DataQualityState,
  ExchangeCode,
  ExchangeSessionInfo,
  ExchangeSessionState,
  SegmentType,
};

export const SHARED_HISTORY_LABEL = "IndianAPI daily history";
export type Interval = "30m" | "1h" | "3h" | "6h" | "1d" | "1wk" | "1mo";
export type ProviderId = "INDIANAPI";
export type Market = "NSE" | "BSE" | "MCX" | "GLOBAL";
export type MarketDataMode = "private" | "public_licensed" | "disabled";
export type MarketErrorCode =
  | "UNAUTHENTICATED"
  | "PUBLIC_LICENSE_REQUIRED"
  | "PRIVATE_DATA_DISABLED"
  | "PROVIDER_NOT_CONFIGURED"
  | "PROVIDER_AUTH_FAILED"
  | "RATE_LIMITED"
  | "QUOTA_FLOOR_REACHED"
  | "CIRCUIT_OPEN"
  | "UNSUPPORTED_ON_PLAN"
  | "INVALID_SYMBOL"
  | "TIMEOUT"
  | "UPSTREAM_ERROR";

export type InstrumentMasterEntry = {
  id: string;
  exchange: ExchangeCode;
  segment: SegmentType;
  tradingSymbol: string;
  symbol: string;
  token: string;
  name: string;
  mic: "XNSE" | "XBOM" | "XMCX";
  currency: "INR";
  unit: string;
  timezone: "Asia/Kolkata";
  expiry: string | null;
  lotSize: number;
  tickSize: number | null;
  instrumentType: string;
};

export type NormalizedMarketQuote = {
  id: string;
  exchange: ExchangeCode;
  segment: SegmentType;
  symbol: string;
  tradingSymbol: string;
  token: string;
  name: string;
  expiry: string | null;
  lotSize: number;
  tickSize: number | null;
  currency: "INR";
  unit: string;
  ltp: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  change: number | null;
  changePct: number | null;
  volume: number | null;
  openInterest: number | null;
  exchangeTimestampUTC: string | null;
  exchangeTimestampIST: string | null;
  feedTimestampUTC: string | null;
  retrievalTimestampUTC: string;
  retrievalTimestampIST: string;
  quality: DataQualityState;
  qualityLabel: string;
  marketState: ExchangeSessionState;
  isLive: boolean;
  freshnessReason: string;
  provider: string;
  sourceMode: "INDIANAPI_PRIVATE" | "INDIANAPI_PUBLIC" | "DEMO_SYNTHETIC";
  sourceUrl: string;
  errorCode: MarketErrorCode | null;
  errorMessage: string | null;
};

export type MarketQuoteResponse = {
  provider: string;
  sourceMode: "INDIANAPI_PRIVATE" | "INDIANAPI_PUBLIC" | "DEMO_SYNTHETIC";
  serverTimestampUTC: string;
  serverTimestampIST: string;
  quotes: NormalizedMarketQuote[];
  unfetched: { id: string; reason: string; errorCode: MarketErrorCode }[];
  sessions: Record<ExchangeCode, ExchangeSessionInfo>;
};

export type MarketErrorResponse = {
  error: string;
  errorCode: MarketErrorCode;
  actionHint: string;
  retryAfterMs?: number;
  serverTimestampUTC: string;
};
export type Instrument = {
  id: string;
  name: string;
  symbol: string;
  providerSymbol: string;
  market: Market;
  mic: string;
  type: "EQUITY" | "INDEX" | "FUTURE" | "FX" | "YIELD";
  currency: string;
  unit: string;
  timezone: string;
  expiry?: string;
  lotSize?: number;
  tickSize?: number;
};
export type Candle = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  adjustedClose: number | null;
  volume: number | null;
  openInterest: number | null;
  knownAt: string;
  adjustment: "RAW_OHLC_ADJUSTED_CLOSE" | "RAW" | "REFERENCE_ONLY";
  provider: string;
};
export type Reference = {
  date: string;
  close: number;
  knownAt: string;
  volume?: number | null;
};
export type Fundamental = {
  metric: string;
  value: number | null;
  unit: string;
  period: string;
  knownAt: string | null;
  basis: string;
};
export type Statement = {
  kind: "Income" | "Balance sheet" | "Cash flow";
  period: string;
  currency: string;
  basis: "Unspecified provider basis";
  qualityNotes?: string[];
  knownAt: string | null;
  values: Record<string, number | null>;
};
export type ResearchEvent = {
  title: string;
  date: string;
  sourceUrl: string;
  type: string;
};
export type OptionObservation = {
  expiry: string;
  strike: number;
  side: "CALL" | "PUT";
  openInterest: number | null;
  impliedVolatility: number | null;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
  sourceAt: string;
};
export type Rights = {
  display: boolean;
  analysis: boolean;
  storage: boolean;
  redistribution: boolean;
  derivedDisplay?: boolean;
  cacheSeconds: number;
  verified: boolean;
  contractReference: string;
  expiresAt: string;
};
export type ProviderCreditWindow = {
  startsAt: string;
  endsAt: string;
  availableCredits: number;
  callsPerMinute: number;
};
export type SharedHistoryGrant = {
  creditWindow?: ProviderCreditWindow;
  intervals: ("1d" | "30m" | "1h")[];
  lagMinutes: number;
  retentionHours: number;
  dailyLookbackDays: number;
  dailyRefreshMinutes: number;
  intradayRefreshMinutes: number;
  attribution: string;
  attributionUrl: string;
};
export type SharedRightsMode = "DISPLAY_AND_DERIVED" | "DERIVED_ONLY" | "NONE";
export type SharedErrorCode =
  | "NIFTY_UNIVERSE_UNAVAILABLE"
  | "MISSING_PERMISSION"
  | "PENDING_INITIAL_INGEST"
  | "PROVIDER_RATE_LIMITED"
  | "INTRADAY_NOT_SUPPORTED"
  | "OHLC_UNSUPPORTED_FOR_SOURCE"
  | "SOURCE_DELAYED"
  | "INSUFFICIENT_HISTORY"
  | "DATA_EXPIRED"
  | "MARKET_CLOSED_LAST_EOD"
  | "TRANSIENT_FAILURE";
export type ProviderConfig = {
  provider: ProviderId;
  constituentGrant?: { version: string; expiresAt: string };
  enabled: boolean;
  priority: number;
  version: number;
  rights: Rights;
  instruments: Instrument[];
  datasets: ("candles" | "fundamentals" | "news" | "prices")[];
  dailyCallLimit: number;
  lastWrite: string;
  sharedHistory?: SharedHistoryGrant;
};
export type ProviderHealth = {
  state:
    | "NOT_CONFIGURED"
    | "ENTITLEMENT_NOT_VERIFIED"
    | "CONNECTED"
    | "PARTIAL_COVERAGE"
    | "AUTH_FAILED"
    | "RATE_LIMITED"
    | "PROVIDER_DOWN"
    | "DISABLED";
  checkedAt: string | null;
  lastEventAt: string | null;
  message: string;
  accepted: string[];
  rejected: string[];
  callsToday: number;
  quotaRemaining: number;
  latencyMs: number | null;
};
export type AssetResearch = {
  schemaVersion: "x2-data-1";
  id: string;
  name: string;
  instrument: Instrument | null;
  provider: string;
  sourceUrl: string;
  state: string;
  asOf: string;
  retrievedAt: string | null;
  unit: string;
  currency: string;
  interval: Interval;
  pointInTime: false;
  references: Reference[];
  candles: Candle[];
  fundamentals: Fundamental[];
  statements: Statement[];
  events: ResearchEvent[];
  options: OptionObservation[];
  capabilities: {
    chart: boolean;
    candles: boolean;
    volume: boolean;
    fundamentals: boolean;
    events: boolean;
    options: boolean;
    analysis: boolean;
    derivedDisplay?: boolean;
    storage: boolean;
  };
  limitations: string[];
  attribution?: { label: string; url: string };
  coverage?: { firstDate: string; lastDate: string; bars: number };
};
export type Drawing = {
  id: string;
  type: "level" | "trend" | "ray" | "fibonacci";
  date1: string;
  value1: number;
  date2?: string;
  value2?: number;
};
export type ChartLayout = {
  version: number;
  payload: {
    mode: "line" | "candles" | "ohlc";
    interval: Interval;
    indicators: string[];
    drawings: Drawing[];
  };
  updatedAt: string | null;
};
