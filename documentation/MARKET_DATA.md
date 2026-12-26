# Market Data Architecture — IndianAPI + Official Public References
Strategic Souls separates **keyless official public reference feeds** from **IndianAPI exchange market data** with strict fail-closed server gates, provider-scoped D1 cache keys (`indianapi:*`), and zero fabricated prices.

## 1. Active Data Providers & Exact Verified Capabilities
| Provider / Domain | Auth / Env | Active Capabilities | Honest Limitations on Current Plan | Storage & Cache |
| --- | --- | --- | --- | --- |
| **IndianAPI (`stock.indianapi.in`)** | `INDIA_API_KEY` (Worker secret) + `INDIA_API_HOST` | Canonical **Nifty 50** (50 NSE stocks) daily **Close + Volume** (`/historical_data`), live NSE/BSE equity quotes (`/stock`), live MCX INR commodities (`/commodities`: `MCX:GOLD`, `MCX:SILVER`, `MCX:CRUDEOIL` in 1 call) | **No OHLC** (`open/high/low = null`), **no intraday bars** (`30m`/`1H`/`3H`/`6H` disabled), **no `/indices`** (HTTP 404 — NIFTY 50, SENSEX, BANK NIFTY, Nifty Midcap Select unavailable), **no `/usage`** endpoint (HTTP 404); 500-credit free budget tracked in D1 | D1 `market_data_cache` (`indianapi:*` keys only) + `indianapi_usage_state` (`0023`) + `indianapi_refresh_lock` (`0024`) + single-row packed shards (`indianapi:nifty50_pack_{short|full}:0`) |
| **ECB Daily FX (`ECB:*`, 13 pairs)** | Keyless public | Official published daily reference rates (`REFERENCE`) | Daily close reference only; no intraday or OHLCV | 15-min shared D1 cache (`0020_official_reference_cache.sql`) |
| **US Treasury Yields (`UST:*`)** | Keyless public | Official published daily par yields (`REFERENCE`) | Daily yield reference only | 15-min shared D1 cache (`0020`) |
| **USGS & NASA EONET** | Keyless public | M4.5+ earthquakes & open natural hazard events | Public geospatial context | Bounded Worker cache |
| **TradingView Embeds** | User opt-in | Human-viewing display charts only | Never scraped for scans, alerts, or portfolio math | Client widget mount after consent |

## 2. Quota Protection, Automated Daily Cron & Global Lock (`0023`, `0024`)
- **Automated Post-Close Refresh:** Cloudflare Cron Triggers run staggered post-NSE-close waves (`15,20,25 10 * * 1-5` UTC = 15:45–15:55 IST Mon–Fri) plus housekeeping (`*/15 * * * *`) and daily reset (`30 18 * * *`). Each wave stays safely under 25 subrequests.
- **Atomic Global D1 Lock (`indianapi_refresh_lock`):** Prevents concurrent isolates from issuing duplicate upstream batches during first-boot (`0/50`) or stale (`>24h`) hydration.
- **Strict Cache-Only Read Path:** All public and signed-in quote, candle, overview, search, and Soul Scan requests read strictly from D1 (`cacheOnly: true`) and **never** trigger per-user upstream IndianAPI calls.
- **Persistent Credit Floor & Circuit Breaker (`indianapi_usage_state`):** Tracks `calls_made`, `plan_credit_budget` (default `500`), and a **hard `75`-credit safety floor** blocking **both** background warm and interactive calls once reached, plus immediate cooldown on HTTP `429`, `402`, or `403`.
- **Single-flight deduplication** collapses concurrent requests for the same instrument into a single outbound IndianAPI call.
- **Holiday-aware cron throttling** uses `exchange-calendar.ts` (`isNseTradingDay`) to skip scheduled refresh batches on NSE weekends and holidays once populated.
- **Strict cache lineage isolation:** Only `indianapi:*` cache keys carrying `{ provider: "indianapi", fetchedAt, latestBarDate, barCount, hasVolume, hasOhlc: false }` are read. Legacy unattributed D1 rows are strictly ignored.

## 3. Equal Public Access, Edge Caching & Honest Limits
- Default runtime configuration is `MARKET_DATA_MODE=public_licensed` and `ENABLE_PUBLIC_EXCHANGE_QUOTES=true` with zero platform owner-only (`X2_OWNER_SUBJECT`) restrictions.
- Logged-out guests and signed-in email/password users share equal read-only access to the Global Dashboard, MCX INR commodities, Nifty 50 snapshots, and default read-only Nifty 50 Soul Scans (zero DB mutations for guests).
- Public read GET routes emit `Cache-Control: public, max-age=60, s-maxage=300` and apply lightweight in-isolate IP rate limiting (`120 req/min/IP` -> HTTP `429` + `Retry-After: 60`) to protect D1 row-read quotas.
- Explicit `MARKET_DATA_MODE=private` + `ENABLE_PUBLIC_EXCHANGE_QUOTES=false` overrides continue to fail closed cleanly if ever configured.
- OHLC-requiring rules (`ATR`, `ADX`, `Stochastic`, `Supertrend`, `MFI`, `open`, `high`, `low`) return `UNKNOWN` with `"Requires OHLC data"` rather than synthesizing candles from close prices.
- Signal Strength Scores cleanly re-normalize remaining weights when volume is unavailable (`Vol: N/A`) without producing `NaN`.

## 4. Secret Configuration (Names Only)
Configure production secrets exclusively in Cloudflare Worker Encrypted Secrets (`Workers & Pages -> strategic-souls -> Settings -> Variables and Secrets`):
- `INDIA_API_KEY` — sole active exchange provider API key (sent in `X-Api-Key` header; never logged or exposed to browser bundles).
- Non-secret vars tracked in `application/vite.config.ts`: `INDIA_API_HOST=stock.indianapi.in`, `MARKET_DATA_MODE=public_licensed`, `ENABLE_PUBLIC_EXCHANGE_QUOTES=true`.
