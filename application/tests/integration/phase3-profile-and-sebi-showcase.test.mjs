import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { webcrypto, randomUUID } from "node:crypto";
import ts from "typescript";
import { appRoot, d1MigrationsDir } from "../helpers/paths.mjs";

function createPhase3Harness() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  for (const file of readdirSync(d1MigrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    sqlite.exec(readFileSync(resolve(d1MigrationsDir, file), "utf8"));
  }

  class Statement {
    constructor(query, args = []) {
      this.query = query;
      this.args = args;
    }
    bind(...args) {
      return new Statement(this.query, args);
    }
    async first(col) {
      const row = sqlite.prepare(this.query).get(...this.args);
      if (!row) return null;
      return col ? (row[col] ?? null) : row;
    }
    async all() {
      return {
        results: sqlite.prepare(this.query).all(...this.args),
        success: true,
      };
    }
    async run() {
      const r = sqlite.prepare(this.query).run(...this.args);
      return { success: true, meta: { changes: Number(r.changes ?? 0) } };
    }
    execSyncForBatch() {
      const trimmed = this.query.trim().toUpperCase();
      if (trimmed.startsWith("SELECT")) {
        return {
          results: sqlite.prepare(this.query).all(...this.args),
          success: true,
        };
      }
      const r = sqlite.prepare(this.query).run(...this.args);
      return {
        results: [],
        success: true,
        meta: { changes: Number(r.changes ?? 0) },
      };
    }
  }

  const DB = {
    prepare: (q) => new Statement(q),
    async batch(stmts) {
      sqlite.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.execSyncForBatch());
        sqlite.exec("COMMIT");
        return out;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
  };

  let currentUser = null;
  const env = { DB };
  const context = vm.createContext({
    console,
    Date,
    Intl,
    Math,
    JSON,
    Map,
    Set,
    WeakMap,
    WeakSet,
    URL,
    URLSearchParams,
    Request,
    Response,
    Headers,
    AbortController,
    TextEncoder,
    TextDecoder,
    performance,
    setTimeout,
    clearTimeout,
    crypto: {
      subtle: webcrypto.subtle,
      randomUUID,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
    },
    fetch: async () => new Response("{}", { status: 404 }),
  });

  const modules = new Map();
  function synthetic(id, values) {
    return new vm.SyntheticModule(
      Object.keys(values),
      function () {
        for (const [k, v] of Object.entries(values)) this.setExport(k, v);
      },
      { context, identifier: id },
    );
  }
  function resolveSpec(spec, from) {
    if (spec === "cloudflare:workers") return "cloudflare:workers";
    if (spec === "next/headers") return "next/headers";
    const base = resolve(dirname(from), spec);
    for (const cand of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.mjs`,
      resolve(base, "index.ts"),
    ]) {
      if (existsSync(cand)) return cand;
    }
    throw new Error(`Cannot resolve ${spec} from ${from}`);
  }
  async function load(filePath) {
    if (filePath === "cloudflare:workers") {
      if (!modules.has(filePath)) {
        const m = synthetic(filePath, { env });
        await m.link(() => {
          throw new Error("unexpected");
        });
        await m.evaluate();
        modules.set(filePath, m);
      }
      return modules.get(filePath);
    }
    if (filePath === "next/headers") {
      if (!modules.has(filePath)) {
        const m = synthetic(filePath, {
          cookies: async () => ({ get: () => undefined }),
          headers: async () => new Headers(),
        });
        await m.link(() => {
          throw new Error("unexpected");
        });
        await m.evaluate();
        modules.set(filePath, m);
      }
      return modules.get(filePath);
    }
    const abs = resolve(appRoot, filePath);
    if (abs.endsWith(resolve("backend/auth/session.ts"))) {
      if (!modules.has(abs)) {
        const m = synthetic(abs, {
          getAuthenticatedUser: async () => currentUser,
        });
        await m.link(() => {
          throw new Error("unexpected");
        });
        await m.evaluate();
        modules.set(abs, m);
      }
      return modules.get(abs);
    }
    if (modules.has(abs)) return modules.get(abs);
    const src = readFileSync(abs, "utf8");
    const transpiled = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
      fileName: abs,
    }).outputText;
    const mod = new vm.SourceTextModule(transpiled, {
      context,
      identifier: abs,
      importModuleDynamically: async (spec) => load(resolveSpec(spec, abs)),
    });
    modules.set(abs, mod);
    await mod.link(async (spec) => load(resolveSpec(spec, abs)));
    await mod.evaluate();
    return mod;
  }

  return {
    sqlite,
    setUser(u) {
      currentUser = u;
    },
    async importMod(rel) {
      const m = await load(resolve(appRoot, rel));
      return m.namespace;
    },
  };
}

function collectForbiddenMatches(
  obj,
  forbiddenKeys,
  forbiddenSubstrings,
  path = "$",
) {
  const hits = [];
  if (obj === null || obj === undefined) return hits;
  if (typeof obj === "string") {
    for (const sub of forbiddenSubstrings) {
      if (obj.includes(sub)) hits.push(`${path} contains "${sub}"`);
    }
    return hits;
  }
  if (typeof obj === "number") {
    for (const sub of forbiddenSubstrings) {
      if (String(obj) === sub)
        hits.push(`${path} equals forbidden number ${sub}`);
    }
    return hits;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, i) => {
      hits.push(
        ...collectForbiddenMatches(
          item,
          forbiddenKeys,
          forbiddenSubstrings,
          `${path}[${i}]`,
        ),
      );
    });
    return hits;
  }
  if (typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) {
      if (forbiddenKeys.has(k)) {
        hits.push(`${path}.${k} is a forbidden key`);
      }
      hits.push(
        ...collectForbiddenMatches(
          v,
          forbiddenKeys,
          forbiddenSubstrings,
          `${path}.${k}`,
        ),
      );
    }
  }
  return hits;
}

test("Phase 3 Pure Engine: 4 banner groups, 14d cooldown, 7d expiry, 30d Soul Print, DNA Wave determinism, Founding #0001-#1000", async () => {
  const h = createPhase3Harness();
  try {
    const engine = await h.importMod("backend/services/profile/identity-engine.ts");
    const { BANNER_PRESETS } = await h.importMod("backend/services/profile/banners.ts");

    assert.equal(BANNER_PRESETS.length, 30);
    const groupCounts = new Map();
    for (const b of BANNER_PRESETS) {
      const g = engine.resolveBannerFilterGroup(b);
      assert.ok(engine.BANNER_FILTER_GROUPS.includes(g));
      groupCounts.set(g, (groupCounts.get(g) ?? 0) + 1);
    }
    for (const grp of engine.BANNER_FILTER_GROUPS) {
      assert.ok((groupCounts.get(grp) ?? 0) >= 3, `Expected presets in ${grp}`);
    }

    // 14-day handle cooldown
    const now = Date.parse("2026-04-20T00:00:00.000Z");
    const day13 = new Date(now - 13 * 86_400_000).toISOString();
    const day15 = new Date(now - 15 * 86_400_000).toISOString();
    assert.equal(engine.checkHandleCooldown(day13, now).allowed, false);
    assert.equal(engine.checkHandleCooldown(day13, now).daysRemaining, 1);
    assert.equal(engine.checkHandleCooldown(day15, now).allowed, true);

    // 7-day Desk Status / On My Desk freshness
    const day6 = new Date(now - 6 * 86_400_000).toISOString();
    const day8 = new Date(now - 8 * 86_400_000).toISOString();
    assert.equal(engine.isFreshWithinDays(day6, 7, now), true);
    assert.equal(engine.isFreshWithinDays(day8, 7, now), false);

    // 30-day Soul Print barcode
    const barcode = engine.buildSoulPrint30Days(
      ["2026-04-20T05:00:00Z", "2026-04-18T10:00:00Z"],
      ["2026-04-20T06:00:00Z"],
      now,
    );
    assert.equal(barcode.length, 30);
    assert.equal(barcode[29].level, 2);
    assert.equal(barcode[27].level, 1);
    assert.equal(barcode[0].level, 0);

    // DNA Wave determinism & style frequency differentiation
    const w1 = engine.buildDeterministicDnaWave({
      seed: "alpha_desk",
      scanCount: 12,
      advancedCount: 7,
      focusChips: ["Volatility", "Breakout Setups"],
    });
    const w2 = engine.buildDeterministicDnaWave({
      seed: "alpha_desk",
      scanCount: 12,
      advancedCount: 7,
      focusChips: ["Volatility", "Breakout Setups"],
    });
    const wPos = engine.buildDeterministicDnaWave({
      seed: "alpha_desk",
      scanCount: 12,
      advancedCount: 1,
      focusChips: ["NSE Large Cap", "Macro Regimes"],
    });
    assert.equal(w1.svgPath, w2.svgPath);
    assert.ok(w1.frequency > wPos.frequency);

    // Founding Soul #0001 - #1000
    assert.equal(engine.formatFoundingSoulBadge(1), "Founding Soul #0001");
    assert.equal(engine.formatFoundingSoulBadge(42), "Founding Soul #0042");
    assert.equal(engine.formatFoundingSoulBadge(1000), "Founding Soul #1000");
    assert.equal(engine.formatFoundingSoulBadge(1001), null);
    assert.equal(engine.formatFoundingSoulBadge(null), null);

    // Zero-denominator safety on SEBI showcase
    const emptyShowcase = engine.buildSebiSafePortfolioShowcase({
      mode: "WEIGHTS_AND_NOTES",
      holdings: [{ symbol: "NSE:RELIANCE", quantity: 0, basis: 0 }],
    });
    assert.equal(emptyShowcase.holdingCount, 0);
    assert.equal(emptyShowcase.top3ConcentrationPct, 0);
    assert.equal(emptyShowcase.holdings.length, 0);
    assert.equal(
      emptyShowcase.disclaimer,
      engine.SEBI_PORTFOLIO_SHOWCASE_DISCLAIMER,
    );
  } finally {
    h.sqlite.close();
  }
});

test("Phase 3 Security & Integration: /api/profile/[handle] & getPublicResearcherProfile strictly strip PII/monetary data across all modes, enforce 14d cooldown & 7d expiry", async () => {
  const h = createPhase3Harness();
  try {
    const { sqlite } = h;
    const nowIso = new Date().toISOString();
    const ownerId = "usr_owner_phase3";
    const viewerId = "usr_viewer_phase3";
    const blockedId = "usr_blocked_phase3";
    const secretEmail = "secret_owner_p3@private.invalid";
    const secretPwHash = "pbkdf2_sha256$600000$secretsalt$secrethashvalue";

    for (const [uid, em, name] of [
      [ownerId, secretEmail, "Vikram Desk"],
      [viewerId, "viewer_p3@private.invalid", "Ananya Macro"],
      [blockedId, "blocked_p3@private.invalid", "Blocked Account"],
    ]) {
      sqlite
        .prepare(
          "INSERT INTO auth_users (id, email, password_hash, display_name, avatar_id, created_at, updated_at) VALUES (?, ?, ?, ?, 'a01', ?, ?)",
        )
        .run(uid, em, secretPwHash, name, nowIso, nowIso);
      sqlite
        .prepare(
          "INSERT INTO accounts (subject, alias, consent_at, consent_version, adult_confirmed, last_active) VALUES (?, ?, ?, '2026-11-14-v4', 1, ?)",
        )
        .run(uid, name, nowIso, nowIso);
    }

    // Seed owner's private portfolio with explicit INR amounts (132000 & 68000) and quantities (100 & 40)
    const portfolioId = "port_owner_p3";
    sqlite
      .prepare(
        "INSERT INTO x1_records (id, subject, kind, name, payload, version, archived, last_write, created_at, updated_at) VALUES (?, ?, 'portfolio', 'Core INR', ?, 1, 0, 'w1', ?, ?)",
      )
      .run(
        portfolioId,
        ownerId,
        JSON.stringify({ currency: "INR" }),
        nowIso,
        nowIso,
      );
    sqlite
      .prepare(
        "INSERT INTO x1_ledger (id, subject, portfolio_id, request_key, payload, digest, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        "tx_1",
        ownerId,
        portfolioId,
        "req_tx_1_p3_test",
        JSON.stringify({
          kind: "BUY",
          symbol: "NSE:RELIANCE",
          quantity: 100,
          price: 1320,
          fees: 0,
          currency: "INR",
          date: "2026-04-10",
          ledgerSequence: 1,
        }),
        "dig_tx_1",
        nowIso,
      );
    sqlite
      .prepare(
        "INSERT INTO x1_ledger (id, subject, portfolio_id, request_key, payload, digest, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        "tx_2",
        ownerId,
        portfolioId,
        "req_tx_2_p3_test",
        JSON.stringify({
          kind: "BUY",
          symbol: "NSE:HDFCBANK",
          quantity: 40,
          price: 1700,
          fees: 0,
          currency: "INR",
          date: "2026-04-12",
          ledgerSequence: 2,
        }),
        "dig_tx_2",
        nowIso,
      );
    // Seed viewer's watchlist overlapping NSE:RELIANCE so Shared Radar pill = 1
    sqlite
      .prepare(
        "INSERT INTO x1_records (id, subject, kind, name, payload, version, archived, last_write, created_at, updated_at) VALUES ('wl_v1', ?, 'watchlist', 'Radar', ?, 1, 0, 'w2', ?, ?)",
      )
      .run(
        viewerId,
        JSON.stringify({ items: ["NSE:RELIANCE", "NSE:TCS"] }),
        nowIso,
        nowIso,
      );

    const profileSvc = await h.importMod("backend/services/profile/profile.ts");
    const publicProfileSvc = await h.importMod(
      "backend/services/profile/public-profile.ts",
    );
    const networkSvc = await h.importMod(
      "backend/services/community/research-network.ts",
    );
    const profileHandleRoute = await h.importMod(
      "app/api/profile/[handle]/route.ts",
    );

    const ownerUser = {
      userId: ownerId,
      displayName: "Vikram Desk",
      email: secretEmail,
      authProvider: "email",
    };

    // 1. Initial profile setup with handle, Monogram, Desk Status, On My Desk, PRIVATE showcase
    const p1 = await profileSvc.mutatePrivateProfile(ownerUser, {
      action: "update-profile",
      displayName: "Vikram Desk",
      handle: "vikram_p3",
      bio: "Systematic Nifty 50 EOD researcher.",
      avatarMode: "MONOGRAM",
      avatarMonogram: "VD",
      accentTint: "EMERALD",
      bannerPresetId: "b02",
      researchInterests: ["Indian Equities", "NSE Large Cap"],
      deskStatus: "Tracking Nifty Pullbacks",
      onMyDesk: [{ symbol: "NSE:RELIANCE", tag: "Studying" }],
      portfolioShowcaseMode: "PRIVATE",
      showSoulPrintDna: true,
      social: { discoverable: true, messages: "REQUESTS" },
    });
    assert.equal(p1.handle, "vikram_p3");
    assert.equal(p1.avatarMode, "MONOGRAM");
    assert.equal(p1.avatarMonogram, "VD");
    assert.equal(p1.foundingSoulNumber, 1);
    // Seed blockedId body and block entry so x2_blocks FK is satisfied
    sqlite
      .prepare(
        "INSERT INTO x1_bodies (subject, handle, display_name, bio, avatar, created_at, updated_at) VALUES (?, 'blocked_p3', 'Blocked Account', '', 'a01', ?, ?)",
      )
      .run(blockedId, nowIso, nowIso);
    sqlite
      .prepare(
        "INSERT INTO x2_blocks (subject, target, created_at) VALUES (?, ?, ?)",
      )
      .run(ownerId, blockedId, nowIso);

    // Handle availability check
    const takenCheck = await profileSvc.checkHandleAvailability(
      "vikram_p3",
      viewerId,
    );
    assert.equal(takenCheck.valid, true);
    assert.equal(takenCheck.available, false);
    const selfCheck = await profileSvc.checkHandleAvailability(
      "@VIKRAM_P3",
      ownerId,
    );
    assert.equal(selfCheck.valid, true);
    assert.equal(selfCheck.available, true);
    const badCheck = await profileSvc.checkHandleAvailability("a!", viewerId);
    assert.equal(badCheck.valid, false);

    const forbiddenKeys = new Set([
      "email",
      "password_hash",
      "passwordHash",
      "subject",
      "investedCost",
      "avgCost",
      "averageCost",
      "buyPrice",
      "quantity",
      "shares",
      "basis",
      "cash",
      "realized",
      "pnl",
      "returnPct",
      "winRate",
    ]);
    const forbiddenSubstrings = [
      secretEmail,
      secretPwHash,
      ownerId,
      "₹",
      "132000",
      "68000",
      "1320",
      "1700",
    ];

    // Mode A: PRIVATE portfolio showcase -> portfolioShowcase MUST be null
    const pubPrivate = await publicProfileSvc.getCanonicalPublicProfile(
      viewerId,
      "@vikram_p3",
    );
    const netPrivate = await networkSvc.getPublicResearcherProfile(
      viewerId,
      "vikram_p3",
    );
    assert.equal(pubPrivate.profile.portfolioShowcase, null);
    assert.equal(netPrivate.profile.portfolioShowcase, null);
    assert.equal(pubPrivate.profile.foundingSoulBadge, "Founding Soul #0001");
    assert.equal(pubPrivate.profile.deskStatus, "Tracking Nifty Pullbacks");
    assert.equal(pubPrivate.profile.onMyDesk.length, 1);
    assert.deepEqual(
      collectForbiddenMatches(pubPrivate, forbiddenKeys, forbiddenSubstrings),
      [],
    );

    // Mode B: ALLOCATION_ONLY -> sector/asset weights % + Shared Radar = 1, NO holdings array, ZERO monetary data
    await profileSvc.mutatePrivateProfile(ownerUser, {
      action: "update-profile",
      displayName: "Vikram Desk",
      portfolioShowcaseMode: "ALLOCATION_ONLY",
    });
    const pubAlloc = await publicProfileSvc.getCanonicalPublicProfile(
      viewerId,
      "vikram_p3",
    );
    assert.ok(pubAlloc.profile.portfolioShowcase);
    assert.equal(pubAlloc.profile.portfolioShowcase.mode, "ALLOCATION_ONLY");
    assert.equal(pubAlloc.profile.portfolioShowcase.holdingCount, 2);
    assert.equal(pubAlloc.profile.portfolioShowcase.top3ConcentrationPct, 100);
    assert.equal(pubAlloc.profile.portfolioShowcase.sharedRadarCount, 1);
    assert.equal(pubAlloc.profile.portfolioShowcase.holdings, undefined);
    assert.equal(pubAlloc.profile.portfolioShowcase.weightBasis, "COST_BASIS");
    assert.equal(
      pubAlloc.profile.portfolioShowcase.disclaimer,
      "Self-reported educational ledger · Cost-basis allocation weights only (not live market value) · Unverified, not investment advice or a model portfolio.",
    );
    assert.deepEqual(
      collectForbiddenMatches(pubAlloc, forbiddenKeys, forbiddenSubstrings),
      [],
    );

    // Mode C: WEIGHTS_AND_NOTES -> % weights ONLY (66.0% / 34.0%) + role + note, ZERO monetary/qty data
    await profileSvc.mutatePrivateProfile(ownerUser, {
      action: "update-profile",
      displayName: "Vikram Desk",
      portfolioShowcaseMode: "WEIGHTS_AND_NOTES",
      holdingNotes: {
        "NSE:RELIANCE": {
          role: "Core",
          note: "Long-term energy & telecom study",
        },
        "NSE:HDFCBANK": { role: "Satellite", note: "Credit cycle base study" },
      },
    });
    const pubWeights = await publicProfileSvc.getCanonicalPublicProfile(
      viewerId,
      "vikram_p3",
    );
    assert.equal(
      pubWeights.profile.portfolioShowcase.mode,
      "WEIGHTS_AND_NOTES",
    );
    assert.equal(pubWeights.profile.portfolioShowcase.holdings.length, 2);
    assert.equal(
      pubWeights.profile.portfolioShowcase.holdings[0].symbol,
      "NSE:RELIANCE",
    );
    assert.equal(
      pubWeights.profile.portfolioShowcase.holdings[0].weightPct,
      66,
    );
    assert.equal(
      pubWeights.profile.portfolioShowcase.holdings[0].role,
      "Core",
    );
    assert.equal(
      pubWeights.profile.portfolioShowcase.holdings[1].weightPct,
      34,
    );
    assert.deepEqual(
      collectForbiddenMatches(pubWeights, forbiddenKeys, forbiddenSubstrings),
      [],
    );

    // Verify GET /api/profile/[handle] route returns 200 with Cache-Control: private, no-store and zero forbidden keys
    h.setUser({
      userId: viewerId,
      displayName: "Ananya Macro",
      email: "viewer_p3@private.invalid",
      authProvider: "email",
    });
    const routeOk = await profileHandleRoute.GET(
      new Request("https://test.invalid/api/profile/@vikram_p3"),
      { params: Promise.resolve({ handle: "@vikram_p3" }) },
    );
    assert.equal(routeOk.status, 200);
    assert.equal(routeOk.headers.get("cache-control"), "private, no-store");
    const routeJson = await routeOk.json();
    assert.deepEqual(
      collectForbiddenMatches(routeJson, forbiddenKeys, forbiddenSubstrings),
      [],
    );

    // Blocked visitor MUST receive 404
    await assert.rejects(
      () => publicProfileSvc.getCanonicalPublicProfile(blockedId, "vikram_p3"),
      (err) => err?.status === 404,
    );

    // Mode D: Private Account -> non-owner receives 404 (zero leakage)
    await profileSvc.mutatePrivateProfile(ownerUser, {
      action: "update-profile",
      displayName: "Vikram Desk",
      social: { discoverable: false },
    });
    await assert.rejects(
      () => publicProfileSvc.getCanonicalPublicProfile(viewerId, "vikram_p3"),
      (err) => err?.status === 404,
    );

    // Server-side 14-day @handle cooldown: first rename sets handle_changed_at, second rename within 14d rejected (429)
    await profileSvc.mutatePrivateProfile(ownerUser, {
      action: "update-profile",
      displayName: "Vikram Desk",
      handle: "vikram_p3_v2",
    });
    await assert.rejects(
      () =>
        profileSvc.mutatePrivateProfile(ownerUser, {
          action: "update-profile",
          displayName: "Vikram Desk",
          handle: "vikram_p3_v3",
        }),
      (err) => err?.status === 429 && /14 days/i.test(err?.message ?? ""),
    );

    // 7-day auto-expiry: backdate desk_status_updated_at & on_my_desk_updated_at to 9 days ago -> cleared server-side
    const nineDaysAgo = new Date(Date.now() - 9 * 86_400_000).toISOString();
    sqlite
      .prepare(
        "UPDATE phase3_profile_identity SET desk_status_updated_at = ?, on_my_desk_updated_at = ? WHERE subject = ?",
      )
      .run(nineDaysAgo, nineDaysAgo, ownerId);
    const expiredView = await publicProfileSvc.getCanonicalPublicProfile(
      ownerId,
      "vikram_p3_v2",
    );
    assert.equal(expiredView.profile.deskStatus, null);
    assert.equal(expiredView.profile.onMyDesk.length, 0);

    // Guest hitting private account via /api/profile/[handle] -> 404 + private, no-store
    h.setUser(null);
    const routePriv = await profileHandleRoute.GET(
      new Request("https://test.invalid/api/profile/vikram_p3_v2"),
      { params: Promise.resolve({ handle: "vikram_p3_v2" }) },
    );
    assert.equal(routePriv.headers.get("cache-control"), "private, no-store");
    assert.equal(routePriv.status, 404);

    // Audit Fix #1 Regression: MONOGRAM + accentTint propagate across Community feed, comments, search, followers & DM inbox/thread (zero PII/subject)
    await profileSvc.mutatePrivateProfile(ownerUser, {
      action: "update-profile",
      displayName: "Vikram Desk",
      avatarMode: "MONOGRAM",
      avatarMonogram: "GVV",
      accentTint: "AMBER",
      social: { discoverable: true, messages: "REQUESTS" },
    });
    sqlite
      .prepare(
        "INSERT INTO x1_bodies (subject, handle, display_name, bio, avatar, created_at, updated_at) VALUES (?, 'ananya_p3', 'Ananya Macro', 'Macro study', 'a02', ?, ?)",
      )
      .run(viewerId, nowIso, nowIso);
    sqlite
      .prepare(
        "INSERT INTO x2_social_preferences (subject, discoverable, messages, receipts, notifications, updated_at) VALUES (?, 1, 'REQUESTS', 0, 1, ?)",
      )
      .run(viewerId, nowIso);
    sqlite
      .prepare(
        "INSERT INTO x51_follows (follower_subject, target_subject, state, created_at, updated_at) VALUES (?, ?, 'ACTIVE', ?, ?)",
      )
      .run(ownerId, viewerId, nowIso, nowIso);
    const postId = "soul_post_p3_mono_01";
    sqlite
      .prepare(
        `INSERT INTO x51_web_souls (
           id, author_subject, author_handle, scan_id, soul_version, mode, title, summary,
           formula, blueprint_json, timeframe, universe_label, matched_symbols_json, evidence_status,
           source_attribution, risk_note, audience, group_id, idempotency_key, pinned, source_digest, created_at
         ) VALUES (?, ?, 'vikram_p3_v2', 'scan_p3_01', 1, 'CLASSIC', 'Nifty Pullback', 'Study note',
           'close > sma(close, 20)', '{}', '1d', 'Nifty 50', '["NSE:RELIANCE"]', 'Verified EOD',
           'NSE EOD', 'Educational only', 'PUBLIC', NULL, 'idemp_p3_01', 0, 'dig_soul_1', ?)`,
      )
      .run(postId, ownerId, nowIso);
    sqlite
      .prepare(
        "INSERT INTO x51_web_soul_comments (id, post_id, author_subject, author_handle, request_key, content, created_at) VALUES ('cmt_p3_01', ?, ?, 'vikram_p3_v2', 'req_cmt_p3_01', 'Monogram reply test', ?)",
      )
      .run(postId, ownerId, nowIso);
    const convId = "conv_p3_mono_01";
    sqlite
      .prepare(
        "INSERT INTO x2_conversations (id, first_subject, second_subject, requested_by, state, created_at, updated_at) VALUES (?, ?, ?, ?, 'ACCEPTED', ?, ?)",
      )
      .run(convId, ownerId, viewerId, ownerId, nowIso, nowIso);

    const feedRes = await networkSvc.listWebSouls(viewerId, { limit: 20 });
    const feedPost = (feedRes.posts ?? feedRes.items ?? []).find(
      (x) => x.id === postId,
    );
    assert.ok(feedPost, "Published Soul must appear in feed");
    assert.equal(feedPost.authorAvatarMode, "MONOGRAM");
    assert.equal(feedPost.authorAvatarMonogram, "GVV");
    assert.equal(feedPost.authorAccentTint, "AMBER");

    const commentsRes = await networkSvc.getPostComments(viewerId, postId);
    assert.equal(commentsRes.comments.length, 1);
    assert.equal(commentsRes.comments[0].authorAvatarMode, "MONOGRAM");
    assert.equal(commentsRes.comments[0].authorAvatarMonogram, "GVV");
    assert.equal(commentsRes.comments[0].authorAccentTint, "AMBER");
    assert.equal("authorSubject" in commentsRes.comments[0], false);

    const searchRes = await networkSvc.searchPublicResearchers(
      viewerId,
      "vikram_p3",
    );
    const searched = searchRes.researchers.find(
      (r) => r.handle === "vikram_p3_v2",
    );
    assert.ok(searched);
    assert.equal(searched.avatarMode, "MONOGRAM");
    assert.equal(searched.avatarMonogram, "GVV");
    assert.equal(searched.accentTint, "AMBER");

    const connRes = await networkSvc.listProfileConnections(
      viewerId,
      "ananya_p3",
      "followers",
    );
    const followerRow = connRes.profiles.find(
      (p) => p.handle === "vikram_p3_v2",
    );
    assert.ok(followerRow);
    assert.equal(followerRow.avatarMode, "MONOGRAM");
    assert.equal(followerRow.avatarMonogram, "GVV");
    assert.equal(followerRow.accentTint, "AMBER");

    const socialSvc = await h.importMod("backend/services/community/social.ts");
    const inboxRes = await socialSvc.getSocial(
      viewerId,
      new URLSearchParams({ view: "inbox" }),
    );
    const inboxRow = inboxRes.inbox.find((c) => c.id === convId);
    assert.ok(inboxRow);
    assert.equal(inboxRow.avatarMode, "MONOGRAM");
    assert.equal(inboxRow.avatarMonogram, "GVV");
    assert.equal(inboxRow.accentTint, "AMBER");
    assert.equal("_peerSubject" in inboxRow, false);

    const threadRes = await socialSvc.getSocial(
      viewerId,
      new URLSearchParams({ view: "thread", threadId: convId }),
    );
    assert.equal(threadRes.peer.avatarMode, "MONOGRAM");
    assert.equal(threadRes.peer.avatarMonogram, "GVV");
    assert.equal(threadRes.peer.accentTint, "AMBER");

    // Audit Fix #2 Regression: MCX commodities classify as Commodities (not Multi-Asset)
    const engine = await h.importMod(
      "backend/services/profile/identity-engine.ts",
    );
    const mcxShowcase = engine.buildSebiSafePortfolioShowcase({
      mode: "WEIGHTS_AND_NOTES",
      holdings: [
        { symbol: "MCX:GOLD", quantity: 10, basis: 50000 },
        { symbol: "MCX:SILVER", quantity: 5, basis: 25000 },
        { symbol: "NSE:RELIANCE", quantity: 20, basis: 25000 },
      ],
    });
    assert.ok(mcxShowcase);
    const commSplit = mcxShowcase.assetAllocation.find(
      (s) => s.label === "Commodities",
    );
    assert.equal(commSplit?.weightPct, 75);
    assert.equal(
      mcxShowcase.assetAllocation.some((s) => s.label === "Multi-Asset"),
      false,
    );

    // Audit Fix #4 Regression: atomic Founding Soul cap prevents inserting beyond #1000
    const insertMany = sqlite.prepare(
      "INSERT OR IGNORE INTO phase3_founding_souls (subject, assigned_at) VALUES (?, ?)",
    );
    for (let idx = 2; idx <= 1000; idx++) {
      insertMany.run(`cap_seed_${idx}`, nowIso);
    }
    const overCapNum = await profileSvc.ensureFoundingSoulNumber(
      "usr_over_cap_1001",
    );
    assert.equal(overCapNum, null);
    const totalFounding = sqlite
      .prepare("SELECT count(*) AS n FROM phase3_founding_souls")
      .get();
    assert.equal(totalFounding.n, 1000);
  } finally {
    h.sqlite.close();
  }
});

test("Phase 3 UI & Route Contracts: zero settings skeleton flash, zero debug subtitle, canonical monogram AvatarBadge, /u/[handle] OG metadata, offline Canvas exporter", () => {
  const settingsView = readFileSync(
    resolve(appRoot, "frontend/features/account/settings-view.tsx"),
    "utf8",
  );
  const editProfile = readFileSync(
    resolve(
      appRoot,
      "frontend/features/account/settings/settings-profile-section.tsx",
    ),
    "utf8",
  );
  const avatarBadge = readFileSync(
    resolve(appRoot, "frontend/features/account/avatar-badge.tsx"),
    "utf8",
  );
  const guestRoute = readFileSync(
    resolve(appRoot, "app/u/[handle]/page.tsx"),
    "utf8",
  );
  const shareExporter = readFileSync(
    resolve(appRoot, "frontend/features/community/share-card-exporter.ts"),
    "utf8",
  );

  assert.doesNotMatch(settingsView, /Loading your account settings/);
  assert.doesNotMatch(editProfile, /currentPreset\.name/);
  assert.match(editProfile, /Shuffle Look/);
  assert.match(editProfile, /Unsaved changes/);
  assert.match(avatarBadge, /data-avatar-mode/);
  assert.match(avatarBadge, /MONOGRAM/);
  assert.match(guestRoute, /export async function generateMetadata/);
  assert.match(guestRoute, /openGraph:/);
  assert.match(guestRoute, /twitter:/);
  assert.match(shareExporter, /toBlob\(/);
  assert.match(shareExporter, /image\/png/);
  assert.doesNotMatch(shareExporter, /fetch\(/);

  // Audit Fix #3 & #1 UI contracts: ?auth=register parsed in workspace.tsx & monogram props passed across Community/DM views
  const workspaceSrc = readFileSync(
    resolve(appRoot, "frontend/components/workspace/workspace.tsx"),
    "utf8",
  );
  assert.match(workspaceSrc, /params\.get\("auth"\)/);
  assert.match(workspaceSrc, /authModal && !isSignedIn/);
  for (const rel of [
    "frontend/features/community/research-network-shell.tsx",
    "frontend/features/community/public-profile-sheet.tsx",
    "frontend/features/community/dashboard.tsx",
    "frontend/features/community/social-workspace.tsx",
    "frontend/features/community/messenger/chat-header.tsx",
    "frontend/features/community/messenger/chat-inbox.tsx",
  ]) {
    const src = readFileSync(resolve(appRoot, rel), "utf8");
    assert.match(src, /avatarMode=/, `${rel} must pass avatarMode to AvatarBadge`);
    assert.match(
      src,
      /avatarMonogram=/,
      `${rel} must pass avatarMonogram to AvatarBadge`,
    );
    assert.match(src, /accentTint=/, `${rel} must pass accentTint to AvatarBadge`);
  }
});
