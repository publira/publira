"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { checkboxOnFormSchema } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { refusedForm } from "#lib/refused-form";
import {
  tenantEpisodeImageSettingsCacheTag,
  updateTenantEpisodeImageSettings,
} from "#lib/tenant-episode-image-settings";

const tenantEpisodeImageSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    pagesShuffled: checkboxOnFormSchema,
    revision: z.coerce
      .string()
      .trim()
      .regex(
        /^\d{1,19}$/u,
        t("admin.settings.policy.validation.revision_invalid")
      )
      .transform(BigInt),
  });
};

export const updateTenantEpisodeImageSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantEpisodeImageSettingsSchema(locale),
  ]);

  const fields = {
    pagesShuffled: { kind: "value", name: "pages_shuffled" },
    revision: { kind: "value", name: "revision" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { hidden: ["revision"], locale });
  }

  const { pagesShuffled, revision } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantEpisodeImageSettings(
      { expectedRevision: revision, pagesShuffled, tenantId },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(tenantEpisodeImageSettingsCacheTag(tenantId));

  return { message: t("admin.settings.episode_images.saved"), ok: true };
};
