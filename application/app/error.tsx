"use client";
import Link from "next/link";

export default function RouteError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main
      className="legal-page"
      role="alert"
      style={{ minHeight: "70vh", display: "grid", alignContent: "center" }}
    >
      <div className="eyebrow">RECOVERY · STRATEGIC SOULS</div>
      <h1>Something interrupted this view.</h1>
      <p className="legal-intro">
        Your saved watchlists, portfolios, and Scan History remain safe. Retry
        loading this section or return to the workspace home.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 12 }}>
        <button
          type="button"
          className="primary"
          onClick={() => reset()}
          style={{ cursor: "pointer" }}
        >
          Try again
        </button>
        <Link
          href="/"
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
          Back to Workspace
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
          Report Issue
        </Link>
      </div>
    </main>
  );
}
