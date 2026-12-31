import { getAuthenticatedUser } from "../../../../backend/auth/session";
import { HttpError } from "../../../../backend/middleware/security";
import { database, rate } from "../../../../database/queries/repository";
import { summarizePortfolio, type Transaction } from "../../../../backend/engines/portfolio";
import { getPrivatePortfolioRiskReport } from "../../../../backend/services/market-data/phase5-edge-service";

export const dynamic = "force-dynamic";

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

/**
 * Strictly private Portfolio Risk endpoint (60D pairwise Pearson correlation +
 * Effective Independent Bets + educational Macro Stress Sliders).
 * Never exposed on public profile endpoints; always returns Cache-Control: private, no-store.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return Response.json(
        { error: "Sign in to view private portfolio risk analytics." },
        { status: 401, headers: PRIVATE_HEADERS },
      );
    }
    await rate(`${user.userId}:portfolio-risk`, 60, 60_000);
    const db = database();
    const url = new URL(request.url);
    const requestedPortfolioId = url.searchParams.get("portfolioId")?.trim() || null;

    const portfoliosRes = await db
      .prepare(
        `SELECT id, payload FROM x1_records
         WHERE subject = ? AND kind = 'portfolio' AND archived = 0
         ORDER BY created_at ASC`,
      )
      .bind(user.userId)
      .all<{ id: string; payload: string }>();

    const portfolios = portfoliosRes.results ?? [];
    const targetPortfolios = requestedPortfolioId
      ? portfolios.filter((p) => p.id === requestedPortfolioId)
      : portfolios;

    const holdings: { symbol: string; basis: number }[] = [];
    for (const p of targetPortfolios) {
      let currency = "INR";
      try {
        const parsed = JSON.parse(p.payload) as { currency?: string };
        if (parsed.currency) currency = parsed.currency;
      } catch {
        currency = "INR";
      }
      const txRes = await db
        .prepare(
          `SELECT payload FROM x1_effective_ledger
           WHERE subject = ? AND portfolio_id = ?
           ORDER BY json_extract(payload, '$.date'),
                    CAST(json_extract(payload, '$.ledgerSequence') AS INTEGER), id
           LIMIT 2000`,
        )
        .bind(user.userId, p.id)
        .all<{ payload: string }>();
      const txs = (txRes.results ?? [])
        .map((row) => {
          try {
            return JSON.parse(row.payload) as Transaction;
          } catch {
            return null;
          }
        })
        .filter((t): t is Transaction => t !== null);
      if (txs.length === 0) continue;
      const summary = summarizePortfolio(txs, currency);
      for (const h of summary.holdings) {
        if (h.quantity > 0 && h.basis > 0) {
          holdings.push({ symbol: h.symbol, basis: h.basis });
        }
      }
    }

    const report = await getPrivatePortfolioRiskReport(db, holdings);
    return Response.json(
      {
        ok: true,
        asOfUTC: new Date().toISOString(),
        ...report,
      },
      { status: 200, headers: PRIVATE_HEADERS },
    );
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 503;
    const message =
      err instanceof HttpError
        ? err.message
        : "Portfolio risk analytics unavailable.";
    return Response.json(
      { error: message },
      { status, headers: PRIVATE_HEADERS },
    );
  }
}
