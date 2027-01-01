import type { TenantEmailSettings } from "@publira/api-client/admin/types";
import { smtpTestFailureErrorMessage } from "@publira/api-client/error-messages";
import {
  RPC_ERROR_REASON,
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import type { TenantSmtpSettings } from "./email-settings-shared";
import { getMessagesFor } from "./messages";
import type { SettingsRefusalCopy } from "./settings-error";
import {
  secretEncryptionUnavailableCopy,
  settingsRefusal,
} from "./settings-error";
import {
  readSettings,
  requestSettings,
  settleSettingsRead,
} from "./settings-request";
import type {
  SettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";

export type { TenantSmtpSettings } from "./email-settings-shared";

export interface UpdateTenantSmtpSettingsInput {
  tenantId: string;
  /** {@link TenantSmtpSettings.revision} as the form was rendered with it. */
  expectedRevision: bigint;
  smtpOverrideEnabled: boolean;
  host: string;
  port: number;
  username: string;
  passwordUpdateMode: number;
  password: string;
  encryption: string;
  fromName: string;
  fromAddress: string;
  replyTo: string;
}

export interface SendTenantSmtpTestInput {
  tenantId: string;
  recipientType: number;
  recipientEmail: string;
  smtpOverrideEnabled: boolean;
  host: string;
  port: number;
  username: string;
  passwordUpdateMode: number;
  password: string;
  encryption: string;
  fromName: string;
  fromAddress: string;
  replyTo: string;
}

export type GetTenantEmailSettingsResult = SettingsReadResult<{
  settings: TenantSmtpSettings;
}>;

export type UpdateTenantEmailSettingsResult = SettingsRequestResult<
  { settings: TenantSmtpSettings },
  {
    /** What the save refused about one field, in the form's words. */
    fieldErrors: {
      encryption?: string;
      password?: string;
      username?: string;
    };
  }
>;

export type TenantSmtpTestResult = SettingsRequestResult<{
  recipientEmail: string;
}>;

/**
 * Tag the email screen's cached read carries, so `updateTag` in the Server
 * Action makes the saved SMTP settings visible in the same session instead of
 * leaving the previous host and sender in the private cache.
 */
export const tenantEmailSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "email-settings");

const SMTP_PASSWORD_SERVER_CHANGED = {
  field: "password",
  fieldReason: RPC_FIELD_VIOLATION_REASON.smtpPasswordServerChanged,
} as const;

const SMTP_USERNAME_REQUIRES_TLS = {
  field: "encryption",
  fieldReason: RPC_FIELD_VIOLATION_REASON.smtpUsernameRequiresTLS,
} as const;

const smtpSettingsRefusals = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return [
    await secretEncryptionUnavailableCopy(locale),
    {
      message: t("admin.settings.email.errors.save_conflict"),
      reason: RPC_ERROR_REASON.tenantSettingsChanged,
    },
    {
      ...SMTP_PASSWORD_SERVER_CHANGED,
      message: t("admin.settings.email.errors.password_server_changed"),
    },
    {
      ...SMTP_USERNAME_REQUIRES_TLS,
      message: t("admin.settings.email.errors.username_requires_tls"),
    },
    {
      field: "username",
      message: t("admin.settings.email.errors.username_required_with_password"),
    },
    { field: "host", message: t("admin.settings.email.errors.host_required") },
    {
      field: "port",
      message: t("admin.settings.email.validation.port_invalid"),
    },
    {
      field: "password",
      message: t("admin.settings.email.errors.password_required"),
    },
    {
      field: "password_update_mode",
      message: t("admin.settings.email.errors.password_update_invalid"),
    },
    {
      field: "encryption",
      message: t("admin.settings.email.errors.encryption_invalid"),
    },
    {
      field: "from_address",
      message: t("admin.settings.email.errors.from_address_invalid"),
    },
    {
      field: "reply_to",
      message: t("admin.settings.email.errors.reply_to_invalid"),
    },
    { field: "expected_revision", message: t("errors.validation") },
  ] satisfies readonly SettingsRefusalCopy[];
};

const smtpTestRefusals = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return [
    {
      field: "password",
      fieldReason: RPC_FIELD_VIOLATION_REASON.smtpStoredPasswordUnavailable,
      message: t("admin.settings.email.errors.stored_password_unavailable"),
    },
    ...(await smtpSettingsRefusals(locale)),
    {
      ...(await secretEncryptionUnavailableCopy(locale)),
      disposition: "invalid-argument",
    },
    {
      disposition: "precondition",
      field: "smtp_override_enabled",
      message: t("admin.settings.email.errors.test_override_required"),
    },
    {
      field: "recipient_email",
      message: t("admin.settings.email.errors.test_recipient_invalid"),
    },
    {
      field: "recipient_type",
      message: t("admin.settings.email.errors.test_recipient_invalid"),
    },
  ] satisfies readonly SettingsRefusalCopy[];
};

/**
 * The generated `TenantEmailSettings` fields {@link toTenantSmtpSettings}
 * reads. Naming them against the message type is what makes a proto rename fail
 * here — a restated structural type keeps compiling, and the mapper silently
 * substitutes an empty string for the field it can no longer find.
 */
type RawTenantEmailSettings = Pick<
  TenantEmailSettings,
  | "encryption"
  | "fromAddress"
  | "fromName"
  | "hasPassword"
  | "host"
  | "port"
  | "replyTo"
  | "revision"
  | "smtpOverrideEnabled"
  | "username"
>;

