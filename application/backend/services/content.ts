export const LEGAL_VERSION = "Strategic Souls X 3.0 · Updated 24 December 2026";
export type LegalDoc = {
  title: string;
  intro: string;
  sections: { title: string; body: string }[];
};
export const officialSources = [
  {
    title:
      "SEBI Research Analysts amendment · official October 2026 notification",
    url: "https://www.sebi.gov.in/web/?file=https%3A%2F%2Fwww.sebi.gov.in%2Fsebi_data%2Fattachdocs%2Foct-2026%2F1791796596784.pdf",
  },
  {
    title: "SEBI official regulations · verify current IA and RA obligations",
    url: "https://www.sebi.gov.in/sebiweb/home/HomeAction.do?doListingLegal=yes&sid=1&ssid=3",
  },
  {
    title:
      "MeitY Digital Personal Data Protection Rules 2025 and commencement documents",
    url: "https://www.meity.gov.in/documents/act-and-policies/digital-personal-data-protection-rules-2025-gDOxUjMtQWa?pageTitle=Digital-Personal-Data-Protection-Rules-2025",
  },
  {
    title: "NSE Data Sharing & Usage Policy",
    url: "https://www.nseindia.com/static/market-data/nse-data-policy",
  },
];
export const releaseGates = [
  {
    area: "Market-data feeds and attribution",
    status: "ACTIVE",
    evidence:
      "Official daily ECB FX, US Treasury yields, USGS earthquakes, NASA EONET natural events, and cached IndianAPI Nifty 50 daily close + volume and MCX INR commodities are served equally to public visitors and signed-in accounts with source attribution and graceful fallback to the last cached close when markets are closed.",
  },
  {
    area: "Educational research boundary",
    status: "ACTIVE",
    evidence:
      "Strategic Souls provides deterministic educational scans, Formula Lab math, and private research tools. No personalized investment advice, SEBI registration, or automated trade routing is offered.",
  },
  {
    area: "Privacy, retention and minors (DPDP)",
    status: "ACTIVE",
    evidence:
      "Self-declared 18+ consent, JSON export, active session revocation, and confirmed permanent account deletion are implemented in Settings -> Privacy & Active Sessions.",
  },
  {
    area: "Community publishing and safety",
    status: "IMPLEMENTED",
    evidence:
      "Body ID profiles, opt-in public Soul publishing (derived-only payloads), member-only Rooms, direct messages, blocks, reports, and adult consent gates are implemented and tested. Staffed 24/7 moderation SLAs and marketplace commerce are not claimed or enabled.",
  },
  {
    area: "Billing, tax and pricing",
    status: "DISABLED",
    evidence:
      "No paid subscriptions, checkout flows, advertising, or strategy marketplace billing are active. Server-side fair-use scan quotas (20 Classic/IST day; 20 Advanced/IST day) apply without financial charges.",
  },
  {
    area: "Security and account recovery",
    status: "IMPLEMENTED",
    evidence:
      "Salted PBKDF2 password hashing, SHA-256 HttpOnly session cookies, query-string log redaction, atomic reset and email-change flows, full-schema restore drills, and automated uptime monitoring are active.",
  },
  {
    area: "Broker and execution boundary",
    status: "DISABLED",
    evidence:
      "Strategic Souls never requests broker login passwords, never routes orders, and never executes trades. Portfolio tracking is strictly manual or user-imported CSV.",
  },
];
export const documents: Record<string, LegalDoc> = {
  about: {
    title: "About Strategic Souls",
    intro:
      "Strategic Souls X 3.0 — Market intelligence that remembers. A deterministic financial research workspace and Soul Network by Global Vertex Vectors.",
    sections: [
      {
        title: "Four connected workspaces",
        body: "Global: 8-tile Markets overview, manual Portfolio with exact fixed-point math, Watchlists, Price Alerts, Economic Calendar, Market Intelligence, Sector Heatmap, and a 2D Vector Macro Map with opt-in 3D Earth. Strategy: Soul Scan (Classic 50 editable presets + Advanced Rules/AI Builder/Draw), SOUL MEMORY daily ranking, Scan History archive (with user-controlled deletion), and Formula Lab calculators. Community: Soul Feed, Body ID profiles, private Rooms, and direct messages.",
      },
      {
        title: "Design principles",
        body: "Deterministic calculations on completed historical bars, strict fail-closed market-data entitlement checks (never fabricating live quotes), reproducible Scan History lineage snapshots with user-controlled deletion, and private-by-default personal research. No SEBI registration, investment advice, brokerage execution, or active billing is claimed.",
      },
    ],
  },
  terms: {
    title: "Strategic Souls X 3.0 Terms of Use",
    intro:
      "Updated 24 December 2026 · Global Vertex Vectors. Educational financial research only — not investment advice or trade execution.",
    sections: [
      {
        title: "Eligibility (18+)",
        body: "Intended for adults aged 18 or older using self-declared adult confirmation (verified ID age assurance is not implemented). Do not enter broker passwords, Aadhaar, PAN, or payment credentials.",
      },
      {
        title: "Educational research boundaries",
        body: "No personalized investment advice, SEBI RA/IA registration, brokerage execution, automated trade routing, assured returns, or paid subscriptions. Deterministic scans, Formula Lab math, and SOUL MEMORY daily rankings are analytical study tools.",
      },
      {
        title: "Scan history, lineage and explicit publishing",
        body: "Completed scans are saved in your private Scan History with their original formulas, timeframe cutoffs, and canonical lineage digests; re-runs create new linked snapshots, and you can delete individual or 0-match scans from your history at any time. Watchlists, portfolios, and direct messages stay private unless you explicitly publish a derived-only Soul to the Soul Feed or a Room.",
      },
      {
        title: "Market data and fair use",
        body: "Exchange prices require configured, entitled provider keys and completed exchange sessions; unavailable symbols fail closed honestly. Fair-use quotas allow 20 completed Classic scans per IST day and 20 completed Advanced scans per IST day (failed scans do not deduct quota).",
      },
    ],
  },
  privacy: {
    title: "Strategic Souls X 3.0 Privacy Policy",
    intro:
      "Updated 24 December 2026 · Global Vertex Vectors. Private by default, zero advertising trackers, self-hosted fonts, and built-in export and deletion controls.",
    sections: [
      {
        title: "Data stored",
        body: "First-party Cloudflare D1 accounts store normalized email, salted PBKDF2 password hashes, SHA-256 hashed HttpOnly session tokens, Body ID handle, display name, avatar/banner selection, 18+ consent timestamp, watchlists, manual portfolios, price alerts, saved Scan History snapshots (which you may delete individually or in bulk), reproducible lineage metadata, private daily SOUL MEMORY state, and any Community posts, rooms, or direct messages you explicitly create.",
      },
      {
        title: "SOUL MEMORY and daily IST reset",
        body: "Private per-account SOUL MEMORY observations and frozen daily scoring snapshots reset automatically at 00:00 IST (18:30 UTC). This reset clears only the daily adaptive memory state and never deletes or alters your permanent GRAVEYARD archive.",
      },
      {
        title: "Private defaults and third-party embeds",
        body: "Portfolios, watchlists, alerts, GRAVEYARD scans, and direct messages are never public by default and are never used for advertising or cross-user model training. Direct messages are server-authorized and are not claimed end-to-end encrypted. Official TradingView display widgets render on the Global dashboard and interactive charts open in the Asset Chart Modal; these widgets receive standard browser metadata (IP and public symbol) without accessing your private notes or portfolio.",
      },
      {
        title: "Export, active sessions and deletion",
        body: "Use Settings -> Privacy to export your data as JSON or permanently delete your account after explicit confirmation, and Settings -> Active Sessions to revoke devices. Infrastructure operational logs redact query strings; Cloudflare backups follow infrastructure retention schedules.",
      },
    ],
  },
  risk: {
    title: "Research risk disclosures",
    intro: "Educational market analysis — never assured investment returns.",
    sections: [
      {
        title: "Evidence and non-prediction",
        body: "Historical pattern similarity, technical indicator matches, and SOUL MEMORY daily rankings do not predict future returns or establish calibrated win probabilities. Missing data remains unknown rather than extrapolated. Leverage, slippage, liquidity gaps, taxes, and corporate actions can invalidate any historical thesis.",
      },
      {
        title: "Formula Lab calculators",
        body: "Black–Scholes–Merton options pricing, implied volatility, CAGR, XIRR, and manual historical investment calculators evaluate user-entered mathematical scenarios under standard textbook assumptions (e.g. European exercise, constant volatility) and do not represent live executable option chains or guaranteed returns.",
      },
    ],
  },
  "data-sources": {
    title: "Data sources and entitlements",
    intro:
      "Official public references are active; commercial exchange feeds require valid provider entitlements and fail closed when absent.",
    sections: [
      {
        title: "Connected public and environmental feeds",
        body: "Daily ECB FX reference rates, US Treasury par yields, USGS M4.5+ earthquakes, NASA EONET natural hazard events, and NASA Blue/Black Marble 3D Earth textures are retrieved with attribution and cached safely.",
      },
      {
        title: "IndianAPI exchange feed and equal read-only access",
        body: "Nifty 50 equity daily close + volume history and MCX INR commodity quotes flow exclusively through IndianAPI into D1 cache, refreshed automatically after NSE market close. Both logged-out visitors and signed-in users get equal read-only access to cached quotes and Nifty 50 daily scans. Unavailable indices, OHLC-only rules, and intraday intervals fail closed honestly without fabricating prices.",
      },
      {
        title: "TradingView display widgets",
        body: "Official TradingView display widgets render on the Global dashboard and interactive charts open in the Asset Chart Modal as a human-viewing chart layer only. Strategic Souls never scrapes or extracts widget prices for scans, alerts, SOUL MEMORY, or portfolio calculations.",
      },
    ],
  },
  methodology: {
    title: "Methods, timeframes and reproducibility",
    intro:
      "Five canonical timeframes, safe AST formula execution, reproducible Scan History lineage, and daily point-in-time SOUL MEMORY.",
    sections: [
      {
        title: "Daily scan timeframe and honest degradation",
        body: "On the current IndianAPI plan, exchange scans evaluate completed Daily (1D) Close + Volume sessions across the canonical Nifty 50 universe (50 NSE stocks), refreshed automatically after NSE market close. Intraday intervals (30m, 1H, 3H, 6H) and OHLC-only indicators (such as ATR, ADX, Stochastic, Supertrend, and MFI) remain disabled or marked as requiring OHLC data until an OHLC/intraday plan is connected. Archived scans remain readable in GRAVEYARD.",
      },
      {
        title: "Safe deterministic AST and reproducible lineage",
        body: "Both Classic 50 presets and Advanced formulas compile into one bounded, side-effect-free AST evaluated strictly on completed historical bars (never executing arbitrary JavaScript, Python, or SQL). Every completed scan persists its canonical universe hash, formula AST digest, timeframe cutoff, and optional rerun parent ID so historical results can be verified or re-run cleanly.",
      },
      {
        title: "SOUL MEMORY daily ranking (0–100)",
        body: "SOUL MEMORY computes a deterministic, bounded 0–100 relative ranking index from point-in-time frozen daily observations with volume renormalization and Bayesian shrinkage — never peeking at future bars. State is scoped per account and IST trading day and resets cleanly at 00:00 IST without touching your GRAVEYARD archive.",
      },
    ],
  },
  contact: {
    title: "Help & Support",
    intro:
      "Strategic Souls X 3.0 · Global Vertex Vectors. Find workspace guidance or contact us directly via our verified support email.",
    sections: [
      {
        title: "Support contact email",
        body: "Reach Global Vertex Vectors for technical help, account questions, bug reports, or privacy requests at strategicsoulsgvv@gmail.com. Please include your Body ID handle (never your password or private keys) when writing about an account issue.",
      },
      {
        title: "Self-service account controls",
        body: "Signed-in members can manage profile details, email verification, password changes, active device revocation, JSON data export, and confirmed permanent account deletion directly inside Workspace -> Settings.",
      },
      {
        title: "Support scope disclosure",
        body: "Global Vertex Vectors operates Strategic Souls as an independent research project. No 24/7 staffed support desk, guaranteed turnaround SLA, or formally appointed statutory grievance officer is claimed at this stage.",
      },
    ],
  },
  subscriptions: {
    title: "Usage allowances and pricing",
    intro: "Strategic Souls X 3.0 has no paid subscriptions, checkout, or ads.",
    sections: [
      {
        title: "Fair-use scan allowances",
        body: "Classic Soul Scan allows up to 20 completed scans per IST civil day (resetting at 00:00 IST). Advanced Soul Scan (Discover, Build, and Draw) allows up to 20 completed scans per IST civil day (resetting at 00:00 IST). Failed or unentitled runs never deduct quota.",
      },
      {
        title: "No active billing",
        body: "No credit card forms, paid tiers, strategy marketplace fees, or advertising networks are enabled. Any future commercial offering would require separate commercial market-data licensing, tax/GST setup, and legal counsel review.",
      },
    ],
  },
};
