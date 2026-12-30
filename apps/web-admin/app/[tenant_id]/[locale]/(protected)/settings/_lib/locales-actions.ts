"use server";

import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { accessTicketsCacheTag } from "#lib/access-ticket";
import { getActionContext } from "#lib/action-messages";
import { announcementsCacheTag } from "#lib/announcement";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { episodesCacheTag } from "#lib/episode";
import { genresCacheTag } from "#lib/genre";
import { getMessagesFor } from "#lib/messages";
import { pagesCacheTag } from "#lib/page";
import { tenantSiteCacheTag } from "#lib/public-api";
import { purchasesCacheTag } from "#lib/purchase";
import { refusedForm } from "#lib/refused-form";
import { seriesListCacheTag } from "#lib/series";
import { forgetTenantRouting } from "#lib/tenant";
import { updateTenantLocales } from "#lib/tenant-locales";

/**
 * The Go server validates against the supported locale list
 * (`server/internal/locale`) and refuses a set without the default, and stays
 * the authority; this only gives the operator immediate feedback instead of a
 * round trip. The form keeps the default's box ticked and sends it as an entry
 * of its own, so a set that leaves it out was not sent by the form.
 */
const tenantLocalesSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z
    .object({
      defaultLocale: z.enum(getLocales(), {
        error: t("admin.settings.locales.validation.required"),
      }),
      supportedLocales: z.array(
        z.enum(getLocales(), {
          error: t("admin.settings.locales.validation.supported_invalid"),
        })
      ),
    })
    .refine((value) => value.supportedLocales.includes(value.defaultLocale), {
      error: t("admin.settings.locales.validation.default_not_offered"),
      path: ["supportedLocales"],
    });
};

export const updateTenantLocalesAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantLocalesSchema(locale),
  ]);

  const fields = {
    defaultLocale: { kind: "value", name: "default_locale" },
    supportedLocales: { kind: "values", name: "supported_locales" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const { defaultLocale, supportedLocales } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantLocales({ defaultLocale, supportedLocales, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The settings screen, the page editor's language tabs, and cookie-less
  // `getAdminLocale()` read the languages through a private cache. The proxy
  // holds the default a request with no display-language cookie is rewritten
  // onto, and every process drops a copy it read before this tag moved.
  updateTag(tenantSiteCacheTag(tenantId));
  forgetTenantRouting(tenantId);
  // The genre list names each genre in the default locale, and the catalog
  // reads name each series and episode the same way, so a new default renames
  // them. The dashboard, the campaign prices, and the free windows are filed
  // under the episodes' tag.
  updateTag(genresCacheTag(tenantId));
  updateTag(seriesListCacheTag(tenantId));
  updateTag(episodesCacheTag(tenantId));
  updateTag(accessTicketsCacheTag(tenantId));
  updateTag(purchasesCacheTag(tenantId));
  // Announcements and pages are listed in the default language too, and a page
  // opened without naming one shows its text and versions.
  updateTag(announcementsCacheTag(tenantId));
  updateTag(pagesCacheTag(tenantId));

  return {
    message: t("admin.settings.locales.saved"),
    ok: true,
  };
};
