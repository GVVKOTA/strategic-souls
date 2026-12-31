/**
 * Strategic Souls — Google OAuth 2.0 Authorization Code + PKCE (S256) Helper.
 * Pure Web Crypto API (zero third-party auth SDKs).
 * Server-side token exchange and OpenID Connect userinfo verification only.
 */
import { env } from "cloudflare:workers";
import { database } from "../../database/queries/repository";
import { pickRandomAvatarId } from "../services/profile/avatars";
import {
  createSession,
  GOOGLE_OAUTH_SENTINEL,
  parseCookieHeader,
  randomToken,
  revokeSessionFromRequest,
  validateDisplayName,
} from "./session";

export const OAUTH_STATE_COOKIE_NAME = "ss_oauth_state";
export const OAUTH_CALLBACK_PATH = "/api/auth/google/callback";
export const OAUTH_STATE_TTL_SECONDS = 600;

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";

export type OAuthStatePayload = {
  state: string;
  code_verifier: string;
  next: string;
};

export type GoogleOAuthConfig = {
  configured: boolean;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (input.length % 4)) % 4);
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const ba = new TextEncoder().encode(a);
  const bb = new TextEncoder().encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

export async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return bytesToBase64Url(new Uint8Array(digest));
}

export async function generatePkceArtifacts(): Promise<{
  state: string;
  codeVerifier: string;
  codeChallenge: string;
}> {
  const state = randomToken(32);
  const codeVerifier = randomToken(48);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  return { state, codeVerifier, codeChallenge };
}

/**
 * Strictly sanitizes `?next=` to prevent open redirects, protocol injections, or auth loops.
 * Defaults to `/scan` when empty or unsafe.
 */
export function sanitizeOAuthNext(raw?: string | null): string {
  const fallback = "/scan";
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    /[\r\n\t\\]/.test(trimmed) ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
  ) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed, "https://app.local");
    if (parsed.origin !== "https://app.local") return fallback;
    if (
      parsed.pathname === "/signin" ||
      parsed.pathname.startsWith("/signin/") ||
      parsed.pathname.startsWith("/api/auth")
    ) {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

function isHttpsRequest(request: Request): boolean {
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return true;
  }
}

