/** X1 venue registry. City markers are geography, never exchange premises or live quotes. */
export type ExchangeRegion =
  "Americas" | "Europe" | "Middle East/Africa" | "Asia-Pacific";
export type Exchange = {
  id: string;
  name: string;
  city: string;
  country: string;
  region: ExchangeRegion;
  lat: number;
  lon: number;
  timeZone: string;
  mic: string;
  website: string;
  calendarUrl: string;
  benchmark: string;
  coordinatePrecision: "city";
  clusterKey: string;
  sources: readonly string[];
  verifiedAt: string;
  sessionDefinition: string;
};
export const EXCHANGE_REGISTRY_VERIFIED_AT = "2026-11-17";
export const MIC_SOURCE =
  "https://www.iso20022.org/sites/default/files/ISO10383_MIC/ISO10383_MIC.csv";
export const GEOGRAPHY_SOURCE =
  "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places_simple.geojson";
const NYSE_CALENDAR = "https://www.nyse.com/trade/hours-calendars";
const NASDAQ_CALENDAR = "https://www.nasdaqtrader.com/Trader.aspx?id=calendar";
type Seed = [
  string,
  string,
  string,
  string,
  ExchangeRegion,
  number,
  number,
  string,
  string,
  string,
  string,
];
const seeds: Seed[] = [
  [
    "XNYS",
    "New York Stock Exchange",
    "New York",
    "United States",
    "Americas",
    40.721562,
    -73.995718,
    "America/New_York",
    "https://www.nyse.com",
    NYSE_CALENDAR,
    "NYSE Composite",
  ],
  [
    "XNAS",
    "Nasdaq",
    "New York",
    "United States",
    "Americas",
    40.721562,
    -73.995718,
    "America/New_York",
    "https://www.nasdaq.com",
    NASDAQ_CALENDAR,
    "Nasdaq Composite",
  ],
  [
    "XTSE",
    "Toronto Stock Exchange",
    "Toronto",
    "Canada",
    "Americas",
    43.664645,
    -79.389459,
    "America/Toronto",
    "https://www.tsx.com",
    "https://www.tsx.com/en/trading/calendars-and-trading-hours/calendar",
    "S&P/TSX Composite",
  ],
  [
    "BVMF",
    "B3 — Brasil Bolsa Balcão",
    "São Paulo",
    "Brazil",
    "Americas",
    -23.556734,
    -46.626966,
    "America/Sao_Paulo",
    "https://www.b3.com.br",
    "https://www.b3.com.br/pt_br/noticias/calendario-de-negociacao-da-b3-confira-o-funcionamento-da-bolsa-em-2026.htm",
    "Ibovespa",
  ],
  [
    "XCME",
    "Chicago Mercantile Exchange",
    "Chicago",
    "United States",
    "Americas",
    41.847961,
    -87.635237,
    "America/Chicago",
    "https://www.cmegroup.com",
    "https://www.cmegroup.com/trading-hours.html",
    "Contract-specific; no single equity benchmark",
  ],
  [
    "XCBT",
    "Chicago Board of Trade",
    "Chicago",
    "United States",
    "Americas",
    41.847961,
    -87.635237,
    "America/Chicago",
    "https://www.cmegroup.com",
    "https://www.cmegroup.com/trading-hours.html",
    "Contract-specific; no single equity benchmark",
  ],
  [
    "XLON",
    "London Stock Exchange",
    "London",
    "United Kingdom",
    "Europe",
    51.501941,
    -0.118668,
    "Europe/London",
    "https://www.londonstockexchange.com",
    "https://www.londonstockexchange.com/en",
    "FTSE 100",
  ],
  [
    "XPAR",
    "Euronext Paris",
    "Paris",
    "France",
    "Europe",
    48.858092,
    2.352992,
    "Europe/Paris",
    "https://www.euronext.com",
    "https://www.euronext.com/en/trading/trading-hours-holidays",
    "CAC 40",
  ],
  [
    "XAMS",
    "Euronext Amsterdam",
    "Amsterdam",
    "Netherlands",
    "Europe",
    52.351914,
    4.914694,
    "Europe/Amsterdam",
    "https://www.euronext.com",
    "https://www.euronext.com/en/trading/trading-hours-holidays",
    "AEX",
  ],
  [
    "XBRU",
    "Euronext Brussels",
    "Brussels",
    "Belgium",
    "Europe",
    50.835263,
    4.331371,
    "Europe/Brussels",
    "https://www.euronext.com",
    "https://www.euronext.com/en/trading/trading-hours-holidays",
    "BEL 20",
  ],
  [
    "XETR",
    "Deutsche Börse — Xetra",
    "Frankfurt",
    "Germany",
    "Europe",
    50.099977,
    8.675015,
    "Europe/Berlin",
    "https://www.deutsche-boerse.com",
    "https://www.eurexgroup.com/xetra-en/newsroom/trading-calendar",
    "DAX",
  ],
  [
    "XSWX",
    "SIX Swiss Exchange",
    "Zürich",
    "Switzerland",
    "Europe",
    47.381934,
    8.548064,
    "Europe/Zurich",
    "https://www.six-group.com",
    "https://www.six-group.com/en/market-data/news-tools/trading-currency-holiday-calendar.html",
    "SMI",
  ],
  [
    "XJSE",
    "Johannesburg Stock Exchange",
    "Johannesburg",
    "South Africa",
    "Middle East/Africa",
    -26.168099,
    28.028064,
    "Africa/Johannesburg",
    "https://www.jse.co.za",
    "https://clientportal.jse.co.za/reports/trading-calendars",
    "FTSE/JSE All Share",
  ],
  [
    "XSAU",
    "Saudi Exchange",
    "Riyadh",
    "Saudi Arabia",
    "Middle East/Africa",
    24.634497,
    46.720487,
    "Asia/Riyadh",
    "https://www.saudiexchange.sa",
    "https://www.saudiexchange.sa/wps/portal/saudiexchange/rules-guidance/capital-market-overview/trading-cycle-and-times?locale=en",
    "TASI",
  ],
  [
    "XDFM",
    "Dubai Financial Market",
    "Dubai",
    "United Arab Emirates",
    "Middle East/Africa",
    25.214912,
    55.286946,
    "Asia/Dubai",
    "https://www.dfm.ae",
    "https://www.dfm.ae/the-exchange/news-disclosures/settlement-trading-calendar",
    "DFM General Index",
  ],
  [
    "XNSE",
    "National Stock Exchange of India",
    "Mumbai",
    "India",
    "Asia-Pacific",
    19.068408,
    72.875839,
    "Asia/Kolkata",
    "https://www.nseindia.com",
    "https://www.nseindia.com/resources/exchange-communication-holidays",
    "Nifty 50",
  ],
  [
    "XBOM",
    "BSE",
    "Mumbai",
    "India",
    "Asia-Pacific",
    19.068408,
    72.875839,
    "Asia/Kolkata",
    "https://www.bseindia.com",
    "https://www.bseindia.com/static/markets/marketinfo/listholi.aspx",
    "S&P BSE SENSEX",
  ],
  [
    "XSES",
    "Singapore Exchange",
    "Singapore",
    "Singapore",
    "Asia-Pacific",
    1.294979,
    103.853875,
    "Asia/Singapore",
    "https://www.sgx.com",
    "https://www.sgx.com/securities/trading",
    "Straits Times Index",
  ],
  [
    "XHKG",
    "Hong Kong Exchanges and Clearing",
    "Hong Kong",
    "Hong Kong SAR",
    "Asia-Pacific",
    22.306927,
    114.183064,
    "Asia/Hong_Kong",
    "https://www.hkex.com.hk",
    "https://www.hkex.com.hk/Services/Trading/Securities/Overview/Trading-Calendar-and-Holiday-Schedule?sc_lang=en",
    "Hang Seng Index",
  ],
  [
    "XSHG",
    "Shanghai Stock Exchange",
    "Shanghai",
    "China",
    "Asia-Pacific",
    31.218398,
    121.434559,
    "Asia/Shanghai",
    "https://english.sse.com.cn",
    "https://english.sse.com.cn/start/trading/schedule/",
    "SSE Composite",
  ],
  [
    "XSHE",
    "Shenzhen Stock Exchange",
    "Shenzhen",
    "China",
    "Asia-Pacific",
    22.548097,
    114.061154,
    "Asia/Shanghai",
    "https://www.szse.cn/English",
    "https://www.szse.cn/English/services/trading/calendar/index.html",
    "SZSE Component",
  ],
  [
    "XTKS",
    "Japan Exchange Group — Tokyo Stock Exchange",
    "Tokyo",
    "Japan",
    "Asia-Pacific",
    35.686963,
    139.749462,
    "Asia/Tokyo",
    "https://www.jpx.co.jp/english",
    "https://www.jpx.co.jp/english/corporate/about-jpx/calendar/index.html",
    "TOPIX",
  ],
  [
    "XKRX",
    "Korea Exchange — stock market",
    "Seoul",
    "South Korea",
    "Asia-Pacific",
    37.568295,
    126.997785,
    "Asia/Seoul",
    "https://global.krx.co.kr",
    "https://global.krx.co.kr",
    "KOSPI",
  ],
  [
    "XASX",
    "Australian Securities Exchange",
    "Sydney",
    "Australia",
    "Asia-Pacific",
    -33.871373,
    151.212548,
    "Australia/Sydney",
    "https://www.asx.com.au",
    "https://www.asx.com.au/markets/market-resources/trading-hours-calendar/cash-market-trading-hours/trading-calendar",
    "S&P/ASX 200",
  ],
];
export const EXCHANGES: readonly Exchange[] = Object.freeze(
  seeds.map(
    ([
      mic,
      name,
      city,
      country,
      region,
      lat,
      lon,
      timeZone,
      website,
      calendarUrl,
      benchmark,
    ]) =>
      Object.freeze({
        id: mic,
        name,
        city,
        country,
        region,
        lat,
        lon,
        timeZone,
        mic,
        website,
        calendarUrl,
        benchmark,
        coordinatePrecision: "city" as const,
        clusterKey: city,
        sources: [MIC_SOURCE, GEOGRAPHY_SOURCE, calendarUrl],
        verifiedAt: EXCHANGE_REGISTRY_VERIFIED_AT,
        sessionDefinition:
          mic === "XNYS" || mic === "XNAS"
            ? "Regular cash-equity core session only; official 2026 holiday and half-day calendar. Live halts and extended sessions not monitored."
            : "Venue/product-specific calendar not ingested. Follow the official calendar; session state remains unknown.",
      }),
  ),
);
export type ExchangeSession = {
  state: "OPEN" | "CLOSED" | "HOLIDAY" | "SCHEDULE_UNKNOWN";
  label: string;
  localTime: string;
  localDate: string | null;
  sourceUrl: string;
  reason: string;
  scheduledOnly: true;
  liveHalts: "UNKNOWN";
  earlyClose: boolean;
  verifiedThrough: string | null;
};
/** Uses IANA timezone rules, including DST. Supply a trusted server timestamp. */
export function exchangeLocalTime(
  exchange: Exchange,
  at: Date | string | number,
): string {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return "Clock unavailable";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: exchange.timeZone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(date);
}
const US_HOLIDAYS_2026 = new Set([
  "2026-01-01",
  "2026-01-19",
  "2026-02-16",
  "2026-04-03",
  "2026-05-25",
  "2026-06-19",
  "2026-07-03",
  "2026-09-07",
  "2026-11-26",
  "2026-12-25",
]);
const US_HALF_DAYS_2026 = new Set(["2026-11-27", "2026-12-24"]);
/** Official JPX / Tokyo Stock Exchange (XTKS) 2026–2027 market holidays (JST). */
const JP_TSE_HOLIDAYS_2026_2027: Readonly<Record<string, string>> = {
  "2026-01-01": "New Year's Day",
  "2026-01-02": "Market Holiday",
  "2026-01-03": "Market Holiday",
  "2026-01-12": "Coming of Age Day",
  "2026-02-11": "National Foundation Day",
  "2026-02-23": "Emperor's Birthday",
  "2026-03-20": "Vernal Equinox Day",
  "2026-04-29": "Showa Day",
  "2026-05-03": "Constitution Memorial Day",
  "2026-05-04": "Greenery Day",
  "2026-05-05": "Children's Day",
  "2026-05-06": "Constitution Memorial Day (Observed)",
  "2026-07-20": "Marine Day",
  "2026-08-11": "Mountain Day",
  "2026-09-21": "Respect for the Aged Day",
  "2026-09-22": "Citizen's Holiday",
  "2026-09-23": "Autumnal Equinox Day",
  "2026-10-12": "Sports Day",
  "2026-11-03": "Culture Day",
  "2026-11-23": "Labor Thanksgiving Day",
  "2026-12-31": "Year-End Market Holiday",
  "2027-01-01": "New Year's Day",
  "2027-01-02": "Market Holiday",
  "2027-01-03": "Market Holiday",
  "2027-01-11": "Coming of Age Day",
  "2027-02-11": "National Foundation Day",
  "2027-02-23": "Emperor's Birthday",
  "2027-03-22": "Vernal Equinox Day (Observed)",
  "2027-04-29": "Showa Day",
  "2027-05-03": "Constitution Memorial Day",
  "2027-05-04": "Greenery Day",
  "2027-05-05": "Children's Day",
  "2027-07-19": "Marine Day",
  "2027-08-11": "Mountain Day",
  "2027-09-20": "Respect for the Aged Day",
  "2027-09-23": "Autumnal Equinox Day",
  "2027-10-11": "Sports Day",
  "2027-11-03": "Culture Day",
  "2027-11-23": "Labor Thanksgiving Day",
  "2027-12-31": "Year-End Market Holiday",
};
/** Calendar-based schedule, not proof that trading is operational or a quote is live. */
export function exchangeSession(
  exchange: Exchange,
  at: Date | string | number,
): ExchangeSession {
  const date = new Date(at);
  const base: ExchangeSession = {
    state: "SCHEDULE_UNKNOWN",
    label: "Schedule unknown",
    localTime: exchangeLocalTime(exchange, at),
    localDate: null,
    sourceUrl: exchange.calendarUrl,
    reason:
      "A complete authoritative calendar has not been connected for this venue.",
    scheduledOnly: true,
    liveHalts: "UNKNOWN",
    earlyClose: false,
    verifiedThrough: null,
  };
  if (!Number.isFinite(date.getTime()))
    return { ...base, reason: "Trusted server time unavailable." };
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: exchange.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (key: string) => parts.find((p) => p.type === key)?.value ?? "";
  const day = `${part("year")}-${part("month")}-${part("day")}`;
  base.localDate = day;
  if (exchange.mic === "XTKS") {
    if (part("year") !== "2026" && part("year") !== "2027") {
      return {
        ...base,
        reason:
          "Verified TSE calendar coverage is 2026–2027 only; no extrapolated holidays.",
        verifiedThrough: "2027-12-31",
      };
    }
    const jpCommon = {
      ...base,
      verifiedThrough: "2027-12-31",
      reason:
        "Official 2026–2027 JPX/TSE regular cash-equity schedule (09:00–15:30 JST); live halts are not monitored.",
    };
    const jpHoliday = JP_TSE_HOLIDAYS_2026_2027[day];
    if (jpHoliday) {
      return {
        ...jpCommon,
        state: "HOLIDAY",
        label: "Scheduled holiday",
        reason: `TSE closed for ${jpHoliday}.`,
      };
    }
    if (["Sat", "Sun"].includes(part("weekday"))) {
      return { ...jpCommon, state: "CLOSED", label: "Scheduled closed" };
    }
    const minutes = Number(part("hour")) * 60 + Number(part("minute"));
    const open = minutes >= 9 * 60 && minutes < 15 * 60 + 30;
    return {
      ...jpCommon,
      state: open ? "OPEN" : "CLOSED",
      label: open ? "Scheduled open" : "Scheduled closed",
    };
  }
  if (!["XNYS", "XNAS"].includes(exchange.mic)) return base;
  if (part("year") !== "2026")
    return {
      ...base,
      reason:
        "Verified calendar coverage is 2026 only; no extrapolated holidays.",
      verifiedThrough: "2026-12-31",
    };
  const common = {
    ...base,
    verifiedThrough: "2026-12-31",
    reason:
      "Official 2026 regular cash-equity schedule; live halts and special notices are not monitored.",
  };
  if (US_HOLIDAYS_2026.has(day))
    return { ...common, state: "HOLIDAY", label: "Scheduled holiday" };
  if (["Sat", "Sun"].includes(part("weekday")))
    return { ...common, state: "CLOSED", label: "Scheduled closed" };
  const minutes = Number(part("hour")) * 60 + Number(part("minute"));
  const earlyClose = US_HALF_DAYS_2026.has(day),
    close = earlyClose ? 13 * 60 : 16 * 60;
  const open = minutes >= 9 * 60 + 30 && minutes < close;
  return {
    ...common,
    state: open ? "OPEN" : "CLOSED",
    label: open ? "Scheduled open" : "Scheduled closed",
    earlyClose,
  };
}

