import type { Metadata } from "next";
import Link from "next/link";
import { APP_RELEASE } from "../../backend/services/release-meta";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Help & Quick-Start Guide · Strategic Souls",
  description:
    "Quick-start guide and FAQ for Strategic Souls: Soul Scan, Classic vs Advanced Top-8 & Rule Alignment Score (educational), Daily IST Scan Quotas, Watchlists & Alerts, and EOD vs TradingView charts.",
  alternates: { canonical: "/help" },
};

const GUIDE_SECTIONS = [
  {
    title: "1. Getting Started with Soul Scan",
    items: [
      "Open Strategy -> Soul Scan to evaluate deterministic technical rules across all 50 NSE Nifty 50 constituents.",
      "Every rule compiles into one canonical, side-effect-free AST evaluated strictly on completed daily NSE bars — never fabricating candles or intraday prints.",
      "Click any matched stock to open its interactive Asset Chart Modal, inspect 4-pill NSE technical metrics, or add it directly to your Watchlist.",
    ],
  },
  {
    title: "2. Classic vs Advanced Top-8 & Rule Alignment Score",
    items: [
      "Classic Mode offers 50 curated, editable presets for rapid single-click Nifty 50 screening.",
      "Advanced Mode adds multi-condition Rules, natural-language AI Builder, and Draw (visual pattern similarity matching).",
      "When a broad rule matches more than 8 stocks, Soul Scan surfaces the Top 8 ranked by an educational Rule Alignment Score (0–100) using a transparent 40/30/30 split: Rule Trigger Alignment (40), Volume Confirmation (30, re-normalized honestly when volume is unavailable), and Range & Trend Alignment (30). You can expand or export all matches via CSV anytime.",
    ],
  },
  {
    title: "3. Daily IST Scan Quotas & Scan History",
    items: [
      "Every account receives 20 completed Classic scans and 20 completed Advanced scans per IST civil day, resetting automatically at 00:00 IST.",
      "Failed, blocked, or invalid scans never deduct from your daily quota.",
      "Completed scans are saved to your private Scan History with their original formula and cutoff date. You stay in control and can delete individual scans or bulk-clean 0-match scans anytime.",
    ],
  },
  {
    title: "4. Watchlists, Portfolio & Price Alerts",
    items: [
      "Create multiple private Watchlists and run Soul Scans directly scoped to any Watchlist.",
      "Track manual holdings and cash flows in My Portfolio using exact fixed-point math — no broker passwords or trade routing required.",
      "Set server-evaluated Price Alerts on NSE symbols directly from your Watchlist or Asset Modal.",
    ],
  },
  {
    title: "5. EOD Nifty 50 Data vs TradingView Charts",
    items: [
      "Nifty 50 Daily Close & Volume data (used for Soul Scan, Watchlists, Sector Heatmap, and Alerts) is cached server-side from IndianAPI and updated automatically after each completed NSE trading session.",
      "Global Overview cards, the Market Pulse Ticker Tape, and Asset Modal interactive charts use official TradingView display embeds for human viewing. Strategic Souls never scrapes widget prices for scan or portfolio math.",
      "ECB daily FX rates, US Treasury yields, USGS earthquakes, and NASA EONET hazard feeds power Global Intelligence and the Strategic Globe.",
    ],
  },
] as const;

const FAQ_ITEMS = [
  {
    q: "Why are OHLC-only indicators (ATR, ADX, Supertrend) or intraday intervals unavailable?",
    a: "Our active IndianAPI daily feed provides completed NSE Daily Close and Volume bars. Rather than fabricating Open/High/Low or synthetic intraday ticks, OHLC-only rules degrade honestly until an OHLC feed is connected.",
  },
  {
    q: "Can I delete scans from my Scan History?",
    a: "Yes. You can delete any individual scan or clean up 0-match scans directly inside Scan History without affecting your daily quota or any Souls you already published.",
  },
  {
    q: "Is my Portfolio or Watchlist visible to Community members?",
    a: "Never. Portfolios, Watchlists, Price Alerts, Scan History, and direct messages are private by default. Publishing a Soul shares only the derived strategy formula and summary you explicitly confirm.",
  },
  {
    q: "Does Strategic Souls provide SEBI investment advice or automated trading?",
    a: "No. Strategic Souls is strictly an educational and analytical financial research workspace by Global Vertex Vectors — no personalized investment advice, SEBI RA/IA registration, or brokerage execution is offered.",
  },
] as const;

export default function HelpPage() {
  return (
    <main className="legal-page">
      <Link className="legal-brand" href="/">
        ◌ STRATEGIC SOULS <span>↗ Return to workspace</span>
      </Link>
      <div className="eyebrow">HELP CENTER · QUICK-START &amp; FAQ</div>
      <h1>Strategic Souls Help &amp; Quick-Start Guide</h1>
      <p className="legal-intro">
        Everything you need to run deterministic Nifty 50 scans, interpret
        educational Rule Alignment scores, manage Watchlists, and understand our
        data sources.
      </p>

      {GUIDE_SECTIONS.map((sec) => (
        <section key={sec.title}>
          <h2>{sec.title}</h2>
          <ul
            style={{
              margin: "8px 0 0",
              paddingLeft: 20,
              display: "grid",
              gap: 8,
              color: "#CAD3DC",
              lineHeight: 1.6,
            }}
          >
            {sec.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ))}

      <section>
        <h2>Frequently Asked Questions</h2>
        <div style={{ display: "grid", gap: 14, marginTop: 10 }}>
          {FAQ_ITEMS.map((faq) => (
            <div
              key={faq.q}
              style={{
                padding: "14px 16px",
                borderRadius: 10,
                border: "1px solid #242a35",
                background: "#11141a",
              }}
            >
              <h3
                style={{
                  margin: "0 0 6px",
                  fontSize: "0.96rem",
                  color: "#E8EDF2",
                }}
              >
                {faq.q}
              </h3>
              <p style={{ margin: 0, color: "#CAD3DC", lineHeight: 1.6 }}>
                {faq.a}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2>Still need help?</h2>
        <p>
          Submit a Bug Report, Feature Request, or Data Question on our{" "}
          <Link href="/contact" style={{ color: "#76C0FF", fontWeight: 600 }}>
            Contact page
          </Link>{" "}
          or email{" "}
          <a
            href={`mailto:${APP_RELEASE.supportEmail}`}
            style={{ color: "#76C0FF" }}
          >
            {APP_RELEASE.supportEmailDisplay}
          </a>
          .
        </p>
      </section>

      <nav className="legal-links" aria-label="Help and policy links">
        <Link href="/contact">Contact Support</Link>
        <Link href="/terms">Terms of Use</Link>
        <Link href="/legal/privacy">Privacy Policy</Link>
        <Link href="/legal/data-sources">Data Sources</Link>
        <Link href="/workspace">Open Workspace</Link>
      </nav>
      <p className="legal-note">
        {APP_RELEASE.versionLabel} · {APP_RELEASE.organization} · Educational
        research only (18+) · No investment advice or trade execution.
      </p>
    </main>
  );
}
