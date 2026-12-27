// prettier-ignore
import { widgetSymbolAllowed, WIDGET_OVERVIEW_SYMBOLS } from '../services/market-data/instruments';
export type WidgetKind = "overview" | "chart" | "calendar";
export const WIDGET_SCRIPT: Record<WidgetKind, string> = {
  overview:
    "https://s3.tradingview.com/external-embedding/embed-widget-market-overview.js",
  chart:
    "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js",
  calendar:
    "https://s3.tradingview.com/external-embedding/embed-widget-events.js",
};
export const EMBED_WIDGET_SCRIPT = {
  tickerTape:
    "https://s3.tradingview.com/external-embedding/embed-widget-ticker-tape.js",
  miniOverview:
    "https://s3.tradingview.com/external-embedding/embed-widget-mini-symbol-overview.js",
  singleQuote:
    "https://s3.tradingview.com/external-embedding/embed-widget-single-quote.js",
  advancedChart:
    "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js",
} as const;
export type DashboardMarketCardMeta = {
  canonicalId: string;
  tvSymbol: string;
  title: string;
  venue: string;
};
export const DASHBOARD_PULSE_SYMBOLS = [
  { proName: "BSE:NIFTYBEES", title: "NIFTY 50 ETF" },
  { proName: "BSE:SENSEX", title: "SENSEX" },
  { proName: "BSE:BANKBEES", title: "BANK NIFTY ETF" },
  { proName: "BSE:MID150BEES", title: "MIDCAP 150 ETF" },
  { proName: "TVC:GOLD", title: "Gold" },
  { proName: "TVC:SILVER", title: "Silver" },
  { proName: "TVC:USOIL", title: "Crude Oil" },
  { proName: "FX_IDC:USDINR", title: "USD/INR" },
] as const;
export const DASHBOARD_MARKET_CARDS: Record<string, DashboardMarketCardMeta> = {
  "NSE:NIFTY": {
    canonicalId: "NSE:NIFTY",
    tvSymbol: "BSE:NIFTYBEES",
    title: "NIFTY 50",
    venue: "BSE ETF",
  },
  "BSE:SENSEX": {
    canonicalId: "BSE:SENSEX",
    tvSymbol: "BSE:SENSEX",
    title: "SENSEX",
    venue: "BSE",
  },
  "NSE:BANKNIFTY": {
    canonicalId: "NSE:BANKNIFTY",
    tvSymbol: "BSE:BANKBEES",
    title: "BANK NIFTY",
    venue: "BSE ETF",
  },
  "NSE:MIDCPNIFTY": {
    canonicalId: "NSE:MIDCPNIFTY",
    tvSymbol: "BSE:MID150BEES",
    title: "Nifty Midcap",
    venue: "BSE ETF",
  },
  "MCX:GOLD": {
    canonicalId: "MCX:GOLD",
    tvSymbol: "TVC:GOLD",
    title: "Gold",
    venue: "Global Spot",
  },
  "MCX:SILVER": {
    canonicalId: "MCX:SILVER",
    tvSymbol: "TVC:SILVER",
    title: "Silver",
    venue: "Global Spot",
  },
  "MCX:CRUDEOIL": {
    canonicalId: "MCX:CRUDEOIL",
    tvSymbol: "TVC:USOIL",
    title: "Crude Oil",
    venue: "WTI",
  },
  "ECB:USDINR": {
    canonicalId: "ECB:USDINR",
    tvSymbol: "FX_IDC:USDINR",
    title: "USD/INR",
    venue: "FX",
  },
};
const SAFE_TV_SYMBOL = /^[A-Z0-9_]{2,16}:[A-Z0-9_!.]{1,28}$/;
export function resolveTradingViewSymbol(rawId: string): string | null {
  const id = rawId.trim().toUpperCase();
  if (!id) return null;
  const card = DASHBOARD_MARKET_CARDS[id];
  if (card) return card.tvSymbol;
  const aliases: Record<string, string> = {
    "NSE:NIFTY50": "BSE:NIFTYBEES",
    "NSE:NIFTYMIDCAP100": "BSE:MID150BEES",
    "NSE:NIFTY_MID_SELECT": "BSE:MID150BEES",
    "NSE:INDIAVIX": "BSE:SENSEX",
    "COMEX:GOLD": "TVC:GOLD",
    "COMEX:SILVER": "TVC:SILVER",
    "GLOBAL:CL": "TVC:USOIL",
    "GLOBAL:XAUUSD": "TVC:GOLD",
    "GLOBAL:XAGUSD": "TVC:SILVER",
    "GLOBAL:BRENT": "TVC:UKOIL",
    "GLOBAL:SPX": "SP:SPX",
    "GLOBAL:NDX": "NASDAQ:NDX",
    "GLOBAL:DXY": "TVC:DXY",
    "GLOBAL:VIX": "CBOE:VIX",
    "UST:10Y": "TVC:US10Y",
    "UST:2Y": "TVC:US02Y",
    "UST:02Y": "TVC:US02Y",
    "TREASURY:10Y": "TVC:US10Y",
    "TREASURY:2Y": "TVC:US02Y",
    "NSE:ZOMATO": "BSE:ETERNAL",
  };
  if (aliases[id]) return aliases[id];
  if (id.startsWith("ECB:")) {
    const pair = id.slice(4).replace(/[^A-Z]/g, "");
    return pair.length === 6 ? `FX_IDC:${pair}` : null;
  }
  if (id.startsWith("MCX:GOLD")) return "TVC:GOLD";
  if (id.startsWith("MCX:SILVER")) return "TVC:SILVER";
  if (id.startsWith("MCX:CRUDEOIL")) return "TVC:USOIL";
  // TradingView blocks NSE:* feeds in external embeds; map NSE equities to dual-listed BSE:* tickers which render live 1D OHLCV candles.
  const eq = /^(NSE|BSE):([A-Z0-9._&-]{1,24})$/.exec(id);
  if (eq) {
    const tvSym = `BSE:${eq[2].replace(/[&-]/g, "_")}`;
    return SAFE_TV_SYMBOL.test(tvSym) ? tvSym : null;
  }
  return SAFE_TV_SYMBOL.test(id) ? id : null;
}
export function tickerTapeConfig(): Record<string, unknown> {
  return {
    symbols: DASHBOARD_PULSE_SYMBOLS.map((s) => ({
      proName: s.proName,
      title: s.title,
    })),
    showSymbolLogo: true,
    isTransparent: true,
    displayMode: "regular",
    colorTheme: "dark",
    locale: "en",
  };
}
export function miniOverviewConfig(tvSymbol: string): Record<string, unknown> {
  if (!SAFE_TV_SYMBOL.test(tvSymbol))
    throw new Error("Invalid TradingView symbol.");
  return {
    symbol: tvSymbol,
    width: "100%",
    height: "100%",
    locale: "en",
    dateRange: "12M",
    colorTheme: "dark",
    isTransparent: true,
    autosize: true,
    largeChartUrl: "",
    trendLineColor: "#60A5FA",
    underLineColor: "rgba(96, 165, 250, 0.14)",
    underLineBottomColor: "rgba(19, 21, 24, 0)",
  };
}
export function advancedChartConfig(tvSymbol: string): Record<string, unknown> {
  if (!SAFE_TV_SYMBOL.test(tvSymbol))
    throw new Error("Invalid TradingView symbol.");
  return {
    autosize: true,
    symbol: tvSymbol,
    interval: "D",
    timezone: "Asia/Kolkata",
    theme: "dark",
    style: "1",
    locale: "en",
    backgroundColor: "#131518",
    gridColor: "rgba(38, 44, 54, 0.55)",
    allow_symbol_change: false,
    calendar: false,
    hide_top_toolbar: false,
    hide_legend: false,
    save_image: false,
    support_host: "https://www.tradingview.com",
  };
}
/** Only fixed reviewed symbols enter vendor configuration. No user HTML or private research is sent. */
export function widgetConfiguration(
  kind: WidgetKind,
  symbol?: string,
): Record<string, unknown> {
  if (kind === "chart") {
    if (!symbol || !widgetSymbolAllowed(symbol))
      throw new Error("This chart identity has not been verified.");
    return {
      autosize: true,
      symbol,
      interval: "D",
      timezone: "Asia/Kolkata",
      theme: "dark",
      style: "1",
      locale: "en",
      allow_symbol_change: false,
      calendar: false,
      support_host: "https://www.tradingview.com",
    };
  }
  if (kind === "calendar")
    return {
      colorTheme: "dark",
      isTransparent: false,
      width: "100%",
      height: 560,
      locale: "en",
    };
  return {
    colorTheme: "dark",
    dateRange: "12M",
    showChart: true,
    locale: "en",
    width: "100%",
    height: 460,
    isTransparent: false,
    showSymbolLogo: true,
    showFloatingTooltip: true,
    plotLineColorGrowing: "rgba(141,205,180,1)",
    plotLineColorFalling: "rgba(184,198,203,1)",
    tabs: [
      {
        title: "Global context",
        symbols: WIDGET_OVERVIEW_SYMBOLS.map((s) => ({ s, d: s })),
        originalTitle: "Global context",
      },
    ],
  };
}
export const widgetSource = (kind: WidgetKind, symbol?: string) =>
  kind === "calendar"
    ? "https://www.tradingview.com/economic-calendar/"
    : kind === "chart" && symbol
      ? "https://www.tradingview.com/chart/?symbol=" +
        encodeURIComponent(symbol)
      : "https://www.tradingview.com/markets/";
