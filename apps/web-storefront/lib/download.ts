import type { Locale } from "@publira/i18n";
import { NextResponse } from "next/server";

import { getTenantDefaultLocale, getTenantSupportedLocales } from "./tenant";

/**
 * The language of the screen a download is linked from, named in the `locale`
 * query because a Route Handler has no locale segment. A value the tenant does
 * not offer, or none at all, is the tenant's default language.
 */
export const downloadLocale = async (
  request: Request,
  tenantId: string
): Promise<Locale> => {
  const requested = new URL(request.url).searchParams.get("locale");
  const supportedLocales = await getTenantSupportedLocales(tenantId);

  return (
    supportedLocales.find((locale) => locale === requested) ??
    getTenantDefaultLocale(tenantId)
  );
};

interface Attachment {
  contentType: string;
  /** Written into the header as it is, so it holds only ASCII and no quote. */
  fileName: string;
}

/**
 * `body` as a file the browser saves. The file is about the signed-in reader,
 * so no cache keeps it.
 */
export const attachmentResponse = (
  body: BodyInit,
  { contentType, fileName }: Attachment
): NextResponse =>
  new NextResponse(body, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Content-Type": contentType,
    },
  });
