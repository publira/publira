"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toSubmittedFieldErrors } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";
import { refusedForm } from "#lib/refused-form";
import {
  tenantAnalyticsSettingsCacheTag,
  updateTenantAnalyticsSettings,
} from "#lib/tenant-analytics-settings";

import {
  googleTagFormFields,
  googleTagFormSchema,
} from "./google-tag-form-schemas";

export const updateGoogleTagAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    googleTagFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, googleTagFormFields)
  );

  if (!parsed.success) {
    return refusedForm(parsed.error, googleTagFormFields, { locale });
  }

  const input = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantAnalyticsSettings({ ...input, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      fieldErrors:
        result.fieldErrors &&
        toSubmittedFieldErrors(result.fieldErrors, googleTagFormFields),
      message: result.message,
      ok: false,
    };
  }

  // The storefront's read of the tag is revalidated by the API as the save
  // lands.
  updateTag(tenantAnalyticsSettingsCacheTag(tenantId));

  return {
    message: input.regenerateGatewayPath
      ? t("admin.settings.google_tag.gateway_path_regenerated")
      : t("admin.settings.google_tag.saved"),
    ok: true,
  };
};
