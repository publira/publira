"use server";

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
  tenantCreatorPageSettingsCacheTag,
  updateTenantCreatorPageSettings,
} from "#lib/tenant-creator-page-settings";

/**
 * Both boxes are written together. An unchecked box is absent from the form,
 * which is off. Sales on while the pages stay off is a pair the server keeps.
 */
const tenantCreatorPageSettingsSchema = z.object({
  creatorPagesEnabled: checkboxOnFormSchema,
  creatorPagesShowSales: checkboxOnFormSchema,
});

export const updateTenantCreatorPageSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const fields = {
    creatorPagesEnabled: { kind: "value", name: "creator_pages_enabled" },
    creatorPagesShowSales: {
      kind: "value",
      name: "creator_pages_show_sales",
    },
  } as const;

  const parsed = tenantCreatorPageSettingsSchema.safeParse(
    toFormDataInput(formData, fields)
  );

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const { creatorPagesEnabled, creatorPagesShowSales } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantCreatorPageSettings(
      { creatorPagesEnabled, creatorPagesShowSales, tenantId },
      locale
    )
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads these through a private cache, so without this
  // the operator would keep seeing the previous switches in the same session.
  // The storefront's own cached copy is dropped by the API as the update lands.
  updateTag(tenantCreatorPageSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.creator_pages.saved"),
    ok: true,
  };
};
