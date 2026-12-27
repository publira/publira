import { parseRouteParams } from "@publira/utils/route-params";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { openGraphCardResponse } from "#lib/open-graph-card";
import { tagSlugSchema } from "#lib/tag-slug";

const paramsSchema = z.object({ tag_slug: tagSlugSchema });

export const GET = async (
  _request: NextRequest,
  { params }: RouteContext<"/[tenant_id]/[locale]/og/tags/[tag_slug]">
) => {
  const segments = await params;
  const parsed = parseRouteParams(paramsSchema, segments);

  return openGraphCardResponse(
    segments,
    parsed && { kind: "tag", tagSlug: parsed.tag_slug }
  );
};
