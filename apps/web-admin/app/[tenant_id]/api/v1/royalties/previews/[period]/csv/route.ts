import { routeParamString } from "@publira/utils/route-params";
import { z } from "zod";

import { exportRoyaltyStatementPreview } from "#lib/royalties";
import {
  exportUnavailableHref,
  openMonthHref,
  royaltyPeriodSchema,
} from "#lib/royalty-period";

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
 * A month that is not closed as a CSV attachment. The file is what the
 * statement would hold if the month were closed now, so only its name says that
 * it is provisional.
 *
 * Every refusal returns to the open month, which says what it was: a month
 * closed since the screen was read shows there as closed, with the way to its
 * statement.
 */
export const GET = async (
  _request: Request,
  {
    params,
  }: RouteContext<"/[tenant_id]/api/v1/royalties/previews/[period]/csv">
) => {
  const { period, tenant_id } = await params;
  const path = exportPathSchema.safeParse({ period, tenantId: tenant_id });

  if (!path.success) {
    return notFound();
  }

  const monthHref = openMonthHref(path.data.period);

  return csvDownloadResponse({
    file: exportRoyaltyStatementPreview(path.data.tenantId, path.data.period),
    fileName: (tenantPublicId) =>
      `royalties-provisional-${tenantPublicId}-${path.data.period}.csv`,
    refusedHref: (reason) =>
      reason === "unavailable"
        ? exportUnavailableHref(path.data.period)
        : monthHref,
    returnHref: monthHref,
    tenantId: path.data.tenantId,
  });
};
