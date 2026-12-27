"use server";

import type { Locale } from "@publira/i18n";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import {
  SECRET_UPDATE_MODE_REPLACE,
  secretFormModeSchema,
  toSecretUpdateMode,
} from "@publira/utils/secret-update";
import type { SecretFormMode } from "@publira/utils/secret-update";
import { updateTag } from "next/cache";
import { z } from "zod";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import { withPlatformSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  platformEmailSettingsCacheTag,
  sendPlatformSmtpTestEmail,
  updatePlatformEmailSettings,
} from "#lib/email-settings";
import type { PlatformSmtpSettings } from "#lib/email-settings-shared";
import {
  TEST_EMAIL_RECIPIENT_TYPE_CUSTOM,
  TEST_EMAIL_RECIPIENT_TYPE_SELF,
} from "#lib/email-settings-shared";
import {
  intFormSchema,
  isFormText,
  optionalTrimmedString,
  revisionFormSchema,
} from "#lib/form-schemas";
import { getPlatformLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";

export type PlatformEmailSettingsFormState =
  | {
      fieldErrors?: {
        encryption?: string;
        password?: string;
        username?: string;
      };
      message: string;
      ok: false;
    }
  | { message: string; ok: true; settings: PlatformSmtpSettings }
  | null;

export type PlatformSmtpTestFormState =
  | { message: string; ok: false }
  | { message: string; ok: true; recipientEmail: string }
  | null;

const loadActionCatalog = async () => {
  const locale = await getPlatformLocale();
  const t = await getMessagesFor(locale);

  return { locale, t };
};

const recipientTypeFormSchema = z.preprocess((value) => {
  const raw = isFormText(value) ? value.trim() : "";

  return raw === String(TEST_EMAIL_RECIPIENT_TYPE_CUSTOM)
    ? TEST_EMAIL_RECIPIENT_TYPE_CUSTOM
    : TEST_EMAIL_RECIPIENT_TYPE_SELF;
}, z.number());

const smtpFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    encryption: z.preprocess(
      (value) => (isFormText(value) ? value.trim().toLowerCase() : value),
      z.enum(["none", "starttls", "tls"], {
        error: t("platform.settings.validation.encryption_required"),
      })
    ),
    fromAddress: optionalTrimmedString(),
    host: optionalTrimmedString(),
    password: z.preprocess(
      (value) => (isFormText(value) ? value : ""),
      z.string()
    ),
    passwordMode: secretFormModeSchema,
    port: intFormSchema(t("platform.settings.validation.port_invalid"), {
      fallback: 587,
      max: 65_535,
      min: 1,
    }),
    recipientEmail: optionalTrimmedString(),
    recipientType: recipientTypeFormSchema,
    replyTo: optionalTrimmedString(),
    username: optionalTrimmedString(),
  });
};

/**
 * A save also states the revision the form was rendered at. The connection test
 * writes nothing, so it does not take one.
 */
const smtpSaveFormSchema = async (locale: Locale) => {
  const [schema, t] = await Promise.all([
    smtpFormSchema(locale),
    getMessagesFor(locale),
  ]);

  return schema.extend({
    revision: revisionFormSchema(
      t("platform.policy.validation.revision_invalid")
    ),
  });
};

/**
 * The password as the API takes it: sent only when it replaces the stored
 * one, which an opened box left empty does not.
 */
const toPasswordUpdate = ({
  password,
  passwordMode,
}: {
  password: string;
  passwordMode: SecretFormMode;
}) => {
  const passwordUpdateMode = toSecretUpdateMode(passwordMode, password);

  return {
    password: passwordUpdateMode === SECRET_UPDATE_MODE_REPLACE ? password : "",
    passwordUpdateMode,
  };
};

const smtpFormFields = {
  encryption: "value",
  fromAddress: { kind: "value", name: "from_address" },
  host: "value",
  password: "value",
  passwordMode: { kind: "value", name: "password_mode" },
  port: "value",
  recipientEmail: { kind: "value", name: "recipient_email" },
  recipientType: { kind: "value", name: "recipient_type" },
  replyTo: { kind: "value", name: "reply_to" },
  revision: "value",
  username: "value",
} as const;

export const updatePlatformEmailSettingsAction = async (
  _prevState: PlatformEmailSettingsFormState,
  formData: FormData
): Promise<PlatformEmailSettingsFormState> => {
  await assertSameOrigin();
  const { locale, t } = await loadActionCatalog();
  const schema = await smtpSaveFormSchema(locale);

  const parsed = schema.safeParse(toFormDataInput(formData, smtpFormFields));

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      updatePlatformEmailSettings({
        locale,
        encryption: parsed.data.encryption,
        expectedRevision: parsed.data.revision,
        fromAddress: parsed.data.fromAddress,
        host: parsed.data.host,
        ...toPasswordUpdate(parsed.data),
        port: parsed.data.port,
        replyTo: parsed.data.replyTo,
        username: parsed.data.username,
      })
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return {
      fieldErrors: result.fieldErrors,
      message: result.message,
      ok: false,
    };
  }

  updateTag(platformEmailSettingsCacheTag);
  updateTag(platformAuditLogsCacheTag);

  return {
    message: t("platform.settings.smtp_saved"),
    ok: true,
    settings: result.settings,
  };
};

export const sendPlatformSmtpTestEmailAction = async (
  _prevState: PlatformSmtpTestFormState,
  formData: FormData
): Promise<PlatformSmtpTestFormState> => {
  await assertSameOrigin();
  const { locale, t } = await loadActionCatalog();
  const schema = await smtpFormSchema(locale);

  const parsed = schema.safeParse(toFormDataInput(formData, smtpFormFields));

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    sendPlatformSmtpTestEmail({
      locale,
      encryption: parsed.data.encryption,
      fromAddress: parsed.data.fromAddress,
      host: parsed.data.host,
      ...toPasswordUpdate(parsed.data),
      port: parsed.data.port,
      recipientEmail: parsed.data.recipientEmail,
      recipientType: parsed.data.recipientType,
      replyTo: parsed.data.replyTo,
      username: parsed.data.username,
    })
  );

  // The API records a failed send as well as a delivered one.
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return {
    message: t("platform.settings.smtp_test_success", {
      email: result.recipientEmail,
    }),
    ok: true,
    recipientEmail: result.recipientEmail,
  };
};
