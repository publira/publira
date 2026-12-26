import { searchParamDate } from "@publira/utils/search-params";
import { z } from "zod";

import { exportPurchases, purchasesHref } from "#lib/payment-reconciliation";

import {
  csvDownloadResponse,
  notFound,
  searchParamsOf,
  tenantIdSchema,
} from "../../_lib/csv-download";

/**
 * Both dates are required: the screen's link always spells out the period it
 * resolved, and a default resolved here could fall on other days than that.
 */
const exportQuerySchema = z.object({
  from: searchParamDate(),
  to: searchParamDate(),
});

/**
 * The purchases and refunds of a period as a CSV attachment, which the API
 * records in the audit log.
 */
export const GET = async (
  request: Request,
  { params }: RouteContext<"/[tenant_id]/api/v1/purchases/csv">
) => {
  const { tenant_id } = await params;
  const tenantId = tenantIdSchema.safeParse(tenant_id);
  const query = exportQuerySchema.safeParse(searchParamsOf(request));

  if (!(tenantId.success && query.success)) {
    return notFound();
  }

  const period = { endDate: query.data.to, startDate: query.data.from };

  return csvDownloadResponse({
    file: exportPurchases(tenantId.data, period),
    // `--` separates the two ends of an ISO 8601 interval where `/` cannot go.
    fileName: (tenantPublicId) =>
      `purchases-${tenantPublicId}-${period.startDate}--${period.endDate}.csv`,
    returnHref: purchasesHref(period),
    tenantId: tenantId.data,
  });
};
