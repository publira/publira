import { parseRouteParams } from "@publira/utils/route-params";
import type { NextRequest } from "next/server";

import { openGraphCardResponse } from "#lib/open-graph-card";

import { tagDetailParamsSchema } from "../../../(site)/tags/[tag_slug]/_lib/search-params";

export const GET = async (
  _request: NextRequest,
  { params }: RouteContext<"/[tenant_id]/[locale]/og/tags/[tag_slug]">
) => {
  const segments = await params;
  const parsed = parseRouteParams(tagDetailParamsSchema, segments);

  return openGraphCardResponse(
    segments,
    parsed && { kind: "tag", tagSlug: parsed.tag_slug }
  );
};
