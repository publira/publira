import { routeParamString } from "@publira/utils/route-params";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { z } from "zod";

import { buildRejectedSessionLoginPath } from "#lib/auth-session";
import { exportTooLargeHref } from "#lib/export-too-large";
import { exportRoyaltyStatementPreview } from "#lib/royalties";
import {
  exportUnavailableHref,
  openMonthHref,
  royaltyPeriodSchema,
} from "#lib/royalty-period";
import { getTenantForSession } from "#lib/tenant-detail";
import { isTenantIdFormat } from "#lib/tenant-id-format";

const exportPathSchema = z.object({
  period: routeParamString().pipe(royaltyPeriodSchema),
  tenantId: z.string().trim().refine(isTenantIdFormat),
});

const notFound = () => new NextResponse("Not Found", { status: 404 });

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

  const [tenant, preview] = await Promise.all([
    getTenantForSession(path.data.tenantId),
    exportRoyaltyStatementPreview(path.data.tenantId, path.data.period),
  ]);

  const monthHref = openMonthHref(path.data.period);

  if (
    (!tenant.ok && tenant.requiresSignIn) ||
    (!preview.ok && preview.reason === "signedOut")
  ) {
    redirect(await buildRejectedSessionLoginPath(monthHref));
  }

  if (!tenant.ok) {
    return notFound();
  }

  if (!preview.ok) {
    switch (preview.reason) {
      case "tooLarge": {
        return redirect(exportTooLargeHref(monthHref, preview.maxRows));
      }

      case "unavailable": {
        return redirect(exportUnavailableHref(path.data.period));
      }

      default: {
        return redirect(monthHref);
      }
    }
  }

  const fileName = `royalties-provisional-${tenant.tenant.publicId}-${path.data.period}.csv`;

  return new NextResponse(preview.csv, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Content-Type": "text/csv; charset=utf-8",
    },
  });
};
