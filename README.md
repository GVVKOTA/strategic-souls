# Strategic Souls X1.0

**Financial Market Research & Quantitative Accountability Platform — by Global Vertex Vectors (GVV)**
Strategic Souls turns market hypotheses into immutable, audit-stamped research records with explicit opposing cases, deterministic rule screening, multi-currency cost accounting, and private research collaboration.
- **Product and release identity:** `Strategic Souls X1.0` is the repository-facing product label. The active application remains on the `V3.1` release track, serves the `X 3.0` workspace through `/api/release`, and uses package version `3.1.0`. Internal route/table prefixes (`x1`, `x2`, `x51`, `x78`, `v3`) reflect preserved compatibility and schema contracts, not separate products.
- **Before editing any file or adding rules:** Read [`application/AGENTS.md`](application/AGENTS.md) and [`documentation/SECURITY_AND_DATA_RIGHTS.md`](documentation/SECURITY_AND_DATA_RIGHTS.md).
## Current Verified Status & Explicit Limitations
- **Active Keyless Official References:** Official daily **ECB Euro FX reference rates** (`13` currency pairs) and **US Treasury par yields** (15-minute shared D1 cache with source dates and retrieval timestamps), USGS earthquakes, NASA EONET natural events, interactive 3D NASA Earth globe (`24` ISO 10383 MIC exchanges + lazy regional MapLibre map), consent-gated TradingView widgets, manual watchlists, manual multi-currency portfolio ledger, deterministic Formula Lab, Classic (`50` presets) & Advanced (`Discover` / `Build` / `Draw`) Soul Scan, immutable Graveyard reviews, and standalone D1 email/password authentication + private community Chats/Rooms.
- **Sole Exchange Market-Data Provider (`IndianAPI`):** Cached NSE **Nifty 50** (50 current constituents) daily Close + Volume history and MCX INR commodities (`GOLD`, `SILVER`, `CRUDEOIL`) flow exclusively through **IndianAPI** (`INDIA_API_KEY` + `INDIA_API_HOST=stock.indianapi.in`) with provider-scoped D1 caching (`indianapi:*` keys), an atomic single-flight D1 refresh lock (`0024_indianapi_refresh_lock.sql`), automated post-NSE-close Cron (`15,20,25 10 * * 1-5` UTC = 15:45–15:55 IST Mon–Fri), a hard 75-credit safety floor, and circuit-breaker cooldowns.
- **Equal Public & Signed-In Read Access:** All visitors (logged-out guests and signed-in email/password users) can view the Global Dashboard, MCX INR cards, Nifty 50 snapshots, and run read-only default Nifty 50 Soul Scans strictly from D1 cache (zero per-user upstream IndianAPI calls) with `Cache-Control: public, max-age=60, s-maxage=300` and lightweight IP rate limiting. Personal mutations (saving scans, watchlists, portfolios, Graveyard, Community) remain strictly authenticated (HTTP `401` when logged out). No platform owner-only (`X2_OWNER_SUBJECT`) gate exists.
- **Honest External Limits (Unavailable on Current Plan):** NSE/BSE index endpoints (`/indices`), full OHLC candles, intraday intervals (`30m`/`1H`/`3H`/`6H`), and remote `/usage` credit balance are **unavailable** on the current IndianAPI plan. Unsupported indicators, indices, and timeframes fail closed honestly with zero fabricated prices. Billing, payments, and advertisements remain disabled.
## Repository Structure (Five Top-Level Folders)
All JavaScript/TypeScript application source, tests, build configuration, and dependencies live inside **`application/`** rather than the Git root:
```text
strategic-souls/
├── .github/                  # 1. CI workflows, composite setup action, scheduled monitor & issue templates
├── application/              # 2. Vinext / Next App Router / Cloudflare Worker project root
│   ├── app/                  #    Pages, layouts & /api/* route handlers (including /api/health)
│   ├── backend/              #    Auth, Worker middleware/security, engines, services, Python quant
│   ├── database/             #    Runtime Drizzle ORM SQLite schemas & D1 repositories
│   ├── frontend/             #    Workspace shell, feature modules, styles, client helpers
│   ├── public/               #    Static assets served at / (GVV logo, WOFF2 fonts, avatars, Earth textures)
│   ├── scripts/              #    Managed CI installer entrypoint (scripts/install-pnpm.sh)
│   ├── src/                  #    Canonical IndianAPI market-data adapter & Nifty 50 universe registry
│   ├── tests/                #    Unit & integration test suites (D1 SQLite)
│   └── tooling/              #    App-local build, local-preview & pnpm install runners
├── database/                 # 3. Canonical D1 SQL migrations (0000–0024)
├── documentation/            # 4. Authoritative architecture, setup, market data, rights, changelog & specs
├── operations/               # 5. Deployment/rollback runbooks, operational scripts & production monitoring
└── README.md                 # Sole root-level file; repository navigation entry
```
## Request & Execution Lifecycle
```mermaid
flowchart LR
  User["Browser Client"] -->|"HTTPS + __ss_session"| Worker["Cloudflare Worker<br/>application/backend/middleware/index.ts"]
  Worker -->|"Vinext App Router"| App["application/app/**"]
  App -->|"Auth / CSRF / Rights / Quota"| Backend["application/backend/auth & services"]
  Backend -->|"Parameterized Drizzle SQL"| D1["Cloudflare D1 'ss'<br/>(binding: DB)"]
  Backend -->|"Public Official Feeds"| Ref["ECB FX & US Treasury XML"]
  Backend -->|"Sole Exchange Provider"| IndianApi["IndianAPI (stock.indianapi.in)"]
```
## Five-Minute Developer Start
### 1. Prerequisites
- **Node.js** `>= 22.13.0` (CI runs Node `24`)
- **pnpm** `11.25.0` (`packageManager` in `application/package.json`)
- **Python + `uv`** (optional, for `application/backend/quant` pytest suite)
### 2. Install & Verify (from `application/`)
```powershell
cd application
corepack enable
pnpm install --frozen-lockfile   # Windows PowerShell with restricted execution policy: use pnpm.cmd
pnpm run verify
```
### 3. Build, Release Artifact, Layout & Secret Checks
```powershell
cd application
pnpm run build
node ../operations/scripts/check-production-release.mjs artifact
node ../operations/scripts/check-repo-layout.mjs
node ../operations/scripts/scan-secrets.mjs
node --test ../operations/scripts/check-repo-layout.test.mjs ../operations/monitoring/monitor.test.mjs
```
### 4. Local Compiled-Worker Preview & Optional Quant Tests
```powershell
cd application
pnpm run dev        # Applies database/migrations/* to .wrangler/local-preview -> http://127.0.0.1:5173
pnpm run test:quant # Optional Python quant tests via uv
```
### 5. Troubleshooting (Verified Setup Issues)
- **Windows PowerShell blocks `pnpm` (`UnauthorizedAccess` on `pnpm.ps1`):** Run `pnpm.cmd` instead of `pnpm` (e.g., `pnpm.cmd install --frozen-lockfile`, `pnpm.cmd run verify`).
- **Port conflict on `5173` or `8787` during `pnpm run dev`:** Override `SS_LOCAL_PREVIEW_PORT` and `SS_LOCAL_PREVIEW_WORKER_PORT` with two distinct ports in `1024–65535`.
- **Missing local build before `local:setup` / `local:serve`:** Run `pnpm run build` first (or use `pnpm run dev`, which builds automatically before applying local D1 migrations).
## Developer Task-to-Path Map
| Area / Task | Primary Implementation Paths |
| --- | --- |
| **Workspace Shell & Global Menu** | [`application/frontend/components/workspace/workspace.tsx`](application/frontend/components/workspace/workspace.tsx), [`global-menu.ts`](application/frontend/components/workspace/global-menu.ts), [`eclipse-intro.tsx`](application/frontend/components/workspace/eclipse-intro.tsx) |
| **Global Dashboard & Market Cards** | [`application/frontend/features/global/dashboard.tsx`](application/frontend/features/global/dashboard.tsx), [`market-grid.tsx`](application/frontend/features/global/market-grid.tsx), [`application/backend/services/market-data/nine-card-markets.ts`](application/backend/services/market-data/nine-card-markets.ts) |
| **Strategic Globe & Regional Map** | [`application/frontend/features/global/strategic-globe.tsx`](application/frontend/features/global/strategic-globe.tsx), [`globe-canvas.tsx`](application/frontend/features/global/globe-canvas.tsx), [`regional-map.tsx`](application/frontend/features/global/regional-map.tsx), [`application/backend/services/market-data/globe.ts`](application/backend/services/market-data/globe.ts) |
| **Economic Calendar & Market Vox** | [`application/frontend/features/global/economic-calendar.tsx`](application/frontend/features/global/economic-calendar.tsx), [`daily-pulse.tsx`](application/frontend/features/global/daily-pulse.tsx), [`application/backend/services/market-data/economic-calendar.ts`](application/backend/services/market-data/economic-calendar.ts), [`daily-pulse.ts`](application/backend/services/market-data/daily-pulse.ts) |
| **Portfolio & Watchlist** | [`application/frontend/features/global/portfolio-allocation.tsx`](application/frontend/features/global/portfolio-allocation.tsx), [`application/backend/engines/portfolio.ts`](application/backend/engines/portfolio.ts) |
| **Heatmap & Sector Explorer** | [`application/frontend/features/global/sector-explorer.tsx`](application/frontend/features/global/sector-explorer.tsx), [`application/backend/services/market-data/industry-heatmap.ts`](application/backend/services/market-data/industry-heatmap.ts), [`sectors-and-ecosystem.ts`](application/backend/services/market-data/sectors-and-ecosystem.ts) |
| **Soul Scan (Classic & Advanced)** | [`application/frontend/features/strategy/workspace.tsx`](application/frontend/features/strategy/workspace.tsx), [`scan-helpers.ts`](application/frontend/features/strategy/scan-helpers.ts), [`draw-canvas.tsx`](application/frontend/features/strategy/draw-canvas.tsx), [`application/backend/engines/scan.ts`](application/backend/engines/scan.ts) |
| **Formula Lab** | [`application/frontend/features/strategy/formula-lab.tsx`](application/frontend/features/strategy/formula-lab.tsx), [`application/backend/engines/math.ts`](application/backend/engines/math.ts), [`analytics.ts`](application/backend/engines/analytics.ts) |
| **Community (Soul Feed, Chats, Rooms)** | [`application/frontend/features/community/research-network-shell.tsx`](application/frontend/features/community/research-network-shell.tsx), [`social-workspace.tsx`](application/frontend/features/community/social-workspace.tsx), [`dashboard.tsx`](application/frontend/features/community/dashboard.tsx), [`application/backend/services/community/`](application/backend/services/community/) |
| **Profile & Settings** | [`application/frontend/features/account/settings-view.tsx`](application/frontend/features/account/settings-view.tsx), [`avatar-studio.tsx`](application/frontend/features/account/avatar-studio.tsx), [`application/backend/services/profile/`](application/backend/services/profile/) |
| **Authentication & Sessions** | [`application/frontend/features/auth/auth-panel.tsx`](application/frontend/features/auth/auth-panel.tsx), [`application/backend/auth/session.ts`](application/backend/auth/session.ts), [`application/backend/middleware/security.ts`](application/backend/middleware/security.ts) |
| **Market Data & Official References** | [`application/src/lib/marketData.ts`](application/src/lib/marketData.ts), [`application/src/lib/nifty50-universe.ts`](application/src/lib/nifty50-universe.ts), [`application/backend/services/market-data/official-references.ts`](application/backend/services/market-data/official-references.ts), [`providers.ts`](application/backend/services/market-data/providers.ts), [`data-service.ts`](application/backend/services/market-data/data-service.ts) |
| **API Routes & Health Endpoint** | [`application/app/api/`](application/app/api/), [`application/app/api/health/route.ts`](application/app/api/health/route.ts), [`application/backend/services/health.ts`](application/backend/services/health.ts) |
| **Database Schemas & Migrations** | Runtime Drizzle: [`application/database/`](application/database/) · Canonical SQL migrations: [`database/migrations/`](database/migrations/) · Guide: [`database/README.md`](database/README.md) |
| **Production Monitoring & Incidents** | [`operations/monitoring/monitor.mjs`](operations/monitoring/monitor.mjs), [`github-incidents.mjs`](operations/monitoring/github-incidents.mjs), [`.github/workflows/production-monitor.yml`](.github/workflows/production-monitor.yml), [`operations/monitoring/MONITORING_RUNBOOK.md`](operations/monitoring/MONITORING_RUNBOOK.md) |
| **Deployment & Rollback** | [`operations/deployment/DEPLOYMENT_RUNBOOK.md`](operations/deployment/DEPLOYMENT_RUNBOOK.md), [`operations/scripts/check-production-release.mjs`](operations/scripts/check-production-release.mjs) |
## Operational Status & GitHub Issues Incident Inbox
- **Live Production Target:** `https://strategic-souls.vishnukota20071005.workers.dev` (overridable via repository variable `SS_PRODUCTION_URL`).
- **Automated Probes:** [`.github/workflows/production-monitor.yml`](.github/workflows/production-monitor.yml) runs on a best-effort 15-minute schedule (`*/15 * * * *`) plus manual `workflow_dispatch` (including `dry_run`). It verifies homepage HTML & static assets, `/api/release` provenance, `/api/health` Worker + D1 readiness, `/api/market/public`, `/api/market/overview` rights gating, and fail-closed `/api/auth/session` + private route isolation.
- **Incident Inbox:** Confirmed outages open or update deduplicated **GitHub Issues** (`incident`, `production`, `automated`, `severity:*`) assigned to `GVVKOTA`, and auto-close only automation-owned issues after `2` consecutive verified recovery runs. See [`operations/monitoring/MONITORING_RUNBOOK.md`](operations/monitoring/MONITORING_RUNBOOK.md) for owner Watch/notification setup and explicit blind spots.
## Documentation & Governance Map
| Topic | Location |
| --- | --- |
| **Engineering Rules & Invariants** | [`application/AGENTS.md`](application/AGENTS.md) |
| **System Architecture & Design System** | [`documentation/ARCHITECTURE.md`](documentation/ARCHITECTURE.md) |
| **Local Development, Env & Tooling** | [`documentation/DEVELOPMENT.md`](documentation/DEVELOPMENT.md) |
| **Market Data & IndianAPI Architecture** | [`documentation/MARKET_DATA.md`](documentation/MARKET_DATA.md) |
| **Security, Legal Gates & Data Rights** | [`documentation/SECURITY_AND_DATA_RIGHTS.md`](documentation/SECURITY_AND_DATA_RIGHTS.md) |
| **Database Migrations & Recovery** | [`database/README.md`](database/README.md) |
| **Deployment & Rollback Runbook** | [`operations/deployment/DEPLOYMENT_RUNBOOK.md`](operations/deployment/DEPLOYMENT_RUNBOOK.md) |
| **Production Monitoring Runbook** | [`operations/monitoring/MONITORING_RUNBOOK.md`](operations/monitoring/MONITORING_RUNBOOK.md) |
| **Changelog** | [`documentation/CHANGELOG.md`](documentation/CHANGELOG.md) |
| **Provenance & Attribution** | [`documentation/SOURCE_PROVENANCE.json`](documentation/SOURCE_PROVENANCE.json), [`documentation/specs/GLOBE_ASSET_RIGHTS.md`](documentation/specs/GLOBE_ASSET_RIGHTS.md) |
## Environment Variables (Names Only — Never Commit Values)
No API keys or secrets are required for local keyless preview (`pnpm run dev`) or unit/integration tests (`pnpm run verify`). Local templates live at [`application/.env.example`](application/.env.example) and [`application/.dev.vars.example`](application/.dev.vars.example). Configure real secrets strictly inside Cloudflare Worker Encrypted Secrets or gitignored `application/.dev.vars`:
- **Required in Production Worker (Bindings & Vars):** `DB` (Cloudflare D1 binding), `CF_VERSION_METADATA`, `INDIA_API_HOST`, `MARKET_DATA_MODE` (`public_licensed`), `ENABLE_PUBLIC_EXCHANGE_QUOTES` (`true`)
- **Production Worker Secrets:** `INDIA_API_KEY`, plus optional `RESEND_API_KEY`, `SS_EMAIL_WEBHOOK_URL`, `SS_NEWS_API_KEY`, `UCDP_ACCESS_TOKEN` (no `X2_OWNER_SUBJECT` required — owner-only locks removed)
## Contributing & Licensing Notes
- Branch cleanly from `main`, keep runtime changes scoped under `application/`, additive D1 SQL migrations under `database/migrations/`, and verify `check-repo-layout.mjs`, `pnpm run verify`, `pnpm run build`, and `scan-secrets.mjs` before merging.
- No open-source repository license has been assigned by the owner; existing third-party notices remain preserved alongside their assets (`Space Grotesk`, `Inter`, `IBM Plex Mono` SIL OFL in `application/public/fonts/`, MapLibre GL notice in `application/public/data/maplibre-license.txt`, and NASA Blue/Black Marble historical imagery attribution).
