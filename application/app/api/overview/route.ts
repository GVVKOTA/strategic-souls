import { GET as marketOverviewGet } from "../market/overview/route";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return marketOverviewGet(request);
}
