"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionLocale } from "#lib/action-messages";
import { requestAdminPasswordReset } from "#lib/admin-auth";
import { emailFormSchema, tenantIdFormSchema } from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";

const forgotPasswordFormSchema = async (locale: Locale) =>
  z.object({
    email: await emailFormSchema(locale),
    tenantId: await tenantIdFormSchema(locale),
  });

export const requestPasswordResetAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const t = await getMessagesFor(locale);

  const input = toFormDataInput(formData, {
    email: "value",
    tenantId: { kind: "value", name: "tenant_id" },
  });

  const schema = await forgotPasswordFormSchema(locale);
  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    const tenantIdResultSchema = await tenantIdFormSchema(locale);
    const tenantIdResult = tenantIdResultSchema.safeParse(input.tenantId);

    return {
      message: tenantIdResult.success
        ? toFormErrorMessage(parsed.error, { locale })
        : t("admin.auth.errors.tenant_missing"),
      ok: false,
    };
  }

  const { email, tenantId } = parsed.data;
  const result = await requestAdminPasswordReset(tenantId, email, locale);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  redirect("/forgot-password?requested=done");
};
