"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { episodesCacheTag } from "#lib/episode";
import { checkboxOnFormSchema } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import {
  tenantEpisodeReviewSettingsCacheTag,
  updateTenantEpisodeReviewSettings,
} from "#lib/tenant-episode-review-settings";

const tenantEpisodeReviewSettingsSchema = z.object({
  episodeReviewRequired: checkboxOnFormSchema,
});

export const updateTenantEpisodeReviewSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const parsed = tenantEpisodeReviewSettingsSchema.safeParse(
    toFormDataInput(formData, {
      episodeReviewRequired: {
        kind: "value",
        name: "episode_review_required",
      },
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { episodeReviewRequired } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantEpisodeReviewSettings(
      { episodeReviewRequired, tenantId },
      locale
    )
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  updateTag(tenantEpisodeReviewSettingsCacheTag(tenantId));
  // Turning review on submits every scheduled episode, which the episode
  // reads and the dashboard filed under the episodes' tag report.
  updateTag(episodesCacheTag(tenantId));

  return {
    message: t("admin.settings.episode_review.saved"),
    ok: true,
  };
};
