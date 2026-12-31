/**
 * Strategic Souls — Track 1 Google OAuth 2.0 + PKCE S256 Integration Tests.
 * Zero live network calls: mocks Google OAuth token & OpenID userinfo endpoints completely.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { webcrypto, randomUUID } from "node:crypto";
import ts from "typescript";
import { d1MigrationsDir } from "../helpers/paths.mjs";

function createOAuthHarness(envOverrides = {}, fetchHandler = null) {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys=ON");
  for (const file of readdirSync(d1MigrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    sql.exec(readFileSync(resolve(d1MigrationsDir, file), "utf8"));
  }

  class Statement {
    constructor(query, args = []) {
      this.query = query;
      this.args = args;
    }
    bind(...args) {
      return new Statement(this.query, args);
    }
    async first() {
      return sql.prepare(this.query).get(...this.args) ?? null;
    }
    async all() {
      return { results: sql.prepare(this.query).all(...this.args), success: true };
    }
    execute() {
      const r = sql.prepare(this.query).run(...this.args);
      return { success: true, meta: { changes: Number(r.changes) } };
    }
    async run() {
      return this.execute();
    }
  }

  const DB = {
    prepare: (q) => new Statement(q),
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const out = statements.map((s) => s.execute());
        sql.exec("COMMIT");
        return out;
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  };

  const env = {
    DB,
    GOOGLE_CLIENT_ID: "test-google-client-id.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "test-google-client-secret-value",
    ...envOverrides,
  };

  const fetchCalls = [];
  const mockedFetch = async (url, init) => {
    fetchCalls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body ?? null });
    if (fetchHandler) return fetchHandler(String(url), init);
    throw new Error(`Unexpected live fetch in OAuth tests: ${url}`);
  };

  const context = vm.createContext({
    console,
    Request,
    Response,
    Headers,
    TextEncoder,
    TextDecoder,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    Intl,
    Date,
    Uint8Array,
    Number,
    Math,
    JSON,
    Set,
    Map,
    btoa,
    atob,
    process,
    crypto: {
      subtle: webcrypto.subtle,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
      randomUUID,
    },
    fetch: mockedFetch,
  });

  const cache = new Map();
  function synthetic(id, exportsObj) {
    return new vm.SyntheticModule(
      Object.keys(exportsObj),
      function () {
        for (const [k, v] of Object.entries(exportsObj)) this.setExport(k, v);
      },
      { context, identifier: id },
    );
  }
  async function loadFile(absPath) {
    if (cache.has(absPath)) return cache.get(absPath);
    const code = ts.transpileModule(readFileSync(absPath, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
      },
    }).outputText;
    const mod = new vm.SourceTextModule(code, { context, identifier: absPath });
    cache.set(absPath, mod);
    return mod;
  }
  async function link(spec, refer) {
    if (spec === "cloudflare:workers") {
      if (!cache.has(spec)) cache.set(spec, synthetic(spec, { env }));
      return cache.get(spec);
    }
    if (spec === "next/headers") {
      if (!cache.has(spec)) cache.set(spec, synthetic(spec, { headers: async () => new Headers() }));
      return cache.get(spec);
    }
    const base = resolve(dirname(refer.identifier), spec);
    for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`]) {
      if (existsSync(c)) return loadFile(c);
    }
    return loadFile(`${base}.ts`);
  }
  async function load(relPath) {
    const mod = await loadFile(resolve(relPath));
    if (mod.status === "unlinked") await mod.link(link);
    if (mod.status === "linked") await mod.evaluate();
    return mod.namespace;
  }

  return { sql, env, fetchCalls, load };
}

function getSetCookies(headers) {
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

test("Track 1.1: PKCE S256 generation, ?next= open-redirect sanitization, and missing credentials fail cleanly", async () => {
  const h = createOAuthHarness({ GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" });
  const oauth = await h.load("backend/auth/google-oauth.ts");
  const startRoute = await h.load("app/api/auth/google/start/route.ts");

  // PKCE S256 mathematical invariant
  const pkce = await oauth.generatePkceArtifacts();
  assert.ok(pkce.state.length >= 32);
  assert.ok(pkce.codeVerifier.length >= 48);
  assert.equal(pkce.codeChallenge, await oauth.sha256Base64Url(pkce.codeVerifier));

  // Open-redirect sanitization
  assert.equal(oauth.sanitizeOAuthNext("/scan"), "/scan");
  assert.equal(oauth.sanitizeOAuthNext("/graveyard?tab=all"), "/graveyard?tab=all");
  assert.equal(oauth.sanitizeOAuthNext("//evil.example/steal"), "/scan");
  assert.equal(oauth.sanitizeOAuthNext("https://evil.example/steal"), "/scan");
  assert.equal(oauth.sanitizeOAuthNext("/\\evil.example"), "/scan");
  assert.equal(oauth.sanitizeOAuthNext("javascript:alert(1)"), "/scan");
  assert.equal(oauth.sanitizeOAuthNext("/signin"), "/scan");
  assert.equal(oauth.sanitizeOAuthNext("/api/auth/session"), "/scan");
  assert.equal(oauth.sanitizeOAuthNext(""), "/scan");

  // Missing env -> 302 /signin?error=google_not_configured (zero crash)
  const unconf = await startRoute.GET(
    new Request("https://strategic-souls.test/api/auth/google/start?next=/graveyard"),
  );
  assert.equal(unconf.status, 302);
  assert.equal(
    unconf.headers.get("location"),
    "https://strategic-souls.test/signin?error=google_not_configured",
  );
});

test("Track 1.2: /api/auth/google/start sets HttpOnly/SameSite=Lax/Path=/api/auth/google/callback cookie & redirects to Google S256", async () => {
  const h = createOAuthHarness();
  const oauth = await h.load("backend/auth/google-oauth.ts");
  const startRoute = await h.load("app/api/auth/google/start/route.ts");

  const res = await startRoute.GET(
    new Request("https://strategic-souls.test/api/auth/google/start?next=/graveyard"),
  );
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get("location"));
  assert.equal(loc.origin, "https://accounts.google.com");
  assert.equal(loc.pathname, "/o/oauth2/v2/auth");
  assert.equal(loc.searchParams.get("response_type"), "code");
  assert.equal(loc.searchParams.get("scope"), "openid email profile");
  assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
  assert.equal(loc.searchParams.get("prompt"), "select_account");
  assert.equal(
    loc.searchParams.get("redirect_uri"),
    "https://strategic-souls.test/api/auth/google/callback",
  );

  const cookies = getSetCookies(res.headers);
  const stateCookie = cookies.find((c) => c.startsWith("ss_oauth_state="));
  assert.ok(stateCookie, "Must set ss_oauth_state cookie");
  assert.match(stateCookie, /HttpOnly/);
  assert.match(stateCookie, /SameSite=Lax/);
  assert.match(stateCookie, /Path=\/api\/auth\/google\/callback/);
  assert.match(stateCookie, /Max-Age=600/);
  assert.match(stateCookie, /Secure/);

  // Verify decoded state matches URL state & code_challenge matches SHA-256(code_verifier)
  const rawVal = stateCookie.split(";")[0].split("=")[1];
  const decoded = oauth.decodeOAuthStatePayload(rawVal);
  assert.ok(decoded);
  assert.equal(decoded.state, loc.searchParams.get("state"));
  assert.equal(decoded.next, "/graveyard");
  assert.equal(
    await oauth.sha256Base64Url(decoded.code_verifier),
    loc.searchParams.get("code_challenge"),
  );

  // HTTP localhost omits Secure flag
  const httpRes = await startRoute.GET(
    new Request("http://localhost:8787/api/auth/google/start"),
  );
  const httpCookie = getSetCookies(httpRes.headers).find((c) =>
    c.startsWith("ss_oauth_state="),
  );
  assert.ok(httpCookie);
  assert.equal(/;\s*Secure\b/.test(httpCookie), false);
});

test("Track 1.3: Callback rejects cancelled, invalid state, and unverified email while ALWAYS clearing ss_oauth_state", async () => {
  let verifiedFlag = false;
  const h = createOAuthHarness({}, async (url) => {
    if (url.includes("oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "mock_access_token_12345" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("openidconnect.googleapis.com/v1/userinfo")) {
      return new Response(
        JSON.stringify({
          sub: "google-sub-unverified-01",
          email: "unverified@example.com",
          email_verified: verifiedFlag,
          name: "Unverified User",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("{}", { status: 404 });
  });
  const startRoute = await h.load("app/api/auth/google/start/route.ts");
  const cbRoute = await h.load("app/api/auth/google/callback/route.ts");

  // 1. User cancelled on Google
  const cancelled = await cbRoute.GET(
    new Request("https://strategic-souls.test/api/auth/google/callback?error=access_denied"),
  );
  assert.equal(cancelled.status, 302);
  assert.equal(
    cancelled.headers.get("location"),
    "https://strategic-souls.test/signin?error=google_cancelled",
  );
  assert.match(getSetCookies(cancelled.headers).join("; "), /ss_oauth_state=.*Max-Age=0/);

  // 2. State mismatch
  const startRes = await startRoute.GET(
    new Request("https://strategic-souls.test/api/auth/google/start"),
  );
  const stateCookiePair = getSetCookies(startRes.headers)[0].split(";")[0];
  const mismatch = await cbRoute.GET(
    new Request("https://strategic-souls.test/api/auth/google/callback?code=abc&state=wrongstate", {
      headers: { cookie: stateCookiePair },
    }),
  );
  assert.equal(mismatch.status, 302);
  assert.equal(
    mismatch.headers.get("location"),
    "https://strategic-souls.test/signin?error=oauth_state_invalid",
  );
  assert.match(getSetCookies(mismatch.headers).join("; "), /ss_oauth_state=.*Max-Age=0/);

  // 3. email_verified !== true -> rejected cleanly with zero DB user created
  const realState = new URL(startRes.headers.get("location")).searchParams.get("state");
  const unverifiedRes = await cbRoute.GET(
    new Request(
      `https://strategic-souls.test/api/auth/google/callback?code=validcode&state=${realState}`,
      { headers: { cookie: stateCookiePair } },
    ),
  );
  assert.equal(unverifiedRes.status, 302);
  assert.equal(
    unverifiedRes.headers.get("location"),
    "https://strategic-souls.test/signin?error=google_failed",
  );
  assert.equal(
    h.sql.prepare("SELECT COUNT(*) AS n FROM auth_users").get().n,
    0,
  );
});

test("Track 1.4: New Google user creation (?welcome=1, accounts FK, sentinel password HTTP 400 guard) & existing email linking", async () => {
  let mockProfile = {
    sub: "google-sub-new-user-99",
    email: "Trader.New@Example.com",
    email_verified: true,
    name: "Nifty Trader",
    picture: "https://lh3.googleusercontent.com/a/mock-avatar",
  };
  const h = createOAuthHarness({}, async (url) => {
    if (url.includes("oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "mock_google_tok_999" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("openidconnect.googleapis.com/v1/userinfo")) {
      return new Response(JSON.stringify(mockProfile), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("{}", { status: 404 });
  });

  const startRoute = await h.load("app/api/auth/google/start/route.ts");
  const cbRoute = await h.load("app/api/auth/google/callback/route.ts");
  const authAction = await h.load("app/api/auth/[...action]/route.ts");
  const sessionMod = await h.load("backend/auth/session.ts");

  // 1. New user completes Google OAuth -> redirected to /scan?welcome=1 + __ss_session set
  const startRes = await startRoute.GET(
    new Request("https://strategic-souls.test/api/auth/google/start?next=/scan"),
  );
  const stateCookiePair = getSetCookies(startRes.headers)[0].split(";")[0];
  const state = new URL(startRes.headers.get("location")).searchParams.get("state");
  const cbRes = await cbRoute.GET(
    new Request(
      `https://strategic-souls.test/api/auth/google/callback?code=code_new_1&state=${state}`,
      { headers: { cookie: stateCookiePair } },
    ),
  );
  assert.equal(cbRes.status, 302);
  assert.equal(cbRes.headers.get("location"), "https://strategic-souls.test/scan?welcome=1");

  const cbCookies = getSetCookies(cbRes.headers);
  const sessionCookie = cbCookies.find((c) => c.startsWith("__ss_session="));
  assert.ok(sessionCookie, "Must mint __ss_session cookie");
  assert.ok(cbCookies.some((c) => c.startsWith("ss_oauth_state=") && c.includes("Max-Age=0")));

  // Verify DB row: sentinel password_hash, google_sub, email_verified=1, accounts(subject) created
  const userRow = h.sql
    .prepare("SELECT * FROM auth_users WHERE email = ?")
    .get("trader.new@example.com");
  assert.ok(userRow);
  assert.equal(userRow.auth_provider, "google");
  assert.equal(userRow.google_sub, "google-sub-new-user-99");
  assert.equal(userRow.password_hash, "__GOOGLE_OAUTH_ONLY__");
  assert.equal(userRow.password_salt, null);
  assert.equal(userRow.email_verified, 1);
  assert.equal(userRow.avatar_url, "https://lh3.googleusercontent.com/a/mock-avatar");

  const accountRow = h.sql
    .prepare("SELECT * FROM accounts WHERE subject = ?")
    .get(userRow.id);
  assert.ok(accountRow, "accounts(subject) row must exist so scans/Graveyard FKs never fail");

  // Session check returns authenticated:true with authProvider:"google"
  const sessRes = await authAction.GET(
    new Request("https://strategic-souls.test/api/auth/session", {
      headers: { cookie: sessionCookie.split(";")[0] },
    }),
  );
  const sessJson = await sessRes.json();
  assert.equal(sessJson.authenticated, true);
  assert.equal(sessJson.user.authProvider, "google");

  // 2. Sentinel password guard: email/password signin returns HTTP 400 with exact helpful message
  const pwAttempt = await authAction.POST(
    new Request("https://strategic-souls.test/api/auth/signin", {
      method: "POST",
      headers: {
        origin: "https://strategic-souls.test",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email: "trader.new@example.com",
        password: "AnyPassword123",
      }),
    }),
  );
  assert.equal(pwAttempt.status, 400);
  const pwErr = await pwAttempt.json();
  assert.equal(
    pwErr.error,
    "This account uses Google Sign-In. Continue with Google instead.",
  );

  // Sentinel excluded from requestPasswordReset (zero reset token created for Google-only account)
  await sessionMod.requestPasswordReset("trader.new@example.com", "https://strategic-souls.test");
  const resetTokens = h.sql
    .prepare("SELECT COUNT(*) AS n FROM v3_auth_tokens WHERE user_id = ?")
    .get(userRow.id).n;
  assert.equal(resetTokens, 0, "Google-only sentinel must not create password reset tokens");

  // 3a. Existing UNVERIFIED email/password user: Google OAuth link MUST neutralize pre-ATO password & revoke prior sessions (D-02)
  const regRes = await authAction.POST(
    new Request("https://strategic-souls.test/api/auth/register", {
      method: "POST",
      headers: {
        origin: "https://strategic-souls.test",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email: "existing@example.com",
        password: "StrongPassword123",
        displayName: "Existing Email User",
        adult: true,
        privacy: true,
        terms: true,
      }),
    }),
  );
  assert.equal(regRes.status, 201);
  const priorSessionCookie = getSetCookies(regRes.headers)
    .find((c) => c.startsWith("__ss_session="))
    ?.split(";")[0];
  assert.ok(priorSessionCookie, "Pre-link registration creates a password session");

  mockProfile = {
    sub: "google-sub-linked-55",
    email: "existing@example.com",
    email_verified: true,
    name: "Existing Google Name",
    picture: "https://lh3.googleusercontent.com/a/linked-avatar",
  };
  const start2 = await startRoute.GET(
    new Request("https://strategic-souls.test/api/auth/google/start?next=/scan"),
  );
  const state2 = new URL(start2.headers.get("location")).searchParams.get("state");
  const cookie2 = getSetCookies(start2.headers)[0].split(";")[0];
  const cb2 = await cbRoute.GET(
    new Request(
      `https://strategic-souls.test/api/auth/google/callback?code=code_link_2&state=${state2}`,
      { headers: { cookie: cookie2 } },
    ),
  );
  assert.equal(cb2.status, 302);
  assert.equal(cb2.headers.get("location"), "https://strategic-souls.test/scan");

  const linkedRow = h.sql
    .prepare("SELECT * FROM auth_users WHERE email = ?")
    .get("existing@example.com");
  assert.equal(linkedRow.google_sub, "google-sub-linked-55");
  assert.equal(linkedRow.email_verified, 1);
  assert.equal(linkedRow.password_hash, "__GOOGLE_OAUTH_ONLY__");
  assert.equal(linkedRow.password_salt, null);

  // Prior password session must be revoked and old password signin must fail (pre-ATO neutralized)
  const priorSessionCheck = await authAction.GET(
    new Request("https://strategic-souls.test/api/auth/session", {
      headers: { cookie: priorSessionCookie },
    }),
  );
  assert.equal((await priorSessionCheck.json()).authenticated, false);
  const oldPwBlocked = await authAction.POST(
    new Request("https://strategic-souls.test/api/auth/signin", {
      method: "POST",
      headers: {
        origin: "https://strategic-souls.test",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email: "existing@example.com",
        password: "StrongPassword123",
      }),
    }),
  );
  assert.equal(oldPwBlocked.status, 400);

  // 3b. Existing VERIFIED email/password user: Google OAuth link preserves existing password
  const regVerifiedRes = await authAction.POST(
    new Request("https://strategic-souls.test/api/auth/register", {
      method: "POST",
      headers: {
        origin: "https://strategic-souls.test",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email: "verified@example.com",
        password: "StrongPassword123",
        displayName: "Verified Email User",
        adult: true,
        privacy: true,
        terms: true,
      }),
    }),
  );
  assert.equal(regVerifiedRes.status, 201);
  h.sql
    .prepare("UPDATE auth_users SET email_verified = 1 WHERE email = ?")
    .run("verified@example.com");
  mockProfile = {
    sub: "google-sub-verified-77",
    email: "verified@example.com",
    email_verified: true,
    name: "Verified Google Name",
    picture: null,
  };
  const startV = await startRoute.GET(
    new Request("https://strategic-souls.test/api/auth/google/start?next=/scan"),
  );
  const stateV = new URL(startV.headers.get("location")).searchParams.get("state");
  const cookieV = getSetCookies(startV.headers)[0].split(";")[0];
  const cbV = await cbRoute.GET(
    new Request(
      `https://strategic-souls.test/api/auth/google/callback?code=code_link_v&state=${stateV}`,
      { headers: { cookie: cookieV } },
    ),
  );
  assert.equal(cbV.status, 302);
  const verifiedRow = h.sql
    .prepare("SELECT * FROM auth_users WHERE email = ?")
    .get("verified@example.com");
  assert.equal(verifiedRow.google_sub, "google-sub-verified-77");
  assert.notEqual(verifiedRow.password_hash, "__GOOGLE_OAUTH_ONLY__");
  const pwStillWorks = await authAction.POST(
    new Request("https://strategic-souls.test/api/auth/signin", {
      method: "POST",
      headers: {
        origin: "https://strategic-souls.test",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        email: "verified@example.com",
        password: "StrongPassword123",
      }),
    }),
  );
  assert.equal(pwStillWorks.status, 200);

  // Recycled-email hijack guard: different google_sub claiming existing@example.com MUST fail closed
  mockProfile = {
    sub: "google-sub-hijacker-999",
    email: "existing@example.com",
    email_verified: true,
    name: "Hijacker",
    picture: null,
  };
  const start3 = await startRoute.GET(
    new Request("https://strategic-souls.test/api/auth/google/start?next=/scan"),
  );
  const state3 = new URL(start3.headers.get("location")).searchParams.get("state");
  const cookie3 = getSetCookies(start3.headers)[0].split(";")[0];
  const cb3 = await cbRoute.GET(
    new Request(
      `https://strategic-souls.test/api/auth/google/callback?code=code_hijack_3&state=${state3}`,
      { headers: { cookie: cookie3 } },
    ),
  );
  assert.equal(cb3.status, 302);
  assert.equal(
    cb3.headers.get("location"),
    "https://strategic-souls.test/signin?error=google_failed",
  );
  const cb3Cookies = getSetCookies(cb3.headers);
  assert.ok(
    cb3Cookies.some((c) => c.startsWith("ss_oauth_state=;") && c.includes("Max-Age=0")),
    "Must clear ss_oauth_state on google_sub mismatch",
  );
  assert.ok(
    !cb3Cookies.some((c) => c.startsWith("__ss_session=")),
    "Must NOT issue session cookie on google_sub mismatch",
  );
  const intactRow = h.sql
    .prepare("SELECT google_sub FROM auth_users WHERE email = ?")
    .get("existing@example.com");
  assert.equal(
    intactRow.google_sub,
    "google-sub-linked-55",
    "Original google_sub must NEVER be overwritten",
  );
});

test("Track 1.5: Secret hygiene & UI contracts — zero secrets in vite.config.ts vars, full-page Google link in AuthPanel", () => {
  const viteCfg = readFileSync(resolve("vite.config.ts"), "utf8");
  const authPanel = readFileSync(resolve("frontend/features/auth/auth-panel.tsx"), "utf8");
  const devVars = readFileSync(resolve(".dev.vars.example"), "utf8");

  assert.doesNotMatch(viteCfg, /GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET/);
  assert.match(devVars, /GOOGLE_CLIENT_ID=/);
  assert.match(devVars, /GOOGLE_CLIENT_SECRET=/);
  assert.match(devVars, /GOOGLE_REDIRECT_URI=/);
  assert.match(authPanel, /Continue with Google/);
  assert.match(authPanel, /\/api\/auth\/google\/start\?next=/);
  assert.doesNotMatch(authPanel, /fetch\(["']\/api\/auth\/google/);
});
