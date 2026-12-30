import Link from "next/link";
import { APP_RELEASE } from "../backend/services/release-meta";

export default function NotFound() {
  return (
    <main className="legal-page" style={{ minHeight: "75vh", display: "grid", alignContent: "center" }}>
      <Link className="legal-brand" href="/">
        ◌ STRATEGIC SOULS <span>BY GVV</span>
      </Link>
      <div className="eyebrow">404 · PAGE NOT FOUND</div>
      <h1>We couldn&apos;t find that page.</h1>
      <p className="legal-intro">
        The link you followed may have moved, expired, or never existed. Return
        to the workspace to scan Nifty 50 setups or browse Global Intelligence.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 12 }}>
        <Link className="primary" href="/">
          Return to Workspace ↗
        </Link>
        <Link
          href="/help"
          style={{
            display: "inline-flex",
            alignItems: "center",
            padding: "10px 16px",
            borderRadius: 10,
            border: "1px solid #2b323e",
            color: "#CAD3DC",
            textDecoration: "none",
          }}
        >
          Help &amp; FAQ
        </Link>
        <Link
          href="/contact"
          style={{
            display: "inline-flex",
            alignItems: "center",
            padding: "10px 16px",
            borderRadius: 10,
            border: "1px solid #2b323e",
            color: "#CAD3DC",
            textDecoration: "none",
          }}
        >
          Contact Support
        </Link>
      </div>
      <p className="legal-note" style={{ marginTop: 28 }}>
        {APP_RELEASE.versionLabel} · {APP_RELEASE.organization}
      </p>
    </main>
  );
}
