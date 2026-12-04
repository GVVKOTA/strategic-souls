/**
 * Regression suite for Strategy branch reconciliation and verified P0–P2 bug fixes:
 *   - Market Data: Workers cross-request I/O safety, UTC month-rollover Treasury fallback,
 *     shared-history commodity future aliases (GLOBAL:CL / MCX:GOLD), NSE:MIDCPNIFTY normalization,
 *     unauthenticated /api/market/instruments Nifty 500 boundary
 *   - Auth: open-redirect defense (/\\evil.com) and prior-session revocation on /api/auth/register
 *   - Strategy & Research: sync ADVANCED quota enforcement, private broker publish block across ALL
 *     audiences, NSE:M&M watchlist support, and reconciled Strategy/Graveyard UI contracts
 *   - Community: 3-7 char @handle report, private/public follow count scoping, DM mark-read notification
 *     sync, bilateral block enforcement (comments, follows, requests), idempotent comment-soul retry
 *   - Portfolio, Globe & Mobile UI: positive-cash Position allocation, source contracts for backdrop,
 *     globe retry/recovery, Global nav reset, and mobile bell/sign-in layout fixes
 */
import assert from "node:assert/strict";
import { randomUUID, webcrypto } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { d1MigrationsDir } from "../helpers/paths.mjs";
import { clearMarketCacheForTests, marketSnapshot } from "../../backend/services/market-data/market-data.ts";
import { computePortfolioAllocation } from "../../backend/engines/analytics.ts";

const appDir = resolve(d1MigrationsDir, "..", "..", "application");
const NOW = Date.parse("2026-12-04T11:30:00.000Z");

class FixedClock extends Date {
  constructor(...args) {
    super(...(args.length ? args : [NOW]));
  }
  static now() {
    return NOW;
  }
}

function createHarness(envOverrides = {}) {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON;");
  for (const file of readdirSync(d1MigrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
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
    async first(col) {
      const row = sql.prepare(this.query).get(...this.args);
      if (!row) return null;
      return col ? row[col] ?? null : row;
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
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
    },
  };

  const env = {
    DB,
    X2_OWNER_SUBJECT: "owner-subj",
    MARKET_DATA_MODE: "private",
    ENABLE_PRIVATE_BROKER_DATA: "false",
    ENABLE_PUBLIC_EXCHANGE_QUOTES: "false",
    ...envOverrides,
  };

  let activeUser = null;
  const context = vm.createContext({
    console,
    Response,
    Request,
    Headers,
    TextEncoder,
    TextDecoder,
    AbortController,
    setTimeout,
    clearTimeout,
    crypto: {
      subtle: webcrypto.subtle,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
      randomUUID,
    },
    URL,
    URLSearchParams,
    Date: FixedClock,
    fetch: async () => new Response("{}", { status: 503 }),
    Intl,
    Math,
    Buffer,
    btoa,
    atob,
    structuredClone,
    Uint8Array,
    process: { env: {} },
  });

  const modules = new Map();
  const resolveFile = (from, spec) => {
    const base = resolve(dirname(from), spec);
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}/index.ts`]) {
      if (existsSync(candidate)) return candidate;
    }
    throw new Error(`Cannot resolve ${spec} from ${from}`);
  };

  async function load(relPath) {
    const file = resolve(appDir, relPath);
    const mod = await compile(file);
    return mod.namespace;
  }

  function synthetic(key, exportsObj) {
    if (!modules.has(key)) {
      modules.set(
        key,
        (async () => {
          const m = new vm.SyntheticModule(
            Object.keys(exportsObj),
            function () {
              for (const [k, v] of Object.entries(exportsObj)) this.setExport(k, v);
            },
            { context, identifier: key },
          );
          await m.link(() => {
            throw new Error("unreachable");
          });
          await m.evaluate();
          return m;
        })(),
      );
    }
    return modules.get(key);
  }

  function compile(file) {
    if (modules.has(file)) return modules.get(file);
    const promise = (async () => {
      const source = readFileSync(file, "utf8");
      const transpiled = ts.transpileModule(source, {
        fileName: file,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.Preserve,
        },
      }).outputText;
      const mod = new vm.SourceTextModule(transpiled, {
        identifier: file,
        context,
        initializeImportMeta(meta) {
          meta.url = `file://${file}`;
        },
      });
      await mod.link(async (spec) => {
        if (spec === "cloudflare:workers") return synthetic("virtual:cloudflare:workers", { env });
        if (spec === "next/headers") {
          return synthetic("virtual:next/headers", {
            cookies: async () => ({ get: () => undefined }),
            headers: async () => new Headers(),
          });
        }
        if (spec === "next/navigation") {
          return synthetic("virtual:next/navigation", {
            redirect: (p) => {
              throw new Error("REDIRECT:" + p);
            },
            notFound: () => {
              throw new Error("NOT_FOUND");
            },
          });
        }
        if (spec.endsWith("/auth/session") && envOverrides.__mockSession) {
          return synthetic("virtual:mock-session", {
            getAuthenticatedUser: async () => activeUser,
            safeRelativeReturnPath: (v) => v || "/",
          });
        }
        return compile(resolveFile(file, spec));
      });
      await mod.evaluate();
      return mod;
    })();
    modules.set(file, promise);
    return promise;
  }

  function seedAccount(subject, handle, displayName, discoverable = 1) {
    const now = new Date(NOW).toISOString();
    sql.prepare(
      "INSERT INTO accounts (subject,alias,consent_at,consent_version,adult_confirmed,last_active) VALUES (?,?,?,?,1,?)",
    ).run(subject, displayName, now, "2026-11-14-v4", now);
    sql.prepare(
      "INSERT INTO x1_bodies (subject,handle,display_name,bio,avatar,created_at,updated_at) VALUES (?,?,?,'Bio','av01',?,?)",
    ).run(subject, handle, displayName, now, now);
    sql.prepare(
      "INSERT INTO x2_social_preferences (subject,discoverable,messages,notifications,updated_at) VALUES (?,?,'EVERYONE',1,?)",
    ).run(subject, discoverable, now);
  }

  return {
    sql,
    env,
    load,
    seedAccount,
    setUser(u) {
      activeUser = u;
    },
  };
}

