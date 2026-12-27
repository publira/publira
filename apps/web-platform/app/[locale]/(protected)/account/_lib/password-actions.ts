"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  toFieldErrors,
  validationErrorMessage,
} from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import { newPasswordFormSchema, passwordFormSchema } from "#lib/auth-input";
import { withPlatformSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getPlatformLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { changePlatformPassword } from "#lib/password-change";
import { writePlatformSessionCookie } from "#lib/session-cookie";
import { clearStepUpCookie } from "#lib/step-up";

const passwordChangeFormSchema = async (locale: Locale) => {
  const [t, confirmPassword, currentPassword, newPassword] = await Promise.all([
    getMessagesFor(locale),
    passwordFormSchema(locale),
    passwordFormSchema(locale),
    newPasswordFormSchema(locale),
  ]);

  return z
    .object({ confirmPassword, currentPassword, newPassword })
    .refine((value) => value.newPassword === value.confirmPassword, {
      error: t("platform.auth.confirm_password.validation.password_mismatch"),
      path: ["confirmPassword"],
    })
    .refine((value) => value.newPassword !== value.currentPassword, {
      error: t("platform.settings.validation.password_change_unchanged"),
      path: ["newPassword"],
    });
};

export const changePlatformPasswordAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    passwordChangeFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      confirmPassword: { kind: "value", name: "confirm_password" },
      currentPassword: { kind: "value", name: "current_password" },
      newPassword: { kind: "value", name: "new_password" },
    })
  );

  if (!parsed.success) {
    return {
      fieldErrors: toFieldErrors(parsed.error),
      message: validationErrorMessage(locale),
      ok: false,
    };
  }

  const { currentPassword, newPassword } = parsed.data;

  const result = await withPlatformSessionReauth(() =>
    changePlatformPassword(currentPassword, newPassword, locale)
  );

  if (!result.ok) {
    return {
      fieldErrors: { ...result.fieldErrors },
      message: result.message,
      ok: false,
    };
  }

  // The change ended the session this request came with, and the step-up token
  // earned on it with it.
  await writePlatformSessionCookie(result.session);
  await clearStepUpCookie();
  updateTag(platformAuditLogsCacheTag);

  return { message: t("platform.settings.password_change_success"), ok: true };
};
