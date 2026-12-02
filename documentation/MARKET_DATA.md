# Market Data Architecture, Setup & Capacity

Strategic Souls separates **keyless public reference feeds**, **owner-only private broker connectivity**, and **future commercially licensed public equities** with strict fail-closed server gates. Zero synthetic market prices are fabricated when an upstream provider is unconfigured or unentitled.

---

## 1. Current Keyless Capability vs. Gated Feeds

| Feed / Domain | Active Today? | Data Boundary | Storage & Cache |
| --- | --- | --- | --- |
| **ECB Daily FX (`ECB:*`, 13 pairs)** | **Yes (Keyless Public)** | Official published reference rates (`REFERENCE`); no invented OHLCV | 15-min shared D1 cache (`0020_official_reference_cache.sql`) |
| **US Treasury Yield Curve (`UST:*`)** | **Yes (Keyless Public)** | Official published daily par yields (`REFERENCE`) | 15-min shared D1 cache (`0020`) |
| **TradingView Embeds** | **Yes (User-Opt-In)** | Vendor-hosted human viewing widgets with visible attribution; no raw scraping | Client widget mount after consent |
| **Angel One SmartAPI (`NSE/BSE/MCX`)** | **Owner-Only Pilot** | Strict `X2_OWNER_SUBJECT` + `MARKET_DATA_ADAPTER` VPC; read-only endpoints only | Ephemeral process memory only (zero D1/disk persistence) |
| **Public NSE / Nifty 500 Daily Scan** | **Gated (`BLOCKED` externally)** | Requires a supported credential, verified shared-use rights and authorized Nifty 500 constituents | D1 `x78_*`, `x8_shared_history_snapshot`, `x2_providers` |
| **BSE / MCX / Intraday (`30m`/`1h`) Public** | **Gated** | Requires a supported mapping, native interval and active display or analysis grant | Explicit `UNAVAILABLE` / `INTRADAY_NOT_SUPPORTED` when unavailable |

---

## 2. Private Owner Broker Gateway (`Angel One SmartAPI` via VPC)

### Decision Summary (Loopback Adapter + Workers VPC)
Cloudflare Workers run on shared dynamic edge IPs, while Angel One SmartAPI enforces Static IPv4 policies and requires long-lived API Key/MPIN secrets. To avoid putting trading credentials on shared edge hosting or spoofing static IPs, the read-only adapter runs strictly on loopback `127.0.0.1:8791` on the owner's adapter host (`application/backend/services/market-data/angelone/`).

- **Credential Isolation:** `ANGELONE_API_KEY`, `ANGELONE_CLIENT_ID`, `ANGELONE_MPIN`, and optional `ANGELONE_TOTP_SECRET` stay strictly inside gitignored `application/.secrets/angelone.env` (Windows `icacls` / POSIX `0600` ACL). Session JWTs (`jwtToken`, `refreshToken`, `feedToken`) stay exclusively in adapter RAM until midnight IST reset.
- **Worker Access Control:** Cloudflare Worker stores only `X2_OWNER_SUBJECT` and `MARKET_ADAPTER_AUTH_TOKEN` (verified via constant-time comparison). Ordinary authenticated users receive `403 PUBLIC_LICENSE_REQUIRED`; when the adapter host sleeps, the main site remains online and owner quotes degrade cleanly to `503 ADAPTER_OFFLINE`.

### Local Windows Setup & Verification
Run from inside `application/` (or from repo root pointing at `operations/scripts/`):

```powershell
cd application
# 1. Enter credentials via concealed stdin (never echoes secrets)
pnpm run broker:setup

# 2. Terminal 1 — Start loopback read-only adapter (127.0.0.1:8791)
pnpm run broker:adapter

# 3. Terminal 2 — Start isolated Worker + D1 preview (http://127.0.0.1:5173)
pnpm run dev

# Optional: Read-only live NSE/BSE/MCX smoke probe
pnpm run broker:verify
```

**Remote Tunnel Mode:** Connect the production Worker (`strategic-souls`) through the named Cloudflare Tunnel (`strategic-souls-angelone`) / VPC binding (`MARKET_DATA_ADAPTER` UUID `01a2095b-f466-7c90-a813-4fad03735504`). Never run an unauthenticated `cloudflared` Quick Tunnel for production.

---

## 3. Shared Public Market Data & Capacity Model (`Nifty 500`)

### Shared history and capacity

The scheduled ingestion path reserves per-minute, daily and credit-window quota atomically in D1. Two isolated 501-member scans used completed snapshots and consumed zero upstream calls. Provider refresh demand is driven by authorized mappings, intervals, adapter batching and retries. It is separate from scan submissions. At the default 50 instruments per durable batch, a 501-member job requires up to 11 batches. Hosted completion times and D1 billing rows require measurement.

For a planning example on 2 December 2026, assume 10% daily active users, 40 Worker requests per active user per day, 5 ms average CPU time per request and two 501-member scans per active user per day. Use a 30-day month.

