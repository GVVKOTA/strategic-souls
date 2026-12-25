# Market Data Architecture — IndianAPI + Official Public References
Strategic Souls separates **keyless official public reference feeds** from **IndianAPI exchange market data** with strict fail-closed server gates, provider-scoped D1 cache keys (`indianapi:*`), and zero fabricated prices.

## 1. Active Data Providers & Exact Verified Capabilities
| Provider / Domain | Auth / Env | Active Capabilities | Honest Limitations on Current Plan | Storage & Cache |
| --- | --- | --- | --- | --- |
| **IndianAPI (`stock.indianapi.in`)** | `INDIA_API_KEY` (Worker secret) + `INDIA_API_HOST` | NSE Nifty 500 daily **Close + Volume** (`/historical_data`), live NSE/BSE equity quotes (`/stock`), live MCX INR commodities (`/commodities`: `MCX:GOLD`, `MCX:SILVER`, `MCX:CRUDEOIL` in 1 call) | **No OHLC** (`open/high/low = null`), **no intraday bars** (`30m`/`1H`/`3H`/`6H` disabled), **no `/indices`** (HTTP 404 — NIFTY 50, SENSEX, BANK NIFTY, Nifty Midcap Select unavailable), **no `/usage`** endpoint (HTTP 404); 500-credit free budget tracked in D1 | D1 `market_data_cache` (`indianapi:*` keys only) + `indianapi_usage_state` (`0023`) + compact 3-tuple packed shards (`indianapi:nifty500_pack_*`) |
| **ECB Daily FX (`ECB:*`, 13 pairs)** | Keyless public | Official published daily reference rates (`REFERENCE`) | Daily close reference only; no intraday or OHLCV | 15-min shared D1 cache (`0020_official_reference_cache.sql`) |
| **US Treasury Yields (`UST:*`)** | Keyless public | Official published daily par yields (`REFERENCE`) | Daily yield reference only | 15-min shared D1 cache (`0020`) |
| **USGS & NASA EONET** | Keyless public | M4.5+ earthquakes & open natural hazard events | Public geospatial context | Bounded Worker cache |
| **TradingView Embeds** | User opt-in | Human-viewing display charts only | Never scraped for scans, alerts, or portfolio math | Client widget mount after consent |

## 2. Quota Protection, Safety Floor & Circuit Breaker (`0023_indianapi_usage_state.sql`)
- **Single-flight deduplication** collapses concurrent requests for the same instrument into a single outbound IndianAPI call.
- **Persistent credit accounting** in D1 (`indianapi_usage_state`) tracks `calls_made`, `plan_credit_budget` (default `500`), and `safety_floor_remaining` (default `75` reserved for interactive reads).
- **Automatic circuit breaker** immediately trips a bounded cooldown window on HTTP `429`, `402`, or `403`, serving stale `indianapi:*` cached data cleanly with zero retry storms.
- **Holiday-aware cron throttling** uses `exchange-calendar.ts` (`isNseTradingDay`) to skip scheduled Nifty 500 warm batches on NSE weekends and holidays.
- **Strict cache lineage isolation:** Only `indianapi:*` cache keys carrying `{ provider: "indianapi", fetchedAt, latestBarDate, barCount, hasVolume, hasOhlc: false }` are read. Legacy unattributed D1 rows are strictly ignored.

## 3. Rights & Redistribution Gating
- `MARKET_DATA_MODE=private` and `ENABLE_PUBLIC_EXCHANGE_QUOTES=false` keep unauthenticated guest views limited to official keyless references (`ECB:*`, `UST:*`, USGS, NASA EONET).
- Signed-in users access cached IndianAPI MCX INR commodities, NSE stock charts (`Daily Close` line/area), and Daily (`1D`) Nifty 500 Soul Scans.
- OHLC-requiring rules (`ATR`, `ADX`, `Stochastic`, `Supertrend`, `MFI`, `open`, `high`, `low`) return `UNKNOWN` with `"Requires OHLC data"` rather than synthesizing candles from close prices.
- Signal Strength Scores cleanly re-normalize remaining weights when volume is unavailable (`Vol: N/A`) without producing `NaN`.

## 4. Secret Configuration (Names Only)
Configure production secrets exclusively in Cloudflare Worker Encrypted Secrets (`Workers & Pages -> strategic-souls -> Settings -> Variables and Secrets`):
- `INDIA_API_KEY` — sole active exchange provider API key (sent in `X-Api-Key` header; never logged or exposed to browser bundles).
- `X2_OWNER_SUBJECT` — verified owner account ID for owner-only `POST /api/strategy/universe` (`warm-nifty500`, `rebuild-packs`, `check-usage`).
- Non-secret vars tracked in `application/vite.config.ts`: `INDIA_API_HOST=stock.indianapi.in`, `MARKET_DATA_MODE=private`, `ENABLE_PUBLIC_EXCHANGE_QUOTES=false`.
