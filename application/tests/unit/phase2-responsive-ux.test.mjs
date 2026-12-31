import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const appRoot = resolve(process.cwd());
const read = (rel) => readFileSync(resolve(appRoot, rel), "utf8");

test("Phase 2.1: Global responsive layout contract (1280px shell, 960px 2-col profile, 640px/85dvh modals, safe navbar dropdown)", () => {
  const veCss = read("frontend/styles/visual-excellence.css");
  const profileCss = read("frontend/features/community/profile.css");
  const profileTsx = read("frontend/features/community/public-profile-sheet.tsx");
  const sharedTsx = read("frontend/components/workspace/shared.tsx");
  const accountCss = read("frontend/features/account/account.css");
  const settingsProfileTsx = read(
    "frontend/features/account/settings/settings-profile-section.tsx",
  );

  // Page shell 1280px + responsive gutters
  assert.match(veCss, /\.x1-app\s+\.x1-main\s*\{[\s\S]*max-width:\s*1280px;/);
  assert.match(veCss, /margin-inline:\s*auto;/);
  assert.match(veCss, /padding-inline:\s*16px;/);
  assert.match(veCss, /padding-inline:\s*24px;/);
  assert.match(veCss, /padding-inline:\s*32px;/);

  // Profile desktop 960px + 2-column institutional split
  assert.match(profileCss, /max-width:\s*960px;/);
  assert.match(profileCss, /grid-template-columns:\s*330px\s+minmax\(0,\s*1fr\);/);
  assert.match(profileTsx, /className="x54-profile-desktop-grid"/);
  assert.match(profileTsx, /className="x54-profile-identity-col"/);
  assert.match(profileTsx, /className="x54-profile-content-col"/);

  // Universal Modal flex-column + 640px + 85dvh + scrollable body + sticky solid opaque Save footer (including Edit Profile sheet)
  assert.match(sharedTsx, /className="x1-dialog-body ve-dark-scroll"/);
  assert.match(sharedTsx, /className="x1-dialog-footer"/);
  assert.match(veCss, /width:\s*min\(640px,\s*calc\(100vw - 24px\)\);/);
  assert.match(veCss, /max-height:\s*85dvh;/);
  assert.match(
    veCss,
    /\.x1-app\s+dialog\.x1-dialog\.x11-settings-sheet\[open\]\s*\{[\s\S]*max-width:\s*640px;[\s\S]*max-height:\s*85dvh;/,
  );
  assert.match(settingsProfileTsx, /ve-sticky-modal-actions/);
  assert.match(
    veCss,
    /\.x1-app\s+\.ve-sticky-modal-actions\s*\{[\s\S]*position:\s*sticky;[\s\S]*background:\s*#0b0c0e;/,
  );

  // Navbar profile dropdown viewport ceiling
  assert.match(accountCss, /max-height:\s*calc\(100dvh - 80px\);/);
  assert.match(accountCss, /max-width:\s*calc\(100vw - 24px\);/);
});

test("Phase 2.2 (Bugs 1-6): India-first directory, mobile Cmd+K hide, search portal, Soul Scan compact fold, non-splitting prices, portfolio KPIs", () => {
  const dashTsx = read("frontend/features/global/dashboard.tsx");
  const searchTsx = read("frontend/components/workspace/universal-search.tsx");
  const veCss = read("frontend/styles/visual-excellence.css");

  // Bug 1: India-First Instrument Directory
  assert.match(dashTsx, /"INDIA_EQUITY"/);
  assert.match(dashTsx, /"India Equity"/);
  assert.match(dashTsx, /"Indices"/);
  assert.match(dashTsx, /"FX & Macro"/);

  // Bug 2: Hide Cmd+K badge on mobile / touch
  assert.match(
    veCss,
    /@media\s*\(max-width:\s*767px\),\s*\(hover:\s*none\),\s*\(pointer:\s*coarse\)\s*\{[\s\S]*\.ve-cmdk-badge\s*\{[\s\S]*display:\s*none\s*!important;/,
  );

  // Bug 3: Global Search dropdown rendered via createPortal to document.body at fixed z-120
  assert.match(searchTsx, /import\s*\{\s*createPortal\s*\}\s*from\s*"react-dom"/);
  assert.match(searchTsx, /data-search-portal="true"/);
  assert.match(searchTsx, /createPortal\(/);
  assert.match(veCss, /\.ve-search-portal\s*\{[\s\S]*position:\s*fixed;[\s\S]*z-index:\s*120;/);

  // Bug 4: Soul Scan above-the-fold spacing & pill wrap
  assert.match(veCss, /\.x1-app\[data-section="strategy"\]\s+\.ge-mode-row\s*\{[\s\S]*flex-wrap:\s*wrap;/);

  // Bug 5: Zero mid-symbol/mid-number splits
  assert.match(veCss, /\.ve-top8-sym-cell[\s\S]*white-space:\s*nowrap;/);
  assert.match(veCss, /\.ve-range-ends\s+span\s*\{[\s\S]*white-space:\s*nowrap;/);

  // Bug 6: Equal heights + non-clipping KPI metrics
  assert.match(veCss, /\.x1-app\s+\.x53-pw-grid\s*\{[\s\S]*align-items:\s*stretch;/);
  assert.match(veCss, /\.x1-app\s+\.x1-ledger-metrics\s*\{[\s\S]*grid-template-columns:/);
});

test("Phase 2.2 (Bugs 7-12): Direct funding CTA, standardized watchlist dates, flipped tile hierarchy, masked ticker, Rooms search & notifications, PWA viewportFit", () => {
  const dashTsx = read("frontend/features/global/dashboard.tsx");
  const gridTsx = read("frontend/features/global/market-grid.tsx");
  const commTsx = read("frontend/features/community/dashboard.tsx");
  const wsTsx = read("frontend/components/workspace/workspace.tsx");
  const layoutTsx = read("app/layout.tsx");
  const veCss = read("frontend/styles/visual-excellence.css");

  // Bug 7: Direct + Log Funding / Trade CTA replaces passive Not recorded
  assert.match(dashTsx, /\+ Log Funding \/ Trade/);
  assert.doesNotMatch(dashTsx, /\?\s*"Not recorded"/);

  // Bug 8: Standardized watchlist date helper (DD MMM YYYY, no fake time)
  assert.match(dashTsx, /formatWatchlistDate\(/);
  assert.doesNotMatch(dashTsx, /formatIstSlash/);

  // Bug 9: Flipped Overview market tile typography hierarchy (title in header before venue)
  const titleIdx = gridTsx.indexOf('className="ve-svg-mcard-title"');
  const venueIdx = gridTsx.indexOf('className="x51-mcard-venue ve-svg-mcard-venue-sub"');
  assert.ok(titleIdx > 0 && venueIdx > titleIdx, "Market tile title must lead above venue sub-label");

  // Bug 10: Isolated masked ticker tape container
  assert.match(gridTsx, /className="ve-ticker-mask-wrap"/);
  assert.match(veCss, /\.x1-app\s+\.ve-ticker-mask-wrap\s*\{[\s\S]*mask-image:/);
  assert.match(veCss, /\.ve-native-ticker-bar\s*>\s*\.ve-session-pill[\s\S]*flex-shrink:\s*0;/);

  // Bug 11: Expanded Community Rooms search input (max-width: 28rem) + deduplicated/wrapped notifications
  assert.match(commTsx, /className="ve-rooms-search-wrap"/);
  assert.match(veCss, /\.x1-app\s+\.ve-rooms-search-wrap\s*\{[\s\S]*max-width:\s*28rem;/);
  assert.match(wsTsx, /className="ve-notice-snippet"/);
  assert.match(veCss, /\.x1-app\s+\.ve-notice-snippet\s*\{[\s\S]*-webkit-line-clamp:\s*2;/);

  // Bug 12: PWA viewportFit=cover & bottom nav safe-area-inset-bottom
  assert.match(layoutTsx, /viewportFit:\s*"cover"/);
  assert.match(veCss, /safe-area-inset-bottom/);
});
