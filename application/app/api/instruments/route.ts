import { GET as marketInstrumentsGet } from "../market/instruments/route";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return marketInstrumentsGet(request);
}
