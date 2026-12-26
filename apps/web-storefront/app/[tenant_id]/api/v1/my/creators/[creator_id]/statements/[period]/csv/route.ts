import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { z } from "zod";

import { tenantIdSchema } from "#lib/auth-input";
import {
  requirePublicSession,
  withPublicSessionReauth,
} from "#lib/auth-session";
import {
  creatorIdParamSchema,
  creatorStatementHref,
  periodParamSchema,
} from "#lib/creator-page-paths";
import { getMyCreatorStatementExport } from "#lib/creator-pages";
import { attachmentResponse, downloadLocale } from "#lib/download";
import { downloadFailedHref } from "#lib/download-failed";
import { tenantLocalePath } from "#lib/tenant-locale-path";

import { renderStatementCsv } from "./_lib/statement-csv";

const pathSchema = z.object({
  creator_id: creatorIdParamSchema,
  period: periodParamSchema,
  tenant_id: tenantIdSchema,
});

const notFound = () => new NextResponse("Not Found", { status: 404 });

/**
 * Every line of a closed month that credits the signed-in reader's Author, as
 * a CSV attachment linked from that month's statement.
 *
 * A reader who has to sign in or agree to the tenant's terms first comes back
 * to the statement rather than to a download, as the purchase history does.
 * An Author the account is not linked to, a month not closed, and a tenant
 * that shows no Author pages or hides their sales are all not found. A month
 * whose lines could not be read to the end sends the reader back to the
 * statement, which says the download failed.
 */
export const GET = async (
  request: Request,
  {
    params,
  }: RouteContext<"/[tenant_id]/api/v1/my/creators/[creator_id]/statements/[period]/csv">
) => {
  const path = pathSchema.safeParse(await params);

  if (!path.success) {
    return notFound();
  }

  const { creator_id: creatorId, period, tenant_id: tenantId } = path.data;
  const locale = await downloadLocale(request, tenantId);
  const returnTo = creatorStatementHref(creatorId, period);

  const accessToken = await requirePublicSession(locale, returnTo, tenantId);

  const statement = await withPublicSessionReauth(
    locale,
    returnTo,
    () =>
      getMyCreatorStatementExport(tenantId, accessToken, { creatorId, period }),
    tenantId
  );

  if (!statement.ok) {
    if (statement.reason === "missing") {
      return notFound();
    }

    redirect(
      await tenantLocalePath(tenantId, locale, downloadFailedHref(returnTo))
    );
  }

  return attachmentResponse(renderStatementCsv(statement.value), {
    contentType: "text/csv; charset=utf-8",
    fileName: `royalties-${statement.value.creator.publicId}-${period}.csv`,
  });
};
