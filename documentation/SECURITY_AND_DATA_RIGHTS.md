# Security Model, Compliance Gates & Data Rights
This document states the implemented technical controls, secret boundaries, licensing/regulatory blockers, and third-party asset attributions for **Strategic Souls**. Compliance documentation reflects engineering and source audits — **not legal counsel or regulatory certification**.
## 1. Security Architecture & Access Controls
| Boundary | Implemented Controls |
| --- | --- |
| **Authentication & Sessions** | Standalone email/password (`application/backend/auth/`). Session token issued via `__ss_session` (`HttpOnly; SameSite=Lax; Secure` over HTTPS). Session revokes on password reset & logout. |
| **CSRF & Input Validation** | State-changing routes enforce strict same-origin `Origin` equality, `JSON`-only bodies, explicit payload byte limits (16 KiB community / 1.5 MB scan archive), and parameterized Drizzle SQL queries. |
| **Cross-Account Isolation & Public Reads** | Workspace/notebook/portfolio/DM reads and all private mutations filter strictly by authenticated `subject` (HTTP `401` when logged out). Platform owner-only (`X2_OWNER_SUBJECT`) restrictions have been removed; `POST /api/strategy/universe` is removed (`405`). Read-only public market data and default Nifty 50 Soul Scan previews read strictly from D1 cache (`cacheOnly: true`, zero DB writes, `Cache-Control: public, max-age=60, s-maxage=300`, IP rate-limited). |
| **Secrets Isolation** | Credentials (`INDIA_API_KEY`) live strictly in Cloudflare Worker Secrets or gitignored `.dev.vars` (inside `application/`). Zero secrets allowed in D1, browser bundles, logs, or Git history. `operations/scripts/scan-secrets.mjs` scans source + built `dist/` including `sk-live-` patterns. |
| **HTTP Security & XSS** | Security headers (`X-Content-Type-Options: nosniff`, HSTS, strict CSP) injected in `application/backend/middleware/index.ts`. Research/messages escape via React; source URLs require HTTPS without embedded credentials and never trigger server-side fetches (zero SSRF). |
| **Immutability & Deletion** | D1 triggers (`0005_x1_immutability.sql`) protect committed Souls/history from mutation. Account deletion uses explicit transactional confirmation (`confirmSharedConversationDeletion` when paired conversations exist). |
| **Community & Messaging** | Discovery is opt-in, off by default; blocks hide discovery, inbox, and sends bilaterally; bounded exports (`100` conversations, `5,000` messages, `5,000` discussion items) return HTTP `413` instead of truncating silently. |
## 2. Regulatory & Public-Launch Gates (`BLOCKED` / `NOT APPROVED`)
Public commercial launch, billing, checkout, advertisements, personalized investment advice, public financial research publishing, and order execution are **ALL DISABLED (`false`)**:
| Gate | Status | Blocking Requirements |
| --- | --- | --- |
| **SEBI RA / IA Applicability** | **BLOCKED** | Qualified Indian securities counsel review of SEBI Research Analyst / Investment Adviser rules, fee/feature scope, and call/record obligations before any public research offer. |
| **DPDP Privacy / Minors / Retention** | **NOT APPROVED** | Verified data controller identity, grievance officer, India/cloud storage disclosures, formal minor assurance beyond adult self-declaration, backup erasure workflow. |
| **CERT-In Incident Readiness** | **NOT STAFFED** | Operational 24/7 reporting/contact workflow (CERT-In Directions 28 Apr 2022) and 180-day log retention verification required before public production offer. |
| **Exchange & Constituent Data Rights** | **BLOCKED** | Direct written display/redistribution sublicenses for public NSE/BSE/MCX exchange quotes or licensed constituent lists before enabling `ENABLE_PUBLIC_EXCHANGE_QUOTES=true`. |
| **Billing / Payments / Ads** | **NOT AUTHORIZED** | Zero payment processor, tax/GST invoicing, or ad stack exists. |
## 3. Provider & Exchange Data-Rights Matrix
Default server configuration enables equal read-only access to cached IndianAPI Nifty 50 daily close+volume and MCX INR quotes (`MARKET_DATA_MODE=public_licensed`, `ENABLE_PUBLIC_EXCHANGE_QUOTES=true`) with zero per-user upstream calls. Explicit `private` / `false` overrides remain supported and fail closed cleanly.
| Provider | Terms / Evidence | Public Read-Only Display | Authenticated Daily Research | Server Storage | Current State |
| --- | --- | --- | --- | --- | --- |
| **IndianAPI** (`stock.indianapi.in`) | `indianapi.in/legal/terms` (Free 500 credits, daily close + volume + MCX commodities; no OHLC/intraday/indices) | Active (cache-only, edge cached `public, max-age=60, s-maxage=300`, IP rate-limited, zero DB writes) | Active on cached daily Nifty 50 close+volume (close-based rules only; OHLC/intraday honestly disabled) | D1 `indianapi:*` cache + atomic D1 lock (`0024`) + hard `75`-credit safety floor + circuit breaker | **SOLE ACTIVE EXCHANGE PROVIDER** |
| **ECB Eurofxref & US Treasury** | Official public statistical releases (`17 U.S.C. § 105` / ECB disclaimer) | **Permitted** (`REFERENCE` attribution) | **Permitted** | 15-min shared D1 cache (`0020`) | **ACTIVE KEYLESS LIVE** |
| **TradingView Widgets** | `tradingview.com/policies/` | Vendor-hosted human viewing with branding intact | No scraping / extraction / alerts | None | **ACTIVE (Consent-Gated)** |
## 4. Open-Source, Font & Asset Attribution
Preserve all license files alongside their runtime assets:
- **Self-Hosted Fonts (`application/public/fonts/`):** `Space Grotesk` (`spacegrotesk-OFL.txt`), `Inter` (`inter-OFL.txt`), `IBM Plex Mono` (`ibmplexmono-OFL.txt`) — SIL Open Font License.
- **MapLibre GL Attribution:** [`application/public/data/maplibre-license.txt`](../application/public/data/maplibre-license.txt) (used by `application/frontend/features/global/regional-map.tsx`).
- **NASA Earth Imagery:** Public domain archival Blue Marble / Black Marble textures (`earth-day.jpg`, `earth-night.jpg`, `earth-clouds.jpg`, `earth-static.jpg`); exact SHA-256 checksums and provenance documented in [`specs/GLOBE_ASSET_RIGHTS.md`](specs/GLOBE_ASSET_RIGHTS.md).
- **Approved GVV Brand Asset:** `application/public/gvv-approved.jpg` (SHA-256 invariant verified by integration tests).
- **Source Classification & Provenance:** [`SOURCE_PROVENANCE.json`](SOURCE_PROVENANCE.json).
