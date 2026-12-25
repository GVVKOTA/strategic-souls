import { getExchangeSessionStatusPayload } from "../../../../backend/services/market-data/exchange-calendar";

export const dynamic = "force-dynamic";
const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export function GET(): Response {
  return Response.json(getExchangeSessionStatusPayload(), { status: 200, headers: HEADERS });
}
