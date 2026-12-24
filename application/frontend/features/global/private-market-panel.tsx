"use client";
import { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, RefreshCw, Search } from "lucide-react";
import type {
  ExchangeCode,
  InstrumentMasterEntry,
  MarketQuoteResponse,
} from "../../../backend/services/market-data/angelone/types";
import { Empty, Panel } from "../../components/workspace/shared";
import {
  fetchMarketInstruments,
  fetchMarketQuotes,
} from "./private-market-client";

const formatNumber = (value: number | null | undefined, digits = 2) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? "—"
    : new Intl.NumberFormat("en-IN", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(value);

const formatSigned = (value: number | null | undefined, suffix = "") => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${formatNumber(value, 2)}${suffix}`;
};

type Props = {
  isOwner?: boolean;
  authenticated?: boolean;
  exchangeFilter?: "ALL" | "EQUITIES" | "MCX";
  compact?: boolean;
  openAsset: (id: string) => void;
  analyze?: (formula?: string, instrumentId?: string) => void;
  onRequireAuth?: () => void;
  notify?: (text: string, error?: boolean) => void;
};

const DEFAULT_EQUITY_IDS = [
  "NSE:NIFTY",
  "BSE:SENSEX",
  "NSE:BANKNIFTY",
  "NSE:TCS",
  "NSE:RELIANCE",
  "NSE:HDFCBANK",
  "NSE:INFY",
  "NSE:SBIN",
];
const DEFAULT_COMMODITY_IDS = ["COMEX:GOLD", "COMEX:SILVER", "GLOBAL:CL"];
const DEFAULT_ALL_IDS = [...DEFAULT_EQUITY_IDS, ...DEFAULT_COMMODITY_IDS];

export default function PrivateMarketPanel({
  exchangeFilter = "ALL",
  compact = false,
  openAsset,
}: Props) {
  const [quoteData, setQuoteData] = useState<MarketQuoteResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<InstrumentMasterEntry[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [trackedIds, setTrackedIds] = useState<string[]>(() =>
    exchangeFilter === "MCX"
      ? DEFAULT_COMMODITY_IDS
      : exchangeFilter === "EQUITIES"
        ? DEFAULT_EQUITY_IDS
        : DEFAULT_ALL_IDS,
  );

  const loadQuotes = useCallback(async (ids: string[]) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetchMarketQuotes(ids);
      setQuoteData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Quotes temporarily unavailable.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      if (alive) void loadQuotes(trackedIds);
    }, 0);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [loadQuotes, trackedIds]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return;
    }
    let alive = true;
    const timer = window.setTimeout(async () => {
      setSearchBusy(true);
      try {
        const res = await fetchMarketInstruments({
          q: trimmed,
          exchange: "ALL" as ExchangeCode | "ALL",
          limit: 12,
        });
        if (alive) setSearchResults(res.instruments ?? []);
      } catch {
        if (alive) setSearchResults([]);
      } finally {
        if (alive) setSearchBusy(false);
      }
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query, exchangeFilter]);

  const quotes = quoteData?.quotes ?? [];

  return (
    <Panel
      title={
        exchangeFilter === "MCX"
          ? "Commodities & Energy"
          : exchangeFilter === "EQUITIES"
            ? "NSE & BSE Equities"
            : "Live Market Board"
      }
      kicker="CACHED SERVER-SIDE QUOTES · 2M TTL"
      action={
        <button
          type="button"
          className="x1-secondary"
          disabled={loading}
          onClick={() => void loadQuotes(trackedIds)}
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span>{loading ? "Refreshing…" : "Refresh"}</span>
        </button>
      }
    >
      {!compact && (
        <div className="x1-row" style={{ marginBottom: 12, gap: 8 }}>
          <div style={{ position: "relative", flex: 1 }}>
            <Search
              size={15}
              aria-hidden="true"
              style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", opacity: 0.7 }}
            />
            <input
              type="search"
              className="x54-name-input"
              style={{ paddingLeft: 32, width: "100%" }}
              placeholder="Search NSE indices, Nifty 100 stocks, Gold, Silver, Crude…"
              value={query}
              onChange={(e) => {
                const next = e.target.value;
                setQuery(next);
                if (next.trim().length < 2) setSearchResults([]);
              }}
            />
          </div>
        </div>
      )}

      {searchBusy && <p className="x1-caption">Searching…</p>}
      {searchResults.length > 0 && (
        <div style={{ display: "grid", gap: 6, marginBottom: 14 }}>
          {searchResults.map((inst) => (
            <div key={inst.id} className="x1-row" style={{ justifyContent: "space-between", gap: 8 }}>
              <button
                type="button"
                className="x1-text-button"
                onClick={() => {
                  setTrackedIds((prev) => (prev.includes(inst.id) ? prev : [inst.id, ...prev].slice(0, 16)));
                  openAsset(inst.id);
                }}
              >
                <strong>{inst.symbol}</strong> · {inst.name} <ArrowUpRight size={13} />
              </button>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div role="alert" className="x1-callout" style={{ marginBottom: 10 }}>
          <span>{error}</span>
        </div>
      )}

      {quotes.length === 0 && !loading ? (
        <Empty title="No quotes loaded">
          Refresh to load the latest cached market prices.
        </Empty>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 10 }}>
          {quotes.map((q) => {
            const prefix = q.segment === "INDEX" ? "" : String(q.currency) === "USD" ? "$" : "₹";
            return (
              <button
                key={q.id}
                type="button"
                className="x51-mcard ss-v3-mcard"
                onClick={() => openAsset(q.id)}
                style={{ textAlign: "left" }}
              >
                <div className="x1-row" style={{ justifyContent: "space-between" }}>
                  <strong className="x51-mcard-name">{q.symbol}</strong>
                  <span className="x1-caption">{q.exchange}</span>
                </div>
                <div className="x51-mcard-price">
                  {prefix}
                  {formatNumber(q.ltp, 2)}
                </div>
                <div className="x1-caption">
                  {formatSigned(q.changePct, "%")} · {q.marketState === "OPEN" ? "Live" : "Last close"}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
