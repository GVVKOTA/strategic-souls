"use client";

import { useEffect } from "react";

export function useAuthLinkToken(
  parameter: "reset_token" | "verify_email",
  onToken: (token: string) => void,
) {
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const url = new URL(window.location.href);
      const fragment = new URLSearchParams(url.hash.slice(1));
      const token = fragment.get(parameter) ?? url.searchParams.get(parameter);
      if (token === null) return;

      if (fragment.has(parameter)) {
        fragment.delete(parameter);
        url.hash = fragment.toString();
      }
      if (url.searchParams.has(parameter)) url.searchParams.delete(parameter);
      try {
        window.history.replaceState(window.history.state, "", url);
      } catch {
        // History can be restricted in a sandboxed embed.
      }

      const code = token.trim();
      if (/^[A-Za-z0-9_-]{32,128}$/.test(code)) onToken(code);
    });
    return () => {
      active = false;
    };
  }, [onToken, parameter]);
}
