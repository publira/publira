import { toFormDataInput } from "@publira/utils/form-data";
import { revalidateTag } from "next/cache";
import { after, NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { isUnauthenticatedError } from "#lib/admin-auth-shared";
import { tenantDashboardCacheTag } from "#lib/dashboard";
import { episodesCacheTag } from "#lib/episode";
import { optionalFileFormSchema } from "#lib/form-schemas";
import { jsonKeepaliveBody } from "#lib/json-keepalive-body";
import type { PageUploadForm } from "#lib/page-upload-request";
import {
  handlePageUpload,
  refuse,
  respond,
  signInAgain,
} from "#lib/page-upload-request";
import { getTenantCurrency } from "#lib/public-api";
import { seriesCacheTag, seriesListCacheTag } from "#lib/series";
import { startSeriesImport } from "#lib/series-import";
import {
  checkSeriesImport,
  SERIES_IMPORT_MAX_BYTES,
  seriesImportProblemText,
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
  { formData, holdUntil, locale, t, tenantId }: PageUploadForm
) => {
  const parsed = importFormSchema.safeParse(
    toFormDataInput(formData, {
      archive: { kind: "file", name: "archive" },
      seriesPublicId: { kind: "value", name: "series_public_id" },
    })
  );

  if (!parsed.success || !parsed.data.archive) {
    return refuse(t("admin.series.episodes.validation.zip_required"), 400);
  }

  const { archive, seriesPublicId } = parsed.data;

  const currency = await getTenantCurrency(tenantId);

  if (!currency) {
    return refuse(t("admin.series.episodes.currency_unavailable"), 503);
  }

  const zip = new Uint8Array(await archive.arrayBuffer());
  const check = checkSeriesImport(zip, { currency, seriesPublicId });

  if (!check.ok) {
    return respond(
      {
        message: t("admin.series.import.refused"),
        ok: false,
        problems: check.problems.map((problem) =>
          seriesImportProblemText(t, problem)
        ),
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
    if (isUnauthenticatedError(error)) {
      return signInAgain(request, t);
    }

    throw error;
  }

  if (!started.ok) {
    return refuse(
      "message" in started ? started.message : t("admin.series.not_found"),
      422
    );
  }

  const { rows: imported, seriesPublicId: importedPublicId } = started;

  // The ZIP is held until the last episode has its pages, whether or not
  // anyone is still reading the answer.
  holdUntil(imported);

  // Every tag the import may have touched is expired once it has stopped,
  // however far it got. A tag revalidated after this handler has returned is
  // carried out only from `after`, which runs once the answer has been sent or
  // the connection lost, so the tags are expired even when nobody reads the
  // answer; the screen asks for its refresh only once it has read the end.
  after(async () => {
    await Promise.allSettled([imported]);

    revalidateTag(seriesListCacheTag(tenantId), { expire: 0 });
    revalidateTag(seriesCacheTag(tenantId, importedPublicId), { expire: 0 });
    revalidateTag(episodesCacheTag(tenantId), { expire: 0 });
    revalidateTag(tenantDashboardCacheTag(tenantId), { expire: 0 });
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
      tooLarge: (t) => t("admin.series.import.too_large"),
    },
    (form) => importSeries(request, form)
  );
