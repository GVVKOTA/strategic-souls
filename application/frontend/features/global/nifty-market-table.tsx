"use client";
import { useEffect, useMemo, useState } from "react";
import { api, Empty, number, Panel } from "../../components/workspace/shared";
import type { NseSectorIndex } from "../../../backend/services/market-data/sectors-and-ecosystem";
type Quote = {
  id: string;
  value: number;
  pctChange: number | null;
  latestDate: string;
  referenceDate: string | null;
  volume: number | null;
  quality: string;
  qualityLabel?: string;
  attribution?: { label: string; url: string };
};
type Coverage = { groups?: NseSectorIndex[]; industryQuotes?: Quote[]; status?: string | null };
export default function NiftyMarketTable({ movers = false, openAsset, onScan }: {
  movers?: boolean; openAsset: (id: string) => void; onScan: (id: string) => void;
}) {
  const [data, setData] = useState<Coverage | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"name" | "gainers" | "losers" | "volume">(movers ? "gainers" : "name");
  const [max, setMax] = useState(30);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void api<Coverage>("/api/market/sector-quotes", undefined, { signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) { setData(value); setError(""); }
    }).catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [reload]);
  const rows = useMemo(() => {
    const quotes = new Map(data?.industryQuotes?.map((q) => [q.id, q]));
    return data?.groups?.flatMap((group) => group.constituents.map((asset) =>
      ({ ...asset, industry: group.name, quote: quotes.get(asset.id) }))) ?? [];
  }, [data]);
  const eligible = rows.filter(({ quote }) => quote && quote.quality !== "STALE" && quote.pctChange !== null);
  const hasLive = eligible.some(({ quote }) => quote?.quality === "LIVE");
  const session = eligible.map(({ quote }) => quote!.latestDate).sort().at(-1);
  const ranked = eligible;
  const term = query.trim().toLowerCase();
  const result = (sort === "name" && !movers ? rows : ranked)
    .filter(({ quote }) => sort !== "volume" || quote?.volume != null)
    .filter((row) => [row.symbol, row.name, row.industry].some((value) => value.toLowerCase().includes(term)))
    .sort((a, b) => {
      if (sort === "gainers") return (b.quote?.pctChange ?? 0) - (a.quote?.pctChange ?? 0);
      if (sort === "losers") return (a.quote?.pctChange ?? 0) - (b.quote?.pctChange ?? 0);
      if (sort === "volume") return (b.quote?.volume ?? 0) - (a.quote?.volume ?? 0);
      return a.name.localeCompare(b.name);
    });
  const rises = ranked.filter(({ quote }) => quote!.pctChange! > 0).length;
  const falls = ranked.filter(({ quote }) => quote!.pctChange! < 0).length;
  const statusPrefix = hasLive ? "Live NSE quotes" : "Latest NSE quotes";
  return <Panel title={movers ? "Market Movers & Breadth" : "Market Explorer"} kicker="Nifty 50 Universe">
    {!error && !data && <p role="status">Loading Nifty 50 market quotes…</p>}
    {error && <p role="alert">{error} <button className="x1-text-button" onClick={() => setReload((value) => value + 1)}>Retry</button></p>}
    {data && !rows.length && <Empty title={data.status || "Market quotes are temporarily unavailable"}>{null}</Empty>}
    {!!rows.length && <>
      <p className="x1-caption">
        {ranked.length} of {rows.length} Nifty 50 NSE stocks · {statusPrefix}{session ? " · " + session : ""}.
      </p>
      {movers && !!ranked.length && <p className="x1-callout">{rises} advances · {falls} declines · {ranked.length - rises - falls} unchanged</p>}
      <div className="x1-actions ve-movers-controls">
        <label className="ve-movers-field">
          <span>Search</span>
          <input
            type="search"
            value={query}
            placeholder="Search NSE stock or sector…"
            onChange={(event) => { setQuery(event.target.value); setMax(30); }}
          />
        </label>
        <label className="ve-movers-field">
          <span>Rank by</span>
          <select
            className="ss-v32-sort-select"
            value={sort}
            onChange={(event) => { setSort(event.target.value as typeof sort); setMax(30); }}
          >
            {!movers && <option value="name">Company name</option>}
            <option value="gainers">Gainers</option><option value="losers">Losers</option><option value="volume">Volume</option>
          </select>
        </label>
      </div>
      {result.length ? <div className="x1-table-wrap ve-dark-scroll"><table>
        <thead><tr><th>Stock</th><th>Sector</th><th>Price</th><th>Change</th><th>Volume</th><th>Status</th><th>Research</th></tr></thead>
        <tbody>{result.slice(0, max).map(({ id, name, symbol, industry, quote }) => <tr key={id}>
          <td style={{ whiteSpace: "nowrap" }}><button className="x1-text-button" onClick={() => openAsset(id)}>{symbol}</button><br /><small>{name}</small></td>
          <td>{industry}</td><td style={{ fontVariantNumeric: "tabular-nums" }}>{quote ? number(quote.value) : "Unavailable"}</td>
          <td
            className={quote?.pctChange != null ? (quote.pctChange > 0 ? "is-pos" : quote.pctChange < 0 ? "is-neg" : undefined) : undefined}
            style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
          >
            {quote?.pctChange == null ? "—" : `${quote.pctChange > 0 ? "+" : ""}${number(quote.pctChange)}%`}
          </td>
          <td style={{ fontVariantNumeric: "tabular-nums" }}>{quote?.volume == null ? "—" : number(quote.volume, 0)}</td>
          <td style={{ whiteSpace: "nowrap" }}>{quote?.qualityLabel ?? (quote?.quality === "LIVE" ? "Live" : quote?.quality === "STALE" ? "Stale" : quote?.latestDate ?? "—")}</td>
          <td><button type="button" className="ve-pill-scan-btn" onClick={() => onScan(id)}>Scan</button></td>
        </tr>)}</tbody>
      </table></div> : <Empty title={query ? "No results found" : "Comparable prices are unavailable"}>{null}</Empty>}
      {max < result.length && <button type="button" className="x1-secondary" onClick={() => setMax(max + 30)}>Show more ({result.length - max})</button>}
    </>}
  </Panel>;
}
