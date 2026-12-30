import { getAuthenticatedUser } from "../../../../backend/auth/session";
import {
  body,
  HttpError,
  protectMutation,
} from "../../../../backend/middleware/security";
import {
  DEFAULT_NINE_CARD_IDS,
  getMarketOverviewPayload,
  getUserMarketLayout,
  saveUserMarketLayout,
} from "../../../../backend/services/market-data/nine-card-markets";
import { rate } from "../../../../database/queries/repository";
export const dynamic = "force-dynamic";
export async function GET(request: Request): Promise<Response> {
  const startedAt = Date.now();
  try {
    const params = new URL(request.url).searchParams;
    const layoutOnly = params.get("layoutOnly") === "1";
    const cacheOnlyParam = params.get("source") === "public-cache";
    const user = cacheOnlyParam ? null : await getAuthenticatedUser(request).catch(() => null);
    if (layoutOnly) {
      const layout = await getUserMarketLayout(user?.userId ?? null);
      return Response.json(
        {
          asOf: new Date().toISOString(),
          layout,
          cards: [],
          disclosure: "Dashboard market displays are powered by official TradingView widgets (0 exchange API credits).",
        },
        {
          headers: {
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    }
    // Strict D1-only reads: public & user overview loads never trigger upstream IndianAPI calls.
    const payload = await getMarketOverviewPayload(user?.userId ?? null, undefined, true);
    return Response.json(payload, {
      headers: {
        "Cache-Control": user ? "private, no-store" : "public, max-age=60, s-maxage=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 503;
    const ray = request.headers.get("cf-ray");
    const requestId = ray && /^[\da-f]{16}-[A-Z]{3}$/i.test(ray) ? ray : crypto.randomUUID();
    console.warn({ event: "market_overview_unavailable", route: "/api/market/overview",
      requestId, status, errorClass: err instanceof HttpError ? "HttpError" : "UnexpectedError",
      durationMs: Date.now() - startedAt });
    return Response.json(
      {
        code: "MARKET_OVERVIEW_UNAVAILABLE",
        error:
          err instanceof HttpError
            ? err.message
            : "Market overview is temporarily unavailable.",
        retryable: true,
        requestId,
      },
      {
        status,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      throw new HttpError(401, "Sign in to save your customized 8-card market grid.");
    }
    protectMutation(request, 8192);
    await rate(`market-layout:${user.userId}`, 20, 60_000);
    const input = await body(request, 8192);
    const ids =
      input.action === "reset" ? [...DEFAULT_NINE_CARD_IDS] : input.ids;
    const expectedVersion = Number(input.expectedVersion ?? input.version ?? 0);
    const layout = await saveUserMarketLayout(user.userId, expectedVersion, ids);
    if (input.layoutOnly === true) {
      return Response.json(
        { ok: true, layout, cards: [], asOf: new Date().toISOString() },
        {
          headers: {
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    }
    const overview = await getMarketOverviewPayload(user.userId);
    return Response.json(
      { ok: true, layout, cards: overview.cards, asOf: overview.asOf },
      {
        headers: {
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  } catch (err) {
    return Response.json(
      {
        code: err instanceof HttpError && err.status === 409 ? "LAYOUT_VERSION_CONFLICT" : "LAYOUT_SAVE_FAILED",
        error:
          err instanceof HttpError
            ? err.message
            : "Could not save market grid layout. Retry safely.",
        retryable: !(err instanceof HttpError && err.status === 400),
      },
      {
        status: err instanceof HttpError ? err.status : 503,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}
