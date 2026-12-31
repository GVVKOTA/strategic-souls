import {
  buildPublicCacheHeaders,
  withPublicEdgeCache,
} from "../../../../backend/middleware/edge-cache";
import {
  CLASSIC_50_PRESETS,
  CLASSIC_CATEGORY_COUNTS,
  CLASSIC_PRESET_CATEGORIES,
} from "../../../../backend/services/research/classic-presets";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return await withPublicEdgeCache(
    request,
    { tags: ["eod-market", "presets"], isPrivate: false },
    async () =>
      Response.json(
        {
          total: CLASSIC_50_PRESETS.length,
          categories: CLASSIC_PRESET_CATEGORIES,
          categoryCounts: CLASSIC_CATEGORY_COUNTS,
          presets: CLASSIC_50_PRESETS,
        },
        {
          status: 200,
          headers: buildPublicCacheHeaders(["eod-market", "presets"]),
        },
      ),
  );
}
