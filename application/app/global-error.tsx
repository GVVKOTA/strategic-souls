"use client";
import Link from "next/link";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          background: "#070809",
          color: "#E8EDF2",
          fontFamily: "Inter, system-ui, sans-serif",
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: 24,
        }}
      >
        <div
          role="alert"
          style={{
            maxWidth: 520,
            width: "100%",
            padding: 28,
            borderRadius: 16,
            border: "1px solid #262c36",
            background: "#101319",
          }}
        >
          <p
            style={{
              margin: "0 0 8px",
              fontSize: 12,
              letterSpacing: "0.08em",
              color: "#76C0FF",
              textTransform: "uppercase",
            }}
          >
            Strategic Souls Recovery
          </p>
          <h1 style={{ margin: "0 0 12px", fontSize: "1.45rem" }}>
            Unexpected display error
          </h1>
          <p style={{ margin: "0 0 20px", color: "#CAD3DC", lineHeight: 1.6 }}>
            A client-side error occurred while rendering the workspace. Your
            saved account data is unaffected.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                padding: "10px 18px",
                borderRadius: 10,
                border: "1px solid #76C0FF",
                background: "#142233",
                color: "#E8EDF2",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Reload View
            </button>
            <Link
              href="/"
              style={{
                padding: "10px 18px",
                borderRadius: 10,
                border: "1px solid #2b323e",
                background: "transparent",
                color: "#CAD3DC",
                textDecoration: "none",
              }}
            >
              Return Home
            </Link>
          </div>
        </div>
      </body>
    </html>
  );
}