| Registered | Daily active | Worker requests per month | CPU ms per month | Logical snapshot lookups per day |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 100 | 120,000 | 600,000 | 100,200 |
| 10,000 | 1,000 | 1,200,000 | 6,000,000 | 1,002,000 |

These illustrative request and CPU totals are within the published Workers Standard $5/month base inclusions if the rest of the account stays within those inclusions. D1 charges depend on actual rows read and written, including index activity, and total storage. Additional plan usage, logging, availability of a provider contract and its fees are separate. The local health probe is not a concurrent scan test. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [D1 pricing and billable rows](https://developers.cloudflare.com/d1/platform/pricing/).

### One-key setup on the existing Worker

1. Select the supported adapter with the nonsecret Worker variable `MARKET_DATA_PROVIDER`. Match the contract and account setup to the adapter ID in the capability table. The Indian API adapter also requires its allowlisted account host in `INDIA_API_HOST`.
2. With rotation and deployment approval in place, add the encrypted `MARKET_DATA_API_KEY` binding on the existing `strategic-souls` Worker. For a separately staged key-only version, run `pnpm exec wrangler versions secret put MARKET_DATA_API_KEY --name strategic-souls` from `application/` and enter the value at Wrangler's prompt. Windows PowerShell can use `pnpm.cmd`. Review the Worker version and follow the [deployment runbook](../operations/deployment/DEPLOYMENT_RUNBOOK.md). [Cloudflare Worker secret setup](https://developers.cloudflare.com/workers/configuration/secrets/).
3. In owner Data Connections, save the approved provider mappings, datasets, expiry, quota and legally verified rights. Shared ingestion requires analysis, storage and derived-display rights. Raw shared charts and quotes also require display and redistribution. For Nifty 500, import the versioned constituent snapshot approved by its rights holder using `PUT /api/strategy/universe` through Data Connections.
4. Run the owner connection test. A successful response verifies the sampled API route and schema. Data Connections reports the binding and configured rights separately. Verify scheduled refresh, exact constituent coverage, and a designated ordinary-account scan. Check that a derived-only grant withholds raw chart candles and quotes.

Rotating a key on the same adapter changes only `MARKET_DATA_API_KEY`. Switching adapters uses a new provider variable and matching grant/mappings. A missing or malformed binding leaves the selected adapter unavailable. Legacy bindings stay usable for other independently mapped providers and for a documented legacy rollback. Key format never selects the adapter. Shared ingestion retries rejected authentication after a bounded cooldown. The owner connection test can clear an older authentication pause after a successful probe.

### Adapter and consumer capabilities in source

| Adapter | Implemented instrument and history capabilities | Separate capabilities and constraints |
| --- | --- | --- |
| `BHARATSTOCK` | NSE equities and documented dashboard indices, daily OHLC; equity volume and adjusted close when supplied | Exact mapping; verified credit window for shared history |
| `INDIANAPI` | NSE equity daily close and available volume | Company report periods with a separate fundamentals grant; verified credit window for shared history |
| `EODHD` | Configured NSE, BSE and Global mappings, daily OHLCV and supported 1h history | Configured equity fundamentals and news; intraday support varies by instrument |
| `TRUEDATA` | Configured NSE, BSE and MCX mappings, daily and supported 30m/1h history | Exact futures contract/expiry; current historical-service bearer token |
| ECB and US Treasury | Keyless official daily reference series | Separate publication source and availability |
| Owner private adapter | Account-scoped NSE, BSE and MCX search, read-only quotes and compatible history | Requires owner authorization, private gateway and a valid upstream session |

These capabilities describe code paths. Actual availability depends on the instrument, entitlement, publication schedule and compatible source fields. Completed 3h and 6h aggregates use eligible 1h candles. Nifty membership is imported with provenance and an expiry. No commercial adapter supplies constituent rights automatically.

| Consumer | Source and access rule |
| --- | --- |
| Global cards and asset charts | Official reference feeds or shared display-authorized snapshots. Commercial chart responses recheck rights on every request. |
| Watchlist quotes, industry and sector quotes | Licensed shared quotes use stored daily observations and require display and redistribution. |
| Soul Scan and Graveyard | Durable shared research uses D1 snapshots with analysis/storage/derived-display rights. Nifty daily coverage counts distinct authorized constituents and follows provider priority. Formula warmup, interval and per-instrument coverage are checked by the scan path. |
| Company reports and legacy asset research | Provider-specific dataset grants are checked at the service. Optional details appear when the source returns a valid result. |
| Calendar, news, portfolio and alerts | Calendar and keyless context sources keep their own publication contracts. Portfolio supports user-entered ledger data and available authorized references. Alerts require the supported licensed snapshot source. |

Production commercial acceptance requires a supported configured account, current written use/redistribution rights for each operation and, where applicable, separately approved constituent delivery. Test fixtures verify the controls with synthetic observations.
