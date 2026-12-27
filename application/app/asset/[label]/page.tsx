import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getHistoricalDailyPrices,
  getMarketQuote,
  isPublicExchangeRedistributionEnabled,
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

  const publicAllowed = isPublicExchangeRedistributionEnabled();
  const [quote, history] =
    publicAllowed && entry.supportedByIndianApi
      ? await Promise.all([
          getMarketQuote(entry.id, { cacheOnly: true }).catch(() => null),
          getHistoricalDailyPrices(entry.id, "1d", { cacheOnly: true }).catch(
            () => null,
          ),
        ])
      : [null, null];
  const currencyPrefix = entry.assetClass === "INDEX" ? "" : "₹";

  return (
    <main className="asset-page">
      <Link className="secondary" href="/">
        ← Back to Dashboard
      </Link>
      <header className="section-intro">
        <span className="eyebrow">
          {entry.exchange} · {entry.assetClass} · {entry.providerSymbol}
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
          ) : !entry.supportedByIndianApi ? (
            (entry.unsupportedReason ??
            "Unavailable on current IndianAPI plan.")
          ) : !publicAllowed ? (
            "Sign in inside the workspace to view IndianAPI market data."
          ) : (
            "Latest quote not yet cached."
          )}
        </p>
      </header>

      <section className="panel">
        <div className="panel-heading">
          <h2>Recent Daily Close & Volume (IndianAPI)</h2>
          <span className="badge">
            {history?.bars.length ?? 0} sessions cached
          </span>
        </div>
        {history && history.bars.length > 0 ? (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left" }}>Date</th>
                <th style={{ textAlign: "right" }}>Daily Close (INR)</th>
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
                    <td style={{ textAlign: "right" }}>
                      {bar.close.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {bar.volume !== null
                        ? bar.volume.toLocaleString("en-IN")
                        : "N/A"}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        ) : (
          <p>
            {!entry.supportedByIndianApi
              ? (entry.unsupportedReason ??
                "Unavailable on current IndianAPI plan.")
              : "Daily close history is currently unavailable for this symbol."}
          </p>
        )}
      </section>
    </main>
  );
}
