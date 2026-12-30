"use client";
import Link from "next/link";
import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = {
  children: ReactNode;
  sectionLabel?: string;
};

type State = {
  hasError: boolean;
};

export class WorkspaceErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    void _error;
    void _info;
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <section
          role="alert"
          style={{
            margin: "24px auto",
            maxWidth: 560,
            padding: "22px 24px",
            borderRadius: 14,
            border: "1px solid #28303e",
            background: "#11151c",
            display: "grid",
            gap: 12,
          }}
        >
          <span className="x1-kicker">
            {this.props.sectionLabel
              ? `${this.props.sectionLabel} · Recovery`
              : "Workspace Recovery"}
          </span>
          <h2 style={{ margin: 0, fontSize: "1.18rem", color: "#E8EDF2" }}>
            This section hit a display snag
          </h2>
          <p style={{ margin: 0, color: "#CAD3DC", lineHeight: 1.55 }}>
            Your watchlists, manual portfolios, and saved scans are safe. Click
            retry to recover without reloading the entire session.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              className="x1-primary"
              onClick={() => this.setState({ hasError: false })}
            >
              Retry Section
            </button>
            <Link className="x1-secondary" href="/">
              Reload Workspace
            </Link>
          </div>
        </section>
      );
    }
    return this.props.children;
  }
}
