"use server";

import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";
import { refusedForm } from "#lib/refused-form";
import {
  tenantSiteSettingsCacheTag,
  updateTenantSiteSettings,
} from "#lib/site-settings";

/**
 * `translationLocale` is the language whose copy the card saves. Blank, or
 * absent, writes the default language, which is what the API takes an absent
 * one for and what the card edits when the site's languages cannot be read.
 *
 * The card always posts the three texts, and an empty one clears its copy, so
 * a missing one is refused rather than read as empty.
 */
const siteSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const text = z.string({ error: t("errors.validation") });

  return z.object({
    copyrightText: text,
    siteDescription: text,
    siteTagline: text,
    translationLocale: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z
        .enum(getLocales(), {
          error: t("admin.settings.site.validation.locale_not_offered"),
        })
        .optional()
    ),
  });
};

export const updateSiteSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    siteSettingsSchema(locale),
  ]);

  const fields = {
    copyrightText: { kind: "value", name: "copyright_text" },
    siteDescription: { kind: "value", name: "site_description" },
    siteTagline: { kind: "value", name: "site_tagline" },
    translationLocale: { kind: "value", name: "translation_locale" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["translationLocale"],
      locale,
    });
  }

  const result = await withAdminSessionReauth(() =>
    updateTenantSiteSettings({ ...parsed.data, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  updateTag(tenantSiteSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.site.saved"),
    ok: true,
  };
};
