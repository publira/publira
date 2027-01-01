import { isUnauthenticatedRpcError } from "@publira/api-client/errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { revalidateTag } from "next/cache";
import { after, NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { optionalFileFormSchema } from "#lib/form-schemas";
import { jsonKeepaliveBody } from "#lib/json-keepalive-body";
import { getMessagesFor } from "#lib/messages";
import type { PageUploadForm } from "#lib/page-upload-request";
import {
  handlePageUpload,
  refuse,
  respond,
  signInAgain,
} from "#lib/page-upload-request";
import { getTenantCurrency } from "#lib/public-api";
import { seriesImportCacheTags, startSeriesImport } from "#lib/series-import";
import {
  checkSeriesImport,
  SERIES_IMPORT_MAX_BYTES,
} from "#lib/series-import-manifest";
import type { SeriesImportResponse } from "#lib/series-import-manifest";

const importFormSchema = z.object({
  archive: optionalFileFormSchema,
  // Set by a series' episode list, the only series that screen may add to.
  seriesPublicId: z
    .string()
    .trim()
    .transform((value) => value || undefined)
    .optional()
    .catch(undefined),
});

const importSeries = async (
  request: NextRequest,
  { formData, holdUntil, locale, tenantId }: PageUploadForm
) => {
  const t = await getMessagesFor(locale);

  const parsed = importFormSchema.safeParse(
    toFormDataInput(formData, {
      archive: { kind: "file", name: "archive" },
      seriesPublicId: { kind: "value", name: "series_public_id" },
    })
  );

  if (!parsed.success || !parsed.data.archive) {
    return refuse(t("admin.series.import.validation.file_required"), 400);
  }

  const { archive, seriesPublicId } = parsed.data;

  const currency = await getTenantCurrency(tenantId);

  if (!currency) {
    return refuse(t("admin.price.currency_unavailable"), 503);
  }

  const zip = new Uint8Array(await archive.arrayBuffer());
  const check = checkSeriesImport(zip, { currency, seriesPublicId });

  if (!check.ok) {
    return respond(
      {
        message: t("admin.series.import.errors.refused"),
        ok: false,
        manifestProblems: check.problems,
      },
      422
    );
  }

  let started: Awaited<ReturnType<typeof startSeriesImport>>;

  try {
    started = await startSeriesImport(check.plan, {
      currency,
      locale,
      tenantId,
      zip,
    });
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      return signInAgain(request, locale);
    }

    throw error;
  }

  if (!started.ok) {
    return refuse(
      "message" in started
        ? started.message
        : t("admin.series.errors.not_found"),
      422
    );
  }

  const { rows: imported, seriesPublicId: importedPublicId } = started;

  // The ZIP is held until the last episode has its pages, whether or not
  // anyone is still reading the answer.
  holdUntil(imported);

  // Every tag the import may have touched is expired once it has stopped,
  // however far it got, even when nobody reads the answer to the end. A tag
  // revalidated after this handler has returned is carried out only from
  // `after`, which runs once the answer has been sent or the connection lost:
  // too late for a refresh the screen would ask for on reading the result, so
  // the dialog expires them again itself (`refreshAfterSeriesImportAction`).
  after(async () => {
    await Promise.allSettled([imported]);

    for (const tag of seriesImportCacheTags(tenantId, importedPublicId)) {
      revalidateTag(tag, { expire: 0 });
    }
  });

  const answer = imported.then((rows): SeriesImportResponse => {
    const finished = rows.every((row) => row.status === "imported");

    return {
      rows,
      message: finished
        ? t("admin.series.import.finished", { count: rows.length })
        : t("admin.series.import.stopped"),
      ok: finished,
      seriesPublicId: importedPublicId,
    };
  });

  return new NextResponse(jsonKeepaliveBody(answer), {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "application/json",
      // nginx holds an answer in its buffers until they fill, which a newline
      // every few seconds would take hours to do; this asks it not to.
      "X-Accel-Buffering": "no",
    },
    status: 200,
  });
};

/**
 * Imports a series and its episodes from a ZIP of page images and a manifest.
 *
 * What it checks before it reads the body is what the page upload checks, by
 * the same code, and for the reason that upload is a Route Handler
 * (`lib/episode-pages-upload.ts`). Nothing is created until the manifest has
 * been checked against the ZIP again here: the screen's check is for the
 * operator, this one is the one that holds.
 *
 * An import that ran answers 200 however far it got, with one row per episode.
 * Creating the episodes can take longer than a hop on the way will leave a
 * connection silent, so the 200 is sent as soon as the series is in hand and
 * the body keeps the connection busy until the rows are in
 * (`lib/json-keepalive-body.ts`). Every tag the import may have touched is
 * expired whether or not it finished.
 */
export const POST = (request: NextRequest) =>
  handlePageUpload(
    request,
    {
      maxBytes: SERIES_IMPORT_MAX_BYTES,
      refusals: async (locale) => {
        const t = await getMessagesFor(locale);

        return {
          tooLarge: t("admin.series.import.validation.too_large"),
          unreadable: t("admin.series.import.failed"),
        };
      },
    },
    (form) => importSeries(request, form)
  );
