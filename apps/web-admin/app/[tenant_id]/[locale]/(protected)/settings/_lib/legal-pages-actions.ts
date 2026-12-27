"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { isFormText, optionalRecordId } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { refusedForm } from "#lib/refused-form";
import {
  tenantLegalPagesCacheTag,
  updateTenantLegalPages,
} from "#lib/tenant-legal-pages";

/**
 * Each nomination is empty, which clears it, or a page id. Whether that page is
 * a published page of the tenant is the server's check.
 */
const tenantLegalPagesSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const error = t("admin.settings.legal_pages.validation.page_invalid");

  // The card always posts both fields, and an empty one clears its nomination,
  // so a missing one is refused rather than read as empty.
  const pageId = z
    .custom<unknown>(isFormText, { error })
    .pipe(optionalRecordId(error));

  return z.object({
    privacyPageId: pageId,
    termsPageId: pageId,
  });
};

export const updateTenantLegalPagesAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantLegalPagesSchema(locale),
  ]);

  const fields = {
    privacyPageId: { kind: "value", name: "privacy_page_id" },
    termsPageId: { kind: "value", name: "terms_page_id" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const { privacyPageId, termsPageId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantLegalPages({ privacyPageId, tenantId, termsPageId }, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the nominations through a private cache. The
  // storefront's own cached copy is dropped by the API as the update lands.
  updateTag(tenantLegalPagesCacheTag(tenantId));

  return {
    message: t("admin.settings.legal_pages.saved"),
    ok: true,
  };
};