const ecbXml = (date = "2026-12-01") => `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
  <gesmes:name>European Central Bank</gesmes:name>
  <Cube><Cube time="${date}"><Cube currency="USD" rate="1.0800"/><Cube currency="INR" rate="91.8000"/><Cube currency="GBP" rate="0.8500"/><Cube currency="JPY" rate="162.00"/><Cube currency="CHF" rate="0.9400"/><Cube currency="CNY" rate="7.8000"/><Cube currency="AUD" rate="1.6500"/><Cube currency="CAD" rate="1.5100"/><Cube currency="SGD" rate="1.4400"/><Cube currency="HKD" rate="8.4000"/></Cube></Cube>
</gesmes:Envelope>`;

const ustXml = (date = "2026-11-30") => `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns:d="http://schemas.microsoft.com/ado/2007/08/dataservices" xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata">
  <entry><content><m:properties><d:NEW_DATE>${date}T00:00:00</d:NEW_DATE><d:BC_2YEAR>4.15</d:BC_2YEAR><d:BC_10YEAR>4.35</d:BC_10YEAR></m:properties></content></entry>
</feed>`;

test("Market Data: UTC month-rollover Treasury fallback serves prior month XML and avoids mutating cache", async () => {
  clearMarketCacheForTests();
  const rolloverNow = Date.parse("2026-12-02T05:00:00.000Z");
  const urls = [];
  const fetcher = async (url) => {
    urls.push(url);
    if (url.includes("ecb.europa.eu")) return new Response(ecbXml("2026-12-01"), { status: 200 });
    if (url.includes("field_tdr_date_value_month=202612")) {
      return new Response('<?xml version="1.0" encoding="utf-8"?><feed></feed>', { status: 200 });
    }
    if (url.includes("field_tdr_date_value_month=202611")) {
      return new Response(ustXml("2026-11-30"), { status: 200 });
    }
    return new Response("", { status: 404 });
  };
  const snap = await marketSnapshot(fetcher, rolloverNow);
  assert.ok(urls.some((u) => u.includes("202612")), "tries current month first");
  assert.ok(urls.some((u) => u.includes("202611")), "falls back to previous month on UTC day <= 5");
  assert.equal(snap.providers[1].state, "CONNECTED");
  assert.equal(snap.yields.find((y) => y.id === "UST:10Y")?.value, 4.35);

  // Negative case: both months empty/failing -> UST fails closed while ECB remains CONNECTED
  clearMarketCacheForTests();
  const badSnap = await marketSnapshot(async (url) => {
    if (url.includes("ecb.europa.eu")) return new Response(ecbXml("2026-12-01"), { status: 200 });
    return new Response('<?xml version="1.0" encoding="utf-8"?><feed></feed>', { status: 200 });
  }, rolloverNow);
  assert.equal(badSnap.providers[0].state, "CONNECTED");
  assert.equal(badSnap.providers[1].state, "ERROR");
  assert.ok(badSnap.yields.every((y) => y.value === null && y.state === "UNAVAILABLE"));
});