export type GlobalFinancialHub = {
  readonly id: string;
  readonly mic: "XNSE" | "XNYS" | "XLON" | "XETR" | "XTKS" | "XSES";
  readonly city: string;
  readonly country: string;
  readonly exchangeLabel: string;
  readonly timeZone: string;
  readonly lat: number;
  readonly lon: number;
  readonly benchmarkId: string;
  readonly benchmarkLabel: string;
  readonly fxCue: string;
  readonly impactedNiftySector: string;
  readonly impactedSectorId: string;
  readonly scanFormula: string;
  readonly openMinute: number;
  readonly closeMinute: number;
  readonly preOpenMinute: number;
  readonly closingWindowMinutes: number;
};

export const GLOBAL_FINANCIAL_HUBS: readonly GlobalFinancialHub[] =
  Object.freeze([
    {
      id: "hub-mumbai",
      mic: "XNSE",
      city: "Mumbai",
      country: "India",
      exchangeLabel: "NSE / BSE",
      timeZone: "Asia/Kolkata",
      lat: 19.068408,
      lon: 72.875839,
      benchmarkId: "NSE:NIFTY",
      benchmarkLabel: "NIFTY 50",
      fxCue: "USD/INR (ECB Reference)",
      impactedNiftySector: "Nifty Bank & Nifty 50",
      impactedSectorId: "NSE:BANKNIFTY",
      scanFormula: "crossesAbove(close, ema(close, 20))",
      openMinute: 9 * 60 + 15,
      closeMinute: 15 * 60 + 30,
      preOpenMinute: 9 * 60,
      closingWindowMinutes: 30,
    },
    {
      id: "hub-new-york",
      mic: "XNYS",
      city: "New York",
      country: "United States",
      exchangeLabel: "NYSE",
      timeZone: "America/New_York",
      lat: 40.721562,
      lon: -73.995718,
      benchmarkId: "NSE:TCS",
      benchmarkLabel: "S&P 500 · US Tech Cue",
      fxCue: "DXY / USD-INR (IT Export Sensitivity)",
      impactedNiftySector: "Nifty IT & Nifty Pharma",
      impactedSectorId: "NSE:NIFTYIT",
      scanFormula: "close > ema(close, 20)",
      openMinute: 9 * 60 + 30,
      closeMinute: 16 * 60,
      preOpenMinute: 8 * 60,
      closingWindowMinutes: 30,
    },
    {
      id: "hub-london",
      mic: "XLON",
      city: "London",
      country: "United Kingdom",
      exchangeLabel: "LSE",
      timeZone: "Europe/London",
      lat: 51.501941,
      lon: -0.118668,
      benchmarkId: "MCX:CRUDEOIL",
      benchmarkLabel: "FTSE 100 · Brent Cue",
      fxCue: "GBP/INR & Brent Crude",
      impactedNiftySector: "Nifty Energy & Nifty Metals",
      impactedSectorId: "NSE:NIFTYENERGY",
      scanFormula: "volume >= lag(sma(volume, 20), 1) * 1.5",
      openMinute: 8 * 60,
      closeMinute: 16 * 60 + 30,
      preOpenMinute: 7 * 60 + 50,
      closingWindowMinutes: 30,
    },
    {
      id: "hub-frankfurt",
      mic: "XETR",
      city: "Frankfurt",
      country: "Germany",
      exchangeLabel: "Xetra / ECB",
      timeZone: "Europe/Berlin",
      lat: 50.099977,
      lon: 8.675015,
      benchmarkId: "ECB:USDINR",
      benchmarkLabel: "DAX · ECB Reference FX",
      fxCue: "EUR/INR & ECB Policy Path",
      impactedNiftySector: "Nifty Auto & Nifty Pharma",
      impactedSectorId: "NSE:NIFTYAUTO",
      scanFormula: "rsi(close, 14) < 35",
      openMinute: 9 * 60,
      closeMinute: 17 * 60 + 30,
      preOpenMinute: 8 * 60 + 50,
      closingWindowMinutes: 30,
    },
    {
      id: "hub-tokyo",
      mic: "XTKS",
      city: "Tokyo",
      country: "Japan",
      exchangeLabel: "TSE",
      timeZone: "Asia/Tokyo",
      lat: 35.686963,
      lon: 139.749462,
      benchmarkId: "NSE:MARUTI",
      benchmarkLabel: "TOPIX · Nikkei 225 Cue",
      fxCue: "USD/JPY & Asian Risk Appetite",
      impactedNiftySector: "Nifty Auto & Nifty Metals",
      impactedSectorId: "NSE:NIFTYAUTO",
      scanFormula: "crossesAbove(ema(close, 20), ema(close, 50))",
      openMinute: 9 * 60,
      closeMinute: 15 * 60 + 30,
      preOpenMinute: 8 * 60,
      closingWindowMinutes: 30,
    },
    {
      id: "hub-singapore",
      mic: "XSES",
      city: "Singapore",
      country: "Singapore",
      exchangeLabel: "SGX",
      timeZone: "Asia/Singapore",
      lat: 1.294979,
      lon: 103.853875,
      benchmarkId: "NSE:NIFTY",
      benchmarkLabel: "STI · GIFT/Asia Equity Cue",
      fxCue: "SGD/INR & Asia-Pacific Flows",
      impactedNiftySector: "Nifty Bank & Nifty Infra",
      impactedSectorId: "NSE:NIFTYINFRA",
      scanFormula:
        "crossesAbove(macd(close, 12, 26), macdsignal(close, 12, 26, 9))",
      openMinute: 9 * 60,
      closeMinute: 17 * 60,
      preOpenMinute: 8 * 60 + 30,
      closingWindowMinutes: 30,
    },
  ]);

