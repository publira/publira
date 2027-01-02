"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  episodeCacheTag,
  episodesCacheTag,
  updateEpisodeLayout,
} from "#lib/episode";
import { withReviewReopened } from "#lib/episode-review";
import { spreadStartPageFormSchema } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { READING_DIRECTIONS } from "#lib/reading-layout";
import { refusedForm } from "#lib/refused-form";

import {
  confirmEpisodeTarget,
  hiddenFormFields,
  hiddenParamsSchema,
} from "./episode-form";

const layoutFormSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    hiddenParamsSchema(locale),
  ]);

  const spreadStartInvalid = t(
    "admin.series.episodes.validation.spread_start_invalid"
  );

  return base.extend({
    // The empty value is the episode following its series.
    readingDirection: z.enum(["", ...READING_DIRECTIONS], {
      error: t("admin.series.episodes.validation.reading_direction_invalid"),
    }),
    spreadStart: z.discriminatedUnion(
      "source",
      [
        z.object({ source: z.literal("series") }),
        z.object({
          page: spreadStartPageFormSchema(spreadStartInvalid),
          source: z.literal("episode"),
        }),
      ],
      { error: spreadStartInvalid }
    ),
  });
};

export const updateEpisodeLayoutAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await layoutFormSchema(locale);

  const fields = {
    ...hiddenFormFields,
    readingDirection: { kind: "value", name: "reading_direction" },
    // The page is the one part of the spread start that can be typed wrong.
    spreadStart: { kind: "value", name: "spread_start_page" },
  } as const;

  const { spreadStart: page, ...input } = toFormDataInput(formData, fields);

  const { source } = toFormDataInput(formData, {
    source: { kind: "value", name: "spread_start_source" },
  });

  const parsed = schema.safeParse({ ...input, spreadStart: { page, source } });

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["episodeId", "episodePublicId", "seriesPublicId"],
      locale,
    });
  }

  const {
    episodeId,
    episodePublicId,
    readingDirection,
    seriesPublicId,
    spreadStart,
  } = parsed.data;

  const mismatch = await confirmEpisodeTarget(
    { ...parsed.data, tenantId },
    locale
  );

  if (mismatch) {
    return { message: mismatch, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    withReviewReopened({ episodeId, tenantId }, () =>
      updateEpisodeLayout(
        {
          episodeId,
          readingDirection,
          tenantId,
          spreadStartIndex:
            spreadStart.source === "episode" ? spreadStart.page : undefined,
        },
        locale
      )
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  redirect(
    `${encodePath("series", seriesPublicId, "episodes", episodePublicId)}?${
      result.reviewReopened ? "review_reopened" : "layout_updated"
    }=1`
  );
};
