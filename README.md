# Strategic Souls X 1.0

Strategic Souls is a market research workspace from Global Vertex Vectors. Explore market data, screen a hypothesis with Soul Scan, and save the evidence for later review.

**X 1.0** is the README label. [Runtime metadata](application/backend/services/release-meta.ts) identifies the workspace as X 3.0. The [application package](application/package.json) remains at 3.1.0.

## Capabilities and limits

- **Explore.** The Global dashboard combines a watchlist, a manual portfolio, an economic calendar and an interactive globe. NASA imagery is historical. Reference feeds include ECB exchange rates and US Treasury yields.
- **Screen.** Classic presets and Advanced rules use the same [scan engine](application/backend/engines/scan.ts). Default Nifty 50 previews use cached data. Check the source date before interpreting a result. Missing intraday or OHLC data limits which indicators can run.
- **Collaborate.** Sign in to save personal work and participate in the research network. Community network responses use `private, no-store`, including guest feed reads.
- **Data access.** IndianAPI refreshes require provider credentials. [Access rules](application/src/lib/marketData.ts) distinguish disabled, private and licensed public modes. A local preview cannot establish production coverage or redistribution rights. Billing and live order execution are disabled.

Before editing, read the [engineering rules](application/AGENTS.md) and [security and data rights guide](documentation/SECURITY_AND_DATA_RIGHTS.md).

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

## Local setup and verification

Start at the repository root. Stay in `application/` after the first command.

### 1. Prerequisites

- **Node.js** `>= 22.13.0` (CI runs Node `24`)
- **pnpm** `11.25.0` (`packageManager` in `application/package.json`)
- **Python + `uv`** (optional, for `application/backend/quant` pytest suite)

### 2. Install and verify

```powershell
cd application
pnpm install --frozen-lockfile   # Windows PowerShell with restricted execution policy: use pnpm.cmd
pnpm run verify
```

### 3. Build, Release Artifact, Layout & Secret Checks

```powershell
pnpm run build
node ../operations/scripts/check-repo-layout.mjs
node ../operations/scripts/scan-secrets.mjs
node --test ../operations/scripts/check-repo-layout.test.mjs ../operations/monitoring/monitor.test.mjs
```

For release verification, build from a clean checkout and run `node ../operations/scripts/check-production-release.mjs artifact`. This check rejects uncommitted edits.

### 4. Optional quant tests and local preview

Open `http://127.0.0.1:5173` once the Worker starts. The preview uses isolated D1 state under `.wrangler/local-preview`. Stop it with Ctrl+C.

```powershell
pnpm run test:quant # Optional Python tests, requires uv
pnpm run dev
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
| **Heatmap & Sector Explorer** | [`application/frontend/features/global/sector-explorer.tsx`](application/frontend/features/global/sector-explorer.tsx), [`sectors-and-ecosystem.ts`](application/backend/services/market-data/sectors-and-ecosystem.ts) |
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
