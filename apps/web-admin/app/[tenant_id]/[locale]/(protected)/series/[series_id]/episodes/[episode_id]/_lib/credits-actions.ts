"use server";

import type { Locale } from "@publira/i18n";
import { encodePath } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  episodeCacheTag,
  episodesCacheTag,
  replaceEpisodeCredits,
} from "#lib/episode";
import { withReviewReopened } from "#lib/episode-review";
import { creatorCreditListFormSchema } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";

import type { EpisodeEditActionState } from "../episode-edit-types";
import {
  confirmEpisodeTarget,
  hiddenFormFields,
  hiddenParamsSchema,
  toFailure,
} from "./episode-form";

const creditsFormSchema = async (locale: Locale) => {
  const [base, t] = await Promise.all([
    hiddenParamsSchema(locale),
    getMessagesFor(locale),
  ]);

  return base.extend({
    creatorCredits: creatorCreditListFormSchema(
      t("admin.series.episodes.validation.creator_credits_invalid")
    ),
  });
};

export const replaceEpisodeCreditsAction = async (
  _prevState: EpisodeEditActionState,
  formData: FormData
): Promise<EpisodeEditActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await creditsFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      creatorCredits: { kind: "value", name: "creator_credits" },
    })
  );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const mismatch = await confirmEpisodeTarget(
    { ...parsed.data, tenantId },
    locale
  );

  if (mismatch) {
    return toFailure(mismatch);
  }

  const result = await withAdminSessionReauth(() =>
    withReviewReopened({ episodeId: parsed.data.episodeId, tenantId }, () =>
      replaceEpisodeCredits(
        {
          creatorCredits: parsed.data.creatorCredits,
          episodeId: parsed.data.episodeId,
          tenantId,
        },
        locale
      )
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, parsed.data.episodeId));
  redirect(
    `${encodePath("series", parsed.data.seriesPublicId, "episodes", parsed.data.episodePublicId)}?${
      result.reviewReopened ? "review_reopened" : "credits_updated"
    }=1`
  );
};
