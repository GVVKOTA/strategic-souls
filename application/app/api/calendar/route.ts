import { GET as calendarEventsGet } from "./events/route";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return calendarEventsGet(request);
}
