"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { requestAdminPasswordReset } from "#lib/auth";
import { emailFormSchema } from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";

const forgotPasswordFormSchema = async (locale: Locale) =>
  z.object({
    email: await emailFormSchema(locale),
  });

export const requestPasswordResetAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const input = toFormDataInput(formData, {
    email: "value",
  });

  const schema = await forgotPasswordFormSchema(locale);
  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { email } = parsed.data;
  const result = await requestAdminPasswordReset(tenantId, email, locale);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  redirect("/forgot-password?requested=done");
};
