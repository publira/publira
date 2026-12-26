import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { z } from "zod";

import { buildRejectedSessionLoginPath } from "#lib/auth-session";
import { exportTooLargeHref } from "#lib/export-too-large";
import { getTenantForSession } from "#lib/tenant-detail";
import { isTenantIdFormat } from "#lib/tenant-id-format";

export const tenantIdSchema = z.string().trim().refine(isTenantIdFormat);

export const notFound = () => new NextResponse("Not Found", { status: 404 });

/** The request's query as the plain record the search-param schemas read. */
export const searchParamsOf = (request: Request): Record<string, string> =>
  Object.fromEntries(new URL(request.url).searchParams);

/** Why an export was refused, beyond a rejected session and its size. */
type CsvRefusal = "missing" | "refused" | "unavailable";

type CsvExport =
  | { csv: Uint8Array<ArrayBuffer>; ok: true }
  | { ok: false; reason: CsvRefusal | "signedOut" }
  | { maxRows: number; ok: false; reason: "tooLarge" };

interface CsvDownload {
  /** The export, already under way, so that the tenant is read beside it. */
  file: Promise<CsvExport>;
  fileName: (tenantPublicId: string) => string;
  /** Where any other refusal returns to. It is a 404 when left out. */
  refusedHref?: (reason: CsvRefusal) => string;
  /** The screen a rejected session or a too-large export returns to. */
  returnHref: string;
  tenantId: string;
}

/**
 * An export as a CSV attachment. A rejected session returns to a screen after
 * login, because a download cannot be the page login lands on, and so does an
 * export that holds more rows than a file may, for the screen to say so.
 */
export const csvDownloadResponse = async ({
  file: exporting,
  fileName,
  refusedHref,
  returnHref,
  tenantId,
}: CsvDownload): Promise<NextResponse> => {
  const [tenant, file] = await Promise.all([
    getTenantForSession(tenantId),
    exporting,
  ]);

  if (
    (!tenant.ok && tenant.requiresSignIn) ||
    (!file.ok && file.reason === "signedOut")
  ) {
    redirect(await buildRejectedSessionLoginPath(returnHref));
  }

  if (!tenant.ok) {
    return notFound();
  }

  if (!file.ok) {
    if (file.reason === "tooLarge") {
      redirect(exportTooLargeHref(returnHref, file.maxRows));
    }

    if (refusedHref && file.reason !== "signedOut") {
      redirect(refusedHref(file.reason));
    }

    return notFound();
  }

  return new NextResponse(file.csv, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="${fileName(tenant.tenant.publicId)}"`,
      "Content-Type": "text/csv; charset=utf-8",
    },
  });
};
