"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";
import {
  tenantAgeVerificationCacheTag,
  updateTenantAgeVerification,
} from "#lib/tenant-age-verification";
import { TENANT_AGE_VERIFICATIONS } from "#lib/tenant-age-verification-shared";

const tenantAgeVerificationSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    ageVerification: z.enum(TENANT_AGE_VERIFICATIONS, {
      error: t("admin.settings.age_verification.validation.required"),
    }),
  });
};

export const updateTenantAgeVerificationAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantAgeVerificationSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ageVerification: { kind: "value", name: "age_verification" },
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { ageVerification } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantAgeVerification({ ageVerification, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the rule through a private cache, so without this
  // the operator would keep seeing the previous choice in the same session. The
  // storefront's own cached copies are dropped by the API as the update lands.
  updateTag(tenantAgeVerificationCacheTag(tenantId));

  return {
    message: t("admin.settings.age_verification.saved"),
    ok: true,
  };
};
