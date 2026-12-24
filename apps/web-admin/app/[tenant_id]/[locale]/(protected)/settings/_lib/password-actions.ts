"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFieldErrors } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { z } from "zod";

import { getActionLocale } from "#lib/action-messages";
import { changeAdminPassword } from "#lib/auth";
import {
  newPasswordFormSchema,
  passwordFormSchema,
  tenantIdFormSchema,
} from "#lib/auth-input";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";
import { writeAdminSessionCookie } from "#lib/session-cookie";
import { clearStepUpCookie } from "#lib/step-up";

const passwordChangeSchema = async (locale: Locale) => {
  const [t, confirmPassword, currentPassword, newPassword, tenantId] =
    await Promise.all([
      getMessagesFor(locale),
      passwordFormSchema(locale),
      passwordFormSchema(locale),
      newPasswordFormSchema(locale),
      tenantIdFormSchema(locale),
    ]);

  return z
    .object({ confirmPassword, currentPassword, newPassword, tenantId })
    .refine((value) => value.newPassword === value.confirmPassword, {
      error: t("admin.auth.confirm_password.password_mismatch"),
      path: ["confirmPassword"],
    })
    .refine((value) => value.newPassword !== value.currentPassword, {
      error: t("admin.settings.password_change.password_unchanged"),
      path: ["newPassword"],
    });
};

export const changePasswordAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    passwordChangeSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      confirmPassword: { kind: "value", name: "confirm_password" },
      currentPassword: { kind: "value", name: "current_password" },
      newPassword: { kind: "value", name: "new_password" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    const { tenantId: tenantMissing, ...fieldErrors } = toFieldErrors(
      parsed.error
    );

    return {
      fieldErrors,
      // No control shows the hidden tenant field's refusal.
      message: tenantMissing ?? t("errors.validation"),
      ok: false,
    };
  }

  const { currentPassword, newPassword, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    changeAdminPassword(tenantId, currentPassword, newPassword, locale)
  );

  if (!result.ok) {
    return {
      fieldErrors: result.fieldErrors,
      message: result.message,
      ok: false,
    };
  }

  // The change ended the session this request came with, so without the one
  // that replaces it this browser would be signed out along with the others.
  await writeAdminSessionCookie(tenantId, result);
  await clearStepUpCookie();

  return { message: t("admin.settings.password_change.changed"), ok: true };
};
