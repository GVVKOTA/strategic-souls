declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    CF_VERSION_METADATA?: WorkerVersionMetadata;
    BUCKET?: R2Bucket;
    /** Workspace owner subject identifier for owner-scoped cache administration. */
    X2_OWNER_SUBJECT?: string;
    /** Sole exchange market-data API secret (IndianAPI, server-only). */
    INDIA_API_KEY?: string;
    /** IndianAPI plan hostname (default: stock.indianapi.in). */
    INDIA_API_HOST?: string;
    /** Optional configured credit budget & safety floor for quota-aware warming. */
    INDIANAPI_CREDIT_BUDGET?: string;
    INDIANAPI_CREDIT_SAFETY_FLOOR?: string;
    /** Market data access posture: "private" (default, authenticated) or "public_licensed". */
    MARKET_DATA_MODE?: string;
    /** Explicit public guest exchange quote flag (keep "false" until redistribution rights verified). */
    ENABLE_PUBLIC_EXCHANGE_QUOTES?: string;
    /** Transactional security email delivery (password reset & email verification). */
    RESEND_API_KEY?: string;
    SS_EMAIL_FROM?: string;
    SS_EMAIL_WEBHOOK_URL?: string;
    SS_EMAIL_WEBHOOK_TOKEN?: string;
    /** Optional news & conflict intelligence credentials (server-only). */
    SS_NEWS_API_KEY?: string;
  }
}
