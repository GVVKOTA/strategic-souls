/**
 * Strategic Souls — P0/P1/P2 Launch Polish & Functional Integrity Regression Tests.
 * Verifies Discover qualitative volume parsing + unmapped phrase reporting,
 * multi-year IndianAPI history range selection, notification enrichment SQL & contract,
 * P0 CSS unclipping & sticky-trap elimination, and P1/P2 UI polish contracts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { d1MigrationsDir } from "../helpers/paths.mjs";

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
});
const modules = new Map();
function resolvePath(spec, parent) {
  const base = resolve(dirname(parent.identifier), spec);
  for (const c of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}/index.ts`,
  ]) {
    if (existsSync(c)) return c.replaceAll("\\", "/");
  }
  return `${base}.ts`.replaceAll("\\", "/");
}
function moduleFor(file) {
  if (modules.has(file)) return modules.get(file);
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText;
  const mod = new vm.SourceTextModule(code, { context, identifier: file });
  modules.set(file, mod);
  return mod;
}
async function load(relPath) {
  const mod = moduleFor(resolve(relPath).replaceAll("\\", "/"));
  if (mod.status === "unlinked") {
    await mod.link((spec, parent) => moduleFor(resolvePath(spec, parent)));
  }
  if (mod.status === "linked") await mod.evaluate();
  return mod.namespace;
}

const discoverMod = await load("backend/services/research/discover-parser.ts");

test("Discover NL parser: maps qualitative volume phrases and flags unmapped phrases", () => {
  const r1 = discoverMod.parseDiscoverQuery("RSI below 35 on high volume");
  assert.ok(
    r1.formula.includes("rsi(close, 14) < 35"),
    `Expected rsi(close, 14) < 35, got ${r1.formula}`,
  );
  assert.ok(
    r1.formula.includes("volume > 0") &&
      /volume\s*>\s*\(?lag\(sma\(volume,\s*20\),\s*1\)\s*\*\s*1\.5\)?/.test(
        r1.formula,
      ),
    `Expected lag-based non-zero volume surge rule, got ${r1.formula}`,
  );
  assert.equal(r1.unsupportedPhrases.length, 0);

  const r2 = discoverMod.parseDiscoverQuery("above 50 EMA with volume surge");
  assert.ok(r2.formula.includes("close > ema(close, 50)"));
  assert.ok(
    r2.formula.includes("volume > 0") &&
      /volume\s*>\s*\(?lag\(sma\(volume,\s*20\),\s*1\)\s*\*\s*1\.5\)?/.test(
        r2.formula,
      ),
  );
  assert.equal(r2.unsupportedPhrases.length, 0);

  const r3 = discoverMod.parseDiscoverQuery(
    "close above 200 SMA and above average volume",
  );
  assert.ok(r3.formula.includes("close > sma(close, 200)"));
  assert.ok(
    r3.formula.includes("volume > 0") &&
      /volume\s*>\s*\(?lag\(sma\(volume,\s*20\),\s*1\)\s*\*\s*1\.5\)?/.test(
        r3.formula,
      ),
  );

  const r4 = discoverMod.parseDiscoverQuery(
    "RSI below 40 and strong promoter buying",
  );
  assert.ok(r4.formula.includes("rsi(close, 14) < 40"));
  assert.ok(
    r4.unsupportedPhrases.some((p) => p.toLowerCase().includes("promoter")),
    `Expected unmapped promoter phrase, got ${JSON.stringify(r4.unsupportedPhrases)}`,
  );
});

test("Historical range selection: indianApiPeriodForStartDate extends past 1yr for older start dates", () => {
  const src = readFileSync(
    resolve("backend/services/market-data/providers.ts"),
    "utf8",
  );
  assert.ok(src.includes("export function indianApiPeriodForStartDate("));
  assert.ok(src.includes('"1yr"'));
  assert.ok(src.includes('"3yr"'));
  assert.ok(src.includes('"5yr"'));
  assert.ok(src.includes('"max"'));

  const compareSrc = readFileSync(resolve("app/api/compare/route.ts"), "utf8");
  assert.ok(compareSrc.includes("truncatedStart"));
  assert.ok(compareSrc.includes("availableStartDate"));
});

test("Notifications enrichment SQL & API contract: hydrates real kinds without leaking targetId/subject", () => {
  const repoSrc = readFileSync(
    resolve("database/queries/repository.ts"),
    "utf8",
  );
  assert.ok(repoSrc.includes("'MESSAGE', 'MESSAGE_REPLY', 'MESSAGE_REQUEST'"));
  assert.ok(
    repoSrc.includes("'NEW_FOLLOWER', 'FOLLOW_REQUEST', 'FOLLOW_APPROVED'"),
  );
  assert.ok(repoSrc.includes("x51_web_soul_comments"));
  assert.ok(repoSrc.includes("('like:' || n.target_id || ':' || slb.subject)"));

  const apiSrc = readFileSync(
    resolve("app/api/notifications/route.ts"),
    "utf8",
  );
  assert.ok(apiSrc.includes("actorName"));
  assert.ok(apiSrc.includes("actorHandle"));
  assert.ok(apiSrc.includes("preview"));
  assert.ok(
    !apiSrc.includes("targetId: n.targetId"),
    "must not expose targetId",
  );
  assert.ok(!apiSrc.includes("subject: n.subject"), "must not expose subject");
});

test("P0 CSS invariants: omnisearch unclipped, strategy sticky trap removed, dark scrollbars & backdrop", () => {
  const veCss = readFileSync(
    resolve("frontend/styles/visual-excellence.css"),
    "utf8",
  );
  assert.ok(
    /\.x1-app\s+\.x2-omnisearch\s*\{[^}]*overflow:\s*visible;/s.test(veCss),
    ".x2-omnisearch must use overflow: visible so dropdown renders unclipped",
  );
  assert.ok(
    /\.x1-app\[data-section="strategy"\]\s+\.ss-v3-strategy-card\s*\{[^}]*position:\s*static;/s.test(
      veCss,
    ),
    ".ss-v3-strategy-card must not trap controls with position: sticky",
  );
  assert.ok(veCss.includes("scrollbar-color: #2a2f38 transparent;"));
  assert.ok(veCss.includes(".x1-dialog::backdrop"));
  assert.ok(veCss.includes(".ve-corr-kpi-grid"));
  assert.ok(veCss.includes(".ss-v32-proof-strip code"));
  assert.ok(veCss.includes("white-space: pre-wrap !important;"));
  assert.ok(
    /\.x1-app\s+\.ve-nifty-setup-meta\s*\{[^}]*flex-direction:\s*column;/s.test(
      veCss,
    ),
    ".ve-nifty-setup-meta must stack title and subtitle vertically",
  );
  assert.ok(
    /\.x1-app\s+\.ve-nifty-setup-badge\s*\{[^}]*white-space:\s*nowrap;/s.test(
      veCss,
    ),
    ".ve-nifty-setup-badge must render inline without wrapping",
  );
});

test("P1/P2 UI contracts: holiday market pulse, Formula Lab notice, Portfolio deposit UX, Nifty setups, zero Body ID", () => {
  const pulseSrc = readFileSync(
    resolve("frontend/features/global/market-grid.tsx"),
    "utf8",
  );
  assert.ok(pulseSrc.includes("getIndianExchangeSession"));
  assert.ok(pulseSrc.includes("Closed (Holiday)"));
  assert.ok(
    !pulseSrc.includes("TradingViewEmbed") &&
      pulseSrc.includes("ve-native-ticker-bar") &&
      pulseSrc.includes("InlineSparklineSvg"),
  );

  const formulaSrc = readFileSync(
    resolve("frontend/features/strategy/formula-lab.tsx"),
    "utf8",
  );
  assert.ok(formulaSrc.includes("Available data starts on"));
  assert.ok(formulaSrc.includes("ve-corr-kpi-grid"));
  assert.ok(formulaSrc.includes("annual XIRR —"));

  const dashSrc = readFileSync(
    resolve("frontend/features/global/dashboard.tsx"),
    "utf8",
  );
  assert.ok(dashSrc.includes("Cash amount (${currencySymbol})"));
  assert.ok(dashSrc.includes("Record a deposit"));
  assert.ok(dashSrc.includes("Record a withdrawal"));
  assert.ok(dashSrc.includes("noValidate"));
  assert.ok(dashSrc.includes("Search NSE/BSE stock"));
  assert.ok(dashSrc.includes("ve-tx-autocomplete-menu ve-dark-scroll"));
  assert.ok(dashSrc.includes("ve-field-error"));
  assert.ok(
    !dashSrc.includes("x54-inline-error"),
    "Portfolio form must use global .ve-field-error, not lazy .x54-inline-error",
  );
  assert.ok(
    dashSrc.includes('? "instrument"') && dashSrc.includes(': "instruments"'),
  );

  const commSrc = readFileSync(
    resolve("frontend/features/community/research-network-shell.tsx"),
    "utf8",
  );
  assert.ok(commSrc.includes("Today's Top Nifty 50 Signals"));
  assert.ok(commSrc.includes("onSoulBookmarkChanged"));
  assert.ok(commSrc.includes("ve-soul-card-open-btn"));

  const checkedFiles = [
    "frontend/features/community/dashboard.tsx",
    "frontend/features/community/research-network-shell.tsx",
    "frontend/features/community/social-workspace.tsx",
    "frontend/features/community/messenger/chat-inbox.tsx",
    "frontend/features/community/messenger/conversation-view.tsx",
    "frontend/features/account/settings/settings-info-section.tsx",
    "frontend/features/account/settings/settings-privacy-section.tsx",
    "frontend/features/account/settings/settings-profile-section.tsx",
    "frontend/features/account/settings-view.tsx",
    "frontend/components/workspace/universal-search.tsx",
  ];
  for (const rel of checkedFiles) {
    const text = readFileSync(resolve(rel), "utf8");
    assert.ok(!text.includes("Body ID"), `${rel} must not contain 'Body ID'`);
  }
});

test("visibleNotices SQLite hydration: enriches MESSAGE (exact + legacy), NEW_FOLLOWER, SOUL_COMMENT, and SOUL_LIKE", async () => {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON;");
  for (const file of readdirSync(d1MigrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    sql.exec(readFileSync(resolve(d1MigrationsDir, file), "utf8"));
  }
  const now = "2026-12-25T05:00:00.000Z";
  // Seed recipient (Alice) and actor (Bob)
  sql
    .prepare(
      "INSERT INTO accounts (subject, alias, consent_at, consent_version, adult_confirmed, last_active) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run("sub-alice", "alice", now, "2026-11-14-v4", 1, now);
  sql
    .prepare(
      "INSERT INTO accounts (subject, alias, consent_at, consent_version, adult_confirmed, last_active) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run("sub-bob", "bob", now, "2026-11-14-v4", 1, now);
  sql
    .prepare(
      "INSERT INTO x1_bodies (subject, handle, display_name, bio, avatar, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run("sub-alice", "alice_r", "Alice Quant", "", "a01", now, now);
  sql
    .prepare(
      "INSERT INTO x1_bodies (subject, handle, display_name, bio, avatar, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run("sub-bob", "bob_desk", "Bob Desk", "", "a02", now, now);

  // Conversation + direct message from Bob -> Alice
  sql
    .prepare(
      "INSERT INTO x2_conversations (id, first_subject, second_subject, requested_by, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run("conv-1", "sub-alice", "sub-bob", "sub-bob", "ACTIVE", now, now);
  sql
    .prepare(
      "INSERT INTO x2_messages (id, conversation_id, sender, content, request_key, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(
      "msg-1",
      "conv-1",
      "sub-bob",
      "Check Reliance RSI breakout today",
      "rk-1",
      now,
    );

  // Published Soul by Alice + comment by Bob
  sql
    .prepare(
      `INSERT INTO x51_web_souls
      (id, author_subject, author_handle, scan_id, soul_version, mode, title, summary, formula, blueprint_json, timeframe, universe_label, matched_symbols_json, evidence_status, source_attribution, risk_note, audience, idempotency_key, source_digest, created_at)
     VALUES (?, ?, ?, ?, 1, 'CLASSIC', ?, ?, ?, '{}', '1d', 'Nifty 50', '[]', 'VERIFIED', 'NSE', 'Research only', 'PUBLIC', 'ik-1', 'dig-1', ?)`,
    )
    .run(
      "soul-1",
      "sub-alice",
      "alice_r",
      "scan-1",
      "Nifty Momentum Pulse",
      "EMA 20 breakout",
      "close > ema(close, 20)",
      now,
    );
  sql
    .prepare(
      "INSERT INTO x51_web_soul_comments (id, post_id, author_subject, author_handle, content, request_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      "cmt-1",
      "soul-1",
      "sub-bob",
      "bob_desk",
      "Clean backtest across banking names",
      "ck-1",
      now,
    );

  // Seed 5 real notification rows in x2_notifications for Alice
  const insNotice = sql.prepare(
    "INSERT INTO x2_notifications (id, subject, kind, target_id, event_key, created_at, read_at) VALUES (?, ?, ?, ?, ?, ?, NULL)",
  );
  insNotice.run(
    "n-msg-exact",
    "sub-alice",
    "MESSAGE",
    "conv-1",
    "message:msg-1",
    "2026-12-25T05:05:00.000Z",
  );
  insNotice.run(
    "n-msg-legacy",
    "sub-alice",
    "MESSAGE_REQUEST",
    "conv-1",
    "legacy-req-key",
    "2026-12-25T05:04:00.000Z",
  );
  insNotice.run(
    "n-follow",
    "sub-alice",
    "NEW_FOLLOWER",
    "bob_desk",
    "follow:sub-bob",
    "2026-12-25T05:03:00.000Z",
  );
  insNotice.run(
    "n-comment",
    "sub-alice",
    "SOUL_COMMENT",
    "soul-1",
    "soul-comment:cmt-1",
    "2026-12-25T05:02:00.000Z",
  );
  insNotice.run(
    "n-like",
    "sub-alice",
    "SOUL_LIKE",
    "soul-1",
    "like:soul-1:sub-bob",
    "2026-12-25T05:01:00.000Z",
  );

  class Stmt {
    constructor(q, args = []) {
      this.q = q;
      this.args = args;
    }
    bind(...args) {
      return new Stmt(this.q, args);
    }
    async all() {
      return { results: sql.prepare(this.q).all(...this.args), success: true };
    }
    async first() {
      return sql.prepare(this.q).get(...this.args) ?? null;
    }
  }
  const dbMock = { prepare: (q) => new Stmt(q) };
  const cfMod = new vm.SyntheticModule(
    ["env"],
    function () {
      this.setExport("env", { DB: dbMock });
    },
    { context, identifier: "cloudflare:workers" },
  );
  const repoCache = new Map([["cloudflare:workers", cfMod]]);
  function loadRepoMod(file) {
    if (repoCache.has(file)) return repoCache.get(file);
    const code = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
      },
    }).outputText;
    const mod = new vm.SourceTextModule(code, { context, identifier: file });
    repoCache.set(file, mod);
    return mod;
  }
  const repoMod = loadRepoMod(
    resolve("database/queries/repository.ts").replaceAll("\\", "/"),
  );
  await repoMod.link((spec, parent) =>
    spec === "cloudflare:workers"
      ? cfMod
      : loadRepoMod(resolvePath(spec, parent)),
  );
  await repoMod.evaluate();

  const { unreadNotifications, notifications } =
    await repoMod.namespace.visibleNotices("sub-alice", 40);
  assert.equal(unreadNotifications, 5);
  assert.equal(notifications.length, 5);

  const byId = new Map(notifications.map((n) => [n.id, n]));
  assert.equal(byId.get("n-msg-exact")?.actorName, "Bob Desk");
  assert.equal(byId.get("n-msg-exact")?.actorDisplayName, "Bob Desk");
  assert.equal(byId.get("n-msg-exact")?.actorHandle, "bob_desk");
  assert.equal(
    byId.get("n-msg-exact")?.preview,
    "Check Reliance RSI breakout today",
  );

  assert.equal(byId.get("n-msg-legacy")?.actorDisplayName, "Bob Desk");
  assert.equal(byId.get("n-msg-legacy")?.actorHandle, "bob_desk");
  assert.equal(
    byId.get("n-msg-legacy")?.preview,
    "Check Reliance RSI breakout today",
  );

  assert.equal(byId.get("n-follow")?.actorDisplayName, "Bob Desk");
  assert.equal(byId.get("n-follow")?.actorHandle, "bob_desk");

  assert.equal(byId.get("n-comment")?.actorDisplayName, "Bob Desk");
  assert.equal(byId.get("n-comment")?.actorHandle, "bob_desk");
  assert.equal(
    byId.get("n-comment")?.preview,
    "Clean backtest across banking names",
  );

  assert.equal(byId.get("n-like")?.actorDisplayName, "Bob Desk");
  assert.equal(byId.get("n-like")?.actorHandle, "bob_desk");
  assert.equal(byId.get("n-like")?.preview, "Nifty Momentum Pulse");
});
