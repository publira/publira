import { routeParamString } from "@publira/utils/route-params";
import { z } from "zod";

import { exportRoyaltyStatement } from "#lib/royalties";
import { royaltyPeriodSchema } from "#lib/royalty-period";

import {
  csvDownloadResponse,
  notFound,
  tenantIdSchema,
} from "../../../../_lib/csv-download";

const exportPathSchema = z.object({
  period: routeParamString().pipe(royaltyPeriodSchema),
  tenantId: tenantIdSchema,
});

/**
 * A closed month's statement as a CSV attachment. One with more lines than a
 * file may returns to the statement, whichever screen the download was on: it
 * cannot be narrowed, and its lines are read there a page at a time.
 */
export const GET = async (
  _request: Request,
  {
    params,
  }: RouteContext<"/[tenant_id]/api/v1/royalties/statements/[period]/csv">
) => {
  const { period, tenant_id } = await params;
  const path = exportPathSchema.safeParse({ period, tenantId: tenant_id });

  if (!path.success) {
    return notFound();
  }

  return csvDownloadResponse({
    file: exportRoyaltyStatement(path.data.tenantId, path.data.period),
    fileName: (tenantPublicId) =>
      `royalties-${tenantPublicId}-${path.data.period}.csv`,
    returnHref: `/royalties/statements/${path.data.period}`,
    tenantId: path.data.tenantId,
  });
};
