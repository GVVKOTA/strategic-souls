declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    CF_VERSION_METADATA?: WorkerVersionMetadata;
    BUCKET?: R2Bucket;
    MEDIA_BUCKET?: R2Bucket;
    CF_ZONE_ID?: string;
    CF_CACHE_PURGE_TOKEN?: string;
    /** Sole exchange market-data API secret (IndianAPI, server-only). */
    INDIA_API_KEY?: string;
    /** IndianAPI plan hostname (default: stock.indianapi.in). */
    INDIA_API_HOST?: string;
    /** Optional configured credit budget & safety floor for quota-aware warming. */
    INDIANAPI_CREDIT_BUDGET?: string;
    INDIANAPI_CREDIT_SAFETY_FLOOR?: string;
    /** Market data access posture: "public_licensed" (default, equal read-only access) or "private". */
    MARKET_DATA_MODE?: string;
    /** Public guest exchange quote flag ("true" for equal cached Nifty 50 & MCX read-only access). */
    ENABLE_PUBLIC_EXCHANGE_QUOTES?: string;
    /** Transactional security email delivery (password reset & email verification). */
    RESEND_API_KEY?: string;
    SS_EMAIL_FROM?: string;
    SS_EMAIL_WEBHOOK_URL?: string;
    SS_EMAIL_WEBHOOK_TOKEN?: string;
    /** Optional news & conflict intelligence credentials (server-only). */
    SS_NEWS_API_KEY?: string;
    /** Google OAuth 2.0 + PKCE credentials (server-only secrets — NEVER commit or put in [vars]). */
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    GOOGLE_REDIRECT_URI?: string;
  }
}
