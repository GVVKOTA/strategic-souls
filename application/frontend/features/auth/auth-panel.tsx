"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Eye, EyeOff, Lock } from "lucide-react";
import { api } from "../../components/workspace/shared";
import { useAuthLinkToken } from "../../lib/use-auth-link-token";
export type AuthSessionResponse = {
  authenticated: boolean;
  accepted: boolean;
  alias: string | null;
  consentVersion: string;
  user: {
    displayName: string;
    email: string;
    authProvider: "email" | "google";
    avatarId?: string;
    avatarMode?: "PRESET" | "MONOGRAM";
    avatarMonogram?: string;
    accentTint?: "EMERALD" | "SILVER" | "AMBER" | "ICE";
    handle?: string | null;
    bio?: string;
    discoverable?: boolean;
    legacyPrivateProfile?: boolean;
    unreadNotifications?: number;
    genderSymbol?: "MALE" | "FEMALE" | "HIDDEN";
    instagramHandle?: string;
    bannerPresetId?: string;
    deskStatus?: string;
    onMyDesk?: Array<{ symbol: string; tag: "Studying" | "Watching" | "Macro" | "Base" }>;
    portfolioShowcaseMode?: "PRIVATE" | "ALLOCATION_ONLY" | "WEIGHTS_AND_NOTES";
    showSoulPrintDna?: boolean;
    foundingSoulNumber?: number | null;
    researchInterests?: string[];
    handleCooldownDaysRemaining?: number;
    portfolioBackdrop?: {
      presetId: string;
      position: "top" | "center" | "bottom";
      overlay: number;
      blur: number;
    };
    defaultPostAudience?: "PUBLIC" | "FOLLOWERS" | "GROUP";
    counts?: {
      followers: number;
      following: number;
      publishedSouls: number;
    };
    preferences?: {
      motion: "system" | "minimal" | "full";
      density: "comfortable" | "compact";
      earthQuality: "auto" | "balanced" | "reduced";
      privateTickerEnabled?: boolean;
      privateTickerMode?: "HOLDINGS" | "WATCHLIST";
    };
  } | null;
};
type Props = {
  initialMode?: "signin" | "register";
  returnTo?: string;
  initialError?: string;
  onAuthenticated?: (session: AuthSessionResponse) => void;
};
const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  google_cancelled: "Google sign-in was cancelled. You can try again or sign in with email.",
  oauth_state_invalid:
    "Sign-in session expired or could not be verified. Please try Continue with Google again.",
  google_not_configured:
    "Google Sign-In is not configured on this environment yet. Use email and password below.",
  google_failed:
    "Could not complete Google Sign-In. Please retry or use email and password.",
};
function sanitizeReturnTo(value?: string): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/";
  if (/[\r\n\t\\]/.test(value)) return "/";
  try {
    const parsed = new URL(value, "https://app.local");
    if (parsed.origin !== "https://app.local") return "/";
    if (
      parsed.pathname === "/signin" ||
      parsed.pathname.startsWith("/signin/") ||
      parsed.pathname.startsWith("/api/auth")
    ) {
      return "/";
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}
export default function AuthPanel({
  initialMode = "signin",
  returnTo = "/",
  initialError,
  onAuthenticated,
}: Props) {
  const [mode, setMode] = useState<"signin" | "register" | "forgot" | "reset">(
    initialMode,
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [adult, setAdult] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(
    initialError ? (OAUTH_ERROR_MESSAGES[initialError] ?? "") : "",
  );
  const [infoMessage, setInfoMessage] = useState("");
  const submitLock = useRef(false);
  useEffect(() => {
    if (initialError || typeof window === "undefined") return;
    const code = new URLSearchParams(window.location.search).get("error");
    if (code && OAUTH_ERROR_MESSAGES[code]) {
      queueMicrotask(() => setError(OAUTH_ERROR_MESSAGES[code]));
    }
  }, [initialError]);
  const openReset = useCallback((token: string) => {
    setResetToken(token);
    setMode("reset");
  }, []);
  useAuthLinkToken("reset_token", openReset);
  useEffect(() => {
    if (!onAuthenticated) return;
    let alive = true;
    api<AuthSessionResponse>("/api/auth/session")
      .then((s) => {
        if (!alive) return;
        if (s.authenticated) onAuthenticated(s);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [onAuthenticated]);
  const safeTarget = sanitizeReturnTo(returnTo);
  const googleNext = safeTarget === "/" ? "/scan" : safeTarget;
  const googleStartHref = `/api/auth/google/start?next=${encodeURIComponent(googleNext)}`;
  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitLock.current) return;
    submitLock.current = true;
    setError("");
    setInfoMessage("");
    setBusy(true);
    try {
      if (mode === "forgot") {
        const res = await api<{ message?: string }>(
          "/api/auth/forgot-password",
          { email },
        );
        setInfoMessage(
          res.message ||
            "If an account exists for that email address, reset instructions were processed.",
        );
        return;
      }
      if (mode === "reset") {
        const res = await api<{ message?: string }>(
          "/api/auth/reset-password",
          { token: resetToken, newPassword: password },
        );
        setPassword("");
        setResetToken("");
        setMode("signin");
        setInfoMessage(
          res.message ||
            "Password reset complete. Sign in with your new password.",
        );
        return;
      }
      const endpoint =
        mode === "register" ? "/api/auth/register" : "/api/auth/signin";
      const payload =
        mode === "register"
          ? { email, password, displayName, adult, privacy, terms }
          : { email, password };
      const session = await api<AuthSessionResponse>(endpoint, payload);
      if (onAuthenticated) {
        onAuthenticated(session);
      } else {
        window.location.assign(safeTarget);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Authentication request failed.",
      );
    } finally {
      submitLock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="x2-auth-panel">
      <div className="x1-segment" role="tablist" aria-label="Account access">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "signin" || mode === "forgot" || mode === "reset"}
          onClick={() => {
            setMode("signin");
            setError("");
            setInfoMessage("");
          }}
        >
          Sign in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "register"}
          onClick={() => {
            setMode("register");
            setError("");
            setInfoMessage("");
          }}
        >
          Create account
        </button>
      </div>
      {(mode === "signin" || mode === "register") && (
        <div className="ss-oauth-block">
          <a
            href={googleStartHref}
            className="ss-google-oauth-btn"
            aria-label="Continue with Google"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              aria-hidden="true"
              style={{ flexShrink: 0 }}
            >
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            <span>Continue with Google</span>
          </a>
          <p
            className="x1-caption"
            style={{ margin: "6px 0 0", textAlign: "center", fontSize: "0.74rem" }}
          >
            By continuing with Google, you confirm you are 18+ and accept the{" "}
            <a href="/terms" target="_blank" rel="noreferrer">
              Research Terms
            </a>{" "}
            and{" "}
            <a href="/trust" target="_blank" rel="noreferrer">
              Privacy Notice
            </a>
            .
          </p>
          <div className="ss-oauth-divider" role="separator" aria-label="or">
            <span>or</span>
          </div>
        </div>
      )}
      <form className="x1-form" onSubmit={handleSubmit}>
        {mode === "register" && (
          <label>
            Display name
            <input
              type="text"
              name="displayName"
              autoComplete="name"
              maxLength={40}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your researcher name"
              disabled={busy}
            />
          </label>
        )}
        {mode !== "reset" && (
          <label>
            Email address
            <input
              type="email"
              name="email"
              autoComplete="email"
              maxLength={254}
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="researcher@example.com"
              disabled={busy}
            />
          </label>
        )}
        {mode === "reset" && (
          <label>
            Reset code
            <input
              type="text"
              name="resetToken"
              autoComplete="one-time-code"
              maxLength={128}
              required
              value={resetToken}
              onChange={(e) => setResetToken(e.target.value)}
              placeholder="Paste single-use reset code"
              disabled={busy}
            />
          </label>
        )}
        {mode !== "forgot" && (
          <label>
            {mode === "reset" ? "New password" : "Password"}
            <div className="x2-password-field">
              <input
                type={showPassword ? "text" : "password"}
                name="password"
                autoComplete={
                  mode === "register" || mode === "reset"
                    ? "new-password"
                    : "current-password"
                }
                minLength={mode === "register" || mode === "reset" ? 10 : 1}
                maxLength={128}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  mode === "register" || mode === "reset"
                    ? "10+ characters with letters and numbers"
                    : "Enter your password"
                }
                disabled={busy}
              />
              <button
                type="button"
                className="x1-icon-button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>
        )}
        {mode === "signin" && (
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button
              type="button"
              className="x1-text-button"
              onClick={() => {
                setMode("forgot");
                setError("");
                setInfoMessage("");
              }}
            >
              Forgot password?
            </button>
          </div>
        )}
        {mode === "forgot" && (
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="x1-text-button"
              onClick={() => {
                setMode("signin");
                setError("");
              }}
            >
              Back to sign in
            </button>
            <button
              type="button"
              className="x1-text-button"
              onClick={() => {
                setMode("reset");
                setError("");
              }}
            >
              I already have a reset code
            </button>
          </div>
        )}
        {mode === "reset" && (
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="x1-text-button"
              onClick={() => {
                setMode("signin");
                setError("");
              }}
            >
              Back to sign in
            </button>
            <span className="x1-caption">
              Resetting your password signs out all active sessions.
            </span>
          </div>
        )}
        {mode === "register" && (
          <>
            <p className="x1-caption">
              Use at least 10 characters including one letter and one number.
              Your password is never stored as plain text.
            </p>
            <label className="x1-checkbox">
              <input
                type="checkbox"
                checked={adult}
                onChange={(e) => setAdult(e.target.checked)}
                required
              />
              I confirm I am 18 or older.
            </label>
            <label className="x1-checkbox">
              <input
                type="checkbox"
                checked={privacy}
                onChange={(e) => setPrivacy(e.target.checked)}
                required
              />
              I have read the{" "}
              <a href="/trust" target="_blank" rel="noreferrer">
                privacy notice
              </a>
              .
            </label>
            <label className="x1-checkbox">
              <input
                type="checkbox"
                checked={terms}
                onChange={(e) => setTerms(e.target.checked)}
                required
              />
              I accept the{" "}
              <a href="/terms" target="_blank" rel="noreferrer">
                research terms
              </a>
              .
            </label>
          </>
        )}
        {infoMessage && (
          <p role="status" className="x1-callout" style={{ margin: 0 }}>
            {infoMessage}
          </p>
        )}
        {error && (
          <p role="alert" className="x1-form-error">
            {error}
          </p>
        )}
        <button
          className="x1-primary x1-motion-button"
          type="submit"
          disabled={busy}
          aria-busy={busy}
        >
          <Lock size={15} />
          {busy
            ? mode === "register"
              ? "Creating account…"
              : mode === "forgot"
                ? "Submitting request…"
                : mode === "reset"
                  ? "Resetting password…"
                  : "Signing in…"
            : mode === "register"
              ? "Create account"
              : mode === "forgot"
                ? "Request password reset"
                : mode === "reset"
                  ? "Set new password"
                  : "Sign in"}
          <ArrowRight size={16} />
        </button>
      </form>
    </div>
  );
}
