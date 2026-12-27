"use client";
import { useEffect, useRef, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";

type Props = {
  scriptUrl: string;
  config: Record<string, unknown>;
  title: string;
  height?: number | string;
  className?: string;
  fallbackHref?: string;
  fallbackLabel?: string;
  compact?: boolean;
  nonInteractive?: boolean;
  reloadKey?: number;
};

export function TradingViewEmbed({
  scriptUrl,
  config,
  title,
  height = "100%",
  className = "",
  fallbackHref = "https://www.tradingview.com/markets/",
  fallbackLabel = "Open on TradingView",
  compact = false,
  nonInteractive = false,
  reloadKey = 0,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const configJson = JSON.stringify(config);

  useEffect(() => {
    const root = hostRef.current;
    if (!root) return;
    let stopped = false;

    queueMicrotask(() => {
      if (!stopped) setStatus("loading");
    });

    const container = document.createElement("div");
    container.className = "tradingview-widget-container";
    container.style.width = "100%";
    container.style.height = "100%";

    const surface = document.createElement("div");
    surface.className = "tradingview-widget-container__widget";
    surface.style.width = "100%";
    surface.style.height = "100%";
    container.appendChild(surface);

    const script = document.createElement("script");
    script.src = scriptUrl;
    script.async = true;
    script.type = "text/javascript";
    script.textContent = configJson;

    const markError = () => {
      if (!stopped) setStatus("error");
    };
    script.onerror = markError;
    const timer = setTimeout(markError, 18_000);

    const observer = new MutationObserver(() => {
      const frame = container.querySelector("iframe");
      if (!frame) return;
      frame.title = title;
      frame.style.width = "100%";
      frame.style.height = "100%";
      frame.style.border = "0";
      frame.style.colorScheme = "light";
      frame.style.background = "transparent";
      if (nonInteractive) {
        frame.style.pointerEvents = "none";
        frame.tabIndex = -1;
      }
      frame.addEventListener(
        "load",
        () => {
          if (!stopped) {
            clearTimeout(timer);
            setStatus("ready");
          }
        },
        { once: true },
      );
      observer.disconnect();
    });
    observer.observe(container, { childList: true, subtree: true });

    root.replaceChildren(container);
    container.appendChild(script);

    const onPolicy = (ev: SecurityPolicyViolationEvent) => {
      if (ev.blockedURI.includes("tradingview")) {
        clearTimeout(timer);
        markError();
      }
    };
    document.addEventListener("securitypolicyviolation", onPolicy);

    return () => {
      stopped = true;
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("securitypolicyviolation", onPolicy);
      root.replaceChildren();
    };
  }, [scriptUrl, configJson, title, attempt, reloadKey, nonInteractive]);

  return (
    <div
      className={
        "tv-embed-shell" +
        (nonInteractive ? " is-non-interactive" : "") +
        (className ? ` ${className}` : "")
      }
      style={{
        height,
        position: "relative",
        width: "100%",
        overflow: "hidden",
      }}
    >
      <div
        ref={hostRef}
        className="tv-embed-host"
        style={{
          width: "100%",
          height: "100%",
          opacity: status === "error" ? 0 : 1,
          transition: "opacity 160ms ease",
          pointerEvents: nonInteractive ? "none" : undefined,
        }}
      />
      {status === "loading" && (
        <div
          className="tv-embed-skel"
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "transparent",
          }}
        >
          <div
            className="ve-skel"
            style={{
              width: "100%",
              height: compact ? 32 : "100%",
              borderRadius: compact ? 8 : 10,
            }}
          />
        </div>
      )}
      {status === "error" && (
        <div className="tv-embed-fallback" role="status">
          <span>{title} widget could not load.</span>
          <div className="tv-embed-fallback-actions">
            <button
              type="button"
              className="x1-secondary"
              onClick={() => setAttempt((n) => n + 1)}
            >
              <RefreshCw size={13} aria-hidden="true" />
              <span>Retry</span>
            </button>
            <a
              href={fallbackHref}
              target="_blank"
              rel="noopener noreferrer"
              className="x1-text-button"
            >
              <span>{fallbackLabel}</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
