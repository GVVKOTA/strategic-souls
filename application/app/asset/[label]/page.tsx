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
  const latestBarDate = history?.bars.at(-1)?.date ?? null;
  const asOfIso =
    quote?.marketTimeUTC ?? history?.bars.at(-1)?.timestampUTC ?? null;
  const asOfIstLabel = (() => {
    if (asOfIso) {
      const ms = Date.parse(asOfIso);
      if (Number.isFinite(ms)) {
        return (
          new Intl.DateTimeFormat("en-IN", {
            timeZone: "Asia/Kolkata",
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }).format(new Date(ms)) + " IST"
        );
      }
    }
    return latestBarDate ? `EOD ${latestBarDate}` : "Timestamp unavailable";
  })();

  return (
    <main className="asset-page">
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <Link className="secondary" href="/">
          ← Back to Dashboard
        </Link>
        <Link
          className="primary"
          href={`/?view=global&asset=${encodeURIComponent(entry.id)}`}
        >
          Open in Asset Terminal ↗
        </Link>
      </div>
      <header className="section-intro">
        <span className="eyebrow">
          {entry.exchange} · {entry.assetClass} · {entry.providerSymbol}
        </span>
        <h1>{entry.name}</h1>
        <p style={{ fontVariantNumeric: "tabular-nums" }}>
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
              · {quote.unit} · As of {asOfIstLabel}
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
          <h2>Recent Daily Close &amp; Volume (IndianAPI EOD)</h2>
          <span className="badge" style={{ fontVariantNumeric: "tabular-nums" }}>
            {history?.bars.length ?? 0} sessions cached · As of {asOfIstLabel}
          </span>
        </div>
        {history && history.bars.length > 0 ? (
          <div className="scroll-table" style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontVariantNumeric: "tabular-nums",
              }}
            >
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
          </div>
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
