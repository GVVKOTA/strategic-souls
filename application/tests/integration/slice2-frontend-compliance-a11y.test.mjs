/**
 * Strategic Souls V2.0 — Slice 2 Frontend Reliability, Data-Truth/SEBI Compliance,
 * Accessibility (WCAG 2.2 AA), Responsive Polish & Phase 1A UI Wiring Regression Suite.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import vm from "node:vm";
import { d1MigrationsDir } from "../helpers/paths.mjs";

const APP_ROOT = resolve(d1MigrationsDir, "..", "..", "application");
const readApp = (rel) => readFileSync(resolve(APP_ROOT, rel), "utf8");

test("Slice 2.1: Universal Search portal has single portal-aware pointerdown listener (zero click-swallow)", () => {
  const src = readApp("frontend/components/workspace/universal-search.tsx");
  const listenerMatches = src.match(/document\.addEventListener\(\s*"pointerdown"/g) ?? [];
  assert.equal(
    listenerMatches.length,
    1,
    "UniversalSearch must register only ONE portal-aware pointerdown listener",
  );
  assert.match(src, /portalRef\.current\?\.contains\(target\)/);
  assert.match(src, /containerRef\.current\?\.contains\(target\)/);
});

test("Slice 2.2: Workspace mounts single <Global /> and <Strategy />, promotes toasts to top layer, fixes guest banner & Settings->Alerts history", () => {
  const ws = readApp("frontend/components/workspace/workspace.tsx");
  assert.equal(
    (ws.match(/<Global\b/g) ?? []).length,
    1,
    "Workspace must mount only one <Global /> instance",
  );
  assert.equal(
    (ws.match(/<Strategy\b/g) ?? []).length,
    1,
    "Workspace must mount only one <Strategy /> instance",
  );
  assert.match(ws, /popover="manual"/, "Toast must use Popover API top-layer promotion");
  assert.match(ws, /showPopover\?\.\(\)/);
  assert.match(ws, /view === "Workspace" &&\s*\(workspaceSub === "PORTFOLIO"/);
  assert.ok(
    !/if\s*\(\s*navigate\("Global"\)\s*\)\s*selectGlobalView\("PRICE_ALERTS"\)/.test(ws),
    "Settings -> Price Alerts must not push duplicate history entries",
  );
  assert.match(ws, /selectGlobalView\("PRICE_ALERTS"\)/);

  const goHost = readApp("frontend/components/workspace/go-feedback.tsx");
  assert.match(goHost, /popover="manual"/);
  assert.match(goHost, /showPopover\?\.\(\)/);

  const x1Css = readApp("frontend/styles/x1.css");
  assert.match(x1Css, /\.x1-toast[\s\S]*?z-index:\s*220/);
  assert.match(
    x1Css,
    /\.x1-toast:popover-open\s*\{\s*inset:\s*auto auto calc\(82px \+ env\(safe-area-inset-bottom\)\) 50%;\s*\}/,
    "Mobile @media must override .x1-toast:popover-open inset to stay centered above bottom nav",
  );
  assert.match(x1Css, /@media\s*\(max-width:\s*360px\)/);
  assert.ok(!/@media\s*\(max-width:\s*359px\)/.test(x1Css));

  const v3Css = readApp("frontend/styles/ss-v3.css");
  assert.match(v3Css, /\.ss-go-host[\s\S]*?z-index:\s*215/);
  assert.match(
    v3Css,
    /@media\s*\(min-width:\s*901px\)\s*\{[\s\S]*?\.ss-go-host:popover-open\s*\{\s*inset:\s*auto auto 28px 50%;\s*\}/,
    "Desktop @media must override .ss-go-host:popover-open inset to bottom 28px",
  );

  // R-04: selectStrategyPanel navigates to Strategy for non-lab panels and visitedLab keeps <Strategy /> sticky
  assert.match(
    ws,
    /selectStrategyPanel[\s\S]*?url\.searchParams\.set\("panel",\s*panel\);[\s\S]*?setView\("Strategy"\);\s*setStrategyPanel\(panel\);/,
  );
  assert.match(ws, /const visitedStrategyAny = visitedViews\.Strategy \|\| visitedLab;/);
  assert.match(ws, /setVisitedLab\(false\);/);
});

test("Slice 2.3: Intelligence deep-link HEADLINES resolves cleanly, IST formatting is explicit, and social-workspace has no updater side effects", async () => {
  const gmSrc = readApp("frontend/components/workspace/global-menu.ts");
  const js = ts.transpileModule(gmSrc, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = new vm.SourceTextModule(js, { context: vm.createContext({ URLSearchParams }) });
  await mod.link(() => {
    throw new Error("unexpected import");
  });
  await mod.evaluate();
  assert.equal(mod.namespace.parseIntelligenceSubViewParam("HEADLINES"), "HEADLINES");
  assert.equal(mod.namespace.parseIntelligenceSubViewParam("headlines"), "HEADLINES");
  assert.equal(mod.namespace.parseIntelligenceSubViewParam("news"), "HEADLINES");
  assert.equal(mod.namespace.parseIntelligenceSubViewParam("calendar"), "CALENDAR");
  assert.equal(mod.namespace.parseIntelligenceSubViewParam("market-vox"), "MARKET_VOX");

  const intel = readApp("frontend/features/global/market-intelligence.tsx");
  assert.match(intel, /timeZone:\s*"Asia\/Kolkata"/);
  assert.match(intel, /\+\s*" IST"/);

  const socialWs = readApp("frontend/features/community/social-workspace.tsx");
  const setHomeUpdaters = socialWs.match(/setHome\(\(prev\) => \{[\s\S]*?\n\s*\}\);/g) ?? [];
  assert.ok(setHomeUpdaters.length > 0);
  for (const block of setHomeUpdaters) {
    assert.ok(
      !/dispatchEvent\(/.test(block),
      "social-workspace must never dispatch window events inside a setHome state updater",
    );
  }
  assert.match(socialWs, /new CustomEvent\("ss-chat-unread-synced"/);
});

test("Slice 2.4: Data-truth & SEBI compliance copy scan yields zero forbidden labels across Slice 2 views", () => {
  const checkedFiles = [
    "frontend/features/global/market-grid.tsx",
    "frontend/features/global/nifty-market-table.tsx",
    "frontend/features/global/sector-explorer.tsx",
    "frontend/features/global/dashboard.tsx",
    "frontend/features/global/price-alerts.tsx",
    "frontend/features/global/asset-terminal.tsx",
    "frontend/features/global/strategic-globe.tsx",
    "frontend/features/strategy/workspace.tsx",
    "frontend/features/strategy/formula-lab.tsx",
    "frontend/features/community/research-network-shell.tsx",
    "frontend/features/community/public-profile-page-client.tsx",
    "frontend/features/graveyard/graveyard-echo-panel.tsx",
    "frontend/features/graveyard/graveyard-vault.tsx",
    "frontend/features/graveyard/bury-your-past-modal.tsx",
    "app/u/[handle]/page.tsx",
    "app/help/page.tsx",
    "app/contact/page.tsx",
    "frontend/features/account/settings-view.tsx",
  ];
  const forbidden = [
    /\bSignal Strength\b/i,
    /\bConviction Score/i,
    /\bPROVEN EDGE\b/,
    /Verified research dossier/i,
    /verified Nifty 50 Research Dossier/i,
    /Verified support email/i,
    /Live NSE quotes/i,
    /latest live or closing marks/i,
    /Live Hazards \(USGS \/ NASA\)/i,
    /Institutional Sector Rotation Quadrants/i,
    /Live & completed-session/i,
    /Live · IST/i,
    /live Nifty 50 technical DNA/i,
    /Live daily Nifty 50 scan triggers/i,
    /Share a verified Nifty 50 setup/i,
    /VERIFIED_REAL_LIVE/,
  ];
  for (const rel of checkedFiles) {
    const content = readApp(rel);
    for (const pat of forbidden) {
      assert.equal(
        pat.test(content),
        false,
        `Forbidden compliance/live copy ${pat} found in ${rel}`,
      );
    }
  }

  // Strategy score null renders 0% width (not 6%)
  const strat = readApp("frontend/features/strategy/workspace.tsx");
  assert.match(strat, /analysis\.score !== null \? Math\.max\(6, Math\.min\(100, analysis\.score\)\) : 0/);
  assert.ok(!/Math\.max\(6, Math\.min\(100, analysis\.score \?\? 0\)\)/.test(strat));
});

test("Slice 2.5: Graveyard overlays & rows satisfy WCAG 2.2 AA dialog/keyboard contracts and EclipseIntro removes duplicate h1", () => {
  const vault = readApp("frontend/features/graveyard/graveyard-vault.tsx");
  assert.match(vault, /tabIndex=\{0\}/);
  assert.match(vault, /role="button"/);
  assert.match(vault, /e\.key === "Enter" \|\| e\.key === " "/);
  assert.match(vault, /e\.key === "Escape"/);
  assert.match(vault, /prevFocusRef/);

  const echo = readApp("frontend/features/graveyard/graveyard-echo-panel.tsx");
  assert.match(echo, /e\.key === "Escape"/);
  assert.match(echo, /prevFocusRef/);
  assert.match(echo, /e\.target === e\.currentTarget && !commitBusy/);
  assert.match(echo, /const drawerOpen = drawerLoading \|\| Boolean\(drawerReceipt\)/);
  assert.match(echo, /else if \(drawerOpen\) closeDrawer\(\)/);
  assert.match(echo, /if \(e\.target === e\.currentTarget\) closeDrawer\(\)/);

  const byp = readApp("frontend/features/graveyard/bury-your-past-modal.tsx");
  assert.match(byp, /role="dialog"/);
  assert.match(byp, /aria-modal="true"/);
  assert.match(byp, /e\.key === "Escape"/);
  assert.match(byp, /e\.target === e\.currentTarget && !busy/);
  assert.match(byp, /prevFocusRef/);

  const gCss = readApp("frontend/features/graveyard/graveyard.css");
  assert.match(gCss, /\.ge-table tbody tr:focus-visible/);

  const intro = readApp("frontend/components/workspace/eclipse-intro.tsx");
  assert.ok(!/<h1\b/.test(intro), "EclipseIntro must not render a duplicate <h1>");
});

test("Slice 2.6: Asset dossier SSR, font-face hygiene, Report Soul/Comment UI wiring, Settings opt-in defaults & OAuth consent flow", () => {
  const assetPage = readApp("app/asset/[label]/page.tsx");
  assert.match(assetPage, /overflowX:\s*"auto"/);
  assert.match(assetPage, /tabular-nums/);
  assert.match(assetPage, /Asia\/Kolkata/);
  assert.match(assetPage, /Open in Asset Terminal/);

  const globalsCss = readApp("frontend/styles/globals.css");
  assert.ok(
    !/font-weight:\s*(500|600)[\s\S]{0,120}-400\.woff2/.test(globalsCss),
    "globals.css must not map 500/600 @font-face weights to -400.woff2 files",
  );
  const publicFontsCss = readApp("public/fonts/fonts.css");
  assert.ok(
    !/font-weight:\s*(500|600)[\s\S]{0,120}-400\.woff2/.test(publicFontsCss),
    "public/fonts/fonts.css must not map 500/600 @font-face weights to -400.woff2 files",
  );

  const rns = readApp("frontend/features/community/research-network-shell.tsx");
  assert.match(rns, /action:\s*"report-soul"/);
  assert.match(rns, /action:\s*"report-comment"/);

  const settings = readApp("frontend/features/account/settings-view.tsx");
  assert.match(settings, /showSoulPrintDna:\s*initialUser\.showSoulPrintDna === true/);
  assert.match(settings, /discoverable:\s*initialUser\.discoverable === true/);
  assert.match(settings, /seed\?\.social\.discoverable \?\? false/);

  const ws = readApp("frontend/components/workspace/workspace.tsx");
  assert.match(ws, /isSignedIn && accepted === false/);
  assert.match(ws, /api\("\/api\/consent"/);
});
