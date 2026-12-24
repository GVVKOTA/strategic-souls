import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getHistoricalOHLCV,
  getMarketQuote,
  resolveMarketSymbol,
} from "../../../src/lib/marketData";

export const dynamic = "force-dynamic";

export default async function AssetPage({
  params,
}: {
  params: Promise<{ label: string }>;
}) {
  const { label } = await params;
  const decoded = decodeURIComponent(label);
  const entry = resolveMarketSymbol(decoded);
  if (!entry) notFound();

  const [quote, history] = await Promise.all([
    getMarketQuote(entry.id, { includeSparkline: true }).catch(() => null),
    getHistoricalOHLCV(entry.id, "1d").catch(() => null),
  ]);
  const currencyPrefix =
    entry.assetClass === "INDEX" ? "" : entry.currency === "USD" ? "$" : "₹";

  return (
    <main className="asset-page">
      <Link className="secondary" href="/">
        ← Back to Dashboard
      </Link>
      <header className="section-intro">
        <span className="eyebrow">
          {entry.exchange} · {entry.assetClass} · {entry.yahooSymbol}
        </span>
        <h1>{entry.name}</h1>
        <p>
          {quote ? (
            <>
              <strong>
                {currencyPrefix}
                {quote.price.toLocaleString("en-IN", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </strong>
              {quote.changePct !== null && (
                <>
                  {" "}
                  ({quote.changePct >= 0 ? "+" : ""}
                  {quote.changePct.toFixed(2)}%)
                </>
              )}{" "}
              · {quote.unit}
            </>
          ) : (
            "Latest quote temporarily unavailable."
          )}
        </p>
      </header>

      <section className="panel">
        <div className="panel-heading">
          <h2>Recent Daily OHLCV</h2>
          <span className="badge">{history?.bars.length ?? 0} sessions cached</span>
        </div>
        {history && history.bars.length > 0 ? (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left" }}>Date</th>
                <th style={{ textAlign: "right" }}>Open</th>
                <th style={{ textAlign: "right" }}>High</th>
                <th style={{ textAlign: "right" }}>Low</th>
                <th style={{ textAlign: "right" }}>Close</th>
                <th style={{ textAlign: "right" }}>Volume</th>
              </tr>
            </thead>
            <tbody>
              {history.bars
                .slice(-10)
                .reverse()
                .map((bar) => (
                  <tr key={bar.date}>
                    <td>{bar.date}</td>
                    <td style={{ textAlign: "right" }}>{bar.open.toFixed(2)}</td>
                    <td style={{ textAlign: "right" }}>{bar.high.toFixed(2)}</td>
                    <td style={{ textAlign: "right" }}>{bar.low.toFixed(2)}</td>
                    <td style={{ textAlign: "right" }}>{bar.close.toFixed(2)}</td>
                    <td style={{ textAlign: "right" }}>
                      {bar.volume !== null ? bar.volume.toLocaleString("en-IN") : "—"}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        ) : (
          <p>Daily history is currently unavailable for this symbol.</p>
        )}
      </section>
    </main>
  );
}
