"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { confirmPublicPasswordReset, isSessionRejected } from "#lib/auth";
import {
  authTokenFormSchema,
  newPasswordFormSchema,
  passwordFormSchema,
  tenantIdFormSchema,
} from "#lib/auth-input";
import { authRequestRefusalMessage } from "#lib/auth-request-refusal-message";
import { clearPublicSessionCookie } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { localeFormSchema, requireFormLocale } from "#lib/locale-form";
import { getMessagesFor } from "#lib/messages";
import { passwordRefusalMessage } from "#lib/password-refusal-message";
import { tenantLocalePath } from "#lib/tenant-locale-path";

const confirmPasswordFormSchema = async (locale: Locale) => {
  const [t, confirmPassword, newPassword, tenantId, token] = await Promise.all([
    getMessagesFor(locale),
    passwordFormSchema(locale),
    newPasswordFormSchema(locale),
    tenantIdFormSchema(locale),
    authTokenFormSchema(locale),
  ]);

  return z
    .object({
      locale: localeFormSchema,
      confirmPassword,
      newPassword,
      tenantId,
      token,
    })
    .refine((value) => value.newPassword === value.confirmPassword, {
      error: t("storefront.auth.errors.password_mismatch"),
      path: ["confirmPassword"],
    });
};

const buildLoginPathWithResetResult = async (
  locale: Locale,
  tenantId: string
): Promise<string> => {
  const params = new URLSearchParams({ reset: "done" });
  const path = await tenantLocalePath(tenantId, locale, "/login");

  return `${path}?${params.toString()}`;
};

/**
 * Set the password the link was mailed for. A refusal stays on the form, with
 * the token it still holds; a password set ends on the sign-in screen.
 */
export const confirmPasswordAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();

  const input = toFormDataInput(formData, {
    confirmPassword: "value",
    locale: "value",
    newPassword: "value",
    tenantId: "value",
    token: "value",
  });

  // The locale field falls back rather than failing, so a rejected submission
  // is still worded in the reader's language.
  const submittedLocale = requireFormLocale(input.locale);

  const [t, schema] = await Promise.all([
    getMessagesFor(submittedLocale),
    confirmPasswordFormSchema(submittedLocale),
  ]);

  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale: submittedLocale }),
      ok: false,
    };
  }

  const { locale, newPassword, tenantId, token } = parsed.data;

  const confirmed = await confirmPublicPasswordReset(
    token,
    newPassword,
    tenantId
  );

  if (!confirmed.ok) {
    return {
      message: authRequestRefusalMessage(
        t,
        confirmed.refusal,
        passwordRefusalMessage(
          t,
          confirmed.passwordRefusal,
          t("storefront.auth.errors.reset_confirm_failed")
        )
      ),
      ok: false,
    };
  }

  // The reset ends every session of the account. A reader who set a first
  // password from the security settings is still holding one of them, and
  // `/login` sends a browser with a session cookie on to `/my`, where the
  // rejected session would replace the reset's message with a sign-in prompt.
  // The link names an account by its token alone, so a browser signed in to
  // another one keeps that session.
  if (await isSessionRejected(tenantId)) {
    await clearPublicSessionCookie();
  }

  const loginPath = await buildLoginPathWithResetResult(locale, tenantId);
  redirect(loginPath);
};