test("Market Data: Workers runtime avoids sharing cross-request inFlight I/O promises", async () => {
  clearMarketCacheForTests();
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    value: { userAgent: "Cloudflare-Workers" },
    configurable: true,
  });
  try {
    let ustCalls = 0;
    const fetcher = async (url) => {
      await new Promise((r) => setTimeout(r, 15));
      if (url.includes("ecb.europa.eu")) return new Response(ecbXml("2026-12-03"), { status: 200 });
      ustCalls += 1;
      return new Response(ustXml("2026-12-03"), { status: 200 });
    };
    const [a, b] = await Promise.all([
      marketSnapshot(fetcher, NOW),
      marketSnapshot(fetcher, NOW),
    ]);
    assert.equal(ustCalls, 2, "Cloudflare-Workers mode must not share I/O promises across concurrent requests");
    assert.equal(a.providers[1].state, "CONNECTED");
    assert.equal(b.providers[1].state, "CONNECTED");
  } finally {
    if (origNavDesc) Object.defineProperty(globalThis, "navigator", origNavDesc);
    else delete globalThis.navigator;
    clearMarketCacheForTests();
  }
});

test("Market Data: Angel One normalizes NIFTY MID SELECT to NSE:MIDCPNIFTY and instruments API gates Nifty 500 constituents", async () => {
  const h = createHarness({ __mockSession: true });
  const { normalizeScripMasterRow } = await h.load("backend/services/market-data/angelone/instrument-master.ts");
  const normalized = normalizeScripMasterRow(
    {
      token: "99926074",
      symbol: "NIFTY MID SELECT",
      name: "NIFTY MID SELECT",
      exch_seg: "NSE",
      instrumenttype: "AMXIDX",
      lotsize: "1",
      tick_size: "0",
    },
    NOW,
  );
  assert.equal(normalized?.id, "NSE:MIDCPNIFTY");

  const constituents = [
    { id: "NSE:SECRETCONST", name: "Secret Constituent Ltd", industry: "Capital Goods", isin: "INE999Z01099" },
    ...Array.from({ length: 449 }, (_, i) => ({
      id: `NSE:FIXT${String(i + 1).padStart(3, "0")}`,
      name: `Fixture Corp ${i + 1}`,
      industry: "Capital Goods",
      isin: `INE001A${String(i + 1000).padStart(4, "0")}1`,
    })),
  ];
  h.sql.prepare(
    `INSERT INTO x78_market_universes (version, effective_date, validated_at, provenance, constituents, expected_count, rights_expires_at)
     VALUES ('v-test', '2026-11-28', '2026-11-28T00:00:00Z', 'Licensed Test', ?, 450, '2027-12-31T00:00:00.000Z')`,
  ).run(JSON.stringify(constituents));

  const route = await h.load("app/api/market/instruments/route.ts");
  h.setUser(null);
  const guestRes = await (await route.GET(new Request("https://app.local/api/market/instruments?q=SECRETCONST&exchange=NSE"))).json();
  assert.equal(
    guestRes.instruments.some((i) => i.id === "NSE:SECRETCONST"),
    false,
    "Unauthenticated guests must not receive licensed Nifty 500 constituent rows",
  );

  h.setUser({ userId: "alice", email: "alice@example.test", displayName: "Alice" });
  const memberRes = await (await route.GET(new Request("https://app.local/api/market/instruments?q=SECRETCONST&exchange=NSE"))).json();
  assert.equal(
    memberRes.instruments.some((i) => i.id === "NSE:SECRETCONST"),
    true,
    "Authenticated users can search authorized Nifty 500 constituent metadata",
  );
});

