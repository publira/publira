import { redirect } from "next/navigation";
import { NextResponse } from "next/server";

import { tenantIdSchema } from "#lib/auth-input";
import {
  requirePublicSession,
  withPublicSessionReauth,
} from "#lib/auth-session";
import { openMyDataExport } from "#lib/data-export";
import { attachmentResponse, downloadLocale } from "#lib/download";
import { settingsNoticePath } from "#lib/settings-notice";
import type { SettingsScreen } from "#lib/settings-notice";

/** The section the download is linked from, and where a reader returns to. */
const SETTINGS_PATH = "/settings" satisfies SettingsScreen;

/**
 * The signed-in reader's archive of their data, streamed from the API to the
 * browser as a ZIP attachment.
 *
 * The bucket the archive is kept in need not be reachable from a browser, so
 * the archive is read through `DownloadMyDataExport` rather than handed out as
 * a URL to the object. A reader who has to sign in first, or whose archive has
 * expired since the screen was drawn, is sent back to the settings screen in
 * the language it linked from.
 */
export const GET = async (
  request: Request,
  { params }: RouteContext<"/[tenant_id]/api/v1/my/data-export">
) => {
  const { tenant_id } = await params;
  const tenant = tenantIdSchema.safeParse(tenant_id);

  if (!tenant.success) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const tenantId = tenant.data;
  const locale = await downloadLocale(request, tenantId);

  const accessToken = await requirePublicSession(
    locale,
    SETTINGS_PATH,
    tenantId
  );

  const archive = await withPublicSessionReauth(
    locale,
    SETTINGS_PATH,
    () => openMyDataExport(tenantId, accessToken),
    tenantId
  );

  if (!archive) {
    redirect(
      await settingsNoticePath(
        locale,
        tenantId,
        SETTINGS_PATH,
        "data_export_gone"
      )
    );
  }

  return attachmentResponse(archive, {
    contentType: "application/zip",
    fileName: "data-export.zip",
  });
};