export function formatOAuthStateCookie(
  value: string,
  request: Request,
  maxAge = OAUTH_STATE_TTL_SECONDS,
): string {
  const secure = isHttpsRequest(request) ? "; Secure" : "";
  return `${OAUTH_STATE_COOKIE_NAME}=${value}; Path=${OAUTH_CALLBACK_PATH}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function clearOAuthStateCookie(request: Request): string {
  return formatOAuthStateCookie("", request, 0);
}

export function encodeOAuthStatePayload(payload: OAuthStatePayload): string {
  const json = JSON.stringify(payload);
  return bytesToBase64Url(new TextEncoder().encode(json));
}

export function decodeOAuthStatePayload(
  raw?: string | null,
): OAuthStatePayload | null {
  if (!raw || raw.length > 2048) return null;
  const bytes = base64UrlToBytes(raw);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Record<
      string,
      unknown
    >;
    if (
      typeof parsed.state !== "string" ||
      parsed.state.length < 16 ||
      typeof parsed.code_verifier !== "string" ||
      parsed.code_verifier.length < 32 ||
      typeof parsed.next !== "string"
    ) {
      return null;
    }
    return {
      state: parsed.state,
      code_verifier: parsed.code_verifier,
      next: sanitizeOAuthNext(parsed.next),
    };
  } catch {
    return null;
  }
}

export function resolveGoogleOAuthConfig(
  request: Request,
  environment: Record<string, unknown> = env as unknown as Record<
    string,
    unknown
  >,
): GoogleOAuthConfig {
  const readEnv = (key: string): string => {
    const fromEnv = environment?.[key];
    if (typeof fromEnv === "string" && fromEnv.trim()) return fromEnv.trim();
    const fromProc =
      typeof process !== "undefined" ? process.env?.[key] : undefined;
    return typeof fromProc === "string" ? fromProc.trim() : "";
  };
  const clientId = readEnv("GOOGLE_CLIENT_ID");
  const clientSecret = readEnv("GOOGLE_CLIENT_SECRET");
  const origin = new URL(request.url).origin;
  const redirectUri =
    readEnv("GOOGLE_REDIRECT_URI") || `${origin}${OAUTH_CALLBACK_PATH}`;
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    redirectUri,
  };
}

function redirectResponse(
  location: string,
  extraCookies: string[] = [],
): Response {
  const headers = new Headers({
    Location: location,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  for (const cookie of extraCookies) {
    headers.append("Set-Cookie", cookie);
  }
  return new Response(null, { status: 302, headers });
}

function appendWelcomeQuery(targetPath: string): string {
  const parsed = new URL(targetPath, "https://app.local");
  parsed.searchParams.set("welcome", "1");
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export async function buildGoogleStartResponse(
  request: Request,
  environment?: Record<string, unknown>,
): Promise<Response> {
  const url = new URL(request.url);
  const next = sanitizeOAuthNext(
    url.searchParams.get("next") ?? url.searchParams.get("return_to"),
  );
  const cfg = resolveGoogleOAuthConfig(request, environment);
  if (!cfg.configured) {
    return redirectResponse(`${url.origin}/signin?error=google_not_configured`);
  }

  const { state, codeVerifier, codeChallenge } = await generatePkceArtifacts();
  const cookieValue = encodeOAuthStatePayload({
    state,
    code_verifier: codeVerifier,
    next,
  });

  const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
  authUrl.searchParams.set("client_id", cfg.clientId);
  authUrl.searchParams.set("redirect_uri", cfg.redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("prompt", "select_account");

  return redirectResponse(authUrl.toString(), [
    formatOAuthStateCookie(cookieValue, request, OAUTH_STATE_TTL_SECONDS),
  ]);
}

type GoogleUserInfo = {
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  picture?: unknown;
};

async function upsertGoogleAccount(info: {
  sub: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}): Promise<{ userId: string; displayName: string; isNewUser: boolean }> {
  const db = database();
  const now = new Date().toISOString();

  // 1. Existing Google-linked account by google_sub
  const bySub = await db
    .prepare(
      "SELECT id, display_name, avatar_url FROM auth_users WHERE google_sub = ? LIMIT 1",
    )
    .bind(info.sub)
    .first<{
      id: string;
      display_name: string;
      avatar_url: string | null;
    }>();

  if (bySub) {
    try {
      await db
        .prepare(
          "UPDATE auth_users SET email_verified = 1, avatar_url = COALESCE(avatar_url, ?), updated_at = ? WHERE id = ?",
        )
        .bind(info.avatarUrl, now, bySub.id)
        .run();
    } catch {
      await db
        .prepare("UPDATE auth_users SET updated_at = ? WHERE id = ?")
        .bind(now, bySub.id)
        .run();
    }
    await ensureConsentAccountRow(db, bySub.id, bySub.display_name, now);
    return { userId: bySub.id, displayName: bySub.display_name, isNewUser: false };
  }

  // 2. Existing email account -> check email_verified to prevent pre-account-takeover
  let byEmail: {
    id: string;
    display_name: string;
    google_sub: string | null;
    avatar_url: string | null;
    email_verified?: number | null;
  } | null = null;
  try {
    byEmail = await db
      .prepare(
        "SELECT id, display_name, google_sub, avatar_url, email_verified FROM auth_users WHERE LOWER(email) = ? LIMIT 1",
      )
      .bind(info.email)
      .first<{
        id: string;
        display_name: string;
        google_sub: string | null;
        avatar_url: string | null;
        email_verified: number | null;
      }>();
  } catch {
    byEmail = await db
      .prepare(
        "SELECT id, display_name, google_sub, avatar_url FROM auth_users WHERE LOWER(email) = ? LIMIT 1",
      )
      .bind(info.email)
      .first<{
        id: string;
        display_name: string;
        google_sub: string | null;
        avatar_url: string | null;
      }>();
  }

  if (byEmail) {
    // Fail closed if this email is already bound to a different Google subject (prevents recycled-email hijacking)
    if (byEmail.google_sub && byEmail.google_sub !== info.sub) {
      throw new Error("google_sub_mismatch");
    }
    const wasEmailVerified = Number(byEmail.email_verified ?? 0) === 1;
    if (!wasEmailVerified) {
      // Pre-account-takeover guard: unverified email/password row cannot retain attacker credentials or sessions.
      try {
        await db.batch([
          db
            .prepare(
              `UPDATE auth_users
               SET google_sub = ?,
                   email_verified = 1,
                   auth_provider = 'google',
                   password_hash = ?,
                   password_salt = NULL,
                   avatar_url = COALESCE(avatar_url, ?),
                   updated_at = ?
               WHERE id = ?`,
            )
            .bind(
              info.sub,
              GOOGLE_OAUTH_SENTINEL,
              info.avatarUrl,
              now,
              byEmail.id,
            ),
          db
            .prepare("DELETE FROM auth_sessions WHERE user_id = ?")
            .bind(byEmail.id),
        ]);
      } catch {
        await db.batch([
          db
            .prepare(
              `UPDATE auth_users
               SET google_sub = ?,
                   auth_provider = 'google',
                   password_hash = ?,
                   password_salt = NULL,
                   updated_at = ?
               WHERE id = ?`,
            )
            .bind(info.sub, GOOGLE_OAUTH_SENTINEL, now, byEmail.id),
          db
            .prepare("DELETE FROM auth_sessions WHERE user_id = ?")
            .bind(byEmail.id),
        ]);
      }
      await Promise.all([
        db
          .prepare("DELETE FROM v3_session_meta WHERE user_id = ?")
          .bind(byEmail.id)
          .run()
          .catch(() => {}),
        db
          .prepare(
            "DELETE FROM v3_auth_tokens WHERE user_id = ? AND purpose IN ('PASSWORD_RESET', 'EMAIL_VERIFY')",
          )
          .bind(byEmail.id)
          .run()
          .catch(() => {}),
      ]);
    } else {
      try {
        await db
          .prepare(
            "UPDATE auth_users SET google_sub = ?, email_verified = 1, avatar_url = COALESCE(avatar_url, ?), updated_at = ? WHERE id = ?",
          )
          .bind(info.sub, info.avatarUrl, now, byEmail.id)
          .run();
      } catch {
        await db
          .prepare(
            "UPDATE auth_users SET google_sub = ?, updated_at = ? WHERE id = ?",
          )
          .bind(info.sub, now, byEmail.id)
          .run();
      }
    }
    await ensureConsentAccountRow(db, byEmail.id, byEmail.display_name, now);
    return {
      userId: byEmail.id,
      displayName: byEmail.display_name,
      isNewUser: false,
    };
  }

  // 3. Brand-new Google OAuth user with sentinel password_hash so email/password login cleanly prompts Google Sign-In
  const id = "usr_" + crypto.randomUUID();
  const recentAvatars = await db
    .prepare(
      "SELECT avatar_id FROM auth_users WHERE avatar_id IS NOT NULL ORDER BY created_at DESC LIMIT 8",
    )
    .all<{ avatar_id: string }>()
    .then((r) => (r.results ?? []).map((x) => x.avatar_id))
    .catch(() => [] as string[]);
  const initialAvatarId = pickRandomAvatarId(recentAvatars);

  try {
    await db
      .prepare(
        `INSERT INTO auth_users
           (id, email, display_name, password_hash, password_salt, auth_provider, google_sub, avatar_id, avatar_url, email_verified, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, 'google', ?, ?, ?, 1, ?, ?)`,
      )
      .bind(
        id,
        info.email,
        info.displayName,
        GOOGLE_OAUTH_SENTINEL,
        info.sub,
        initialAvatarId,
        info.avatarUrl,
        now,
        now,
      )
      .run();
  } catch (colErr) {
    if (/no column named (avatar_url|email_verified|avatar_id)/i.test(String(colErr))) {
      await db
        .prepare(
          `INSERT INTO auth_users
             (id, email, display_name, password_hash, password_salt, auth_provider, google_sub, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, 'google', ?, ?, ?)`,
        )
        .bind(
          id,
          info.email,
          info.displayName,
          GOOGLE_OAUTH_SENTINEL,
          info.sub,
          now,
          now,
        )
        .run();
    } else {
      throw colErr;
    }
  }

  await ensureConsentAccountRow(db, id, info.displayName, now);
  return { userId: id, displayName: info.displayName, isNewUser: true };
}

async function ensureConsentAccountRow(
  db: D1Database,
  userId: string,
  displayName: string,
  nowIso: string,
): Promise<void> {
  // Create account FK row without auto-confirming 18+/Privacy/Terms consent; explicit attestation is required.
  await db
    .prepare(
      `INSERT INTO accounts (subject, alias, consent_at, consent_version, adult_confirmed, last_active)
       VALUES (?, ?, '', '', 0, ?)
       ON CONFLICT(subject) DO UPDATE SET last_active = excluded.last_active`,
    )
    .bind(userId, displayName, nowIso)
    .run();
}

export async function handleGoogleCallbackRequest(
  request: Request,
  options: {
    environment?: Record<string, unknown>;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<Response> {
  const url = new URL(request.url);
  const clearState = clearOAuthStateCookie(request);
  const fail = (code: string) =>
    redirectResponse(`${url.origin}/signin?error=${code}`, [clearState]);

  const googleError = url.searchParams.get("error");
  if (googleError) {
    return fail("google_cancelled");
  }

  const code = url.searchParams.get("code")?.trim() ?? "";
  const returnedState = url.searchParams.get("state")?.trim() ?? "";
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  const statePayload = decodeOAuthStatePayload(
    cookies[OAUTH_STATE_COOKIE_NAME],
  );

  if (
    !code ||
    !returnedState ||
    !statePayload ||
    !timingSafeEqualStrings(returnedState, statePayload.state)
  ) {
    return fail("oauth_state_invalid");
  }

  const cfg = resolveGoogleOAuthConfig(request, options.environment);
  if (!cfg.configured) {
    return fail("google_not_configured");
  }

  const fetcher = options.fetchImpl ?? fetch;
  let accessToken = "";
  try {
    const tokenBody = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      code_verifier: statePayload.code_verifier,
    });
    const tokenRes = await fetcher(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenBody.toString(),
      signal: AbortSignal.timeout(12_000),
    });
    if (!tokenRes.ok) {
      return fail("google_failed");
    }
    const tokenJson = (await tokenRes.json()) as { access_token?: unknown };
    if (
      typeof tokenJson.access_token !== "string" ||
      tokenJson.access_token.length < 8
    ) {
      return fail("google_failed");
    }
    accessToken = tokenJson.access_token;
  } catch {
    return fail("google_failed");
  }

  let userInfo: GoogleUserInfo;
  try {
    const infoRes = await fetcher(GOOGLE_USERINFO_ENDPOINT, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(12_000),
    });
    if (!infoRes.ok) {
      return fail("google_failed");
    }
    userInfo = (await infoRes.json()) as GoogleUserInfo;
  } catch {
    return fail("google_failed");
  }

  const sub = typeof userInfo.sub === "string" ? userInfo.sub.trim() : "";
  const rawEmail =
    typeof userInfo.email === "string"
      ? userInfo.email.trim().toLowerCase()
      : "";
  const emailVerified = userInfo.email_verified === true;
  if (!sub || !rawEmail || !emailVerified) {
    return fail("google_failed");
  }

  const rawPicture =
    typeof userInfo.picture === "string" &&
    /^https:\/\/[^\s]{5,500}$/i.test(userInfo.picture.trim())
      ? userInfo.picture.trim()
      : null;

  let displayName: string;
  try {
    displayName = validateDisplayName(userInfo.name, rawEmail);
  } catch {
    displayName = validateDisplayName(undefined, rawEmail);
  }

  try {
    const accountRes = await upsertGoogleAccount({
      sub,
      email: rawEmail,
      displayName,
      avatarUrl: rawPicture,
    });
    await revokeSessionFromRequest(request);
    const sessionCookie = await createSession(accountRes.userId, request);
    const safeNext = sanitizeOAuthNext(statePayload.next);
    const destination = accountRes.isNewUser
      ? appendWelcomeQuery(safeNext)
      : safeNext;
    return redirectResponse(`${url.origin}${destination}`, [
      clearState,
      sessionCookie,
    ]);
  } catch {
    return fail("google_failed");
  }
}