const toTenantSmtpSettings = (
  settings?: RawTenantEmailSettings
): TenantSmtpSettings => ({
  encryption: settings?.encryption ?? "starttls",
  fromAddress: settings?.fromAddress ?? "",
  fromName: settings?.fromName ?? "",
  hasPassword: Boolean(settings?.hasPassword),
  host: settings?.host ?? "",
  port: settings?.port ?? 587,
  replyTo: settings?.replyTo ?? "",
  revision: settings?.revision ?? 0n,
  smtpOverrideEnabled: Boolean(settings?.smtpOverrideEnabled),
  username: settings?.username ?? "",
});

const getTenantEmailSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetTenantEmailSettingsResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.email.failed"),
    request: (options) =>
      apiClient.emailSettings.getTenantEmailSettings(
        {
          tenant: { tenantId },
        },
        options
      ),
    tags: [tenantEmailSettingsCacheTag(tenantId)],
    toData: (response) => ({
      settings: toTenantSmtpSettings(response.settings),
    }),
  });
};

export const getTenantEmailSettings = (
  tenantId: string,
  locale: Locale
): Promise<GetTenantEmailSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantEmailSettingsForSession(tenantId, locale, sessionId)
  );

export type TenantEmailSenderResult = SettingsReadResult<{
  /** Empty when the settings in force name no sender. */
  fromAddress: string;
}>;

const getTenantEmailSenderForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantEmailSenderResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.email.sender_load_failed"),
    request: (options) =>
      apiClient.emailSettings.getTenantEmailSender(
        { tenant: { tenantId } },
        options
      ),
    // The sender follows the tenant's SMTP settings, so a save on the email
    // screen has to reach this read as well. The platform's sender is saved in
    // the platform console, which no tag of this app hears; a private entry is
    // kept only in the browser that filled it, for the route's five-minute
    // stale time, so that change shows within five minutes, at once on a reload.
    // A shorter stale time would take the route out of its App Shell.
    tags: [tenantEmailSettingsCacheTag(tenantId)],
    toData: (response) => ({ fromAddress: response.fromAddress }),
  });
};

/**
 * The address the tenant's mail is sent from: its own sender while its SMTP
 * override is on, the platform's otherwise, which no other read shows a
 * tenant.
 */
export const getTenantEmailSender = (
  tenantId: string,
  locale: Locale
): Promise<TenantEmailSenderResult> =>
  settleSettingsRead((sessionId) =>
    getTenantEmailSenderForSession(tenantId, locale, sessionId)
  );

export const updateTenantEmailSettings = async (
  input: UpdateTenantSmtpSettingsInput,
  locale: Locale
): Promise<UpdateTenantEmailSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.email.failed"),
    refused: async (error) => {
      // The one refusal naming the username is a password, entered or kept from
      // the stored settings, with no username to authenticate it.
      if (rpcErrorHasFieldViolation(error, "username")) {
        return {
          fieldErrors: {
            username: t(
              "admin.settings.email.errors.username_required_with_password"
            ),
          },
          message: t("errors.validation"),
        };
      }

      if (
        rpcErrorHasFieldViolation(
          error,
          SMTP_USERNAME_REQUIRES_TLS.field,
          SMTP_USERNAME_REQUIRES_TLS.fieldReason
        ) ||
        (input.encryption === "none" &&
          input.username.trim() !== "" &&
          rpcErrorHasFieldViolation(error, "encryption"))
      ) {
        return {
          fieldErrors: {
            encryption: t("admin.settings.email.errors.username_requires_tls"),
          },
          message: t("errors.validation"),
        };
      }

      if (
        rpcErrorHasFieldViolation(
          error,
          SMTP_PASSWORD_SERVER_CHANGED.field,
          SMTP_PASSWORD_SERVER_CHANGED.fieldReason
        )
      ) {
        return {
          fieldErrors: {
            password: t("admin.settings.email.errors.password_server_changed"),
          },
          message: t("errors.validation"),
        };
      }

      return settingsRefusal(error, await smtpSettingsRefusals(locale));
    },
    request: (options) =>
      apiClient.emailSettings.updateTenantEmailSettings(
        {
          encryption: input.encryption,
          expectedRevision: input.expectedRevision,
          fromAddress: input.fromAddress,
          fromName: input.fromName,
          host: input.host,
          password: input.password,
          passwordUpdateMode: input.passwordUpdateMode,
          port: input.port,
          replyTo: input.replyTo,
          smtpOverrideEnabled: input.smtpOverrideEnabled,
          tenant: { tenantId: input.tenantId },
          username: input.username,
        },
        options
      ),
    stepUp: true,
    toData: (response) => ({
      settings: toTenantSmtpSettings(response.settings),
    }),
  });
};

export const sendTenantSmtpTestEmail = async (
  input: SendTenantSmtpTestInput,
  locale: Locale
): Promise<TenantSmtpTestResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.email.failed"),
    refused: async (error) => {
      const failure = smtpTestFailureErrorMessage(error, locale);

      if (failure) {
        return { message: failure };
      }

      return settingsRefusal(error, [
        ...(input.encryption === "none" && input.username.trim() !== ""
          ? [
              {
                field: "encryption",
                message: t("admin.settings.email.errors.username_requires_tls"),
              },
            ]
          : []),
        ...(await smtpTestRefusals(locale)),
      ]);
    },
    request: (options) =>
      apiClient.emailSettings.sendTenantSmtpTestEmail(
        {
          encryption: input.encryption,
          fromAddress: input.fromAddress,
          fromName: input.fromName,
          host: input.host,
          password: input.password,
          passwordUpdateMode: input.passwordUpdateMode,
          port: input.port,
          recipientEmail: input.recipientEmail,
          recipientType: input.recipientType,
          replyTo: input.replyTo,
          smtpOverrideEnabled: input.smtpOverrideEnabled,
          tenant: { tenantId: input.tenantId },
          username: input.username,
        },
        options
      ),
    toData: (response) => ({ recipientEmail: response.recipientEmail }),
  });
};
