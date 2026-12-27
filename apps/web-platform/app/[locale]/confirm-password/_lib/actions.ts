"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import {
  authTokenFormSchema,
  newPasswordFormSchema,
  passwordFormSchema,
} from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { getPlatformLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { confirmPlatformPasswordReset } from "#lib/password-reset";

const tokenOrEmpty = async (
  locale: Locale,
  value: string | undefined
): Promise<string> => {
  const schema = await authTokenFormSchema(locale);
  const parsed = schema.safeParse(value);

  return parsed.success ? parsed.data : "";
};

const confirmPasswordFormSchema = async (locale: Locale) => {
  const [t, confirmPassword, password, token] = await Promise.all([
    getMessagesFor(locale),
    passwordFormSchema(locale),
    newPasswordFormSchema(locale),
    authTokenFormSchema(locale),
  ]);

  return z
    .object({ confirmPassword, password, token })
    .refine((value) => value.password === value.confirmPassword, {
      error: t("platform.auth.confirm_password.validation.password_mismatch"),
      path: ["confirmPassword"],
    });
};

/** The link cannot be used, so the form gives way to the screen that says why. */
const buildFailurePath = (status: "expired" | "invalid"): string =>
  `/confirm-password?${new URLSearchParams({ status }).toString()}`;

const buildLoginPath = (): string =>
  `/login?${new URLSearchParams({ reset: "done" }).toString()}`;

export const confirmPasswordAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const input = toFormDataInput(formData, {
    confirmPassword: { kind: "value", name: "confirm_password" },
    password: "value",
    token: "value",
  });

  const schema = await confirmPasswordFormSchema(locale);
  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    const token = await tokenOrEmpty(locale, input.token);

    if (!token) {
      redirect(buildFailurePath("invalid"));
    }

    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { password, token } = parsed.data;
  const result = await confirmPlatformPasswordReset(token, password, locale);

  if (!result.ok) {
    if (result.reason === "expired" || result.reason === "invalid") {
      redirect(buildFailurePath(result.reason));
    }

    return { message: result.message, ok: false };
  }

  redirect(buildLoginPath());
};
