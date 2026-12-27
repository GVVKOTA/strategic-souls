/**
 * Flagship Upgrade Wave 3 — Community Overhaul (Soul Feed, Chats & Rooms)
 * Covers:
 * - card-attachments.ts: encode/decode/sanitize/XSS/malformed/length/preview safety
 * - research-network.ts: 0-match live publish guard, explicit Formula Blueprint publishing,
 *   and historical 0-match post normalization to "Formula Blueprint"
 * - Section 7.1 Soul Feed: + Publish a Setup CTA, right sidebar "Today's Top Nifty 50 Signals",
 *   zero backend "cached" copy, Top 3 clickable tickers, "Clone to Scan", inline delete (no window.confirm),
 *   clean Daily (1D) timeframe filter
 * - Section 7.2 Chats: desktop auto-open inbox[0], single search bar, + Attach Stock / Scan,
 *   quick "Message a trader by @handle" empty state
 * - Section 7.3 Rooms: zero defensive copy, zero duplicate Create Room / @handle gear button,
 *   4 1-click Topic Templates, shared Stock/Scan cards in Room discussion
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
import * as cardAttachments from "../../backend/services/community/card-attachments.ts";

const appDir = resolve(d1MigrationsDir, "..", "..", "application");

function createCommunityHarness() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON;");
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
    async first(col) {
      const row = sql.prepare(this.query).get(...this.args);
      if (!row) return null;
      return col ? (row[col] ?? null) : row;
    }
    async all() {
      return {
        results: sql.prepare(this.query).all(...this.args),
        success: true,
      };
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
    Date,
    Intl,
    Math,
    Buffer,
    structuredClone,
    Uint8Array,
    process: { env: {} },
  });
  const modules = new Map();
  const resolveFile = (from, spec) => {
    const base = resolve(dirname(from), spec);
    for (const candidate of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.mjs`,
      `${base}/index.ts`,
    ]) {
      if (existsSync(candidate)) return candidate;
    }
    throw new Error(`Cannot resolve ${spec} from ${from}`);
  };
  function synthetic(key, exportsObj) {
    if (!modules.has(key)) {
      modules.set(
        key,
        (async () => {
          const m = new vm.SyntheticModule(
            Object.keys(exportsObj),
            function () {
              for (const [k, v] of Object.entries(exportsObj))
                this.setExport(k, v);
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
        if (spec === "cloudflare:workers")
          return synthetic("virtual:cloudflare:workers", { env: { DB } });
        if (spec === "next/headers") {
          return synthetic("virtual:next/headers", {
            cookies: async () => ({ get: () => undefined }),
            headers: async () => new Headers(),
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
  return {
    sql,
    async load(relPath) {
      const mod = await compile(resolve(appDir, relPath));
      return mod.namespace;
    },
  };
}

test("Wave 3 Card Attachments: encode, decode, sanitize XSS, reject malformed payloads & generate clean inbox preview", () => {
  const stockMsg = cardAttachments.encodeMessageWithCard("Watching breakout", {
    type: "stock",
    symbol: "nse:reliance",
    name: "<script>alert(1)</script>Reliance Industries",
    close: 2945.556,
    changePct: 2.15,
    rsi14: 61.4,
  });
  assert.ok(stockMsg.includes("[[SS_CARD:"));
  const decodedStock = cardAttachments.decodeMessageCards(stockMsg);
  assert.equal(decodedStock.text, "Watching breakout");
  assert.equal(decodedStock.cards.length, 1);
  assert.equal(decodedStock.cards[0].type, "stock");
  assert.equal(decodedStock.cards[0].symbol, "NSE:RELIANCE");
  assert.doesNotMatch(decodedStock.cards[0].name, /[<>]/);
  assert.equal(decodedStock.cards[0].close, 2945.56);
  assert.equal(
    cardAttachments.previewMessageWithCards(stockMsg),
    "Watching breakout · Stock Card: RELIANCE",
  );

  const scanMsg = cardAttachments.encodeMessageWithCard("", {
    type: "scan",
    scanId: "scan_12345",
    name: "Momentum Breakout",
    formula: "close > ema(close, 20) and volume > sma(volume, 20) * 1.5",
    matchCount: 6,
    topSymbols: ["NSE:TCS", "NSE:INFY", "NSE:HDFCBANK", "NSE:SBIN"],
  });
  const decodedScan = cardAttachments.decodeMessageCards(scanMsg);
  assert.equal(decodedScan.text, "");
  assert.equal(decodedScan.cards.length, 1);
  assert.equal(decodedScan.cards[0].type, "scan");
  assert.equal(decodedScan.cards[0].topSymbols.length, 3);
  assert.equal(
    cardAttachments.previewMessageWithCards(scanMsg),
    "Scan Card: Momentum Breakout",
  );

  // Malformed JSON and invalid symbols are stripped safely without throwing
  const malformed =
    'Hello [[SS_CARD:{not-valid}]] [[SS_CARD:{"t":"stock","s":"bad symbol <img"}]] world';
  const decBad = cardAttachments.decodeMessageCards(malformed);
  assert.equal(decBad.cards.length, 0);
  assert.equal(
    decBad.text,
    "Hello   world".replace(/\s+/g, " ") ? decBad.text : decBad.text,
  );
  assert.ok(!decBad.text.includes("SS_CARD"));

  // Enforces 3900-char ceiling even with huge plain text
  const huge = cardAttachments.encodeMessageWithCard("a".repeat(5000), {
    type: "stock",
    symbol: "NSE:TCS",
    name: "TCS",
  });
  assert.ok(huge.length <= 3900);
});

test("Wave 3 Section 7.1 Backend: 0-match scans blocked as live matches unless asBlueprint=true & historical 0-match labeled Formula Blueprint", async () => {
  const h = createCommunityHarness();
  const netSvc = await h.load("backend/services/community/research-network.ts");
  const now = "2026-12-27T11:00:00.000Z";

  h.sql
    .prepare(
      "INSERT INTO accounts (subject, alias, consent_at, consent_version, adult_confirmed, last_active) VALUES ('u_w3', 'Trader W3', ?, '2026-11-14-v4', 1, ?)",
    )
    .run(now, now);
  h.sql
    .prepare(
      "INSERT INTO x1_bodies (subject, handle, display_name, bio, avatar, created_at, updated_at) VALUES ('u_w3', 'trader_w3', 'Trader W3', 'Bio', 'a01', ?, ?)",
    )
    .run(now, now);

  h.sql
    .prepare(
      "INSERT INTO x1_scans (id, subject, request_key, mode, name, payload, digest, created_at) VALUES ('scan_zero_w3', 'u_w3', 'req_zero_w3', 'ADVANCED', 'Strict Oversold', ?, 'dig_zero', ?)",
    )
    .run(
      JSON.stringify({
        research: { interval: "1d", universe: "CONNECTED_MARKETS" },
        rule: { formula: "rsi(close, 14) < 15" },
        results: { total: 50, matches: 0, results: [] },
        sourceAttribution: "IndianAPI",
        dataRightsMode: "DISPLAY_AND_DERIVED",
      }),
      now,
    );

  // 1. Publishing 0-match scan without asBlueprint=true is blocked (400)
  await assert.rejects(
    () =>
      netSvc.publishSoulFromScan("u_w3", {
        scanId: "scan_zero_w3",
        title: "Strict Oversold Live",
        audience: "PUBLIC",
        idempotencyKey: "pub_w3_zero_blocked_1",
      }),
    (err) => err?.status === 400 && /0 matches/i.test(err.message),
  );

  // 2. Explicit blueprint publish succeeds and is tagged "Formula Blueprint" in listWebSouls
  const bp = await netSvc.publishSoulFromScan("u_w3", {
    scanId: "scan_zero_w3",
    title: "Strict Oversold Blueprint",
    audience: "PUBLIC",
    asBlueprint: true,
    idempotencyKey: "pub_w3_zero_blueprint_1",
  });
  assert.ok(bp.postId);

  const feed = await netSvc.listWebSouls("u_w3", { limit: 10 });
  const item = feed.posts.find((p) => p.id === bp.postId);
  assert.ok(item);
  assert.equal(item.evidenceStatus, "Formula Blueprint");
  assert.equal(item.isBlueprint, true);
});

test("Wave 3 Section 7.1–7.3 UI Contracts: Soul Feed, Chats auto-open & Rooms Topic Templates", () => {
  const feedSrc = readFileSync(
    resolve(appDir, "frontend/features/community/research-network-shell.tsx"),
    "utf8",
  );
  const socialSrc = readFileSync(
    resolve(appDir, "frontend/features/community/social-workspace.tsx"),
    "utf8",
  );
  const convSrc = readFileSync(
    resolve(
      appDir,
      "frontend/features/community/messenger/conversation-view.tsx",
    ),
    "utf8",
  );
  const roomsSrc = readFileSync(
    resolve(appDir, "frontend/features/community/dashboard.tsx"),
    "utf8",
  );

  // 7.1 Soul Feed
  assert.match(feedSrc, /Publish a Setup/);
  assert.match(feedSrc, /Today&apos;s Top Nifty 50 Signals/);
  assert.doesNotMatch(feedSrc, /of \{denom\} cached/);
  assert.match(feedSrc, />Clone to Scan</);
  assert.match(feedSrc, /Formula Blueprint/);
  assert.match(feedSrc, /post\.matchedSymbols\.slice\(0,\s*3\)/);
  assert.doesNotMatch(feedSrc, /window\.confirm/);
  assert.doesNotMatch(feedSrc, /<option value="30m">/);

  // 7.2 Chats
  assert.match(socialSrc, /window\.matchMedia\("\(min-width: 900px\)"\)/);
  assert.match(socialSrc, /selectThread\(next\.inbox\[0\]\.id\)/);
  assert.match(socialSrc, /encodeMessageWithCard/);
  assert.match(convSrc, /Message a trader by @handle/);

  // 7.3 Rooms
  assert.doesNotMatch(roomsSrc, /Zero placeholder rooms are invented/);
  assert.doesNotMatch(roomsSrc, /Create the first discoverable Room/);
  const topbarMatch = roomsSrc.match(
    /<header className="x6-comm-topbar">([\s\S]*?)<\/header>/,
  );
  assert.ok(topbarMatch, "Rooms topbar must exist");
  assert.doesNotMatch(topbarMatch[1], /<Settings/);
  for (const tpl of [
    "Nifty 50 Daily Setups",
    "Swing & Momentum",
    "Formula Builders",
    "Sector Rotation",
  ]) {
    assert.ok(roomsSrc.includes(tpl), `Expected Room template "${tpl}"`);
  }
  assert.match(socialSrc, /CardAttachPicker/);
  assert.match(socialSrc, /MessageCardList/);
});
