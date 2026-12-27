"use server";

import type { Locale } from "@publira/i18n";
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
  tenantSignUpSettingsCacheTag,
  updateTenantSignUpSettings,
} from "#lib/tenant-sign-up-settings";
import {
  MAX_SIGN_UP_CLOSED_MESSAGE_LENGTH,
  signUpClosedMessageLength,
} from "#lib/tenant-sign-up-settings-shared";

import type { TenantSignUpSettingsActionState } from "../settings-types";

/**
 * The Go server trims the message and measures it in characters
 * (`signupsettings.Normalize`), and stays the authority; this only gives the
 * operator immediate feedback instead of a round trip.
 */
const tenantSignUpSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    closedMessage: z
      .string()
      .default("")
      .refine(
        (value) =>
          signUpClosedMessageLength(value) <= MAX_SIGN_UP_CLOSED_MESSAGE_LENGTH,
        {
          error: t("admin.settings.sign_up.validation.message_too_long", {
            max: MAX_SIGN_UP_CLOSED_MESSAGE_LENGTH,
          }),
        }
      )
      .transform((value) => value.trim()),
    signUpOpen: checkboxOnFormSchema,
  });
};

export const updateTenantSignUpSettingsAction = async (
  _prevState: TenantSignUpSettingsActionState,
  formData: FormData
): Promise<TenantSignUpSettingsActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantSignUpSettingsSchema(locale),
  ]);

  const fields = {
    closedMessage: { kind: "value", name: "closed_message" },
    signUpOpen: { kind: "value", name: "sign_up_open" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const { closedMessage, signUpOpen } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantSignUpSettings({ closedMessage, signUpOpen, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      fieldErrors: result.closedMessageError
        ? { closed_message: result.closedMessageError }
        : undefined,
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the setting through a private cache, so without
  // this the operator would keep seeing the previous state in the same
  // session. The storefront's copy is dropped by the API as the update lands.
  updateTag(tenantSignUpSettingsCacheTag(tenantId));

  return {
    message: result.settings.signUpOpen
      ? t("admin.settings.sign_up.saved_open")
      : t("admin.settings.sign_up.saved_closed"),
    ok: true,
  };
};
