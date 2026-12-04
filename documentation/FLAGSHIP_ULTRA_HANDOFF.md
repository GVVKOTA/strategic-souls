# Strategic Souls Flagship Ultra handoff

## Release status

Baseline was GitHub main commit cf610cfa9fc05c19061d88c091e6dac166911b2c, dated 28 November 2026. On 2 December 2026, the signed-in Cloudflare dashboard showed Worker version 8d29cb64-7410-40c9-97b3-8b64638d72a3 at 100% traffic. The public /api/release and /api/health matched the commit and version, and the database and all three heartbeat checks were healthy. The [baseline GitHub workflow](https://github.com/GVVKOTA/strategic-souls/actions/runs/46135117660) passed. The existing deployment is the rollback anchor for any future promotion.

The candidate is on the isolated `feat/flagship-ultra` branch. The 2 December 2026 dependency audit exits 1 with one critical, zero high and two moderate findings. The critical `cross-spawn` dependency is used by ESLint. Version 7.1.0 addresses the initial advisory and remains affected by a separate high-severity advisory. npm lists version 7.1.1 as the first 7.x release addressing both, which clears the repository's 10,080-minute release-age policy at 23:09:49.985 UTC on 5 December 2026 (04:39:49.985 IST on 6 December). Version 7.1.2 includes a Windows compatibility fix and clears at 03:57:00.653 UTC on 6 December (09:27:00.653 IST). Recheck current advisories and registry metadata, install an eligible patched version, rerun frozen install, the audit and local verification, then follow protected review and 0% candidate validation in the deployment runbook. [Initial advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) · [Follow-up advisory](https://github.com/moxystudio/node-cross-spawn/security/advisories/GHSA-w3gc-668g-rf8f) · [npm metadata](https://registry.npmjs.org/cross-spawn) · [Deployment runbook](../operations/deployment/DEPLOYMENT_RUNBOOK.md).

On 2 December 2026, the live Cloudflare monitor passed seven read-only checks. Cloudflare showed deployment `803be93f-9a6a-48ff-bf11-24b1bc4e82bc`, version 65 at 100% and no Flagship upload. Script settings reported query-string redaction disabled. The active version's binding inventory had no transactional email transport. The candidate moves tokens out of request URLs at the application layer. Verify the Cloudflare redaction setting before enabling transactional email. The historical private ChatGPT Site is a separate deployment at version 12. The Flagship brief names the GitHub-connected Worker and its physical D1 binding as the release target. [Live release provenance](https://strategic-souls.vishnukota20071005.workers.dev/api/release).

## Implementation and verified scope

- The selected commercial provider uses MARKET_DATA_API_KEY exclusively. Its owner status uses the same credential resolver. Legacy chart requests now share atomic quota reservations and Retry-After handling. An upstream authentication failure starts a bounded cooldown. A replacement Worker secret can be picked up by the next eligible scheduled attempt under the same grant.
- Shared commercial chart JSON rechecks rights on every request and uses a private, no-store response. Keyless official references keep their public cache. Nifty coverage counts distinct eligible constituents. Durable shared scans use ingested snapshots and keep the private broker separate.
- Soul Scan rejects oversized inputs, mixed dataset scopes and symbols outside the selected universe or watchlist before reserving allowance. An existing request can be recovered after a grant changes, with results projected through current rights. Classic, Advanced and Draw require a name. Retry reuses the request ID, cancellation displays server-confirmed state, and recovery shows the stored scope and timeframe.
- The durable job insert enforces the three-active-scan limit atomically. Rejected submissions release their reservation and duplicates recover the committed job.
- Classic, Discover and Build use the canonical formula AST. Draw compiles its geometry into a structured rule handled by the same deterministic evaluation entry point. Existing saved Draw recipes and history labels remain compatible.
- Search keeps results tied to their request and scope, distinguishes upstream failure from no results, and preserves usable results when an independent source fails. Keyboard active-result state and mobile result layout were addressed.
- Fullscreen Draw uses a native modal, returns focus on exit and preserves committed strokes. New one-time email links keep tokens in browser URL fragments. The forms consume and scrub current and legacy links, and the Security page retains the email verification link through sign-in.
- Release smoke checks now run the existing production monitor against the same candidate override. The source and build scanner recognizes canonical key literals. The local preview can bind distinct loopback ports when the defaults are already occupied.
- Existing D1 migrations, branding assets, approved colors, private broker topology, external release gates and compatibility routes remain intact. The execution uses no new schema changes, licensed feed activation, purchases or production writes.

### Defects reproduced and addressed

| Severity | Reproduction and cause | Fix and evidence |
| --- | --- | --- |
| P1 | Select the canonical provider and leave its key missing or malformed. The previous resolver silently selected a legacy credential, while owner health judged readiness separately. | The resolver fails closed for the selected adapter. Owner health shares it. Provider unit and integration fixtures cover missing, malformed, selected, legacy, and replacement values. |
| P1 | Reject an ingestion key upstream, then change only the key. The failed task previously waited for contract expiry. | A bounded provider cooldown permits a subsequent scheduled attempt. Fixtures verify a 401, no calls while cooling down, and a successful snapshot with only the key replaced. |
| P1 | Read licensed shared commercial chart data before rights change. A public intermediary could retain a response beyond the server's rights decision. | Commercial responses send private, no-store. Rights are checked per read. Fixture verifies revocation and keyless reference cache behavior. |
| P1 | Count licensed dashboard indices or isolated bars in Nifty coverage, or ask the owner readiness endpoint with the private broker enabled. | Coverage uses distinct approved constituent memberships and excludes incompatible working history. Public readiness derives from shared history. Fixture covers full 501-member and partial scopes. |
| P1 | Submit a scope exceeding 1,000 instruments or an explicit Nifty selection outside approved membership. The earlier path sliced or accepted inputs and could understate coverage. | Validate scope and exact IDs before reservation. Fixtures confirm rejection and unchanged allowance, strict failure, opt-in partial coverage, and replay. |
| P1 | Return a synchronous Draw response under derived-only rights, then sign out with an authenticated search-history write still pending. The Draw response returned unprojected series, and the search completion could overwrite guest recents. | Immediate Draw output uses the existing rights serializer. The search component remounts across the private/guest boundary. Targeted fixtures cover both. |
| P2 | Search one term, change scope or query while requests are in flight, or fail a community request. Old results or an empty state could outlive the request. | Request-keyed snapshots, independent error states, scoped retry and keyboard result updates. Browser evidence covers out-of-order and failed requests where exercised. |
| P2 | Run a fresh compiled preview while another checkout occupies ports 5173/8787. The preview could not start. | Distinct configurable loopback ports, with rejection of invalid or duplicate port values. |
| P1 | Six simultaneous Classic submissions raced for one available active-job slot. All six passed the early count and entered the queue. | The insert enforces the cap in D1. The regression exercises one admission, five denials, idempotent replay, cancellation and restoration of all 20 Classic slots. |
| P1 | Password reset and email verification links included tokens in the request query, and email verification did not load the code from its link. | Tokens now travel in fragments. Browser forms scrub links before submission and keep older links usable. The integration test asserts the outgoing link format and the existing single-use reset contract. |
| P2 | Keyboard focus could leave fullscreen Draw and returned to the document after Escape. The toolbar wrapped excessively in a shallow viewport. | Native modal focus confinement, focus restoration, viewport-aware layout and local browser checks. |

## Design and data

The private Figma Design Review file has an editable search-state page and a 390 px auto-layout specimen. The existing Strategy page has 360, 390, 768 and 1440 px frames and a new fullscreen Draw keyboard annotation, verified after reopening the file. [Search states in Figma](https://www.figma.com/design/oJWZpyiTNywlyf6MYfwnhd/Strategic-Souls-X-3.0---Design-Review?node-id=2026743819-3) · [Draw interaction in Figma](https://www.figma.com/design/oJWZpyiTNywlyf6MYfwnhd/Strategic-Souls-X-3.0---Design-Review?node-id=2026743822-2).

| Design element | Production implementation |
| --- | --- |
| Search field, scope selector, results, retry, loading and empty state | application/frontend/components/workspace/universal-search.tsx and scoped search rules in application/frontend/styles/x2.css |
| Existing action states and neutral/raised surfaces | application/frontend/styles/globals.css, x2.css, x51.css and visual-excellence.css |
| Existing scan controls and result/status region | application/frontend/features/strategy/workspace.tsx, draw-canvas.tsx and scan-helpers.ts |
| Existing signature motion | application/frontend/components/workspace/eclipse-intro.tsx, application/frontend/features/global/globe-canvas.tsx and application/frontend/styles/globe-visual.css |

The [market-data guide](MARKET_DATA.md) contains the one-key setup, provider capability and rights matrix, feature-to-source routing, and checks for a licensed rollout. The [security and data rights document](SECURITY_AND_DATA_RIGHTS.md) lists remaining regulatory, privacy and commercial gates. No private provider or contract details were included in this handoff.

## Task ledger

PASS applies only to the evidence named in its row. FIXED+VERIFIED identifies a change exercised in tests or documented browser checks. NOT_VERIFIED identifies outstanding or partially covered scope. BLOCKED_EXTERNAL identifies an external dependency. All outputs and fixtures used for verification were dated 2 December 2026.

| # | Status | Evidence or blocker |
| --: | --- | --- |
| 1 | NOT_APPLICABLE | Explicitly excluded API purchase or subscription upgrade. |
| 2 | FIXED+VERIFIED | public-shared-market-data integration verifies approved membership, exact IDs, and full/partial Nifty readiness. Real permission and constituent source require approved evidence. |
| 3 | BLOCKED_EXTERNAL | Supported adapter and private gateway fixtures pass. Live licensed NSE/BSE/MCX/global activation requires written rights and a privately provisioned key. |
| 4 | PASS | x1-market, x51-engines-and-calendar and x55-market-data-contracts exercise status, market boundaries, precision and source semantics. Vendor live observations remain unverified. |
| 5 | FIXED+VERIFIED | Durable Nifty runs and Markets/Draw scope regression fixtures exercise real accounting and cache-only coverage on isolated D1. |
| 6 | FIXED+VERIFIED | Formula modes use the expression AST and Draw uses a structured AST variant through the same evaluator. Geometry, cutoff and existing records are preserved. Complete cross-editor browser parity remains unverified. |
| 7 | PASS | x2-data and chart fixtures exercise supported history, ordering and missing series. Complete interval interaction and vendor parity remain unverified. |
| 8 | FIXED+VERIFIED | Scoped search request, error and keyboard changes. x4-search and market-gateway tests exercise instrument identity. |
| 9 | FIXED+VERIFIED | x2-data tests atomic provider budget reservations and Retry-After plus shared chart revocation/no-store. |
| 10 | BLOCKED_EXTERNAL | Active main and Worker match. Critical transitive audit prevents candidate staging and promotion. |
| 11 | PASS | x31-market-gateway exercises the retained owner-only VPC path. No evidence established permanent disuse. |
| 12 | FIXED+VERIFIED | Central secret resolution, updated templates and canonical literal scanning. |
| 13 | NOT_VERIFIED | No dependency or source files removed on insufficient parity evidence. |
| 14 | NOT_VERIFIED | Search styles consolidated locally. Whole-style-layer cascade cleanup remains outstanding. |
| 15 | PASS | Repository layout checker verifies five visible directories, .github and root README. |
| 16 | PASS | Active legacy compatibility surfaces, standalone auth and route guards retained. No broad retirement performed. |
| 17 | FIXED+VERIFIED | Search result layout and touch sizing updated. Viewport checks cover 320–1440 px. Physical keyboard/device QA remains outstanding. |
| 18 | PASS | Intro tests cover one-shot, dismiss, cap and reduced motion. Lab timing recorded separately. |
| 19 | NOT_VERIFIED | Existing WebGL/MapLibre behavior and fallback fixtures pass. Comparable GPU frame pacing and physical touch performance remain open. |
| 20 | PASS | In a Chromium software-rendering probe, 20 Global–Strategy–Global cycles released each WebGL context and resumed with one context. The globe drew zero frames during a 750 ms fully offscreen sample. Background-tab and full heap profiles remain open. |
| 21 | PASS | Palette and visual-excellence invariants pass. Existing typography and color tokens retained. |
| 22 | NOT_VERIFIED | Search states were streamlined. Complete navigation and copy review remains open. |
| 23 | PASS | Workspace keeps the dashboard and Strategy entry, then the visible Soul Scan route. |
| 24 | PASS | x56-premium-ui-50-formulas-banners-states and public /api/release verify 50 Classic presets. |
| 25 | FIXED+VERIFIED | Exact scope, Nifty interval requirements and meaningful input validation. Existing AST/parser fixtures pass. |
| 26 | FIXED+VERIFIED | Retry IDs, resolved state, saved scope and timeframe, confirmed cancellation, reload recovery and coverage exercised by scan fixtures and client checks. |
| 27 | FIXED+VERIFIED | Oversized, wrong-member and strict partial cases preserve allowance. Concurrent admission denials release their reservations and idempotent repeats return prior work. |
| 28 | PASS | Soul Memory cutoff, consent, reset and reproducibility tested in x3-wave3 fixtures. |
| 29 | PASS | Existing Graveyard and append-only history retained. The restore drill verifies immutability triggers. |
| 30 | PASS | Formula and quantitative engine fixtures exercise math, units and missing inputs. Full browser walkthrough remains open. |
| 31 | NOT_VERIFIED | Same-currency moving-average cost, fees, partial sale, private persistence and currency rejection passed. FX and allocation-chart flows remain unverified. |
| 32 | NOT_VERIFIED | Watchlist data persisted across separate authenticated reads and stayed isolated between accounts. Cross-device synchronization remains unverified. |
| 33 | PASS | x53-market-vox-and-navigation and calendar engine fixtures cover timing and unavailable states. |
| 34 | NOT_VERIFIED | Existing public visibility, opt-in and profile tests pass. Populated discovery browser journeys remain open. |
| 35 | NOT_VERIFIED | Existing community tests pass. Delivery, unread state and cross-device timing were not fully exercised. |
| 36 | PASS | Profile, avatar, banner, state and Body ID fixtures pass unchanged. |
| 37 | PASS | Existing community integration tests cover report, block and membership gates. Full abuse/load assessment remains open. |
| 38 | PASS | Auth tests and isolated browser registration/session confirm standalone auth and ordinary-user exclusion from owner settings. |
| 39 | BLOCKED_EXTERNAL | Token and reset route fixtures pass. New links keep tokens in fragments and preserve legacy format compatibility. Live delivery needs an authorized mail transport and Cloudflare redaction review. |
| 40 | PASS | Selected route, research projection, auth, community and ownership fixtures pass. Full endpoint and persona matrix remains unverified. |
| 41 | FIXED+VERIFIED | Canonical key literal detection, no-store commercial data, redacted credential status and access guards. |
| 42 | NOT_VERIFIED | Shared coverage query and quota reuse verified. D1 query-plan/index and storage measurement remains open. |
| 43 | PASS | Isolated restore validates 22 migrations, 73 tables, 83 indexes, 18 triggers, foreign keys and immutability. Live production restore was not run. |
| 44 | NOT_VERIFIED | No new runtime dependency. Build still warns about large chunks, and a verified bundle-size reduction remains open. |
| 45 | FIXED+VERIFIED | Stale search requests, bounded provider cooldown and request accounting. Full lifecycle tracing remains open. |
| 46 | FIXED+VERIFIED | Search keyboard navigation, active result, retry and touch targets. Draw focus confinement, focus restoration and preserved strokes were checked. Complete accessibility audit remains open. |
| 47 | PASS | Local app, operations, quant and compiled-browser verification executed. Browser scope and failures are described below. |
| 48 | NOT_VERIFIED | Isolated 1/10/100-request D1 health probe performed. Concurrent scans, provider quota modeling and staging capacity remain open. |
| 49 | PASS | Existing security/data-rights and legal release gates preserved and linked. No legal certification is asserted. |
| 50 | PASS | Existing commercial launch, billing and advertising gates stay disabled. Domain readiness and activation remain subject to owner decisions. |
| 51 | NOT_VERIFIED | Added editable private Figma search specimen to existing design system. Full system and page-by-page renewal remain open. |
| 52 | FIXED+VERIFIED | Search layout checked in mobile and desktop browsers with tablet viewport coverage. Product-wide variants remain open. |
| 53 | FIXED+VERIFIED | Improved search result hierarchy, spacing, active state and mixed-source errors. |
| 54 | NOT_VERIFIED | Search error and empty states streamlined. No broad layout sections removed on insufficient evidence. |
| 55 | PASS | Existing GVV visual assets and theme verified and preserved. An across-product redesign is unverified. |
| 56 | FIXED+VERIFIED | Search and fullscreen Draw UI correspondence documented. Full library-to-React mapping remains open. |
| 57 | FIXED+VERIFIED | Shared jobs use D1 ingestion snapshots. Existing provider quota path reused, with official references and private broker retained. |
| 58 | FIXED+VERIFIED | MARKET_DATA_API_KEY precedence and binding status exercised in provider fixtures. No Worker secret changed. |
| 59 | FIXED+VERIFIED | MARKET_DATA_PROVIDER selects supported adapters; invalid selection does not fall back. |
| 60 | NOT_VERIFIED | Canonical routing and rights enforced for modified consumers, with full consumer map in market-data guide. Live feature parity remains open. |
| 61 | FIXED+VERIFIED | Config, invalid/missing key, upstream auth, quota cooldown and rights status distinguished by resolver/fixtures. |
| 62 | FIXED+VERIFIED | Existing shared ingestion, atomic budgets and bounded Retry-After used by legacy chart service. Complete request-coalescing/burst matrix remains open. |
| 63 | FIXED+VERIFIED | Existing owner-only Data Connections now reports canonical connection status from the resolver. Ordinary browser user denied. |
| 64 | NOT_VERIFIED | Removed redundant legacy quota increments. Private broker and other compatibility code remain pending parity evidence. |
| 65 | BLOCKED_EXTERNAL | Local regression can be verified. Candidate CI, version-override authenticated acceptance and live promotion require a green release gate first. |

## Verification evidence

Baseline and candidate were exercised against the frozen lockfile, using Node 26.13.1 on Windows and local Wrangler D1. All browser fixture accounts and portable screenshots are outside the repository. The local load probe exercises D1 health and Worker request handling. It does not establish concurrent scan capacity, resource costs, or entitlement.

### Local and production checks recorded on 2 December 2026

| Check | Baseline | Candidate |
| --- | --- | --- |
| Build source | cf610cfa9fc05c19061d88c091e6dac166911b2c | 670eaf176fe6d6ba9dc71ea7ff0116b1d4690bf7 |
| TypeScript, ESLint, app tests | Passed, 414/414 | Passed, 417/417 |
| Operations and quant | Operations 13/13 and quant 29/29 | Operations 13/13 and quant 29/29 |
| Frozen install and production artifact | Passed | Passed including generated Worker, D1, VPC, static assets and commit identity |
| Source and generated-bundle scans | Source checks passed | Secret scan passed across 736 files. V3 source scan and layout check passed. |
| High severity dependency gate | 1 critical, 2 high, 4 moderate | 1 critical, 0 high, 2 moderate. The release audit exits nonzero. |
| Compiled Chromium smoke | 24 route assertions and 24 page/viewport checks | 24 route assertions and 24 page/viewport checks after rerun |
| Read-only production monitor | 7/7 checks on cf610cf | Pending because candidate staging is gated |

This table records the initial candidate at `670eaf1`. The follow-up application commits address one-time links, scan admission and fullscreen Draw. The original user checkout and earlier one-key worktree were preserved.

The six Chromium widths were 320, 360, 390, 768, 1024 and 1440 px. The main sweep covered Global, Strategy, Community and sign-in. Search also passed injected stale-response and service error cases at 320, 390, 768 and 1440 px. At 320 and 390 px the popup now starts 8 px below its input. The baseline overlapped the input by 33 px. An authenticated search-history write resolving after sign-out previously displayed two member rows. The candidate showed zero member rows and one guest result. Test accounts A and B verified private list persistence and access isolation, sign-out and standalone registration. The ledger returned a remaining quantity of 2, basis of 202 INR and realized profit of 18 INR for the local deposit/buy/partial-sell fixture. A mixed-currency transaction returned 400 and the other account's edit returned 404.

A cold official-reference request exceeded the browser harness's 15-second limit on the first candidate pass. It subsequently returned HTTP 200 and the whole route matrix passed on rerun. CDN/provider cold behavior under load remains unverified. Real authorization and licensed upstream testing require approved fixture accounts, a privately provisioned entitlement and approved constituent provenance. Physical devices, Firefox/WebKit, complete cross-feature personas and live email remain unverified.

### Motion and capacity observations

- Eclipse eligibility-to-unmount activity in the browser was 1,015 ms on baseline and 1,022 ms on the exact candidate. No repeat instance became eligible on reload. Chrome WebGL rendered natural-color Earth and changed from 1.00× to 1.38× on a zoom action under the user's system reduced-motion setting. Forced WebGL-disabled Chromium showed the static Earth with accessible info and retry. A short unthrottled headed rotation sample captured two frame changes in 1.8 seconds. It did not establish a stable frame rate or an acceptable frame pacing score.
- A separate `a08b2ff` build check ran 20 Global–Strategy–Global cycles on Chromium with SwiftShader. Each unmount released its WebGL context, each return rendered with exactly one context, and the probe observed zero frames during 750 ms fully offscreen. Returning the globe to view resumed rendering. With WebGL disabled, the archival NASA image loaded and the Info dialog was accessible by keyboard. Physical GPU pacing and full heap retention remain unverified.
- In a 390 px cold Chromium emulation at 4× CPU slowdown, 75 ms latency and 200 KB/s downstream, two baseline LCP samples ranged from 2.52 to 2.88 s and two candidate samples from 2.65 to 2.66 s. Both measured CLS approximately 0.001. JavaScript transfer was 259,068 and 259,133 bytes, respectively. Samples were collected before the final wording-only changes. The sample is too small for a trend or INP estimate. Large build chunk warnings remain.
- The single-run local D1 health probe returned 1/1, 10/10 and 100/100 successful at the respective concurrency levels. Baseline p95s were 20, 156 and 2,312 ms. Candidate p95s were 24, 146 and 1,521 ms. See the market-data guide for explicitly assumed cost scenarios. Neither the latency sample nor the cache-only scan fixtures establish production concurrency capacity.

Before/after viewport and search images, browser reports, build logs, dependency audit, the isolated D1 restore report and the WebGL fallback capture are saved outside Git in the task workspace. No migration files were added or modified. If release resumes, recheck the current Cloudflare traffic and rollback anchor, rerun all gates and exercise the 0% version before any traffic change.

## Conclusion

The candidate contains exercised fixes for market-data rights, Soul Scan, search, and release verification, and the task ledger identifies the remaining scope.
GitHub main and Cloudflare production remain at cf610cf while the dependency audit and the required release gates are pending.