export type GlobalHubSessionState =
  "OPEN" | "PRE_MARKET" | "CLOSING" | "CLOSED" | "HOLIDAY";

export type GlobalHubSession = {
  hubId: string;
  mic: GlobalFinancialHub["mic"];
  state: GlobalHubSessionState;
  label: string;
  localTime: string;
  istTime: string;
  countdown: string;
  reason: string;
};

function formatDurationMinutes(totalMinutes: number): string {
  const clamped = Math.max(1, Math.round(totalMinutes));
  const days = Math.floor(clamped / 1440);
  const hours = Math.floor((clamped % 1440) / 60);
  const mins = clamped % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function addCalendarDays(
  isoDay: string,
  days: number,
): { day: string; dow: number } {
  const [y, m, d] = isoDay.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = String(dt.getUTCFullYear()).padStart(4, "0");
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return { day: `${yy}-${mm}-${dd}`, dow: dt.getUTCDay() };
}

function minutesUntilNextTradingOpen(
  localDay: string,
  weekday: string,
  nowMinute: number,
  openMinute: number,
  isHolidayDay: (day: string) => boolean,
  skipToday = false,
): number {
  const order = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const idx = order.indexOf(weekday);
  if (
    !skipToday &&
    idx >= 1 &&
    idx <= 5 &&
    !isHolidayDay(localDay) &&
    nowMinute < openMinute
  ) {
    return openMinute - nowMinute;
  }
  for (let daysAhead = 1; daysAhead <= 14; daysAhead++) {
    const next = addCalendarDays(localDay, daysAhead);
    const isWeekday = next.dow >= 1 && next.dow <= 5;
    if (isWeekday && !isHolidayDay(next.day)) {
      return daysAhead * 1440 - nowMinute + openMinute;
    }
  }
  return 1440 - nowMinute + openMinute;
}

const IN_NSE_HOLIDAYS_2026_2027: Readonly<Record<string, string>> = {
  "2026-01-26": "Republic Day",
  "2026-03-03": "Holi",
  "2026-03-26": "Shri Ram Navami",
  "2026-03-31": "Shri Mahavir Jayanti",
  "2026-04-03": "Good Friday",
  "2026-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
  "2026-05-01": "Maharashtra Day",
  "2026-05-28": "Bakri Id",
  "2026-06-26": "Muharram",
  "2026-09-14": "Ganesh Chaturthi",
  "2026-10-02": "Mahatma Gandhi Jayanti",
  "2026-10-20": "Dussehra",
  "2026-11-10": "Diwali Balipratipada",
  "2026-11-24": "Prakash Gurpurb Sri Guru Nanak Dev",
  "2026-12-25": "Christmas",
  "2027-01-26": "Republic Day",
  "2027-03-22": "Holi",
  "2027-03-26": "Good Friday",
  "2027-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
  "2027-04-15": "Shri Ram Navami",
  "2027-04-19": "Shri Mahavir Jayanti",
  "2027-05-17": "Bakri Id",
  "2027-06-16": "Muharram",
  "2027-10-28": "Diwali Laxmi Pujan (Muhurat session only)",
  "2027-10-29": "Diwali Balipratipada",
};
const IN_NSE_SPECIAL_SESSIONS = new Set(["2026-02-01"]);

export function globalHubSession(
  hubOrMic: GlobalFinancialHub | string,
  at: Date | string | number = Date.now(),
): GlobalHubSession {
  const hub =
    typeof hubOrMic === "string"
      ? (GLOBAL_FINANCIAL_HUBS.find(
          (h) => h.mic === hubOrMic || h.id === hubOrMic,
        ) ?? GLOBAL_FINANCIAL_HUBS[0])
      : hubOrMic;
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) {
    return {
      hubId: hub.id,
      mic: hub.mic,
      state: "CLOSED",
      label: "Clock unavailable",
      localTime: "—",
      istTime: "—",
      countdown: "Check local schedule",
      reason: "Timestamp unavailable.",
    };
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: hub.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (k: string) => parts.find((p) => p.type === k)?.value ?? "";
  const localDay = `${part("year")}-${part("month")}-${part("day")}`;
  const weekday = part("weekday");
  const nowMinute = Number(part("hour")) * 60 + Number(part("minute"));
  const localTime = `${part("hour")}:${part("minute")}`;
  const istTime = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);

  if (hub.mic === "XNSE") {
    const isInHoliday = (day: string) =>
      Boolean(IN_NSE_HOLIDAYS_2026_2027[day]);
    const holidayName = IN_NSE_HOLIDAYS_2026_2027[localDay];
    if (holidayName) {
      return {
        hubId: hub.id,
        mic: hub.mic,
        state: "HOLIDAY",
        label: "Holiday",
        localTime,
        istTime,
        countdown: `Opens in ${formatDurationMinutes(minutesUntilNextTradingOpen(localDay, weekday, nowMinute, hub.openMinute, isInHoliday, true))}`,
        reason: `NSE/BSE closed for ${holidayName}.`,
      };
    }
    const isSpecial = IN_NSE_SPECIAL_SESSIONS.has(localDay);
    const isWeekendIn = !isSpecial && (weekday === "Sat" || weekday === "Sun");
    if (
      !isWeekendIn &&
      nowMinute >= hub.preOpenMinute &&
      nowMinute < hub.openMinute
    ) {
      return {
        hubId: hub.id,
        mic: hub.mic,
        state: "PRE_MARKET",
        label: "Pre-Open",
        localTime,
        istTime,
        countdown: `Opens in ${formatDurationMinutes(hub.openMinute - nowMinute)}`,
        reason: "NSE/BSE pre-open call auction (09:00–09:15 IST).",
      };
    }
    if (
      !isWeekendIn &&
      nowMinute >= hub.openMinute &&
      nowMinute < hub.closeMinute
    ) {
      const remaining = Math.max(1, hub.closeMinute - nowMinute);
      const closing = remaining <= hub.closingWindowMinutes;
      return {
        hubId: hub.id,
        mic: hub.mic,
        state: closing ? "CLOSING" : "OPEN",
        label: closing ? "Closing Soon" : "Open",
        localTime,
        istTime,
        countdown: `Closes in ${formatDurationMinutes(remaining)}`,
        reason: isSpecial
          ? "NSE/BSE special Union Budget live trading session."
          : "NSE/BSE regular cash-equity session (09:15–15:30 IST).",
      };
    }
    return {
      hubId: hub.id,
      mic: hub.mic,
      state: "CLOSED",
      label: "Closed",
      localTime,
      istTime,
      countdown: `Opens in ${formatDurationMinutes(minutesUntilNextTradingOpen(localDay, weekday, nowMinute, hub.openMinute, isInHoliday, false))}`,
      reason: isWeekendIn
        ? "NSE/BSE closed for weekend."
        : "NSE/BSE outside regular trading hours (09:15–15:30 IST).",
    };
  }

  const isUsHoliday = (day: string) =>
    hub.mic === "XNYS" && US_HOLIDAYS_2026.has(day);
  const isJpHoliday = (day: string) =>
    hub.mic === "XTKS" && Boolean(JP_TSE_HOLIDAYS_2026_2027[day]);

  if (
    hub.mic === "XNYS" &&
    part("year") === "2026" &&
    US_HOLIDAYS_2026.has(localDay)
  ) {
    return {
      hubId: hub.id,
      mic: hub.mic,
      state: "HOLIDAY",
      label: "Holiday",
      localTime,
      istTime,
      countdown: `Opens in ${formatDurationMinutes(minutesUntilNextTradingOpen(localDay, weekday, nowMinute, hub.openMinute, isUsHoliday, true))}`,
      reason: "Official 2026 US market holiday.",
    };
  }

  if (hub.mic === "XTKS" && JP_TSE_HOLIDAYS_2026_2027[localDay]) {
    const jpHolidayName = JP_TSE_HOLIDAYS_2026_2027[localDay];
    return {
      hubId: hub.id,
      mic: hub.mic,
      state: "HOLIDAY",
      label: "Holiday",
      localTime,
      istTime,
      countdown: `Opens in ${formatDurationMinutes(minutesUntilNextTradingOpen(localDay, weekday, nowMinute, hub.openMinute, isJpHoliday, true))}`,
      reason: `TSE closed for ${jpHolidayName}.`,
    };
  }

  const isWeekend = weekday === "Sat" || weekday === "Sun";
  const closeMinute =
    hub.mic === "XNYS" && US_HALF_DAYS_2026.has(localDay)
      ? 13 * 60
      : hub.closeMinute;
  const holidayCaveat =
    hub.mic === "XNYS" || hub.mic === "XTKS" ? "" : " (holidays excl.)";

  if (!isWeekend && nowMinute >= hub.openMinute && nowMinute < closeMinute) {
    const remaining = Math.max(1, closeMinute - nowMinute);
    const closing = remaining <= hub.closingWindowMinutes;
    return {
      hubId: hub.id,
      mic: hub.mic,
      state: closing ? "CLOSING" : "OPEN",
      label: closing ? "Closing Soon" : "Open",
      localTime,
      istTime,
      countdown: `Closes in ${formatDurationMinutes(remaining)}`,
      reason: `${hub.exchangeLabel} regular hours${holidayCaveat} active.`,
    };
  }
  if (
    !isWeekend &&
    nowMinute >= hub.preOpenMinute &&
    nowMinute < hub.openMinute
  ) {
    return {
      hubId: hub.id,
      mic: hub.mic,
      state: "PRE_MARKET",
      label: "Pre-Market",
      localTime,
      istTime,
      countdown: `Opens in ${formatDurationMinutes(hub.openMinute - nowMinute)}`,
      reason: `${hub.exchangeLabel} pre-market window before regular hours${holidayCaveat}.`,
    };
  }
  return {
    hubId: hub.id,
    mic: hub.mic,
    state: "CLOSED",
    label: "Closed",
    localTime,
    istTime,
    countdown: `Opens in ${formatDurationMinutes(minutesUntilNextTradingOpen(localDay, weekday, nowMinute, hub.openMinute, hub.mic === "XNYS" ? isUsHoliday : hub.mic === "XTKS" ? isJpHoliday : () => false, false))}`,
    reason: isWeekend
      ? `${hub.exchangeLabel} closed for weekend.`
      : `${hub.exchangeLabel} outside regular hours${holidayCaveat}.`,
  };
}