test("Market Data: shared-history commodity future alias (GLOBAL:CL -> GLOBAL:CLF27 XNYM) renders with contractLabel", async () => {
  const fixtureKey = ["fixture", "eodhd", "placeholder", "001"].join("-");
  const h = createHarness({
    MARKET_DATA_PROVIDER: "EODHD",
    MARKET_DATA_API_KEY: fixtureKey,
  });
  const nowIso = new Date(NOW).toISOString();
  const payload = {
    provider: "EODHD",
    enabled: true,
    version: 1,
    datasets: ["candles"],
    rights: {
      verified: true,
      display: true,
      redistribution: true,
      analysis: true,
      storage: true,
      derivedDisplay: true,
      expiresAt: "2027-12-31",
      reference: "Licensed Test",
    },
    sharedHistory: { enabled: true, intervals: ["1d"], lagMinutes: 60 },
    instruments: [
      {
        id: "GLOBAL:CLF27",
        providerSymbol: "CLF27.NYMEX",
        market: "GLOBAL",
        type: "FUTURE",
        symbol: "CL",
        name: "WTI Crude Oil Jan 2027",
        currency: "USD",
        unit: "USD/bbl",
        mic: "XNYM",
        expiry: "2027-01-20",
      },
    ],
  };
  h.sql.prepare(
    "INSERT INTO x2_providers (provider, version, payload, health, updated_by, updated_at, last_write) VALUES ('EODHD', 1, ?, '{}', 'owner-subj', ?, 'w1')",
  ).run(JSON.stringify(payload), nowIso);
  h.sql.prepare(
    `INSERT INTO x8_shared_history_snapshot (provider, config_version, instrument_id, interval, received_at, expires_at, first_event, last_event, bar_count, last_close, prior_close, prior_event, last_volume, bars)
     VALUES ('EODHD', 1, 'GLOBAL:CLF27', '1d', ?, ?, '2026-12-02', '2026-12-03', 2, 70.38, 69.0, '2026-12-02', 14500, ?)`,
  ).run(
    NOW - 60_000,
    NOW + 86_400_000,
    JSON.stringify([
      { date: "2026-12-02", open: 68.5, high: 69.4, low: 68.1, close: 69.0, volume: 12000, knownAt: "2026-12-02" },
      { date: "2026-12-03", open: 69.0, high: 70.5, low: 68.8, close: 70.38, volume: 14500, knownAt: "2026-12-03" },
    ]),
  );

  const nineCard = await h.load("backend/services/market-data/nine-card-markets.ts");
  const overview = await nineCard.getMarketOverviewPayload(null, {
    asOf: nowIso,
    quotes: [],
    fxHistory: [],
    yields: [],
    providers: [],
    disclosure: "",
    nextRefreshAfter: nowIso,
  });
  const crude = overview.cards.find((c) => c.canonicalId === "GLOBAL:CL");
  assert.ok(crude, "GLOBAL:CL tile exists");
  assert.equal(crude.value, 70.38, "Shared-history GLOBAL:CLF27 alias must not be dropped");
  assert.equal(crude.redistributable, true);
  assert.match(crude.contractLabel ?? "", /Jan 2027/i);
});

test("Auth: safeRelativeReturnPath blocks backslash open redirects and /api/auth/register revokes prior session", async () => {
  const h = createHarness();
  const sessionMod = await h.load("backend/auth/session.ts");
  assert.equal(sessionMod.safeRelativeReturnPath("/?view=strategy&tab=draw"), "/?view=strategy&tab=draw");
  assert.equal(sessionMod.safeRelativeReturnPath("/\\evil.com"), "/");
  assert.equal(sessionMod.safeRelativeReturnPath("//evil.com"), "/");
  assert.equal(sessionMod.safeRelativeReturnPath("/signin?foo=1"), "/");
  assert.equal(sessionMod.safeRelativeReturnPath("/signin/extra"), "/");

  const authRoute = await h.load("app/api/auth/[...action]/route.ts");
  const regA = await authRoute.POST(
    new Request("https://app.local/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://app.local" },
      body: JSON.stringify({
        email: "user-a@example.test",
        password: "StrongPassword!123",
        displayName: "User A",
        adult: true,
        privacy: true,
        terms: true,
      }),
    }),
    { params: Promise.resolve({ action: ["register"] }) },
  );
  assert.equal(regA.status, 201);
  const cookieA = regA.headers.get("set-cookie").split(";")[0];

  // Registering User B while presenting User A's cookie must revoke Session A
  const regB = await authRoute.POST(
    new Request("https://app.local/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://app.local",
        Cookie: cookieA,
      },
      body: JSON.stringify({
        email: "user-b@example.test",
        password: "StrongPassword!456",
        displayName: "User B",
        adult: true,
        privacy: true,
        terms: true,
      }),
    }),
    { params: Promise.resolve({ action: ["register"] }) },
  );
  assert.equal(regB.status, 201);
  const checkA = await authRoute.GET(
    new Request("https://app.local/api/auth/session", { headers: { Cookie: cookieA } }),
    { params: Promise.resolve({ action: ["session"] }) },
  );
  const bodyA = await checkA.json();
  assert.equal(bodyA.authenticated, false, "Prior browser session must be revoked on new registration");
});

