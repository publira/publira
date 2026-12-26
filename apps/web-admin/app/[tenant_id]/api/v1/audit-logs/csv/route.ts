import {
  searchParamDate,
  searchParamString,
} from "@publira/utils/search-params";
import { z } from "zod";

import { auditLogsHref, exportAuditLogs } from "#lib/audit";

import {
  csvDownloadResponse,
  notFound,
  searchParamsOf,
  tenantIdSchema,
} from "../../_lib/csv-download";

/**
 * Both dates are required: the screen's link always spells out the period it
 * resolved, and a default resolved here could fall on other days than that.
 * A filter the link leaves out is absent rather than empty, so an empty one is
 * refused instead of quietly widening the file.
 */
const exportQuerySchema = z.object({
  action: searchParamString().optional(),
  actor: searchParamString().optional(),
  actor_public_id: searchParamString().optional(),
  from: searchParamDate(),
  to: searchParamDate(),
});

/**
 * The audit log over a period, narrowed by the list's filters, as a CSV
 * attachment.
 */
export const GET = async (
  request: Request,
  { params }: RouteContext<"/[tenant_id]/api/v1/audit-logs/csv">
) => {
  const { tenant_id } = await params;
  const tenantId = tenantIdSchema.safeParse(tenant_id);
  const query = exportQuerySchema.safeParse(searchParamsOf(request));

  if (!(tenantId.success && query.success)) {
    return notFound();
  }

  const exported = {
    action: query.data.action ?? "",
    actor: query.data.actor ?? "",
    actorPublicId: query.data.actor_public_id ?? "",
    end: query.data.to,
    start: query.data.from,
  };

  return csvDownloadResponse({
    file: exportAuditLogs(tenantId.data, exported),
    // `--` separates the two ends of an ISO 8601 interval where `/` cannot go.
    fileName: (tenantPublicId) =>
      `audit-log-${tenantPublicId}-${exported.start}--${exported.end}.csv`,
    returnHref: auditLogsHref(exported),
    tenantId: tenantId.data,
  });
};
