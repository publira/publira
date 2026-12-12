"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionLocale } from "#lib/action-messages";
import { confirmAdminPasswordReset } from "#lib/admin-auth";
import {
  authTokenFormSchema,
  newPasswordFormSchema,
  passwordFormSchema,
  tenantIdFormSchema,
} from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";

const tokenOrEmpty = async (
  locale: Locale,
  value: string | undefined
): Promise<string> => {
  const schema = await authTokenFormSchema(locale);
  const parsed = schema.safeParse(value);

  return parsed.success ? parsed.data : "";
};

const confirmPasswordFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z
    .object({
      confirmPassword: await passwordFormSchema(locale),
      password: await newPasswordFormSchema(locale),
      tenantId: await tenantIdFormSchema(locale),
      token: await authTokenFormSchema(locale),
    })
    .refine((value) => value.password === value.confirmPassword, {
      error: t("admin.auth.confirm_password.password_mismatch"),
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
  const locale = await getActionLocale(formData);
  const t = await getMessagesFor(locale);

  const input = toFormDataInput(formData, {
    confirmPassword: { kind: "value", name: "confirm_password" },
    password: "value",
    tenantId: { kind: "value", name: "tenant_id" },
    token: "value",
  });

  const schema = await confirmPasswordFormSchema(locale);
  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    const token = await tokenOrEmpty(locale, input.token);
    const tenantIdResultSchema = await tenantIdFormSchema(locale);
    const tenantIdResult = tenantIdResultSchema.safeParse(input.tenantId);

    if (!token) {
      redirect(buildFailurePath("invalid"));
    }

    return {
      message: tenantIdResult.success
        ? toFormErrorMessage(parsed.error, { locale })
        : t("admin.auth.errors.tenant_missing"),
      ok: false,
    };
  }

  const { password, tenantId, token } = parsed.data;

  const result = await confirmAdminPasswordReset(
    tenantId,
    token,
    password,
    locale
  );

  if (!result.ok) {
    if (result.reason === "expired" || result.reason === "invalid") {
      redirect(buildFailurePath(result.reason));
    }

    return { message: result.message, ok: false };
  }

  redirect(buildLoginPath());
};