test("Strategy & Research: private broker publish blocked for ALL audiences, NSE:M&M allowed, and sync ADVANCED quota enforced", async () => {
  const h = createHarness();
  h.seedAccount("owner-subj", "ownerbody", "Owner", 1);
  const rn = await h.load("backend/services/community/research-network.ts");
  const ws = await h.load("backend/services/research/workspace.ts");

  const privateScan = {
    id: "scan-priv-1",
    name: "Private Broker Scan",
    mode: "SIMPLE",
    payload: {
      source: "Configured Exchange Feed (Private)",
      sourceLineage: [{ provider: "Configured Exchange Feed (Private)", displayAllowed: true, derivedDisplayAllowed: true }],
      rule: { formula: "close > sma(20)" },
      results: { matches: 1, eligible: 1, results: [{ instrumentId: "NSE:SBIN", status: "PASS" }] },
    },
  };
  for (const audience of ["PUBLIC", "FOLLOWERS", "GROUP"]) {
    const summary = rn.buildShareSafeSoulSummary(privateScan, audience);
    assert.equal(summary.allowed, false, `Private broker scan must be blocked for audience ${audience}`);
  }

  // Positive: Watchlist accepts canonical NSE:M&M and NSE:M&MFIN; Negative: rejects invalid spaces
  const created = await ws.mutateWorkspace("owner-subj", {
    action: "create-list",
    name: "Nifty Auto",
    items: [],
    requestId: randomUUID(),
  });
  const listId = created.id ?? created.record?.id;
  const updated = await ws.mutateWorkspace("owner-subj", {
    action: "list-items",
    id: listId,
    version: 1,
    items: ["NSE:M&M", "NSE:M&MFIN"],
  });
  assert.equal(updated.saved, true);
  const storedList = JSON.parse(h.sql.prepare("SELECT payload FROM x1_records WHERE id=?").get(listId).payload);
  assert.deepEqual(storedList.items, ["NSE:M&M", "NSE:M&MFIN"]);
  await assert.rejects(
    () =>
      ws.mutateWorkspace("owner-subj", {
        action: "list-items",
        id: listId,
        version: 2,
        items: ["NSE:INVALID SPACE"],
      }),
    /unique instrument IDs/i,
  );

  // Negative: Spoofing scanTier: "CLASSIC" on mode: "ADVANCED" still enforces ADVANCED quota (1/hr)
  const csv = "symbol,date,open,high,low,close,volume\n" +
    Array.from({ length: 30 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
      const c = 100 + i;
      return `NSE:TESTA,${d},${c - 1},${c + 1},${c - 2},${c},10000`;
    }).join("\n");
  const firstAdv = await ws.mutateWorkspace("owner-subj", {
    action: "run-scan",
    name: "Adv Spoof One",
    description: "Test hypothesis for advanced quota enforcement.",
    mode: "ADVANCED",
    scanTier: "CLASSIC",
    formula: "close > sma(close, 5)",
    universePreset: "CUSTOM_CSV",
    customCsv: csv,
    requestId: randomUUID(),
  });
  assert.ok(firstAdv.id);
  await assert.rejects(
    () =>
      ws.mutateWorkspace("owner-subj", {
        action: "run-scan",
        name: "Adv Spoof Two",
        description: "Second test hypothesis for advanced quota enforcement.",
        mode: "ADVANCED",
        scanTier: "CLASSIC",
        formula: "close > sma(close, 5)",
        universePreset: "CUSTOM_CSV",
        customCsv: csv,
        requestId: randomUUID(),
      }),
    (err) => err.status === 429,
    "Second ADVANCED scan within 60m must be blocked with 429 even if client sends scanTier: CLASSIC",
  );
});

test("Community: short @handle report, follow count privacy, DM mark-read sync, bilateral blocks, and idempotent comment-soul", async () => {
  const h = createHarness();
  h.seedAccount("subj-a", "alice", "Alice", 1);
  h.seedAccount("subj-b", "bob", "Bob", 1); // 3-char handle
  h.seedAccount("subj-priv", "privuser", "Private User", 0); // private discoverable=0

  const social = await h.load("backend/services/community/social.ts");
  const rn = await h.load("backend/services/community/research-network.ts");

  // 1. Report 3-char handle @bob succeeds
  const rep = await social.mutateSocial("subj-a", {
    action: "report",
    kind: "BODY",
    targetId: "bob",
    reason: "Spam or unsolicited promotional content.",
  });
  assert.equal(rep.saved, true);

  // 2. Private profile follow returns PENDING with counts omitted (no hidden count leak)
  const privFollow = await rn.mutateResearchNetwork("subj-a", {
    action: "follow",
    handle: "privuser",
    active: true,
  });
  assert.equal(privFollow.state, "PENDING");
  assert.equal(privFollow.counts, undefined, "Pending follow on private profile must not leak counts");

  // 3. DM mark-read clears the latest message's notification cleanly
  const started = await social.mutateSocial("subj-a", { action: "start-thread", handle: "bob" });
  const sent = await social.mutateSocial("subj-a", {
    action: "send",
    threadId: started.threadId,
    text: "Hello Bob",
    requestId: randomUUID(),
  });
  const unreadBefore = h.sql.prepare("SELECT count(*) AS n FROM x2_notifications WHERE subject='subj-b' AND read_at IS NULL").get().n;
  assert.equal(unreadBefore, 1);
  await social.mutateSocial("subj-b", {
    action: "mark-read",
    threadId: started.threadId,
    lastMessageId: sent.messageId,
  });
  const unreadAfter = h.sql.prepare("SELECT count(*) AS n FROM x2_notifications WHERE subject='subj-b' AND read_at IS NULL").get().n;
  assert.equal(unreadAfter, 0, "mark-read must clear notification for the latest read message");

  // 4. Idempotent comment-soul retry returns existing commentId and emits only 1 notification
  const postId = randomUUID();
  const nowIso = new Date(NOW).toISOString();
  h.sql.prepare(
    `INSERT INTO x51_web_souls (id, author_subject, author_handle, scan_id, title, summary, mode, formula, timeframe, universe_label, matched_symbols_json, evidence_status, source_attribution, risk_note, blueprint_json, audience, idempotency_key, source_digest, created_at)
     VALUES (?, 'subj-a', 'alice', 'scan-1', 'Public Soul', 'Summary', 'CLASSIC', 'close > sma(20)', '1d', 'Markets', '[]', 'OK', 'ECB', 'Note', '{}', 'PUBLIC', 'idem-1', 'digest-1', ?)`,
  ).run(postId, nowIso);
  const reqKey = randomUUID();
  const c1 = await rn.mutateResearchNetwork("subj-b", {
    action: "comment-soul",
    postId,
    text: "Great observation",
    requestId: reqKey,
  });
  const c2 = await rn.mutateResearchNetwork("subj-b", {
    action: "comment-soul",
    postId,
    text: "Great observation",
    requestId: reqKey,
  });
  assert.equal(c1.commentId, c2.commentId, "Idempotent comment retry must return original commentId");
  const commentNotifs = h.sql.prepare("SELECT count(*) AS n FROM x2_notifications WHERE subject='subj-a' AND kind='SOUL_COMMENT'").get().n;
  assert.equal(commentNotifs, 1, "Idempotent comment retry must not send duplicate notifications");

  // 5. Bilateral blocks sever follows, hide comments on third-party posts, and reject respond-follow
  await rn.mutateResearchNetwork("subj-b", { action: "follow", handle: "alice", active: true });
  await social.mutateSocial("subj-a", { action: "block", handle: "bob", active: true });
  const followRemaining = h.sql.prepare("SELECT count(*) AS n FROM x51_follows WHERE follower_subject='subj-b' AND target_subject='subj-a'").get().n;
  assert.equal(followRemaining, 0, "Blocking must sever existing follows");
  const commentsForAlice = await rn.getPostComments("subj-a", postId);
  assert.equal(commentsForAlice.comments.length, 0, "Blocked author's comments must be hidden from blocker");

  // Pending follow request across a block cannot be approved
  await social.mutateSocial("subj-priv", { action: "block", handle: "alice", active: true });
  const pendingPriv = await rn.getPendingFollowRequests("subj-priv");
  assert.equal(pendingPriv.length, 0, "Blocked user's pending follow request must not surface");
  await assert.rejects(
    () => rn.mutateResearchNetwork("subj-priv", { action: "respond-follow", handle: "alice", decision: "APPROVE" }),
    (err) => err.status === 404,
  );
});

test("Portfolio Allocation: positive cash included in Position view and sums to 100%", () => {
  const mixed = computePortfolioAllocation({
    currency: "INR",
    cash: 25000,
    holdings: [
      { symbol: "NSE:HDFCBANK", quantity: 25, basis: 50000 },
      { symbol: "NSE:TCS", quantity: 6, basis: 25000 },
    ],
  });
  assert.equal(mixed.status, "OK");
  assert.equal(mixed.value.byPosition.find((p) => p.label === "Cash")?.weightPct, 25);
  assert.equal(mixed.value.byPosition.reduce((sum, p) => sum + p.weightPct, 0), 100);

  const cashOnly = computePortfolioAllocation({ currency: "INR", cash: 50000, holdings: [] });
  assert.equal(cashOnly.status, "OK");
  assert.equal(cashOnly.value.byPosition.length, 1);
  assert.equal(cashOnly.value.byPosition[0].label, "Cash");
  assert.equal(cashOnly.value.byPosition[0].weightPct, 100);
});

test("UI Source Contracts: Strategy reconciliation, SOUL MEMORY, SCAN_COMPLETE, Backdrop, Globe retry & Mobile CSS", () => {
  const read = (p) => readFileSync(resolve(appDir, p), "utf8");
  const strategyWs = read("frontend/features/strategy/workspace.tsx");
  const snapshotComp = read("frontend/features/strategy/evaluated-snapshot.tsx");
  const dashboard = read("frontend/features/global/dashboard.tsx");
  const globeCanvas = read("frontend/features/global/globe-canvas.tsx");
  const shellWs = read("frontend/components/workspace/workspace.tsx");
  const x51Css = read("frontend/styles/x51.css");
  const veCss = read("frontend/styles/visual-excellence.css");
  const messengerTypes = read("frontend/features/community/messenger/types.ts");

  assert.match(strategyWs, /useGraveyardHistory/);
  assert.match(strategyWs, /rk\.researchRankingIndex/, "SOUL MEMORY must read researchRankingIndex, never NaN");
  assert.doesNotMatch(strategyWs, /\.then\(\(record\) => \{ if \(!controller\.signal\.aborted\) setReview\(record\); \}\)/);
  assert.match(snapshotComp, /status === "UNKNOWN".*Insufficient data/);
  assert.match(snapshotComp, /status === "WITHHELD".*Withheld/);
  assert.match(dashboard, /action: "update-preferences",\s*portfolioBackdrop: backdropDraft/);
  assert.match(dashboard, /<strong>\{openHoldings\.length\}<\/strong>/);
  assert.match(globeCanvas, /key=\{retryNonce\}/);
  assert.match(shellWs, /if \(next === "Global"\) setGlobalViewState\("DASHBOARD"\)/);
  assert.match(shellWs, /data-motion=\{motionPref\}/);
  assert.match(x51Css, /@media \(max-width: 680px\)\s*\{\s*\.x51-bell-dropdown\s*\{\s*position: fixed;/);
  assert.match(veCss, /@media \(max-width: 30rem\)\s*\{\s*\.x1-app \.x11-header-actions \.x6-avatar-trigger-guest/);
  assert.match(messengerTypes, /RETRACTED:\s*4/);
});
